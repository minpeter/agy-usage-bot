# agy-usage-bot

[![CI](https://github.com/minpeter/agy-usage-bot/actions/workflows/ci.yml/badge.svg)](https://github.com/minpeter/agy-usage-bot/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/minpeter/agy-usage-bot)](https://github.com/minpeter/agy-usage-bot/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Python 3.9+](https://img.shields.io/badge/python-3.9%2B-blue.svg)](https://www.python.org/downloads/)
[![No dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#)

Lightweight, dependency-free **multi-account** Google Antigravity (`agy`) quota notifier for **Telegram**, **Discord**, and **Slack**.

Runs standalone via `systemd` timers on any Linux VPS, VM, Raspberry Pi, or Proxmox LXC container — no always-on daemon, ~0 MB idle RAM, pure Python 3 stdlib.

## Features

- **Native `agy usage --json`**: Fast (~1 s), read-only, zero LLM tokens consumed, no IDE required.
- **Multi-account with auto email detection**: Isolates each Google account under `/var/lib/agy-usage-bot/accounts/` (`HOME` + `XDG_CONFIG_HOME`) and reads `id_token_email` automatically.
- **Multi-channel notifications**: Send to **Telegram**, **Discord Webhook**, and/or **Slack Webhook** (individually or all at once).
- **Signal, not noise**:
  - Compact 3-line-per-account formatting (great on mobile lock screens).
  - Burn rate (`-14%/h`, `-12%/d`) computed from a 24h rolling history when actively consuming.
  - **1-hour pre-reset reminders** via an independent 5-minute timer.
  - Smart anti-spam: suppresses meaningless `5h` buckets when weekly quota is exhausted (`<1%`), ignores epoch `1970-01-01` dummy reset times, hysteresis prevents jitter re-alerts, and single transient fetch errors don't spam the channel.
- **Built-in Web Dashboard (`web.py` + `web/`)**: Hardware-instrument React dashboard with a usable-quota dial, segmented channel meters, and offline Space Grotesk and JetBrains Mono fonts (served statically by stdlib `web.py`, with inline HTML fallback) featuring:
  - a one-sentence “use this account now” verdict, plus **runway in hours** (`21% ≈8h 04m left`) so quota is not an abstract percentage;
  - **one timeline instead of two**: every account gets a row carrying its weekly burn-down, its refills and the exact clock times on a single 7-day axis. Model marks sit on the curve they caused, so a refill that does not change the account's usable quota looks like one. The line is the healthiest weekly bucket (shared 0-100 scale, so rows compare), the reset times are the only precise text, and the row header states the near-term verdict (`runs dry Sat 02:02` / `empty until Mon 08:50`);
  - Weekly-first quota bars with target pace markers & depletion forecasts, continuous-grid real-midnight Reset Schedule with official Gemini/Claude model marks, weekend columns and a compact mobile rail;
  - a **live favicon gauge** so the browser tab alone shows what is left;
  - Dark/Light/System theme, URL-synced views, JSON API (`/api/usage`, `/healthz`), SVG share card (`/state.svg`), and CSRF-protected rate-limited manual refresh (`POST /api/refresh`).
- **i18n & Timezone**: English (`BOT_LANG=en`, default) and Korean (`BOT_LANG=ko`), any IANA timezone (`TZ=Asia/Seoul`, `America/New_York`, `UTC`) or `TZ_OFFSET`.

### Web Dashboard

![AGY Quota Web Dashboard](docs/dashboard.png)

### Example Notification Output

```text
AGY · 12/03 09:00

alice@gmail.com
Gemini: 5h 68% (-18%/h · 12:30) · Weekly 82% (-12%/d · 12/08 15:00)
Claude·GPT: 5h 100% · Weekly 100%

bob@gmail.com
Gemini: Weekly 0% (12/08 14:59 · 5d5h)
Claude·GPT: Weekly 0% (12/08 12:34 · 5d3h)
```

## Notification Policy

| Trigger | Action |
|---|---|
| First run per account | Post |
| Bucket drops below `20%` / `10%` / `5%` (with per-cycle hysteresis) | Post immediately (affected account only) |
| `<= 1 hour` before reset (weekly `< 95%`; `5h` only if `< 20%` and weekly `>= 1%`) | Post once per reset (`agy-usage-remind.timer`, every 5 min) |
| Bucket resets (weekly always; `5h` only if `< 20%` before reset) | Post immediately (affected account only) |
| First run after `DAILY_HOUR` (default `09:00` local TZ) each day | Combined summary for all accounts |
| Otherwise | Stay quiet |

## Quick Start (Any Linux Server / VPS)

Prerequisites: `python3` (3.9+), `systemd`, and the Antigravity CLI (`agy`) installed (e.g. `/usr/local/bin/agy`).

```bash
git clone https://github.com/minpeter/agy-usage-bot.git
cd agy-usage-bot

cp .env.example config.env
# Edit config.env with your Telegram bot token+chat_id, Discord webhook, or Slack webhook
$EDITOR config.env

sudo ENV_FILE=./config.env ./install.sh
```

Add one or more Antigravity accounts (interactive OAuth login, stored in isolated `0700`/`0600` directories):

```bash
sudo -u agybot /opt/agy-usage-bot/agy-accounts add
sudo -u agybot /opt/agy-usage-bot/agy-accounts list
```

Test delivery and trigger an immediate poll:

```bash
sudo -u agybot /opt/agy-usage-bot/bot.py --test
sudo -u agybot /opt/agy-usage-bot/poll.sh --force
```

## Remote Deploy (Proxmox CT / SSH Host)

If you manage a Proxmox LXC container or remote Linux server over SSH:

```bash
export CT_EXEC='ssh pve pct exec 105 -- bash -s'   # or 'ssh root@10.0.0.5 bash -s'
export ENV_FILE=/path/to/config.env
./deploy.sh ct
./deploy.sh status
```

Manage accounts remotely:

```bash
ssh -t pve 'pct exec 105 -- runuser -u agybot -- /opt/agy-usage-bot/agy-accounts add'
ssh pve 'pct exec 105 -- runuser -u agybot -- /opt/agy-usage-bot/agy-accounts list'
ssh pve 'pct exec 105 -- runuser -u agybot -- /opt/agy-usage-bot/agy-accounts remove user@gmail.com'
```

### Share the current state

`GET /state.svg` renders the live snapshot as a standalone SVG (no browser, no
fonts to fetch, stdlib only) — drop it in Telegram, a wiki, or a README:

```bash
curl -s http://10.10.10.40:8787/state.svg -o state.svg          # dark
curl -s 'http://10.10.10.40:8787/state.svg?theme=light' -o l.svg  # light
```

## Configuration

See [`.env.example`](.env.example) for all options:

| Variable | Default | Description |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | — | Telegram Bot API token from `@BotFather` |
| `TELEGRAM_CHAT_ID` | — | Target Telegram chat / group / channel ID |
| `DISCORD_WEBHOOK_URL` | — | Discord incoming webhook URL |
| `SLACK_WEBHOOK_URL` | — | Slack incoming webhook URL |
| `BOT_LANG` | `en` | Message language (`en` or `ko`) |
| `TZ` | `UTC` | IANA timezone (e.g. `Asia/Seoul`, `America/New_York`) |
| `TZ_OFFSET` | — | Numeric UTC offset in hours (e.g. `+9`, `-5`) if `TZ` is unset |
| `DAILY_HOUR` | `9` | Local hour (`0–23`) for daily summary |
| `POLL_INTERVAL_MIN` | `30` | Minutes between polls — keep in sync with `agy-usage-poll.timer`; the dashboard shows the next sync from this |
| `WEB_HOST` | `127.0.0.1` | Web dashboard bind address (`0.0.0.0` for LAN) |
| `WEB_PORT` | `8787` | Web dashboard port |
| `WEB_BASIC_AUTH` | — | Optional `user:password` HTTP Basic Auth |

## Architecture

```text
 Linux host / Proxmox CT
 ┌──────────────────────────────────────────────────────────────────────┐
 │ agy-usage-poll.timer (30 min)  ──▶ /opt/agy-usage-bot/bot.py         │
 │   └ --poll-accounts: iterates /var/lib/agy-usage-bot/accounts/*/     │
 │     with isolated HOME + XDG_CONFIG_HOME (reads id_token_email)      │
 │     └ agy --log-file /dev/null usage --json ──▶ Telegram/Discord/Slack│
 │                                                                      │
 │ agy-usage-remind.timer (5 min) ──▶ /opt/agy-usage-bot/bot.py         │
 │   └ --check-reminders (scans all accounts in state.json)             │
 │                                                                      │
 │ Credentials (mode 0700/0600, owned by agybot):                       │
 │   • /var/lib/agy-usage-bot/accounts/<email>/.gemini/.../oauth-token  │
 │   • /etc/agy-usage-bot/config.env                                    │
 └──────────────────────────────────────────────────────────────────────┘
```

## Web Dashboard Development

`web.py` serves pre-built static assets from `web-dist/` (or `web/dist/`) and falls back to an inline HTML dashboard when no bundle is present. To build the React + Vite UI before running `./install.sh` or `./deploy.sh ct`:

```bash
cd web
bun install
bun run build
```

For local hot-reload against a running `web.py` instance:

```bash
VITE_API_TARGET=http://127.0.0.1:8787 bun run dev
```

## Observability & Docker

- **Prometheus `/metrics`**: Scrapable text exposition endpoint (`agy_up`, `agy_accounts_total`, `agy_quota_remaining_ratio`, `agy_quota_disabled`, `agy_quota_reset_timestamp_seconds`, `agy_quota_burn_rate_pct_per_hour`, `agy_account_fail_streak`, `agy_account_last_seen_timestamp_seconds`). Respects `WEB_BASIC_AUTH` when configured.
- **Health & Readiness**: `GET /healthz` returns aggregate freshness metadata (`stale`, `accounts`, `accounts_error`, `last_seen_age_secs`); `GET /readyz` returns `503` when the snapshot is stale or all accounts are in error state.
- **Docker**: Build and run the dashboard with `docker compose up -d` using the included [`Dockerfile`](Dockerfile) and [`compose.yml`](compose.yml).
- **Security**: See [`SECURITY.md`](SECURITY.md) for credential isolation, redaction, and hardening details.

## Tests

```bash
python3 -m unittest discover -s tests -v
cd web && bun test && bunx tsc --noEmit
```

## License

[MIT](LICENSE)
