"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { acceptInviteAction, type AcceptInviteState } from "@/app/invite/[token]/actions";

export function AcceptInviteForm({ token, email }: { token: string; email: string }) {
  const [state, formAction, isPending] = useActionState<AcceptInviteState, FormData>(acceptInviteAction, null);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      {/* Lets a password manager save the new password against the right address. */}
      <input type="hidden" name="username" value={email} autoComplete="username" />
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-muted-foreground">Your name</span>
        <Input name="name" autoComplete="name" maxLength={100} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-muted-foreground">Choose a password</span>
        <Input name="password" type="password" required minLength={10} autoComplete="new-password" />
        <span className="text-xs text-muted-foreground">At least 10 characters.</span>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-muted-foreground">Type it again</span>
        <Input name="confirm" type="password" required minLength={10} autoComplete="new-password" />
      </label>

      {state?.error && (
        <p role="alert" className="text-sm text-status-error-fg bg-status-error-bg rounded-lg px-3 py-2">
          {state.error}
        </p>
      )}

      <Button type="submit" disabled={isPending}>
        {isPending ? "Creating your account…" : "Create account and sign in"}
      </Button>
    </form>
  );
}
