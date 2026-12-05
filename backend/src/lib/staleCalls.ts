import { prisma } from "./prisma.js";
import { logger } from "./logger.js";
import { maskSplitNumbersInCall } from "./transcripts.js";

// A call is closed by its agent: the agent sends call_ended when it hangs up.
// An agent that is stopped mid-call (its process killed, the machine lost)
// never sends it, and the call would stay "in progress" for good and never be
// reviewed. So the dashboard closes a call itself once nothing has been heard
// from its agent for this long.
//
// A live agent reports every turn and every transcript line as it happens,
// and ends a silent call on its own within about a minute, so five minutes
// without a word means the agent is gone.
export const STALE_CALL_MS = 5 * 60_000;

// What the dashboard writes on a call it closed itself, so the call's
// timeline says why it ended.
export const CLOSED_BY_DASHBOARD = { reason: "agent_stopped", closedBy: "dashboard" } as const;

const latest = { orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } } as const;

// Closes this company's calls that are still "in progress" but whose agent
// went quiet, and returns how many it closed. A closed call ends at the last
// moment its agent was heard from, not at the moment it was noticed.
//
// There is no background job on the dashboard, so this runs when someone
// needs the answer: the call reviewer asking for work, a person opening the
// calls. It never throws; a read must not fail because this did.
export async function closeStaleCalls(companyId: string, now = Date.now()): Promise<number> {
  const cutoff = new Date(now - STALE_CALL_MS);
  try {
    const quiet = await prisma.call.findMany({
      where: {
        companyId,
        status: "in_progress",
        startedAt: { lt: cutoff },
        turns: { none: { createdAt: { gte: cutoff } } },
        transcript: { none: { createdAt: { gte: cutoff } } },
        events: { none: { createdAt: { gte: cutoff } } },
      },
      select: { callId: true, startedAt: true, turns: latest, transcript: latest, events: latest },
      take: 50,
    });

    let closed = 0;
    for (const call of quiet) {
      const heard = [call.startedAt, call.turns[0]?.createdAt, call.transcript[0]?.createdAt, call.events[0]?.createdAt]
        .filter((at): at is Date => at instanceof Date)
        .map((at) => at.getTime());
      const lastHeard = new Date(Math.max(...heard));

      // Only if it is still in progress: the agent's own call_ended, or
      // another request doing this same work, may have got there first.
      const updated = await prisma.call.updateMany({
        where: { callId: call.callId, status: "in_progress" },
        data: { status: "ended", endedAt: lastHeard },
      });
      if (updated.count !== 1) continue;

      await prisma.callEvent.create({
        data: { callId: call.callId, eventType: "call_ended", payload: JSON.stringify(CLOSED_BY_DASHBOARD) },
      });
      await maskSplitNumbersInCall(call.callId);
      logger.info({ callId: call.callId, lastHeard }, "closed a call whose agent stopped reporting");
      closed++;
    }
    return closed;
  } catch (err) {
    logger.error({ err, companyId }, "failed to close stale calls");
    return 0;
  }
}
