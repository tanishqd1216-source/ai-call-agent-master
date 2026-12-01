import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";
import { requireApiKey } from "../middleware/requireApiKey.js";
import { agentDefinitionSchema, definitionHash } from "../lib/agentDefinitions.js";
import type { Prisma, SimulationCase, SimulationRun } from "../../generated/prisma/client.js";

export const simulationsRouter = Router();

// Test calls for a draft definition. The Studio queues a run; the test runner
// in the voice agent repository claims it, plays the agent's golden-set calls
// against the draft and reports each case as it finishes. A run reads only the
// draft stored on it and never changes what live calls use.

// A runner that has not asked for work for this long is treated as gone.
const RUNNER_SEEN_WINDOW_MS = 60_000;
// A run that has been "running" this long without finishing was abandoned.
const STALE_RUN_MS = 30 * 60_000;
const MAX_TRANSCRIPT_CHARS = 60_000;
const ACTIVE = ["queued", "running"];

const startSimulationSchema = z.object({
  definition: agentDefinitionSchema,
  caseIds: z.array(z.string().min(1).max(200)).max(200).optional(),
  caseLimit: z.number().int().min(1).max(200).optional(),
});

const progressSchema = z.object({ totalCases: z.number().int().min(0).max(1000) });

const caseResultSchema = z.object({
  caseId: z.string().min(1).max(200),
  caseType: z.string().max(100).nullish(),
  verdict: z.enum(["PASS", "FAIL", "ERROR"]),
  violatedRules: z.array(z.string().max(200)).max(50).optional().default([]),
  reasoning: z.string().max(20_000).nullish(),
  transcript: z.string().optional().default(""),
  turnCount: z.number().int().min(0).nullish(),
  latencyMs: z.number().int().min(0).nullish(),
});

const finishSchema = z.object({
  status: z.enum(["completed", "failed"]),
  error: z.string().max(2_000).optional(),
});

function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function summary(run: SimulationRun) {
  return {
    id: run.id,
    agentId: run.agentId,
    status: run.status,
    contentHash: run.contentHash,
    caseLimit: run.caseLimit,
    totalCases: run.totalCases,
    passed: run.passed,
    failed: run.failed,
    errored: run.errored,
    error: run.error,
    requestedBy: run.requestedBy,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
  };
}

function caseView(c: SimulationCase) {
  return {
    caseId: c.caseId,
    caseType: c.caseType,
    verdict: c.verdict,
    violatedRules: c.violatedRules,
    reasoning: c.reasoning,
    transcript: c.transcript,
    turnCount: c.turnCount,
    latencyMs: c.latencyMs,
  };
}

async function runnerLastSeen(companyId: string): Promise<Date | null> {
  const runner = await prisma.simulationRunner.findUnique({ where: { companyId } });
  return runner?.lastSeenAt ?? null;
}

// ── Test runner (machine) routes, authenticated by the company's API key ──────

simulationsRouter.use("/agent/simulations", requireApiKey("simulations:run"));

// Hands the runner the oldest queued run, if there is one, and marks it
// running. Also records that a runner is alive for this company.
simulationsRouter.post("/agent/simulations/claim", async (req, res) => {
  const companyId = req.machine!.companyId;
  const now = new Date();
  try {
    await prisma.simulationRunner.upsert({
      where: { companyId },
      update: { lastSeenAt: now },
      create: { companyId, lastSeenAt: now },
    });

    // Runs whose runner died part-way would otherwise show "running" forever.
    await prisma.simulationRun.updateMany({
      where: { companyId, status: "running", startedAt: { lt: new Date(now.getTime() - STALE_RUN_MS) } },
      data: {
        status: "failed",
        error: "The test runner stopped before this run finished.",
        finishedAt: now,
      },
    });

    // Two runners may race for the same run; the conditional update lets
    // exactly one of them win, and the loser tries the next.
    for (let attempt = 0; attempt < 5; attempt++) {
      const next = await prisma.simulationRun.findFirst({
        where: { companyId, status: "queued" },
        orderBy: { createdAt: "asc" },
        include: { agent: { select: { key: true } } },
      });
      if (!next) {
        return res.status(204).end();
      }
      const claimed = await prisma.simulationRun.updateMany({
        where: { id: next.id, status: "queued" },
        data: { status: "running", startedAt: now },
      });
      if (claimed.count === 1) {
        logger.info({ runId: next.id, agentId: next.agentId }, "simulation run claimed");
        return res.json({
          id: next.id,
          agentKey: next.agent.key,
          definition: next.definition,
          caseIds: next.caseIds,
          caseLimit: next.caseLimit,
        });
      }
    }
    res.status(204).end();
  } catch (err) {
    logger.error({ err }, "failed to claim a simulation run");
    res.status(500).json({ error: "failed to claim a simulation run" });
  }
});

