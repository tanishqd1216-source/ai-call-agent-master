import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";
import { summariseCommitments } from "../lib/commitments.js";
import { updateCommitmentSchema } from "../lib/schemas.js";

export const commitmentsRouter = Router();

// What the agents promised on calls, and whether it was done. Every read and
// write below is limited to the signed-in user's company.
commitmentsRouter.use("/commitments", requireAuth);

const listQuerySchema = z.object({
  // "overdue" is the open ones past their due moment.
  status: z.enum(["open", "overdue", "done", "cancelled", "all"]).default("open"),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

const withCall = {
  call: { select: { direction: true, owner: true, pet: true, clinic: true, startedAt: true } },
} as const;

commitmentsRouter.get("/commitments", async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid query", issues: parsed.error.issues });
  }
  const { status, limit, offset } = parsed.data;
  const companyId = req.auth!.company.id;
  const now = new Date();
  const where =
    status === "all"
      ? { companyId }
      : status === "overdue"
        ? { companyId, status: "open", dueAt: { lt: now } }
        : { companyId, status };
  // What is waiting is read soonest-due first, so the overdue ones lead.
  // What is closed is read most recently closed first.
  const waiting = status === "open" || status === "overdue";

  try {
    const [commitments, total, summary] = await Promise.all([
      prisma.commitment.findMany({
        where,
        orderBy: waiting ? { dueAt: "asc" } : status === "all" ? { createdAt: "desc" } : { closedAt: "desc" },
        take: limit,
        skip: offset,
        include: withCall,
      }),
      prisma.commitment.count({ where }),
      summariseCommitments(companyId, now),
    ]);
    res.json({ commitments, total, limit, offset, summary, now: now.toISOString() });
  } catch (err) {
    logger.error({ err }, "failed to list commitments");
    res.status(500).json({ error: "failed to list commitments" });
  }
});

// Mark a promise done, mark it not needed, or open it again. Viewers read only.
commitmentsRouter.patch("/commitments/:id", requireRole("admin", "operator"), async (req, res) => {
  const parsed = updateCommitmentSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid input", issues: parsed.error.issues });
  }
  const { status, note } = parsed.data;
  const companyId = req.auth!.company.id;
  const id = String(req.params.id);

  try {
    const closing = status !== "open";
    const updated = await prisma.commitment.updateMany({
      where: { id, companyId },
      data: {
        status,
        closedAt: closing ? new Date() : null,
        closedBy: closing ? req.auth!.user.email : null,
        ...(note !== undefined ? { note: note || null } : {}),
      },
    });
    if (updated.count !== 1) {
      return res.status(404).json({ error: "commitment not found" });
    }
    const commitment = await prisma.commitment.findUnique({ where: { id }, include: withCall });
    res.json(commitment);
  } catch (err) {
    logger.error({ err, id }, "failed to update commitment");
    res.status(500).json({ error: "failed to update commitment" });
  }
});
