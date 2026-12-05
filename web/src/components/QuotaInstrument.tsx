import { Copy } from "lucide-react";
import { findBucket, fmtDeltaCompact, formatResetClock, shortEmail, type TzConfig } from "@/lib/format";
import type { AccountUsage, Bucket, UpcomingReset } from "@/lib/types";

const CHANNELS = [
  { key: "gemini", label: "Gemini" },
  { key: "claude", label: "Claude·GPT" },
] as const;
const WEEK = 7 * 86400;
const scale = Array.from({ length: 81 }, (_, i) => i);

function QuotaDial({ percent }: { percent: number | null }) {
  const angle = (value: number) => -124 + (248 * value) / 100;
  const color =
    percent === null ? "#aeb6ac" : percent === 0 ? "#ef6b5b" : percent < 50 ? "#f0b356" : "#4ee69a";
  return (
    <svg
      className="quota-dial"
      viewBox="0 0 300 300"
      role="img"
      aria-label={percent === null ? "No quota measurement" : `Usable quota: ${percent}%`}
    >
      <defs>
        <linearGradient id="dial-rim" x2=".7" y2="1" gradientUnits="objectBoundingBox">
          <stop stopColor="#969b92" />
          <stop offset=".36" stopColor="#393d37" />
          <stop offset=".7" stopColor="#131612" />
          <stop offset="1" stopColor="#6e736a" />
        </linearGradient>
        <radialGradient id="dial-face">
          <stop stopColor="#30372f" />
          <stop offset=".82" stopColor="#20261f" />
          <stop offset="1" stopColor="#151915" />
        </radialGradient>
      </defs>
      <circle cx="150" cy="150" r="146" fill="url(#dial-rim)" stroke="#555b53" strokeWidth="2" />
      <circle cx="150" cy="150" r="138" fill="url(#dial-face)" stroke="#0d100d" strokeWidth="3" />
      {scale.map((i) => (
        <line
          key={i}
          x1="150"
          x2="150"
          y1="23"
          y2={i % 8 ? 29 : 36}
          transform={`rotate(${angle(i * 1.25)} 150 150)`}
          stroke={i % 8 ? "#899386" : "#d9dfd5"}
          strokeWidth={i % 8 ? 1.4 : 2.6}
        />
      ))}
      <path d="M 61.3 209.8 A 107 107 0 1 1 238.7 209.8" fill="none" stroke="#798574" />
      {[0, 25, 50, 75, 100].map((n) => {
        const a = (angle(n) * Math.PI) / 180;
        return (
          <text
            key={n}
            x={150 + 88 * Math.sin(a)}
            y={156 - 88 * Math.cos(a)}
            textAnchor="middle"
            fill="#e5eade"
            fontSize="18"
          >
            {n}
          </text>
        );
      })}
      {percent !== null && (
        <g transform={`rotate(${angle(percent)} 150 150)`}>
          <path d="M150 38 L155 151 L153 171 L147 171 L145 151 Z" fill={color} stroke="#141814" />
        </g>
      )}
      <circle cx="150" cy="150" r="13" fill="#272e26" stroke="#b0b8aa" strokeWidth="2" />
      <circle cx="150" cy="150" r="5" fill={color} />
      <rect x="116" y="198" width="68" height="32" rx="4" fill="#141913" stroke="#4a5245" />
      <text x="150" y="221" textAnchor="middle" fill="#e5eade" fontSize="21">
        {percent === null ? "—" : `${percent}%`}
      </text>
    </svg>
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
    <section className="enclosure" aria-label="Quota instruments">
      <div className="gauge-plate">
        <Fasteners />
        <div className="instrument-caption">
          <span>Usable quota dial</span>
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