// The run a runner may still write to: its own company's, and still running.
// Anything else (cancelled in the Studio, already finished) tells the runner
// to stop.
async function writableRun(runId: string, companyId: string) {
  const run = await prisma.simulationRun.findFirst({ where: { id: runId, companyId } });
  if (!run) return { status: 404 as const, error: "run not found" };
  if (run.status !== "running") return { status: 409 as const, error: `run is ${run.status}` };
  return { status: 200 as const, run };
}

simulationsRouter.post("/agent/simulations/:id/progress", async (req, res) => {
  const parsed = progressSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid payload", details: parsed.error.issues });
  }
  try {
    const found = await writableRun(param(req.params.id), req.machine!.companyId);
    if (found.status !== 200) return res.status(found.status).json({ error: found.error });
    await prisma.simulationRun.update({
      where: { id: found.run.id },
      data: { totalCases: parsed.data.totalCases },
    });
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, "failed to record simulation progress");
    res.status(500).json({ error: "failed to record simulation progress" });
  }
});

// One finished case. Reporting the same case twice replaces the first result
// and keeps the counters right, so a runner can retry after a network error.
simulationsRouter.post("/agent/simulations/:id/cases", async (req, res) => {
  const parsed = caseResultSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid case result", details: parsed.error.issues });
  }
  const result = parsed.data;
  try {
    const found = await writableRun(param(req.params.id), req.machine!.companyId);
    if (found.status !== 200) return res.status(found.status).json({ error: found.error });
    const runId = found.run.id;

    const data = {
      caseType: result.caseType ?? null,
      verdict: result.verdict,
      violatedRules: result.violatedRules,
      reasoning: result.reasoning ?? null,
      transcript: result.transcript.slice(0, MAX_TRANSCRIPT_CHARS),
      turnCount: result.turnCount ?? null,
      latencyMs: result.latencyMs ?? null,
    };
    await prisma.$transaction(async (tx) => {
      await tx.simulationCase.upsert({
        where: { runId_caseId: { runId, caseId: result.caseId } },
        update: data,
        create: { runId, caseId: result.caseId, ...data },
      });
      const counts = await tx.simulationCase.groupBy({
        by: ["verdict"],
        where: { runId },
        _count: { _all: true },
      });
      const count = (verdict: string) => counts.find((c) => c.verdict === verdict)?._count._all ?? 0;
      await tx.simulationRun.update({
        where: { id: runId },
        data: { passed: count("PASS"), failed: count("FAIL"), errored: count("ERROR") },
      });
    });
    res.status(201).json({ ok: true });
  } catch (err) {
    logger.error({ err }, "failed to record a simulation case");
    res.status(500).json({ error: "failed to record a simulation case" });
  }
});

simulationsRouter.post("/agent/simulations/:id/finish", async (req, res) => {
  const parsed = finishSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid payload", details: parsed.error.issues });
  }
  try {
    const found = await writableRun(param(req.params.id), req.machine!.companyId);
    if (found.status !== 200) return res.status(found.status).json({ error: found.error });
    const run = await prisma.simulationRun.update({
      where: { id: found.run.id },
      data: {
        status: parsed.data.status,
        error: parsed.data.status === "failed" ? (parsed.data.error ?? "The test run failed.") : null,
        finishedAt: new Date(),
      },
    });
    logger.info({ runId: run.id, status: run.status, passed: run.passed, failed: run.failed }, "simulation run finished");
    res.json(summary(run));
  } catch (err) {
    logger.error({ err }, "failed to finish a simulation run");
    res.status(500).json({ error: "failed to finish a simulation run" });
  }
});

// ── Dashboard (session) routes ────────────────────────────────────────────────

simulationsRouter.use("/simulations", requireAuth);

