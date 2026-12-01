"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import type {
  SimulationCaseResult,
  SimulationOverview,
  SimulationRunDetail,
  SimulationRunSummary,
} from "@/lib/erp-api";
import {
  cancelSimulationAction,
  loadSimulationAction,
  startSimulationAction,
} from "@/app/(shell)/erp/(dashboard)/agents/actions";

const POLL_MS = 3000;
const QUICK_CHECK_CASES = 3;

function isActive(run: { status: string } | null): boolean {
  return run?.status === "queued" || run?.status === "running";
}

function done(run: SimulationRunSummary): number {
  return run.passed + run.failed + run.errored;
}

function score(run: SimulationRunSummary): string {
  const total = run.totalCases ?? done(run);
  return `${run.passed} of ${total} passed`;
}

// The judge's reasons for the rules a case failed, in plain lines.
function failureReasons(result: SimulationCaseResult): string[] {
  if (!result.reasoning) return [];
  try {
    const parsed: unknown = JSON.parse(result.reasoning);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((r) => r && typeof r === "object" && (r as { result?: string }).result === "FAIL")
        .map((r) => {
          const { rule, reason } = r as { rule?: string; reason?: string };
          return [rule, reason].filter(Boolean).join(": ");
        });
    }
  } catch {
    // Not JSON: it is an error message from the runner.
  }
  return [result.reasoning];
}

function VerdictBadge({ verdict }: { verdict: SimulationCaseResult["verdict"] }) {
  if (verdict === "PASS") return <Badge variant="secondary">Pass</Badge>;
  if (verdict === "FAIL") return <Badge variant="destructive">Fail</Badge>;
  return <Badge variant="outline">Error</Badge>;
}

