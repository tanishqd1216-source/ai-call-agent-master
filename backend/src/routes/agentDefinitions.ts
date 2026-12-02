import { Router, type Request, type Response } from "express";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";
import { requireApiKey } from "../middleware/requireApiKey.js";
import { apiKeyActor, recordAudit, userActor, type AuditActor } from "../lib/audit.js";
import {
  activateDefinitionSchema,
  definitionHash,
  publishDefinitionSchema,
  setAgentKeySchema,
  type AgentDefinition,
} from "../lib/agentDefinitions.js";
import type { Agent, AgentDefinitionVersion, Prisma } from "../../generated/prisma/client.js";

export const agentDefinitionsRouter = Router();

// An agent's definition is the versioned JSON document the voice agent runtime
// runs a call from. Versions are append-only. Publishing makes the new version
// the active one; activating an earlier version is how a change is rolled back.

function versionSummary(v: AgentDefinitionVersion, activeVersion: number | null) {
  return {
    version: v.version,
    contentHash: v.contentHash,
    note: v.note,
    createdBy: v.createdBy,
    createdAt: v.createdAt,
    active: v.version === activeVersion,
  };
}

// With middleware in front of a handler, Express types a path parameter as
// string | string[]. Ours are always single segments.
function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002";
}

class PublishError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// Appends a version and makes it active. Publishing exactly what is already
// active is a no-op, so a sync job can run repeatedly without piling up
// identical versions.
async function publish(agent: Agent, definition: AgentDefinition, note: string | undefined, createdBy: string) {
  if (!agent.key) {
    throw new PublishError(409, "this agent has no key yet; set one before publishing a definition");
  }
  if (definition.key !== agent.key) {
    throw new PublishError(400, `definition.key is "${definition.key}" but this agent's key is "${agent.key}"`);
  }

  const contentHash = definitionHash(definition);
  return prisma.$transaction(async (tx) => {
    const fresh = await tx.agent.findUniqueOrThrow({ where: { id: agent.id } });
    if (fresh.activeDefinitionVersion !== null) {
      const active = await tx.agentDefinitionVersion.findUnique({
        where: { agentId_version: { agentId: agent.id, version: fresh.activeDefinitionVersion } },
      });
      if (active && active.contentHash === contentHash) {
        return { row: active, created: false };
      }
    }

    const latest = await tx.agentDefinitionVersion.findFirst({
      where: { agentId: agent.id },
      orderBy: { version: "desc" },
      select: { version: true },
    });
    const row = await tx.agentDefinitionVersion.create({
      data: {
        agentId: agent.id,
        companyId: agent.companyId,
        version: (latest?.version ?? 0) + 1,
        definition: definition as Prisma.InputJsonValue,
        contentHash,
        note: note || null,
        createdBy,
      },
    });
    await tx.agent.update({ where: { id: agent.id }, data: { activeDefinitionVersion: row.version } });
    return { row, created: true };
  });
}

async function respondToPublish(
  req: Request,
  res: Response,
  agent: Agent,
  body: unknown,
  createdBy: string,
  actor: AuditActor,
): Promise<void> {
  const parsed = publishDefinitionSchema.safeParse(body);
  if (!parsed.success) {
    res.status(400).json({ error: "invalid agent definition", details: parsed.error.issues });
    return;
  }
  try {
    const { row, created } = await publish(agent, parsed.data.definition, parsed.data.note, createdBy);
    if (created) {
      logger.info({ agentId: agent.id, version: row.version, createdBy }, "agent definition published");
      await recordAudit({
        companyId: agent.companyId,
        actor,
        action: "agent_definition.published",
        target: { type: "agent", id: agent.id, label: agent.name },
        detail: { key: agent.key, version: row.version, note: row.note },
        req,
      });
    }
    res.status(created ? 201 : 200).json({
      key: agent.key,
      created,
      ...versionSummary(row, row.version),
    });
  } catch (err) {
    if (err instanceof PublishError) {
      res.status(err.status).json({ error: err.message });
    } else if (isUniqueViolation(err)) {
      // Two publishes raced for the same version number.
      res.status(409).json({ error: "another version was published at the same time; try again" });
    } else {
      logger.error({ err, agentId: agent.id }, "failed to publish agent definition");
      res.status(500).json({ error: "failed to publish agent definition" });
    }
  }
}

