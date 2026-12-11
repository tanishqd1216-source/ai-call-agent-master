import { prisma } from "./prisma.js";
import { maskPhoneNumbers } from "./redact.js";
import { commitmentPayloadSchema, type CommitmentPayload } from "./schemas.js";

// A promise with no time said on the call ("the clinic team will follow up",
// "I will call you back after some time") still has to come due, or it could
// never be overdue. It is given this long from the moment it was made.
// The agents are told never to quote a timeframe to the customer, so this is
// an internal deadline, not something the customer heard.
const DEFAULT_DUE_HOURS = 24;

export function defaultDueMs(): number {
  const hours = Number(process.env.COMMITMENT_DEFAULT_DUE_HOURS);
  return (Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_DUE_HOURS) * 3_600_000;
}

// Writes down a promise the agent reported, or updates the one with the same
// key on that call. A promise a person has already closed is left as it is:
// the agent's event sent again (it comes once when made and once more with
// call_ended) must not reopen it.
export async function recordCommitment(
  callId: string,
  companyId: string,
  payload: CommitmentPayload,
  at: Date,
): Promise<void> {
  const fields = {
    kind: payload.kind,
    what: payload.what,
    assignee: payload.assignee || null,
    dueAt: payload.dueAt ? new Date(payload.dueAt) : new Date(at.getTime() + defaultDueMs()),
    dueSaid: Boolean(payload.dueAt),
    dueText: payload.dueText || null,
    said: payload.said ? maskPhoneNumbers(payload.said) : null,
    source: payload.source,
  };
  const where = { callId_key: { callId, key: payload.key } };
  const existing = await prisma.commitment.findUnique({ where, select: { status: true, dueSaid: true } });
  if (!existing) {
    // Two events for one new promise can arrive together; the second one
    // then finds the row and falls through to the update below.
    try {
      await prisma.commitment.create({ data: { callId, companyId, key: payload.key, ...fields } });
      return;
    } catch (err) {
      if ((err as { code?: string }).code !== "P2002") throw err;
    }
  } else if (existing.status !== "open") {
    return;
  }
  // The same promise with still no time said keeps the deadline it was given.
  const { dueAt, ...rest } = fields;
  const keepDeadline = existing && !existing.dueSaid && !fields.dueSaid;
  await prisma.commitment.updateMany({
    where: { callId, key: payload.key, status: "open" },
    data: keepDeadline ? rest : fields,
  });
}

// The promises carried by a call_ended payload. Each was sent when it was
// made; this is the second chance for one whose event was lost. Entries that
// do not parse are skipped, since the call itself must still be closed.
export async function recordCommitmentsFromCallEnd(
  callId: string,
  companyId: string,
  payload: Record<string, unknown>,
  at: Date,
): Promise<number> {
  const list = Array.isArray(payload.commitments) ? payload.commitments.slice(0, 50) : [];
  let recorded = 0;
  for (const entry of list) {
    const parsed = commitmentPayloadSchema.safeParse(entry);
    if (!parsed.success) continue;
    await recordCommitment(callId, companyId, parsed.data, at);
    recorded++;
  }
  return recorded;
}

export type CommitmentSummary = {
  open: number;
  // Open and past its due moment.
  overdue: number;
  done: number;
  cancelled: number;
  // How many promises were done by their due moment, out of every promise
  // whose outcome is known: those done (on time or late) and those overdue.
  // Open promises that still have time, and cancelled ones, are left out.
  keptOnTime: number;
  outOf: number;
};

export async function summariseCommitments(companyId: string, now = new Date()): Promise<CommitmentSummary> {
  const [open, overdue, cancelled, done] = await Promise.all([
    prisma.commitment.count({ where: { companyId, status: "open" } }),
    prisma.commitment.count({ where: { companyId, status: "open", dueAt: { lt: now } } }),
    prisma.commitment.count({ where: { companyId, status: "cancelled" } }),
    prisma.commitment.findMany({
      where: { companyId, status: "done" },
      select: { dueAt: true, closedAt: true },
      orderBy: { closedAt: "desc" },
      take: 5000,
    }),
  ]);
  const keptOnTime = done.filter((c) => c.closedAt !== null && c.closedAt <= c.dueAt).length;
  return { open, overdue, done: done.length, cancelled, keptOnTime, outOf: done.length + overdue };
}
