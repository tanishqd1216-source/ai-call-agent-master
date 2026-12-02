import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";
import { hashPassword } from "../lib/passwords.js";
import { createSession } from "../lib/sessions.js";
import { createInvite, findOpenInvite, inviteStatus } from "../lib/invites.js";
import { recordAudit, userActor } from "../lib/audit.js";
import { LIMITS, clientIp, hit } from "../lib/rateLimit.js";
import type { User, UserInvite } from "../../generated/prisma/client.js";

export const usersRouter = Router();

// People in a company, and invitations to join it.
//
// An admin invites someone by email and role and gets a one-time link to send
// them. The dashboard sends no email itself. Opening the link lets the person
// set a name and password, which creates their account and signs them in.

const ROLES = ["admin", "operator", "viewer"] as const;
const MIN_PASSWORD_LENGTH = 10;

const email = z
  .string()
  .trim()
  .email()
  .max(254)
  .transform((v) => v.toLowerCase());

const inviteSchema = z.object({ email, role: z.enum(ROLES) });
const roleSchema = z.object({ role: z.enum(ROLES) });
const acceptSchema = z.object({
  token: z.string().min(20).max(200),
  name: z.string().trim().min(1).max(100).optional(),
  password: z.string().min(MIN_PASSWORD_LENGTH).max(200),
});

function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function userView(u: User) {
  return { id: u.id, email: u.email, name: u.name, role: u.role, createdAt: u.createdAt };
}

function inviteView(i: UserInvite) {
  return {
    id: i.id,
    email: i.email,
    role: i.role,
    status: inviteStatus(i),
    invitedBy: i.invitedByLabel,
    expiresAt: i.expiresAt,
    createdAt: i.createdAt,
  };
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002";
}

// ── Admin routes ───────────────────────────────────────────────────────────────

const admin = [requireAuth, requireRole("admin")];

usersRouter.get("/users", ...admin, async (req, res) => {
  const companyId = req.auth!.company.id;
  try {
    const [users, invites] = await Promise.all([
      prisma.user.findMany({ where: { companyId }, orderBy: { createdAt: "asc" } }),
      // Invites that are still open or ran out; accepted and revoked ones are in the audit log.
      prisma.userInvite.findMany({
        where: { companyId, acceptedAt: null, revokedAt: null },
        orderBy: { createdAt: "desc" },
      }),
    ]);
    res.json({ users: users.map(userView), invites: invites.map(inviteView) });
  } catch (err) {
    logger.error({ err }, "failed to list users");
    res.status(500).json({ error: "failed to list users" });
  }
});

usersRouter.post("/invites", ...admin, async (req, res) => {
  const parsed = inviteSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid invite", details: parsed.error.issues });
  }
  const companyId = req.auth!.company.id;
  try {
    // An email address is one account, in one company.
    const existing = await prisma.user.findUnique({ where: { email: parsed.data.email } });
    if (existing) {
      return res.status(409).json({
        error:
          existing.companyId === companyId
            ? "this person is already in your company"
            : "this email address already has an account",
      });
    }
    const { invite, token } = await createInvite(prisma, {
      companyId,
      email: parsed.data.email,
      role: parsed.data.role,
      invitedByLabel: req.auth!.user.email,
    });
    await recordAudit({
      companyId,
      actor: userActor(req),
      action: "user.invited",
      target: { type: "invite", id: invite.id, label: invite.email },
      detail: { role: invite.role },
      req,
    });
    // The only response that ever contains the token.
    res.status(201).json({ invite: inviteView(invite), token });
  } catch (err) {
    logger.error({ err }, "failed to create invite");
    res.status(500).json({ error: "failed to create invite" });
  }
});

usersRouter.delete("/invites/:id", ...admin, async (req, res) => {
  const companyId = req.auth!.company.id;
  try {
    const invite = await prisma.userInvite.findFirst({
      where: { id: param(req.params.id), companyId, acceptedAt: null, revokedAt: null },
    });
    if (!invite) {
      return res.status(404).json({ error: "invite not found" });
    }
    await prisma.userInvite.update({ where: { id: invite.id }, data: { revokedAt: new Date() } });
    await recordAudit({
      companyId,
      actor: userActor(req),
      action: "user.invite_revoked",
      target: { type: "invite", id: invite.id, label: invite.email },
      req,
    });
    res.status(204).end();
  } catch (err) {
    logger.error({ err }, "failed to revoke invite");
    res.status(500).json({ error: "failed to revoke invite" });
  }
});

