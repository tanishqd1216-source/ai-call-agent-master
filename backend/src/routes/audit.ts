import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";
import type { Prisma } from "../../generated/prisma/client.js";

export const auditRouter = Router();

// The company's audit log, newest first, for its admins. Entries are written
// by src/lib/audit.ts and are read-only here: there is no way to edit or
// delete one through the API.

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  // Entries older than this moment: the `nextBefore` of the previous page.
  before: z.string().datetime().optional(),
  // An action group such as "auth" or "user", or one full action.
  action: z
    .string()
    .regex(/^[a-z_]+(\.[a-z_]+)?$/)
    .optional(),
});

auditRouter.get("/audit", requireAuth, requireRole("admin"), async (req, res) => {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid query", details: parsed.error.issues });
  }
  const { limit, before, action } = parsed.data;
  const where: Prisma.AuditLogWhereInput = {
    companyId: req.auth!.company.id,
    ...(before ? { createdAt: { lt: new Date(before) } } : {}),
    ...(action ? { action: action.includes(".") ? action : { startsWith: `${action}.` } } : {}),
  };
  try {
    const rows = await prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    res.json({
      entries: page.map((e) => ({
        id: e.id,
        at: e.createdAt,
        action: e.action,
        actor: { type: e.actorType, id: e.actorId, label: e.actorLabel },
        target: e.targetType ? { type: e.targetType, id: e.targetId, label: e.targetLabel } : null,
        detail: e.detail,
        ip: e.ip,
      })),
      nextBefore: rows.length > limit ? page[page.length - 1]!.createdAt : null,
    });
  } catch (err) {
    logger.error({ err }, "failed to read audit log");
    res.status(500).json({ error: "failed to read audit log" });
  }
});
