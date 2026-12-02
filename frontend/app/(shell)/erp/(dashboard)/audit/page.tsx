import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { listAudit, type AuditEntry } from "@/lib/erp-api";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata = { title: "Audit log" };

const PAGE_SIZE = 50;

const FILTERS: { value: string; label: string }[] = [
  { value: "", label: "Everything" },
  { value: "auth", label: "Sign-ins" },
  { value: "user", label: "People" },
  { value: "api_key", label: "API keys" },
  { value: "integration", label: "Connections" },
  { value: "agent_definition", label: "Agent definitions" },
  { value: "platform", label: "Meridian access" },
];

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

// One entry as a sentence. `who` is the actor as recorded at the time, so it
// still reads after the person or key is gone.
function describe(entry: AuditEntry): string {
  const who =
    entry.actor.type === "platform"
      ? // A named Meridian admin, or the platform secret, which has no name.
        entry.actor.label && entry.actor.label !== "platform"
        ? `${entry.actor.label} (Meridian admin)`
        : "The platform owner"
      : entry.actor.type === "api_key"
        ? `API key “${entry.actor.label ?? "unknown"}”`
        : (entry.actor.label ?? "Someone");
  const what = entry.target?.label ?? "";
  const d = entry.detail ?? {};

  switch (entry.action) {
    case "auth.login":
      return `${who} signed in.`;
    case "auth.login_failed":
      return `A sign-in for ${who} failed: wrong password.`;
    case "auth.logout":
      return `${who} signed out.`;
    case "user.invited":
      return `${who} invited ${what} as ${text(d.role) || "a member"}.`;
    case "user.invite_revoked":
      return `${who} revoked the invite for ${what}.`;
    case "user.joined":
      return `${what} joined as ${text(d.role) || "a member"}${text(d.invitedBy) ? `, invited by ${text(d.invitedBy)}` : ""}.`;
    case "user.role_changed":
      return `${who} changed ${what} from ${text(d.from)} to ${text(d.to)}.`;
    case "user.removed":
      return `${who} removed ${what}.`;
    case "api_key.created":
      return `${who} created the API key “${what}”.`;
    case "api_key.revoked":
      return `${who} revoked the API key “${what}”.`;
    case "integration.created":
      return `${who} added the connection “${what}”.`;
    case "integration.updated":
      return `${who} changed the connection “${what}”${Array.isArray(d.changed) ? ` (${d.changed.join(", ")})` : ""}.`;
    case "integration.deleted":
      return `${who} removed the connection “${what}”.`;
    case "agent.key_set":
      return `${who} set the key of ${what} to ${text(d.to) || "nothing"}.`;
    case "agent_definition.published":
      return `${who} published version ${text(d.version)} of ${what}.`;
    case "agent_definition.activated":
      return `${who} made version ${text(d.version)} of ${what} live${text(d.from) ? `, replacing version ${text(d.from)}` : ""}.`;
    case "company.created":
      return `${who} created this company.`;
    case "platform.entered":
      return `${who} opened this company to work in it.`;
    default:
      return `${who}: ${entry.action}${what ? ` (${what})` : ""}.`;
  }
}

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const session = await requireSession();

  if (session.user.role !== "admin") {
    return (
      <div className="flex flex-col gap-6">
        <h1 className="text-xl font-semibold tracking-tight">Audit log</h1>
        <p className="text-sm rounded-lg border border-border bg-muted/40 px-4 py-3 text-muted-foreground">
          Only an admin of {session.company.name} can read the audit log.
        </p>
      </div>
    );
  }

  const query = await searchParams;
  const action = FILTERS.some((f) => f.value === first(query.action)) ? first(query.action) : "";
  const before = first(query.before);
  const { entries, nextBefore } = await listAudit(session.token, {
    limit: PAGE_SIZE,
    ...(action ? { action } : {}),
    // A hand-edited address must not break the page; the server would refuse it.
    ...(before && !Number.isNaN(Date.parse(before)) ? { before: new Date(before).toISOString() } : {}),
  });

  const href = (params: { action?: string; before?: string }) => {
    const search = new URLSearchParams();
    if (params.action) search.set("action", params.action);
    if (params.before) search.set("before", params.before);
    const qs = search.toString();
    return qs ? `/erp/audit?${qs}` : "/erp/audit";
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Audit log</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Sign-ins and changes to people, keys, connections and agents in {session.company.name}. Entries cannot be
          edited or deleted.
        </p>
      </div>

      <nav aria-label="Filter" className="flex flex-wrap gap-2">
        {FILTERS.map((filter) => (
          <Link
            key={filter.value}
            href={href({ action: filter.value })}
            aria-current={filter.value === action ? "page" : undefined}
            className={cn(
              "rounded-full border px-3 py-1 text-sm transition-colors",
              filter.value === action
                ? "border-primary bg-primary/10 text-foreground"
                : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {filter.label}
          </Link>
        ))}
      </nav>

      <section className="rounded-2xl border border-border bg-surface p-6">
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {before ? "Nothing older than that." : "Nothing has been recorded here yet."}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {entries.map((entry) => (
              <li key={entry.id} className="py-3 first:pt-0 last:pb-0 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6">
                <span className="text-sm break-words">{describe(entry)}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {formatDateTime(entry.at)}
                  {entry.ip ? ` · ${entry.ip}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex items-center gap-4 text-sm">
        {before && (
          <Link href={href({ action })} className="text-primary underline-offset-4 hover:underline">
            Back to the newest
          </Link>
        )}
        {nextBefore && (
          <Link href={href({ action, before: nextBefore })} className="text-primary underline-offset-4 hover:underline">
            Older entries
          </Link>
        )}
      </div>
    </div>
  );
}
