"use server";

import { redirect } from "next/navigation";
import { acceptInvite } from "@/lib/erp-api";
import { setSessionCookie } from "@/lib/auth";

const MIN_PASSWORD_LENGTH = 10;

export type AcceptInviteState = { error: string } | null;

export async function acceptInviteAction(_prev: AcceptInviteState, formData: FormData): Promise<AcceptInviteState> {
  const token = String(formData.get("token") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  if (!token) return { error: "This invite link is not valid any more." };
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { error: `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.` };
  }
  if (password !== confirm) return { error: "The two passwords do not match." };

  const result = await acceptInvite(token, name, password);
  if (!result.ok) {
    return { error: result.error.charAt(0).toUpperCase() + result.error.slice(1) + "." };
  }

  await setSessionCookie(result.token);
  redirect("/erp");
}
