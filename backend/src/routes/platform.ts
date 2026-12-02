import { createHash, timingSafeEqual } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { DEFAULT_DEPARTMENTS } from "../lib/companyDefaults.js";
import { createInvite } from "../lib/invites.js";
import { PLATFORM_ACTOR, recordAudit, type AuditActor } from "../lib/audit.js";
import { LIMITS, clientIp, hit } from "../lib/rateLimit.js";
import { getSessionByToken, setActingCompany } from "../lib/sessions.js";
import { requireAuth } from "../middleware/requireAuth.js";

export const platformRouter = Router();

// What whoever runs the platform can do across companies.
//
// A platform admin is a user with `platformAdmin` set. They belong to the
// platform operator's own company, can list every company, and can open any
// of them: from then on that session works inside the opened company as its
// admin, through the same routes its own admins use. Opening a company is
// written to that company's audit log.
//
// Creating a company needs either a platform admin's session or the platform
// secret (PLATFORM_ADMIN_SECRET, sent as X-Platform-Secret). With neither it
// cannot be done; there is no public sign-up.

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

const openCompanySchema = z.object({ companyId: z.string().min(1).max(100).nullable() });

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

// Must run after requireAuth. Answers 404, not 403: to anyone else these
// routes do not exist.
function requirePlatformAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.auth?.platformAdmin) {
    res.status(404).json({ error: "not found" });
    return;
  }
  next();
}

// ── Every company, for a platform admin ─────────────────────────────────────────

platformRouter.get("/platform/companies", requireAuth, requirePlatformAdmin, async (req, res) => {
  try {
    const companies = await prisma.company.findMany({
      orderBy: { createdAt: "asc" },
      include: { _count: { select: { users: true, calls: true, agents: true } } },
    });
    res.json({
      // The company this session is working in right now, and the admin's own.
      currentCompanyId: req.auth!.company.id,
      homeCompanyId: req.auth!.homeCompany.id,
      companies: companies.map((c) => ({
        id: c.id,
        name: c.name,
        createdAt: c.createdAt,
        people: c._count.users,
        calls: c._count.calls,
        agents: c._count.agents,
      })),
    });
  } catch (err) {
    logger.error({ err }, "failed to list companies");
    res.status(500).json({ error: "failed to list companies" });
  }
});

// Opens a company in this session, or with `companyId: null` goes back to the
// platform admin's own.
platformRouter.post("/platform/open", requireAuth, requirePlatformAdmin, async (req, res) => {
  const parsed = openCompanySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid payload", details: parsed.error.issues });
  }
  const auth = req.auth!;
  try {
    const target =
      parsed.data.companyId === null || parsed.data.companyId === auth.homeCompany.id
        ? null
        : await prisma.company.findUnique({ where: { id: parsed.data.companyId } });
    if (parsed.data.companyId !== null && parsed.data.companyId !== auth.homeCompany.id && !target) {
      return res.status(404).json({ error: "company not found" });
    }
    await setActingCompany(auth.sessionToken, target?.id ?? null);
    if (target && target.id !== auth.company.id) {
      await recordAudit({
        companyId: target.id,
        actor: { type: "platform", id: auth.user.id, label: auth.user.email },
        action: "platform.entered",
        target: { type: "company", id: target.id, label: target.name },
        req,
      });
    }
    const company = target ?? auth.homeCompany;
    res.json({ company: { id: company.id, name: company.name } });
  } catch (err) {
    logger.error({ err }, "failed to open company");
    res.status(500).json({ error: "failed to open company" });
  }
});

// ── Creating a company ─────────────────────────────────────────────────────────
// A new tenant with the default departments and agents, and an invite for its
// first admin. Nobody is given a password here: the first admin sets their own
// through the invite link.

// Who is asking: a signed-in platform admin, or someone holding the secret.
// Answers the request itself and returns null when it is neither.
async function companyCreator(req: Request, res: Response): Promise<AuditActor | null> {
  const [scheme, token] = (req.header("authorization") ?? "").split(" ");
  if (scheme === "Bearer" && token) {
    const session = await getSessionByToken(token);
    if (session?.user.platformAdmin) {
      return { type: "platform", id: session.user.id, label: session.user.email };
    }
  }

  const expected = configuredSecret();
  if (!expected) {
    res.status(404).json({ error: "not found" });
    return null;
  }
  // Counted before the secret is checked, so it cannot be guessed at speed.
  const state = await hit(LIMITS.platformPerIp(), clientIp(req));
  if (!state.allowed) {
    res
      .status(429)
      .set("Retry-After", String(state.retryAfterSeconds))
      .json({ error: "too many attempts, try again later" });
    return null;
  }
  if (!secretMatches(req.header("x-platform-secret") ?? "", expected)) {
    logger.warn({ ip: clientIp(req) }, "company creation refused: wrong platform secret");
    res.status(401).json({ error: "wrong platform secret" });
    return null;
  }
  return PLATFORM_ACTOR;
}

platformRouter.post("/platform/companies", async (req, res) => {
  let actor: AuditActor | null;
  try {
    actor = await companyCreator(req, res);
  } catch (err) {
    logger.error({ err }, "failed to check who is creating a company");
    return res.status(500).json({ error: "failed to create company" });
  }
  if (!actor) return;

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
        invitedByLabel: actor.label ?? "platform",
      });
      return { company, ...created };
    });

    await recordAudit({
      companyId: company.id,
      actor,
      action: "company.created",
      target: { type: "company", id: company.id, label: company.name },
      req,
    });
    await recordAudit({
      companyId: company.id,
      actor,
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
