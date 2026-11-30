import { apiBaseUrl } from "@/lib/api";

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

export type ApiKeyScope = "events:write" | "integrations:read" | "agents:read" | "agents:write";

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
