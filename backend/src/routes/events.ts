import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import {
  eventIngestionSchema,
  callFieldsSchema,
  turnPayloadSchema,
} from "../lib/schemas.js";
import { requireApiKey } from "../middleware/requireApiKey.js";

export const eventsRouter = Router();

async function ensureCall(callId: string, direction: string, companyId: string) {
  return prisma.call.upsert({
    where: { callId },
    update: {},
    create: { callId, direction, companyId },
  });
}

eventsRouter.post("/events", requireApiKey("events:write"), async (req, res) => {
  const companyId = req.machine!.companyId;
  const parsed = eventIngestionSchema.safeParse(req.body);
  if (!parsed.success) {
    logger.warn({ issues: parsed.error.issues }, "rejected malformed call event");
    return res.status(400).json({ error: "invalid event", issues: parsed.error.issues });
  }

  const { callId, direction, eventType, timestamp, payload } = parsed.data;
  const at = timestamp ? new Date(timestamp) : new Date();

  try {
    const call = await ensureCall(callId, direction, companyId);
    // callId is globally unique, so a key from one company must not be able
    // to append to (or overwrite fields on) another company's call.
    if (call.companyId !== companyId) {
      logger.warn({ callId, companyId }, "rejected event for a call owned by another company");
      return res.status(409).json({ error: "callId is not available" });
    }

    switch (eventType) {
      case "call_started": {
        const fields = callFieldsSchema.parse(payload);
        await prisma.call.update({
          where: { callId },
          data: { ...fields, status: "in_progress", startedAt: at },
        });
        await prisma.callEvent.create({
          data: { callId, eventType, payload: JSON.stringify(payload) },
        });
        break;
      }
      case "turn": {
        const turn = turnPayloadSchema.parse(payload);
        await prisma.callTurn.create({
          data: { callId, ...turn },
        });
        break;
      }
      case "phase_change": {
        const fields = callFieldsSchema.parse(payload);
        await prisma.call.update({ where: { callId }, data: fields });
        await prisma.callEvent.create({
          data: { callId, eventType, payload: JSON.stringify(payload) },
        });
        break;
      }
      case "call_ended": {
        const fields = callFieldsSchema.parse(payload);
        await prisma.call.update({
          where: { callId },
          data: { ...fields, status: "ended", endedAt: at },
        });
        await prisma.callEvent.create({
          data: { callId, eventType, payload: JSON.stringify(payload) },
        });
        break;
      }
      case "error": {
        await prisma.callEvent.create({
          data: { callId, eventType, payload: JSON.stringify(payload) },
        });
        if (payload.fatal === true) {
          await prisma.call.update({ where: { callId }, data: { status: "error" } });
        }
        break;
      }
    }

    res.status(202).json({ ok: true });
  } catch (err) {
    logger.error({ err, callId, eventType }, "failed to persist call event");
    res.status(500).json({ error: "failed to persist event" });
  }
});
