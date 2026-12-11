"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { updateCommitment, type CommitmentStatus } from "@/lib/api";

const STATUSES: CommitmentStatus[] = ["open", "done", "cancelled"];

// Mark a promise done, not needed, or open again. The backend checks that the
// signed-in person may do this (admins and operators) and that the promise is
// their company's; this only passes their session along.
export async function setPromiseStatusAction(formData: FormData): Promise<void> {
  const { token } = await requireSession();
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "") as CommitmentStatus;
  if (!id || !STATUSES.includes(status)) return;
  try {
    await updateCommitment(token, id, status);
  } catch (err) {
    // A viewer's button is never shown; anything else is left for the next load to show.
    if ((err as { status?: number }).status !== 403) throw err;
  }
  revalidatePath("/promises");
  const callId = String(formData.get("callId") ?? "");
  if (callId) revalidatePath(`/calls-history/${encodeURIComponent(callId)}`);
}
