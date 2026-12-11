export function formatDuration(startedAt: string, endedAt: string | null): string {
  if (!endedAt) return "in progress";
  const seconds = Math.max(0, (new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000);
  const minutes = Math.floor(seconds / 60);
  const remaining = Math.round(seconds % 60);
  return minutes > 0 ? `${minutes}m ${remaining}s` : `${remaining}s`;
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

// The customers' time zone, which is where a promised time was said. Pages
// render on the server, whose own clock may be UTC.
const CUSTOMER_TIME_ZONE = process.env.CALL_TIMEZONE || "Asia/Kolkata";

export function formatDueTime(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: CUSTOMER_TIME_ZONE,
  });
}

// "in 3 h", "2 days ago": how far a due moment is from now.
export function formatFromNow(iso: string, now: Date = new Date()): string {
  const minutes = Math.round((new Date(iso).getTime() - now.getTime()) / 60_000);
  const size = Math.abs(minutes);
  const amount =
    size < 60 ? `${size} min` : size < 48 * 60 ? `${Math.round(size / 60)} h` : `${Math.round(size / 1440)} days`;
  return minutes >= 0 ? `in ${amount}` : `${amount} ago`;
}

export function formatSeconds(value: number | null): string {
  if (value === null || value === undefined) return "—";
  return `${value.toFixed(2)}s`;
}
