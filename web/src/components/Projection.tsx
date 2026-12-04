import { useMemo } from "react";
import {
  buildMidnightCalendar,
  burnBasisSecs,
  fmtDeltaCompact,
  forecastHorizonSecs,
  formatResetClock,
  projectPool,
  poolPlan,
  shortEmail,
  type TzConfig,
} from "@/lib/format";
import type { AccountUsage } from "@/lib/types";
import { cn } from "@/lib/utils";

const H = 104;

/** How far ahead the chart looks. Two days is actionable; a week is speculation. */
const WINDOW_DAYS = 2;

/**
 * Seven days ahead at the current burn: the snapshot answers "what is left now",
 * this answers "when does the pool run dry". Resets show up as refills, so the
 * shape is a sawtooth and the empty stretches are the part that matters.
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
  const points = useMemo(() => projectPool(accounts, nowSec, WINDOW_DAYS), [accounts, nowSec]);
  const plan = useMemo(() => poolPlan(accounts, nowSec, WINDOW_DAYS), [accounts, nowSec]);
  const basisSecs = useMemo(() => burnBasisSecs(accounts), [accounts]);
  const horizonSecs = forecastHorizonSecs(basisSecs);
  const { bands, rangeLabel } = useMemo(
    () => buildMidnightCalendar(nowSec, tz, WINDOW_DAYS),
    [nowSec, tz]
  );

  if (points.length < 2) return null;

  const startTs = points[0].ts;
  const endTs = points[points.length - 1].ts;
  const span = Math.max(1, endTs - startTs);
  const x = (ts: number) => ((ts - startTs) / span) * 100;
  const y = (pct: number) => H - (Math.max(0, Math.min(100, pct)) / 100) * H;

  const toPath = (pts: typeof points) =>
    pts
      .map((p, i) => `${i === 0 ? "M" : "L"}${x(p.ts).toFixed(2)},${y(p.pct).toFixed(2)}`)
      .join(" ");

  // Everything past twice the observed history is extrapolation, so it is drawn
  // dashed instead of pretending to be a measurement.
  const horizonTs = nowSec + horizonSecs;
  const splitIdx = points.findIndex((p) => p.ts >= horizonTs);
  const measured = splitIdx < 0 ? points : points.slice(0, splitIdx + 1);
  const projected = splitIdx < 0 ? [] : points.slice(splitIdx);

  const line = toPath(points);
  const area = `${line} L100,${H} L0,${H} Z`;
  const measuredLine = toPath(measured);
  const projectedLine = projected.length > 1
    ? toPath(projected).replace(/^M/, "L")
    : "";

  // Stretches with no usable account at all.
  const dry: { left: number; width: number }[] = [];
  let runStart: number | null = null;
  for (const p of points) {
    if (p.usable === 0 && runStart === null) runStart = p.ts;
    if (p.usable > 0 && runStart !== null) {
      dry.push({ left: x(runStart), width: x(p.ts) - x(runStart) });
      runStart = null;
    }
  }
  if (runStart !== null) {
    dry.push({ left: x(runStart), width: 100 - x(runStart) });
  }

  const emptyNow = points[0].usable === 0;
  const widestDry = dry.reduce<{ left: number; width: number } | null>(
    (best, d) => (d.width >= 18 && (!best || d.width > best.width) ? d : best),
    null
  );

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
            Next {WINDOW_DAYS} days
          </h2>
          <span className="text-xs text-muted-foreground tnum">{rangeLabel}</span>
        </div>
        <span className="text-[11px] text-muted-foreground">
          {basisSecs > 0 ? `burn measured over ${fmtDeltaCompact(basisSecs)}` : "no burn history yet"}
          {projectedLine ? " · dashed = extrapolated" : ""}
        </span>
      </div>

      <div className="border-t border-border pt-3">
        <div className="flex gap-3">
          <div
            className="hidden w-8 shrink-0 flex-col justify-between py-0 text-right text-[10px] leading-none text-muted-foreground tnum sm:flex"
            style={{ height: H }}
            aria-hidden="true"
          >
            <span>100%</span>
            <span>50%</span>
            <span>0%</span>
          </div>

          <div className="min-w-0 flex-1">
            <div className="relative" style={{ height: H }}>
              {/* mid guide */}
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
                aria-label={`Projected pool quota for the next 7 days. ${dry.length === 0 ? "No total outage expected." : `${dry.length} outage window(s).`}`}
              >
                {dry.map((d, i) => (
                  <rect
                    key={i}
                    x={d.left}
                    y={0}
                    width={Math.max(0.4, d.width)}
                    height={H}
                    className="fill-amber-500/[0.07]"
                  />
                ))}
                <path d={area} className="fill-foreground/[0.07]" />
                <path
                  d={measuredLine}
                  fill="none"
                  strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke"
                  className="stroke-foreground"
                  strokeLinejoin="round"
                />
                {projectedLine && (
                  <path
                    d={projectedLine}
                    fill="none"
                    strokeWidth={1.5}
                    strokeDasharray="3 3"
                    vectorEffect="non-scaling-stroke"
                    className="stroke-foreground/55"
                    strokeLinejoin="round"
                  />
                )}
                {splitIdx > 0 && (
                  <line
                    x1={x(horizonTs)}
                    y1={0}
                    x2={x(horizonTs)}
                    y2={H}
                    strokeWidth={1}
                    strokeDasharray="2 4"
                    vectorEffect="non-scaling-stroke"
                    className="stroke-border"
                  />
                )}
              </svg>
              {widestDry && (
                <span
                  className="pointer-events-none absolute top-1/2 -translate-y-1/2 truncate px-2 text-center text-[10px] text-amber-700/80 dark:text-amber-400/70"
                  style={{ left: `${widestDry.left}%`, width: `${widestDry.width}%` }}
                >
                  no usable account
                </span>
              )}
              {emptyNow && (
                <span className="absolute left-0 top-0 rounded-[3px] bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400">
                  empty now
                </span>
              )}
            </div>

            {/* Day gridlines + labels, aligned to the same midnight bands as the schedule */}
            <div className="relative mt-1 h-4 border-t border-border/60 text-[10px] text-muted-foreground tnum">
              {bands.map((band) => (
                <span
                  key={band.key}
                  className={cn(
                    "absolute top-0.5 truncate text-center",
                    band.isToday ? "font-medium text-foreground" : band.isWeekend && "text-muted-foreground"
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
            <li className="flex items-baseline gap-2 text-muted-foreground">
              <span className="w-20 shrink-0">now</span>
              <span className="w-14 shrink-0 font-medium text-foreground">
                {points[0].usable} usable
              </span>
              <span>{plan.length > 0 ? `· next change in ${fmtDeltaCompact(plan[0].ts - nowSec)}` : "· steady"}</span>
            </li>
          </ul>
        )}
      </div>
    </section>
  );
}
