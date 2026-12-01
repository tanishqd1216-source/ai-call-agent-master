import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { hashPassword } from "../lib/passwords.js";
import { generateApiKey, type ApiKeyScope } from "../lib/apiKeys.js";
import type { Role } from "../../generated/prisma/client.js";

export const hasTestDb = Boolean(process.env.TEST_DATABASE_URL);

export function uid(): string {
  return randomBytes(6).toString("hex");
}

export async function startServer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server: Server = createApp().listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await prisma.$disconnect();
    },
  };
}

const PASSWORD = "correct horse battery staple";
let passwordHash: string | undefined;

export type Tenant = {
  companyId: string;
  // Session tokens, one per role.
  admin: string;
  operator: string;
  viewer: string;
  // Machine key with both scopes.
  apiKey: string;
};

async function createUser(baseUrl: string, companyId: string, role: Role): Promise<string> {
  passwordHash ??= await hashPassword(PASSWORD);
  const email = `${role}-${uid()}@example.test`;
  await prisma.user.create({ data: { email, passwordHash, role, companyId } });
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!res.ok) throw new Error(`test login failed: ${res.status}`);
  return ((await res.json()) as { token: string }).token;
}

export async function createApiKey(
  companyId: string,
  scopes: ApiKeyScope[] = ["events:write", "integrations:read"],
): Promise<{ id: string; key: string }> {
  const { key, prefix, keyHash } = generateApiKey();
  const row = await prisma.apiKey.create({
    data: { companyId, name: "test key", scopes, prefix, keyHash },
  });
  return { id: row.id, key };
}

export async function createTenant(baseUrl: string): Promise<Tenant> {
  const company = await prisma.company.create({ data: { name: `Test Co ${uid()}` } });
  const [admin, operator, viewer] = await Promise.all([
    createUser(baseUrl, company.id, "admin"),
    createUser(baseUrl, company.id, "operator"),
    createUser(baseUrl, company.id, "viewer"),
  ]);
  const { key } = await createApiKey(company.id);
  return { companyId: company.id, admin, operator, viewer, apiKey: key };
}

export function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

export function json(extra: Record<string, string> = {}): Record<string, string> {
  return { "Content-Type": "application/json", ...extra };
}

export async function postEvent(
  baseUrl: string,
  apiKey: string | null,
  body: Record<string, unknown>,
): Promise<Response> {
  return fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: json(apiKey ? { "X-Api-Key": apiKey } : {}),
    body: JSON.stringify(body),
  });
}
