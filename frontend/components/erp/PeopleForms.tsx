"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ErpRole } from "@/lib/erp-api";
import {
  changeRoleAction,
  inviteAction,
  removePersonAction,
  type InviteFormState,
  type RowActionState,
} from "@/app/(shell)/erp/(dashboard)/people/actions";

const SELECT =
  "h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export const ROLE_LABELS: Record<ErpRole, string> = {
  admin: "Admin",
  operator: "Operator",
  viewer: "Viewer",
};

function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="text-sm text-status-error-fg bg-status-error-bg rounded-lg px-3 py-2">
      {children}
    </p>
  );
}

function RoleOptions() {
  return (
    <>
      <option value="viewer">Viewer: can read calls and settings</option>
      <option value="operator">Operator: can also launch agents</option>
      <option value="admin">Admin: can also manage people, keys and agents</option>
    </>
  );
}

export function InviteForm() {
  const [state, formAction, isPending] = useActionState<InviteFormState, FormData>(inviteAction, null);
  const [copied, setCopied] = useState(false);

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      // Clipboard access can be blocked; the link stays selectable on screen.
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <form
        action={(formData) => {
          setCopied(false);
          formAction(formData);
        }}
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
      >
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="font-medium text-muted-foreground">Email address</span>
          <Input name="email" type="email" required placeholder="colleague@company.com" autoComplete="off" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-muted-foreground">Role</span>
          <select name="role" defaultValue="operator" className={SELECT}>
            <RoleOptions />
          </select>
        </label>
        <Button type="submit" disabled={isPending}>
          {isPending ? "Creating…" : "Create invite link"}
        </Button>
      </form>

      {state?.error && <ErrorNote>{state.error}</ErrorNote>}

      {state?.link && (
        <div className="rounded-lg border border-primary/40 bg-primary/5 p-4 flex flex-col gap-2">
          <p className="text-sm font-medium">
            Send this link to {state.email}. It works once, for 7 days, and will not be shown again.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <code className="flex-1 min-w-0 break-all rounded-md bg-background border border-border px-3 py-2 text-xs select-all">
              {state.link}
            </code>
            <Button type="button" variant="outline" onClick={() => copy(state.link!)}>
              {copied ? "Copied" : "Copy link"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Meridian does not email it for you. Anyone who has this link can join as {state.email}.
          </p>
        </div>
      )}
    </div>
  );
}

// The role picker and the remove button for one person. Changing the role
// saves at once; removing asks first, because it signs the person out and
// cannot be undone.
export function PersonControls({ id, email, role }: { id: string; email: string; role: ErpRole }) {
  const [roleState, roleAction, rolePending] = useActionState<RowActionState, FormData>(changeRoleAction, null);
  const [removeState, removeAction, removePending] = useActionState<RowActionState, FormData>(removePersonAction, null);
  const [confirming, setConfirming] = useState(false);
  const error = roleState?.error ?? removeState?.error;

  return (
    <div className="flex flex-col items-start gap-2 sm:items-end">
      <div className="flex flex-wrap items-center gap-2">
        <form action={roleAction}>
          <input type="hidden" name="id" value={id} />
          <select
            name="role"
            defaultValue={role}
            disabled={rolePending}
            aria-label={`Role for ${email}`}
            onChange={(e) => e.currentTarget.form?.requestSubmit()}
            className={SELECT}
          >
            <option value="viewer">Viewer</option>
            <option value="operator">Operator</option>
            <option value="admin">Admin</option>
          </select>
        </form>
        {confirming ? (
          <form action={removeAction} className="flex items-center gap-2">
            <input type="hidden" name="id" value={id} />
            <Button type="submit" variant="destructive" size="sm" disabled={removePending}>
              {removePending ? "Removing…" : "Remove and sign out"}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              Keep
            </Button>
          </form>
        ) : (
          <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(true)}>
            Remove
          </Button>
        )}
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  );
}
