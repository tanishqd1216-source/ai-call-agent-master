import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

// events:write       report call events
// integrations:read  load the company's CRM/MCP connections
// agents:read        load the company's published agent definitions
// agents:write       publish a new version of an agent definition
// simulations:run    claim queued test runs and report their results
// calls:review       claim finished calls and report their automatic reviews
export const API_KEY_SCOPES = [
  "events:write",
  "integrations:read",
  "agents:read",
  "agents:write",
  "simulations:run",
  "calls:review",
] as const;
// What a key gets when none are asked for: everything the voice agent and its
// test runner need. Publishing definitions is opt-in.
export const DEFAULT_API_KEY_SCOPES: ApiKeyScope[] = [
  "events:write",
  "integrations:read",
  "agents:read",
  "simulations:run",
  "calls:review",
];
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

const KEY_PREFIX = "mrd_";
const DISPLAY_PREFIX_LENGTH = 12;

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

// The plaintext key is returned to the caller exactly once and never stored.
export function generateApiKey(): { key: string; prefix: string; keyHash: string } {
  const key = KEY_PREFIX + randomBytes(32).toString("base64url");
  return { key, prefix: key.slice(0, DISPLAY_PREFIX_LENGTH), keyHash: hashApiKey(key) };
}

// Constant-time string comparison. Both sides are hashed first so the
// comparison length never depends on the secret.
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest();
  const hb = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(ha, hb);
}