// An admin cannot change or remove themselves, so a company always keeps the
// admin who is making the change.
usersRouter.patch("/users/:id", ...admin, async (req, res) => {
  const parsed = roleSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid role", details: parsed.error.issues });
  }
  const companyId = req.auth!.company.id;
  const id = param(req.params.id);
  if (id === req.auth!.user.id) {
    return res.status(400).json({ error: "you cannot change your own role" });
  }
  try {
    const user = await prisma.user.findFirst({ where: { id, companyId } });
    if (!user) {
      return res.status(404).json({ error: "user not found" });
    }
    if (user.role === parsed.data.role) {
      return res.json(userView(user));
    }
    const updated = await prisma.user.update({ where: { id: user.id }, data: { role: parsed.data.role } });
    await recordAudit({
      companyId,
      actor: userActor(req),
      action: "user.role_changed",
      target: { type: "user", id: user.id, label: user.email },
      detail: { from: user.role, to: updated.role },
      req,
    });
    res.json(userView(updated));
  } catch (err) {
    logger.error({ err }, "failed to change role");
    res.status(500).json({ error: "failed to change role" });
  }
});

usersRouter.delete("/users/:id", ...admin, async (req, res) => {
  const companyId = req.auth!.company.id;
  const id = param(req.params.id);
  if (id === req.auth!.user.id) {
    return res.status(400).json({ error: "you cannot remove yourself" });
  }
  try {
    const user = await prisma.user.findFirst({ where: { id, companyId } });
    if (!user) {
      return res.status(404).json({ error: "user not found" });
    }
    // Their sessions go with them, so they are signed out at once.
    await prisma.$transaction([
      prisma.session.deleteMany({ where: { userId: user.id } }),
      prisma.user.delete({ where: { id: user.id } }),
    ]);
    await recordAudit({
      companyId,
      actor: userActor(req),
      action: "user.removed",
      target: { type: "user", id: user.id, label: user.email },
      detail: { role: user.role },
      req,
    });
    res.status(204).end();
  } catch (err) {
    logger.error({ err }, "failed to remove user");
    res.status(500).json({ error: "failed to remove user" });
  }
});

// ── Public routes: the invited person, who has no account yet ───────────────────
// Both answer the same way for a token that is wrong, used, revoked or expired,
// and both are rate limited by address so tokens cannot be guessed at speed.

async function tooManyInviteRequests(req: Parameters<typeof clientIp>[0]): Promise<number | null> {
  const state = await hit(LIMITS.invitePerIp(), clientIp(req));
  return state.allowed ? null : state.retryAfterSeconds;
}

const INVITE_GONE = "this invite link is not valid any more";

usersRouter.get("/invites/lookup/:token", async (req, res) => {
  const retryAfter = await tooManyInviteRequests(req);
  if (retryAfter !== null) {
    return res.status(429).set("Retry-After", String(retryAfter)).json({ error: "too many attempts, try again later" });
  }
  try {
    const invite = await findOpenInvite(param(req.params.token));
    if (!invite) {
      return res.status(404).json({ error: INVITE_GONE });
    }
    res.json({ email: invite.email, role: invite.role, companyName: invite.company.name, expiresAt: invite.expiresAt });
  } catch (err) {
    logger.error({ err }, "failed to look up invite");
    res.status(500).json({ error: "failed to look up invite" });
  }
});

usersRouter.post("/invites/accept", async (req, res) => {
  const retryAfter = await tooManyInviteRequests(req);
  if (retryAfter !== null) {
    return res.status(429).set("Retry-After", String(retryAfter)).json({ error: "too many attempts, try again later" });
  }
  const parsed = acceptSchema.safeParse(req.body);
  if (!parsed.success) {
    const short = parsed.error.issues.some((i) => i.path[0] === "password");
    return res.status(400).json({
      error: short ? `choose a password of at least ${MIN_PASSWORD_LENGTH} characters` : "invalid request",
      details: parsed.error.issues,
    });
  }
  try {
    const invite = await findOpenInvite(parsed.data.token);
    if (!invite) {
      return res.status(404).json({ error: INVITE_GONE });
    }
    const passwordHash = await hashPassword(parsed.data.password);
    // Marking the invite accepted only where it is still open means two
    // requests with the same link cannot both create an account.
    const user = await prisma.$transaction(async (tx) => {
      const claimed = await tx.userInvite.updateMany({
        where: { id: invite.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        data: { acceptedAt: new Date() },
      });
      if (claimed.count !== 1) return null;
      return tx.user.create({
        data: {
          email: invite.email,
          name: parsed.data.name ?? null,
          passwordHash,
          role: invite.role,
          companyId: invite.companyId,
        },
      });
    });
    if (!user) {
      return res.status(404).json({ error: INVITE_GONE });
    }
    await recordAudit({
      companyId: invite.companyId,
      actor: { type: "user", id: user.id, label: user.email },
      action: "user.joined",
      target: { type: "user", id: user.id, label: user.email },
      detail: { role: user.role, invitedBy: invite.invitedByLabel },
      req,
    });
    const { token } = await createSession(user.id);
    res.status(201).json({
      token,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      company: { id: invite.company.id, name: invite.company.name },
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return res.status(409).json({ error: "this email address already has an account" });
    }
    logger.error({ err }, "failed to accept invite");
    res.status(500).json({ error: "failed to accept invite" });
  }
});
