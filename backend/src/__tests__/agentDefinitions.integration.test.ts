// Response bodies are asserted structurally, so they are read as `any` here.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../lib/prisma.js";
import { definitionHash } from "../lib/agentDefinitions.js";
import { bearer, createApiKey, createTenant, hasTestDb, json, startServer, uid, type Tenant } from "./helpers.js";
import { sampleDefinition } from "./agentDefinitionFixture.js";

async function createAgent(companyId: string, key: string | null): Promise<string> {
  const department = await prisma.department.create({
    data: { companyId, name: "Support", slug: `support-${uid()}` },
  });
  const agent = await prisma.agent.create({
    data: { companyId, departmentId: department.id, name: `Agent ${uid()}`, key },
  });
  return agent.id;
}

describe.skipIf(!hasTestDb)("agent definitions (integration)", () => {
  let baseUrl: string;
  let close: () => Promise<void>;
  let a: Tenant;
  let b: Tenant;
  let agentA: string;
  let agentB: string;
  let readKey: string;
  let writeKey: string;
  let readKeyB: string;

  beforeAll(async () => {
    ({ baseUrl, close } = await startServer());
    [a, b] = await Promise.all([createTenant(baseUrl), createTenant(baseUrl)]);
    // Both companies have an agent with the same key: keys are per company.
    [agentA, agentB] = await Promise.all([
      createAgent(a.companyId, "vetic_outbound"),
      createAgent(b.companyId, "vetic_outbound"),
    ]);
    readKey = (await createApiKey(a.companyId, ["agents:read"])).key;
    writeKey = (await createApiKey(a.companyId, ["agents:write"])).key;
    readKeyB = (await createApiKey(b.companyId, ["agents:read"])).key;
  });

  afterAll(async () => {
    await close();
  });

  const machineGet = (key: string, apiKey?: string) =>
    fetch(`${baseUrl}/api/agent/definitions/${key}`, { headers: apiKey ? { "X-Api-Key": apiKey } : {} });

  const machinePut = (key: string, apiKey: string, body: unknown) =>
    fetch(`${baseUrl}/api/agent/definitions/${key}`, {
      method: "PUT",
      headers: json({ "X-Api-Key": apiKey }),
      body: JSON.stringify(body),
    });

  const session = (method: string, path: string, token: string, body?: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: json(bearer(token)),
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  it("guards the machine routes by key and scope", async () => {
    expect((await machineGet("vetic_outbound")).status).toBe(401);
    expect((await machineGet("vetic_outbound", a.admin)).status).toBe(401);
    // a.apiKey has events:write and integrations:read only.
    expect((await machineGet("vetic_outbound", a.apiKey)).status).toBe(403);
    expect((await machineGet("vetic_outbound", writeKey)).status).toBe(403);
    expect((await machinePut("vetic_outbound", readKey, { definition: sampleDefinition() })).status).toBe(403);
  });

  it("reports nothing published until something is", async () => {
    expect((await machineGet("vetic_outbound", readKey)).status).toBe(404);
    expect((await machineGet("no_such_agent", readKey)).status).toBe(404);
  });

  it("publishes versions, skips an identical republish, and serves the active one", async () => {
    const first = sampleDefinition();
    const published = await machinePut("vetic_outbound", writeKey, { definition: first, note: "initial" });
    expect(published.status).toBe(201);
    expect(await published.json()).toMatchObject({
      key: "vetic_outbound",
      created: true,
      version: 1,
      contentHash: definitionHash(first),
      note: "initial",
      active: true,
    });

    const again = await machinePut("vetic_outbound", writeKey, { definition: first });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ created: false, version: 1 });

    const second = sampleDefinition({ llm_model: "gpt-4o" });
    const next = await machinePut("vetic_outbound", writeKey, { definition: second });
    expect(next.status).toBe(201);
    expect(await next.json()).toMatchObject({ created: true, version: 2 });

    const served: any = await (await machineGet("vetic_outbound", readKey)).json();
    expect(served).toMatchObject({ key: "vetic_outbound", version: 2, contentHash: definitionHash(second) });
    expect(served.definition).toEqual(second);
    expect(await prisma.agentDefinitionVersion.count({ where: { agentId: agentA } })).toBe(2);
  });

  it("keeps a full-size prompt intact", async () => {
    // The real inbound prompt is about 35,000 characters, with quotes, dashes and newlines.
    const rules = 'RULE — say "hello".\n'.repeat(1_800);
    const definition = sampleDefinition({ prompt: { base_rules: rules, call_flow: "1. Greet.\n" } });
    const res = await machinePut("vetic_outbound", writeKey, { definition });
    expect(res.status).toBe(201);
    const served: any = await (await machineGet("vetic_outbound", readKey)).json();
    expect(served.definition.prompt.base_rules).toBe(rules);
    expect(served.contentHash).toBe(definitionHash(definition));
  });

  it("isolates definitions between companies", async () => {
    // Company B has an agent with the same key and nothing published.
    expect((await machineGet("vetic_outbound", readKeyB)).status).toBe(404);
    expect((await session("GET", `/api/agents/${agentA}/definition`, b.admin)).status).toBe(404);
    const publishAsB = await session("POST", `/api/agents/${agentA}/definition`, b.admin, {
      definition: sampleDefinition(),
    });
    expect(publishAsB.status).toBe(404);
    const activateAsB = await session("POST", `/api/agents/${agentA}/definition/activate`, b.admin, { version: 1 });
    expect(activateAsB.status).toBe(404);
    expect(await prisma.agentDefinitionVersion.count({ where: { agentId: agentB } })).toBe(0);
  });

  it("rejects a definition that is malformed or for another agent", async () => {
    const bad = await machinePut("vetic_outbound", writeKey, {
      definition: sampleDefinition({ tools: ["search_knowledge_base"] }),
    });
    expect(bad.status).toBe(400);
    const wrongAgent = await machinePut("vetic_outbound", writeKey, {
      definition: sampleDefinition({ key: "vetic_inbound" }),
    });
    expect(wrongAgent.status).toBe(400);
    const unknownAgent = await machinePut("no_such_agent", writeKey, {
      definition: sampleDefinition({ key: "no_such_agent" }),
    });
    expect(unknownAgent.status).toBe(404);
    expect((await machinePut("vetic_outbound", writeKey, {})).status).toBe(400);
  });

  it("lets any signed-in user read, and only admins publish or roll back", async () => {
    expect((await fetch(`${baseUrl}/api/agents/${agentA}/definition`)).status).toBe(401);

    const view: any = await (await session("GET", `/api/agents/${agentA}/definition`, a.viewer)).json();
    expect(view.agent).toMatchObject({ id: agentA, key: "vetic_outbound" });
    expect(view.activeVersion).toBe(view.versions[0].version);
    expect(view.versions.filter((v: any) => v.active)).toHaveLength(1);
    expect(view.versions[0].definition).toBeUndefined();

    const definition = sampleDefinition({ name: "Edited in the dashboard" });
    for (const token of [a.viewer, a.operator]) {
      const publish = await session("POST", `/api/agents/${agentA}/definition`, token, { definition });
      expect(publish.status).toBe(403);
      const activate = await session("POST", `/api/agents/${agentA}/definition/activate`, token, { version: 1 });
      expect(activate.status).toBe(403);
    }

    const published = await session("POST", `/api/agents/${agentA}/definition`, a.admin, { definition });
    expect(published.status).toBe(201);
    const { version } = (await published.json()) as any;
    const row = await prisma.agentDefinitionVersion.findFirstOrThrow({ where: { agentId: agentA, version } });
    expect(row.createdBy).toMatch(/^user:/);
  });

  it("rolls back by activating an earlier version", async () => {
    const before: any = await (await machineGet("vetic_outbound", readKey)).json();
    expect(before.version).toBeGreaterThan(1);

    const rolledBack = await session("POST", `/api/agents/${agentA}/definition/activate`, a.admin, { version: 1 });
    expect(rolledBack.status).toBe(200);
    const served: any = await (await machineGet("vetic_outbound", readKey)).json();
    expect(served.version).toBe(1);
    expect(served.definition).toEqual(sampleDefinition());

    // History is kept, and a missing version cannot be activated.
    expect(await prisma.agentDefinitionVersion.count({ where: { agentId: agentA } })).toBe(before.version);
    const missing = await session("POST", `/api/agents/${agentA}/definition/activate`, a.admin, { version: 999 });
    expect(missing.status).toBe(404);

    const one: any = await (
      await session("GET", `/api/agents/${agentA}/definition/versions/2`, a.operator)
    ).json();
    expect(one).toMatchObject({ version: 2, active: false });
    expect(one.definition.llm_model).toBe("gpt-4o");

    // Publishing after a rollback continues the numbering rather than reusing it.
    const next = await machinePut("vetic_outbound", writeKey, {
      definition: sampleDefinition({ name: "After rollback" }),
    });
    expect(((await next.json()) as any).version).toBe(before.version + 1);
  });

  it("gives an agent its key, once, and admin-only", async () => {
    const unnamed = await createAgent(a.companyId, null);
    const definition = sampleDefinition({ key: "acme_sales" });
    const path = `/api/agents/${unnamed}`;

    expect((await session("POST", `${path}/definition`, a.admin, { definition })).status).toBe(409);

    expect((await session("PATCH", path, a.operator, { key: "acme_sales" })).status).toBe(403);
    expect((await session("PATCH", path, a.admin, { key: "not a key" })).status).toBe(400);
    expect((await session("PATCH", path, a.admin, { key: "vetic_outbound" })).status).toBe(409);
    expect((await session("PATCH", path, b.admin, { key: "acme_sales" })).status).toBe(404);

    expect((await session("PATCH", path, a.admin, { key: "acme_sales" })).status).toBe(200);
    expect((await session("POST", `${path}/definition`, a.admin, { definition })).status).toBe(201);
    expect((await machineGet("acme_sales", readKey)).status).toBe(200);

    // Its stored definitions carry the key, so it can no longer change.
    expect((await session("PATCH", path, a.admin, { key: "renamed" })).status).toBe(409);
  });

  it("lists each agent's key with its department", async () => {
    const department = await prisma.department.findFirstOrThrow({ where: { agents: { some: { id: agentA } } } });
    const body: any = await (await session("GET", `/api/departments/${department.id}/agents`, a.viewer)).json();
    expect(body.agents[0]).toMatchObject({ id: agentA, key: "vetic_outbound" });
    expect(body.agents[0].activeDefinitionVersion).toBeGreaterThan(0);
  });

  it("gives new API keys read access to definitions by default, but not write", async () => {
    const created: any = await (await session("POST", "/api/api-keys", a.admin, { name: "default scopes" })).json();
    expect(created.scopes).toEqual(["events:write", "integrations:read", "agents:read", "simulations:run", "calls:review"]);
    expect((await machineGet("vetic_outbound", created.key)).status).toBe(200);
    const publish = await machinePut("vetic_outbound", created.key, { definition: sampleDefinition() });
    expect(publish.status).toBe(403);
  });
});
