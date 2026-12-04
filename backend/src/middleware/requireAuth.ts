import type { NextFunction, Request, Response } from "express";
import { getSessionByToken } from "../lib/sessions.js";

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.header("authorization") ?? "";
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) {
    res.status(401).json({ error: "unauthenticated" });
    return;
  }

  const session = await getSessionByToken(token);
  if (!session) {
    res.status(401).json({ error: "unauthenticated" });
    return;
  }

  const { user } = session;
  // Only a platform admin can be somewhere other than their own company, and
  // there they act as that company's admin.
  const opened =
    user.platformAdmin && session.actingCompany && session.actingCompany.id !== user.companyId
      ? session.actingCompany
      : null;
  req.auth = {
    user: opened ? { ...user, role: "admin", companyId: opened.id } : user,
    company: opened ?? user.company,
    homeCompany: user.company,
    platformAdmin: user.platformAdmin,
    actingAsPlatformAdmin: Boolean(opened),
    sessionToken: token,
  };
  next();
}