function CaseRow({ result }: { result: SimulationCaseResult }) {
  const reasons = result.verdict === "PASS" ? [] : failureReasons(result);
  return (
    <li className="py-2.5 first:pt-0 last:pb-0">
      <details>
        <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
          <VerdictBadge verdict={result.verdict} />
          <span className="font-medium break-all">{result.caseId}</span>
          {result.violatedRules.length > 0 && (
            <span className="text-xs text-muted-foreground">{result.violatedRules.join(", ")}</span>
          )}
        </summary>
        <div className="mt-2 flex flex-col gap-2 pl-1">
          {reasons.length > 0 && (
            <ul className="list-disc pl-5 text-sm">
              {reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
          {result.transcript ? (
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-background px-3 py-2 text-xs leading-relaxed">
              {result.transcript}
            </pre>
          ) : (
            <p className="text-xs text-muted-foreground">No transcript was recorded for this case.</p>
          )}
        </div>
      </details>
    </li>
  );
}

export function SimulationPanel({
  canRun,
  overview,
  liveHash,
  liveVersion,
  draftFingerprint,
  buildFormData,
  onTested,
}: {
  canRun: boolean;
  // Recent runs and whether a runner is listening, as of page load.
  overview: SimulationOverview;
  // Content hash and number of the version calls run today, if any.
  liveHash: string | null;
  liveVersion: number | null;
  // Changes whenever any field of the draft changes.
  draftFingerprint: string;
  buildFormData: () => FormData;
  // Told which draft a run belongs to, so the publish box can say whether
  // the draft about to go live was tested.
  onTested: (tested: { fingerprint: string; run: SimulationRunSummary }) => void;
}) {
  const [run, setRun] = useState<SimulationRunDetail | null>(null);
  const [recent, setRecent] = useState<SimulationRunSummary[]>(overview.runs);
  const [runnerOnline, setRunnerOnline] = useState(overview.runner.online);
  const [quick, setQuick] = useState(false);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<{ error: string; details?: string[] } | null>(null);
  // The draft the run on screen was started from, if it was started here.
  const [testedFingerprint, setTestedFingerprint] = useState<string | null>(null);

  const runId = run?.id ?? null;
  const active = isActive(run);

  // While a run is in progress, ask for its state every few seconds.
  useEffect(() => {
    if (!runId || !active) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const latest = await loadSimulationAction(runId);
        if (cancelled || !latest) return;
        setRun(latest);
        setRunnerOnline(latest.runnerOnline);
        if (!isActive(latest)) {
          setRecent((runs) => [latest, ...runs.filter((r) => r.id !== latest.id)].slice(0, 10));
          if (testedFingerprint) {
            onTested({ fingerprint: testedFingerprint, run: latest });
          }
        }
      } catch {
        // A failed poll is retried on the next tick.
      }
    }, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [runId, active, onTested, testedFingerprint]);

  async function start() {
    setProblem(null);
    setStarting(true);
    try {
      const formData = buildFormData();
      if (quick) formData.set("caseLimit", String(QUICK_CHECK_CASES));
      const result = await startSimulationAction(formData);
      if (!result.ok) {
        setProblem({ error: result.error, details: result.details });
        return;
      }
      setTestedFingerprint(draftFingerprint);
      setRun({ ...result.run, runnerOnline, cases: [] });
    } catch {
      setProblem({ error: "Could not start the test calls. Check your connection and try again." });
    } finally {
      setStarting(false);
    }
  }

  async function stop() {
    if (!runId) return;
    try {
      await cancelSimulationAction(runId);
      const latest = await loadSimulationAction(runId);
      if (latest) setRun(latest);
    } catch {
      setProblem({ error: "Could not stop the run. Try again." });
    }
  }

  async function view(id: string) {
    setProblem(null);
    try {
      const loaded = await loadSimulationAction(id);
      if (loaded) {
        setTestedFingerprint(null);
        setRun(loaded);
      }
    } catch {
      setProblem({ error: "Could not load that run." });
    }
  }

  // The most recent full run of exactly what is live, to compare a draft against.
  const liveBaseline =
    liveHash === null
      ? null
      : (recent.find((r) => r.status === "completed" && r.contentHash === liveHash && r.caseLimit === null) ?? null);
  const startedHere = run !== null && testedFingerprint !== null;
  const draftChangedSinceRun = startedHere && testedFingerprint !== draftFingerprint;
  const failures = run ? run.cases.filter((c) => c.verdict !== "PASS") : [];
  const passes = run ? run.cases.filter((c) => c.verdict === "PASS") : [];

  return (
    <section className="rounded-2xl border border-border bg-surface p-6 flex flex-col gap-4">
      <div>
        <h2 className="text-base font-semibold tracking-tight">Test calls</h2>
        <p className="text-sm text-muted-foreground mt-0.5">
          Plays this agent&rsquo;s set of test conversations against the draft in this form and has a judge
          grade each one against the rules. Nothing is published. Each run spends real model credit and
          takes a few minutes.
        </p>
      </div>

      <p className="text-xs text-muted-foreground">
        This tests the prompt: the rules and the call flow. It is a text simulation, so the voice, the
        spoken lines and turn-taking are not exercised. Some cases pass on one run and fail on the next,
        so compare a draft with a run of the live version rather than reading one score on its own.
      </p>

      {!runnerOnline && (
        <div role="status" className="text-sm rounded-lg border border-border bg-muted/40 px-3 py-2">
          No test runner is connected, so a run will wait in the queue. Start one in the voice agent
          repository:
          <pre className="mt-2 overflow-x-auto rounded-md border border-border bg-background px-3 py-2 text-xs">
            <code>python tools/simulation_runner.py</code>
          </pre>
        </div>
      )}

      {liveBaseline && liveVersion !== null && (
        <p className="text-sm">
          Version {liveVersion}, which is live, last scored <strong>{score(liveBaseline)}</strong> on{" "}
          {formatDateTime(liveBaseline.finishedAt ?? liveBaseline.createdAt)}.
        </p>
      )}

      {canRun && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={quick}
              onChange={(e) => setQuick(e.currentTarget.checked)}
              disabled={active || starting}
            />
            Quick check: first {QUICK_CHECK_CASES} cases only
          </label>
          <div className="flex gap-2 sm:ml-auto">
            {active && (
              <Button type="button" variant="outline" onClick={stop}>
                Stop
              </Button>
            )}
            <Button type="button" onClick={start} disabled={active || starting}>
              {starting ? "Starting…" : active ? "Running…" : "Run test calls"}
            </Button>
          </div>
        </div>
      )}

      {problem && (
        <div role="alert" className="text-sm text-status-error-fg bg-status-error-bg rounded-lg px-3 py-2">
          {problem.error}
          {problem.details && problem.details.length > 0 && (
            <ul className="list-disc pl-5 mt-1">
              {problem.details.map((detail) => (
                <li key={detail}>{detail}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {run && (
        <div className="flex flex-col gap-3 border-t border-border pt-4">
          <p className="text-sm" role="status" aria-live="polite">
            {run.status === "queued" && "Waiting for a test runner to pick this up."}
            {run.status === "running" &&
              (run.totalCases === null
                ? "Starting…"
                : `Running: ${done(run)} of ${run.totalCases} done. ${run.passed} passed, ${run.failed} failed${
                    run.errored ? `, ${run.errored} could not be run` : ""
                  }.`)}
            {run.status === "completed" && (
              <>
                <strong>{score(run)}</strong>
                {run.failed > 0 && `, ${run.failed} failed`}
                {run.errored > 0 && `, ${run.errored} could not be run`}
                {run.caseLimit !== null && " (quick check)"}
                {run.finishedAt && ` · ${formatDateTime(run.finishedAt)}`}
              </>
            )}
            {run.status === "failed" && `This run did not finish: ${run.error ?? "unknown error"}`}
            {run.status === "cancelled" && "This run was stopped."}
          </p>

          {draftChangedSinceRun && (
            <p className="text-xs text-muted-foreground">
              The form has changed since this run started, so these results are for an earlier draft.
            </p>
          )}
          {!startedHere && liveHash !== null && run.contentHash === liveHash && (
            <p className="text-xs text-muted-foreground">This run tested the version that is live.</p>
          )}

          {run.cases.length > 0 && (
            <ul className="flex flex-col divide-y divide-border">
              {[...failures, ...passes].map((result) => (
                <CaseRow key={result.caseId} result={result} />
              ))}
            </ul>
          )}
        </div>
      )}

      {recent.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-border pt-4">
          <h3 className="text-sm font-medium">Recent runs</h3>
          <ul className="flex flex-col divide-y divide-border">
            {recent.map((r) => (
              <li key={r.id} className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0">
                  {r.status === "completed" ? score(r) : r.status === "failed" ? "Did not finish" : r.status}
                  {r.caseLimit !== null && " (quick check)"}
                  <span className="text-xs text-muted-foreground">
                    {" · "}
                    {formatDateTime(r.finishedAt ?? r.createdAt)}
                    {liveHash !== null && r.contentHash === liveHash && " · live version"}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => view(r.id)}
                  className="shrink-0 text-xs font-medium text-primary hover:underline underline-offset-4"
                >
                  {run?.id === r.id ? "Shown" : "View"}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
