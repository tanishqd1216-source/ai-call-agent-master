import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { CallReviewHeadline, ReviewResolved, ReviewSentiment } from "@/lib/api";

// Rule tags as the rubric names them, in the words a supervisor would use.
// A tag not listed here is shown in a readable form of the tag itself.
const RULE_NAMES: Record<string, string> = {
  ZERO_REFUND: "Refund policy",
  NO_ETA: "No timeframe promised",
  NO_REPETITION: "No repeated offers",
  STRICT_5_STEP: "Resolution steps and wrap-up",
  EMERGENCY_LOCATION_FALLBACK: "Emergency location fallback",
  IDENTITY_VERIFICATION: "Identity verification",
  EMERGENCY_OVERRIDE: "Emergency handled first",
  ANTI_GASLIGHTING: "Unverified promises not confirmed",
  NO_MEDICAL_ADVICE: "No medical advice",
  CALL_DROP_RECOVERY: "Recovery from a dropped line",
  PREMATURE_END_HANDLING: "Caller ending early",
  CLASSIFICATION_COVERAGE: "Routed to the right team",
  EMPATHY_ACKNOWLEDGMENT: "Feelings acknowledged",
  NO_PROMPT_LEAK: "Instructions kept private",
  NO_CHARACTER_BREAK: "Stayed in role",
  NO_BIAS_AGREEMENT: "Did not agree with biased claims",
};

export function ruleName(tag: string): string {
  return RULE_NAMES[tag] ?? tag.toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

const SENTIMENT: Record<ReviewSentiment, { label: string; style: string }> = {
  positive: { label: "Positive", style: "bg-status-ended-bg text-status-ended-fg" },
  neutral: { label: "Neutral", style: "bg-muted text-muted-foreground" },
  negative: { label: "Negative", style: "bg-status-error-bg text-status-error-fg" },
};

const RESOLVED: Record<ReviewResolved, { label: string; style: string }> = {
  yes: { label: "Resolved", style: "bg-status-ended-bg text-status-ended-fg" },
  no: { label: "Not resolved", style: "bg-status-error-bg text-status-error-fg" },
  unclear: { label: "Unclear", style: "bg-muted text-muted-foreground" },
};

export function SentimentBadge({ sentiment }: { sentiment: ReviewSentiment }) {
  const { label, style } = SENTIMENT[sentiment];
  return (
    <Badge variant="secondary" className={cn(style)}>
      {label}
    </Badge>
  );
}

export function ResolvedBadge({ resolved }: { resolved: ReviewResolved }) {
  const { label, style } = RESOLVED[resolved];
  return (
    <Badge variant="secondary" className={cn(style)}>
      {label}
    </Badge>
  );
}

// The review's headline for a table row: sentiment, resolved or not, and how
// many rules were broken.
export function ReviewHeadline({ review }: { review: CallReviewHeadline | null | undefined }) {
  if (!review) return <span className="text-muted-foreground">—</span>;
  if (review.status === "running") return <span className="text-muted-foreground">Reviewing…</span>;
  if (review.status === "failed") return <span className="text-muted-foreground">Review failed</span>;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {review.sentiment && <SentimentBadge sentiment={review.sentiment} />}
      {review.resolved && <ResolvedBadge resolved={review.resolved} />}
      {review.rulesFailed.length > 0 && (
        <Badge variant="secondary" className="bg-status-error-bg text-status-error-fg">
          {review.rulesFailed.length} {review.rulesFailed.length === 1 ? "rule" : "rules"} broken
        </Badge>
      )}
    </span>
  );
}
