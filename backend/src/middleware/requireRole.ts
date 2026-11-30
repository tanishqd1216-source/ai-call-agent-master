import type { NextFunction, Request, Response } from "express";
import type { Role } from "../../generated/prisma/client.js";

// Must run after requireAuth.
export function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      res.status(401).json({ error: "unauthenticated" });
      return;
    }
    if (!roles.includes(req.auth.user.role)) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    next();
  };
}
