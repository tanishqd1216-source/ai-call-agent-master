import Link from "next/link";
import type { Commitment, CommitmentKind, CommitmentWithCall } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateTime, formatDueTime, formatFromNow } from "@/lib/format";
import { cn } from "@/lib/utils";
import { setPromiseStatusAction } from "@/app/(shell)/promises/actions";

export const KIND_LABELS: Record<CommitmentKind, string> = {
  appointment: "Appointment",
  callback: "Callback",
  follow_up: "Team follow-up",
};

// The words beside the kind badge, without saying the kind twice.
function title(promise: Commitment): string | null {
  if (promise.kind === "follow_up") return `For the ${promise.assignee ?? "team"}`;
  if (promise.kind === "callback") return null;
  const what = promise.what.trim();
  if (what.toLowerCase() === "appointment") return null;
  return what.charAt(0).toUpperCase() + what.slice(1);
}

function isOverdue(promise: Commitment, now: Date): boolean {
  return promise.status === "open" && new Date(promise.dueAt).getTime() < now.getTime();
}

function StateBadge({ promise, now }: { promise: Commitment; now: Date }) {
  if (promise.status === "done") {
    const late = promise.closedAt && new Date(promise.closedAt) > new Date(promise.dueAt);
    return (
      <Badge variant="secondary" className="bg-status-ended-bg text-status-ended-fg">
        {late ? "Done late" : "Done"}
      </Badge>
    );
  }
  if (promise.status === "cancelled") return <Badge variant="outline">Not needed</Badge>;
  if (isOverdue(promise, now)) {
    return (
      <Badge variant="secondary" className="bg-status-error-bg text-status-error-fg">
        Overdue
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="bg-status-in-progress-bg text-status-in-progress-fg">
      Open
    </Badge>
  );
}

function Due({ promise, now }: { promise: Commitment; now: Date }) {
  const relative = promise.status === "open" ? ` (${formatFromNow(promise.dueAt, now)})` : "";
  if (!promise.dueSaid) {
    return (
      <span>
        No time was said. Due by {formatDueTime(promise.dueAt)}
        {relative}
      </span>
    );
  }
  return (
    <span>
      {formatDueTime(promise.dueAt)}
      {relative}
      {promise.dueText && <span className="text-muted-foreground"> · said as &ldquo;{promise.dueText}&rdquo;</span>}
    </span>
  );
}

function Actions({ promise }: { promise: Commitment }) {
  const button = (status: string, label: string, variant: "default" | "outline") => (
    <form action={setPromiseStatusAction}>
      <input type="hidden" name="id" value={promise.id} />
      <input type="hidden" name="callId" value={promise.callId} />
      <input type="hidden" name="status" value={status} />
      <Button type="submit" size="sm" variant={variant}>
        {label}
      </Button>
    </form>
  );
  if (promise.status !== "open") return button("open", "Open again", "outline");
  return (
    <div className="flex gap-2">
      {button("done", "Mark done", "default")}
      {button("cancelled", "Not needed", "outline")}
    </div>
  );
}

// One promise per row. With `showCall`, each row also says which call it came
// from and links to it; on a call's own page that is left out.
export function PromiseList({
  promises,
  now,
  canEdit,
  showCall = true,
}: {
  promises: (Commitment | CommitmentWithCall)[];
  now: Date;
  canEdit: boolean;
  showCall?: boolean;
}) {
  return (
    <ul className="flex flex-col divide-y divide-border rounded-xl bg-card ring-1 ring-foreground/10">
      {promises.map((promise) => {
        const call = showCall && "call" in promise ? promise.call : null;
        return (
          <li
            key={promise.id}
            className={cn(
              "flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between",
              isOverdue(promise, now) && "bg-status-error-bg/30",
            )}
          >
            <div className="min-w-0 flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <StateBadge promise={promise} now={now} />
                <Badge variant="outline">{KIND_LABELS[promise.kind]}</Badge>
                {title(promise) && <span className="font-medium text-sm break-words">{title(promise)}</span>}
                {promise.kind === "callback" && promise.assignee && promise.assignee !== "agent" && (
                  <span className="text-sm text-muted-foreground">by the {promise.assignee}</span>
                )}
              </div>
              <div className="text-sm">
                <Due promise={promise} now={now} />
              </div>
              {promise.said && (
                <blockquote className="text-sm text-muted-foreground border-l-2 border-border pl-3 break-words">
                  {promise.said}
                </blockquote>
              )}
              <div className="text-xs text-muted-foreground">
                {call && (
                  <>
                    <Link
                      href={`/calls-history/${encodeURIComponent(promise.callId)}`}
                      className="text-primary hover:text-primary-hover font-medium"
                    >
                      {call.direction === "outbound" ? "Outbound" : "Inbound"} call, {formatDateTime(call.startedAt)}
                    </Link>
                    {(call.owner || call.pet) && ` · ${[call.owner, call.pet].filter(Boolean).join(" / ")}`}
                    {" · "}
                  </>
                )}
                {promise.source === "tool" ? "Booked through the booking tool" : "Heard in what the agent said"}
                {promise.closedAt &&
                  ` · ${promise.status === "done" ? "Marked done" : "Closed"} ${formatDateTime(promise.closedAt)}${
                    promise.closedBy ? ` by ${promise.closedBy}` : ""
                  }`}
                {promise.note && ` · ${promise.note}`}
              </div>
            </div>
            {canEdit && (
              <div className="shrink-0">
                <Actions promise={promise} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function canEditPromises(role: string): boolean {
  return role === "admin" || role === "operator";
}
