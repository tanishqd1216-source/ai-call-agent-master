"use server";

import { createCompany } from "@/lib/erp-api";
import { requestOrigin } from "@/lib/site-url";

export type NewCompanyState =
  | { error: string }
  | { created: { companyName: string; adminEmail: string; link: string } }
  | null;

// The platform secret is passed straight through to the backend, which is
// what checks it. It is not kept here, in a cookie or anywhere else.
export async function createCompanyAction(_prev: NewCompanyState, formData: FormData): Promise<NewCompanyState> {
  const secret = String(formData.get("secret") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  const adminEmail = String(formData.get("adminEmail") ?? "").trim();
  if (!secret || !name || !adminEmail) {
    return { error: "Enter the platform secret, the company's name and its first admin's email address." };
  }

  const result = await createCompany(secret, name, adminEmail);
  if (!result.ok) {
    if (result.status === 404) {
      return { error: "Company creation is switched off on this server: no platform secret is configured." };
    }
    if (result.status === 401) return { error: "That is not the platform secret." };
    if (result.status === 429) return { error: "Too many attempts. Wait a while before trying again." };
    if (result.status === 400) {
      return { error: "Check the values: the name needs at least 2 characters and the email must be a full address." };
    }
    return { error: result.error.charAt(0).toUpperCase() + result.error.slice(1) + "." };
  }

  return {
    created: {
      companyName: result.created.company.name,
      adminEmail: result.created.invite.email,
      link: `${await requestOrigin()}/invite/${result.created.token}`,
    },
  };
}
