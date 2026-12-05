import { Copy } from "lucide-react";
import { findBucket, fmtDeltaCompact, formatResetClock, shortEmail, type TzConfig } from "@/lib/format";
import type { AccountUsage, Bucket, UpcomingReset } from "@/lib/types";

const CHANNELS = [
  { key: "gemini", label: "Gemini" },
  { key: "claude", label: "Claude·GPT" },
] as const;
const WEEK = 7 * 86400;
function QuotaDial({ percent }: { percent: number | null }) {
  const caption = "Usable accounts";
  return (
    <div className="usage-reading">
      <strong>{percent === null ? "—" : Math.round(percent) + "%"}</strong>
      {percent !== null && <meter aria-label={caption} min={0} max={100} value={percent} />}
    </div>
  );
}

function Fasteners() {
  return (
    <div className="fasteners" aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </div>
  );
}

function LedBar({ bucket }: { bucket?: Bucket | null }) {
  const pct = bucket && !bucket.disabled ? bucket.pct : null;
  const lit = pct === null || pct <= 0 ? 0 : Math.max(1, Math.round((pct * 32) / 100));
  const label = pct !== null ? `${pct}%` : bucket?.disabled ? "Locked" : "—";
  return (
    <div
      className="led-meter"
      title={bucket?.disabled ? `Locked until weekly refill · reported ${bucket.pct}%` : label}
    >
      <svg viewBox="0 0 128 9" preserveAspectRatio="none" aria-hidden="true">
        {Array.from({ length: 32 }, (_, i) => (
          <rect
            key={i}
            x={i * 4}
            width="3"
            height="9"
            rx=".5"
            fill={i < lit ? ((pct ?? 0) < 20 ? "#f0b356" : "#4ee69a") : "var(--led-off)"}
          />
        ))}
      </svg>
      <span className={pct === 0 ? "zero" : undefined}>{label}</span>
    </div>
  );
}

function RecoveryTrack({ resets, now, tz }: { resets: UpcomingReset[]; now: number; tz: TzConfig }) {
  const upcoming = resets.filter((r) => r.reset_ts >= now && r.reset_ts <= now + WEEK);
  return (
    <div className="recovery-track">
      <div className="instrument-caption">
        <span>Recovery track</span>
        <span>7 days</span>
      </div>
      <svg
        viewBox="0 0 400 28"
        preserveAspectRatio="none"
        role="img"
        aria-label={`${upcoming.length} scheduled resets in the next seven days`}
      >
        {[8, 20].map((y) => (
          <path key={y} d={`M4 ${y} H396`} stroke="#50584f" />
        ))}
        {Array.from({ length: 8 }, (_, i) => (
          <path key={i} d={`M${4 + i * 56} 3 v22`} stroke="#50584f" strokeDasharray="2 3" />
        ))}
        {upcoming.map((r) => {
          const claude = r.group.toLowerCase().includes("claude");
          return (
            <circle
              key={r.email + r.group + r.window}
              cx={4 + (392 * (r.reset_ts - now)) / WEEK}
              cy={claude ? 20 : 8}
              r="3.7"
              fill={claude ? "#f0b356" : "#4ee69a"}
              stroke="#171a17"
            >
              <title>
                {shortEmail(r.email)} · {r.group} · {formatResetClock(r.reset_ts, now, tz)}
              </title>
            </circle>
          );
        })}
      </svg>
    </div>
  );
}

interface InstrumentProps {
  accounts: AccountUsage[];
  usable: number;
  best: AccountUsage | null;
  exhausted: number;
  verdict: string;
  resets: UpcomingReset[];
  next: UpcomingReset | null;
  now: number;
  tz: TzConfig;
  onSelect: (email: string) => void;
  onCopy: (event: React.MouseEvent, email: string) => void;
}

export function QuotaInstrument({
  accounts,
  usable,
  exhausted,
  best,
  verdict,
  resets,
  next,
  now,
  tz,
  onSelect,
  onCopy,
}: InstrumentProps) {
  const percent = accounts.length ? Math.round((100 * usable) / accounts.length) : null;
  return (
    <section className="enclosure" aria-label="Account availability and distribution">
      <div className="gauge-plate">
        <Fasteners />
        <div className="instrument-caption">
          <span>Account availability</span>
          <span>Ratio / %</span>
        </div>
        <div className="gauge-layout">
          <QuotaDial percent={percent} />
          <div className="gauge-readings">
            <div className="ratio">
              {usable}
              <span> / {accounts.length}</span>
            </div>
            <div className="instrument-caption">Usable accounts</div>
            <p className="verdict">
              {best
                ? verdict
                : !accounts.length
                  ? "Awaiting accounts"
                  : exhausted === accounts.length
                    ? "All accounts exhausted"
                    : "No usable accounts"}
            </p>
            {best && (
              <div className="recommended">
                <button onClick={() => onSelect(best.email)}>Use {shortEmail(best.email)}</button>
                <button aria-label={`Copy ${best.email}`} onClick={(e) => onCopy(e, best.email)}>
                  <Copy size={16} />
                </button>
              </div>
            )}
            <div className="recovery-reading">
              <div className="instrument-caption">Next recovery</div>
              {next ? (
                <button onClick={() => onSelect(next.email)}>
                  <strong>{formatResetClock(next.reset_ts, now, tz)}</strong>
                  <span> · {fmtDeltaCompact(next.reset_ts - now)}</span>
                </button>
              ) : (
                <p>No reset scheduled</p>
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="distribution">
        <Fasteners />
        <div className="instrument-caption">
          <span>Distribution</span>
          <i className="power-lamp" aria-hidden="true" />
        </div>
        <h2>Quota channels</h2>
        <div className="channel-grid">
          <div className="channel-head channel-line">
            <span>Account / window</span>
            {CHANNELS.map((c) => (
              <span key={c.key}>{c.label}</span>
            ))}
          </div>
          {accounts.map((a) => (
            <div key={a.email} className="channel-line channel-account">
              <strong title={a.email}>{shortEmail(a.email)}</strong>
              {(["weekly", "5h"] as const).map((w) => (
                <div key={w} className="channel-line channel-window">
                  <span>{w === "weekly" ? "Weekly" : "5h"}</span>
                  {CHANNELS.map((c) => (
                    <LedBar key={c.key} bucket={findBucket(a, c.key, w)} />
                  ))}
                </div>
              ))}
            </div>
          ))}
          {!accounts.length && <p>No channels reported.</p>}
        </div>
        <RecoveryTrack resets={resets} now={now} tz={tz} />
      </div>
    </section>
  );
}
