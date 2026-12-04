import { createHash, randomBytes } from "node:crypto";
import { prisma } from "./prisma.js";
import type { Prisma, Role, UserInvite } from "../../generated/prisma/client.js";

// An invite is a one-time link. The link carries a random token; the database
// keeps only its SHA-256, so reading the table does not let anyone join.

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export type InviteStatus = "pending" | "expired" | "accepted" | "revoked";

export function inviteStatus(invite: Pick<UserInvite, "acceptedAt" | "revokedAt" | "expiresAt">, now = new Date()): InviteStatus {
  if (invite.acceptedAt) return "accepted";
  if (invite.revokedAt) return "revoked";
  if (invite.expiresAt <= now) return "expired";
  return "pending";
}

// Creates an invite and returns the token for its link. The token is not
// stored and cannot be shown again. Any earlier invite still open for the
// same address in the same company is revoked, so only one link works.
export async function createInvite(
  db: Prisma.TransactionClient | typeof prisma,
  input: { companyId: string; email: string; role: Role; invitedByLabel: string },
): Promise<{ invite: UserInvite; token: string }> {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  await db.userInvite.updateMany({
    where: { companyId: input.companyId, email: input.email, acceptedAt: null, revokedAt: null },
    data: { revokedAt: now },
  });
  const invite = await db.userInvite.create({
    data: {
      companyId: input.companyId,
      email: input.email,
      role: input.role,
      tokenHash: hashInviteToken(token),
      invitedByLabel: input.invitedByLabel,
      expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
    },
  });
  return { invite, token };
}

// The invite a token opens, if it can still be used.
export async function findOpenInvite(token: string) {
  const invite = await prisma.userInvite.findUnique({
    where: { tokenHash: hashInviteToken(token) },
    include: { company: true },
  });
  if (!invite || inviteStatus(invite) !== "pending") return null;
  return invite;
}
