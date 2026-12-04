// Response bodies are asserted structurally, so they are read as `any` here.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../lib/prisma.js";
import { DEFAULT_DEPARTMENTS } from "../lib/companyDefaults.js";
import { bearer, createTenant, hasTestDb, json, postEvent, startServer, uid, type Tenant } from "./helpers.js";

const PASSWORD = "correct horse battery staple";
const PLATFORM_SECRET = "platform-secret-for-tests-0123456789";

describe.skipIf(!hasTestDb)("audit log, invites, company creation and rate limits (integration)", () => {
  let baseUrl: string;
  let close: () => Promise<void>;
  let a: Tenant;
  let b: Tenant;
  const envBefore = { ...process.env };

  beforeAll(async () => {
    ({ baseUrl, close } = await startServer());
    // Counters from earlier runs must not decide these tests.
    await prisma.rateLimitBucket.deleteMany();
    [a, b] = await Promise.all([createTenant(baseUrl), createTenant(baseUrl)]);
  });

  afterEach(() => {
    for (const name of Object.keys(process.env)) {
      if (name.startsWith("RATE_LIMIT_") || name === "PLATFORM_ADMIN_SECRET") {
        if (envBefore[name] === undefined) delete process.env[name];
        else process.env[name] = envBefore[name];
      }
    }
  });

  afterAll(async () => {
    await close();
  });

  const get = (path: string, token: string) => fetch(`${baseUrl}${path}`, { headers: bearer(token) });
  const send = (method: string, path: string, token: string | null, body?: unknown, extra: Record<string, string> = {}) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: json({ ...(token ? bearer(token) : {}), ...extra }),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const login = (email: string, password: string) => send("POST", "/api/auth/login", null, { email, password });
  const audit = async (token: string, query = "") =>
    ((await (await get(`/api/audit${query}`, token)).json()) as any).entries as any[];

  async function newUser(companyId: string, role: "admin" | "operator" | "viewer" = "operator") {
    const { hashPassword } = await import("../lib/passwords.js");
    const email = `${role}-${uid()}@example.test`;
    const user = await prisma.user.create({
      data: { email, role, companyId, passwordHash: await hashPassword(PASSWORD) },
    });
    return { id: user.id, email };
  }

  describe("audit log", () => {
    it("records sign-ins, failed sign-ins and sign-outs for the company they belong to", async () => {
      const user = await newUser(a.companyId);
      expect((await login(user.email, "not the password")).status).toBe(401);
      const session: any = await (await login(user.email, PASSWORD)).json();
      expect((await send("POST", "/api/auth/logout", session.token)).status).toBe(204);
      // A sign-in attempt for an address nobody has belongs to no company's log.
      expect((await login(`nobody-${uid()}@example.test`, "x")).status).toBe(401);

      const mine = (await audit(a.admin, "?action=auth")).filter((e) => e.actor.label === user.email);
      expect(mine.map((e) => e.action)).toEqual(["auth.logout", "auth.login", "auth.login_failed"]);
      expect(mine[0]).toMatchObject({ actor: { type: "user", id: user.id, label: user.email }, target: null });
      expect(mine[0].ip).toBeTruthy();
      expect((await audit(b.admin)).some((e) => e.actor.label === user.email)).toBe(false);
    });

    it("is for admins only, filters by action and pages backwards", async () => {
      expect((await get("/api/audit", a.operator)).status).toBe(403);
      expect((await get("/api/audit", a.viewer)).status).toBe(403);
      expect((await fetch(`${baseUrl}/api/audit`)).status).toBe(401);
      expect((await get("/api/audit?action=DROP%20TABLE", a.admin)).status).toBe(400);
      expect((await get("/api/audit?limit=0", a.admin)).status).toBe(400);

      const tenant = await createTenant(baseUrl);
      for (let i = 0; i < 3; i++) {
        await send("POST", "/api/api-keys", tenant.admin, { name: `key ${i}` });
      }
      const onlyKeys = await audit(tenant.admin, "?action=api_key.created");
      expect(onlyKeys.map((e) => e.target.label)).toEqual(["key 2", "key 1", "key 0"]);
      expect(onlyKeys[0].detail.scopes).toContain("events:write");

      const first: any = await (await get("/api/audit?action=api_key&limit=2", tenant.admin)).json();
      expect(first.entries).toHaveLength(2);
      expect(first.nextBefore).toBeTruthy();
      const second: any = await (
        await get(`/api/audit?action=api_key&limit=2&before=${encodeURIComponent(first.nextBefore)}`, tenant.admin)
      ).json();
      expect(second.entries.map((e: any) => e.target.label)).toEqual(["key 0"]);
      expect(second.nextBefore).toBeNull();
    });

    it("records keys and connections without ever recording a secret", async () => {
      const tenant = await createTenant(baseUrl);
      const key: any = await (await send("POST", "/api/api-keys", tenant.admin, { name: "voice agent" })).json();
      expect((await send("DELETE", `/api/api-keys/${key.id}`, tenant.admin)).status).toBe(204);
      const integration: any = await (
        await send("POST", "/api/integrations", tenant.admin, {
          name: "CRM",
          kind: "mcp",
          provider: "custom",
          serverUrl: "https://crm.example.test/mcp",
          authToken: "super-secret-token",
        })
      ).json();
      expect(integration.id).toBeTruthy();
      expect(
        (await send("PATCH", `/api/integrations/${integration.id}`, tenant.admin, { authToken: "rotated-secret-token" })).status,
      ).toBe(200);
      expect((await send("DELETE", `/api/integrations/${integration.id}`, tenant.admin)).status).toBe(204);

      const entries = await audit(tenant.admin);
      expect(entries.map((e) => e.action).filter((x) => !x.startsWith("auth."))).toEqual([
        "integration.deleted",
        "integration.updated",
        "integration.created",
        "api_key.revoked",
        "api_key.created",
      ]);
      expect(entries.find((e) => e.action === "integration.updated").detail).toEqual({ changed: ["authToken"] });
      const stored = JSON.stringify(await prisma.auditLog.findMany({ where: { companyId: tenant.companyId } }));
      expect(stored).not.toContain("secret-token");
      expect(stored).not.toContain(key.key);
    });
  });

  describe("invites", () => {
    const invite = (token: string, email: string, role = "operator") => send("POST", "/api/invites", token, { email, role });

    it("lets an admin invite someone, who sets a password and is signed in with that role", async () => {
      const email = `New.Person-${uid()}@Example.test`;
      expect((await invite(a.operator, email)).status).toBe(403);
      expect((await invite(a.admin, "not an email")).status).toBe(400);
      expect((await invite(a.admin, email, "owner")).status).toBe(400);

      const created = await invite(a.admin, email, "viewer");
      expect(created.status).toBe(201);
      const { invite: row, token }: any = await created.json();
      expect(row).toMatchObject({ email: email.toLowerCase(), role: "viewer", status: "pending" });
      // Only a hash of the link's token is kept.
      expect(JSON.stringify(await prisma.userInvite.findMany({ where: { id: row.id } }))).not.toContain(token);

      const lookup: any = await (await fetch(`${baseUrl}/api/invites/lookup/${token}`)).json();
      expect(lookup).toMatchObject({ email: email.toLowerCase(), role: "viewer" });
      expect(lookup.companyName).toMatch(/^Test Co /);

      expect((await send("POST", "/api/invites/accept", null, { token, password: "short" })).status).toBe(400);
      const accepted = await send("POST", "/api/invites/accept", null, { token, name: "New Person", password: PASSWORD });
      expect(accepted.status).toBe(201);
      const session: any = await accepted.json();
      expect(session.user).toMatchObject({ email: email.toLowerCase(), name: "New Person", role: "viewer" });
      expect(session.company.id).toBe(a.companyId);
      expect((await get("/api/auth/me", session.token)).status).toBe(200);
      expect((await login(email, PASSWORD)).status).toBe(200);

      // A link works once.
      expect((await fetch(`${baseUrl}/api/invites/lookup/${token}`)).status).toBe(404);
      expect((await send("POST", "/api/invites/accept", null, { token, password: PASSWORD })).status).toBe(404);

      const entries = await audit(a.admin, "?action=user");
      expect(entries.find((e) => e.action === "user.joined")).toMatchObject({
        actor: { label: email.toLowerCase() },
        detail: { role: "viewer" },
      });
      expect(entries.find((e) => e.action === "user.invited").target.label).toBe(email.toLowerCase());
    });

    it("refuses a link that was revoked, replaced or has run out", async () => {
      const email = `invitee-${uid()}@example.test`;
      const first: any = await (await invite(a.admin, email)).json();
      // Inviting the same address again leaves only the new link working.
      const second: any = await (await invite(a.admin, email, "admin")).json();
      expect((await fetch(`${baseUrl}/api/invites/lookup/${first.token}`)).status).toBe(404);
      expect((await fetch(`${baseUrl}/api/invites/lookup/${second.token}`)).status).toBe(200);

      // Another company's admin cannot revoke it.
      expect((await send("DELETE", `/api/invites/${second.invite.id}`, b.admin)).status).toBe(404);
      expect((await send("DELETE", `/api/invites/${second.invite.id}`, a.admin)).status).toBe(204);
      expect((await send("DELETE", `/api/invites/${second.invite.id}`, a.admin)).status).toBe(404);
      expect((await send("POST", "/api/invites/accept", null, { token: second.token, password: PASSWORD })).status).toBe(404);

      const third: any = await (await invite(a.admin, email)).json();
      await prisma.userInvite.update({ where: { id: third.invite.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await send("POST", "/api/invites/accept", null, { token: third.token, password: PASSWORD })).status).toBe(404);
      expect((await fetch(`${baseUrl}/api/invites/lookup/${"x".repeat(43)}`)).status).toBe(404);
    });

    it("does not invite an address that already has an account", async () => {
      const mine = await newUser(a.companyId);
      const theirs = await newUser(b.companyId);
      const own: any = await (await invite(a.admin, mine.email)).json();
      expect(own.error).toBe("this person is already in your company");
      const other = await invite(a.admin, theirs.email);
      expect(other.status).toBe(409);
      expect(((await other.json()) as any).error).toBe("this email address already has an account");
    });

    it("lists a company's people and its open invites to its admins only", async () => {
      const tenant = await createTenant(baseUrl);
      const email = `pending-${uid()}@example.test`;
      await invite(tenant.admin, email, "operator");
      expect((await get("/api/users", tenant.operator)).status).toBe(403);
      const list: any = await (await get("/api/users", tenant.admin)).json();
      expect(list.users.map((u: any) => u.role).sort()).toEqual(["admin", "operator", "viewer"]);
      expect(list.users[0]).not.toHaveProperty("passwordHash");
      expect(list.invites).toEqual([expect.objectContaining({ email, role: "operator", status: "pending" })]);
      expect(list.invites[0]).not.toHaveProperty("tokenHash");
    });
  });

  describe("people", () => {
    it("lets an admin change a role and remove someone, but not themselves", async () => {
      const tenant = await createTenant(baseUrl);
      const person = await newUser(tenant.companyId, "operator");
      const session: any = await (await login(person.email, PASSWORD)).json();
      const me: any = await (await get("/api/auth/me", tenant.admin)).json();

      expect((await send("PATCH", `/api/users/${person.id}`, tenant.operator, { role: "admin" })).status).toBe(403);
      expect((await send("PATCH", `/api/users/${person.id}`, tenant.admin, { role: "owner" })).status).toBe(400);
      expect((await send("PATCH", `/api/users/${me.user.id}`, tenant.admin, { role: "viewer" })).status).toBe(400);
      expect((await send("DELETE", `/api/users/${me.user.id}`, tenant.admin)).status).toBe(400);
      // Another company's admin cannot touch them.
      expect((await send("PATCH", `/api/users/${person.id}`, b.admin, { role: "viewer" })).status).toBe(404);
      expect((await send("DELETE", `/api/users/${person.id}`, b.admin)).status).toBe(404);

      const changed: any = await (await send("PATCH", `/api/users/${person.id}`, tenant.admin, { role: "viewer" })).json();
      expect(changed.role).toBe("viewer");
      expect(((await (await get("/api/auth/me", session.token)).json()) as any).user.role).toBe("viewer");

      expect((await send("DELETE", `/api/users/${person.id}`, tenant.admin)).status).toBe(204);
      // Removed means signed out everywhere, at once.
      expect((await get("/api/auth/me", session.token)).status).toBe(401);
      expect((await login(person.email, PASSWORD)).status).toBe(401);

      const entries = await audit(tenant.admin, "?action=user");
      expect(entries.map((e) => [e.action, e.target.label, e.detail])).toEqual([
        ["user.removed", person.email, { role: "viewer" }],
        ["user.role_changed", person.email, { from: "operator", to: "viewer" }],
      ]);
    });
  });

  describe("creating a company", () => {
    const create = (secret: string | null, body: unknown) =>
      send("POST", "/api/platform/companies", null, body, secret === null ? {} : { "X-Platform-Secret": secret });

    it("does not exist until a platform secret is configured", async () => {
      delete process.env.PLATFORM_ADMIN_SECRET;
      expect((await create("anything", { name: "X Co", adminEmail: "x@example.test" })).status).toBe(404);
      process.env.PLATFORM_ADMIN_SECRET = "too-short";
      expect((await create("too-short", { name: "X Co", adminEmail: "x@example.test" })).status).toBe(404);
    });

    it("creates the company with its departments and agents and an invite for its first admin", async () => {
      process.env.PLATFORM_ADMIN_SECRET = PLATFORM_SECRET;
      const name = `New Clinic ${uid()}`;
      const adminEmail = `founder-${uid()}@example.test`;

      expect((await create(null, { name, adminEmail })).status).toBe(401);
      expect((await create("wrong-secret-wrong-secret-wrong", { name, adminEmail })).status).toBe(401);
      expect((await create(PLATFORM_SECRET, { name: "x", adminEmail })).status).toBe(400);
      expect(await prisma.company.count({ where: { name } })).toBe(0);

      const res = await create(PLATFORM_SECRET, { name, adminEmail });
      expect(res.status).toBe(201);
      const body: any = await res.json();
      expect(body.company.name).toBe(name);
      expect(body.invite).toMatchObject({ email: adminEmail, role: "admin" });

      const agents = await prisma.agent.findMany({ where: { companyId: body.company.id } });
      expect(await prisma.department.count({ where: { companyId: body.company.id } })).toBe(DEFAULT_DEPARTMENTS.length);
      expect(agents.map((x) => x.key).filter(Boolean).sort()).toEqual(
        DEFAULT_DEPARTMENTS.flatMap((d) => d.agents.flatMap((x) => (x.key ? [x.key] : []))).sort(),
      );
      // Nobody has a password yet: the first admin sets their own.
      expect(await prisma.user.count({ where: { companyId: body.company.id } })).toBe(0);

      const session: any = await (
        await send("POST", "/api/invites/accept", null, { token: body.token, name: "Founder", password: PASSWORD })
      ).json();
      expect(session.user.role).toBe("admin");
      expect(session.company).toEqual(body.company);
      const entries = await audit(session.token);
      expect(entries.map((e) => [e.action, e.actor.type])).toEqual([
        ["user.joined", "user"],
        ["user.invited", "platform"],
        ["company.created", "platform"],
      ]);
      const departments: any = await (await get("/api/departments", session.token)).json();
      expect(departments).toHaveLength(DEFAULT_DEPARTMENTS.length);

      // The name and the address are each taken now.
      expect((await create(PLATFORM_SECRET, { name, adminEmail: `other-${uid()}@example.test` })).status).toBe(409);
      expect((await create(PLATFORM_SECRET, { name: `Other ${uid()}`, adminEmail })).status).toBe(409);
    });

    it("stops guesses at the secret after a few tries", async () => {
      process.env.PLATFORM_ADMIN_SECRET = PLATFORM_SECRET;
      process.env.RATE_LIMIT_PLATFORM_PER_IP = "3";
      await prisma.rateLimitBucket.deleteMany({ where: { key: { startsWith: "platform-ip:" } } });
      for (let i = 0; i < 3; i++) {
        expect((await create(`guess-${i}-guess-guess-guess-guess`, { name: "X Co", adminEmail: "x@example.test" })).status).toBe(401);
      }
      const blocked = await create(PLATFORM_SECRET, { name: `Late ${uid()}`, adminEmail: `late-${uid()}@example.test` });
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    });
  });

  describe("the platform admin", () => {
    // A platform admin's address need not be a deliverable email.
    async function platformAdmin() {
      const { hashPassword } = await import("../lib/passwords.js");
      const home = await prisma.company.create({ data: { name: `Platform Home ${uid()}` } });
      const email = `admin-${uid()}@meridian`;
      const user = await prisma.user.create({
        data: { email, role: "admin", companyId: home.id, platformAdmin: true, passwordHash: await hashPassword(PASSWORD) },
      });
      const session: any = await (await login(email, PASSWORD)).json();
      return { email, id: user.id, homeId: home.id, token: session.token as string, session };
    }
    const me = async (token: string) => (await (await get("/api/auth/me", token)).json()) as any;
    const open = (token: string, companyId: string | null) => send("POST", "/api/platform/open", token, { companyId });

    it("signs in with an address that has no top-level domain, and starts in its own company", async () => {
      const admin = await platformAdmin();
      expect(admin.session.platformAdmin).toBe(true);
      expect(await me(admin.token)).toMatchObject({
        platformAdmin: true,
        actingAsPlatformAdmin: false,
        company: { id: admin.homeId },
        homeCompany: { id: admin.homeId },
      });
      expect((await login("not-an-address", PASSWORD)).status).toBe(400);
      // An ordinary sign-in says so too.
      const ordinary = await newUser(a.companyId);
      expect(((await (await login(ordinary.email, PASSWORD)).json()) as any).platformAdmin).toBe(false);
    });

    it("lists every company, and nobody else can", async () => {
      const admin = await platformAdmin();
      const list: any = await (await get("/api/platform/companies", admin.token)).json();
      const ids = list.companies.map((c: any) => c.id);
      expect(ids).toEqual(expect.arrayContaining([a.companyId, b.companyId, admin.homeId]));
      expect(list.companies.find((c: any) => c.id === a.companyId)).toMatchObject({ people: expect.any(Number), calls: expect.any(Number) });
      expect(list).toMatchObject({ currentCompanyId: admin.homeId, homeCompanyId: admin.homeId });

      // To a company's own admin these routes do not exist.
      expect((await get("/api/platform/companies", a.admin)).status).toBe(404);
      expect((await open(a.admin, b.companyId)).status).toBe(404);
      expect((await fetch(`${baseUrl}/api/platform/companies`)).status).toBe(401);
    });

    it("opens a company and works in it as its admin, on the record", async () => {
      const admin = await platformAdmin();
      const tenant = await createTenant(baseUrl);
      const before: any = await (await get("/api/users", admin.token)).json();
      expect(before.users.map((u: any) => u.email)).toEqual([admin.email]);

      expect((await open(admin.token, "no-such-company")).status).toBe(404);
      const opened = await open(admin.token, tenant.companyId);
      expect(opened.status).toBe(200);
      expect(await me(admin.token)).toMatchObject({
        platformAdmin: true,
        actingAsPlatformAdmin: true,
        user: { email: admin.email, role: "admin" },
        company: { id: tenant.companyId },
        homeCompany: { id: admin.homeId },
      });

      // Every company-scoped route now answers for the opened company.
      const people: any = await (await get("/api/users", admin.token)).json();
      expect(people.users).toHaveLength(3);
      expect(people.users.some((u: any) => u.email === admin.email)).toBe(false);
      expect((await send("POST", "/api/api-keys", admin.token, { name: "made by the platform" })).status).toBe(201);
      const keys: any = await (await get("/api/api-keys", tenant.admin)).json();
      expect(keys.some((k: any) => k.name === "made by the platform")).toBe(true);

      // The company's own admin can see that the platform came in and what it did.
      const entries = await audit(tenant.admin);
      expect(entries.filter((e) => e.actor.type === "platform").map((e) => [e.action, e.actor.label])).toEqual([
        ["api_key.created", admin.email],
        ["platform.entered", admin.email],
      ]);

      // Opening is per session: a second sign-in starts at home.
      const other: any = await (await login(admin.email, PASSWORD)).json();
      expect((await me(other.token)).company.id).toBe(admin.homeId);

      expect((await open(admin.token, null)).status).toBe(200);
      expect(await me(admin.token)).toMatchObject({ actingAsPlatformAdmin: false, company: { id: admin.homeId } });
      // A whole new company and three sign-ins: slower than the default allows.
    }, 30_000);

    it("loses the opened company the moment it stops being a platform admin", async () => {
      const admin = await platformAdmin();
      await open(admin.token, a.companyId);
      expect((await me(admin.token)).company.id).toBe(a.companyId);
      await prisma.user.update({ where: { id: admin.id }, data: { platformAdmin: false } });
      expect(await me(admin.token)).toMatchObject({ platformAdmin: false, actingAsPlatformAdmin: false, company: { id: admin.homeId } });
      expect((await get("/api/platform/companies", admin.token)).status).toBe(404);
    });

    it("creates a company without the platform secret", async () => {
      delete process.env.PLATFORM_ADMIN_SECRET;
      const admin = await platformAdmin();
      const name = `Admin Made ${uid()}`;
      const res = await send("POST", "/api/platform/companies", admin.token, { name, adminEmail: `first-${uid()}@example.test` });
      expect(res.status).toBe(201);
      const body: any = await res.json();
      const log = await prisma.auditLog.findMany({ where: { companyId: body.company.id }, orderBy: { createdAt: "asc" } });
      expect(log.map((e) => [e.action, e.actorType, e.actorLabel])).toEqual([
        ["company.created", "platform", admin.email],
        ["user.invited", "platform", admin.email],
      ]);
      // A company's own admin still cannot, with no secret configured.
      expect(
        (await send("POST", "/api/platform/companies", a.admin, { name: `Nope ${uid()}`, adminEmail: `n-${uid()}@example.test` })).status,
      ).toBe(404);
    });
  });

  describe("rate limits", () => {
    it("locks sign-in for an address after repeated failures, and for no one else", async () => {
      process.env.RATE_LIMIT_LOGIN_PER_EMAIL = "3";
      const target = await newUser(a.companyId);
      const bystander = await newUser(a.companyId);
      for (let i = 0; i < 3; i++) {
        expect((await login(target.email, `wrong-${i}`)).status).toBe(401);
      }
      // Even the right password is refused until the window passes.
      const blocked = await login(target.email, PASSWORD);
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
      expect((await login(bystander.email, PASSWORD)).status).toBe(200);
      // A blocked attempt is not counted again and is not a "failed sign-in".
      const failures = (await audit(a.admin, "?action=auth.login_failed")).filter((e) => e.actor.label === target.email);
      expect(failures).toHaveLength(3);
    });

    it("does not count successful sign-ins", async () => {
      process.env.RATE_LIMIT_LOGIN_PER_EMAIL = "2";
      const user = await newUser(a.companyId);
      for (let i = 0; i < 5; i++) {
        expect((await login(user.email, PASSWORD)).status).toBe(200);
      }
    });

    it("gives each API key its own budget per minute", async () => {
      process.env.RATE_LIMIT_API_KEY_PER_MINUTE = "3";
      const tenant = await createTenant(baseUrl);
      const other = await createTenant(baseUrl);
      const event = (key: string, n: number) =>
        postEvent(baseUrl, key, { callId: `call-${uid()}-${n}`, direction: "inbound", eventType: "call_started", payload: {} });
      for (let i = 0; i < 3; i++) {
        expect((await event(tenant.apiKey, i)).status).toBe(202);
      }
      const blocked = await event(tenant.apiKey, 3);
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
      expect((await event(other.apiKey, 0)).status).toBe(202);
    });

    it("limits how fast invite links can be tried", async () => {
      process.env.RATE_LIMIT_INVITE_PER_IP = "2";
      await prisma.rateLimitBucket.deleteMany({ where: { key: { startsWith: "invite-ip:" } } });
      const guess = () => fetch(`${baseUrl}/api/invites/lookup/${uid().repeat(4)}`);
      expect((await guess()).status).toBe(404);
      expect((await guess()).status).toBe(404);
      expect((await guess()).status).toBe(429);
      await prisma.rateLimitBucket.deleteMany({ where: { key: { startsWith: "invite-ip:" } } });
    });
  });
});
