import { useMemo } from "react";
import {
  buildMidnightCalendar,
  burnBasisSecs,
  fmtDeltaCompact,
  forecastHorizonSecs,
  formatResetClock,
  poolDryTs,
  poolPlan,
  projectSeries,
  shortEmail,
  type TzConfig,
} from "@/lib/format";
import type { AccountUsage } from "@/lib/types";
import { cn } from "@/lib/utils";

const H = 116;
const MIN_HOURS = 6;
const MAX_HOURS = 48;

/** Three accounts, three line styles — readable without a colour palette. */
const STYLES = [
  { dash: undefined, label: "solid" },
  { dash: "5 3", label: "dashed" },
  { dash: "1.5 2.5", label: "dotted" },
] as const;

/**
 * Burn-down for the near term: one line per account, so the decline is legible
 * even when most of the pool already sits at zero. The window ends where the last
 * account runs dry (plus a little air) — a long tail of flat zero is not a
 * forecast, it is padding, and refills are already covered by the reset schedule.
 */
export function Projection({
  accounts,
  nowSec,
  tz,
}: {
  accounts: AccountUsage[];
  nowSec: number;
  tz: TzConfig;
}) {
  const dryTs = useMemo(() => poolDryTs(accounts, nowSec), [accounts, nowSec]);

  const windowHours = useMemo(() => {
    if (dryTs === null) return 24;
    const hours = (dryTs - nowSec) / 3600 + 2;
    return Math.max(MIN_HOURS, Math.min(MAX_HOURS, Math.ceil(hours)));
  }, [dryTs, nowSec]);

  const windowDays = windowHours / 24;
  const series = useMemo(
    () => projectSeries(accounts, nowSec, windowDays, 300),
    [accounts, nowSec, windowDays]
  );
  const plan = useMemo(() => poolPlan(accounts, nowSec, windowDays), [accounts, nowSec, windowDays]);
  const basisSecs = useMemo(() => burnBasisSecs(accounts), [accounts]);
  const horizonSecs = forecastHorizonSecs(basisSecs);
  const { bands, rangeLabel } = useMemo(
    () => buildMidnightCalendar(nowSec, tz, windowDays),
    [nowSec, tz, windowDays]
  );

  if (series.length === 0) return null;

  const endTs = nowSec + windowDays * 86400;
  const span = Math.max(1, endTs - nowSec);
  const x = (ts: number) => ((ts - nowSec) / span) * 100;

  // Scale to the data (baseline always 0, so nothing is truncated): a 20% burn-down
  // should not be a flat line hugging the floor.
  const peak = Math.max(...series.map((s) => Math.max(...s.points.map((p) => p.pct))), 1);
  const yMax = Math.min(100, Math.max(20, Math.ceil((peak + 5) / 10) * 10));
  const y = (pct: number) => H - (Math.max(0, Math.min(yMax, pct)) / yMax) * H;

  const horizonTs = nowSec + horizonSecs;
  const splitTs = Math.min(endTs, horizonTs);

  const paths = series.map((s) => {
    const toPath = (pts: { ts: number; pct: number }[]) =>
      pts
        .map((p, i) => `${i === 0 ? "M" : "L"}${x(p.ts).toFixed(2)},${y(p.pct).toFixed(2)}`)
        .join(" ");
    const measured = s.points.filter((p) => p.ts <= splitTs);
    const projected = s.points.filter((p) => p.ts >= splitTs);
    return {
      email: s.email,
      measured: toPath(measured),
      projected: projected.length > 1 ? toPath(projected).replace(/^M/, "L") : "",
    };
  });

  const emptyNow = series.every((s) => s.points[0].pct <= 0.5);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
            Burn-down
          </h2>
          <span className="text-xs text-muted-foreground tnum">
            next {windowHours}h · {rangeLabel}
          </span>
        </div>
        <span className="text-[11px] text-muted-foreground">
          {basisSecs > 0 ? `measured over ${fmtDeltaCompact(basisSecs)}` : "no burn history yet"}
          {splitTs < endTs ? " · dashed tail = extrapolated" : ""}
        </span>
      </div>

      {/* Legend doubles as the per-account line key */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        {series.map((s, i) => {
          const style = STYLES[i % STYLES.length];
          const last = s.points[s.points.length - 1];
          const first = s.points[0];
          return (
            <span key={s.email} className="inline-flex items-baseline gap-1.5">
              <svg width="18" height="6" aria-hidden="true" className="translate-y-[-2px]">
                <line
                  x1="0"
                  y1="3"
                  x2="18"
                  y2="3"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeDasharray={style.dash}
                  className="text-foreground"
                />
              </svg>
              <span className={cn("text-foreground", last.pct <= 0.5 && "text-muted-foreground")}>
                {shortEmail(s.email)}
              </span>
              <span className="tnum">
                {first.pct}% → {last.pct}%
              </span>
            </span>
          );
        })}
      </div>

      <div className="border-t border-border pt-3">
        <div className="flex gap-3">
          <div
            className="hidden w-8 shrink-0 flex-col justify-between text-right text-[10px] leading-none text-muted-foreground tnum sm:flex"
            style={{ height: H }}
            aria-hidden="true"
          >
            <span>{yMax}%</span>
            <span>{yMax / 2}%</span>
            <span>0%</span>
          </div>

          <div className="min-w-0 flex-1">
            <div className="relative" style={{ height: H }}>
              <div
                className="pointer-events-none absolute inset-x-0 border-t border-dashed border-border/70"
                style={{ top: H / 2 }}
                aria-hidden="true"
              />
              <svg
                viewBox={`0 0 100 ${H}`}
                preserveAspectRatio="none"
                className="absolute inset-0 h-full w-full"
                role="img"
                aria-label={`Burn-down for the next ${windowHours} hours. ${series
                  .map((s) => `${shortEmail(s.email)} ${s.points[0].pct}% to ${s.points[s.points.length - 1].pct}%`)
                  .join(", ")}.`}
              >
                {splitTs < endTs && (
                  <line
                    x1={x(splitTs)}
                    y1={0}
                    x2={x(splitTs)}
                    y2={H}
                    strokeWidth={1}
                    strokeDasharray="2 4"
                    vectorEffect="non-scaling-stroke"
                    className="stroke-border"
                  />
                )}
                {paths.map((p, i) => (
                  <g key={p.email} className={cn(series[i].points.every((pt) => pt.pct <= 0.5) && "hidden")}>
                    <path
                      d={p.measured}
                      fill="none"
                      strokeWidth={1.5}
                      vectorEffect="non-scaling-stroke"
                      strokeDasharray={STYLES[i % STYLES.length].dash}
                      className="stroke-foreground"
                      strokeLinejoin="round"
                    />
                    {p.projected && (
                      <path
                        d={p.projected}
                        fill="none"
                        strokeWidth={1.5}
                        strokeDasharray="3 3"
                        vectorEffect="non-scaling-stroke"
                        className="stroke-foreground/50"
                        strokeLinejoin="round"
                      />
                    )}
                  </g>
                ))}
              </svg>
              {emptyNow && (
                <span className="absolute left-0 top-0 rounded-[3px] bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400">
                  empty now
                </span>
              )}
            </div>

            <div className="relative mt-1 h-4 border-t border-border/60 text-[10px] text-muted-foreground tnum">
              {bands.map((band) => (
                <span
                  key={band.key}
                  className={cn(
                    "absolute top-0.5 truncate text-center",
                    band.isToday ? "font-medium text-foreground" : "text-muted-foreground"
                  )}
                  style={{ left: `${band.leftPct}%`, width: `${band.widthPct}%` }}
                >
                  {band.widthPct >= 8 ? band.label : ""}
                </span>
              ))}
            </div>
          </div>
        </div>

        {plan.length > 0 && (
          <ul className="mt-3 space-y-1 text-[11px] tnum">
            {plan.map((ev) => {
              const beyond = ev.ts > horizonTs;
              return (
                <li
                  key={`${ev.ts}-${ev.kind}`}
                  title={beyond ? "Beyond the measured burn window — extrapolated" : undefined}
                  className={cn("flex items-baseline gap-2", beyond && "opacity-60")}
                >
                  <span className="w-20 shrink-0 text-muted-foreground">
                    {formatResetClock(ev.ts, nowSec, tz)}
                  </span>
                  <span
                    className={cn(
                      "w-14 shrink-0 font-medium",
                      ev.kind === "empty"
                        ? "text-amber-700 dark:text-amber-400"
                        : "text-emerald-700 dark:text-emerald-400"
                    )}
                  >
                    {ev.kind === "empty" ? "runs dry" : "refills"}
                  </span>
                  <span className="truncate text-foreground">
                    {ev.emails.length === 1 ? shortEmail(ev.emails[0]) : `${ev.emails.length} accounts`}
                  </span>
                  <span className="shrink-0 text-muted-foreground">
                    · {ev.usable} usable · in {fmtDeltaCompact(ev.ts - nowSec)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
