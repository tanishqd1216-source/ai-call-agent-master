import { apiBaseUrl } from "@/lib/api";
import type { AgentDefinition } from "@/lib/agent-definition";

export type ErpRole = "admin" | "operator" | "viewer";
export type ErpUser = { id: string; email: string; name: string | null; role: ErpRole };
export type ErpCompany = { id: string; name: string };

export type LoginResult =
  | { ok: true; token: string; user: ErpUser; company: ErpCompany }
  | { ok: false; error: string };

export type Department = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  agentCount: number;
};

export type Agent = {
  id: string;
  name: string;
  description: string | null;
  launchUrl: string | null;
  // The identifier the voice agent loads this agent's definition by. Null
  // while the agent is only a name.
  key: string | null;
  // The published definition version calls run; null if none is published.
  activeDefinitionVersion: number | null;
};

export type DepartmentDetail = {
  id: string;
  name: string;
  slug: string;
  agents: Agent[];
};

export async function login(email: string, password: string): Promise<LoginResult> {
  const res = await fetch(`${apiBaseUrl()}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
    cache: "no-store",
  });
  const data = await res.json();
  if (!res.ok) {
    return { ok: false, error: data.error ?? "Invalid email or password." };
  }
  return { ok: true, token: data.token, user: data.user, company: data.company };
}

export async function getMe(
  token: string,
): Promise<{ user: ErpUser; company: ErpCompany } | null> {
  const res = await fetch(`${apiBaseUrl()}/api/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok) return null;
  return res.json();
}

export async function logout(token: string): Promise<void> {
  await fetch(`${apiBaseUrl()}/api/auth/logout`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
}

export async function listDepartments(token: string): Promise<Department[]> {
  const res = await fetch(`${apiBaseUrl()}/api/departments`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Failed to load departments (${res.status})`);
  return res.json();
}

export async function getDepartmentAgents(
  token: string,
  departmentId: string,
): Promise<DepartmentDetail | null> {
  const res = await fetch(`${apiBaseUrl()}/api/departments/${encodeURIComponent(departmentId)}/agents`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to load department agents (${res.status})`);
  return res.json();
}

export async function listDepartmentsWithAgents(token: string): Promise<DepartmentDetail[]> {
  const departments = await listDepartments(token);
  const details = await Promise.all(
    departments.map((department) => getDepartmentAgents(token, department.id)),
  );
  return details.filter((d): d is DepartmentDetail => d !== null);
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export type Integration = {
  id: string;
  name: string;
  kind: "crm" | "mcp";
  provider: string;
  serverUrl: string;
  transport: string;
  authTokenSet: boolean;
  allowedTools: string[];
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CreateIntegrationInput = {
  name: string;
  kind: "crm" | "mcp";
  provider: string;
  serverUrl: string;
  authToken?: string;
  allowedTools?: string[];
};

export async function listIntegrations(token: string): Promise<Integration[]> {
  const res = await fetch(`${apiBaseUrl()}/api/integrations`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Failed to load integrations (${res.status})`);
  return res.json();
}

export async function createIntegration(
  token: string,
  input: CreateIntegrationInput,
): Promise<Integration> {
  const res = await fetch(`${apiBaseUrl()}/api/integrations`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new ApiError(res.status, `Failed to create integration (${res.status})`);
  }
  return res.json();
}

export async function setIntegrationEnabled(
  token: string,
  id: string,
  enabled: boolean,
): Promise<void> {
  const res = await fetch(`${apiBaseUrl()}/api/integrations/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Failed to update integration (${res.status})`);
}

export async function deleteIntegration(token: string, id: string): Promise<void> {
  const res = await fetch(`${apiBaseUrl()}/api/integrations/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Failed to delete integration (${res.status})`);
  }
}

export type ApiKeyScope =
  | "events:write"
  | "integrations:read"
  | "agents:read"
  | "agents:write"
  | "simulations:run"
  | "calls:review";

export type ApiKey = {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiKeyScope[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
};

export async function listApiKeys(token: string): Promise<ApiKey[]> {
  const res = await fetch(`${apiBaseUrl()}/api/api-keys`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok) throw new ApiError(res.status, `Failed to load API keys (${res.status})`);
  return res.json();
}

// The returned `key` is the only time the plaintext is ever available.
export async function createApiKey(
  token: string,
  name: string,
): Promise<ApiKey & { key: string }> {
  const res = await fetch(`${apiBaseUrl()}/api/api-keys`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
    cache: "no-store",
  });
  if (!res.ok) throw new ApiError(res.status, `Failed to create API key (${res.status})`);
  return res.json();
}

export async function revokeApiKey(token: string, id: string): Promise<void> {
  const res = await fetch(`${apiBaseUrl()}/api/api-keys/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok && res.status !== 404) {
    throw new ApiError(res.status, `Failed to revoke API key (${res.status})`);
  }
}

// ── Agent definitions ─────────────────────────────────────────────────────────

export type DefinitionVersionSummary = {
  version: number;
  contentHash: string;
  note: string | null;
  // "user:<id>" when published from the dashboard, "apikey:<id>" when
  // published by the voice agent's sync tool.
  createdBy: string | null;
  createdAt: string;
  active: boolean;
};

export type AgentDefinitionView = {
  agent: { id: string; name: string; key: string | null };
  activeVersion: number | null;
  definition: AgentDefinition | null;
  versions: DefinitionVersionSummary[];
};

export async function getAgentDefinition(
  token: string,
  agentId: string,
): Promise<AgentDefinitionView | null> {
  const res = await fetch(`${apiBaseUrl()}/api/agents/${encodeURIComponent(agentId)}/definition`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new ApiError(res.status, `Failed to load the agent definition (${res.status})`);
  return res.json();
}

export async function getAgentDefinitionVersion(
  token: string,
  agentId: string,
  version: number,
): Promise<(DefinitionVersionSummary & { definition: AgentDefinition }) | null> {
  const res = await fetch(
    `${apiBaseUrl()}/api/agents/${encodeURIComponent(agentId)}/definition/versions/${version}`,
    { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" },
  );
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new ApiError(res.status, `Failed to load version ${version} (${res.status})`);
  return res.json();
}

// What the backend said was wrong with a rejected definition, as
// "field.path: message" lines.
export class DefinitionRejectedError extends ApiError {
  constructor(
    status: number,
    message: string,
    public issues: string[],
  ) {
    super(status, message);
  }
}

async function rejection(res: Response, fallback: string): Promise<ApiError> {
  let body: { error?: string; details?: { path?: (string | number)[]; message?: string }[] } = {};
  try {
    body = await res.json();
  } catch {
    // Not JSON; the status code is all there is.
  }
  const issues = (body.details ?? [])
    .map((d) => [d.path?.join("."), d.message].filter(Boolean).join(": "))
    .filter(Boolean);
  return new DefinitionRejectedError(res.status, body.error ?? fallback, issues);
}

export async function publishAgentDefinition(
  token: string,
  agentId: string,
  definition: AgentDefinition,
  note: string,
): Promise<{ version: number; created: boolean }> {
  const res = await fetch(`${apiBaseUrl()}/api/agents/${encodeURIComponent(agentId)}/definition`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ definition, ...(note ? { note } : {}) }),
    cache: "no-store",
  });
  if (!res.ok) throw await rejection(res, `Failed to publish (${res.status})`);
  return res.json();
}

export async function activateAgentDefinitionVersion(
  token: string,
  agentId: string,
  version: number,
): Promise<void> {
  const res = await fetch(
    `${apiBaseUrl()}/api/agents/${encodeURIComponent(agentId)}/definition/activate`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ version }),
      cache: "no-store",
    },
  );
  if (!res.ok) throw await rejection(res, `Failed to activate version ${version} (${res.status})`);
}

