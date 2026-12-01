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

describe.skipIf(!hasTestDb)("simulation runs (integration)", () => {
  let baseUrl: string;
  let close: () => Promise<void>;
  let a: Tenant;
  let b: Tenant;
  let agentA: string;
  let runnerKey: string;
  let runnerKeyB: string;

  beforeAll(async () => {
    ({ baseUrl, close } = await startServer());
    [a, b] = await Promise.all([createTenant(baseUrl), createTenant(baseUrl)]);
    agentA = await createAgent(a.companyId, "vetic_outbound");
    runnerKey = (await createApiKey(a.companyId, ["simulations:run"])).key;
    runnerKeyB = (await createApiKey(b.companyId, ["simulations:run"])).key;
  });

  afterAll(async () => {
    await close();
  });

  const session = (method: string, path: string, token: string, body?: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: json(bearer(token)),
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const runner = (path: string, apiKey: string | null, body: unknown = {}) =>
    fetch(`${baseUrl}/api/agent/simulations/${path}`, {
      method: "POST",
      headers: json(apiKey ? { "X-Api-Key": apiKey } : {}),
      body: JSON.stringify(body),
    });

  const start = (token: string, body: unknown, agentId = agentA) =>
    session("POST", `/api/agents/${agentId}/simulations`, token, body);

  const passCase = (caseId: string, verdict = "PASS", extra: Record<string, unknown> = {}) => ({
    caseId,
    caseType: "taxonomy",
    verdict,
    violatedRules: verdict === "FAIL" ? ["NO_ETA"] : [],
    reasoning: '[{"rule":"NO_ETA","result":"' + verdict + '"}]',
    transcript: "AARYA: Hello.\nUSER: Hi.",
    turnCount: 2,
    latencyMs: 1200,
    ...extra,
  });

  it("lets only admins start test calls, and only for a valid draft of that agent", async () => {
    const definition = sampleDefinition();
    expect((await fetch(`${baseUrl}/api/agents/${agentA}/simulations`, { method: "POST" })).status).toBe(401);
    expect((await start(a.viewer, { definition })).status).toBe(403);
    expect((await start(a.operator, { definition })).status).toBe(403);
    expect((await start(b.admin, { definition })).status).toBe(404);
    expect((await start(a.admin, { definition: sampleDefinition({ tools: ["search_knowledge_base"] }) })).status).toBe(400);
    expect((await start(a.admin, { definition: sampleDefinition({ key: "vetic_inbound" }) })).status).toBe(400);

    const unnamed = await createAgent(a.companyId, null);
    expect((await start(a.admin, { definition }, unnamed)).status).toBe(409);
    expect(await prisma.simulationRun.count({ where: { agentId: agentA } })).toBe(0);
  });

  it("guards the runner routes by key and scope", async () => {
    expect((await runner("claim", null)).status).toBe(401);
    expect((await runner("claim", a.admin)).status).toBe(401);
    // a.apiKey has events:write and integrations:read only.
    expect((await runner("claim", a.apiKey)).status).toBe(403);
  });

  it("reports no runner until one asks for work, then gives it nothing when nothing is queued", async () => {
    const before: any = await (await session("GET", `/api/agents/${agentA}/simulations`, a.viewer)).json();
    expect(before).toMatchObject({ runner: { lastSeenAt: null, online: false }, runs: [] });

    expect((await runner("claim", runnerKey)).status).toBe(204);

    const after: any = await (await session("GET", `/api/agents/${agentA}/simulations`, a.viewer)).json();
    expect(after.runner.online).toBe(true);
    expect(after.runner.lastSeenAt).not.toBeNull();
  });

  it("runs a draft from queue to results", async () => {
    const definition = sampleDefinition({ name: "Draft under test" });
    const queued = await start(a.admin, { definition, caseLimit: 3 });
    expect(queued.status).toBe(201);
    const run: any = await queued.json();
    expect(run).toMatchObject({ status: "queued", created: true, contentHash: definitionHash(definition), caseLimit: 3 });

    // Asking again for the same draft does not queue a second run.
    const again: any = await (await start(a.admin, { definition, caseLimit: 3 })).json();
    expect(again).toMatchObject({ id: run.id, created: false });

    // Another company's runner is never handed it.
    expect((await runner("claim", runnerKeyB)).status).toBe(204);

    const claimed = await runner("claim", runnerKey);
    expect(claimed.status).toBe(200);
    expect(await claimed.json()).toEqual({
      id: run.id,
      agentKey: "vetic_outbound",
      definition,
      caseIds: [],
      caseLimit: 3,
    });
    // It is now running, so it is not handed out twice.
    expect((await runner("claim", runnerKey)).status).toBe(204);

    expect((await runner(`${run.id}/progress`, runnerKey, { totalCases: 3 })).status).toBe(200);
    expect((await runner(`${run.id}/cases`, runnerKey, passCase("case-one"))).status).toBe(201);
    expect((await runner(`${run.id}/cases`, runnerKey, passCase("case-two", "FAIL"))).status).toBe(201);

    const midway: any = await (await session("GET", `/api/simulations/${run.id}`, a.viewer)).json();
    expect(midway).toMatchObject({ status: "running", totalCases: 3, passed: 1, failed: 1, errored: 0, runnerOnline: true });
    expect(midway.cases.map((c: any) => c.caseId)).toEqual(["case-one", "case-two"]);
    expect(midway.cases[1]).toMatchObject({ verdict: "FAIL", violatedRules: ["NO_ETA"], turnCount: 2 });
    expect(midway.cases[0].transcript).toBe("AARYA: Hello.\nUSER: Hi.");

    // A retried report replaces the first one instead of counting twice.
    expect((await runner(`${run.id}/cases`, runnerKey, passCase("case-two", "PASS"))).status).toBe(201);
    expect((await runner(`${run.id}/cases`, runnerKey, passCase("case-three", "ERROR", { reasoning: "timeout" }))).status).toBe(201);
    expect((await runner(`${run.id}/cases`, runnerKey, { caseId: "x", verdict: "MAYBE" })).status).toBe(400);

    const finished = await runner(`${run.id}/finish`, runnerKey, { status: "completed" });
    expect(finished.status).toBe(200);
    expect(await finished.json()).toMatchObject({ status: "completed", passed: 2, failed: 0, errored: 1, error: null });

    // A finished run takes no more results.
    expect((await runner(`${run.id}/cases`, runnerKey, passCase("late"))).status).toBe(409);
    expect((await runner(`${run.id}/finish`, runnerKey, { status: "completed" })).status).toBe(409);

    const list: any = await (await session("GET", `/api/agents/${agentA}/simulations`, a.operator)).json();
    expect(list.runs[0]).toMatchObject({ id: run.id, status: "completed", passed: 2 });
    expect(list.runs[0].cases).toBeUndefined();

    // Once it has finished, the same draft can be tested again.
    const rerun: any = await (await start(a.admin, { definition, caseLimit: 3 })).json();
    expect(rerun.created).toBe(true);
    expect(rerun.id).not.toBe(run.id);
    await session("POST", `/api/simulations/${rerun.id}/cancel`, a.admin);
  });

  it("isolates runs between companies", async () => {
    const run: any = await (await start(a.admin, { definition: sampleDefinition({ name: "Private draft" }) })).json();
    expect((await session("GET", `/api/simulations/${run.id}`, b.admin)).status).toBe(404);
    expect((await session("POST", `/api/simulations/${run.id}/cancel`, b.admin)).status).toBe(404);
    expect((await session("GET", `/api/agents/${agentA}/simulations`, b.admin)).status).toBe(404);

    await runner("claim", runnerKey);
    expect((await runner(`${run.id}/cases`, runnerKeyB, passCase("intruder"))).status).toBe(404);
    expect((await runner(`${run.id}/finish`, runnerKeyB, { status: "completed" })).status).toBe(404);
    expect(await prisma.simulationCase.count({ where: { runId: run.id } })).toBe(0);
    await runner(`${run.id}/finish`, runnerKey, { status: "failed", error: "No test suite for this agent." });

    const failed: any = await (await session("GET", `/api/simulations/${run.id}`, a.admin)).json();
    expect(failed).toMatchObject({ status: "failed", error: "No test suite for this agent." });
  });

  it("cancels a run, and tells a runner that is part-way through to stop", async () => {
    const run: any = await (await start(a.admin, { definition: sampleDefinition({ name: "To be cancelled" }) })).json();
    await runner("claim", runnerKey);

    expect((await session("POST", `/api/simulations/${run.id}/cancel`, a.operator)).status).toBe(403);
    const cancelled = await session("POST", `/api/simulations/${run.id}/cancel`, a.admin);
    expect(cancelled.status).toBe(200);
    expect(await cancelled.json()).toMatchObject({ status: "cancelled" });

    expect((await runner(`${run.id}/cases`, runnerKey, passCase("after-cancel"))).status).toBe(409);
    expect((await session("POST", `/api/simulations/${run.id}/cancel`, a.admin)).status).toBe(409);
  });

  it("fails a run whose runner went away", async () => {
    const run: any = await (await start(a.admin, { definition: sampleDefinition({ name: "Abandoned" }) })).json();
    await runner("claim", runnerKey);
    await prisma.simulationRun.update({
      where: { id: run.id },
      data: { startedAt: new Date(Date.now() - 31 * 60_000) },
    });

    // The next runner to ask for work cleans it up.
    expect((await runner("claim", runnerKey)).status).toBe(204);
    const abandoned: any = await (await session("GET", `/api/simulations/${run.id}`, a.admin)).json();
    expect(abandoned.status).toBe("failed");
    expect(abandoned.error).toMatch(/runner stopped/);
  });

  it("gives new API keys the runner scope by default", async () => {
    const created: any = await (await session("POST", "/api/api-keys", a.admin, { name: "default scopes" })).json();
    expect(created.scopes).toContain("simulations:run");
    expect((await runner("claim", created.key)).status).toBe(204);
  });
});
