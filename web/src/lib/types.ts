export interface Bucket {
  id: string;
  window: "5h" | "weekly" | string;
  label: string;
  remaining: number;
  pct: number;
  disabled: boolean;
  reset: string | null;
  reset_ts: number | null;
  reset_local: string | null;
  rate: string | null;
  rate_pct_per_hour?: number | null;
  history: [number, number][];
}

export interface ModelGroup {
  name: string;
  buckets: Bucket[];
}

export interface AccountUsage {
  email: string;
  status: "ok" | "low" | "exhausted" | "error" | "pending";
  fail_streak: number;
  last_error?: string | null;
  last_error_at?: number;
  last_seen: number;
  last_post: number;
  groups: ModelGroup[];
}

export interface UpcomingReset {
  email: string;
  group: string;
  window: "5h" | "weekly" | string;
  label: string;
  pct: number;
  reset: string;
  reset_ts: number;
  reset_local: string;
  secs_left: number;
}

export interface UsagePayload {
  generated_at: number;
  lang: "en" | "ko" | string;
  tz: string;
  tz_iana?: string | null;
  tz_offset_min?: number;
  /** Minutes between automatic polls (mirrors the systemd timer). */
  poll_interval_min?: number;
  /** Next scheduled poll, epoch seconds. */
  next_poll_ts?: number | null;
  refreshing: boolean;
  refresh_cooldown_left: number;
  accounts: AccountUsage[];
  upcoming_resets: UpcomingReset[];
}
