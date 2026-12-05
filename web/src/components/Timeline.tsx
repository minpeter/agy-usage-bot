import { useMemo } from "react";
import { ModelGlyph, modelKind } from "@/components/ModelGlyph";
import {
  bucketDryTs,
  buildMidnightCalendar,
  fmtDeltaCompact,
  formatResetClock,
  poolDryTs,
  projectAccountTotals,
  runwaySecs,
  shortEmail,
  tzShortLabel,
  type TzConfig,
} from "@/lib/format";
import type { AccountUsage, UpcomingReset } from "@/lib/types";

export function Timeline({
  accounts,
  items,
  nowSec,
  tz,
  onSelectAccount,
}: {
  accounts: AccountUsage[];
  items: UpcomingReset[];
  nowSec: number;
  tz: TzConfig;
  onSelectAccount: (email: string) => void;
}) {
  const { endTs, bands, rangeLabel } = useMemo(() => buildMidnightCalendar(nowSec, tz), [nowSec, tz]);
  const series = useMemo(() => projectAccountTotals(accounts, nowSec, 7), [accounts, nowSec]);
  const poolDry = useMemo(() => poolDryTs(accounts, nowSec), [accounts, nowSec]);
  const position = (ts: number) => (100 * (ts - nowSec)) / (endTs - nowSec);
  const height = (pct: number) => 90 - 0.8 * pct;
  return (
    <section className="scope-panel">
      <h2>Weekly recovery oscilloscope</h2>
      <p className="scope-range">
        {rangeLabel} · {tzShortLabel(tz)}
      </p>
      <div className="scope-legend">
        <span>
          <ModelGlyph kind="gemini" /> Gemini
        </span>
        <span>
          <ModelGlyph kind="claude" /> Claude·GPT
        </span>
        <span>
          <i className="weekend-key" /> Weekend
        </span>
      </div>
      <div className="scope-glass">
        <div className="scope-axis">
          {bands.map((b) => (
            <span key={b.key} style={{ width: b.widthPct + "%" }}>
              {b.widthPct >= 9 ? b.label.split(" ")[0] : ""}
            </span>
          ))}
        </div>
        {accounts.map((acc, i) => {
          const points = series[i].points;
          const bucket = acc.groups
            .flatMap((g) => g.buckets)
            .filter((b) => b.window === "weekly" && !b.disabled)
            .sort((a, b) => b.pct - a.pct)[0];
          const dry = bucket && bucketDryTs(bucket, nowSec);
          const runway = bucket && runwaySecs(bucket, nowSec);
          const events = items.filter((r) => r.email === acc.email && r.window === "weekly");
          const path = points
            .map((p, j) => `${j ? "L" : "M"}${position(p.ts).toFixed(3)} ${height(p.pct).toFixed(2)}`)
            .join(" ");
          const summary = !bucket
            ? "Awaiting weekly quota"
            : dry
              ? `Runs dry ${formatResetClock(dry, nowSec, tz)}`
              : bucket.pct <= 0
                ? events.length
                  ? `Empty until ${formatResetClock(events[0].reset_ts, nowSec, tz)}`
                  : "Empty"
                : runway != null
                  ? `≈${fmtDeltaCompact(runway)} left`
                  : "No measurable burn";
          return (
            <button className="scope-row" key={acc.email} onClick={() => onSelectAccount(acc.email)}>
              <span className="scope-row-head">
                <strong>{shortEmail(acc.email)}</strong>
                <span>{bucket ? bucket.pct + "%" : "—"}</span>
                <small>{summary}</small>
              </span>
              <span className="scope-plot">
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  {bands.map((b) => (
                    <g key={b.key}>
                      {b.isWeekend && (
                        <rect x={b.leftPct} width={b.widthPct} height="100" fill="var(--weekend)" />
                      )}
                      <path
                        d={`M${b.leftPct} 0v100`}
                        stroke="var(--grid)"
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  ))}
                  {[10, 50, 90].map((y) => (
                    <path
                      key={y}
                      d={`M0 ${y}h100`}
                      stroke="var(--grid)"
                      strokeDasharray="2 4"
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                  {bucket && (
                    <path
                      d={path}
                      fill="none"
                      stroke="var(--trace)"
                      strokeWidth="1.8"
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                </svg>
                {events
                  .filter((r) => r.reset_ts >= nowSec && r.reset_ts <= endTs)
                  .map((r, idx, visible) => {
                    const value = points.find((p) => p.ts >= r.reset_ts)?.pct ?? 0;
                    const crowded = idx > 0 && position(r.reset_ts) - position(visible[idx - 1].reset_ts) < 3;
                    return (
                      <span
                        key={r.group}
                        className={`scope-marker ${modelKind(r.group)}`}
                        title={`${r.group} · ${formatResetClock(r.reset_ts, nowSec, tz)}`}
                        style={{
                          left: `${Math.max(1, Math.min(99, position(r.reset_ts)))}%`,
                          top: `calc(${height(value)}% + ${crowded ? 9 : 0}px)`,
                        }}
                      >
                        <ModelGlyph kind={modelKind(r.group)} />
                      </span>
                    );
                  })}
              </span>
            </button>
          );
        })}
      </div>
      <p className="scope-note">
        {poolDry &&
          `Pool runs dry ${formatResetClock(poolDry, nowSec, tz)} (${fmtDeltaCompact(poolDry - nowSec)}). `}
        Forecast uses current burn rates and scheduled refills.
      </p>
      <h3 className="instrument-caption reset-heading">Upcoming resets</h3>
      {items.length ? (
        <ul className="reset-list">
          {items.map((r) => (
            <li key={r.email + r.group + r.window}>
              <button onClick={() => onSelectAccount(r.email)}>
                <ModelGlyph kind={modelKind(r.group)} />
                <span>
                  {shortEmail(r.email)}{" "}
                  <small>
                    {r.group} · {r.window}
                  </small>
                </span>
                <span>
                  {formatResetClock(r.reset_ts, nowSec, tz)}{" "}
                  <small>{fmtDeltaCompact(r.reset_ts - nowSec)}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="scope-note">No resets scheduled.</p>
      )}
    </section>
  );
}
