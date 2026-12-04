import {
  buildMidnightCalendar,
  fmtDelta,
  formatResetClock,
  shortEmail,
  tzShortLabel,
  type TzConfig,
} from "@/lib/format";
import { ModelGlyph } from "@/components/ModelGlyph";
import type { UpcomingReset } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Open-canvas continuous-grid Reset Schedule (Cron / Linear Roadmap style):
 * - Continuous full-height vertical midnight hairlines spanning header through every swimlane.
 * - Zero outer card box, zero disconnected floating shaded rectangles.
 * - 5h resets appear cleanly as a quiet inline row above the weekly grid.
 */
export function ResetTimeline({
  items,
  nowSec,
  tz,
  onSelectAccount,
}: {
  items: UpcomingReset[];
  nowSec: number;
  tz: TzConfig;
  onSelectAccount: (email: string) => void;
}) {
  const { startTs, endTs, bands, rangeLabel } = buildMidnightCalendar(nowSec, tz);
  const totalSpan = Math.max(1, endTs - startTs);

  const shortTerm = items.filter((i) => i.window === "5h");
  const weekly = items.filter((i) => i.window !== "5h");
  const uniqueShortAccounts = new Set(shortTerm.map((i) => i.email));
  const sharedShortAccount = uniqueShortAccounts.size === 1 ? shortTerm[0].email : null;

  const laneMap = new Map<string, UpcomingReset[]>();
  for (const item of weekly) {
    const arr = laneMap.get(item.email) ?? [];
    arr.push(item);
    laneMap.set(item.email, arr);
  }
  const lanes = Array.from(laneMap.entries()).map(([email, events]) => ({
    email,
    events: events.sort((a, b) => a.reset_ts - b.reset_ts),
  }));

  return (
    <section className="space-y-3">
      {/* Section Header */}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
            Reset Schedule
          </h2>
          <span className="text-xs text-muted-foreground tnum">{rangeLabel}</span>
          <span
            className="text-[11px] text-muted-foreground tnum"
            title={`All clock times are shown in ${tz.iana ?? tzShortLabel(tz)}`}
          >
            · {tzShortLabel(tz)}
          </span>
        </div>
        <div className="flex items-center gap-4 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <ModelGlyph kind="gemini" className="h-3.5 w-3.5 text-foreground" />
            <span>Gemini</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <ModelGlyph kind="claude" className="h-3.5 w-3.5 text-foreground" />
            <span>Claude·GPT</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-3.5 rounded-[2px] bg-foreground/[0.07] ring-1 ring-inset ring-border"
              aria-hidden="true"
            />
            <span>Weekend</span>
          </span>
        </div>
      </div>

      <div className="border-t border-border">
        {/* Quiet inline 5h strip — borderless, zero shaded grey bar */}
        {shortTerm.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border py-2.5 text-xs">
            <span className="w-[144px] shrink-0 text-[11px] text-muted-foreground">
              5h windows{sharedShortAccount ? ` · ${shortEmail(sharedShortAccount)}` : ""}
            </span>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              {shortTerm.map((item, idx) => {
                const secsLeft = item.reset_ts - nowSec;
                const imminent = secsLeft > 0 && secsLeft < 2 * 3600;
                return (
                  <div key={`${item.email}-${item.group}-5h`} className="inline-flex items-center gap-3">
                    {idx > 0 && <span className="h-3 w-px bg-border" aria-hidden="true" />}
                    <button
                      type="button"
                      onClick={() => onSelectAccount(item.email)}
                      className="inline-flex items-baseline gap-1.5 rounded px-1 py-0.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
                    >
                      {imminent && (
                        <span
                          className="h-1 w-1 shrink-0 translate-y-[-1px] rounded-full bg-amber-600 dark:bg-amber-500"
                          aria-hidden="true"
                        />
                      )}
                      {!sharedShortAccount && (
                        <span className="font-medium text-foreground">{shortEmail(item.email)}</span>
                      )}
                      <span className="text-muted-foreground">{item.group}</span>
                      <span className="font-medium text-foreground tnum">
                        {formatResetClock(item.reset_ts, nowSec, tz)}
                      </span>
                      <span
                        className={cn(
                          "text-[11px] tnum",
                          imminent
                            ? "font-medium text-amber-700 dark:text-amber-400"
                            : "text-muted-foreground"
                        )}
                      >
                        {fmtDelta(item.reset_ts - nowSec)}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {lanes.length === 0 ? (
          <div className="py-6 text-center text-xs text-muted-foreground">No weekly resets scheduled.</div>
        ) : (
          <div className="relative">
            {/* Continuous full-height vertical midnight gridlines across header + all lanes */}
            <div
              className="pointer-events-none absolute inset-0 hidden md:grid md:grid-cols-[144px_1fr_150px] md:gap-5"
              aria-hidden="true"
            >
              <div />
              <div className="relative h-full">
                {bands.map((band) =>
                  band.isWeekend ? (
                    <span
                      key={`${band.key}-weekend`}
                      className="absolute inset-y-0 bg-foreground/[0.028] dark:bg-foreground/[0.055]"
                      style={{ left: `${band.leftPct}%`, width: `${band.widthPct}%` }}
                    />
                  ) : null
                )}
                {bands.map((band, idx) => (
                  <span
                    key={band.key}
                    className={cn(
                      "absolute inset-y-0 border-l border-border/70",
                      idx === 0 && "border-l-0"
                    )}
                    style={{ left: `${band.leftPct}%`, width: `${band.widthPct}%` }}
                  />
                ))}
              </div>
              <div />
            </div>

            {/* Compact day strip for narrow screens (the rail below stays visible) */}
            <div className="relative h-4 border-b border-border/60 pb-1.5 text-[11px] text-muted-foreground tnum md:hidden">
              {bands.map((band) => (
                <span
                  key={`m-${band.key}`}
                  className={cn(
                    "absolute top-0 truncate rounded-[3px] text-center leading-4",
                    band.isToday
                      ? "font-medium text-foreground"
                      : band.isWeekend
                        ? "bg-foreground/[0.05] text-muted-foreground"
                        : "text-muted-foreground"
                  )}
                  style={{ left: `${band.leftPct}%`, width: `${band.widthPct}%` }}
                >
                  {band.widthPct >= 9 ? band.label : ""}
                </span>
              ))}
            </div>

            {/* Day-column header */}
            <div className="hidden border-b border-border/60 py-2 md:grid md:grid-cols-[144px_1fr_150px] md:items-center md:gap-5">
              <span className="text-[11px] text-muted-foreground">Account</span>
              <div className="relative h-4 text-[11px] text-muted-foreground tnum">
                {bands.map((band) => (
                  <span
                    key={band.key}
                    className={cn(
                      "absolute top-0 truncate rounded-[3px] py-0.5 text-center leading-4",
                      band.isToday
                        ? "font-medium text-foreground"
                        : band.isWeekend
                          ? "bg-foreground/[0.05] text-muted-foreground"
                          : "text-muted-foreground"
                    )}
                    style={{ left: `${band.leftPct}%`, width: `${band.widthPct}%` }}
                  >
                    {band.widthPct >= 6 ? band.label : ""}
                  </span>
                ))}
              </div>
              <span className="text-right text-[11px] text-muted-foreground">Reset time</span>
            </div>

            {/* Swimlanes */}
            <div className="divide-y divide-border/60">
              {lanes.map(({ email, events }) => {
                const nextEvent = events[0] ?? null;
                const nextRecoversFull = Boolean(nextEvent && nextEvent.pct <= 0);

                return (
                  <button
                    key={email}
                    type="button"
                    onClick={() => onSelectAccount(email)}
                    aria-label={`${shortEmail(email)}. Weekly resets: ${events
                      .map((ev) => `${ev.group} ${formatResetClock(ev.reset_ts, nowSec, tz)}`)
                      .join(", ")}. Open account details.`}
                    className="group relative -mx-2 grid w-[calc(100%+1rem)] cursor-pointer grid-cols-1 gap-2 rounded-lg px-2 py-3 text-left transition-colors hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring md:grid-cols-[144px_1fr_150px] md:items-center md:gap-5"
                  >
                    {/* Account label — the subline carries the next reset's real numbers */}
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium tracking-tight text-foreground">
                        {shortEmail(email)}
                      </div>
                      <div
                        className={cn(
                          "mt-0.5 truncate text-[11px] tnum",
                          nextRecoversFull
                            ? "text-emerald-700 dark:text-emerald-400/90"
                            : "text-muted-foreground"
                        )}
                      >
                        {nextEvent
                          ? `${nextEvent.group} ${nextEvent.pct}% → 100%`
                          : "No reset scheduled"}
                      </div>
                    </div>

                    {/* Clean horizontal timeline rail over continuous vertical grid (always visible, shrinks on mobile) */}
                    <div className="relative flex h-4 items-center md:h-6">
                      {/* Narrow screens lose the absolute gridline overlay, so draw day separators in-rail */}
                      <div className="absolute inset-0 md:hidden" aria-hidden="true">
                        {bands.map((band, idx) =>
                          idx === 0 ? null : (
                            <span
                              key={`sep-${band.key}`}
                              className="absolute inset-y-0 border-l border-border/60"
                              style={{ left: `${band.leftPct}%` }}
                            />
                          )
                        )}
                      </div>
                      <div className="relative h-px w-full bg-border">
                        <span
                          className="absolute left-0 top-1/2 h-2 w-px -translate-y-1/2 bg-muted-foreground/50"
                          aria-hidden="true"
                        />
                        {events.map((ev, evIdx) => {
                          const posPct = Math.max(1.5, Math.min(98.5, ((ev.reset_ts - startTs) / totalSpan) * 100));
                          const prevEv = evIdx > 0 ? events[evIdx - 1] : null;
                          const nextEv = evIdx + 1 < events.length ? events[evIdx + 1] : null;
                          const prevPos = prevEv
                            ? Math.max(1.5, Math.min(98.5, ((prevEv.reset_ts - startTs) / totalSpan) * 100))
                            : null;
                          const nextPos = nextEv
                            ? Math.max(1.5, Math.min(98.5, ((nextEv.reset_ts - startTs) / totalSpan) * 100))
                            : null;
                          const crowded =
                            (prevPos !== null && Math.abs(posPct - prevPos) < 1.8) ||
                            (nextPos !== null && Math.abs(nextPos - posPct) < 1.8);
                          const yOffset = crowded ? (evIdx % 2 === 0 ? "-translate-y-[85%]" : "-translate-y-[15%]") : "-translate-y-1/2";
                          const isClaude = ev.group.toLowerCase().includes("claude");
                          const recoversFull = ev.pct <= 0;
                          return (
                            <span
                              key={`${ev.group}-${ev.window}`}
                              title={`${ev.group} Weekly (${ev.pct}% → 100%) · ${formatResetClock(ev.reset_ts, nowSec, tz)}`}
                              className={cn(
                                "absolute top-1/2 -translate-x-1/2 transition-transform group-hover:scale-110",
                                yOffset,
                                recoversFull
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-foreground"
                              )}
                              style={{ left: `${posPct}%` }}
                            >
                              <ModelGlyph
                                kind={isClaude ? "claude" : "gemini"}
                                className="h-3.5 w-3.5 drop-shadow-[0_0_2px_var(--background)]"
                              />
                            </span>
                          );
                        })}
                      </div>
                    </div>

                    {/* Exact reset times — glyph carries the model, so no repeated group names */}
                    <div className="space-y-1 text-[11px] tnum">
                      {events.map((ev) => {
                        const isClaude = ev.group.toLowerCase().includes("claude");
                        const recoversFull = ev.pct <= 0;
                        return (
                          <div
                            key={`${ev.group}-${ev.window}`}
                            className="grid grid-cols-[10px_auto_1fr] items-center gap-1.5"
                            title={`${ev.group} weekly · ${ev.pct}% → 100%`}
                          >
                            <ModelGlyph
                              kind={isClaude ? "claude" : "gemini"}
                              className={cn(
                                "h-2.5 w-2.5",
                                recoversFull
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-foreground"
                              )}
                            />
                            <span className="font-medium text-foreground">
                              {formatResetClock(ev.reset_ts, nowSec, tz)}
                            </span>
                            <span className="text-right text-muted-foreground">
                              {fmtDelta(ev.reset_ts - nowSec)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
