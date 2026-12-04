import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { loginSchema } from "../lib/schemas.js";
import { verifyPassword } from "../lib/passwords.js";
import { createSession, deleteSession } from "../lib/sessions.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { recordAudit, userActor } from "../lib/audit.js";
import { LIMITS, clientIp, hit, isBlocked } from "../lib/rateLimit.js";

export const authRouter = Router();

authRouter.post("/auth/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid input", issues: parsed.error.issues });
  }
  const { email, password } = parsed.data;
  const ip = clientIp(req);

  try {
    // Too many failed sign-ins for this address or from this caller: refuse
    // without checking the password, so it cannot be guessed at speed.
    const [byEmail, byIp] = await Promise.all([
      isBlocked(LIMITS.loginPerEmail(), email),
      isBlocked(LIMITS.loginPerIp(), ip),
    ]);
    if (!byEmail.allowed || !byIp.allowed) {
      const retryAfter = Math.max(
        byEmail.allowed ? 0 : byEmail.retryAfterSeconds,
        byIp.allowed ? 0 : byIp.retryAfterSeconds,
      );
      return res
        .status(429)
        .set("Retry-After", String(retryAfter))
        .json({ error: "too many failed sign-in attempts, try again later" });
    }

    const user = await prisma.user.findUnique({ where: { email }, include: { company: true } });
    const valid = user ? await verifyPassword(password, user.passwordHash) : false;
    if (!user || !valid) {
      await Promise.all([hit(LIMITS.loginPerEmail(), email), hit(LIMITS.loginPerIp(), ip)]);
      if (user) {
        // Only a real account has a company whose log this belongs in.
        await recordAudit({
          companyId: user.companyId,
          actor: { type: "user", id: user.id, label: user.email },
          action: "auth.login_failed",
          req,
        });
      }
      return res.status(401).json({ error: "invalid credentials" });
    }

    const { token } = await createSession(user.id);
    await recordAudit({
      companyId: user.companyId,
      actor: { type: "user", id: user.id, label: user.email },
      action: "auth.login",
      req,
    });
    res.json({
      token,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      company: { id: user.company.id, name: user.company.name },
      platformAdmin: user.platformAdmin,
    });
  } catch (err) {
    logger.error({ err }, "login failed");
    res.status(500).json({ error: "login failed" });
  }
});

authRouter.post("/auth/logout", requireAuth, async (req, res) => {
  try {
    const header = req.header("authorization") ?? "";
    const token = header.split(" ")[1];
    if (token) await deleteSession(token);
    await recordAudit({
      companyId: req.auth!.homeCompany.id,
      actor: { type: "user", id: req.auth!.user.id, label: req.auth!.user.email },
      action: "auth.logout",
      req,
    });
    res.status(204).end();
  } catch (err) {
    logger.error({ err }, "logout failed");
    res.status(500).json({ error: "logout failed" });
  }
});

authRouter.get("/auth/me", requireAuth, (req, res) => {
  const { user, company, homeCompany, platformAdmin, actingAsPlatformAdmin } = req.auth!;
  res.json({
    user: { id: user.id, email: user.email, name: user.name, role: user.role },
    // The company this session is working in. For a platform admin who has
    // opened another company it is that company, and `homeCompany` is their own.
    company: { id: company.id, name: company.name },
    platformAdmin,
    actingAsPlatformAdmin,
    homeCompany: { id: homeCompany.id, name: homeCompany.name },
  });
});
