import { describe, expect, test } from "bun:test";
import {
  allShareDomain,
  buildMidnightCalendar,
  burnLabel,
  computePoolStats,
  evaluateForecast,
  fmtDelta,
  formatResetClock,
  pacingTargetPct,
  syncFreshness,
  usageVerdict,
} from "../src/lib/format";
import type { AccountUsage, Bucket } from "../src/lib/types";

function makeBucket(overrides: Partial<Bucket> = {}): Bucket {
  return {
    id: "gemini-weekly",
    window: "weekly",
    label: "Weekly",
    remaining: 0.8,
    pct: 80,
    disabled: false,
    reset: null,
    reset_ts: null,
    reset_local: null,
    rate: null,
    rate_pct_per_hour: null,
    history: [],
    ...overrides,
  };
}

describe("buildMidnightCalendar", () => {
  test("covers full 7-day rolling horizon in Asia/Seoul (Dec 3 -> Dec 10)", () => {
    // 2026-12-03 19:30:00 KST = 2026-12-03 10:30:00 UTC
    const nowSec = Math.floor(Date.UTC(2026, 11, 3, 10, 30, 0) / 1000);
    const cal = buildMidnightCalendar(nowSec, { iana: "Asia/Seoul", offsetMin: 540 });

    expect(cal.startTs).toBe(nowSec);
    expect(cal.endTs).toBe(nowSec + 7 * 86400);
    expect(cal.rangeLabel).toBe("Dec 3 – Dec 10");
    expect(cal.bands.length).toBe(8);
    expect(cal.bands[0].label).toBe("Today");
    expect(cal.bands[1].label).toBe("Fri 4");
    expect(cal.bands[7].label).toBe("Thu 10");

    // Total band widths sum to 100%
    const totalWidth = cal.bands.reduce((sum, b) => sum + b.widthPct, 0);
    expect(Math.abs(totalWidth - 100)).toBeLessThan(0.001);

    // 2026-12-10 18:35 KST lands inside Thu 10 band, never clamped into Wed 9
    const thuReset = Math.floor(Date.UTC(2026, 11, 10, 9, 35, 0) / 1000);
    const thuBand = cal.bands[7];
    expect(thuReset).toBeGreaterThanOrEqual(thuBand.startTs);
    expect(thuReset).toBeLessThanOrEqual(thuBand.endTs);
  });

  test("flags only Sat/Sun bands as weekend in Asia/Seoul", () => {
    // 2026-12-03 is a Thursday, so the 8 visible bands run Thu 3 .. Thu 10
    const nowSec = Math.floor(Date.UTC(2026, 11, 3, 10, 30, 0) / 1000);
    const cal = buildMidnightCalendar(nowSec, { iana: "Asia/Seoul", offsetMin: 540 });
    const weekend = cal.bands.filter((b) => b.isWeekend).map((b) => b.label);

    expect(weekend).toEqual(["Sat 5", "Sun 6"]);
    expect(cal.bands[0].isWeekend).toBe(false);
    expect(cal.bands[cal.bands.length - 1].isWeekend).toBe(false);
  });

  test("treats a weekend 'Today' band as weekend without breaking the Today label", () => {
    // 2026-12-05 12:00 KST is a Saturday
    const nowSec = Math.floor(Date.UTC(2026, 11, 5, 3, 0, 0) / 1000);
    const cal = buildMidnightCalendar(nowSec, { iana: "Asia/Seoul", offsetMin: 540 });

    expect(cal.bands[0].label).toBe("Today");
    expect(cal.bands[0].isToday).toBe(true);
    expect(cal.bands[0].isWeekend).toBe(true);
    expect(cal.bands[1].label).toBe("Sun 6");
    expect(cal.bands[1].isWeekend).toBe(true);
    expect(cal.bands[2].isWeekend).toBe(false);
  });

  test("handles DST spring-forward (23h day) in America/New_York with zero skipped dates", () => {
    // 2026-03-07 12:00 EST (UTC-5) = 2026-03-07 17:00 UTC; DST starts Sun 2026-03-08 02:00
    const nowSec = Math.floor(Date.UTC(2026, 2, 7, 17, 0, 0) / 1000);
    const cal = buildMidnightCalendar(nowSec, { iana: "America/New_York", offsetMin: -300 });

    const keys = cal.bands.map((b) => b.key);
    expect(keys).toEqual([
      "2026-3-7",
      "2026-3-8",
      "2026-3-9",
      "2026-3-10",
      "2026-3-11",
      "2026-3-12",
      "2026-3-13",
      "2026-3-14",
    ]);
    // Sun Mar 8 is exactly 23 hours long (82800s)
    const sunBand = cal.bands[1];
    expect(sunBand.endTs - sunBand.startTs).toBe(23 * 3600);
    // Mon Mar 9 is back to 24 hours (86400s)
    const monBand = cal.bands[2];
    expect(monBand.endTs - monBand.startTs).toBe(24 * 3600);
  });

  test("handles DST fall-back (25h day) in America/New_York with zero duplicate dates", () => {
    // 2026-10-31 12:00 EDT (UTC-4) = 2026-10-31 16:00 UTC; DST ends Sun 2026-11-01 02:00
    const nowSec = Math.floor(Date.UTC(2026, 9, 31, 16, 0, 0) / 1000);
    const cal = buildMidnightCalendar(nowSec, { iana: "America/New_York", offsetMin: -240 });

    const sunBand = cal.bands[1];
    expect(sunBand.key).toBe("2026-11-1");
    expect(sunBand.endTs - sunBand.startTs).toBe(25 * 3600);
  });

  test("falls back cleanly to fixed UTC offset when IANA zone is null", () => {
    // 2026-12-03 12:00 UTC with UTC+5:30 (offsetMin = 330 -> 17:30 local)
    const nowSec = Math.floor(Date.UTC(2026, 11, 3, 12, 0, 0) / 1000);
    const cal = buildMidnightCalendar(nowSec, { iana: null, offsetMin: 330 });
    expect(cal.bands.length).toBe(8);
    expect(cal.bands[0].endTs - cal.bands[0].startTs).toBe(6.5 * 3600);
  });
});