// Queue test calls for a draft. Test calls spend the runner's LLM credit, so
// starting them is admin-only, like publishing. Asking again for a draft that
// is already queued or running returns that run instead of queuing a second.
simulationsRouter.post("/agents/:id/simulations", requireAuth, requireRole("admin"), async (req, res) => {
  const parsed = startSimulationSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid agent definition", details: parsed.error.issues });
  }
  const { definition, caseIds, caseLimit } = parsed.data;
  try {
    const agent = await prisma.agent.findFirst({
      where: { id: param(req.params.id), companyId: req.auth!.company.id },
    });
    if (!agent) {
      return res.status(404).json({ error: "agent not found" });
    }
    if (!agent.key) {
      return res.status(409).json({ error: "this agent has no key yet" });
    }
    if (definition.key !== agent.key) {
      return res
        .status(400)
        .json({ error: `definition.key is "${definition.key}" but this agent's key is "${agent.key}"` });
    }

    const contentHash = definitionHash(definition);
    const sameScope = { caseIds: { equals: caseIds ?? [] }, caseLimit: caseLimit ?? null };
    const existing = await prisma.simulationRun.findFirst({
      where: { agentId: agent.id, contentHash, status: { in: ACTIVE }, ...sameScope },
      orderBy: { createdAt: "desc" },
    });
    if (existing) {
      return res.status(200).json({ ...summary(existing), created: false });
    }

    const run = await prisma.simulationRun.create({
      data: {
        companyId: agent.companyId,
        agentId: agent.id,
        definition: definition as Prisma.InputJsonValue,
        contentHash,
        caseIds: caseIds ?? [],
        caseLimit: caseLimit ?? null,
        requestedBy: `user:${req.auth!.user.id}`,
      },
    });
    logger.info({ runId: run.id, agentId: agent.id, userId: req.auth!.user.id }, "simulation run queued");
    res.status(201).json({ ...summary(run), created: true });
  } catch (err) {
    logger.error({ err, agentId: req.params.id }, "failed to queue a simulation run");
    res.status(500).json({ error: "failed to queue a simulation run" });
  }
});

// Recent runs for an agent, newest first, and whether a runner is listening.
simulationsRouter.get("/agents/:id/simulations", requireAuth, async (req, res) => {
  try {
    const agent = await prisma.agent.findFirst({
      where: { id: param(req.params.id), companyId: req.auth!.company.id },
    });
    if (!agent) {
      return res.status(404).json({ error: "agent not found" });
    }
    const [runs, lastSeenAt] = await Promise.all([
      prisma.simulationRun.findMany({
        where: { agentId: agent.id },
        orderBy: { createdAt: "desc" },
        take: 10,
      }),
      runnerLastSeen(agent.companyId),
    ]);
    res.json({
      runner: {
        lastSeenAt,
        online: lastSeenAt !== null && Date.now() - lastSeenAt.getTime() < RUNNER_SEEN_WINDOW_MS,
      },
      runs: runs.map(summary),
    });
  } catch (err) {
    logger.error({ err, agentId: req.params.id }, "failed to list simulation runs");
    res.status(500).json({ error: "failed to list simulation runs" });
  }
});

// One run with every case reported so far.
simulationsRouter.get("/simulations/:id", async (req, res) => {
  try {
    const run = await prisma.simulationRun.findFirst({
      where: { id: param(req.params.id), companyId: req.auth!.company.id },
      include: { cases: { orderBy: { createdAt: "asc" } } },
    });
    if (!run) {
      return res.status(404).json({ error: "run not found" });
    }
    const lastSeenAt = await runnerLastSeen(run.companyId);
    res.json({
      ...summary(run),
      runnerOnline: lastSeenAt !== null && Date.now() - lastSeenAt.getTime() < RUNNER_SEEN_WINDOW_MS,
      cases: run.cases.map(caseView),
    });
  } catch (err) {
    logger.error({ err, runId: req.params.id }, "failed to load a simulation run");
    res.status(500).json({ error: "failed to load a simulation run" });
  }
});

// Stops a queued or running run. A runner part-way through finds out the next
// time it reports a case, and stops.
simulationsRouter.post("/simulations/:id/cancel", requireRole("admin"), async (req, res) => {
  try {
    const run = await prisma.simulationRun.findFirst({
      where: { id: param(req.params.id), companyId: req.auth!.company.id },
    });
    if (!run) {
      return res.status(404).json({ error: "run not found" });
    }
    const cancelled = await prisma.simulationRun.updateMany({
      where: { id: run.id, status: { in: ACTIVE } },
      data: { status: "cancelled", error: "Cancelled in Agent Studio.", finishedAt: new Date() },
    });
    if (cancelled.count === 0) {
      return res.status(409).json({ error: `run is already ${run.status}` });
    }
    res.json(summary(await prisma.simulationRun.findUniqueOrThrow({ where: { id: run.id } })));
  } catch (err) {
    logger.error({ err, runId: req.params.id }, "failed to cancel a simulation run");
    res.status(500).json({ error: "failed to cancel a simulation run" });
  }
});
