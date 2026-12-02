import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { recordAudit, userActor } from "../lib/audit.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";
import { requireApiKey } from "../middleware/requireApiKey.js";
import { safeEqual } from "../lib/apiKeys.js";
import { encrypt, decrypt } from "../lib/crypto.js";
import { createIntegrationSchema, updateIntegrationSchema } from "../lib/schemas.js";

export const integrationsRouter = Router();

function serialize(integration: {
  id: string;
  name: string;
  kind: string;
  provider: string;
  serverUrl: string;
  transport: string;
  authToken: string | null;
  allowedTools: string[];
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}) {
  const { authToken, ...rest } = integration;
  return { ...rest, authTokenSet: authToken !== null };
}

integrationsRouter.use("/integrations", requireAuth);

// Connections hold third-party credentials, so only admins may change them.
const adminOnly = requireRole("admin");

integrationsRouter.get("/integrations", async (req, res) => {
  try {
    const integrations = await prisma.integration.findMany({
      where: { companyId: req.auth!.company.id },
      orderBy: { createdAt: "asc" },
    });
    res.json(integrations.map(serialize));
  } catch (err) {
    logger.error({ err }, "failed to list integrations");
    res.status(500).json({ error: "failed to list integrations" });
  }
});

integrationsRouter.post("/integrations", adminOnly, async (req, res) => {
  const parsed = createIntegrationSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid integration payload", details: parsed.error.issues });
  }
  try {
    const { authToken, ...fields } = parsed.data;
    const integration = await prisma.integration.create({
      data: {
        ...fields,
        companyId: req.auth!.company.id,
        authToken: authToken ? encrypt(authToken) : null,
      },
    });
    await recordAudit({
      companyId: integration.companyId,
      actor: userActor(req),
      action: "integration.created",
      target: { type: "integration", id: integration.id, label: integration.name },
      req,
    });
    res.status(201).json(serialize(integration));
  } catch (err) {
    logger.error({ err }, "failed to create integration");
    res.status(500).json({ error: "failed to create integration" });
  }
});

integrationsRouter.patch("/integrations/:id", adminOnly, async (req, res) => {
  const parsed = updateIntegrationSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid integration payload", details: parsed.error.issues });
  }
  const id = String(req.params.id);
  try {
    const existing = await prisma.integration.findUnique({ where: { id } });
    if (!existing || existing.companyId !== req.auth!.company.id) {
      return res.status(404).json({ error: "integration not found" });
    }
    const { authToken, ...fields } = parsed.data;
    const integration = await prisma.integration.update({
      where: { id },
      data: {
        ...fields,
        ...(authToken !== undefined ? { authToken: authToken ? encrypt(authToken) : null } : {}),
      },
    });
    await recordAudit({
      companyId: integration.companyId,
      actor: userActor(req),
      action: "integration.updated",
      target: { type: "integration", id: integration.id, label: integration.name },
      // Which settings changed, never their values: one of them is a credential.
      detail: { changed: Object.keys(parsed.data) },
      req,
    });
    res.json(serialize(integration));
  } catch (err) {
    logger.error({ err, integrationId: id }, "failed to update integration");
    res.status(500).json({ error: "failed to update integration" });
  }
});

integrationsRouter.delete("/integrations/:id", adminOnly, async (req, res) => {
  const id = String(req.params.id);
  try {
    const existing = await prisma.integration.findUnique({ where: { id } });
    if (!existing || existing.companyId !== req.auth!.company.id) {
      return res.status(404).json({ error: "integration not found" });
    }
    await prisma.integration.delete({ where: { id } });
    await recordAudit({
      companyId: existing.companyId,
      actor: userActor(req),
      action: "integration.deleted",
      target: { type: "integration", id: existing.id, label: existing.name },
      req,
    });
    res.status(204).end();
  } catch (err) {
    logger.error({ err, integrationId: id }, "failed to delete integration");
    res.status(500).json({ error: "failed to delete integration" });
  }
});

async function loadForAgent(companyId: string) {
  const integrations = await prisma.integration.findMany({
    where: { companyId, enabled: true },
    orderBy: { createdAt: "asc" },
  });
  return integrations.map((i) => ({
    id: i.id,
    name: i.name,
    kind: i.kind,
    provider: i.provider,
    serverUrl: i.serverUrl,
    transport: i.transport,
    authToken: i.authToken ? decrypt(i.authToken) : null,
    allowedTools: i.allowedTools,
  }));
}

// Called by the voice agent process at call start. The company comes from the
// API key, so one tenant's key can never read another tenant's credentials.
integrationsRouter.get("/agent/integrations", requireApiKey("integrations:read"), async (req, res) => {
  const companyId = req.machine!.companyId;
  try {
    res.json(await loadForAgent(companyId));
  } catch (err) {
    logger.error({ err, companyId }, "failed to load agent integrations");
    res.status(500).json({ error: "failed to load integrations" });
  }
});

// Legacy service-to-service route: one shared secret for every tenant, with
// the tenant named by the caller. Disabled unless INTERNAL_API_KEY is set;
// prefer GET /api/agent/integrations with a per-company API key.
integrationsRouter.get("/internal/integrations", async (req, res) => {
  const expected = process.env.INTERNAL_API_KEY;
  const key = req.header("x-internal-api-key");
  if (!expected || !key || !safeEqual(key, expected)) {
    return res.status(401).json({ error: "unauthenticated" });
  }
  const companyId = req.query.companyId;
  if (typeof companyId !== "string" || !companyId) {
    return res.status(400).json({ error: "companyId is required" });
  }
  try {
    res.json(await loadForAgent(companyId));
  } catch (err) {
    logger.error({ err, companyId }, "failed to load internal integrations");
    res.status(500).json({ error: "failed to load internal integrations" });
  }
});
