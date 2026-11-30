import { requireSession } from "@/lib/auth";
import { listApiKeys, listIntegrations } from "@/lib/erp-api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NewApiKeyForm, NewIntegrationForm } from "@/components/erp/IntegrationForms";
import { formatDateTime } from "@/lib/format";
import {
  deleteIntegrationAction,
  revokeApiKeyAction,
  toggleIntegrationAction,
} from "./actions";

export const metadata = { title: "Integrations" };

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-6 flex flex-col gap-5">
      <div>
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        <p className="text-sm text-muted-foreground mt-0.5">{description}</p>
      </div>
      {children}
    </section>
  );
}

export default async function IntegrationsPage() {
  const session = await requireSession();
  const isAdmin = session.user.role === "admin";

  const [integrations, apiKeys] = await Promise.all([
    listIntegrations(session.token),
    isAdmin ? listApiKeys(session.token) : Promise.resolve([]),
  ]);
  const activeKeys = apiKeys.filter((k) => !k.revokedAt);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Integrations</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          What the voice agent can reach during a call, and the keys it uses to report back.
        </p>
      </div>

      {!isAdmin && (
        <p className="text-sm rounded-lg border border-border bg-muted/40 px-4 py-3 text-muted-foreground">
          You can see your company’s connections here. Only an admin can add, change or remove them.
        </p>
      )}

      <Section
        title="CRM and MCP connections"
        description="Each enabled connection is loaded by the agent at the start of every call."
      >
        {integrations.length === 0 ? (
          <p className="text-sm text-muted-foreground">No connections yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {integrations.map((integration) => (
              <li
                key={integration.id}
                className="py-3 first:pt-0 last:pb-0 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-sm">{integration.name}</span>
                    <Badge variant="secondary">{integration.kind.toUpperCase()}</Badge>
                    <Badge variant="secondary">{integration.provider}</Badge>
                    {!integration.enabled && <Badge variant="outline">Disabled</Badge>}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1 break-all">
                    {integration.serverUrl}
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    {integration.authTokenSet ? "Auth token set" : "No auth token"}
                    {" · "}
                    {integration.allowedTools.length
                      ? `Tools: ${integration.allowedTools.join(", ")}`
                      : "All tools allowed"}
                  </div>
                </div>

                {isAdmin && (
                  <div className="flex gap-2 shrink-0">
                    <form action={toggleIntegrationAction}>
                      <input type="hidden" name="id" value={integration.id} />
                      <input type="hidden" name="enabled" value={String(!integration.enabled)} />
                      <Button type="submit" variant="outline" size="sm">
                        {integration.enabled ? "Disable" : "Enable"}
                      </Button>
                    </form>
                    <form action={deleteIntegrationAction}>
                      <input type="hidden" name="id" value={integration.id} />
                      <Button type="submit" variant="destructive" size="sm">
                        Delete
                      </Button>
                    </form>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {isAdmin && (
          <div className="border-t border-border pt-5">
            <h3 className="text-sm font-medium mb-3">Add a connection</h3>
            <NewIntegrationForm />
          </div>
        )}
      </Section>

      {isAdmin && (
        <Section
          title="Agent API keys"
          description="The voice agent uses one of these keys to send call events and load the connections above."
        >
          {activeKeys.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No active keys. Until the agent has one, its calls will not appear in Call Summary.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {activeKeys.map((key) => (
                <li
                  key={key.id}
                  className="py-3 first:pt-0 last:pb-0 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-sm">{key.name}</div>
                    <div className="text-xs text-muted-foreground mt-1">
                      <code>{key.prefix}…</code>
                      {" · "}
                      Created {formatDateTime(key.createdAt)}
                      {" · "}
                      {key.lastUsedAt ? `Last used ${formatDateTime(key.lastUsedAt)}` : "Never used"}
                    </div>
                  </div>
                  <form action={revokeApiKeyAction} className="shrink-0">
                    <input type="hidden" name="id" value={key.id} />
                    <Button type="submit" variant="destructive" size="sm">
                      Revoke
                    </Button>
                  </form>
                </li>
              ))}
            </ul>
          )}

          <div className="border-t border-border pt-5">
            <NewApiKeyForm />
          </div>
        </Section>
      )}
    </div>
  );
}
