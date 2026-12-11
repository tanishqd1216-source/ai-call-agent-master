import { notFound } from "next/navigation";
import Link from "next/link";
import { getCall, type CallDetail } from "@/lib/api";
import { requireSession } from "@/lib/auth";
import { StatusBadge } from "@/components/StatusBadge";
import { ResolvedBadge, SentimentBadge, ruleName } from "@/components/ReviewBadges";
import { formatDateTime, formatDuration, formatSeconds } from "@/lib/format";
import { PromiseList, canEditPromises } from "@/components/PromiseList";

export default async function CallDetailPage({
  params,
}: {
  params: Promise<{ callId: string }>;
}) {
  const session = await requireSession();
  const { callId } = await params;
  const call = await getCall(session.token, callId);

  if (!call) {
    notFound();
  }

  const timeline = [
    ...call.turns.map((t) => ({ kind: "turn" as const, at: t.createdAt, data: t })),
    ...call.events.map((e) => ({ kind: "event" as const, at: e.createdAt, data: e })),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/calls-history"
        className="text-sm text-muted-foreground hover:text-foreground w-fit flex items-center gap-1"
      >
        ← Back to call summary
      </Link>

      <div className="rounded-xl border border-border bg-surface ring-1 ring-white/5 p-4 grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Field label="Call ID" value={call.callId} />
        <Field label="Direction" value={call.direction} />
        <Field label="Status" value={<StatusBadge status={call.status} />} />
        <Field label="Duration" value={formatDuration(call.startedAt, call.endedAt)} />
        <Field label="Owner" value={call.owner ?? "—"} />
        <Field label="Pet" value={call.pet ?? "—"} />
        <Field label="Category" value={call.category ?? "—"} />
        <Field label="Resolution" value={call.resolution ?? "—"} />
      </div>

      <div>
        <h2 className="font-semibold tracking-tight mb-2">Review</h2>
        <ReviewCard call={call} />
      </div>

      <div>
        <h2 className="font-semibold tracking-tight mb-2">Promises made on this call</h2>
        {!call.commitments || call.commitments.length === 0 ? (
          <div className="rounded-xl border border-border bg-surface ring-1 ring-white/5 p-4 text-sm text-muted-foreground">
            The agent made no promise on this call that was recorded: no appointment booked, no callback, nothing
            handed to a team. Calls from before 11 December 2026 were not checked for promises.
          </div>
        ) : (
          <PromiseList
            promises={call.commitments}
            now={new Date()}
            canEdit={canEditPromises(session.user.role)}
            showCall={false}
          />
        )}
      </div>

      <div>
        <h2 className="font-semibold tracking-tight mb-2">Transcript</h2>
        {call.transcript.length === 0 ? (
          <div className="rounded-xl border border-border bg-surface ring-1 ring-white/5 p-6 text-center text-muted-foreground">
            No transcript was recorded for this call.
          </div>
        ) : (
          <div className="rounded-xl border border-border bg-surface ring-1 ring-white/5 p-4 flex flex-col gap-3">
            <p className="text-xs text-muted-foreground">
              Phone numbers are replaced with [number] before a transcript is stored.
            </p>
            <ol className="flex flex-col gap-2">
              {call.transcript.map((line) => (
                <li key={line.seq} className="grid grid-cols-[4rem_1fr] gap-3 text-sm">
                  <span
                    className={
                      line.role === "agent"
                        ? "text-xs font-medium text-primary pt-0.5"
                        : "text-xs font-medium text-muted-foreground pt-0.5"
                    }
                  >
                    {line.role === "agent" ? "Agent" : "Caller"}
                  </span>
                  <span className="break-words">{line.text}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>

      <div>
        <h2 className="font-semibold tracking-tight mb-2">Timeline</h2>
        {timeline.length === 0 ? (
          <div className="rounded-xl border border-border bg-surface ring-1 ring-white/5 p-6 text-center text-muted-foreground">
            No turns or events recorded for this call yet.
          </div>
        ) : (
          <ol className="flex flex-col gap-2">
            {timeline.map((item) => (
              <li
                key={`${item.kind}-${item.data.id}`}
                className="rounded-xl border border-border bg-surface ring-1 ring-white/5 p-3 text-sm"
              >
                <div className="flex justify-between text-muted-foreground mb-1">
                  <span>{formatDateTime(item.at)}</span>
                  <span className="font-mono">
                    {item.kind === "turn" ? `turn ${item.data.turn}` : item.data.eventType}
                  </span>
                </div>
                {item.kind === "turn" ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs">
                    <span>EOU {formatSeconds(item.data.eouDelaySeconds)}</span>
                    <span>STT {formatSeconds(item.data.transcriptionDelaySeconds)}</span>
                    <span>LLM {formatSeconds(item.data.llmTtftSeconds)}</span>
                    <span>TTS {formatSeconds(item.data.ttsTtfbSeconds)}</span>
                    <span>Response {formatSeconds(item.data.responseLatencySeconds)}</span>
                    <span>
                      Tokens {item.data.inputTokens ?? "—"} / {item.data.outputTokens ?? "—"}
                    </span>
                  </div>
                ) : (
                  <pre className="whitespace-pre-wrap break-words font-mono text-xs text-muted-foreground">
                    {item.data.payload}
                  </pre>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function ReviewCard({ call }: { call: CallDetail }) {
  const box = "rounded-xl border border-border bg-surface ring-1 ring-white/5 p-4";
  const review = call.review;

  if (!review || review.status !== "done") {
    let message = "This call has not been reviewed yet. Calls are reviewed automatically shortly after they end.";
    if (call.status !== "ended") message = "The review is written once the call has ended.";
    else if (call.transcript.length === 0) message = "This call has no transcript, so there is nothing to review.";
    else if (review?.status === "running") message = "This call is being reviewed now.";
    else if (review?.status === "failed") {
      message = `The automatic review did not finish${review.error ? `: ${review.error}` : "."} It is retried a few times.`;
    }
    return <div className={`${box} text-sm text-muted-foreground`}>{message}</div>;
  }

  const graded = (review.ruleResults ?? []).filter((r) => r.result !== "N/A");
  const broken = graded.filter((r) => r.result === "FAIL");
  const followed = graded.filter((r) => r.result === "PASS");

  return (
    <div className={`${box} flex flex-col gap-4`}>
      <div className="flex flex-wrap items-center gap-2">
        {review.sentiment && <SentimentBadge sentiment={review.sentiment} />}
        {review.resolved && <ResolvedBadge resolved={review.resolved} />}
        <span className="text-xs text-muted-foreground">
          {review.reviewedAt && `Reviewed ${formatDateTime(review.reviewedAt)}`}
          {review.model && ` · ${review.model}`}
        </span>
      </div>

      <p className="text-sm">{review.summary}</p>

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">
          {graded.length === 0
            ? "No rule applied to this call"
            : broken.length === 0
              ? `All ${graded.length} rules that applied were followed`
              : `${broken.length} of ${graded.length} rules that applied ${broken.length === 1 ? "was" : "were"} broken`}
        </h3>
        {[...broken, ...followed].length > 0 && (
          <ul className="flex flex-col gap-1.5 text-sm">
            {[...broken, ...followed].map((r) => (
              <li key={r.rule} className="grid grid-cols-[4.5rem_1fr] gap-3">
                <span
                  className={
                    r.result === "FAIL"
                      ? "text-xs font-medium text-status-error-fg pt-0.5"
                      : "text-xs font-medium text-muted-foreground pt-0.5"
                  }
                >
                  {r.result === "FAIL" ? "Broken" : "Followed"}
                </span>
                <span>
                  <span className="font-medium">{ruleName(r.rule)}</span>
                  {r.reason && <span className="text-muted-foreground"> — {r.reason}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        {review.model?.startsWith("none")
          ? "The caller never spoke, so this review was filled in without a language model."
          : "Written by language models from the transcript. It can be wrong; read the transcript before acting on it."}
      </p>
    </div>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-medium">{value}</div>
    </div>
  );
}
