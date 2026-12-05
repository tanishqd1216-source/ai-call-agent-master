import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { closeStaleCalls } from "../lib/staleCalls.js";

export const insightsRouter = Router();

// Figures for the Insights page, computed from this company's real calls and
// their automatic reviews. Nothing here is estimated or seeded.

const REVIEWER_SEEN_WINDOW_MS = 2 * 60_000;
// Calls are loaded into memory to compute the figures; past this many, the
// response says the figures cover only the most recent ones.
const MAX_CALLS = 5_000;
const TIME_ZONE = "Asia/Kolkata";

const querySchema = z.object({
  days: z.coerce.number().int().refine((d) => [7, 30, 90].includes(d), "days must be 7, 30 or 90").default(30),
});

type RuleResult = { rule?: unknown; result?: unknown };

function day(date: Date): string {
  // en-CA formats as YYYY-MM-DD.
  return date.toLocaleDateString("en-CA", { timeZone: TIME_ZONE });
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

function countBy<T extends string>(values: T[]): { key: T; count: number }[] {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);
}

insightsRouter.get("/insights", requireAuth, async (req, res) => {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid query", issues: parsed.error.issues });
  }
  const { days } = parsed.data;
  const companyId = req.auth!.company.id;
  const since = new Date(Date.now() - days * 24 * 60 * 60_000);

  try {
    await closeStaleCalls(companyId);
    const [calls, reviewer] = await Promise.all([
      prisma.call.findMany({
        where: { companyId, startedAt: { gte: since } },
        orderBy: { startedAt: "desc" },
        take: MAX_CALLS + 1,
        select: {
          callId: true,
          direction: true,
          status: true,
          category: true,
          startedAt: true,
          endedAt: true,
          review: {
            select: { status: true, sentiment: true, resolved: true, rulesFailed: true, ruleResults: true },
          },
          _count: { select: { transcript: true } },
        },
      }),
      prisma.callReviewer.findUnique({ where: { companyId } }),
    ]);
    const truncated = calls.length > MAX_CALLS;
    const inRange = calls.slice(0, MAX_CALLS);
    const callIds = inRange.map((c) => c.callId);

    const latencies = (
      await prisma.callTurn.findMany({
        where: { callId: { in: callIds }, responseLatencySeconds: { not: null } },
        select: { responseLatencySeconds: true },
      })
    )
      .map((t) => t.responseLatencySeconds as number)
      .sort((a, b) => a - b);

    const ended = inRange.filter((c) => c.status === "ended" && c.endedAt);
    const durations = ended.map((c) => (c.endedAt!.getTime() - c.startedAt.getTime()) / 1000);
    const reviews = inRange.flatMap((c) => (c.review?.status === "done" ? [c.review] : []));
    const withTranscript = ended.filter((c) => c._count.transcript > 0).length;
    const awaitingReview = ended.filter((c) => c._count.transcript > 0 && c.review?.status !== "done").length;

    // Per rule: how many reviewed calls it applied to, and how many broke it.
    const rules = new Map<string, { applied: number; failed: number }>();
    for (const review of reviews) {
      const results = Array.isArray(review.ruleResults) ? (review.ruleResults as RuleResult[]) : [];
      for (const r of results) {
        if (typeof r.rule !== "string" || (r.result !== "PASS" && r.result !== "FAIL")) continue;
        const entry = rules.get(r.rule) ?? { applied: 0, failed: 0 };
        entry.applied += 1;
        if (r.result === "FAIL") entry.failed += 1;
        rules.set(r.rule, entry);
      }
    }

    // One entry per day in the range, including days with no calls.
    const perDay = new Map<string, number>();
    for (let i = days - 1; i >= 0; i--) {
      perDay.set(day(new Date(Date.now() - i * 24 * 60 * 60_000)), 0);
    }
    for (const call of inRange) {
      const key = day(call.startedAt);
      if (perDay.has(key)) perDay.set(key, (perDay.get(key) ?? 0) + 1);
    }

    const average = (values: number[]) =>
      values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;

    res.json({
      days,
      since,
      truncated,
      reviewer: {
        lastSeenAt: reviewer?.lastSeenAt ?? null,
        online: reviewer !== null && Date.now() - reviewer.lastSeenAt.getTime() < REVIEWER_SEEN_WINDOW_MS,
      },
      calls: {
        total: inRange.length,
        ended: ended.length,
        // Finished calls that have a transcript, and so can be reviewed.
        withTranscript,
        byDirection: countBy(inRange.map((c) => c.direction)),
        avgDurationSeconds: average(durations),
        perDay: [...perDay].map(([date, count]) => ({ date, count })),
        categories: countBy(inRange.flatMap((c) => (c.category ? [c.category] : []))).slice(0, 8),
      },
      latency: {
        turns: latencies.length,
        avgSeconds: average(latencies),
        p50Seconds: percentile(latencies, 50),
        p90Seconds: percentile(latencies, 90),
      },
      reviews: {
        reviewed: reviews.length,
        awaitingReview,
        sentiment: countBy(reviews.flatMap((r) => (r.sentiment ? [r.sentiment] : []))),
        resolved: countBy(reviews.flatMap((r) => (r.resolved ? [r.resolved] : []))),
        noRuleBroken: reviews.filter((r) => r.rulesFailed.length === 0).length,
        rules: [...rules]
          .map(([rule, { applied, failed }]) => ({ rule, applied, failed }))
          .sort((a, b) => b.failed - a.failed || b.applied - a.applied),
      },
    });
  } catch (err) {
    logger.error({ err }, "failed to compute insights");
    res.status(500).json({ error: "failed to compute insights" });
  }
});
