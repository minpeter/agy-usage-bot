# Security Policy

## Security Model

- **Credential isolation**: Each Google Antigravity account runs with an isolated `HOME` and `XDG_CONFIG_HOME` under `/var/lib/agy-usage-bot/accounts/` (`0700` directories, `0600` token files). Only `id_token_email` is read for display; OAuth tokens are never serialized into `state.json`, `/api/usage`, `/metrics`, or `/state.svg`.
- **Secret redaction**: Bot tokens, webhook URLs, and `WEB_BASIC_AUTH` credentials are registered in memory and redacted (`***`) from stderr logs, stored `last_error` messages, and outbound notifications.
- **Web dashboard protections**:
  - Binds to `127.0.0.1` by default (`WEB_HOST=0.0.0.0` is opt-in).
  - Optional HTTP Basic Auth (`WEB_BASIC_AUTH=user:pass`) using constant-time `hmac.compare_digest` protects `/`, `/api/usage`, `/state.svg`, `/metrics`, and `POST /api/refresh`.
  - Cross-site `POST /api/refresh` requests are blocked via `Sec-Fetch-Site` and `Origin`/`Host` validation, with a 60-second cooldown.
  - Static asset serving resolves symlinks with `os.path.realpath` and rejects directory traversal (`403`).
- **Systemd hardening**: Installed units run as an unprivileged service user with `NoNewPrivileges=true`, `PrivateTmp=true`, `ProtectSystem=strict`, and write access scoped to `/var/lib/agy-usage-bot`.

## Reporting a Vulnerability

Please report security issues privately via GitHub Security Advisories on [minpeter/agy-usage-bot](https://github.com/minpeter/agy-usage-bot/security/advisories/new) instead of opening a public issue.
