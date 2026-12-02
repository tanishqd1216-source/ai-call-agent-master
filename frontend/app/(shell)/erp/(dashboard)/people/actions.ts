"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { ApiError, changeRole, createInvite, removePerson, revokeInvite, type ErpRole } from "@/lib/erp-api";
import { requestOrigin } from "@/lib/site-url";

const PAGE = "/erp/people";
const ROLES: ErpRole[] = ["admin", "operator", "viewer"];

export type InviteFormState = { error?: string; link?: string; email?: string } | null;
export type RowActionState = { error?: string } | null;

function role(value: FormDataEntryValue | null): ErpRole | null {
  return ROLES.includes(value as ErpRole) ? (value as ErpRole) : null;
}

function message(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.status === 403) return "Only an admin can change this.";
  // The backend explains refusals in plain words (already in the company, own role, and so on).
  if (err instanceof ApiError && (err.status === 400 || err.status === 409)) {
    return err.message.charAt(0).toUpperCase() + err.message.slice(1) + ".";
  }
  return fallback;
}

export async function inviteAction(_prev: InviteFormState, formData: FormData): Promise<InviteFormState> {
  const { token } = await requireSession();
  const email = String(formData.get("email") ?? "").trim();
  const chosen = role(formData.get("role"));
  if (!email || !chosen) return { error: "Enter an email address and choose a role." };

  try {
    const created = await createInvite(token, email, chosen);
    revalidatePath(PAGE);
    return { link: `${await requestOrigin()}/invite/${created.token}`, email: created.invite.email };
  } catch (err) {
    return { error: message(err, "Could not create the invite. Try again.") };
  }
}

export async function revokeInviteAction(formData: FormData): Promise<void> {
  const { token } = await requireSession();
  const id = String(formData.get("id") ?? "");
  if (id) await revokeInvite(token, id);
  revalidatePath(PAGE);
}

export async function changeRoleAction(_prev: RowActionState, formData: FormData): Promise<RowActionState> {
  const { token } = await requireSession();
  const id = String(formData.get("id") ?? "");
  const chosen = role(formData.get("role"));
  if (!id || !chosen) return { error: "Choose a role." };
  try {
    await changeRole(token, id, chosen);
  } catch (err) {
    return { error: message(err, "Could not change the role. Try again.") };
  }
  revalidatePath(PAGE);
  return null;
}

export async function removePersonAction(_prev: RowActionState, formData: FormData): Promise<RowActionState> {
  const { token } = await requireSession();
  const id = String(formData.get("id") ?? "");
  if (!id) return null;
  try {
    await removePerson(token, id);
  } catch (err) {
    return { error: message(err, "Could not remove this person. Try again.") };
  }
  revalidatePath(PAGE);
  return null;
}
