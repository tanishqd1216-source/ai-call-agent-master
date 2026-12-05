// Response bodies are asserted structurally, so they are read as `any` here.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../lib/prisma.js";
import { STALE_CALL_MS } from "../lib/staleCalls.js";
import { bearer, createApiKey, createTenant, hasTestDb, json, postEvent, startServer, uid, type Tenant } from "./helpers.js";

describe.skipIf(!hasTestDb)("calls whose agent stopped reporting (integration)", () => {
  let baseUrl: string;
  let close: () => Promise<void>;
  // Each test works in a company of its own, so one test's call is never the
  // call another test's reviewer is handed. They are all made up front:
  // creating one hashes three passwords, which is slow when the other test
  // files are running at the same time.
  let spare: Tenant[];
  const newTenant = (): Tenant => spare.pop()!;

  beforeAll(async () => {
    ({ baseUrl, close } = await startServer());
    spare = await Promise.all(Array.from({ length: 6 }, () => createTenant(baseUrl)));
  }, 60_000);

  afterAll(async () => {
    await close();
  });

  const get = (path: string, token: string) => fetch(`${baseUrl}${path}`, { headers: bearer(token) });

  const claim = (apiKey: string) =>
    fetch(`${baseUrl}/api/agent/reviews/claim`, { method: "POST", headers: json({ "X-Api-Key": apiKey }), body: "{}" });

  // A call that started `startedAgoMs` ago, had two lines said and one turn
  // reported, the last of them `quietForMs` ago, and was never ended.
  async function unfinishedCall(tenant: Tenant, startedAgoMs: number, quietForMs: number): Promise<{ callId: string; lastHeard: Date }> {
    const callId = `call-${uid()}`;
    const event = (eventType: string, payload: unknown) =>
      postEvent(baseUrl, tenant.apiKey, { callId, direction: "outbound", eventType, payload });
    await event("call_started", {});
    await event("transcript", { seq: 0, role: "assistant", text: "Hello, am I speaking with Rahul?" });
    await event("transcript", { seq: 1, role: "user", text: "Yeah, that's all I was looking for." });
    await event("turn", { turn: 1 });

    const startedAt = new Date(Date.now() - startedAgoMs);
    const lastHeard = new Date(Date.now() - quietForMs);
    await prisma.call.update({ where: { callId }, data: { startedAt } });
    await prisma.callEvent.updateMany({ where: { callId }, data: { createdAt: startedAt } });
    await prisma.callTurn.updateMany({ where: { callId }, data: { createdAt: startedAt } });
    await prisma.callTranscriptLine.updateMany({ where: { callId, seq: 0 }, data: { createdAt: startedAt } });
    await prisma.callTranscriptLine.updateMany({ where: { callId, seq: 1 }, data: { createdAt: lastHeard } });
    return { callId, lastHeard };
  }

  it("closes a call that went quiet, at the moment it was last heard from, and hands it to the reviewer", async () => {
    const tenant = newTenant();
    const reviewerKey = (await createApiKey(tenant.companyId, ["calls:review"])).key;
    const { callId, lastHeard } = await unfinishedCall(tenant, STALE_CALL_MS + 120_000, STALE_CALL_MS + 30_000);

    const res = await claim(reviewerKey);
    expect(res.status).toBe(200);
    const claimed: any = await res.json();
    expect(claimed.callId).toBe(callId);
    expect(claimed.transcript).toHaveLength(2);

    const detail: any = await (await get(`/api/calls/${callId}`, tenant.viewer)).json();
    expect(detail.status).toBe("ended");
    expect(new Date(detail.endedAt).getTime()).toBe(lastHeard.getTime());
    const ended = detail.events.filter((e: any) => e.eventType === "call_ended");
    expect(ended).toHaveLength(1);
    expect(JSON.parse(ended[0].payload)).toEqual({ reason: "agent_stopped", closedBy: "dashboard" });
  });

  it("closes it when someone opens the calls, without a reviewer running", async () => {
    const tenant = newTenant();
    const { callId } = await unfinishedCall(tenant, STALE_CALL_MS + 120_000, STALE_CALL_MS + 30_000);

    const list: any = await (await get("/api/calls", tenant.viewer)).json();
    expect(list.calls.find((c: any) => c.callId === callId)).toMatchObject({ status: "ended" });

    const insights: any = await (await get("/api/insights", tenant.viewer)).json();
    expect(insights.reviews.awaitingReview).toBe(1);
  });

  it("leaves a call alone while its agent is still reporting", async () => {
    const tenant = newTenant();
    const reviewerKey = (await createApiKey(tenant.companyId, ["calls:review"])).key;
    // A long call: started well over the limit ago, last line a minute ago.
    const { callId } = await unfinishedCall(tenant, STALE_CALL_MS * 4, 60_000);

    expect((await claim(reviewerKey)).status).toBe(204);
    const detail: any = await (await get(`/api/calls/${callId}`, tenant.viewer)).json();
    expect(detail.status).toBe("in_progress");
    expect(detail.endedAt).toBeNull();
  });

  it("does not close another company's call", async () => {
    const [mine, theirs] = [newTenant(), newTenant()];
    const { callId } = await unfinishedCall(theirs, STALE_CALL_MS + 120_000, STALE_CALL_MS + 30_000);

    await get("/api/calls", mine.viewer);
    expect((await prisma.call.findUnique({ where: { callId } }))?.status).toBe("in_progress");
  });

  it("lets the agent's own call_ended stand when it arrives after all", async () => {
    const tenant = newTenant();
    const { callId } = await unfinishedCall(tenant, STALE_CALL_MS + 120_000, STALE_CALL_MS + 30_000);
    await get("/api/calls", tenant.viewer);

    const before = Date.now();
    await postEvent(baseUrl, tenant.apiKey, { callId, direction: "outbound", eventType: "call_ended", payload: {} });
    const call = await prisma.call.findUnique({ where: { callId } });
    expect(call?.status).toBe("ended");
    expect(call!.endedAt!.getTime()).toBeGreaterThanOrEqual(before - 1_000);
  });
});
