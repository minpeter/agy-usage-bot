import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { parseAsString, parseAsStringLiteral, useQueryState, useQueryStates } from "nuqs";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronRight,
  Copy,
  LayoutGrid,
  Lock,
  Monitor,
  Moon,
  RefreshCw,
  Search,
  Sun,
  Table2,
  X,
} from "lucide-react";
import { toast, Toaster } from "sonner";
import { AccountDetailDialog } from "@/components/AccountDetailDialog";
import { DisabledTrack, QuotaBar, StatusDot } from "@/components/QuotaPrimitives";
import { QuotaInstrument } from "@/components/QuotaInstrument";
import { Timeline } from "@/components/Timeline";
import { ModelGlyph } from "@/components/ModelGlyph";
import { copyText } from "@/lib/clipboard";
import { paintFavicon } from "@/lib/favicon";
import {
  accountScore,
  allShareDomain,
  bucketSortScore,
  burnLabel,
  computePoolStats,
  earliestResetTs,
  evaluateForecast,
  findBucket,
  fmtAgo,
  fmtDelta,
  fmtDeltaCompact,
  formatResetClock,
  getZonedParts,
  pacingTargetPct,
  runwaySecs,
  shortEmail,
  formatTimestamp,
  syncFreshness,
  textTone,
  usageVerdict,
  type TzConfig,
  windowLabelEn,
} from "@/lib/format";
import type { AccountUsage, Bucket, UsagePayload } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATUS_OPTS = ["all", "usable", "exhausted"] as const;
const SORT_KEYS = ["default", "email", "g5", "gw", "c5", "cw"] as const;
const SORT_DIRS = ["desc", "asc"] as const;
const VIEW_OPTS = ["auto", "cards", "table"] as const;
type ThemePref = "system" | "dark" | "light";

