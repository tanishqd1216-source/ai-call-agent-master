import type { Request } from "express";
import { prisma } from "./prisma.js";
import { logger } from "./logger.js";

// Fixed-window rate limits, counted in Postgres. The backend runs as
// serverless functions that share no memory, so an in-process counter would
// reset with every cold start and count per instance.

export type Limit = { name: string; max: number; windowMs: number };

function envInt(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

const MINUTE = 60_000;

// Read when used, so a deployment can tune them without a rebuild.
export const LIMITS = {
  // Failed sign-ins only: a successful sign-in never counts against anyone.
  loginPerEmail: (): Limit => ({ name: "login-email", max: envInt("RATE_LIMIT_LOGIN_PER_EMAIL", 10), windowMs: 15 * MINUTE }),
  loginPerIp: (): Limit => ({ name: "login-ip", max: envInt("RATE_LIMIT_LOGIN_PER_IP", 50), windowMs: 15 * MINUTE }),
  // Looking up or accepting an invite by its token.
  invitePerIp: (): Limit => ({ name: "invite-ip", max: envInt("RATE_LIMIT_INVITE_PER_IP", 30), windowMs: 15 * MINUTE }),
  // Company creation, counted before the platform secret is checked.
  platformPerIp: (): Limit => ({ name: "platform-ip", max: envInt("RATE_LIMIT_PLATFORM_PER_IP", 10), windowMs: 60 * MINUTE }),
  // Every request a machine makes with one API key.
  apiKeyPerMinute: (): Limit => ({ name: "api-key", max: envInt("RATE_LIMIT_API_KEY_PER_MINUTE", 1200), windowMs: MINUTE }),
};

// The caller's address. Behind Vercel the platform sets x-forwarded-for and
// puts the real client first; run directly, there is only the socket.
export function clientIp(req: Request): string {
  const forwarded = req.header("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || req.socket.remoteAddress || "unknown";
}

export type LimitState = { allowed: boolean; count: number; retryAfterSeconds: number };

function windowOf(limit: Limit, now: number): { key: (subject: string) => string; start: Date; retryAfterSeconds: number } {
  const startMs = Math.floor(now / limit.windowMs) * limit.windowMs;
  return {
    key: (subject) => `${limit.name}:${subject}`.slice(0, 300),
    start: new Date(startMs),
    retryAfterSeconds: Math.max(1, Math.ceil((startMs + limit.windowMs - now) / 1000)),
  };
}

// A limiter that cannot reach its table lets the request through: an outage
// here must not lock every user out.
function failOpen(err: unknown): LimitState {
  logger.error({ err }, "rate limit check failed; allowing the request");
  return { allowed: true, count: 0, retryAfterSeconds: 0 };
}

// Counts one more use and says whether it was within the limit.
export async function hit(limit: Limit, subject: string, now = Date.now()): Promise<LimitState> {
  const window = windowOf(limit, now);
  try {
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO "RateLimitBucket" ("key", "windowStart", "count")
      VALUES (${window.key(subject)}, ${window.start}, 1)
      ON CONFLICT ("key", "windowStart")
      DO UPDATE SET "count" = "RateLimitBucket"."count" + 1
      RETURNING "count"`;
    const count = Number(rows[0]?.count ?? 1);
    // Old windows are never read again; clear them out now and then.
    if (Math.random() < 0.01) {
      prisma.rateLimitBucket
        .deleteMany({ where: { windowStart: { lt: new Date(now - 24 * 60 * MINUTE) } } })
        .catch((err) => logger.warn({ err }, "failed to clear old rate limit windows"));
    }
    return { allowed: count <= limit.max, count, retryAfterSeconds: window.retryAfterSeconds };
  } catch (err) {
    return failOpen(err);
  }
}

// Reads the count without adding to it: is this subject already over?
export async function isBlocked(limit: Limit, subject: string, now = Date.now()): Promise<LimitState> {
  const window = windowOf(limit, now);
  try {
    const row = await prisma.rateLimitBucket.findUnique({
      where: { key_windowStart: { key: window.key(subject), windowStart: window.start } },
    });
    const count = row?.count ?? 0;
    return { allowed: count < limit.max, count, retryAfterSeconds: window.retryAfterSeconds };
  } catch (err) {
    return failOpen(err);
  }
}
