"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  createApiKeyAction,
  createIntegrationAction,
  type FormState,
  type KeyFormState,
} from "@/app/(shell)/erp/(dashboard)/integrations/actions";

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="text-sm text-status-error-fg bg-status-error-bg rounded-lg px-3 py-2">
      {children}
    </p>
  );
}

export function NewIntegrationForm() {
  const [state, formAction, isPending] = useActionState<FormState, FormData>(
    createIntegrationAction,
    null,
  );
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state?.ok) formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name">
          <Input name="name" required placeholder="HubSpot production" />
        </Field>
        <Field label="Type">
          <select
            name="kind"
            defaultValue="crm"
            className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
          >
            <option value="crm">CRM</option>
            <option value="mcp">MCP server</option>
          </select>
        </Field>
        <Field label="Provider">
          <Input name="provider" required placeholder="hubspot, salesforce, zoho, custom" />
        </Field>
        <Field label="Server URL" hint="The MCP endpoint the voice agent connects to during a call.">
          <Input name="serverUrl" type="url" required placeholder="https://mcp.example.com/mcp" />
        </Field>
        <Field label="Auth token" hint="Optional. Stored encrypted and never shown again.">
          <Input name="authToken" type="password" autoComplete="off" />
        </Field>
        <Field label="Allowed tools" hint="Optional, comma-separated. Leave empty to allow every tool.">
          <Input name="allowedTools" placeholder="search_contacts, create_ticket" />
        </Field>
      </div>

      {state?.error && <ErrorNote>{state.error}</ErrorNote>}

      <div>
        <Button type="submit" disabled={isPending}>
          {isPending ? "Saving…" : "Add connection"}
        </Button>
      </div>
    </form>
  );
}

export function NewApiKeyForm() {
  const [state, formAction, isPending] = useActionState<KeyFormState, FormData>(
    createApiKeyAction,
    null,
  );
  const [copied, setCopied] = useState(false);

  async function copy(key: string) {
    try {
      await navigator.clipboard.writeText(key);
      setCopied(true);
    } catch {
      // Clipboard access can be blocked; the key stays selectable on screen.
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <form
        action={(formData) => {
          setCopied(false);
          formAction(formData);
        }}
        id="new-api-key-form"
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
      >
        <div className="flex-1">
          <Field label="Key name">
            <Input name="name" required placeholder="Production voice agent" />
          </Field>
        </div>
        <Button type="submit" disabled={isPending}>
          {isPending ? "Creating…" : "Create key"}
        </Button>
      </form>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="canPublish" form="new-api-key-form" className="mt-0.5" />
        <span>
          Also allow this key to publish agent definitions
          <span className="block text-xs text-muted-foreground">
            Needed by <code>tools/sync_agent_definitions.py</code>. Leave it off for the key the voice agent runs
            with: a key that can publish can change what every agent says.
          </span>
        </span>
      </label>

      {state?.error && <ErrorNote>{state.error}</ErrorNote>}

      {state?.key && (
        <div className="rounded-lg border border-primary/40 bg-primary/5 p-4 flex flex-col gap-2">
          <p className="text-sm font-medium">
            Copy the key for “{state.name}” now. It will not be shown again.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <code className="flex-1 min-w-0 break-all rounded-md bg-background border border-border px-3 py-2 text-xs select-all">
              {state.key}
            </code>
            <Button type="button" variant="outline" onClick={() => copy(state.key!)}>
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Set it as <code>MERIDIAN_API_KEY</code> in the voice agent’s environment.
          </p>
        </div>
      )}
    </div>
  );
}
