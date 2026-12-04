import copy
import datetime as dt
import io
import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import bot  # noqa: E402

SAMPLE = json.load(open(os.path.join(HERE, "sample_usage.json")))
TOKEN = "123456:SECRET-TOKEN-VALUE"
UTC = dt.timezone.utc


def utc(*a):
    return dt.datetime(*a, tzinfo=UTC)


def with_remaining(**by_id):
    d = copy.deepcopy(SAMPLE)
    for g in d["command"]["data"]["groups"]:
        for b in g["buckets"]:
            if b["id"] in by_id:
                b["remaining_fraction"] = by_id[b["id"]]
    return d


class Telegram(BaseHTTPRequestHandler):
    requests = []
    script = []  # list of (status, body) to return in order; default 200 ok

    def do_POST(self):
        n = int(self.headers["Content-Length"])
        Telegram.requests.append((self.path, json.loads(self.rfile.read(n))))
        item = Telegram.script.pop(0) if Telegram.script else (200, {"ok": True})
        status, body = item[0], item[1]
        headers = item[2] if len(item) > 2 else {}
        data = body.encode() if isinstance(body, str) else json.dumps(body).encode()
        self.send_response(status)
        for hk, hv in headers.items():
            self.send_header(hk, hv)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *a):
        pass


class BotTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = HTTPServer(("127.0.0.1", 0), Telegram)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        bot.API_BASE = "http://127.0.0.1:%d" % cls.srv.server_port

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def setUp(self):
        Telegram.requests, Telegram.script = [], []
        self.tmp = tempfile.TemporaryDirectory()
        d = self.tmp.name
        bot.STATE_FILE = os.path.join(d, "state.json")
        bot.ENV_FILE = os.path.join(d, "telegram.env")
        bot.ACCOUNTS_DIR = os.path.join(d, "accounts")
        with open(bot.ENV_FILE, "w") as f:
            f.write("TELEGRAM_BOT_TOKEN=%s\nTELEGRAM_CHAT_ID=-100123\nBOT_LANG=ko\nTZ=Asia/Seoul\n" % TOKEN)
        os.chmod(bot.ENV_FILE, 0o600)
        bot._secrets.clear()
        bot.get_config()
        bot.time.sleep = lambda s: None
        self.addCleanup(self.tmp.cleanup)

    def make_account(self, slug, email):
        acc_dir = os.path.join(bot.ACCOUNTS_DIR, slug)
        tok_dir = os.path.join(acc_dir, ".gemini", "antigravity-cli")
        os.makedirs(tok_dir, exist_ok=True)
        with open(os.path.join(tok_dir, "antigravity-oauth-token"), "w") as f:
            json.dump({"auth_method": "oauth", "id_token_email": email, "token": "dummy-never-logged"}, f)
        return acc_dir

    def run_bot(self, data, now, *flags, fetcher=None):
        args = bot.argparse.Namespace(test="--test" in flags, dry_run="--dry-run" in flags,
                                      force="--force" in flags,
                                      check_reminders="--check-reminders" in flags,
                                      poll_accounts="--poll-accounts" in flags)
        raw = data if isinstance(data, str) else json.dumps(data)
        return bot.run(args, stdin=io.StringIO(raw), now=now, fetcher=fetcher)

    def sent(self):
        return [b["text"] for _, b in Telegram.requests]

    # ---- parsing / formatting
    def test_parse_sample(self):
        g = bot.parse_report(SAMPLE)
        self.assertEqual([x["name"] for x in g], ["Gemini Models", "Claude and GPT models"])
        self.assertEqual(len(g[0]["buckets"]), 2)

    def test_parse_tsv_fallback(self):
        d = {"status": "SUCCESS", "response": "Gemini Models\tWeekly Limit Remaining\t4%\t2026-12-08T05:59:27Z\n"
             "Gemini Models\tFive Hour Limit Remaining\t68%\t2026-12-02T11:59:27Z\n"}
        g = bot.parse_report(d)
        self.assertEqual(sorted(b["window"] for b in g[0]["buckets"]), ["5h", "weekly"])

    def test_parse_rejects_failure(self):
        with self.assertRaises(ValueError):
            bot.parse_report({"status": "ERROR", "response": "Please sign in"})
        with self.assertRaises(ValueError):
            bot.parse_report({"status": "SUCCESS", "response": ""})

    def test_format(self):
        now = utc(2026, 12, 2, 9, 30)
        msg = bot.format_message(bot.parse_report(SAMPLE), [("daily", "daily summary")], now)
        self.assertIn("Gemini:", msg)
        self.assertIn("Claude·GPT:", msg)
        self.assertIn("68%", msg)
        self.assertIn("12/08 14:59", msg)
        self.assertIn("20:59", msg)
        self.assertEqual(len(msg.splitlines()), 3)
        self.assertNotIn("<pre>", msg)
        self.assertNotIn("█", msg)

    def test_parse_null_remaining(self):
        d = copy.deepcopy(SAMPLE)
        d["command"]["data"]["groups"][0]["buckets"][0]["remaining_fraction"] = None
        g = bot.parse_report(d)
        self.assertEqual(g[0]["buckets"][0]["remaining"], 0.0)

    def test_epoch_reset_time_ignored_and_formatted_cleanly(self):
        d = copy.deepcopy(SAMPLE)
        d["command"]["data"]["groups"][1]["buckets"][0]["remaining_fraction"] = 1.0
        d["command"]["data"]["groups"][1]["buckets"][0]["reset_time"] = "1970-01-01T00:00:00Z"
        d["command"]["data"]["groups"][1]["buckets"][1]["remaining_fraction"] = 1.0
        d["command"]["data"]["groups"][1]["buckets"][1]["reset_time"] = "0001-01-01T00:00:00Z"
        msg = bot.format_message(bot.parse_report(d), [("first", "first")], utc(2026, 12, 3, 7, 58))
        self.assertNotIn("01/01", msg)
        self.assertNotIn("(?)", msg)
        self.assertIn("Claude·GPT: 5h <b>100%</b> · 주간 <b>100%</b>", msg)

    def test_disabled_bucket(self):
        d = copy.deepcopy(SAMPLE)
        d["command"]["data"]["groups"][0]["buckets"][0]["remaining_fraction"] = 0.0
        d["command"]["data"]["groups"][0]["buckets"][1]["disabled"] = True
        d["command"]["data"]["groups"][0]["buckets"][1].pop("reset_time", None)
        now = utc(2026, 12, 2, 9, 30)
        msg = bot.format_message(bot.parse_report(d), [("first", "first report")], now)
        self.assertIn("주간 <b>0%</b> (12/08 14:59 ·", msg)
        self.assertNotIn("5h", msg.splitlines()[1])
        # Disabled bucket should not trigger threshold alerts
        self.assertEqual(self.run_bot(d, now), 0)
        n = len(Telegram.requests)
        d["command"]["data"]["groups"][0]["buckets"][1]["remaining_fraction"] = 0.01
        self.assertEqual(self.run_bot(d, now + dt.timedelta(minutes=30)), 0)
        self.assertEqual(len(Telegram.requests), n)

    # ---- policy
    def test_first_run_posts_then_quiet_until_next_daily(self):
        t = utc(2026, 12, 2, 1, 0)  # 10:00 KST
        self.assertEqual(self.run_bot(SAMPLE, t), 0)
        self.assertEqual(len(Telegram.requests), 1)
        self.assertEqual(Telegram.requests[0][0], "/bot%s/sendMessage" % TOKEN)
        self.assertEqual(Telegram.requests[0][1]["chat_id"], "-100123")
        # Quiet all day even past 6h if nothing changes
        self.run_bot(SAMPLE, t + dt.timedelta(minutes=30))
        self.run_bot(SAMPLE, t + dt.timedelta(hours=7))
        self.run_bot(SAMPLE, t + dt.timedelta(hours=14))
        self.assertEqual(len(Telegram.requests), 1)
        # Next day 09:00 KST triggers daily summary
        self.run_bot(SAMPLE, utc(2026, 12, 3, 0, 0))
        self.assertEqual(len(Telegram.requests), 2)

    def test_threshold_crossing(self):
        t = utc(2026, 12, 2, 1, 0)
        self.run_bot(with_remaining(**{"gemini-5h": 0.25}), t)
        n = len(Telegram.requests)
        self.run_bot(with_remaining(**{"gemini-5h": 0.19}), t + dt.timedelta(minutes=30))
        self.assertEqual(len(Telegram.requests), n + 1)
        self.assertIn("&lt;20%", self.sent()[-1])
        self.run_bot(with_remaining(**{"gemini-5h": 0.15}), t + dt.timedelta(minutes=60))  # same level
        self.assertEqual(len(Telegram.requests), n + 1)
        self.run_bot(with_remaining(**{"gemini-5h": 0.04}), t + dt.timedelta(minutes=90))  # skips to <5
        self.assertEqual(len(Telegram.requests), n + 2)
        self.assertIn("&lt;5%", self.sent()[-1])

    def test_reset_detected(self):
        t = utc(2026, 12, 2, 1, 0)
        self.run_bot(with_remaining(**{"3p-5h": 0.05}), t)
        n = len(Telegram.requests)
        self.run_bot(with_remaining(**{"3p-5h": 0.99}), t + dt.timedelta(minutes=30))
        self.assertEqual(len(Telegram.requests), n + 1)
        self.assertIn("리셋", self.sent()[-1])

    def test_pre_reset_reminder_via_timer_and_dedup(self):
        # gemini-weekly resets at 2026-12-08T05:59:27Z; 3p-weekly at 2026-12-08T03:34:49Z
        d = copy.deepcopy(SAMPLE)
        d["command"]["data"]["groups"][0]["buckets"][0]["remaining_fraction"] = 0.0
        d["command"]["data"]["groups"][0]["buckets"][1]["disabled"] = True
        d["command"]["data"]["groups"][1]["buckets"][0]["remaining_fraction"] = 0.0
        d["command"]["data"]["groups"][1]["buckets"][1]["disabled"] = True
        self.assertEqual(self.run_bot(d, utc(2026, 12, 2, 10, 0)), 0)
        n = len(Telegram.requests)
        # >1h before 3p-weekly reset (02:30Z -> 64m left): no reminder yet
        self.assertEqual(self.run_bot("", utc(2026, 12, 8, 2, 30), "--check-reminders"), 0)
        self.assertEqual(len(Telegram.requests), n)
        # <=1h before 3p-weekly reset (02:36Z -> 58m left): fires once
        self.assertEqual(self.run_bot("", utc(2026, 12, 8, 2, 36), "--check-reminders"), 0)
        self.assertEqual(len(Telegram.requests), n + 1)
        self.assertIn("⏰ 리셋 1시간 전", self.sent()[-1])
        self.assertIn("Claude·GPT 주간", self.sent()[-1])
        self.assertIn("12:34", self.sent()[-1])
        # Second check 5m later: deduped
        self.assertEqual(self.run_bot("", utc(2026, 12, 8, 2, 41), "--check-reminders"), 0)
        self.assertEqual(len(Telegram.requests), n + 1)
        # Push arriving 10m later with same reset (+/- 2s jitter): no duplicate reminder or back-to-back daily
        d["command"]["data"]["groups"][1]["buckets"][0]["reset_time"] = "2026-12-08T03:34:51Z"
        self.assertEqual(self.run_bot(d, utc(2026, 12, 8, 2, 45)), 0)
        self.assertEqual(len(Telegram.requests), n + 1)
        # Past reset time (06:05Z for gemini-weekly at 05:59Z): does not fire stale reminder
        m = len(Telegram.requests)
        self.assertEqual(self.run_bot("", utc(2026, 12, 8, 6, 5), "--check-reminders"), 0)
        self.assertEqual(len(Telegram.requests), m)

    def test_pre_reset_reminder_skips_full_bucket(self):
        # 5h bucket at 100% remaining should not fire pre-reset reminder
        d = with_remaining(**{"gemini-5h": 1.0, "3p-5h": 1.0})
        self.assertEqual(self.run_bot(d, utc(2026, 12, 2, 9, 0)), 0)
        n = len(Telegram.requests)
        # 3p-5h resets at 10:20:00Z; at 09:30Z (50m left), remaining is 1.0 -> skip
        self.assertEqual(self.run_bot("", utc(2026, 12, 2, 9, 30), "--check-reminders"), 0)
        self.assertEqual(len(Telegram.requests), n)

    def test_pre_reset_reminder_via_push(self):
        # Push arriving at <=1h before 3p-5h reset (10:20Z) triggers immediate push when 5h is low (<20%)
        d = with_remaining(**{"3p-5h": 0.12})
        self.assertEqual(self.run_bot(d, utc(2026, 12, 2, 9, 0)), 0)
        n = len(Telegram.requests)
        self.assertEqual(self.run_bot(d, utc(2026, 12, 2, 9, 30)), 0)
        self.assertEqual(len(Telegram.requests), n + 1)
        self.assertIn("⏰ Claude·GPT 5h", self.sent()[-1])
        # Subsequent timer check is deduped
        self.assertEqual(self.run_bot("", utc(2026, 12, 2, 9, 35), "--check-reminders"), 0)
        self.assertEqual(len(Telegram.requests), n + 1)

    def test_5h_suppressed_when_weekly_zero_or_5h_not_low(self):
        # Case 1: weekly=0.0034 (rounds to 0%) -> 5h must be suppressed even if API sets disabled=false
        d = with_remaining(**{"gemini-weekly": 0.0034, "gemini-5h": 0.50})
        g = bot.parse_report(d)
        b5h = [b for b in g[0]["buckets"] if b["window"] == "5h"][0]
        self.assertTrue(b5h["disabled"])
        # Case 2: weekly healthy (0.60), 5h at 0.50 -> neither 1h-before-reset nor reset to 1.0 should spam
        t = utc(2026, 12, 2, 9, 0)
        self.assertEqual(self.run_bot(with_remaining(**{"3p-weekly": 0.60, "3p-5h": 0.50}), t), 0)
        n = len(Telegram.requests)
        # 50m before 3p-5h reset (10:20Z): 5h is 50% (not low) -> stay quiet
        self.assertEqual(self.run_bot(with_remaining(**{"3p-weekly": 0.60, "3p-5h": 0.50}),
                                      utc(2026, 12, 2, 9, 30)), 0)
        self.assertEqual(len(Telegram.requests), n)
        # 5h rolls back to 100%: wasn't low -> stay quiet
        self.assertEqual(self.run_bot(with_remaining(**{"3p-weekly": 0.60, "3p-5h": 1.0}),
                                      utc(2026, 12, 2, 10, 30)), 0)
        self.assertEqual(len(Telegram.requests), n)

    def test_burn_rate_hourly_daily_and_reset(self):
        t = utc(2026, 12, 2, 1, 0)
        # Initial snapshot: gemini-5h 80%, gemini-weekly 60%
        self.assertEqual(self.run_bot(with_remaining(**{"gemini-5h": 0.80, "gemini-weekly": 0.60}), t), 0)
        self.assertNotIn("%/h", self.sent()[-1])
        # 1 hour later: gemini-5h dropped 9.96% -> -10%/h (no '-10.0%/h'); gemini-weekly dropped 4.5% -> -4.5%/h
        self.assertEqual(self.run_bot(with_remaining(**{"gemini-5h": 0.7004, "gemini-weekly": 0.555}),
                                      t + dt.timedelta(hours=1), "--force"), 0)
        msg = self.sent()[-1]
        self.assertIn("-10%/h", msg)
        self.assertNotIn("-10.0%/h", msg)
        self.assertIn("-4.5%/h", msg)
        # Slow weekly burn over 10h (dropped 5% -> 0.5%/h -> -12%/d)
        self.assertEqual(self.run_bot(with_remaining(**{"gemini-5h": 0.56, "gemini-weekly": 0.55}),
                                      t + dt.timedelta(hours=10), "--force"), 0)
        self.assertIn("-12%/d", self.sent()[-1])
        # After reset (remaining jumps back to 1.0): burn rate clears cleanly
        self.assertEqual(self.run_bot(with_remaining(**{"gemini-5h": 1.0, "gemini-weekly": 1.0}),
                                      t + dt.timedelta(hours=11)), 0)
        self.assertNotIn("%/h", self.sent()[-1])
        self.assertNotIn("%/d", self.sent()[-1])

    def test_daily_summary_after_9_kst(self):
        t = utc(2026, 12, 1, 20, 0)  # 05:00 KST, first run
        self.run_bot(SAMPLE, t)
        self.run_bot(SAMPLE, t + dt.timedelta(minutes=30))  # 05:30, quiet
        self.assertEqual(len(Telegram.requests), 1)
        self.run_bot(SAMPLE, utc(2026, 12, 2, 0, 0))  # 09:00 KST
        self.assertEqual(len(Telegram.requests), 2)
        self.assertIn("<b>AGY</b>", self.sent()[-1])
        self.run_bot(SAMPLE, utc(2026, 12, 2, 0, 30))
        self.assertEqual(len(Telegram.requests), 2)

    def test_recent_post_counts_as_daily(self):
        self.run_bot(SAMPLE, utc(2026, 12, 1, 23, 50))  # 08:50 KST
        self.run_bot(SAMPLE, utc(2026, 12, 2, 0, 0))  # 09:00 KST -> no extra daily
        self.assertEqual(len(Telegram.requests), 1)
        self.run_bot(SAMPLE, utc(2026, 12, 2, 3, 0))  # later same day: still quiet
        self.assertEqual(len(Telegram.requests), 1)

    def test_force_and_dry_run(self):
        t = utc(2026, 12, 2, 1, 0)
        self.run_bot(SAMPLE, t)
        self.run_bot(SAMPLE, t + dt.timedelta(minutes=5), "--force")
        self.assertEqual(len(Telegram.requests), 2)
        buf, old = io.StringIO(), sys.stdout
        sys.stdout = buf
        try:
            self.run_bot(SAMPLE, t + dt.timedelta(days=1), "--dry-run")
        finally:
            sys.stdout = old
        self.assertIn("<b>AGY</b>", buf.getvalue())
        self.assertEqual(len(Telegram.requests), 2)

    # ---- telegram / errors
    def test_test_flag(self):
        self.assertEqual(self.run_bot("", utc(2026, 12, 2, 1, 0), "--test"), 0)
        self.assertIn("online", self.sent()[0])

    def test_retry_on_5xx_and_429(self):
        Telegram.script = [(502, {"ok": False, "description": "bad gw"}),
                           (429, {"ok": False, "description": "slow", "parameters": {"retry_after": 1}})]
        self.assertEqual(self.run_bot(SAMPLE, utc(2026, 12, 2, 1, 0)), 0)
        self.assertEqual(len(Telegram.requests), 3)

    def test_4xx_not_retried_and_state_untouched(self):
        Telegram.script = [(400, {"ok": False, "description": "chat not found"})]
        self.assertEqual(self.run_bot(SAMPLE, utc(2026, 12, 2, 1, 0)), 1)
        self.assertEqual(len(Telegram.requests), 1)
        self.assertFalse(os.path.exists(bot.STATE_FILE))
        self.assertEqual(self.run_bot(SAMPLE, utc(2026, 12, 2, 1, 30)), 0)  # next run retries
        self.assertEqual(len(Telegram.requests), 2)

    def test_bad_input_alerts_once(self):
        t = utc(2026, 12, 2, 1, 0)
        # Single transient failure (non-auth): stays quiet
        self.assertEqual(self.run_bot("agy usage failed (exit 124)", t), 2)
        self.assertEqual(len(Telegram.requests), 0)
        # Second consecutive failure alerts
        self.assertEqual(self.run_bot("agy usage failed (exit 124)", t + dt.timedelta(minutes=30)), 2)
        self.assertEqual(len(Telegram.requests), 1)
        self.assertIn("조회 실패", self.sent()[0])
        # Rate-limited within 6h
        self.assertEqual(self.run_bot("Please sign in", t + dt.timedelta(minutes=60)), 2)
        self.assertEqual(len(Telegram.requests), 1)
        # After 6h, consecutive failure alerts with "empty input"
        self.assertEqual(self.run_bot("", t + dt.timedelta(hours=7)), 2)
        self.assertEqual(len(Telegram.requests), 2)
        self.assertIn("empty input", self.sent()[-1])

    def test_auth_error_alerts_immediately(self):
        t = utc(2026, 12, 2, 1, 0)
        self.assertEqual(self.run_bot("Please sign in", t), 2)
        self.assertEqual(len(Telegram.requests), 1)
        self.assertIn("Please sign in", self.sent()[0])

    def test_threshold_jitter_hysteresis_and_fake_roll_ignored(self):
        t = utc(2026, 12, 2, 1, 0)
        self.assertEqual(self.run_bot(with_remaining(**{"gemini-weekly": 0.06}), t), 0)
        n = len(Telegram.requests)
        # Drops below 5% -> alerts once
        self.assertEqual(self.run_bot(with_remaining(**{"gemini-weekly": 0.049}), t + dt.timedelta(minutes=30)), 0)
        self.assertEqual(len(Telegram.requests), n + 1)
        # Wiggles back to 5.2% then 4.8% in same reset cycle -> must NOT re-alert <5%
        self.assertEqual(self.run_bot(with_remaining(**{"gemini-weekly": 0.052}), t + dt.timedelta(minutes=60)), 0)
        self.assertEqual(self.run_bot(with_remaining(**{"gemini-weekly": 0.048}), t + dt.timedelta(minutes=90)), 0)
        self.assertEqual(len(Telegram.requests), n + 1)
        # Reset time drifts +2m and remaining wiggles +1.2% -> must NOT trigger fake reset
        d = with_remaining(**{"gemini-weekly": 0.06})
        d["command"]["data"]["groups"][0]["buckets"][0]["reset_time"] = "2026-12-08T06:01:27Z"
        self.assertEqual(self.run_bot(d, t + dt.timedelta(minutes=120)), 0)
        self.assertEqual(len(Telegram.requests), n + 1)

    def test_missing_config(self):
        os.remove(bot.ENV_FILE)
        self.assertEqual(self.run_bot(SAMPLE, utc(2026, 12, 2, 1, 0)), 3)

    def test_token_never_logged(self):
        err, old = io.StringIO(), sys.stderr
        sys.stderr = err
        try:
            bot.get_config()
            bot.log("failure at https://x/bot%s/sendMessage" % TOKEN)
        finally:
            sys.stderr = old
        self.assertNotIn(TOKEN, err.getvalue())

    # ---- multi-account
    def test_multi_account_combined_and_per_account_events(self):
        d1 = self.make_account("alice", "alice@gmail.com")
        d2 = self.make_account("bob", "bob@gmail.com")
        # Hidden/temp dirs should be ignored
        self.make_account(".login-tmp", "ignored@gmail.com")

        payloads = {
            d1: json.dumps(with_remaining(**{"gemini-5h": 0.60, "gemini-weekly": 0.50})),
            d2: json.dumps(with_remaining(**{"gemini-5h": 0.80, "gemini-weekly": 0.90})),
        }
        t = utc(2026, 12, 2, 1, 0)  # 10:00 KST
        self.assertEqual(self.run_bot("", t, "--poll-accounts", fetcher=lambda p: payloads[p]), 0)
        self.assertEqual(len(Telegram.requests), 1)
        msg = self.sent()[-1]
        self.assertIn("alice@gmail.com", msg)
        self.assertIn("bob@gmail.com", msg)
        self.assertNotIn("ignored@gmail.com", msg)
        self.assertNotIn("dummy-never-logged", msg)

        # Quiet when nothing changes
        self.assertEqual(self.run_bot("", t + dt.timedelta(minutes=30), "--poll-accounts",
                                      fetcher=lambda p: payloads[p]), 0)
        self.assertEqual(len(Telegram.requests), 1)

        # Only alice drops below 20% -> only alice is posted with email in header
        payloads[d1] = json.dumps(with_remaining(**{"gemini-5h": 0.15, "gemini-weekly": 0.50}))
        self.assertEqual(self.run_bot("", t + dt.timedelta(minutes=60), "--poll-accounts",
                                      fetcher=lambda p: payloads[p]), 0)
        self.assertEqual(len(Telegram.requests), 2)
        ev_msg = self.sent()[-1]
        self.assertIn("alice@gmail.com", ev_msg)
        self.assertNotIn("bob@gmail.com", ev_msg)
        self.assertIn("&lt;20%", ev_msg)

        # Next day 09:00 KST -> combined daily summary with both accounts
        self.assertEqual(self.run_bot("", utc(2026, 12, 3, 0, 0), "--poll-accounts",
                                      fetcher=lambda p: payloads[p]), 0)
        self.assertEqual(len(Telegram.requests), 3)
        daily_msg = self.sent()[-1]
        self.assertIn("alice@gmail.com", daily_msg)
        self.assertIn("bob@gmail.com", daily_msg)

    def test_multi_account_v1_state_migration_no_duplicate_first_post(self):
        d1 = self.make_account("alice", "alice@gmail.com")
        t = utc(2026, 12, 2, 1, 0)  # 10:00 KST
        # Seed legacy single-account v1 state
        self.assertEqual(self.run_bot(SAMPLE, t), 0)
        self.assertEqual(len(Telegram.requests), 1)
        # Switch to --poll-accounts 30m later -> upgrades v1->v2 cleanly, stays quiet!
        self.assertEqual(self.run_bot("", t + dt.timedelta(minutes=30), "--poll-accounts",
                                      fetcher=lambda p: json.dumps(SAMPLE)), 0)
        self.assertEqual(len(Telegram.requests), 1)
        st = bot.load_state(bot.STATE_FILE)
        self.assertEqual(st.get("version"), 2)
        self.assertIn("alice@gmail.com", st.get("accounts", {}))

    def test_multi_account_reminders_and_pruning(self):
        d1 = self.make_account("alice", "alice@gmail.com")
        d2 = self.make_account("bob", "bob@gmail.com")
        a_data = with_remaining(**{"gemini-weekly": 0.0, "3p-weekly": 0.50})
        b_data = with_remaining(**{"gemini-weekly": 0.0, "3p-weekly": 0.50})
        payloads = {d1: json.dumps(a_data), d2: json.dumps(b_data)}
        self.assertEqual(self.run_bot("", utc(2026, 12, 2, 10, 0), "--poll-accounts",
                                      fetcher=lambda p: payloads[p]), 0)
        n = len(Telegram.requests)
        # Both accounts have gemini-weekly resetting at 2026-12-08T05:59:27Z -> 05:05Z reminds both
        self.assertEqual(self.run_bot("", utc(2026, 12, 8, 5, 5), "--check-reminders"), 0)
        self.assertEqual(len(Telegram.requests), n + 1)
        rem_msg = self.sent()[-1]
        self.assertIn("alice@gmail.com", rem_msg)
        self.assertIn("bob@gmail.com", rem_msg)
        # Deduped on next 5m tick
        self.assertEqual(self.run_bot("", utc(2026, 12, 8, 5, 10), "--check-reminders"), 0)
        self.assertEqual(len(Telegram.requests), n + 1)
        # Remove bob directory -> next poll prunes bob from state.json
        import shutil
        shutil.rmtree(d2)
        self.assertEqual(self.run_bot("", utc(2026, 12, 8, 5, 15), "--poll-accounts",
                                      fetcher=lambda p: payloads[p]), 0)
        st = bot.load_state(bot.STATE_FILE)
        self.assertEqual(list(st["accounts"].keys()), ["alice@gmail.com"])

    def test_multi_account_single_event_does_not_starve_daily_and_case_norm(self):
        d1 = self.make_account("alice", "Alice@Gmail.com")
        d2 = self.make_account("bob", "bob@gmail.com")
        payloads = {
            d1: json.dumps(with_remaining(**{"gemini-5h": 0.50, "gemini-weekly": 0.50})),
            d2: json.dumps(with_remaining(**{"gemini-5h": 0.80, "gemini-weekly": 0.90})),
        }
        # First run at 05:00 KST (20:00Z prev day)
        self.assertEqual(self.run_bot("", utc(2026, 12, 1, 20, 0), "--poll-accounts",
                                      fetcher=lambda p: payloads[p]), 0)
        self.assertIn("alice@gmail.com", bot.load_state(bot.STATE_FILE)["accounts"])
        # At 08:30 KST (23:30Z), only alice drops <20%
        payloads[d1] = json.dumps(with_remaining(**{"gemini-5h": 0.15, "gemini-weekly": 0.50}))
        self.assertEqual(self.run_bot("", utc(2026, 12, 1, 23, 30), "--poll-accounts",
                                      fetcher=lambda p: payloads[p]), 0)
        self.assertEqual(len(Telegram.requests), 2)
        # At 09:00 KST (00:00Z), combined daily summary MUST still fire for both accounts
        self.assertEqual(self.run_bot("", utc(2026, 12, 2, 0, 0), "--poll-accounts",
                                      fetcher=lambda p: payloads[p]), 0)
        self.assertEqual(len(Telegram.requests), 3)
        self.assertIn("alice@gmail.com", self.sent()[-1])
        self.assertIn("bob@gmail.com", self.sent()[-1])

    def test_multi_account_partial_failure_isolation(self):
        d1 = self.make_account("alice", "alice@gmail.com")
        d2 = self.make_account("bob", "bob@gmail.com")
        payloads = {
            d1: "Please sign in",
            d2: json.dumps(SAMPLE),
        }
        t = utc(2026, 12, 2, 1, 0)
        rc = self.run_bot("", t, "--poll-accounts", fetcher=lambda p: payloads[p])
        self.assertEqual(rc, 2)  # partial failure exit code
        self.assertEqual(len(Telegram.requests), 2)
        self.assertIn("alice@gmail.com", self.sent()[0])
        self.assertIn("조회 실패", self.sent()[0])
        self.assertIn("bob@gmail.com", self.sent()[1])
        self.assertIn("Gemini:", self.sent()[1])
        # --force with partial failure while daily_due is False must NOT stamp last_daily
        st = bot.load_state(bot.STATE_FILE)
        t2 = utc(2026, 12, 3, 1, 0)  # 10:00 KST next day
        st["last_daily_post"] = int((t2 - dt.timedelta(minutes=30)).timestamp())
        bot.save_state(bot.STATE_FILE, st)
        self.run_bot("", t2, "--poll-accounts", "--force", fetcher=lambda p: payloads[p])
        self.assertEqual(bot.load_state(bot.STATE_FILE).get("last_daily"), "2026-12-02")

    # ---- i18n, timezone, Discord & Slack webhooks
    def test_english_and_timezone_offset(self):
        with open(bot.ENV_FILE, "w") as f:
            f.write("TELEGRAM_BOT_TOKEN=%s\nTELEGRAM_CHAT_ID=-100123\nBOT_LANG=en\nTZ_OFFSET=-5\n" % TOKEN)
        t = utc(2026, 12, 2, 14, 0)  # 09:00 UTC-5
        self.assertEqual(self.run_bot(SAMPLE, t), 0)
        msg = self.sent()[-1]
        self.assertIn("Weekly", msg)
        self.assertIn("12/02 09:00", msg)  # UTC-5
        self.assertNotIn("주간", msg)
        # Pre-reset reminder reflects language switch immediately (even if state was saved in ko)
        st = bot.load_state(bot.STATE_FILE)
        st["buckets"]["gemini-weekly"]["label"] = "Gemini 주간"
        bot.save_state(bot.STATE_FILE, st)
        self.assertEqual(self.run_bot("", utc(2026, 12, 8, 5, 5), "--check-reminders"), 0)
        self.assertIn("Reset in 1h", self.sent()[-1])
        self.assertIn("Gemini Weekly", self.sent()[-1])
        self.assertNotIn("주간", self.sent()[-1])

    def test_discord_and_slack_webhooks_and_redaction(self):
        discord_url = "%s/discord/SECRET_HOOK_D" % bot.API_BASE
        slack_url = "%s/slack/SECRET_HOOK_S" % bot.API_BASE
        with open(bot.ENV_FILE, "w") as f:
            f.write("DISCORD_WEBHOOK_URL=%s\nSLACK_WEBHOOK_URL=%s\nBOT_LANG=en\nTZ=UTC\n"
                    % (discord_url, slack_url))
        t = utc(2026, 12, 2, 9, 0)
        self.assertEqual(self.run_bot(with_remaining(**{"gemini-5h": 0.25}), t), 0)
        # Drop below 20% + test Slack 429 plain-text Retry-After header handling
        Telegram.requests.clear()
        Telegram.script = [
            (204, ""),  # Discord OK
            (429, "rate_limited", {"Retry-After": "2"}),  # Slack 429 with header
            (200, "ok"),  # Slack retry OK
        ]
        self.assertEqual(self.run_bot(with_remaining(**{"gemini-5h": 0.15}), t + dt.timedelta(minutes=30)), 0)
        paths = {}
        for p, body in Telegram.requests:
            paths[p] = body
        self.assertIn("/discord/SECRET_HOOK_D", paths)
        self.assertIn("/slack/SECRET_HOOK_S", paths)
        # Discord unescapes '<20%', Slack keeps '&lt;20%' escaped per Slack mrkdwn spec
        d_content = paths["/discord/SECRET_HOOK_D"]["content"]
        s_text = paths["/slack/SECRET_HOOK_S"]["text"]
        self.assertIn("**AGY**", d_content)
        self.assertIn("<20%", d_content)
        self.assertNotIn("<b>", d_content)
        self.assertIn("*AGY*", s_text)
        self.assertIn("&lt;20%", s_text)
        self.assertNotIn("<b>", s_text)
        # Webhook URLs must be redacted from logs
        err, old = io.StringIO(), sys.stderr
        sys.stderr = err
        try:
            bot.log("failed %s and %s" % (discord_url, slack_url))
        finally:
            sys.stderr = old
        self.assertNotIn("SECRET_HOOK_D", err.getvalue())
        self.assertNotIn("SECRET_HOOK_S", err.getvalue())

    def test_multi_channel_fanout_telegram_plus_discord(self):
        discord_url = "%s/discord/HOOK" % bot.API_BASE
        with open(bot.ENV_FILE, "w") as f:
            f.write("TELEGRAM_BOT_TOKEN=%s\nTELEGRAM_CHAT_ID=-100123\nDISCORD_WEBHOOK_URL=%s\n"
                    % (TOKEN, discord_url))
        self.assertEqual(self.run_bot(SAMPLE, utc(2026, 12, 2, 9, 0)), 0)
        self.assertEqual(len(Telegram.requests), 2)
        self.assertEqual({p for p, _ in Telegram.requests}, {"/bot%s/sendMessage" % TOKEN, "/discord/HOOK"})

    def test_check_reminders_ignores_null_remaining_and_recovery_clears_error_alert(self):
        # check_reminders must not crash when a bucket has remaining: None or malformed info
        bot.save_state(bot.STATE_FILE, {
            "version": 2,
            "accounts": {
                "alice@gmail.com": {
                    "email": "alice@gmail.com",
                    "buckets": {
                        "gemini-weekly": {"window": "weekly", "remaining": None, "reset": "2026-12-08T05:59:59Z"},
                        "bad-entry": "not-a-dict",
                    },
                }
            },
        })
        self.assertEqual(self.run_bot("", utc(2026, 12, 8, 5, 5), "--check-reminders"), 0)

        # Recovery after error alert must clear last_error_alert even when poll has nothing to report
        self.make_account("alice", "alice@gmail.com")
        t1 = utc(2026, 12, 2, 1, 0)
        sample_json = json.dumps(SAMPLE)
        self.assertEqual(self.run_bot("", t1, "--poll-accounts", fetcher=lambda _: sample_json), 0)
        Telegram.requests.clear()
        t2 = t1 + dt.timedelta(minutes=30)
        self.assertEqual(self.run_bot("", t2, "--poll-accounts", fetcher=lambda _: "Please sign in %s" % TOKEN), 2)
        err_acc = bot.load_state(bot.STATE_FILE)["accounts"]["alice@gmail.com"]
        self.assertIn("last_error_alert", err_acc)
        self.assertIn("Please sign in", err_acc.get("last_error", ""))
        self.assertNotIn(TOKEN, err_acc.get("last_error", ""))
        self.assertGreater(err_acc.get("last_error_at", 0), 0)
        Telegram.requests.clear()
        t3 = t2 + dt.timedelta(minutes=30)
        self.assertEqual(self.run_bot("", t3, "--poll-accounts", fetcher=lambda _: sample_json), 0)
        acc = bot.load_state(bot.STATE_FILE)["accounts"]["alice@gmail.com"]
        self.assertNotIn("fail_streak", acc)
        self.assertNotIn("last_error_alert", acc)
        self.assertNotIn("last_error", acc)
        self.assertNotIn("last_error_at", acc)

    def test_send_notifications_redacts_secrets_and_handles_non_dict_http_errors(self):
        import io as _io
        import unittest.mock as _mock
        import urllib.error as _uerr

        notifiers = bot.get_config()
        Telegram.requests.clear()
        self.assertTrue(bot.send_notifications(notifiers, "leaked token: %s" % TOKEN))
        self.assertEqual(len(Telegram.requests), 1)
        sent = Telegram.requests[0][1]["text"]
        self.assertNotIn(TOKEN, sent)
        self.assertIn("***", sent)

        # Non-dict JSON error and parameters=null on 429 must not raise AttributeError
        def fake_urlopen(_req, timeout=None):
            raise _uerr.HTTPError("http://example/hook", 429, "Too Many Requests", {}, _io.BytesIO(b'["rate limited"]'))

        with _mock.patch("urllib.request.urlopen", side_effect=fake_urlopen), \
                _mock.patch("time.sleep", return_value=None):
            self.assertFalse(bot._http_post_json("http://example/hook", {"text": "hi"}, "slack"))

        def fake_urlopen_null_params(_req, timeout=None):
            raise _uerr.HTTPError("http://example/hook", 429, "Too Many Requests", {},
                                  _io.BytesIO(b'{"parameters": null, "description": "slow down"}'))

        with _mock.patch("urllib.request.urlopen", side_effect=fake_urlopen_null_params), \
                _mock.patch("time.sleep", return_value=None):
            self.assertFalse(bot._http_post_json("http://example/hook", {"text": "hi"}, "telegram"))


if __name__ == "__main__":
    unittest.main()
