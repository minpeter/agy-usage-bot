# Changelog

All notable changes to `agy-usage-bot` are documented in this file.

## [1.1.0] - 2026-12-04

### Added
- Prometheus `/metrics` endpoint (`agy_up`, `agy_accounts_total`, `agy_quota_remaining_ratio`, `agy_quota_disabled`, `agy_quota_reset_timestamp_seconds`, `agy_quota_burn_rate_pct_per_hour`, `agy_account_fail_streak`, `agy_account_last_seen_timestamp_seconds`).
- Freshness metadata on `/healthz` (`stale`, `accounts`, `accounts_error`, `last_seen`, `last_seen_age_secs`) and `/readyz` readiness probe (`503` when stale or all accounts erroring).
- Redacted `last_error` and `last_error_at` persisted in `state.json` and surfaced in the dashboard and account detail dialog.
- `Dockerfile`, `compose.yml`, automated tag release workflow (`web-dist.tar.gz`), `install.sh` prebuilt `web-dist` release download fallback, `SECURITY.md`, Dependabot, and `ruff` + `shellcheck` in CI.
- Systemd unit sandboxing (`NoNewPrivileges`, `PrivateTmp`, `ProtectSystem=strict`, `ReadWritePaths`, `MemoryMax`) in `deploy.sh` and `install.sh`.

### Fixed
- Centrally redact registered secrets in `send_notifications()`.
- Guard `_http_post_json()` against non-dict JSON error responses and null `parameters` on HTTP 429.
- Support `HEAD` requests in `web.py`, deduplicate `Cache-Control` headers on `/state.svg`, fix singular `"1 account"` label, and honor `tz_offset_min` when `tz_iana` is `None`.
- Repaint the browser tab favicon to empty when all accounts are exhausted.

## [1.0.0] - 2026-12-03

- Initial public release with multi-account polling, Telegram/Discord/Slack notifications, 1-hour pre-reset reminders, and React + Geist LAN web dashboard.
