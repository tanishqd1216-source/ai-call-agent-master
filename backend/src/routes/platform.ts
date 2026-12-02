import { createHash, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { DEFAULT_DEPARTMENTS } from "../lib/companyDefaults.js";
import { createInvite } from "../lib/invites.js";
import { PLATFORM_ACTOR, recordAudit } from "../lib/audit.js";
import { LIMITS, clientIp, hit } from "../lib/rateLimit.js";

export const platformRouter = Router();

// Creating a company: a new tenant with the default departments and agents,
// and an invite for its first admin.
//
// This is for whoever runs the platform, not for visitors. It works only with
// the platform secret (PLATFORM_ADMIN_SECRET, sent as X-Platform-Secret). With
// no secret configured the route does not exist. Nobody is given a password
// here: the first admin sets their own through the invite link.

const MIN_SECRET_LENGTH = 24;

const createCompanySchema = z.object({
  name: z.string().trim().min(2).max(100),
  adminEmail: z
    .string()
    .trim()
    .email()
    .max(254)
    .transform((v) => v.toLowerCase()),
});

function configuredSecret(): string | null {
  const secret = process.env.PLATFORM_ADMIN_SECRET ?? "";
  return secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

// Compared as digests, so the comparison takes the same time whatever was sent.
function secretMatches(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002";
}

platformRouter.post("/platform/companies", async (req, res) => {
  const expected = configuredSecret();
  if (!expected) {
    return res.status(404).json({ error: "not found" });
  }
  // Counted before the secret is checked, so it cannot be guessed at speed.
  const state = await hit(LIMITS.platformPerIp(), clientIp(req));
  if (!state.allowed) {
    return res
      .status(429)
      .set("Retry-After", String(state.retryAfterSeconds))
      .json({ error: "too many attempts, try again later" });
  }
  if (!secretMatches(req.header("x-platform-secret") ?? "", expected)) {
    logger.warn({ ip: clientIp(req) }, "company creation refused: wrong platform secret");
    return res.status(401).json({ error: "wrong platform secret" });
  }

  const parsed = createCompanySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid company", details: parsed.error.issues });
  }
  const { name, adminEmail } = parsed.data;

  try {
    if (await prisma.user.findUnique({ where: { email: adminEmail } })) {
      return res.status(409).json({ error: "this email address already has an account" });
    }
    const { company, invite, token } = await prisma.$transaction(async (tx) => {
      const company = await tx.company.create({ data: { name } });
      for (const dept of DEFAULT_DEPARTMENTS) {
        const department = await tx.department.create({
          data: { companyId: company.id, slug: dept.slug, name: dept.name, sortOrder: dept.sortOrder },
        });
        await tx.agent.createMany({
          data: dept.agents.map((agent, index) => ({
            name: agent.name,
            departmentId: department.id,
            companyId: company.id,
            sortOrder: index,
            launchUrl: agent.launchUrl ?? null,
            key: agent.key ?? null,
          })),
        });
      }
      const created = await createInvite(tx, {
        companyId: company.id,
        email: adminEmail,
        role: "admin",
        invitedByLabel: "platform",
      });
      return { company, ...created };
    });

    await recordAudit({
      companyId: company.id,
      actor: PLATFORM_ACTOR,
      action: "company.created",
      target: { type: "company", id: company.id, label: company.name },
      req,
    });
    await recordAudit({
      companyId: company.id,
      actor: PLATFORM_ACTOR,
      action: "user.invited",
      target: { type: "invite", id: invite.id, label: invite.email },
      detail: { role: invite.role },
      req,
    });
    logger.info({ companyId: company.id }, "company created");
    // The only response that ever contains the invite token.
    res.status(201).json({
      company: { id: company.id, name: company.name },
      invite: { email: invite.email, role: invite.role, expiresAt: invite.expiresAt },
      token,
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return res.status(409).json({ error: "a company with this name already exists" });
    }
    logger.error({ err }, "failed to create company");
    res.status(500).json({ error: "failed to create company" });
  }
});
