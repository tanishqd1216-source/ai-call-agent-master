import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { closeStaleCalls } from "../lib/staleCalls.js";

export const callsRouter = Router();

// Every read below is filtered by the logged-in user's company.
callsRouter.use("/calls", requireAuth);

const listQuerySchema = z.object({
  direction: z.enum(["inbound", "outbound"]).optional(),
  category: z.string().optional(),
  resolution: z.string().optional(),
  status: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

callsRouter.get("/calls", async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid query", issues: parsed.error.issues });
  }
  const { direction, category, resolution, status, limit, offset } = parsed.data;
  const where = { companyId: req.auth!.company.id, direction, category, resolution, status };

  try {
    // Before the list is read, so a call whose agent has gone is not shown
    // as still in progress.
    await closeStaleCalls(req.auth!.company.id);
    const [calls, total] = await Promise.all([
      prisma.call.findMany({
        where,
        orderBy: { startedAt: "desc" },
        take: limit,
        skip: offset,
        include: {
          review: { select: { status: true, sentiment: true, resolved: true, rulesFailed: true } },
        },
      }),
      prisma.call.count({ where }),
    ]);
    res.json({ calls, total, limit, offset });
  } catch (err) {
    logger.error({ err }, "failed to list calls");
    res.status(500).json({ error: "failed to list calls" });
  }
});

callsRouter.get("/calls/stats", async (req, res) => {
  const companyId = req.auth!.company.id;
  try {
    const [totalCalls, byDirection, byResolution, turnAgg] = await Promise.all([
      prisma.call.count({ where: { companyId } }),
      prisma.call.groupBy({ by: ["direction"], where: { companyId }, _count: true }),
      prisma.call.groupBy({ by: ["resolution"], where: { companyId }, _count: true }),
      prisma.callTurn.aggregate({
        where: { call: { companyId } },
        _avg: { responseLatencySeconds: true },
        _sum: { inputTokens: true, outputTokens: true },
        _count: true,
      }),
    ]);

    res.json({
      totalCalls,
      byDirection,
      byResolution,
      avgResponseLatencySeconds: turnAgg._avg.responseLatencySeconds,
      totalTurns: turnAgg._count,
      totalInputTokens: turnAgg._sum.inputTokens ?? 0,
      totalOutputTokens: turnAgg._sum.outputTokens ?? 0,
    });
  } catch (err) {
    logger.error({ err }, "failed to compute call stats");
    res.status(500).json({ error: "failed to compute stats" });
  }
});

callsRouter.get("/calls/:callId", async (req, res) => {
  try {
    await closeStaleCalls(req.auth!.company.id);
    const call = await prisma.call.findFirst({
      where: { callId: req.params.callId, companyId: req.auth!.company.id },
      include: {
        turns: { orderBy: { turn: "asc" } },
        events: { orderBy: { createdAt: "asc" } },
        transcript: { orderBy: { seq: "asc" }, select: { seq: true, role: true, text: true } },
        review: true,
        // What the agent promised on this call, soonest due first.
        commitments: { orderBy: { dueAt: "asc" } },
      },
    });
    if (!call) {
      return res.status(404).json({ error: "call not found" });
    }
    res.json(call);
  } catch (err) {
    logger.error({ err, callId: req.params.callId }, "failed to load call detail");
    res.status(500).json({ error: "failed to load call" });
  }
});
