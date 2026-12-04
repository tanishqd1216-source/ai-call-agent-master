import type { NextFunction, Request, Response } from "express";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { hashApiKey, type ApiKeyScope } from "../lib/apiKeys.js";
import { LIMITS, hit } from "../lib/rateLimit.js";

const LAST_USED_WRITE_INTERVAL_MS = 60_000;

// Authenticates a machine caller (the voice agent process) by its company's
// API key, sent as the X-Api-Key header. The company comes from the key, never
// from the request, so a caller can only ever act on its own tenant.
export function requireApiKey(scope: ApiKeyScope) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const key = req.header("x-api-key");
    if (!key) {
      res.status(401).json({ error: "unauthenticated" });
      return;
    }

    try {
      const apiKey = await prisma.apiKey.findUnique({ where: { keyHash: hashApiKey(key) } });
      if (!apiKey || apiKey.revokedAt) {
        res.status(401).json({ error: "unauthenticated" });
        return;
      }
      if (!apiKey.scopes.includes(scope)) {
        res.status(403).json({ error: "api key lacks required scope", scope });
        return;
      }

      const now = Date.now();
      if (!apiKey.lastUsedAt || now - apiKey.lastUsedAt.getTime() > LAST_USED_WRITE_INTERVAL_MS) {
        prisma.apiKey
          .update({ where: { id: apiKey.id }, data: { lastUsedAt: new Date(now) } })
          .catch((err) => logger.warn({ err }, "failed to record api key use"));
      }

      // One budget per key across every machine route, so a runaway or stolen
      // key is slowed down whatever it is calling.
      const budget = await hit(LIMITS.apiKeyPerMinute(), apiKey.id);
      if (!budget.allowed) {
        res
          .status(429)
          .set("Retry-After", String(budget.retryAfterSeconds))
          .json({ error: "rate limit exceeded for this api key" });
        return;
      }

      req.machine = { apiKeyId: apiKey.id, apiKeyName: apiKey.name, companyId: apiKey.companyId };
      next();
    } catch (err) {
      logger.error({ err }, "api key lookup failed");
      res.status(500).json({ error: "internal server error" });
    }
  };
}
