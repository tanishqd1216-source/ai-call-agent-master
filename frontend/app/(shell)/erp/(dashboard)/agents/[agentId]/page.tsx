import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth";
import {
  getAgentDefinition,
  getAgentDefinitionVersion,
  listSimulations,
  type DefinitionVersionSummary,
} from "@/lib/erp-api";
import {
  BUILT_IN_AGENT_KEYS,
  templateDefinition,
  withDefaults,
  type FullAgentDefinition,
} from "@/lib/agent-definition";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AgentDefinitionForm, AgentKeyForm } from "@/components/erp/AgentDefinitionForm";
import { formatDateTime } from "@/lib/format";
import { activateVersionAction } from "../actions";

export const metadata = { title: "Agent Studio" };

const PROBLEMS: Record<string, string> = {
  "missing-version": "That version does not exist, so nothing was changed.",
  "admin-only": "Only an admin can change which version is live.",
  "activate-failed": "Could not switch versions. Nothing was changed; try again.",
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function publishedBy(version: DefinitionVersionSummary): string {
  if (version.createdBy?.startsWith("apikey:")) return "Imported from the voice agent";
  if (version.createdBy?.startsWith("user:")) return "Published from the dashboard";
  return "Published";
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-6 flex flex-col gap-4">
      {children}
    </section>
  );
}

function Banner({ tone, children }: { tone: "ok" | "problem"; children: React.ReactNode }) {
  return (
    <p
      role={tone === "problem" ? "alert" : "status"}
      className={
        tone === "problem"
          ? "text-sm text-status-error-fg bg-status-error-bg rounded-lg px-4 py-3"
          : "text-sm rounded-lg border border-primary/40 bg-primary/5 px-4 py-3"
      }
    >
      {children}
    </p>
  );
}