async function fetchUsage(): Promise<UsagePayload> {
  const res = await fetch("/api/usage", { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function useTheme() {
  const [pref, setPref] = useState<ThemePref>(() => {
    try {
      const saved = localStorage.getItem("agy-theme");
      return saved === "dark" || saved === "system" ? saved : "light";
    } catch {
      return "light";
    }
  });
  const [sysDark, setSysDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setSysDark(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const isDark = pref === "dark" || (pref === "system" && sysDark);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
    try { localStorage.setItem("agy-theme", pref); } catch { /* Private storage may be unavailable. */ }
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", isDark ? "#0d0f0d" : "#e8e5dc");
  }, [isDark, pref]);

  const cycle = () => setPref((p) => (p === "dark" ? "light" : p === "light" ? "system" : "dark"));
  return { pref, isDark, cycle };
}

function BucketRow({
  bucket,
  nowSec,
  tz,
  hideLabel = false,
}: {
  bucket: Bucket;
  nowSec: number;
  tz: TzConfig;
  hideLabel?: boolean;
}) {
  const isWeekly = bucket.window === "weekly";
  const label = windowLabelEn(bucket.window);

  // Table cells compare many accounts at once, so they carry only the two values
  // that differ across rows (percent + time left). Burn rate and forecasts live in
  // the detail dialog; squeezing them in here made the columns collide.
  if (hideLabel) {
    if (bucket.disabled) {
      return (
        <div
          className="space-y-1"
          title="Unlocks on its own once the weekly quota resets"
        >
          <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
            <span className="inline-flex items-center gap-1 text-[13px] text-muted-foreground">
              <Lock className="h-2 w-2" aria-hidden="true" />
              —
            </span>
            <span className="text-xs text-muted-foreground tnum">
              {bucket.reset_ts ? fmtDelta(bucket.reset_ts - nowSec) : ""}
            </span>
          </div>
          <DisabledTrack size={isWeekly ? "primary" : "secondary"} />
        </div>
      );
    }

    const cellForecast = evaluateForecast(bucket, nowSec, tz);
    return (
      <div
        className="space-y-1"
        title={[cellForecast?.summary, burnLabel(bucket.rate)].filter(Boolean).join(" · ") || undefined}
      >
        <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
          <span className={cn("text-[13px] font-semibold tracking-tight tnum", textTone(bucket.pct))}>
            {bucket.pct}%
          </span>
          <span className="text-xs text-muted-foreground tnum">
            {bucket.reset_ts ? fmtDelta(bucket.reset_ts - nowSec) : "Idle"}
          </span>
        </div>
        <QuotaBar
          pct={bucket.pct}
          size={isWeekly ? "primary" : "secondary"}
          targetPct={pacingTargetPct(bucket.reset_ts, bucket.window, nowSec)}
          urgent={Boolean(cellForecast?.urgent)}
        />
      </div>
    );
  }

  if (bucket.disabled) {
    // Same three-part rhythm as a live bucket (label row / bar / meta row) so the two
    // model columns in a card line up instead of drifting apart.
    return (
      <div className="space-y-1">
        <div className="flex h-5 items-baseline justify-between gap-2">
          <span
            className={cn(
              "text-xs",
              isWeekly ? "font-medium text-muted-foreground" : "text-muted-foreground"
            )}
          >
            {label}
          </span>
          <span className="whitespace-nowrap text-xs text-muted-foreground tnum">
            {bucket.reset_ts ? fmtDelta(bucket.reset_ts - nowSec) : null}
          </span>
        </div>
        <DisabledTrack size={isWeekly ? "primary" : "secondary"} />
        <div
          className="flex h-4 items-center gap-1 text-xs text-muted-foreground"
          title="This window unlocks on its own once the weekly quota resets"
        >
          <Lock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
          After weekly reset
        </div>
      </div>
    );
  }

  const targetPct = pacingTargetPct(bucket.reset_ts, bucket.window, nowSec);
  const forecast = evaluateForecast(bucket, nowSec, tz);
  const urgent = Boolean(forecast?.urgent);
  const runway = runwaySecs(bucket, nowSec);

  return (
    <div className="space-y-1">
      <div className="flex h-5 items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2 whitespace-nowrap">
          <span
            className={cn(
              "text-xs",
              isWeekly ? "font-medium text-muted-foreground" : "text-muted-foreground"
            )}
          >
            {label}
          </span>
          <span
            className={cn(
              "font-semibold tracking-tight tnum",
              isWeekly ? "text-[15px]" : "text-[13px]",
              textTone(bucket.pct)
            )}
          >
            {bucket.pct}%
          </span>
          {runway !== null && (
            <span
              className="text-xs text-muted-foreground tnum"
              title="At the current burn rate, capped by the next reset"
            >
              ≈{fmtDeltaCompact(runway)}
            </span>
          )}
        </div>
        <span className="whitespace-nowrap text-xs text-muted-foreground tnum">
          {bucket.reset_ts ? fmtDelta(bucket.reset_ts - nowSec) : "Idle"}
        </span>
      </div>
      <QuotaBar
        pct={bucket.pct}
        size={isWeekly ? "primary" : "secondary"}
        targetPct={targetPct}
        urgent={urgent}
      />
      {/* Fixed-height meta row: buckets with no forecast still reserve the space, which is
          what keeps the sibling column's rows on the same baseline. */}
      <div className="flex h-4 items-baseline justify-between gap-2 text-xs tnum">
        {forecast && (
          <span
            className={cn(
              "truncate",
              urgent ? "font-medium text-amber-700 dark:text-amber-400" : "text-muted-foreground"
            )}
          >
            {forecast.summary}
          </span>
        )}
        {bucket.rate && (
          <span
            className={cn(
              "ml-auto shrink-0 font-mono",
              urgent ? "font-medium text-amber-700 dark:text-amber-400" : "text-muted-foreground"
            )}
          >
            {burnLabel(bucket.rate)}
          </span>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const qc = useQueryClient();
  const searchRef = useRef<HTMLInputElement>(null);
  const { pref: themePref, isDark, cycle: cycleTheme } = useTheme();

  const [params, setParams] = useQueryStates(
    {
      q: parseAsString.withDefault(""),
      status: parseAsStringLiteral(STATUS_OPTS).withDefault("all"),
      sort: parseAsStringLiteral(SORT_KEYS).withDefault("default"),
      dir: parseAsStringLiteral(SORT_DIRS).withDefault("desc"),
      view: parseAsStringLiteral(VIEW_OPTS).withDefault("auto"),
    },
    { history: "replace", shallow: true }
  );

  // Use history: "push" for account detail so browser Back cleanly closes the dialog
  const [selectedEmail, setSelectedEmail] = useQueryState(
    "account",
    parseAsString.withOptions({ history: "push", shallow: true })
  );

  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  const { data, isLoading, isError } = useQuery({
    queryKey: ["usage"],
    queryFn: fetchUsage,
    refetchInterval: 60_000,
    staleTime: 15_000,
  });

  const [cooldownEnd, setCooldownEnd] = useState(0);
  useEffect(() => {
    if (data?.refresh_cooldown_left) {
      const now = Math.floor(Date.now() / 1000);
      setNowSec(now);
      setCooldownEnd(now + data.refresh_cooldown_left);
    }
  }, [data?.generated_at, data?.refresh_cooldown_left]);

  const cooldownLeft = Math.max(0, cooldownEnd - nowSec);

  // Tick every 1s only when cooldown or a <1h timer is active; otherwise 15s to reduce re-renders
  const needsFastTick = useMemo(() => {
    if (cooldownLeft > 0) return true;
    return (data?.upcoming_resets ?? []).some((u) => u.reset_ts - nowSec > 0 && u.reset_ts - nowSec < 3600);
  }, [cooldownLeft, data?.upcoming_resets, nowSec]);

  useEffect(() => {
    const id = window.setInterval(
      () => setNowSec(Math.floor(Date.now() / 1000)),
      needsFastTick ? 1000 : 15_000
    );
    return () => window.clearInterval(id);
  }, [needsFastTick]);

  const refreshMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/refresh", { method: "POST" });
      const body = await res.json().catch(() => ({}));
      return { status: res.status, httpOk: res.ok, body };
    },
    onSuccess: ({ status, httpOk, body }) => {
      const now = Math.floor(Date.now() / 1000);
      if (status === 429 && body.retry_after) {
        setNowSec(now);
        setCooldownEnd(now + Number(body.retry_after));
        toast.info(`Cooldown active — wait ${Number(body.retry_after)}s`);
      } else if (status === 409) {
        toast.info("Poll already in progress");
      } else if (httpOk && body.ok) {
        setNowSec(now);
        setCooldownEnd(now + 60);
        toast.success("Polled all accounts");
      } else if (httpOk && body.rc === 2) {
        setNowSec(now);
        setCooldownEnd(now + 60);
        toast.warning("Poll finished — some accounts failed");
      } else {
        toast.error(body.error ? `Poll failed: ${body.error}` : "Poll failed");
      }
      qc.invalidateQueries({ queryKey: ["usage"] });
    },
    onError: () => toast.error("Poll request failed"),
  });

  const accounts = data?.accounts ?? [];
  const pool = useMemo(() => computePoolStats(accounts), [accounts]);
  const families = (["gemini", "claude"] as const).map(key => {
    const choices = accounts.map(account => {
      const weekly = findBucket(account, key, "weekly");
      const short = findBucket(account, key, "5h");
      const measured = weekly && short && !["pending", "error"].includes(account.status);
      const usable = measured && account.status !== "exhausted" && !weekly.disabled && !short.disabled && weekly.pct > 0 && short.pct > 0;
      const blocked = measured ? [weekly, short].filter(b => b.pct <= 0 && !(b === short && b.disabled && weekly.pct <= 0 && b.remaining > 0)) : [];
      const reset = blocked.length && blocked.every(b => b.reset_ts && b.reset_ts > nowSec)
        ? Math.max(...blocked.map(b => b.reset_ts!)) : null;
      return { account, weekly, short, usable, reset,
        score: usable ? Math.min(weekly.pct, short.pct) : 0 };
    });
    const usable = choices.filter(c => c.usable).sort((a, b) => b.score - a.score);
    const firstReset = choices.filter(c => c.reset !== null).sort((a, b) => a.reset! - b.reset!)[0];
    const choice = usable[0] ?? firstReset;
    return { key, usable, choice, refills: choices.flatMap(c => c.reset === null ? [] : [{ key, email: c.account.email, reset: c.reset }]) };
  }).sort((a, b) => Number(Boolean(b.usable.length)) - Number(Boolean(a.usable.length))
    || (a.choice?.reset ?? Infinity) - (b.choice?.reset ?? Infinity));
  const usableAccounts = new Set(families.flatMap(f => f.usable.map(c => c.account.email))).size;
  const refills = families.flatMap(f => f.refills).sort((a, b) => a.reset - b.reset);
  const nextRefill = !usableAccounts && refills[0];
  const familyName = (key: "gemini" | "claude") => key === "gemini" ? "Gemini" : "Claude·GPT";
  const allWeeklyEmpty = accounts.length > 0 && accounts.every(a => a.status === "exhausted"
    && (["gemini", "claude"] as const).every(key => findBucket(a, key, "weekly")?.pct === 0));
  const hideDomain = useMemo(() => allShareDomain(accounts), [accounts]);

  const showSearch = accounts.length >= 4;
  const effectiveView: "cards" | "table" =
    params.view === "auto" ? (accounts.length >= 5 ? "table" : "cards") : params.view;

  const tz: TzConfig = useMemo(
    () => ({ iana: data?.tz_iana ?? null, offsetMin: data?.tz_offset_min ?? 0 }),
    [data?.tz_iana, data?.tz_offset_min]
  );

  const laterDays = new Map<string, { date: ReturnType<typeof getZonedParts>; entries: typeof refills }>();
  if (nextRefill) {
    for (const refill of refills) {
      if (refill.reset === nextRefill.reset) continue;
      const date = getZonedParts(refill.reset, tz);
      const key = [date.year, date.month, date.day].join("-");
      const group = laterDays.get(key);
      if (group) group.entries.push(refill);
      else laterDays.set(key, { date, entries: [refill] });
    }
  }

  // Live browser tab title (e.g. "88% · 2h11m — AGY"); considers both Gemini & Claude·GPT
  useEffect(() => {
    if (!data) {
      document.title = "Antigravity Quota";
      return;
    }
    const best = pool.bestAccount;
    if (!best) {
      document.title = "0% Exhausted — AGY";
      paintFavicon(0, "empty");
      return;
    }
    const activeBuckets = best.groups.flatMap((g) => g.buckets).filter((b) => !b.disabled && b.pct > 0);
    const active5h = activeBuckets.filter((b) => b.window === "5h").sort((a, b) => b.pct - a.pct);
    const activeWk = activeBuckets.filter((b) => b.window === "weekly").sort((a, b) => b.pct - a.pct);
    const primary = active5h[0] ?? activeWk[0] ?? null;
    const pct = primary?.pct ?? 0;
    const soonest = primary?.reset_ts ?? null;
    document.title = soonest ? `${pct}% · ${fmtDeltaCompact(soonest - nowSec)} — AGY` : `${pct}% — AGY`;
    paintFavicon(pct, pct >= 20 ? "ok" : pct > 0 ? "warn" : "empty");
  }, [data, pool.bestAccount, nowSec]);

  // Keyboard shortcuts (disabled while detail dialog, modifier key, or input is active)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (selectedEmail || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") {
        if (e.key === "Escape") (e.target as HTMLElement).blur();
        return;
      }
      if (e.key === "/" && showSearch) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "r") {
        if (!refreshMutation.isPending && !data?.refreshing && cooldownLeft === 0) {
          refreshMutation.mutate();
        }
      } else if (e.key === "1") {
        setParams({ view: "cards" });
      } else if (e.key === "2") {
        setParams({ view: "table" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cooldownLeft, data?.refreshing, refreshMutation, selectedEmail, setParams, showSearch]);

  const filtered = useMemo(() => {
    const q = params.q.trim().toLowerCase();
    const list = accounts.filter((acc) => {
      if (q && !acc.email.toLowerCase().includes(q)) return false;
      if (params.status === "usable" && acc.status !== "ok" && acc.status !== "low") return false;
      if (params.status === "exhausted" && acc.status !== "exhausted") return false;
      return true;
    });
    const mult = params.dir === "asc" ? -1 : 1;
    list.sort((a, b) => {
      if (params.sort === "email") return a.email.localeCompare(b.email) * (params.dir === "asc" ? 1 : -1);
      if (params.sort === "g5")
        return (bucketSortScore(b, "gemini", "5h") - bucketSortScore(a, "gemini", "5h")) * mult;
      if (params.sort === "gw")
        return (bucketSortScore(b, "gemini", "weekly") - bucketSortScore(a, "gemini", "weekly")) * mult;
      if (params.sort === "c5")
        return (bucketSortScore(b, "claude", "5h") - bucketSortScore(a, "claude", "5h")) * mult;
      if (params.sort === "cw")
        return (bucketSortScore(b, "claude", "weekly") - bucketSortScore(a, "claude", "weekly")) * mult;
      const scoreDiff = accountScore(b) - accountScore(a);
      if (Math.abs(scoreDiff) > 0.01) return scoreDiff;
      const aTs = earliestResetTs(a);
      const bTs = earliestResetTs(b);
      if (aTs === bTs) return a.email.localeCompare(b.email);
      return aTs - bTs;
    });
    return list;
  }, [accounts, params.q, params.status, params.sort, params.dir]);

  const newestSeen = Math.max(0, ...accounts.map((a) => a.last_seen || 0));
  const freshness = syncFreshness(newestSeen, nowSec);
  const selectedAccount = useMemo(
    () => (selectedEmail ? (accounts.find((a) => a.email === selectedEmail) ?? null) : null),
    [accounts, selectedEmail]
  );

  const accountRecovery = (email: string) =>
    data?.upcoming_resets.find((r) => r.email === email && r.window === "weekly") ??
    data?.upcoming_resets.find((r) => r.email === email);

  // Next recovery event: prioritize 0% weekly recovery; fall back to soonest weekly reset
  const nextRecovery = useMemo(() => {
    const resets = data?.upcoming_resets ?? [];
    const depletedWeekly = resets.find((r) => r.window === "weekly" && r.pct <= 0);
    return depletedWeekly ?? resets.find((r) => r.window === "weekly") ?? resets[0] ?? null;
  }, [data?.upcoming_resets]);

  // Hero verdict: does the recommended account hold until its next reset?
  const verdict = useMemo(() => usageVerdict(pool.bestAccount, nowSec, tz), [pool.bestAccount, nowSec, tz]);

  const handleCopyEmail = async (e: React.MouseEvent, email: string) => {
    e.stopPropagation();
    const ok = await copyText(email);
    if (ok) toast.success(`Copied ${email}`);
    else toast.error("Clipboard unavailable");
  };

  const toggleSort = (key: Exclude<(typeof SORT_KEYS)[number], "default">) => {
    if (params.sort !== key) {
      setParams({ sort: key, dir: key === "email" ? "asc" : "desc" });
    } else if (params.dir === "desc") {
      setParams({ dir: "asc" });
    } else {
      setParams({ sort: "default", dir: "desc" });
    }
  };

  const statusDotColor = isError
    ? "bg-red-600 dark:bg-red-500"
    : data?.refreshing
      ? "bg-amber-600 dark:bg-amber-500 animate-pulse"
      : freshness === "fresh"
        ? "bg-emerald-600 dark:bg-emerald-500"
        : freshness === "stale"
          ? "bg-amber-600 dark:bg-amber-500"
          : "bg-red-600 dark:bg-red-500";

  // The header answers "is this current?" — so it pairs data age with when the next
  // automatic poll lands, and hides the timezone here (moved to the schedule header,
  // where the clock times that actually depend on it are rendered).
  const nextPollTs = data?.next_poll_ts ?? null;
  const pollIntervalMin = data?.poll_interval_min ?? 30;
  const nextPollIn = nextPollTs ? nextPollTs - nowSec : null;

  const statusText = isError
    ? `Offline · ${fmtAgo(newestSeen, nowSec)}`
    : data?.refreshing
      ? "Polling…"
      : freshness === "fresh"
        ? `Synced ${fmtAgo(newestSeen, nowSec)}`
        : `Stale · ${fmtAgo(newestSeen, nowSec)}`;

  const nextPollText =
    !isError && !data?.refreshing && nextPollIn !== null
      ? nextPollIn > 60
        ? `next ${Math.round(nextPollIn / 60)}m`
        : "next <1m"
      : null;

  // Format exact timestamps in the *server's* zone, since that is the zone the
  // dashboard labels everything with (a browser in another zone would mislead).
  const fmtExact = (ts: number) => formatTimestamp(ts, tz);

  const statusTooltip = [
    newestSeen ? `Last poll ${fmtExact(newestSeen)} (${data?.tz ?? "UTC"})` : "Not polled yet",
    nextPollTs ? `Next automatic poll ${fmtExact(nextPollTs)}` : null,
    `Timer runs every ${pollIntervalMin} min`,
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <div className="console">
      <header className="topbar">
        <div className="top-inner">
          <div className="brand-lockup">
            <div className="brand">
              <img className="official-mark" src="/antigravity-official.png" width="32" height="32" alt="" />
              Antigravity
            </div>
            {data && (
              <p
                title={statusTooltip}
                className={cn(
                  "flex items-center gap-1.5 truncate text-xs tnum",
                  isError || freshness === "dead"
                    ? "text-red-600 dark:text-red-400"
                    : freshness === "stale"
                      ? "text-amber-700 dark:text-amber-400"
                      : "text-muted-foreground"
                )}
              >
                <span
                  className={cn("h-1.5 w-1.5 shrink-0 rounded-full", statusDotColor)}
                  aria-hidden="true"
                />
                <span className="truncate" role="status">
                  {statusText}
                </span>
                {nextPollText && (
                  <>
                    <span aria-hidden="true" className="text-muted-foreground">
                      ·
                    </span>
                    <span className="shrink-0">{nextPollText}</span>
                  </>
                )}
              </p>
            )}
          </div>

          <div className="header-tools">
            <button
              type="button"
              disabled={refreshMutation.isPending || data?.refreshing || cooldownLeft > 0}
              onClick={() => refreshMutation.mutate()}
              className="hardware-key"
              title="Refresh accounts (R)"
            >
              <RefreshCw
                className={cn(
                  "h-3.5 w-3.5",
                  (refreshMutation.isPending || data?.refreshing) && "animate-spin"
                )}
              />
              <span className="tnum">
                {refreshMutation.isPending || data?.refreshing
                  ? "Polling"
                  : cooldownLeft > 0
                    ? `${cooldownLeft}s`
                    : "Refresh"}
              </span>
            </button>

            <button
              type="button"
              aria-label={`Theme: ${themePref} (click to switch)`}
              title={`Theme: ${themePref}`}
              onClick={cycleTheme}
              className="hardware-key"
            >
              {themePref === "system" ? (
                <Monitor className="h-3.5 w-3.5" />
              ) : isDark ? (
                <Sun className="h-3.5 w-3.5" />
              ) : (
                <Moon className="h-3.5 w-3.5" />
              )}
              <span>Theme</span>
            </button>
          </div>
        </div>
      </header>
      <main className="deck-main">
        <div className={nextRefill ? "refill-overview" : undefined}>
        <div className="title-band">
          <div>
            {nextRefill && <p>Next expected refill</p>}
            <h1>
              {nextRefill ? formatResetClock(nextRefill.reset, nowSec, tz) : usableAccounts ? `${usableAccounts} usable ${usableAccounts === 1 ? "account" : "accounts"}` : allWeeklyEmpty ? "Weekly quota exhausted on all accounts" : accounts.length ? "No confirmed usable account" : "Awaiting account data"}
            </h1>
            {nextRefill && <>
              <p className="refill-zone">In {fmtDeltaCompact(nextRefill.reset - nowSec)} · {data?.tz ?? "UTC"}</p>
              {refills.filter(r => r.reset === nextRefill.reset).map(r =>
                <button className="first-refill" key={r.key + r.email} onClick={() => setSelectedEmail(r.email)}>
                  <ModelGlyph kind={r.key} className="h-4 w-4" />{familyName(r.key)} · {shortEmail(r.email)} <ChevronRight size={14} />
                </button>)}
            </>}
          </div>
        </div>
        {laterDays.size > 0 && <section className="refills" aria-label="Later expected refills">
          <h2>Later refills</h2>
          {Array.from(laterDays, ([key, { date, entries }]) =>
            <div className="refill-day" key={key}>
              <h3>{date.weekday}<span>{date.month}/{date.day}</span></h3>
              <div>{entries.map(r =>
                <button key={r.key + r.email} onClick={() => setSelectedEmail(r.email)}>
                  <time dateTime={new Date(r.reset * 1000).toISOString()}>{getZonedParts(r.reset, tz).hhmm}</time>
                  <span><strong>{familyName(r.key)}</strong><small>{shortEmail(r.email)}</small></span>
                  <ChevronRight size={14} />
                </button>)}</div>
            </div>)}
        </section>}
        </div>
        {data && !nextRefill && <section className="family-list" aria-label="Usable accounts by model family">
          {families.map(({ key, usable, choice }) => {
            return <div className="family-row" key={key}>
              <h2><ModelGlyph kind={key} className="h-5 w-5" />{key === "gemini" ? "Gemini" : "Claude·GPT"}</h2>
              <div><strong>{accounts.length ? usable.length + " of " + accounts.length + " usable" : "Awaiting accounts"}</strong>
                {choice && <p>{choice.usable ? "Recommended account" : "Earliest expected refill"} · <button onClick={() => setSelectedEmail(choice.account.email)}>{shortEmail(choice.account.email)}</button></p>}</div>
              <span>{choice?.usable ? `5h ${choice.short?.pct}% · Weekly ${choice.weekly?.pct}%` : choice?.reset ? formatResetClock(choice.reset, nowSec, tz) + " · " + fmtDeltaCompact(choice.reset - nowSec) : "No confirmed refill time"}</span>
            </div>;
          })}
        </section>}
        <div className={cn("lower-deck", effectiveView === "table" && "table-mode")}>
          <section className="register">
            <h2>Accounts</h2>
            <div className="register-tools">
              {pool.total > 0 && params.status === "all" && (pool.exhausted === pool.total || pool.active === pool.total)
                ? <span className="text-sm text-muted-foreground">{pool.total} {pool.exhausted === pool.total ? "exhausted" : "usable"}</span>
                : <div className="filter-bank" role="group" aria-label="Filter account status">
                {(
                  [
                    { id: "all", label: "All", count: pool.total },
                    { id: "usable", label: "Usable", count: pool.active },
                    { id: "exhausted", label: "Exhausted", count: pool.exhausted },
                  ] as const
                ).map((tab) => {
                  const active = params.status === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setParams({ status: tab.id })}
                      className="filter-key"
                    >
                      <span>{tab.label}</span>
                      <span className="text-xs text-muted-foreground tnum">{tab.count}</span>
                    </button>
                  );
                })}
              </div>}
              <div className="register-actions">
                {showSearch && (
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <input
                      ref={searchRef}
                      aria-label="Filter accounts by email"
                      value={params.q}
                      onChange={(e) => setParams({ q: e.target.value || null })}
                      placeholder="Filter..."
                      className="h-11 w-40 rounded-md bg-muted pl-7 pr-11 text-xs text-foreground placeholder:text-muted-foreground transition-all focus:w-48 focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                    {params.q && (
                      <button
                        type="button"
                        onClick={() => setParams({ q: null })}
                        className="absolute right-0 top-1/2 grid place-items-center -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                        aria-label="Clear filter"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                )}

                <div className="inline-flex items-center gap-0.5">
                  <button
                    type="button"
                    aria-label="Detail view"
                    aria-pressed={effectiveView === "cards"}
                    onClick={() => setParams({ view: "cards" })}
                    className={cn(
                      "inline-flex h-11 w-11 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer",
                      effectiveView === "cards"
                        ? "bg-accent text-foreground"
                        : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                    )}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Table view"
                    aria-pressed={effectiveView === "table"}
                    onClick={() => setParams({ view: "table" })}
                    className={cn(
                      "inline-flex h-11 w-11 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer",
                      effectiveView === "table"
                        ? "bg-accent text-foreground"
                        : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                    )}
                  >
                    <Table2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {isLoading ? (
              <div className="border-y border-border py-10 text-center text-xs text-muted-foreground">
                Loading quota snapshot...
              </div>
            ) : !data && isError ? (
              <div className="border-y border-red-500/30 py-5 text-xs text-red-700 dark:text-red-400">
                Unable to reach `/api/usage`. Check that `agy-usage-web.service` is running.
              </div>
            ) : filtered.length === 0 ? (
              <div className="border-y border-border py-10 text-center text-xs text-muted-foreground">
                No accounts match current filters.
              </div>
            ) : effectiveView === "cards" ? (
              <div className="account-list">
                <div className="register-labels register-row" aria-hidden="true">
                  <span>Account</span>
                  <span>Weekly</span>
                  <span>Next recovery</span>
                </div>
                {filtered.map((acc) => {
                  const next = accountRecovery(acc.email);
                  return (
                    <article
                      key={acc.email}
                      className="account-card"
                      onClick={() => setSelectedEmail(acc.email)}
                    >
                      <button
                        type="button"
                        className="register-row open-account"
                        aria-haspopup="dialog"
                        title={`Open details for ${acc.email}`}
                      >
                        <span className="account-name">
                          <strong>{hideDomain ? shortEmail(acc.email) : acc.email}</strong>
                          <StatusDot status={acc.status} />
                          {acc.email === pool.bestEmail && pool.active > 1 && <small>Recommended</small>}
                        </span>
                        <span className="weekly-values">
                          {(["gemini", "claude"] as const).map((key) => {
                            const b = findBucket(acc, key, "weekly");
                            return (
                              <span key={key}>
                                <ModelGlyph kind={key} className="h-3.5 w-3.5" />
                                <span className="sr-only">
                                  {key === "claude" ? "Claude·GPT" : "Gemini"} weekly{" "}
                                </span>
                                {b && !b.disabled ? b.pct + "%" : "—"}
                              </span>
                            );
                          })}
                        </span>
                        <span className="row-recovery">
                          {next ? (
                            <>
                              <strong>{formatResetClock(next.reset_ts, nowSec, tz)}</strong>
                              <span>
                                {next.group} · {fmtDeltaCompact(next.reset_ts - nowSec)}
                              </span>
                            </>
                          ) : (
                            "No reset scheduled"
                          )}
                        </span>
                        <ChevronRight size={18} aria-hidden="true" />
                      </button>
                      {acc.last_error && (
                        <p className="text-xs text-amber-700 dark:text-amber-400 break-words">
                          Last error{acc.last_error_at ? ` (${fmtAgo(acc.last_error_at, nowSec)})` : ""}:{" "}
                          {acc.last_error}
                        </p>
                      )}
                      {acc.status !== "exhausted" && (
                        <>
                          <button
                            className="copy-address"
                            onClick={(e) => handleCopyEmail(e, acc.email)}
                            aria-label={`Copy ${acc.email}`}
                          >
                            <Copy size={14} /> Copy email
                          </button>
                          {acc.groups.length ? (
                            <div className="bucket-columns">
                              {acc.groups.map((g) => (
                                <div key={g.name}>
                                  <h3>{g.name}</h3>
                                  {[...g.buckets]
                                    .sort(
                                      (a, b) => Number(b.window === "weekly") - Number(a.window === "weekly")
                                    )
                                    .map((b) => (
                                      <BucketRow key={b.id} bucket={b} nowSec={nowSec} tz={tz} />
                                    ))}
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p>Awaiting first poll…</p>
                          )}
                        </>
                      )}
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="register-table overflow-x-auto border-y border-border">
                <table className="w-full table-fixed border-collapse text-left min-w-[880px]">
                  <thead>
                    <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                      {(
                        [
                          { key: "email", label: "Account", cls: "w-[180px] py-2.5 pr-4" },
                          { key: null, label: "Status", cls: "w-[96px] px-3 py-2.5" },
                          { key: "gw", label: "Gemini Weekly", cls: "px-3 py-2.5" },
                          { key: "g5", label: "Gemini 5h", cls: "px-3 py-2.5" },
                          { key: "cw", label: "Claude·GPT Weekly", cls: "px-3 py-2.5" },
                          { key: "c5", label: "Claude·GPT 5h", cls: "px-3 py-2.5" },
                          { key: null, label: "Next recovery", cls: "pl-3 py-2.5" },
                        ] as const
                      ).map((col) => {
                        const isActive = col.key !== null && params.sort === col.key;
                        return (
                          <th
                            key={col.label}
                            aria-sort={
                              isActive ? (params.dir === "asc" ? "ascending" : "descending") : undefined
                            }
                            className={cn(col.cls, "font-medium")}
                          >
                            {col.key ? (
                              <button
                                type="button"
                                onClick={() => toggleSort(col.key)}
                                className={cn(
                                  "inline-flex items-center gap-1 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer",
                                  isActive && "text-foreground"
                                )}
                              >
                                <span>{col.label}</span>
                                {isActive ? (
                                  params.dir === "asc" ? (
                                    <ArrowUp className="h-3 w-3" />
                                  ) : (
                                    <ArrowDown className="h-3 w-3" />
                                  )
                                ) : (
                                  <ArrowUpDown className="h-2.5 w-2.5 opacity-45" />
                                )}
                              </button>
                            ) : (
                              col.label
                            )}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {filtered.map((acc: AccountUsage) => {
                      const next = accountRecovery(acc.email);
                      const gw = findBucket(acc, "gemini", "weekly");
                      const g5 = findBucket(acc, "gemini", "5h");
                      const cw = findBucket(acc, "claude", "weekly");
                      const c5 = findBucket(acc, "claude", "5h");
                      const isBest = acc.email === pool.bestEmail && pool.active > 1;
                      return (
                        <tr
                          key={acc.email}
                          onClick={() => setSelectedEmail(acc.email)}
                          className="group cursor-pointer transition-colors hover:bg-accent/35"
                        >
                          <td className="py-3.5 pr-4 align-middle">
                            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                              <button
                                type="button"
                                onClick={() => setSelectedEmail(acc.email)}
                                className="truncate text-left text-[13px] font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
                              >
                                {hideDomain ? shortEmail(acc.email) : acc.email}{" "}
                                <ChevronRight size={15} className="inline" />
                              </button>
                              {isBest && (
                                <span className="shrink-0 rounded-full bg-accent px-1.5 py-0.5 text-xs font-medium text-foreground">
                                  Recommended
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={(e) => handleCopyEmail(e, acc.email)}
                                className="shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
                                aria-label={`Copy ${acc.email}`}
                              >
                                <Copy className="h-3 w-3" />
                              </button>
                            </div>
                          </td>
                          <td className="px-3 py-3.5 align-middle">
                            <StatusDot status={acc.status} />
                          </td>
                          {[gw, g5, cw, c5].map((b, i) => (
                            <td key={i} className={cn("py-3.5 align-middle", i === 3 ? "pl-3" : "px-3")}>
                              {b ? (
                                <BucketRow bucket={b} nowSec={nowSec} tz={tz} hideLabel />
                              ) : (
                                <span className="text-xs text-muted-foreground">—</span>
                              )}
                            </td>
                          ))}
                          <td className="pl-3 py-3.5 text-xs tnum">
                            {next ? (
                              <>
                                <div>{formatResetClock(next.reset_ts, nowSec, tz)}</div>
                                <div className="text-muted-foreground">
                                  {fmtDeltaCompact(next.reset_ts - nowSec)}
                                </div>
                              </>
                            ) : (
                              "—"
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
        {data && <details className="quota-details"><summary>Pool totals and quota history</summary>
          {/* One timeline per account: the burn-down and the refills share an axis */}
          {data && accounts.length > 0 && (
            <Timeline
              accounts={accounts}
              items={data.upcoming_resets}
              nowSec={nowSec}
              tz={tz}
              onSelectAccount={(email) => setSelectedEmail(email)}
            />
          )}
          <QuotaInstrument
            accounts={accounts}
            usable={pool.active}
            best={pool.bestAccount}
            exhausted={pool.exhausted}
            verdict={verdict.text}
            resets={data.upcoming_resets}
            next={nextRecovery}
            now={nowSec}
            tz={tz}
            onSelect={setSelectedEmail}
            onCopy={handleCopyEmail}
          />
        </details>}
      </main>

      <AccountDetailDialog
        account={selectedAccount}
        nowSec={nowSec}
        tz={tz}
        onClose={() => setSelectedEmail(null)}
      />

      <Toaster position="bottom-right" theme={isDark ? "dark" : "light"} closeButton />
    </div>
  );
}
