"use client";

import { useState } from "react";

// Chart colours, chosen for this app's dark card surface (#121017) and checked
// with the palette validator: lightness band, chroma, colour-blind separation
// and 3:1 contrast against the surface all pass. Text never takes these
// colours; it uses the app's text tokens.
const SERIES = "#338ced"; // the one hue for single-series charts
const SERIES_TRACK = "rgba(51, 140, 237, 0.22)"; // same hue, for a meter's unfilled track
const POSITIVE = "#338ced";
const NEUTRAL = "#474747";
const NEGATIVE = "#eb6263";
const GRID = "#2a2430";

function TableView({ caption, head, rows }: { caption: string; head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted-foreground hover:text-foreground w-fit">View as table</summary>
      <table className="mt-2 w-full max-w-md border-collapse tabular-nums">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col" className="border-b border-border py-1 pr-4 text-left font-medium text-muted-foreground">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={String(row[0])}>
              {row.map((cell, i) => (
                <td key={i} className="border-b border-border/60 py-1 pr-4">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function shortDate(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

// Round the axis top up to a clean number so the ticks read 0 / 5 / 10, not 0 / 3.5 / 7.
function niceMax(value: number): number {
  if (value <= 4) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 4, 5, 10]) {
    if (value <= step * magnitude) return step * magnitude;
  }
  return 10 * magnitude;
}

// Calls per day: one series, so one hue and no legend; the card title names it.
export function CallsPerDayChart({ data }: { data: { date: string; count: number }[] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = niceMax(Math.max(...data.map((d) => d.count), 1));
  const ticks = [max, max / 2, 0];
  const labelEvery = Math.ceil(data.length / 6);
  const current = active === null ? null : data[active];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        <div className="flex h-40 flex-col justify-between text-right text-xs tabular-nums text-muted-foreground">
          {ticks.map((t) => (
            <span key={t} className="leading-none">
              {t}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-40">
            {[0, 50, 100].map((top) => (
              <div key={top} className="absolute inset-x-0 h-px" style={{ top: `${top}%`, background: GRID }} />
            ))}
          </div>
          <div className="relative flex h-40 items-end" onPointerLeave={() => setActive(null)}>
            {data.map((d, i) => (
              <button
                key={d.date}
                type="button"
                aria-label={`${shortDate(d.date)}: ${d.count} ${d.count === 1 ? "call" : "calls"}`}
                onPointerEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                className="group flex h-full min-w-0 flex-1 items-end justify-center px-px outline-none"
              >
                <span
                  className="block w-full max-w-6 rounded-t-[4px] transition-opacity group-focus-visible:ring-2 group-focus-visible:ring-ring"
                  style={{
                    height: `${(d.count / max) * 100}%`,
                    minHeight: d.count > 0 ? 2 : 0,
                    background: SERIES,
                    opacity: active === null || active === i ? 1 : 0.55,
                  }}
                />
              </button>
            ))}
            {current && active !== null && (
              <div
                role="status"
                className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs shadow-lg"
                style={{ left: `${((active + 0.5) / data.length) * 100}%` }}
              >
                <span className="font-semibold">
                  {current.count} {current.count === 1 ? "call" : "calls"}
                </span>
                <span className="text-muted-foreground"> · {shortDate(current.date)}</span>
              </div>
            )}
          </div>
          <div className="mt-1.5 flex text-xs text-muted-foreground">
            {data.map((d, i) => (
              <span key={d.date} className="min-w-0 flex-1 text-center">
                {i % labelEvery === 0 ? <span className="whitespace-nowrap">{shortDate(d.date)}</span> : null}
              </span>
            ))}
          </div>
        </div>
      </div>
      <TableView
        caption="Calls per day"
        head={["Day", "Calls"]}
        rows={data.filter((d) => d.count > 0).map((d) => [shortDate(d.date), d.count])}
      />
    </div>
  );
}

// Sentiment is an ordered scale, so it takes a diverging pair (blue for
// positive, red for negative) around a neutral grey, as one whole split into
// its parts.
export function SentimentBar({ positive, neutral, negative }: { positive: number; neutral: number; negative: number }) {
  const total = positive + neutral + negative;
  const parts = [
    { name: "Positive", count: positive, color: POSITIVE },
    { name: "Neutral", count: neutral, color: NEUTRAL },
    { name: "Negative", count: negative, color: NEGATIVE },
  ];
  const share = (count: number) => Math.round((count / total) * 100);
  const describe = (p: (typeof parts)[number]) =>
    `${p.name}: ${p.count} ${p.count === 1 ? "call" : "calls"}, ${share(p.count)}%`;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex h-7 gap-0.5" role="img" aria-label={parts.map(describe).join(". ")}>
        {parts
          .filter((p) => p.count > 0)
          .map((p) => (
            <div
              key={p.name}
              title={describe(p)}
              className="flex min-w-0 items-center rounded-[4px] px-2 text-xs font-medium text-white"
              style={{ width: `${(p.count / total) * 100}%`, background: p.color }}
            >
              {/* Printed only where the block is wide enough to hold it. */}
              {share(p.count) >= 12 ? `${share(p.count)}%` : null}
            </div>
          ))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {parts.map((p) => (
          <li key={p.name} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[2px]" style={{ background: p.color }} aria-hidden />
            {p.name}
          </li>
        ))}
      </ul>
      <TableView
        caption="Caller sentiment"
        head={["Sentiment", "Calls", "Share"]}
        rows={parts.map((p) => [p.name, p.count, `${share(p.count)}%`])}
      />
    </div>
  );
}

// One row per rule: how many of the calls it applied to broke it.
export function RuleMeterList({ rules }: { rules: { name: string; applied: number; failed: number }[] }) {
  return (
    <ul className="flex flex-col gap-2.5">
      {rules.map((rule) => {
        const pct = rule.applied === 0 ? 0 : (rule.failed / rule.applied) * 100;
        const label = `${rule.name}: broken on ${rule.failed} of ${rule.applied} ${rule.applied === 1 ? "call" : "calls"} it applied to`;
        return (
          <li
            key={rule.name}
            title={label}
            className="grid grid-cols-1 items-center gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(0,14rem)_1fr_5.5rem]"
          >
            <span className="truncate">{rule.name}</span>
            <span
              role="meter"
              aria-label={label}
              aria-valuemin={0}
              aria-valuemax={rule.applied}
              aria-valuenow={rule.failed}
              className="block h-2 overflow-hidden rounded-full"
              style={{ background: SERIES_TRACK }}
            >
              <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: SERIES }} />
            </span>
            <span className="text-xs tabular-nums text-muted-foreground sm:text-right">
              {rule.failed} of {rule.applied}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

// Ranked bars on one baseline, one hue, value at the tip.
export function RankedBars({ items, unit }: { items: { name: string; count: number }[]; unit: string }) {
  const max = Math.max(...items.map((i) => i.count), 1);
  return (
    <ul className="flex flex-col gap-2.5">
      {items.map((item) => (
        <li
          key={item.name}
          title={`${item.name}: ${item.count} ${unit}${item.count === 1 ? "" : "s"}`}
          className="grid grid-cols-1 items-center gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(0,14rem)_1fr]"
        >
          <span className="truncate">{item.name}</span>
          <span className="flex items-center gap-2">
            <span
              className="block h-3 rounded-r-[4px]"
              style={{ width: `${(item.count / max) * 85}%`, minWidth: 2, background: SERIES }}
            />
            <span className="text-xs tabular-nums text-muted-foreground">{item.count}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