export default async function AgentStudioDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ agentId: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { agentId } = await params;
  const query = await searchParams;
  const session = await requireSession();
  const isAdmin = session.user.role === "admin";

  const view = await getAgentDefinition(session.token, agentId);
  if (!view) notFound();
  const { agent, versions, activeVersion } = view;

  // Which content fills the form: a chosen earlier version, the live one, or
  // (for an agent with nothing published) a template the admin asked for.
  const requested = Number(first(query.version));
  let basedOn: React.ComponentProps<typeof AgentDefinitionForm>["basedOn"] | null = null;
  let definition: FullAgentDefinition | null = null;
  let requestedMissing = false;

  if (Number.isInteger(requested) && requested > 0 && requested !== activeVersion) {
    const older = await getAgentDefinitionVersion(session.token, agentId, requested);
    if (older) {
      definition = withDefaults(older.definition);
      basedOn = { kind: "older", version: requested };
    } else {
      requestedMissing = true;
    }
  }
  if (!definition && view.definition && activeVersion !== null) {
    definition = withDefaults(view.definition);
    basedOn = { kind: "active", version: activeVersion };
  }

  const isBuiltIn = agent.key !== null && BUILT_IN_AGENT_KEYS.includes(agent.key);
  const wantsTemplate = first(query.template) === "1";
  if (!definition && agent.key && versions.length === 0 && wantsTemplate && isAdmin && !isBuiltIn) {
    definition = templateDefinition(agent.key, agent.name);
    basedOn = { kind: "template" };
  }

  // Test calls exist for agents that have a golden set in the voice agent
  // repository, which today is the two built-in ones.
  const simulation =
    definition && isBuiltIn
      ? {
          overview: await listSimulations(session.token, agent.id),
          liveHash: versions.find((v) => v.active)?.contentHash ?? null,
        }
      : null;

  const published = first(query.published);
  const activated = first(query.activated);
  const problem = PROBLEMS[first(query.problem) ?? ""];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/erp/agents" className="text-sm text-muted-foreground hover:underline underline-offset-4">
          ← Agent Studio
        </Link>
        <div className="flex flex-wrap items-center gap-2 mt-2">
          <h1 className="text-xl font-semibold tracking-tight">{agent.name}</h1>
          {activeVersion !== null ? (
            <Badge>Version {activeVersion} live</Badge>
          ) : agent.key ? (
            <Badge variant="secondary">Nothing published</Badge>
          ) : (
            <Badge variant="outline">Name only</Badge>
          )}
        </div>
        {agent.key && (
          <p className="text-sm text-muted-foreground mt-0.5">
            Key <code>{agent.key}</code>
          </p>
        )}
      </div>

      {published && <Banner tone="ok">Version {published} is published and live. The agent uses it from its next call.</Banner>}
      {activated && <Banner tone="ok">Version {activated} is live again. The agent uses it from its next call.</Banner>}
      {problem && <Banner tone="problem">{problem}</Banner>}
      {requestedMissing && <Banner tone="problem">Version {requested} does not exist. Showing the live version instead.</Banner>}

      {!isAdmin && (
        <p className="text-sm rounded-lg border border-border bg-muted/40 px-4 py-3 text-muted-foreground">
          You can read this agent&rsquo;s definition. Only an admin can publish a change or roll one back.
        </p>
      )}

      {!agent.key && (
        <Card>
          <div>
            <h2 className="text-base font-semibold tracking-tight">This agent is only a name so far</h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              The voice agent finds an agent&rsquo;s definition by its key. Give this one a key to start
              defining what it says and does.
            </p>
          </div>
          {isAdmin && (
            <AgentKeyForm
              agentId={agent.id}
              suggestion={agent.name
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "_")
                .replace(/^_+|_+$/g, "")}
            />
          )}
        </Card>
      )}

      {agent.key && versions.length === 0 && !definition && (
        <Card>
          <div>
            <h2 className="text-base font-semibold tracking-tight">Nothing is published for this agent yet</h2>
            {isBuiltIn ? (
              <>
                <p className="text-sm text-muted-foreground mt-0.5">
                  It runs the definition built into the voice agent&rsquo;s code, so its prompt is not in the
                  dashboard yet. Import it once, and from then on it can be edited and versioned here.
                </p>
                <p className="text-sm text-muted-foreground mt-3">
                  In the voice agent repository, with an API key that has the <code>agents:write</code> scope
                  set as <code>MERIDIAN_API_KEY</code>:
                </p>
                <pre className="mt-2 rounded-lg border border-border bg-background px-3 py-2 text-xs overflow-x-auto">
                  <code>python tools/sync_agent_definitions.py {agent.key}</code>
                </pre>
              </>
            ) : (
              <p className="text-sm text-muted-foreground mt-0.5">
                Start from a template and replace the placeholder prompt, or publish a definition through
                the API.
              </p>
            )}
          </div>
          {!isBuiltIn && isAdmin && (
            <div>
              <Link
                href={`/erp/agents/${agent.id}?template=1`}
                className="text-sm font-medium text-primary hover:underline underline-offset-4"
              >
                Start from a template
              </Link>
            </div>
          )}
        </Card>
      )}

      {definition && basedOn && (
        <AgentDefinitionForm
          // Remount when the content underneath changes, so the form's idea of
          // "unchanged" is the content now on screen.
          key={`${basedOn.kind}-${"version" in basedOn ? basedOn.version : "new"}`}
          agentId={agent.id}
          definition={definition}
          liveDefinition={view.definition ? withDefaults(view.definition) : null}
          versions={versions.map((v) => ({ version: v.version, active: v.active }))}
          canEdit={isAdmin}
          basedOn={basedOn}
          simulation={simulation}
        />
      )}

      {versions.length > 0 && (
        <Card>
          <div>
            <h2 className="text-base font-semibold tracking-tight">History</h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              Every published version is kept. Making an earlier one live is how a change is rolled back.
            </p>
          </div>
          <ul className="flex flex-col divide-y divide-border">
            {versions.map((version) => (
              <li
                key={version.version}
                className="py-3 first:pt-0 last:pb-0 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-sm">Version {version.version}</span>
                    {version.active && <Badge>Live</Badge>}
                    {basedOn?.kind === "older" && basedOn.version === version.version && (
                      <Badge variant="secondary">Shown above</Badge>
                    )}
                  </div>
                  {version.note && <div className="text-sm mt-1 break-words">{version.note}</div>}
                  <div className="text-xs text-muted-foreground mt-1">
                    {publishedBy(version)}
                    {" · "}
                    {formatDateTime(version.createdAt)}
                    {" · "}
                    <code title={version.contentHash}>{version.contentHash.slice(0, 12)}</code>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <Link
                    href={
                      version.active
                        ? `/erp/agents/${agent.id}`
                        : `/erp/agents/${agent.id}?version=${version.version}`
                    }
                    className="text-sm font-medium text-primary hover:underline underline-offset-4"
                  >
                    View
                  </Link>
                  {isAdmin && !version.active && (
                    <form action={activateVersionAction}>
                      <input type="hidden" name="agentId" value={agent.id} />
                      <input type="hidden" name="version" value={version.version} />
                      <Button type="submit" variant="outline" size="sm">
                        Make live
                      </Button>
                    </form>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