export async function setAgentKey(token: string, agentId: string, key: string): Promise<void> {
  const res = await fetch(`${apiBaseUrl()}/api/agents/${encodeURIComponent(agentId)}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ key }),
    cache: "no-store",
  });
  if (!res.ok) throw await rejection(res, `Failed to set the key (${res.status})`);
}

// ── Test calls (simulation runs) ──────────────────────────────────────────────

export type SimulationStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export type SimulationRunSummary = {
  id: string;
  agentId: string;
  status: SimulationStatus;
  contentHash: string;
  caseLimit: number | null;
  totalCases: number | null;
  passed: number;
  failed: number;
  errored: number;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

export type SimulationCaseResult = {
  caseId: string;
  caseType: string | null;
  verdict: "PASS" | "FAIL" | "ERROR";
  violatedRules: string[];
  // The judge's per-rule results as JSON text, or an error message.
  reasoning: string | null;
  transcript: string;
  turnCount: number | null;
  latencyMs: number | null;
};

export type SimulationRunDetail = SimulationRunSummary & {
  runnerOnline: boolean;
  cases: SimulationCaseResult[];
};

export type SimulationOverview = {
  runner: { lastSeenAt: string | null; online: boolean };
  runs: SimulationRunSummary[];
};

export async function listSimulations(token: string, agentId: string): Promise<SimulationOverview> {
  const res = await fetch(`${apiBaseUrl()}/api/agents/${encodeURIComponent(agentId)}/simulations`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok) throw new ApiError(res.status, `Failed to load test runs (${res.status})`);
  return res.json();
}

export async function startSimulation(
  token: string,
  agentId: string,
  definition: AgentDefinition,
  caseLimit: number | null,
): Promise<SimulationRunSummary> {
  const res = await fetch(`${apiBaseUrl()}/api/agents/${encodeURIComponent(agentId)}/simulations`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ definition, ...(caseLimit ? { caseLimit } : {}) }),
    cache: "no-store",
  });
  if (!res.ok) throw await rejection(res, `Failed to start test calls (${res.status})`);
  return res.json();
}

export async function getSimulation(token: string, runId: string): Promise<SimulationRunDetail | null> {
  const res = await fetch(`${apiBaseUrl()}/api/simulations/${encodeURIComponent(runId)}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new ApiError(res.status, `Failed to load the test run (${res.status})`);
  return res.json();
}

export async function cancelSimulation(token: string, runId: string): Promise<void> {
  const res = await fetch(`${apiBaseUrl()}/api/simulations/${encodeURIComponent(runId)}/cancel`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  // 409 means it already finished, which is fine for someone pressing Stop.
  if (!res.ok && res.status !== 409) {
    throw new ApiError(res.status, `Failed to stop the test run (${res.status})`);
  }
}
