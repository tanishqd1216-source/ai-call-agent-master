import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { listDepartmentsWithAgents, type Agent } from "@/lib/erp-api";
import { Badge } from "@/components/ui/badge";

export const metadata = { title: "Agent Studio" };

function Status({ agent }: { agent: Agent }) {
  if (agent.activeDefinitionVersion !== null) {
    return <Badge>Version {agent.activeDefinitionVersion} live</Badge>;
  }
  if (agent.key) {
    return <Badge variant="secondary">Nothing published</Badge>;
  }
  return <Badge variant="outline">Name only</Badge>;
}

export default async function AgentStudioPage() {
  const session = await requireSession();
  const departments = await listDepartmentsWithAgents(session.token);
  const agentCount = departments.reduce((n, d) => n + d.agents.length, 0);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Agent Studio</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          What each voice agent says and does on a call: its prompt, spoken lines, tools and voice.
        </p>
      </div>

      {agentCount === 0 ? (
        <p className="text-sm text-muted-foreground">No agents yet.</p>
      ) : (
        departments
          .filter((department) => department.agents.length > 0)
          .map((department) => (
            <section
              key={department.id}
              className="rounded-2xl border border-border bg-surface p-6 flex flex-col gap-4"
            >
              <h2 className="text-base font-semibold tracking-tight">{department.name}</h2>
              <ul className="flex flex-col divide-y divide-border">
                {department.agents.map((agent) => (
                  <li
                    key={agent.id}
                    className="py-3 first:pt-0 last:pb-0 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/erp/agents/${agent.id}`}
                          className="font-medium text-sm hover:underline underline-offset-4"
                        >
                          {agent.name}
                        </Link>
                        <Status agent={agent} />
                      </div>
                      <div className="text-xs text-muted-foreground mt-1">
                        {agent.key ? (
                          <>
                            Key <code>{agent.key}</code>
                            {agent.activeDefinitionVersion === null &&
                              " · runs the definition built into the voice agent, if it has one"}
                          </>
                        ) : (
                          "Not connected to the voice agent yet"
                        )}
                      </div>
                    </div>
                    <Link
                      href={`/erp/agents/${agent.id}`}
                      className="text-sm font-medium text-primary hover:underline underline-offset-4 shrink-0"
                    >
                      Open
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))
      )}
    </div>
  );
}