// ── Voice agent (machine) routes, authenticated by the company's API key ──────

// The active definition for one of this company's agents. 404 means "nothing
// published": the runtime then runs the definition built into its own code.
agentDefinitionsRouter.get("/agent/definitions/:key", requireApiKey("agents:read"), async (req, res) => {
  try {
    const agent = await prisma.agent.findFirst({
      where: { companyId: req.machine!.companyId, key: param(req.params.key) },
    });
    if (!agent || agent.activeDefinitionVersion === null) {
      return res.status(404).json({ error: "no published definition for this agent" });
    }
    const active = await prisma.agentDefinitionVersion.findUnique({
      where: { agentId_version: { agentId: agent.id, version: agent.activeDefinitionVersion } },
    });
    if (!active) {
      return res.status(404).json({ error: "no published definition for this agent" });
    }
    res.json({
      key: agent.key,
      version: active.version,
      contentHash: active.contentHash,
      publishedAt: active.createdAt,
      definition: active.definition,
    });
  } catch (err) {
    logger.error({ err, key: param(req.params.key) }, "failed to load agent definition");
    res.status(500).json({ error: "failed to load agent definition" });
  }
});

agentDefinitionsRouter.put("/agent/definitions/:key", requireApiKey("agents:write"), async (req, res) => {
  try {
    const agent = await prisma.agent.findFirst({
      where: { companyId: req.machine!.companyId, key: param(req.params.key) },
    });
    if (!agent) {
      return res.status(404).json({ error: "no agent with this key; set the key on an agent first" });
    }
    await respondToPublish(req, res, agent, req.body, `apikey:${req.machine!.apiKeyId}`, apiKeyActor(req));
  } catch (err) {
    logger.error({ err, key: param(req.params.key) }, "failed to publish agent definition");
    res.status(500).json({ error: "failed to publish agent definition" });
  }
});

// ── Dashboard (session) routes ────────────────────────────────────────────────

agentDefinitionsRouter.use("/agents", requireAuth);

async function ownAgent(agentId: string, companyId: string): Promise<Agent | null> {
  return prisma.agent.findFirst({ where: { id: agentId, companyId } });
}

// The active definition and the version history.
agentDefinitionsRouter.get("/agents/:id/definition", async (req, res) => {
  try {
    const agent = await ownAgent(param(req.params.id), req.auth!.company.id);
    if (!agent) {
      return res.status(404).json({ error: "agent not found" });
    }
    const versions = await prisma.agentDefinitionVersion.findMany({
      where: { agentId: agent.id },
      orderBy: { version: "desc" },
    });
    const active = versions.find((v) => v.version === agent.activeDefinitionVersion) ?? null;
    res.json({
      agent: { id: agent.id, name: agent.name, key: agent.key },
      activeVersion: agent.activeDefinitionVersion,
      definition: active?.definition ?? null,
      versions: versions.map((v) => versionSummary(v, agent.activeDefinitionVersion)),
    });
  } catch (err) {
    logger.error({ err, agentId: req.params.id }, "failed to load agent definition");
    res.status(500).json({ error: "failed to load agent definition" });
  }
});

// One specific version, for comparing or reviewing before a rollback.
agentDefinitionsRouter.get("/agents/:id/definition/versions/:version", async (req, res) => {
  const version = Number(req.params.version);
  if (!Number.isInteger(version) || version < 1) {
    return res.status(400).json({ error: "invalid version" });
  }
  try {
    const agent = await ownAgent(param(req.params.id), req.auth!.company.id);
    const row = agent
      ? await prisma.agentDefinitionVersion.findUnique({
          where: { agentId_version: { agentId: agent.id, version } },
        })
      : null;
    if (!agent || !row) {
      return res.status(404).json({ error: "version not found" });
    }
    res.json({ ...versionSummary(row, agent.activeDefinitionVersion), definition: row.definition });
  } catch (err) {
    logger.error({ err, agentId: req.params.id }, "failed to load agent definition version");
    res.status(500).json({ error: "failed to load agent definition version" });
  }
});

