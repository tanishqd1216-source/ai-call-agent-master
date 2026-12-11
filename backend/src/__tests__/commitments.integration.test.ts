// Response bodies are asserted structurally, so they are read as `any` here.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../lib/prisma.js";
import { bearer, createTenant, hasTestDb, json, postEvent, startServer, uid, type Tenant } from "./helpers.js";

const HOUR = 3_600_000;

describe.skipIf(!hasTestDb)("promises made on calls (integration)", () => {
  let baseUrl: string;
  let close: () => Promise<void>;
  // Each test works in a company of its own, made up front (see
  // staleCalls.integration.test.ts for why).
  let spare: Tenant[];
  const newTenant = (): Tenant => spare.pop()!;

  beforeAll(async () => {
    ({ baseUrl, close } = await startServer());
    spare = await Promise.all(Array.from({ length: 14 }, () => createTenant(baseUrl)));
  }, 90_000);

  afterAll(async () => {
    await close();
  });

  const list = async (token: string, query = ""): Promise<any> => {
    const res = await fetch(`${baseUrl}/api/commitments${query}`, { headers: bearer(token) });
    expect(res.status).toBe(200);
    return res.json();
  };

  const patch = (token: string, id: string, body: unknown) =>
    fetch(`${baseUrl}/api/commitments/${id}`, {
      method: "PATCH",
      headers: json(bearer(token)),
      body: JSON.stringify(body),
    });

  function newCall(tenant: Tenant, direction = "inbound") {
    const callId = `call-${uid()}`;
    const event = (eventType: string, payload: unknown = {}) =>
      postEvent(baseUrl, tenant.apiKey, { callId, direction, eventType, payload });
    return { callId, event };
  }

  const inHours = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

  const appointment = (dueAt: string, extra: Record<string, unknown> = {}) => ({
    key: "appointment:clinic visit",
    kind: "appointment",
    what: "clinic visit",
    assignee: "clinic",
    dueAt,
    dueText: "6 PM tomorrow",
    said: "",
    source: "tool",
    ...extra,
  });

  const callback = (extra: Record<string, unknown> = {}) => ({
    key: "callback",
    kind: "callback",
    what: "Call the customer back",
    assignee: "agent",
    dueAt: null,
    dueText: "",
    said: "I will call you back after some time.",
    source: "speech",
    ...extra,
  });

  it("keeps an appointment the agent booked, with the call it was made on", async () => {
    const tenant = newTenant();
    const { callId, event } = newCall(tenant);
    await event("call_started", { owner: "Rahul Sharma", pet: "Bruno" });
    const dueAt = inHours(20);
    expect((await event("commitment", appointment(dueAt))).status).toBe(202);

    const body = await list(tenant.viewer);
    expect(body.total).toBe(1);
    const [made] = body.commitments;
    expect(made).toMatchObject({
      callId,
      kind: "appointment",
      what: "clinic visit",
      assignee: "clinic",
      dueText: "6 PM tomorrow",
      dueSaid: true,
      source: "tool",
      status: "open",
      closedAt: null,
      said: null,
    });
    expect(new Date(made.dueAt).toISOString()).toBe(dueAt);
    expect(made.call).toMatchObject({ direction: "inbound", owner: "Rahul Sharma", pet: "Bruno" });
    expect(body.summary).toEqual({ open: 1, overdue: 0, done: 0, cancelled: 0, keptOnTime: 0, outOf: 0 });

    // And it is on the call's own page.
    const call: any = await (await fetch(`${baseUrl}/api/calls/${callId}`, { headers: bearer(tenant.viewer) })).json();
    expect(call.commitments.map((c: any) => c.id)).toEqual([made.id]);
  });

  it("moves a promise sent again under the same key instead of adding another", async () => {
    const tenant = newTenant();
    const { event } = newCall(tenant);
    await event("commitment", appointment(inHours(20)));
    const later = inHours(21);
    await event("commitment", appointment(later, { dueText: "7 PM tomorrow" }));
    // Another kind of appointment on the same call is a second promise.
    await event("commitment", appointment(inHours(30), { key: "appointment:video consultation", what: "video consultation" }));

    const body = await list(tenant.operator);
    expect(body.commitments.map((c: any) => [c.what, c.dueText])).toEqual([
      ["clinic visit", "7 PM tomorrow"],
      ["video consultation", "6 PM tomorrow"],
    ]);
    expect(new Date(body.commitments[0].dueAt).toISOString()).toBe(later);
  });

  it("gives a promise with no time a deadline of its own, and keeps it when the promise comes again", async () => {
    const tenant = newTenant();
    const { event } = newCall(tenant, "outbound");
    const before = Date.now();
    await event("commitment", callback());
    const first = (await list(tenant.operator)).commitments[0];
    expect(first.dueSaid).toBe(false);
    const due = new Date(first.dueAt).getTime();
    expect(due).toBeGreaterThanOrEqual(before + 24 * HOUR - 5000);
    expect(due).toBeLessThanOrEqual(Date.now() + 24 * HOUR + 5000);

    // call_ended brings every promise once more; the deadline does not slide.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await event("call_ended", { reason: "silence_timeout", commitments: [callback()] });
    const again = (await list(tenant.operator)).commitments;
    expect(again).toHaveLength(1);
    expect(again[0].dueAt).toBe(first.dueAt);

    // Said with a time after all: that time is the deadline now.
    const at = inHours(3);
    await event("commitment", callback({ dueAt: at, dueText: "6 PM", said: "I will call you back at 6 PM." }));
    const timed = (await list(tenant.operator)).commitments[0];
    expect(timed.dueSaid).toBe(true);
    expect(new Date(timed.dueAt).toISOString()).toBe(at);
  });

  it("masks a phone number in the sentence it keeps", async () => {
    const tenant = newTenant();
    const { event } = newCall(tenant);
    await event("commitment", callback({ said: "I will call you back on 98765 43210 at 6 PM." }));
    const [made] = (await list(tenant.operator)).commitments;
    expect(made.said).toBe("I will call you back on [number] at 6 PM.");
  });

  it("records a promise that only arrives with the end of the call, and still ends the call", async () => {
    const tenant = newTenant();
    const { callId, event } = newCall(tenant);
    await event("call_started", {});
    await event("commitment", appointment(inHours(20)));
    const res = await event("call_ended", {
      phase: "Ended",
      commitments: [
        appointment(inHours(20)),                       // already known
        callback(),                                      // its own event was lost
        { kind: "callback", what: "no key or source" },  // malformed: skipped
        "nonsense",
      ],
    });
    expect(res.status).toBe(202);

    const body = await list(tenant.operator);
    expect(body.commitments.map((c: any) => c.kind).sort()).toEqual(["appointment", "callback"]);
    const call = await prisma.call.findUnique({ where: { callId } });
    expect(call?.status).toBe("ended");
  });

  it("refuses a commitment event that does not say what was promised", async () => {
    const tenant = newTenant();
    const { event } = newCall(tenant);
    const res = await event("commitment", { kind: "appointment", what: "clinic visit" });
    expect(res.status).toBe(400);
    expect((await list(tenant.operator)).total).toBe(0);
  });

  it("lets an operator mark a promise done, and counts it as kept on time", async () => {
    const tenant = newTenant();
    const { event } = newCall(tenant);
    await event("commitment", appointment(inHours(20)));
    const [made] = (await list(tenant.operator)).commitments;

    // A viewer reads only.
    expect((await patch(tenant.viewer, made.id, { status: "done" })).status).toBe(403);

    const res = await patch(tenant.operator, made.id, { status: "done", note: "entered in the clinic calendar" });
    expect(res.status).toBe(200);
    const done: any = await res.json();
    expect(done).toMatchObject({ status: "done", note: "entered in the clinic calendar" });
    expect(done.closedBy).toMatch(/^operator-.*@example\.test$/);
    expect(done.closedAt).not.toBeNull();

    expect((await list(tenant.operator)).total).toBe(0);            // nothing open
    const closed = await list(tenant.operator, "?status=done");
    expect(closed.commitments.map((c: any) => c.id)).toEqual([made.id]);
    expect(closed.summary).toEqual({ open: 0, overdue: 0, done: 1, cancelled: 0, keptOnTime: 1, outOf: 1 });
  });

  it("does not reopen a closed promise when the agent sends it again", async () => {
    const tenant = newTenant();
    const { event } = newCall(tenant);
    await event("commitment", appointment(inHours(20)));
    const [made] = (await list(tenant.operator)).commitments;
    await patch(tenant.admin, made.id, { status: "cancelled", note: "customer called to cancel" });

    await event("commitment", appointment(inHours(22), { dueText: "8 PM tomorrow" }));
    await event("call_ended", { commitments: [appointment(inHours(22))] });

    const all = (await list(tenant.operator, "?status=all")).commitments;
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ status: "cancelled", dueText: "6 PM tomorrow", note: "customer called to cancel" });
  });

  it("shows what is overdue first, and counts a promise done late as not kept", async () => {
    const tenant = newTenant();
    const first = newCall(tenant);
    const second = newCall(tenant, "outbound");
    await first.event("commitment", appointment(inHours(20)));
    await second.event("commitment", callback());
    // The callback's deadline passed two hours ago.
    await prisma.commitment.updateMany({
      where: { callId: second.callId },
      data: { dueAt: new Date(Date.now() - 2 * HOUR) },
    });

    const open = await list(tenant.operator);
    expect(open.commitments.map((c: any) => c.kind)).toEqual(["callback", "appointment"]);
    expect(open.summary).toMatchObject({ open: 2, overdue: 1, keptOnTime: 0, outOf: 1 });
    const overdue = await list(tenant.operator, "?status=overdue");
    expect(overdue.commitments.map((c: any) => c.kind)).toEqual(["callback"]);

    // Done now, which is after it was due.
    await patch(tenant.operator, overdue.commitments[0].id, { status: "done" });
    const after = await list(tenant.operator);
    expect(after.summary).toEqual({ open: 1, overdue: 0, done: 1, cancelled: 0, keptOnTime: 0, outOf: 1 });
  });

  it("opens a promise again, clearing who closed it", async () => {
    const tenant = newTenant();
    const { event } = newCall(tenant);
    await event("commitment", appointment(inHours(20)));
    const [made] = (await list(tenant.operator)).commitments;
    await patch(tenant.operator, made.id, { status: "done" });

    const res = await patch(tenant.operator, made.id, { status: "open" });
    expect(await res.json()).toMatchObject({ status: "open", closedAt: null, closedBy: null });
    expect((await list(tenant.operator)).total).toBe(1);
  });

  it("keeps one company's promises out of another's reach", async () => {
    const mine = newTenant();
    const theirs = newTenant();
    const { event } = newCall(mine);
    await event("commitment", appointment(inHours(20)));
    const [made] = (await list(mine.operator)).commitments;

    expect((await list(theirs.admin, "?status=all")).total).toBe(0);
    expect((await patch(theirs.admin, made.id, { status: "done" })).status).toBe(404);
    expect((await list(mine.operator)).commitments[0].status).toBe("open");

    // Signed out, nothing is readable.
    expect((await fetch(`${baseUrl}/api/commitments`)).status).toBe(401);
  });

  it("refuses a status that is not one, and an unknown promise", async () => {
    const tenant = newTenant();
    expect((await patch(tenant.operator, "missing", { status: "done" })).status).toBe(404);
    expect((await patch(tenant.operator, "missing", { status: "overdue" })).status).toBe(400);
    const res = await fetch(`${baseUrl}/api/commitments?status=late`, { headers: bearer(tenant.operator) });
    expect(res.status).toBe(400);
  });
});
