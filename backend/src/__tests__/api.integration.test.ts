// Response bodies are asserted structurally, so they are read as `any` here.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../lib/prisma.js";
import {
  bearer,
  createApiKey,
  createTenant,
  hasTestDb,
  json,
  postEvent,
  startServer,
  uid,
  type Tenant,
} from "./helpers.js";

// Needs a migrated Postgres at TEST_DATABASE_URL (see README). Skipped
// otherwise so `npm test` still runs the pure unit tests anywhere.
describe.skipIf(!hasTestDb)("API (integration)", () => {
  let baseUrl: string;
  let close: () => Promise<void>;
  let a: Tenant;
  let b: Tenant;

  beforeAll(async () => {
    ({ baseUrl, close } = await startServer());
    [a, b] = await Promise.all([createTenant(baseUrl), createTenant(baseUrl)]);
  });

  afterAll(async () => {
    await close();
  });

  const get = (path: string, headers: Record<string, string> = {}) =>
    fetch(`${baseUrl}${path}`, { headers });

  describe("event ingestion", () => {
    it("rejects a request with no API key", async () => {
      const callId = `call-${uid()}`;
      const res = await postEvent(baseUrl, null, { callId, direction: "inbound", eventType: "call_started" });
      expect(res.status).toBe(401);
      expect(await prisma.call.findUnique({ where: { callId } })).toBeNull();
    });

    it("rejects an unknown API key", async () => {
      const res = await postEvent(baseUrl, "mrd_not-a-real-key", {
        callId: `call-${uid()}`,
        direction: "inbound",
        eventType: "call_started",
      });
      expect(res.status).toBe(401);
    });

    it("rejects a user session token presented as an API key", async () => {
      const res = await postEvent(baseUrl, a.admin, {
        callId: `call-${uid()}`,
        direction: "inbound",
        eventType: "call_started",
      });
      expect(res.status).toBe(401);
    });

    it("rejects a revoked API key", async () => {
      const { id, key } = await createApiKey(a.companyId);
      await prisma.apiKey.update({ where: { id }, data: { revokedAt: new Date() } });
      const res = await postEvent(baseUrl, key, {
        callId: `call-${uid()}`,
        direction: "inbound",
        eventType: "call_started",
      });
      expect(res.status).toBe(401);
    });

    it("rejects a key without the events:write scope", async () => {
      const { key } = await createApiKey(a.companyId, ["integrations:read"]);
      const res = await postEvent(baseUrl, key, {
        callId: `call-${uid()}`,
        direction: "inbound",
        eventType: "call_started",
      });
      expect(res.status).toBe(403);
    });

    it("rejects a malformed event", async () => {
      const res = await postEvent(baseUrl, a.apiKey, { callId: "x", direction: "sideways", eventType: "turn" });
      expect(res.status).toBe(400);
    });

    it("persists a full call lifecycle under the key's company", async () => {
      const callId = `call-${uid()}`;
      const started = await postEvent(baseUrl, a.apiKey, {
        callId,
        direction: "outbound",
        eventType: "call_started",
        payload: { owner: "Priya", pet: "Milo" },
      });
      expect(started.status).toBe(202);
      await postEvent(baseUrl, a.apiKey, {
        callId,
        direction: "outbound",
        eventType: "turn",
        payload: { turn: 1, responseLatencySeconds: 0.8, inputTokens: 100, outputTokens: 20 },
      });
      await postEvent(baseUrl, a.apiKey, {
        callId,
        direction: "outbound",
        eventType: "call_ended",
        payload: { resolution: "resolved" },
      });

      const res = await get(`/api/calls/${callId}`, bearer(a.viewer));
      expect(res.status).toBe(200);
      const call = await res.json() as any;
      expect(call).toMatchObject({
        callId,
        companyId: a.companyId,
        status: "ended",
        owner: "Priya",
        pet: "Milo",
        resolution: "resolved",
      });
      expect(call.turns).toHaveLength(1);
      expect(call.events.map((e: { eventType: string }) => e.eventType)).toEqual([
        "call_started",
        "call_ended",
      ]);
    });

    it("does not let one company write to another company's call", async () => {
      const callId = `call-${uid()}`;
      await postEvent(baseUrl, a.apiKey, {
        callId,
        direction: "inbound",
        eventType: "call_started",
        payload: { owner: "Original" },
      });

      const hijack = await postEvent(baseUrl, b.apiKey, {
        callId,
        direction: "inbound",
        eventType: "call_ended",
        payload: { owner: "Hijacked", resolution: "tampered" },
      });
      expect(hijack.status).toBe(409);

      const call = await prisma.call.findUnique({ where: { callId }, include: { events: true } });
      expect(call).toMatchObject({ companyId: a.companyId, owner: "Original", status: "in_progress" });
      expect(call!.resolution).toBeNull();
      expect(call!.events).toHaveLength(1);
    });
  });

  describe("call history", () => {
    let aCallId: string;
    let bCallId: string;

    beforeAll(async () => {
      aCallId = `call-${uid()}`;
      bCallId = `call-${uid()}`;
      for (const [key, callId, tokens] of [
        [a.apiKey, aCallId, 11],
        [b.apiKey, bCallId, 5000],
      ] as const) {
        await postEvent(baseUrl, key, { callId, direction: "inbound", eventType: "call_started" });
        await postEvent(baseUrl, key, {
          callId,
          direction: "inbound",
          eventType: "turn",
          payload: { turn: 1, inputTokens: tokens, outputTokens: tokens },
        });
      }
    });

    it.each(["/api/calls", "/api/calls/stats", "/api/calls/anything"])(
      "requires a session for %s",
      async (path) => {
        expect((await get(path)).status).toBe(401);
        expect((await get(path, bearer("not-a-session"))).status).toBe(401);
        expect((await get(path, { "X-Api-Key": a.apiKey })).status).toBe(401);
      },
    );

    it("lists only the caller's own company's calls", async () => {
      const res = await get("/api/calls?limit=200", bearer(a.operator));
      expect(res.status).toBe(200);
      const body = await res.json() as any;
      const ids = body.calls.map((c: { callId: string }) => c.callId);
      expect(ids).toContain(aCallId);
      expect(ids).not.toContain(bCallId);
      expect(body.calls.every((c: { companyId: string }) => c.companyId === a.companyId)).toBe(true);
      expect(body.total).toBe(body.calls.length);
    });

    it("returns 404 for another company's call", async () => {
      expect((await get(`/api/calls/${bCallId}`, bearer(a.admin))).status).toBe(404);
      expect((await get(`/api/calls/${bCallId}`, bearer(b.viewer))).status).toBe(200);
    });

    it("computes stats from the caller's own company only", async () => {
      const fresh = await createTenant(baseUrl);
      const callId = `call-${uid()}`;
      await postEvent(baseUrl, fresh.apiKey, { callId, direction: "outbound", eventType: "call_started" });
      await postEvent(baseUrl, fresh.apiKey, {
        callId,
        direction: "outbound",
        eventType: "turn",
        payload: { turn: 1, inputTokens: 7, outputTokens: 3, responseLatencySeconds: 1.5 },
      });

      const stats = await (await get("/api/calls/stats", bearer(fresh.viewer))).json() as any;
      expect(stats).toMatchObject({
        totalCalls: 1,
        totalTurns: 1,
        totalInputTokens: 7,
        totalOutputTokens: 3,
        avgResponseLatencySeconds: 1.5,
      });
      expect(stats.byDirection).toEqual([{ direction: "outbound", _count: 1 }]);
    });
  });

  describe("departments", () => {
    let aDept: string;
    let bDept: string;

    beforeAll(async () => {
      // The same slug in two companies must be allowed.
      const [da, db] = await Promise.all(
        [a, b].map((t) =>
          prisma.department.create({
            data: {
              companyId: t.companyId,
              name: "Support",
              slug: "support",
              agents: { create: { name: "Inbound Agent", companyId: t.companyId } },
            },
          }),
        ),
      );
      aDept = da.id;
      bDept = db.id;
    });

    it("requires a session", async () => {
      expect((await get("/api/departments")).status).toBe(401);
    });

    it("lists only the caller's own company's departments", async () => {
      const list = await (await get("/api/departments", bearer(a.viewer))).json() as any;
      expect(list.map((d: { id: string }) => d.id)).toEqual([aDept]);
    });

    it("returns 404 for another company's department", async () => {
      expect((await get(`/api/departments/${bDept}/agents`, bearer(a.admin))).status).toBe(404);
      const own = await (await get(`/api/departments/${aDept}/agents`, bearer(a.admin))).json() as any;
      expect(own.agents).toHaveLength(1);
    });
  });

  describe("integrations", () => {
    const payload = () => ({
      name: `HubSpot ${uid()}`,
      kind: "crm",
      provider: "hubspot",
      serverUrl: "https://mcp.example.test/hubspot",
      authToken: "super-secret-token",
    });

    const create = (token: string) =>
      fetch(`${baseUrl}/api/integrations`, {
        method: "POST",
        headers: json(bearer(token)),
        body: JSON.stringify(payload()),
      });

    it("only lets admins create, update or delete", async () => {
      expect((await create(a.operator)).status).toBe(403);
      expect((await create(a.viewer)).status).toBe(403);

      const created = await create(a.admin);
      expect(created.status).toBe(201);
      const { id } = await created.json() as any;

      const patch = (token: string) =>
        fetch(`${baseUrl}/api/integrations/${id}`, {
          method: "PATCH",
          headers: json(bearer(token)),
          body: JSON.stringify({ enabled: false }),
        });
      const del = (token: string) =>
        fetch(`${baseUrl}/api/integrations/${id}`, { method: "DELETE", headers: bearer(token) });

      expect((await patch(a.operator)).status).toBe(403);
      expect((await del(a.viewer)).status).toBe(403);
      expect((await get("/api/integrations", bearer(a.viewer))).status).toBe(200);
      expect((await patch(a.admin)).status).toBe(200);
      expect((await del(a.admin)).status).toBe(204);
    });

    it("never returns the auth token to a browser session, and stores it encrypted", async () => {
      const created = await (await create(a.admin)).json() as any;
      expect(created.authTokenSet).toBe(true);
      expect(created).not.toHaveProperty("authToken");

      const list = await get("/api/integrations", bearer(a.admin));
      expect(await list.text()).not.toContain("super-secret-token");

      const row = await prisma.integration.findUnique({ where: { id: created.id } });
      expect(row!.authToken).not.toContain("super-secret-token");
    });

    it("isolates integrations between companies", async () => {
      const { id } = await (await create(b.admin)).json() as any;

      const list = await (await get("/api/integrations", bearer(a.admin))).json() as any;
      expect(list.map((i: { id: string }) => i.id)).not.toContain(id);

      const patch = await fetch(`${baseUrl}/api/integrations/${id}`, {
        method: "PATCH",
        headers: json(bearer(a.admin)),
        body: JSON.stringify({ serverUrl: "https://attacker.example.test" }),
      });
      expect(patch.status).toBe(404);
      const del = await fetch(`${baseUrl}/api/integrations/${id}`, {
        method: "DELETE",
        headers: bearer(a.admin),
      });
      expect(del.status).toBe(404);

      const row = await prisma.integration.findUnique({ where: { id } });
      expect(row!.serverUrl).toBe("https://mcp.example.test/hubspot");
    });

    it("serves the agent its own company's enabled integrations, decrypted", async () => {
      const t = await createTenant(baseUrl);
      const enabled = await (await create(t.admin)).json() as any;
      const disabled = await (await create(t.admin)).json() as any;
      await fetch(`${baseUrl}/api/integrations/${disabled.id}`, {
        method: "PATCH",
        headers: json(bearer(t.admin)),
        body: JSON.stringify({ enabled: false }),
      });
      await create(b.admin);

      const res = await get("/api/agent/integrations", { "X-Api-Key": t.apiKey });
      expect(res.status).toBe(200);
      const list = await res.json() as any;
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ id: enabled.id, authToken: "super-secret-token" });
    });

    it("guards the agent route by key and scope", async () => {
      expect((await get("/api/agent/integrations")).status).toBe(401);
      expect((await get("/api/agent/integrations", bearer(a.admin))).status).toBe(401);
      const { key } = await createApiKey(a.companyId, ["events:write"]);
      expect((await get("/api/agent/integrations", { "X-Api-Key": key })).status).toBe(403);
    });

    it("guards the legacy internal route with the shared secret", async () => {
      const path = `/api/internal/integrations?companyId=${a.companyId}`;
      expect((await get(path)).status).toBe(401);
      expect((await get(path, { "X-Internal-Api-Key": "wrong" })).status).toBe(401);
      expect((await get(path, bearer(a.admin))).status).toBe(401);
      expect((await get(path, { "X-Internal-Api-Key": "test-internal-key" })).status).toBe(200);

      const saved = process.env.INTERNAL_API_KEY;
      delete process.env.INTERNAL_API_KEY;
      try {
        expect((await get(path, { "X-Internal-Api-Key": "" })).status).toBe(401);
        expect((await get(path, { "X-Internal-Api-Key": "undefined" })).status).toBe(401);
      } finally {
        process.env.INTERNAL_API_KEY = saved;
      }
    });
  });

  describe("API key management", () => {
    const create = (token: string, body: Record<string, unknown> = { name: "agent" }) =>
      fetch(`${baseUrl}/api/api-keys`, {
        method: "POST",
        headers: json(bearer(token)),
        body: JSON.stringify(body),
      });

    it("is admin-only", async () => {
      expect((await get("/api/api-keys")).status).toBe(401);
      expect((await get("/api/api-keys", bearer(a.operator))).status).toBe(403);
      expect((await create(a.viewer)).status).toBe(403);
    });

    it("shows the plaintext key once, then only its prefix", async () => {
      const created = await (await create(a.admin)).json() as any;
      expect(created.key).toMatch(/^mrd_/);
      expect(created.key.startsWith(created.prefix)).toBe(true);

      const listText = await (await get("/api/api-keys", bearer(a.admin))).text();
      expect(listText).toContain(created.prefix);
      expect(listText).not.toContain(created.key);
      expect(listText).not.toContain("keyHash");

      const row = await prisma.apiKey.findUnique({ where: { id: created.id } });
      expect(row!.keyHash).not.toBe(created.key);
    });

    it("issues a working key that stops working once revoked", async () => {
      const created = await (await create(a.admin, { name: "events only", scopes: ["events:write"] })).json() as any;
      const event = () =>
        postEvent(baseUrl, created.key, {
          callId: `call-${uid()}`,
          direction: "inbound",
          eventType: "call_started",
        });
      expect((await event()).status).toBe(202);

      const revoke = (token: string) =>
        fetch(`${baseUrl}/api/api-keys/${created.id}`, { method: "DELETE", headers: bearer(token) });
      expect((await revoke(b.admin)).status).toBe(404);
      expect((await event()).status).toBe(202);
      expect((await revoke(a.admin)).status).toBe(204);
      expect((await event()).status).toBe(401);
    });

    it("rejects an unknown scope", async () => {
      expect((await create(a.admin, { name: "x", scopes: ["admin:all"] })).status).toBe(400);
    });
  });

  describe("sessions", () => {
    it("reports the user's role and company", async () => {
      const me = await (await get("/api/auth/me", bearer(a.viewer))).json() as any;
      expect(me.user.role).toBe("viewer");
      expect(me.company.id).toBe(a.companyId);
    });

    it("rejects an expired session", async () => {
      const t = await createTenant(baseUrl);
      await prisma.session.updateMany({ where: { token: t.viewer }, data: { expiresAt: new Date(0) } });
      expect((await get("/api/auth/me", bearer(t.viewer))).status).toBe(401);
    });

    it("invalidates the session on logout", async () => {
      const t = await createTenant(baseUrl);
      const out = await fetch(`${baseUrl}/api/auth/logout`, { method: "POST", headers: bearer(t.operator) });
      expect(out.status).toBe(204);
      expect((await get("/api/calls", bearer(t.operator))).status).toBe(401);
    });
  });
});
