import Link from "next/link";
import { getInsights, type Insights } from "@/lib/api";
import { requireSession } from "@/lib/auth";
import { StatCard } from "@/components/StatCard";
import { ruleName } from "@/components/ReviewBadges";
import {
  CallsPerDayChart,
  RankedBars,
  RuleMeterList,
  SentimentBar,
} from "@/components/insights/InsightsCharts";
import { cn } from "@/lib/utils";

export const metadata = { title: "Insights" };

const RANGES = [7, 30, 90] as const;
type Range = (typeof RANGES)[number];

function duration(seconds: number | null): string {
  if (seconds === null) return "—";
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return minutes > 0 ? `${minutes}m ${rest}s` : `${rest}s`;
}

function seconds(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(1)}s`;
}

function count(list: { key: string; count: number }[], key: string): number {
  return list.find((item) => item.key === key)?.count ?? 0;
}

function Panel({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-6 flex flex-col gap-4">
      <div>
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        <p className="text-sm text-muted-foreground mt-0.5">{description}</p>
      </div>
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

function ReviewerNotice({ insights }: { insights: Insights }) {
  const waiting = insights.reviews.awaitingReview;
  if (waiting === 0 || insights.reviewer.online) return null;
  return (
    <div role="status" className="text-sm rounded-lg border border-border bg-muted/40 px-4 py-3">
      {waiting} finished {waiting === 1 ? "call is" : "calls are"} waiting for a review, and no reviewer is
      connected. Start one in the voice agent repository:
      <pre className="mt-2 overflow-x-auto rounded-md border border-border bg-background px-3 py-2 text-xs">
        <code>python tools/call_reviewer.py</code>
      </pre>
    </div>
  );
}

export default async function InsightsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { token } = await requireSession();
  const query = await searchParams;
  const requested = Number(Array.isArray(query.days) ? query.days[0] : query.days);
  const days: Range = RANGES.includes(requested as Range) ? (requested as Range) : 30;
  const insights = await getInsights(token, days);

  const { calls, latency, reviews } = insights;
  // Only calls whose outcome was clear: a call where the caller never stated
  // an issue is neither resolved nor unresolved.
  const resolvedYes = count(reviews.resolved, "yes");
  const withClearOutcome = resolvedYes + count(reviews.resolved, "no");
  const brokenRules = reviews.rules.filter((r) => r.failed > 0);
  const noTranscript = calls.ended - calls.withTranscript;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Insights</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Computed from your company&rsquo;s real calls and their automatic reviews. Nothing here is
          estimated.
        </p>
      </div>

      {/* One filter row; everything below is computed for the same range. */}
      <nav aria-label="Date range" className="flex flex-wrap items-center gap-2 text-sm">
        {RANGES.map((range) => (
          <Link
            key={range}
            href={`/insights?days=${range}`}
            aria-current={range === days ? "page" : undefined}
            className={cn(
              "rounded-lg border px-3 py-1.5 font-medium transition-colors",
              range === days
                ? "border-primary/60 bg-primary/10 text-foreground"
                : "border-border text-muted-foreground hover:text-foreground",
            )}
          >
            Last {range} days
          </Link>
        ))}
      </nav>

      <ReviewerNotice insights={insights} />
      {insights.truncated && (
        <p role="status" className="text-sm rounded-lg border border-border bg-muted/40 px-4 py-3">
          There were more calls in this range than can be counted at once. These figures cover the most
          recent 5,000.
        </p>
      )}

      {calls.total === 0 ? (
        <div className="rounded-2xl border border-border bg-surface p-8 text-center text-muted-foreground">
          No calls in the last {days} days.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Calls" value={calls.total.toLocaleString("en-IN")} />
            <StatCard label="Average call length" value={duration(calls.avgDurationSeconds)} />
            <StatCard label="Typical response time" value={seconds(latency.p50Seconds)} />
            <StatCard
              label="Issues resolved"
              value={withClearOutcome === 0 ? "—" : `${resolvedYes} of ${withClearOutcome}`}
            />
          </div>

          <Panel title="Calls per day" description={`Calls started on each of the last ${days} days.`}>
            <CallsPerDayChart data={calls.perDay} />
          </Panel>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel
              title="Caller sentiment"
              description="The caller's mood by the end of the call, as judged by the automatic review."
            >
              {reviews.reviewed === 0 ? (
                <Empty>No calls in this range have been reviewed yet.</Empty>
              ) : (
                <SentimentBar
                  positive={count(reviews.sentiment, "positive")}
                  neutral={count(reviews.sentiment, "neutral")}
                  negative={count(reviews.sentiment, "negative")}
                />
              )}
            </Panel>

            <Panel title="Response time" description="How long callers waited for the agent to start answering.">
              {latency.turns === 0 ? (
                <Empty>No response times were recorded in this range.</Empty>
              ) : (
                <dl className="grid grid-cols-3 gap-4 text-sm">
                  <div>
                    <dt className="text-xs text-muted-foreground">Typical (median)</dt>
                    <dd className="text-lg font-semibold">{seconds(latency.p50Seconds)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Slow (9 in 10 are faster)</dt>
                    <dd className="text-lg font-semibold">{seconds(latency.p90Seconds)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Agent turns measured</dt>
                    <dd className="text-lg font-semibold">{latency.turns.toLocaleString("en-IN")}</dd>
                  </div>
                </dl>
              )}
            </Panel>
          </div>

          <Panel
            title="Rules broken"
            description="For each business rule, how many of the reviewed calls it applied to broke it. Rules that were never broken are not listed."
          >
            {reviews.reviewed === 0 ? (
              <Empty>No calls in this range have been reviewed yet.</Empty>
            ) : brokenRules.length === 0 ? (
              <Empty>
                No rule was broken on any of the {reviews.reviewed} reviewed{" "}
                {reviews.reviewed === 1 ? "call" : "calls"}.
              </Empty>
            ) : (
              <>
                <p className="text-sm">
                  {reviews.noRuleBroken} of {reviews.reviewed} reviewed {reviews.reviewed === 1 ? "call" : "calls"}{" "}
                  broke no rule.
                </p>
                <RuleMeterList
                  rules={brokenRules.map((r) => ({ name: ruleName(r.rule), applied: r.applied, failed: r.failed }))}
                />
              </>
            )}
          </Panel>

          <Panel title="What callers called about" description="The category of each call's issue, for calls that have one. An inbound call gets its category from what the caller said, when the call is reviewed.">
            {calls.categories.length === 0 ? (
              <Empty>No call in this range has a recorded category.</Empty>
            ) : (
              <RankedBars items={calls.categories.map((c) => ({ name: c.key, count: c.count }))} unit="call" />
            )}
          </Panel>

          <p className="text-xs text-muted-foreground">
            {reviews.reviewed} of {calls.withTranscript} finished{" "}
            {calls.withTranscript === 1 ? "call with a transcript has" : "calls with a transcript have"} been
            reviewed{reviews.awaitingReview > 0 ? `; ${reviews.awaitingReview} waiting` : ""}.
            {noTranscript > 0 &&
              ` ${noTranscript} ${noTranscript === 1 ? "call has" : "calls have"} no transcript, usually because ${
                noTranscript === 1 ? "it was" : "they were"
              } made before transcripts were recorded, and can't be reviewed.`}{" "}
            &ldquo;Issues resolved&rdquo; counts only calls where the caller stated an issue. Sentiment,
            resolution and rule results are written by language models from each call&rsquo;s transcript and
            can be wrong. Open a call in Call Summary to read its transcript and review.
          </p>
        </>
      )}
    </div>
  );
}
