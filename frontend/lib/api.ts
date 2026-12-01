export type CallSummary = {
  id: string;
  callId: string;
  direction: string;
  status: string;
  phase: string | null;
  category: string | null;
  resolution: string | null;
  owner: string | null;
  pet: string | null;
  service: string | null;
  clinic: string | null;
  city: string | null;
  startedAt: string;
  endedAt: string | null;
  createdAt: string;
  updatedAt: string;
  // The automatic review's headline results, once the call has been reviewed.
  review?: CallReviewHeadline | null;
};

export type ReviewSentiment = "positive" | "neutral" | "negative";
export type ReviewResolved = "yes" | "no" | "unclear";

export type CallReviewHeadline = {
  status: "running" | "done" | "failed";
  sentiment: ReviewSentiment | null;
  resolved: ReviewResolved | null;
  rulesFailed: string[];
};

export type RuleResult = { rule: string; result: "PASS" | "FAIL" | "N/A"; reason: string };

export type CallReview = CallReviewHeadline & {
  summary: string | null;
  rulesChecked: number;
  ruleResults: RuleResult[] | null;
  model: string | null;
  error: string | null;
  reviewedAt: string | null;
};

// One spoken line. Phone numbers were masked before it was stored.
export type TranscriptLine = { seq: number; role: "caller" | "agent"; text: string };

export type CallTurn = {
  id: string;
  callId: string;
  turn: number;
  speechId: string | null;
  eouDelaySeconds: number | null;
  transcriptionDelaySeconds: number | null;
  llmTtftSeconds: number | null;
  ttsTtfbSeconds: number | null;
  responseLatencySeconds: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  createdAt: string;
};

export type CallEvent = {
  id: string;
  callId: string;
  eventType: string;
  payload: string | null;
  createdAt: string;
};

export type CallDetail = Omit<CallSummary, "review"> & {
  turns: CallTurn[];
  events: CallEvent[];
  transcript: TranscriptLine[];
  review: CallReview | null;
};

type Count<K extends string = string> = { key: K; count: number };

// Figures for the Insights page, computed from real calls and their reviews.
export type Insights = {
  days: number;
  since: string;
  // True when there were too many calls in the range to count them all.
  truncated: boolean;
  reviewer: { lastSeenAt: string | null; online: boolean };
  calls: {
    total: number;
    ended: number;
    // Finished calls that have a transcript, and so can be reviewed.
    withTranscript: number;
    byDirection: Count[];
    avgDurationSeconds: number | null;
    perDay: { date: string; count: number }[];
    categories: Count[];
  };
  latency: {
    turns: number;
    avgSeconds: number | null;
    p50Seconds: number | null;
    p90Seconds: number | null;
  };
  reviews: {
    reviewed: number;
    awaitingReview: number;
    sentiment: Count<ReviewSentiment>[];
    resolved: Count<ReviewResolved>[];
    noRuleBroken: number;
    rules: { rule: string; applied: number; failed: number }[];
  };
};

export type CallsListResponse = {
  calls: CallSummary[];
  total: number;
  limit: number;
  offset: number;
};

export type CallStats = {
  totalCalls: number;
  byDirection: { direction: string; _count: number }[];
  byResolution: { resolution: string | null; _count: number }[];
  avgResponseLatencySeconds: number | null;
  totalTurns: number;
  totalInputTokens: number;
  totalOutputTokens: number;
};

export type CallListFilters = {
  direction?: string;
  category?: string;
  resolution?: string;
  status?: string;
  limit?: number;
  offset?: number;
};

export function apiBaseUrl(): string {
  return process.env.API_BASE_URL ?? "http://localhost:4000";
}

// Every call-history endpoint is scoped to the signed-in user's company, so
// each request carries that user's session token.
function authHeaders(token: string): HeadersInit {
  return { Authorization: `Bearer ${token}` };
}

async function apiFetch<T>(token: string, path: string): Promise<T> {
  const res = await fetch(`${apiBaseUrl()}${path}`, {
    headers: authHeaders(token),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`API request to ${path} failed with status ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export function listCalls(
  token: string,
  filters: CallListFilters = {},
): Promise<CallsListResponse> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") {
      params.set(key, String(value));
    }
  }
  const query = params.toString();
  return apiFetch<CallsListResponse>(token, `/api/calls${query ? `?${query}` : ""}`);
}

export function getCall(token: string, callId: string): Promise<CallDetail | null> {
  return fetch(`${apiBaseUrl()}/api/calls/${encodeURIComponent(callId)}`, {
    headers: authHeaders(token),
    cache: "no-store",
  }).then(async (res) => {
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`API request for call ${callId} failed with status ${res.status}`);
    return res.json() as Promise<CallDetail>;
  });
}

export function getStats(token: string): Promise<CallStats> {
  return apiFetch<CallStats>(token, "/api/calls/stats");
}

export function getInsights(token: string, days: 7 | 30 | 90): Promise<Insights> {
  return apiFetch<Insights>(token, `/api/insights?days=${days}`);
}