describe("formatResetClock", () => {
  test("formats same-day reset as Today and future reset as Weekday HH:MM in server TZ", () => {
    // 2026-12-03 19:30 KST = 10:30 UTC
    const nowSec = Math.floor(Date.UTC(2026, 11, 3, 10, 30, 0) / 1000);
    const tz = { iana: "Asia/Seoul", offsetMin: 540 };
    // 22:03 KST same day = 13:03 UTC
    const todayReset = Math.floor(Date.UTC(2026, 11, 3, 13, 3, 0) / 1000);
    // Tue Dec 8 12:34 KST = 03:34 UTC
    const tueReset = Math.floor(Date.UTC(2026, 11, 8, 3, 34, 0) / 1000);

    expect(formatResetClock(todayReset, nowSec, tz)).toBe("Today 22:03");
    expect(formatResetClock(tueReset, nowSec, tz)).toBe("Tue 12:34");
  });
});

describe("evaluateForecast", () => {
  const tz = { iana: "Asia/Seoul", offsetMin: 540 };

  test("flags urgent early depletion when burn exhausts quota before reset", () => {
    const nowSec = Math.floor(Date.UTC(2026, 11, 3, 10, 0, 0) / 1000);
    const resetTs = nowSec + 5 * 86400; // 120h left
    // 60% left at 1.0%/h -> depletes in 60h (60h = 2d 12h early)
    const bucket = makeBucket({ pct: 60, remaining: 0.6, reset_ts: resetTs, rate_pct_per_hour: 1.0 });
    const res = evaluateForecast(bucket, nowSec, tz);
    expect(res?.urgent).toBe(true);
    expect(res?.summary).toContain("Runs out");
    expect(res?.summary).toContain("2d 12h before reset");
  });

  test("shows projected remaining percentage when pace clears reset safely", () => {
    const nowSec = Math.floor(Date.UTC(2026, 11, 3, 10, 0, 0) / 1000);
    const resetTs = nowSec + 2 * 3600; // 2h left
    // 90% left at 5%/h -> ~80% left at reset
    const bucket = makeBucket({
      window: "5h",
      pct: 90,
      remaining: 0.9,
      reset_ts: resetTs,
      rate_pct_per_hour: 5.0,
    });
    const res = evaluateForecast(bucket, nowSec, tz);
    expect(res).toEqual({ urgent: false, summary: "Est. 80% left at reset" });
  });

  test("falls back to parsing legacy %/d string rate when numeric field is absent", () => {
    const nowSec = Math.floor(Date.UTC(2026, 11, 3, 10, 0, 0) / 1000);
    const resetTs = nowSec + 2 * 86400;
    const bucket = makeBucket({ pct: 80, remaining: 0.8, reset_ts: resetTs, rate: "-12%/d" });
    const res = evaluateForecast(bucket, nowSec, tz);
    expect(res).toEqual({ urgent: false, summary: "Est. 56% left at reset" });
  });

  test("handles passed reset timestamps cleanly", () => {
    const nowSec = 2000;
    const bucket = makeBucket({ pct: 50, reset_ts: 1990, rate_pct_per_hour: 2 });
    expect(evaluateForecast(bucket, nowSec, tz)).toEqual({
      urgent: false,
      summary: "Reset passed — awaiting next poll",
    });
  });
});

