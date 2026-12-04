"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import {
  ApiError,
  createApiKey,
  createIntegration,
  deleteIntegration,
  revokeApiKey,
  setIntegrationEnabled,
} from "@/lib/erp-api";

const PAGE = "/erp/integrations";

export type FormState = { error?: string; ok?: boolean } | null;
export type KeyFormState = { error?: string; key?: string; name?: string } | null;

function message(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.status === 403) {
    return "Only an admin can change this.";
  }
  if (err instanceof ApiError && err.status === 400) {
    return "Check the values and try again. The server URL must be a full https:// address.";
  }
  return fallback;
}

export async function createIntegrationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const { token } = await requireSession();

  const name = String(formData.get("name") ?? "").trim();
  const provider = String(formData.get("provider") ?? "").trim();
  const serverUrl = String(formData.get("serverUrl") ?? "").trim();
  const kind = formData.get("kind") === "mcp" ? "mcp" : "crm";
  const authToken = String(formData.get("authToken") ?? "").trim();
  const allowedTools = String(formData.get("allowedTools") ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  if (!name || !provider || !serverUrl) {
    return { error: "Name, provider and server URL are required." };
  }

  try {
    await createIntegration(token, {
      name,
      kind,
      provider,
      serverUrl,
      allowedTools,
      ...(authToken ? { authToken } : {}),
    });
  } catch (err) {
    return { error: message(err, "Could not save the connection. Try again.") };
  }

  revalidatePath(PAGE);
  return { ok: true };
}

export async function toggleIntegrationAction(formData: FormData): Promise<void> {
  const { token } = await requireSession();
  const id = String(formData.get("id") ?? "");
  const enabled = formData.get("enabled") === "true";
  if (id) await setIntegrationEnabled(token, id, enabled);
  revalidatePath(PAGE);
}

export async function deleteIntegrationAction(formData: FormData): Promise<void> {
  const { token } = await requireSession();
  const id = String(formData.get("id") ?? "");
  if (id) await deleteIntegration(token, id);
  revalidatePath(PAGE);
}

export async function createApiKeyAction(
  _prev: KeyFormState,
  formData: FormData,
): Promise<KeyFormState> {
  const { token } = await requireSession();
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { error: "Give the key a name." };

  try {
    const created = await createApiKey(token, name, formData.get("canPublish") === "on");
    revalidatePath(PAGE);
    return { key: created.key, name: created.name };
  } catch (err) {
    return { error: message(err, "Could not create the key. Try again.") };
  }
}

export async function revokeApiKeyAction(formData: FormData): Promise<void> {
  const { token } = await requireSession();
  const id = String(formData.get("id") ?? "");
  if (id) await revokeApiKey(token, id);
  revalidatePath(PAGE);
}