agentDefinitionsRouter.post("/agents/:id/definition", requireRole("admin"), async (req, res) => {
  try {
    const agent = await ownAgent(param(req.params.id), req.auth!.company.id);
    if (!agent) {
      return res.status(404).json({ error: "agent not found" });
    }
    await respondToPublish(req, res, agent, req.body, `user:${req.auth!.user.id}`, userActor(req));
  } catch (err) {
    logger.error({ err, agentId: req.params.id }, "failed to publish agent definition");
    res.status(500).json({ error: "failed to publish agent definition" });
  }
});

// Makes an existing version the one calls run. This is the rollback.
agentDefinitionsRouter.post("/agents/:id/definition/activate", requireRole("admin"), async (req, res) => {
  const parsed = activateDefinitionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid payload", details: parsed.error.issues });
  }
  try {
    const agent = await ownAgent(param(req.params.id), req.auth!.company.id);
    const row = agent
      ? await prisma.agentDefinitionVersion.findUnique({
          where: { agentId_version: { agentId: agent.id, version: parsed.data.version } },
        })
      : null;
    if (!agent || !row) {
      return res.status(404).json({ error: "version not found" });
    }
    await prisma.agent.update({ where: { id: agent.id }, data: { activeDefinitionVersion: row.version } });
    logger.info(
      { agentId: agent.id, version: row.version, userId: req.auth!.user.id },
      "agent definition version activated",
    );
    if (agent.activeDefinitionVersion !== row.version) {
      await recordAudit({
        companyId: agent.companyId,
        actor: userActor(req),
        action: "agent_definition.activated",
        target: { type: "agent", id: agent.id, label: agent.name },
        detail: { key: agent.key, version: row.version, from: agent.activeDefinitionVersion },
        req,
      });
    }
    res.json({ key: agent.key, ...versionSummary(row, row.version) });
  } catch (err) {
    logger.error({ err, agentId: req.params.id }, "failed to activate agent definition version");
    res.status(500).json({ error: "failed to activate agent definition version" });
  }
});

// Gives an agent the key the runtime loads it by. Clearing or changing the key
// of an agent that already has versions is refused: its stored definitions
// carry the old key and the runtime would reject them.
agentDefinitionsRouter.patch("/agents/:id", requireRole("admin"), async (req, res) => {
  const parsed = setAgentKeySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid payload", details: parsed.error.issues });
  }
  try {
    const agent = await ownAgent(param(req.params.id), req.auth!.company.id);
    if (!agent) {
      return res.status(404).json({ error: "agent not found" });
    }
    if (parsed.data.key !== agent.key) {
      const versions = await prisma.agentDefinitionVersion.count({ where: { agentId: agent.id } });
      if (versions > 0) {
        return res.status(409).json({ error: "this agent already has published definitions under its current key" });
      }
    }
    const updated = await prisma.agent.update({ where: { id: agent.id }, data: { key: parsed.data.key } });
    if (updated.key !== agent.key) {
      await recordAudit({
        companyId: agent.companyId,
        actor: userActor(req),
        action: "agent.key_set",
        target: { type: "agent", id: agent.id, label: agent.name },
        detail: { from: agent.key, to: updated.key },
        req,
      });
    }
    res.json({ id: updated.id, name: updated.name, key: updated.key });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return res.status(409).json({ error: "another agent in this company already uses that key" });
    }
    logger.error({ err, agentId: req.params.id }, "failed to update agent");
    res.status(500).json({ error: "failed to update agent" });
  }
});