describe("pool stats & helpers", () => {
  test("computes quota-unit pool sums and selects best usable account", () => {
    const accs: AccountUsage[] = [
      {
        email: "alice@gmail.com",
        status: "ok",
        fail_streak: 0,
        last_seen: 1000,
        last_post: 1000,
        groups: [
          {
            name: "Gemini",
            buckets: [
              makeBucket({ id: "g-w", window: "weekly", remaining: 0.78, pct: 78 }),
              makeBucket({ id: "g-5", window: "5h", remaining: 0.9, pct: 90 }),
            ],
          },
          {
            name: "Claude·GPT",
            buckets: [
              makeBucket({ id: "c-w", window: "weekly", remaining: 0.73, pct: 73 }),
              makeBucket({ id: "c-5", window: "5h", remaining: 0.46, pct: 46 }),
            ],
          },
        ],
      },
      {
        email: "bob@gmail.com",
        status: "exhausted",
        fail_streak: 0,
        last_seen: 1000,
        last_post: 1000,
        groups: [
          {
            name: "Gemini",
            buckets: [makeBucket({ id: "g-w", window: "weekly", remaining: 0, pct: 0 })],
          },
          {
            name: "Claude·GPT",
            buckets: [makeBucket({ id: "c-w", window: "weekly", remaining: 0, pct: 0 })],
          },
        ],
      },
    ];

    const stats = computePoolStats(accs);
    expect(stats.active).toBe(1);
    expect(stats.exhausted).toBe(1);
    expect(stats.bestEmail).toBe("alice@gmail.com");
    expect(stats.gemini.sumQuotas).toBe(0.8);
    expect(stats.gemini.totalQuotas).toBe(2);
    expect(stats.gemini.usable).toBe(1);
    expect(stats.claude.sumQuotas).toBe(0.7);
    expect(stats.claude.usable).toBe(1);
    expect(allShareDomain(accs)).toBe(true);

    // A model with no remaining weekly quota on any account reports 0 usable
    expect(computePoolStats(accs.filter((a) => a.email === "bob@gmail.com")).gemini.usable).toBe(0);
  });

  test("burnLabel turns a signed rate into unambiguous copy", () => {
    expect(burnLabel("-6.7%/h")).toBe("Burn 6.7%/h");
    expect(burnLabel("-12%/d")).toBe("Burn 12%/d");
    expect(burnLabel("5%/h")).toBe("Burn 5%/h");
    expect(burnLabel(null)).toBeNull();
    expect(burnLabel(undefined)).toBeNull();
    expect(burnLabel("unparsed")).toBe("unparsed");
  });

  test("usageVerdict answers whether the recommended account holds until reset", () => {
    const nowSec = Math.floor(Date.UTC(2026, 11, 3, 10, 0, 0) / 1000);
    const tz2 = { iana: "Asia/Seoul", offsetMin: 540 };

    // Tightest usable weekly bucket drives the sentence
    const risky: AccountUsage = {
      email: "alice@gmail.com",
      status: "low",
      fail_streak: 0,
      last_seen: 1000,
      last_post: 1000,
      groups: [
        {
          name: "Gemini",
          buckets: [
            makeBucket({
              id: "g-w",
              window: "weekly",
              pct: 20,
              remaining: 0.2,
              reset_ts: nowSec + 5 * 86400,
              rate_pct_per_hour: 1.0,
            }),
          ],
        },
        {
          name: "Claude·GPT",
          buckets: [makeBucket({ id: "c-w", window: "weekly", pct: 0, remaining: 0 })],
        },
      ],
    };
    const urgent = usageVerdict(risky, nowSec, tz2);
    expect(urgent.urgent).toBe(true);
    expect(urgent.text).toBe("Runs out 4d 4h before reset");

    // Safe pace reports the projected remainder instead
    const safe: AccountUsage = {
      ...risky,
      groups: [
        {
          name: "Gemini",
          buckets: [
            makeBucket({
              id: "g-w",
              window: "weekly",
              pct: 90,
              remaining: 0.9,
              reset_ts: nowSec + 2 * 3600,
              rate_pct_per_hour: 5.0,
            }),
          ],
        },
      ],
    };
    expect(usageVerdict(safe, nowSec, tz2)).toEqual({ text: "Clears reset with ~80% to spare", urgent: false });

    // Nothing usable left
    const empty = usageVerdict(null, nowSec, tz2);
    expect(empty.urgent).toBe(true);
    expect(empty.text).toContain("No weekly quota left");
  });

  test("syncFreshness, fmtDelta, and pacingTargetPct behave accurately", () => {
    expect(syncFreshness(1000, 1000 + 20 * 60)).toBe("fresh");
    expect(syncFreshness(1000, 1000 + 45 * 60)).toBe("stale");
    expect(syncFreshness(1000, 1000 + 3 * 3600)).toBe("dead");
    expect(fmtDelta(0)).toBe("reset · awaiting sync");
    expect(fmtDelta(3665)).toBe("1h 01m");
    // Halfway through 5h window -> 50% pacing target
    expect(pacingTargetPct(10000 + 2.5 * 3600, "5h", 10000)).toBe(50);
  });
});
