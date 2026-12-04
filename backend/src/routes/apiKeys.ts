import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";
import { generateApiKey } from "../lib/apiKeys.js";
import { createApiKeySchema } from "../lib/schemas.js";
import { recordAudit, userActor } from "../lib/audit.js";

export const apiKeysRouter = Router();

apiKeysRouter.use("/api-keys", requireAuth, requireRole("admin"));

function serialize(k: {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: k.id,
    name: k.name,
    prefix: k.prefix,
    scopes: k.scopes,
    lastUsedAt: k.lastUsedAt,
    revokedAt: k.revokedAt,
    createdAt: k.createdAt,
  };
}

apiKeysRouter.get("/api-keys", async (req, res) => {
  try {
    const keys = await prisma.apiKey.findMany({
      where: { companyId: req.auth!.company.id },
      orderBy: { createdAt: "asc" },
    });
    res.json(keys.map(serialize));
  } catch (err) {
    logger.error({ err }, "failed to list api keys");
    res.status(500).json({ error: "failed to list api keys" });
  }
});

apiKeysRouter.post("/api-keys", async (req, res) => {
  const parsed = createApiKeySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid api key payload", details: parsed.error.issues });
  }
  try {
    const { key, prefix, keyHash } = generateApiKey();
    const created = await prisma.apiKey.create({
      data: {
        companyId: req.auth!.company.id,
        name: parsed.data.name,
        scopes: parsed.data.scopes,
        prefix,
        keyHash,
      },
    });
    logger.info({ apiKeyId: created.id, userId: req.auth!.user.id }, "api key created");
    await recordAudit({
      companyId: created.companyId,
      actor: userActor(req),
      action: "api_key.created",
      target: { type: "api_key", id: created.id, label: created.name },
      detail: { scopes: created.scopes },
      req,
    });
    // The only response that ever contains the plaintext key.
    res.status(201).json({ ...serialize(created), key });
  } catch (err) {
    logger.error({ err }, "failed to create api key");
    res.status(500).json({ error: "failed to create api key" });
  }
});

// Revocation keeps the row so past use stays attributable.
apiKeysRouter.delete("/api-keys/:id", async (req, res) => {
  const id = String(req.params.id);
  try {
    const existing = await prisma.apiKey.findFirst({
      where: { id, companyId: req.auth!.company.id, revokedAt: null },
    });
    const result = existing
      ? await prisma.apiKey.updateMany({ where: { id: existing.id, revokedAt: null }, data: { revokedAt: new Date() } })
      : { count: 0 };
    if (!existing || result.count === 0) {
      return res.status(404).json({ error: "api key not found" });
    }
    logger.info({ apiKeyId: id, userId: req.auth!.user.id }, "api key revoked");
    await recordAudit({
      companyId: existing.companyId,
      actor: userActor(req),
      action: "api_key.revoked",
      target: { type: "api_key", id: existing.id, label: existing.name },
      req,
    });
    res.status(204).end();
  } catch (err) {
    logger.error({ err, apiKeyId: id }, "failed to revoke api key");
    res.status(500).json({ error: "failed to revoke api key" });
  }
});
