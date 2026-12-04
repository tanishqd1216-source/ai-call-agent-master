"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createCompanyAction, type NewCompanyState } from "@/app/platform/new-company/actions";
import { createCompanyAsAdminAction } from "@/app/(shell)/platform/actions";

// "secret": anyone holding the platform secret, typed in each time.
// "session": the signed-in Meridian admin, who needs no secret.
export function NewCompanyForm({ mode = "secret" }: { mode?: "secret" | "session" }) {
  const [state, formAction, isPending] = useActionState<NewCompanyState, FormData>(
    mode === "session" ? createCompanyAsAdminAction : createCompanyAction,
    null,
  );
  const [copied, setCopied] = useState(false);
  const created = state && "created" in state ? state.created : null;
  const error = state && "error" in state ? state.error : null;

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      // Clipboard access can be blocked; the link stays selectable on screen.
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <form
        action={(formData) => {
          setCopied(false);
          formAction(formData);
        }}
        className="flex flex-col gap-4"
      >
        {mode === "secret" && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-muted-foreground">Platform secret</span>
            <Input name="secret" type="password" required autoComplete="off" />
            <span className="text-xs text-muted-foreground">
              The value of PLATFORM_ADMIN_SECRET on the server. It is checked there and not stored by this page.
            </span>
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-muted-foreground">Company name</span>
          <Input name="name" required minLength={2} maxLength={100} placeholder="Northside Vets" autoComplete="off" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-muted-foreground">First admin’s email address</span>
          <Input name="adminEmail" type="email" required placeholder="owner@company.com" autoComplete="off" />
        </label>

        {error && (
          <p role="alert" className="text-sm text-status-error-fg bg-status-error-bg rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        <Button type="submit" disabled={isPending}>
          {isPending ? "Creating…" : "Create company"}
        </Button>
      </form>

      {created && (
        <div className="rounded-lg border border-primary/40 bg-primary/5 p-4 flex flex-col gap-2">
          <p className="text-sm font-medium">
            {created.companyName} is ready. Send this link to {created.adminEmail} so they can set a password and sign
            in as its admin. It works once, for 7 days, and will not be shown again.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <code className="flex-1 min-w-0 break-all rounded-md bg-background border border-border px-3 py-2 text-xs select-all">
              {created.link}
            </code>
            <Button type="button" variant="outline" onClick={() => copy(created.link)}>
              {copied ? "Copied" : "Copy link"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
