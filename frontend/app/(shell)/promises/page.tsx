import Link from "next/link";
import { listCommitments, type CommitmentFilter } from "@/lib/api";
import { requireSession } from "@/lib/auth";
import { StatCard } from "@/components/StatCard";
import { PromiseList, canEditPromises } from "@/components/PromiseList";
import { cn } from "@/lib/utils";

export const metadata = { title: "Promises" };

const FILTERS: { key: CommitmentFilter; label: string; empty: string }[] = [
  { key: "open", label: "Open", empty: "Nothing is waiting. Every promise made on a call has been closed." },
  { key: "overdue", label: "Overdue", empty: "Nothing is overdue." },
  { key: "done", label: "Done", empty: "No promise has been marked done yet." },
  { key: "cancelled", label: "Not needed", empty: "No promise has been marked not needed." },
  { key: "all", label: "All", empty: "No promise has been recorded yet." },
];

type SearchParams = Promise<{ status?: string }>;

export default async function PromisesPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireSession();
  const { status } = await searchParams;
  const filter = FILTERS.find((f) => f.key === status) ?? FILTERS[0];
  const response = await listCommitments(session.token, filter.key);
  const { summary } = response;
  const now = new Date(response.now);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Promises</h1>
        <p className="text-sm text-muted-foreground mt-0.5 max-w-3xl">
          What the agent promised on calls: appointments it booked, callbacks, and work it handed to a team. A
          call can be reviewed as resolved on a promise alone, so each one stays here until someone marks it done
          or not needed.
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <StatCard label="Open" value={String(summary.open)} />
        <StatCard label="Overdue" value={String(summary.overdue)} />
        <StatCard
          label="Kept on time"
          value={summary.outOf === 0 ? "—" : `${summary.keptOnTime} of ${summary.outOf}`}
        />
        <StatCard label="Done / not needed" value={`${summary.done} / ${summary.cancelled}`} />
      </div>
      <p className="text-xs text-muted-foreground -mt-3">
        Kept on time counts promises marked done by their due time, out of all those done or overdue. A promise
        with no time said on the call is due 24 hours after it was made.
      </p>

      <nav className="flex flex-wrap gap-2" aria-label="Filter promises">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={f.key === "open" ? "/promises" : `/promises?status=${f.key}`}
            className={cn(
              "rounded-lg border px-3 py-1.5 text-sm transition-colors",
              f.key === filter.key
                ? "border-primary bg-primary/10 text-foreground font-medium"
                : "border-border text-muted-foreground hover:text-foreground",
            )}
          >
            {f.label}
          </Link>
        ))}
      </nav>

      {response.commitments.length === 0 ? (
        <div className="rounded-xl bg-card p-8 text-center text-muted-foreground ring-1 ring-foreground/10">
          {filter.empty}
        </div>
      ) : (
        <PromiseList promises={response.commitments} now={now} canEdit={canEditPromises(session.user.role)} />
      )}

      {response.total > response.commitments.length && (
        <p className="text-sm text-muted-foreground">
          Showing {response.commitments.length} of {response.total}.
        </p>
      )}

      <p className="text-xs text-muted-foreground max-w-3xl">
        Appointments booked through the booking tool are exact. Callbacks and team follow-ups are picked out of
        what the agent said, so one worded unusually can be missed, and one recorded by mistake can be marked not
        needed.
      </p>
    </div>
  );
}
