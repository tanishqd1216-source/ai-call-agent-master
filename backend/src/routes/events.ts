import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import {
  eventIngestionSchema,
  callFieldsSchema,
  commitmentPayloadSchema,
  transcriptPayloadSchema,
  turnPayloadSchema,
} from "../lib/schemas.js";
import { recordCommitment, recordCommitmentsFromCallEnd } from "../lib/commitments.js";
import { maskPhoneNumbers } from "../lib/redact.js";
import { maskSplitNumbersInCall } from "../lib/transcripts.js";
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
        await maskSplitNumbersInCall(callId);
        await prisma.callEvent.create({
          data: { callId, eventType, payload: JSON.stringify(payload) },
        });
        // Every promise made on the call comes once more with its end.
        await recordCommitmentsFromCallEnd(callId, companyId, payload, at);
        break;
      }
      case "commitment": {
        const commitment = commitmentPayloadSchema.safeParse(payload);
        if (!commitment.success) {
          return res.status(400).json({ error: "invalid commitment", issues: commitment.error.issues });
        }
        await recordCommitment(callId, companyId, commitment.data, at);
        break;
      }
      case "transcript": {
        // Stored as lines, not as a CallEvent, with phone numbers masked
        // before the line is written. A number the transcriber split across
        // two lines is masked as soon as the second line arrives.
        const line = transcriptPayloadSchema.safeParse(payload);
        if (!line.success) {
          return res.status(400).json({ error: "invalid transcript line", issues: line.error.issues });
        }
        const data = {
          role: line.data.role === "user" ? "caller" : "agent",
          text: maskPhoneNumbers(line.data.text),
        };
        await prisma.callTranscriptLine.upsert({
          where: { callId_seq: { callId, seq: line.data.seq } },
          update: data,
          create: { callId, seq: line.data.seq, ...data },
        });
        await maskSplitNumbersInCall(callId);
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
