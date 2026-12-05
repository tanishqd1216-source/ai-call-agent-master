import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { requireApiKey } from "../middleware/requireApiKey.js";
import { maskSplitNumbersInCall } from "../lib/transcripts.js";
import { closeStaleCalls } from "../lib/staleCalls.js";
import type { Prisma } from "../../generated/prisma/client.js";

export const reviewsRouter = Router();

// The call reviewer in the voice agent repository (tools/call_reviewer.py)
// asks for finished calls that have not been reviewed, grades each transcript
// and reports a summary, the caller's sentiment, whether the issue was
// resolved, the business rules that applied and, for an inbound call, the
// category of what the caller rang about.

// Transcript lines are sent fire-and-forget during the call and can land a
// little after call_ended, so a call is only handed out once it has been
// over for this long.
export const SETTLE_MS = 20_000;
// A review still "running" after this long was abandoned by its reviewer.
const STALE_REVIEW_MS = 10 * 60_000;
// A failed review is retried this many times in all, this long apart.
const MAX_ATTEMPTS = 3;
const RETRY_AFTER_MS = 5 * 60_000;
// Calls older than this are not reviewed retroactively.
const LOOKBACK_MS = 30 * 24 * 60 * 60_000;

const ruleResultSchema = z.object({
  rule: z.string().min(1).max(100),
  result: z.enum(["PASS", "FAIL", "N/A"]),
  reason: z.string().max(2_000).optional().default(""),
});

const reviewResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("done"),
    summary: z.string().min(1).max(4_000),
    sentiment: z.enum(["positive", "neutral", "negative"]),
    resolved: z.enum(["yes", "no", "unclear"]),
    ruleResults: z.array(ruleResultSchema).max(100),
    // What the caller rang about, when the reviewer worked it out from the
    // transcript. It becomes the call's category.
    category: z.string().trim().min(1).max(100).optional(),
    model: z.string().max(100).optional(),
  }),
  z.object({
    status: z.literal("failed"),
    error: z.string().min(1).max(2_000),
    model: z.string().max(100).optional(),
  }),
]);

function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002";
}

reviewsRouter.use("/agent/reviews", requireApiKey("calls:review"));

// Hands the reviewer the most recent finished call that still needs a review,
// with its transcript, and records that a reviewer is alive.
reviewsRouter.post("/agent/reviews/claim", async (req, res) => {
  const companyId = req.machine!.companyId;
  const now = Date.now();
  try {
    await prisma.callReviewer.upsert({
      where: { companyId },
      update: { lastSeenAt: new Date(now) },
      create: { companyId, lastSeenAt: new Date(now) },
    });

    // A call whose agent was stopped mid-call is never ended by the agent;
    // close it here so it is reviewed like any other.
    await closeStaleCalls(companyId, now);

    const needsReview: Prisma.CallWhereInput = {
      companyId,
      status: "ended",
      endedAt: { lt: new Date(now - SETTLE_MS), gt: new Date(now - LOOKBACK_MS) },
      transcript: { some: {} },
      OR: [
        { review: { is: null } },
        {
          review: {
            is: { status: "failed", attempts: { lt: MAX_ATTEMPTS }, claimedAt: { lt: new Date(now - RETRY_AFTER_MS) } },
          },
        },
        { review: { is: { status: "running", claimedAt: { lt: new Date(now - STALE_REVIEW_MS) } } } },
      ],
    };

    // Two reviewers may race for the same call; whoever loses moves on.
    for (let attempt = 0; attempt < 5; attempt++) {
      const call = await prisma.call.findFirst({
        where: needsReview,
        orderBy: { endedAt: "desc" },
        include: { review: true },
      });
      if (!call) {
        return res.status(204).end();
      }

      let claimed = false;
      if (!call.review) {
        try {
          await prisma.callReview.create({
            data: { callId: call.callId, companyId, status: "running", claimedAt: new Date(now) },
          });
          claimed = true;
        } catch (err) {
          if (!isUniqueViolation(err)) throw err;
        }
      } else {
        const retried = await prisma.callReview.updateMany({
          where: { id: call.review.id, status: call.review.status, claimedAt: call.review.claimedAt },
          data: { status: "running", claimedAt: new Date(now), attempts: { increment: 1 }, error: null },
        });
        claimed = retried.count === 1;
      }
      if (!claimed) continue;

      // Lines can arrive after call_ended; make sure no split number is left
      // unmasked before the transcript leaves the dashboard.
      await maskSplitNumbersInCall(call.callId);
      const lines = await prisma.callTranscriptLine.findMany({
        where: { callId: call.callId },
        orderBy: { seq: "asc" },
      });
      logger.info({ callId: call.callId }, "call review claimed");
      return res.json({
        callId: call.callId,
        direction: call.direction,
        startedAt: call.startedAt,
        endedAt: call.endedAt,
        category: call.category,
        transcript: lines.map((l) => ({ role: l.role, text: l.text })),
      });
    }
    res.status(204).end();
  } catch (err) {
    logger.error({ err }, "failed to claim a call review");
    res.status(500).json({ error: "failed to claim a call review" });
  }
});

reviewsRouter.post("/agent/reviews/:callId", async (req, res) => {
  const parsed = reviewResultSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid review", details: parsed.error.issues });
  }
  const result = parsed.data;
  try {
    const review = await prisma.callReview.findFirst({
      where: { callId: param(req.params.callId), companyId: req.machine!.companyId },
    });
    if (!review) {
      return res.status(404).json({ error: "no review in progress for this call" });
    }
    if (review.status !== "running") {
      return res.status(409).json({ error: `review is ${review.status}` });
    }

    const data: Prisma.CallReviewUpdateInput =
      result.status === "done"
        ? {
            status: "done",
            summary: result.summary,
            sentiment: result.sentiment,
            resolved: result.resolved,
            ruleResults: result.ruleResults as Prisma.InputJsonValue,
            rulesChecked: result.ruleResults.filter((r) => r.result !== "N/A").length,
            rulesFailed: result.ruleResults.filter((r) => r.result === "FAIL").map((r) => r.rule),
            model: result.model ?? null,
            error: null,
            reviewedAt: new Date(),
          }
        : { status: "failed", error: result.error, model: result.model ?? null };
    // The agent rarely reports a category during the call, and never has on a
    // real inbound call, so the reviewer categorises inbound calls from what
    // the caller said. Its answer replaces whatever the call had; a review
    // without one leaves the call's category alone.
    const category = result.status === "done" ? result.category : undefined;
    await prisma.$transaction([
      prisma.callReview.update({ where: { id: review.id }, data }),
      ...(category ? [prisma.call.update({ where: { callId: review.callId }, data: { category } })] : []),
    ]);
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, "failed to record a call review");
    res.status(500).json({ error: "failed to record a call review" });
  }
});
