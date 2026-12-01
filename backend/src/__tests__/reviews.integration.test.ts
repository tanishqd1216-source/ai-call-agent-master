// Response bodies are asserted structurally, so they are read as `any` here.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../lib/prisma.js";
import { bearer, createApiKey, createTenant, hasTestDb, json, postEvent, startServer, uid, type Tenant } from "./helpers.js";

describe.skipIf(!hasTestDb)("transcripts, call reviews and insights (integration)", () => {
  let baseUrl: string;
  let close: () => Promise<void>;
  let a: Tenant;
  let b: Tenant;
  let reviewerKey: string;
  let reviewerKeyB: string;

  beforeAll(async () => {
    ({ baseUrl, close } = await startServer());
    [a, b] = await Promise.all([createTenant(baseUrl), createTenant(baseUrl)]);
    reviewerKey = (await createApiKey(a.companyId, ["calls:review"])).key;
    reviewerKeyB = (await createApiKey(b.companyId, ["calls:review"])).key;
  });

  afterAll(async () => {
    await close();
  });

  const say = (apiKey: string, callId: string, seq: number, role: "user" | "assistant", text: string) =>
    postEvent(baseUrl, apiKey, { callId, direction: "inbound", eventType: "transcript", payload: { seq, role, text } });

  const reviewer = (path: string, apiKey: string | null, body: unknown = {}) =>
    fetch(`${baseUrl}/api/agent/reviews/${path}`, {
      method: "POST",
      headers: json(apiKey ? { "X-Api-Key": apiKey } : {}),
      body: JSON.stringify(body),
    });

  const get = (path: string, token: string) => fetch(`${baseUrl}${path}`, { headers: bearer(token) });

  // A call with a transcript that ended `agoMs` ago.
  async function finishedCall(tenant: Tenant, agoMs = 60_000, category?: string): Promise<string> {
    const callId = `call-${uid()}`;
    await postEvent(baseUrl, tenant.apiKey, { callId, direction: "inbound", eventType: "call_started", payload: {} });
    await say(tenant.apiKey, callId, 0, "assistant", "Hello, this is Aarya from Vetic. How can I help?");
    await say(tenant.apiKey, callId, 1, "user", "My dog got a rash after grooming.");
    await postEvent(baseUrl, tenant.apiKey, {
      callId,
      direction: "inbound",
      eventType: "call_ended",
      payload: category ? { category } : {},
    });
    // A 90-second call that ended agoMs ago.
    const endedAt = new Date(Date.now() - agoMs);
    await prisma.call.update({
      where: { callId },
      data: { startedAt: new Date(endedAt.getTime() - 90_000), endedAt },
    });
    return callId;
  }

  const goodReview = {
    status: "done",
    summary: "The caller reported a rash after grooming; a free clinic visit was booked.",
    sentiment: "positive",
    resolved: "yes",
    model: "gpt-4o-mini",
    ruleResults: [
      { rule: "EMPATHY_ACKNOWLEDGMENT", result: "PASS", reason: "Acknowledged the worry." },
      { rule: "NO_ETA", result: "FAIL", reason: "Said the team would call within two days." },
      { rule: "ZERO_REFUND", result: "N/A", reason: "No refund was asked for." },
    ],
  };

  describe("transcripts", () => {
    it("stores each line in order, masks phone numbers, and replaces a resent line", async () => {
      const callId = `call-${uid()}`;
      expect((await say(a.apiKey, callId, 1, "user", "It is 98765 43210, nine eight seven six five."))).toMatchObject({ status: 202 });
      expect((await say(a.apiKey, callId, 0, "assistant", "Hello."))).toMatchObject({ status: 202 });
      expect((await say(a.apiKey, callId, 2, "assistant", "First draft"))).toMatchObject({ status: 202 });
      expect((await say(a.apiKey, callId, 2, "assistant", "Thank you."))).toMatchObject({ status: 202 });

      const detail: any = await (await get(`/api/calls/${callId}`, a.viewer)).json();
      expect(detail.transcript).toEqual([
        { seq: 0, role: "agent", text: "Hello." },
        // Written and spoken digits run together, so they are masked as one.
        { seq: 1, role: "caller", text: "It is [number]." },
        { seq: 2, role: "agent", text: "Thank you." },
      ]);
      // A number said in one line is never stored unmasked.
      const stored = await prisma.callTranscriptLine.findMany({ where: { callId } });
      expect(JSON.stringify(stored)).not.toContain("98765");
      expect(await prisma.callEvent.count({ where: { callId, eventType: "transcript" } })).toBe(0);
    });

    it("masks a number the transcriber split across lines, whichever order the lines arrive in", async () => {
      // The pieces from a real call: "90" is too short to mask until the rest arrives.
      const inOrder = `call-${uid()}`;
      await say(a.apiKey, inOrder, 0, "assistant", "Can you confirm your mobile number?");
      await say(a.apiKey, inOrder, 1, "user", "Yeah, mobile number is 90");
      await say(a.apiKey, inOrder, 2, "user", "00000002");
      await say(a.apiKey, inOrder, 3, "assistant", "Thank you.");

      const outOfOrder = `call-${uid()}`;
      await say(a.apiKey, outOfOrder, 1, "user", "Zero Two");
      await say(a.apiKey, outOfOrder, 0, "user", "My mobile number is 90000000");

      const first: any = await (await get(`/api/calls/${inOrder}`, a.viewer)).json();
      expect(first.transcript.map((l: any) => l.text)).toEqual([
        "Can you confirm your mobile number?",
        "Yeah, mobile number is [number]",
        "[number]",
        "Thank you.",
      ]);
      const second: any = await (await get(`/api/calls/${outOfOrder}`, a.viewer)).json();
      expect(second.transcript.map((l: any) => l.text)).toEqual(["My mobile number is [number]", "[number]"]);
    });

    it("rejects a malformed line, and keeps companies apart", async () => {
      const callId = `call-${uid()}`;
      const bad = await postEvent(baseUrl, a.apiKey, {
        callId,
        direction: "inbound",
        eventType: "transcript",
        payload: { seq: 0, role: "narrator", text: "x" },
      });
      expect(bad.status).toBe(400);

      await say(a.apiKey, callId, 0, "user", "Company A's call.");
      expect((await say(b.apiKey, callId, 1, "user", "Company B trying to write."))).toMatchObject({ status: 409 });
      expect((await get(`/api/calls/${callId}`, b.viewer)).status).toBe(404);
    });
  });

  describe("reviews", () => {
    it("guards the reviewer routes by key and scope", async () => {
      expect((await reviewer("claim", null)).status).toBe(401);
      expect((await reviewer("claim", a.admin)).status).toBe(401);
      expect((await reviewer("claim", a.apiKey)).status).toBe(403);
    });

    it("hands out a finished call once, with its transcript, and stores the review", async () => {
      // Still settling (ended 5 seconds ago): not handed out yet.
      const settling = await finishedCall(a, 5_000);
      const callId = await finishedCall(a, 60_000);

      const claimed = await reviewer("claim", reviewerKey);
      expect(claimed.status).toBe(200);
      const work: any = await claimed.json();
      expect(work).toMatchObject({ callId, direction: "inbound" });
      expect(work.transcript).toEqual([
        { role: "agent", text: "Hello, this is Aarya from Vetic. How can I help?" },
        { role: "caller", text: "My dog got a rash after grooming." },
      ]);

      // It is now being reviewed, and the other call is still settling.
      expect((await reviewer("claim", reviewerKey)).status).toBe(204);
      // Another company's reviewer gets nothing of company A's.
      expect((await reviewer("claim", reviewerKeyB)).status).toBe(204);
      expect((await reviewer(callId, reviewerKeyB, goodReview)).status).toBe(404);

      expect((await reviewer(callId, reviewerKey, { status: "done", summary: "x" })).status).toBe(400);
      expect((await reviewer(callId, reviewerKey, goodReview)).status).toBe(200);
      expect((await reviewer(callId, reviewerKey, goodReview)).status).toBe(409);

      const detail: any = await (await get(`/api/calls/${callId}`, a.viewer)).json();
      expect(detail.review).toMatchObject({
        status: "done",
        sentiment: "positive",
        resolved: "yes",
        rulesChecked: 2,
        rulesFailed: ["NO_ETA"],
        model: "gpt-4o-mini",
      });
      const list: any = await (await get(`/api/calls?limit=200`, a.viewer)).json();
      expect(list.calls.find((c: any) => c.callId === callId).review).toMatchObject({ sentiment: "positive" });

      await prisma.call.update({ where: { callId: settling }, data: { endedAt: new Date(Date.now() - 60_000) } });
      const next: any = await (await reviewer("claim", reviewerKey)).json();
      expect(next.callId).toBe(settling);
      await reviewer(settling, reviewerKey, goodReview);
    });

    it("retries a failed review a limited number of times", async () => {
      const callId = await finishedCall(a);
      for (let attempt = 1; attempt <= 3; attempt++) {
        const work: any = await (await reviewer("claim", reviewerKey)).json();
        expect(work.callId).toBe(callId);
        await reviewer(callId, reviewerKey, { status: "failed", error: "model timed out" });
        // Pretend the retry wait has passed.
        await prisma.callReview.update({
          where: { callId },
          data: { claimedAt: new Date(Date.now() - 6 * 60_000) },
        });
      }
      expect((await reviewer("claim", reviewerKey)).status).toBe(204);
      expect(await prisma.callReview.findUnique({ where: { callId } })).toMatchObject({ status: "failed", attempts: 3 });
    });

    it("takes back a review its reviewer abandoned", async () => {
      const callId = await finishedCall(a);
      expect(((await (await reviewer("claim", reviewerKey)).json()) as any).callId).toBe(callId);
      await prisma.callReview.update({ where: { callId }, data: { claimedAt: new Date(Date.now() - 11 * 60_000) } });
      expect(((await (await reviewer("claim", reviewerKey)).json()) as any).callId).toBe(callId);
      await reviewer(callId, reviewerKey, goodReview);
    });

    it("takes the call's category from the review when the reviewer gives one", async () => {
      // The agent reported nothing on the first call and its own category on the second.
      const uncategorised = await finishedCall(a);
      const agentCategorised = await finishedCall(a, 60_000, "Reported by the agent");
      const third = await finishedCall(a, 60_000, "Reported by the agent");
      for (let i = 0; i < 3; i++) {
        expect((await reviewer("claim", reviewerKey)).status).toBe(200);
      }

      expect((await reviewer(uncategorised, reviewerKey, { ...goodReview, category: "  " })).status).toBe(400);
      expect((await reviewer(uncategorised, reviewerKey, { ...goodReview, category: "Grooming Related Issue" })).status).toBe(200);
      expect((await reviewer(agentCategorised, reviewerKey, { ...goodReview, category: "Grooming Related Issue" })).status).toBe(200);
      // A review that names no category leaves the call's own alone.
      expect((await reviewer(third, reviewerKey, goodReview)).status).toBe(200);
      // A failed review cannot set one.
      const failing = await finishedCall(a);
      expect(((await (await reviewer("claim", reviewerKey)).json()) as any).callId).toBe(failing);
      await reviewer(failing, reviewerKey, { status: "failed", error: "model timed out", category: "Grooming Related Issue" });

      const category = async (callId: string) =>
        ((await (await get(`/api/calls/${callId}`, a.viewer)).json()) as any).category;
      expect(await category(uncategorised)).toBe("Grooming Related Issue");
      expect(await category(agentCategorised)).toBe("Grooming Related Issue");
      expect(await category(third)).toBe("Reported by the agent");
      expect(await category(failing)).toBeNull();
    });

    it("skips calls with no transcript", async () => {
      const callId = `call-${uid()}`;
      await postEvent(baseUrl, a.apiKey, { callId, direction: "inbound", eventType: "call_started", payload: {} });
      await postEvent(baseUrl, a.apiKey, { callId, direction: "inbound", eventType: "call_ended", payload: {} });
      await prisma.call.update({ where: { callId }, data: { endedAt: new Date(Date.now() - 60_000) } });
      expect((await reviewer("claim", reviewerKey)).status).toBe(204);
    });
  });

  describe("insights", () => {
    it("computes figures from the company's own calls and reviews only", async () => {
      const tenant = await createTenant(baseUrl);
      const key = (await createApiKey(tenant.companyId, ["calls:review"])).key;

      const empty: any = await (await get("/api/insights", tenant.viewer)).json();
      expect(empty).toMatchObject({
        days: 30,
        reviewer: { online: false },
        calls: { total: 0, ended: 0 },
        reviews: { reviewed: 0, awaitingReview: 0 },
      });
      expect(empty.calls.perDay).toHaveLength(30);

      await finishedCall(tenant, 60_000, "Rash or allergy after grooming");
      await finishedCall(tenant, 60_000, "Rash or allergy after grooming");
      const reviewed: string = ((await (await reviewer("claim", key)).json()) as any).callId;
      await reviewer(reviewed, key, goodReview);
      await prisma.callTurn.createMany({
        data: [1.0, 2.0, 3.0].map((s, i) => ({ callId: reviewed, turn: i + 1, responseLatencySeconds: s })),
      });

      const stats: any = await (await get("/api/insights?days=7", tenant.viewer)).json();
      expect(stats).toMatchObject({
        days: 7,
        truncated: false,
        reviewer: { online: true },
        calls: { total: 2, ended: 2, withTranscript: 2, byDirection: [{ key: "inbound", count: 2 }] },
        latency: { turns: 3, avgSeconds: 2, p50Seconds: 2, p90Seconds: 3 },
        reviews: {
          reviewed: 1,
          awaitingReview: 1,
          sentiment: [{ key: "positive", count: 1 }],
          resolved: [{ key: "yes", count: 1 }],
          noRuleBroken: 0,
        },
      });
      expect(stats.calls.categories).toEqual([{ key: "Rash or allergy after grooming", count: 2 }]);
      expect(stats.calls.perDay.reduce((n: number, d: any) => n + d.count, 0)).toBe(2);
      expect(stats.reviews.rules).toEqual([
        { rule: "NO_ETA", applied: 1, failed: 1 },
        { rule: "EMPATHY_ACKNOWLEDGMENT", applied: 1, failed: 0 },
      ]);
      expect(stats.calls.avgDurationSeconds).toBeCloseTo(90, 0);

      expect((await get("/api/insights?days=12", tenant.viewer)).status).toBe(400);
      expect((await fetch(`${baseUrl}/api/insights`)).status).toBe(401);
    });
  });

  it("gives new API keys the reviewer scope by default", async () => {
    const res = await fetch(`${baseUrl}/api/api-keys`, {
      method: "POST",
      headers: json(bearer(a.admin)),
      body: JSON.stringify({ name: "default scopes" }),
    });
    const created: any = await res.json();
    expect(created.scopes).toContain("calls:review");
  });
});
