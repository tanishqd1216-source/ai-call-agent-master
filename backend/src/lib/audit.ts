import type { Request } from "express";
import { prisma } from "./prisma.js";
import { logger } from "./logger.js";
import { clientIp } from "./rateLimit.js";
import type { Prisma } from "../../generated/prisma/client.js";

// The audit log: who did what in a company, and when. One row per action,
// written once and never changed. It records administrative actions (sign-ins,
// people, keys, connections, agent definitions), not calls; calls have their
// own history.

export const AUDIT_ACTIONS = [
  "auth.login",
  "auth.login_failed",
  "auth.logout",
  "user.invited",
  "user.invite_revoked",
  "user.joined",
  "user.role_changed",
  "user.removed",
  "api_key.created",
  "api_key.revoked",
  "integration.created",
  "integration.updated",
  "integration.deleted",
  "agent.key_set",
  "agent_definition.published",
  "agent_definition.activated",
  "company.created",
  "platform.entered",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type AuditActor = { type: "user" | "api_key" | "platform"; id?: string | null; label?: string | null };
export type AuditTarget = { type: string; id?: string | null; label?: string | null };

// A platform admin acting inside a company is recorded as such, so the
// company can tell its own people's actions from the platform's.
export function userActor(req: Request): AuditActor {
  const { user, actingAsPlatformAdmin } = req.auth!;
  return { type: actingAsPlatformAdmin ? "platform" : "user", id: user.id, label: user.email };
}

export function apiKeyActor(req: Request): AuditActor {
  return { type: "api_key", id: req.machine!.apiKeyId, label: req.machine!.apiKeyName };
}

export const PLATFORM_ACTOR: AuditActor = { type: "platform", label: "platform" };

// Never throws: failing to write the log must not fail the action it records.
// It is awaited by callers, so an entry exists by the time they respond.
export async function recordAudit(entry: {
  companyId: string;
  actor: AuditActor;
  action: AuditAction;
  target?: AuditTarget;
  detail?: Record<string, unknown>;
  req?: Request;
}): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        companyId: entry.companyId,
        actorType: entry.actor.type,
        actorId: entry.actor.id ?? null,
        actorLabel: entry.actor.label ?? null,
        action: entry.action,
        targetType: entry.target?.type ?? null,
        targetId: entry.target?.id ?? null,
        targetLabel: entry.target?.label ?? null,
        detail: entry.detail ? (entry.detail as Prisma.InputJsonValue) : undefined,
        ip: entry.req ? clientIp(entry.req) : null,
      },
    });
  } catch (err) {
    logger.error({ err, action: entry.action, companyId: entry.companyId }, "failed to write audit log entry");
  }
}
