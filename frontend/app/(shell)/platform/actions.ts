"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { ApiError, createCompanyAsPlatformAdmin, openCompany } from "@/lib/erp-api";
import { requestOrigin } from "@/lib/site-url";
import type { NewCompanyState } from "@/app/platform/new-company/actions";

const PAGE = "/platform";

// The backend decides who may do any of this; these actions only pass the
// session along. To anyone who is not a platform admin it answers "not found".

// Opens a company: from here on every page shows that company, and the
// platform admin works in it as its admin.
export async function openCompanyAction(formData: FormData): Promise<void> {
  const { token } = await requireSession();
  const companyId = String(formData.get("companyId") ?? "");
  if (!companyId) return;
  try {
    await openCompany(token, companyId);
  } catch (err) {
    // A company that has just been removed, or a session that is no longer a
    // platform admin's: show the list again rather than an error page.
    if (!(err instanceof ApiError)) throw err;
    revalidatePath(PAGE);
    return;
  }
  // The sidebar and every page now belong to another company.
  revalidatePath("/", "layout");
  redirect("/erp");
}

// Back to the platform admin's own company and the list of companies.
export async function leaveCompanyAction(): Promise<void> {
  const { token } = await requireSession();
  try {
    await openCompany(token, null);
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
  }
  revalidatePath("/", "layout");
  redirect(PAGE);
}

export async function createCompanyAsAdminAction(_prev: NewCompanyState, formData: FormData): Promise<NewCompanyState> {
  const { token } = await requireSession();
  const name = String(formData.get("name") ?? "").trim();
  const adminEmail = String(formData.get("adminEmail") ?? "").trim();
  if (!name || !adminEmail) {
    return { error: "Enter the company's name and its first admin's email address." };
  }

  const result = await createCompanyAsPlatformAdmin(token, name, adminEmail);
  if (!result.ok) {
    if (result.status === 404 || result.status === 401) {
      return { error: "Only the Meridian admin can create a company. Sign in again as the Meridian admin." };
    }
    if (result.status === 400) {
      return { error: "Check the values: the name needs at least 2 characters and the email must be a full address." };
    }
    return { error: result.error.charAt(0).toUpperCase() + result.error.slice(1) + "." };
  }

  revalidatePath(PAGE);
  return {
    created: {
      companyName: result.created.company.name,
      adminEmail: result.created.invite.email,
      link: `${await requestOrigin()}/invite/${result.created.token}`,
    },
  };
}
