#!/usr/bin/env bash
# Direct installer for any Linux server / VPS / VM / Raspberry Pi (systemd).
#
#   sudo ./install.sh                    # uses ./config.env or creates /etc/agy-usage-bot/config.env
#   sudo ENV_FILE=/path/to/config.env ./install.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AGY_USER="${AGY_USER:-agybot}"
AGY_BIN="${AGY_BIN:-$(command -v agy || echo /usr/local/bin/agy)}"
ENV_FILE="${ENV_FILE:-}"

die() { echo "install: $*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "run as root (e.g. sudo ./install.sh)"
command -v python3 >/dev/null || die "python3 is required"
command -v systemctl >/dev/null || die "systemd is required"
[ -x "$AGY_BIN" ] || die "agy binary not found at $AGY_BIN (install Antigravity CLI first or set AGY_BIN=...)"

id "$AGY_USER" >/dev/null 2>&1 || useradd -m -s /bin/bash "$AGY_USER"
if ! runuser -u "$AGY_USER" -- test -x "$AGY_BIN"; then
  die "$AGY_USER cannot execute $AGY_BIN (install agy into /usr/local/bin/agy with mode 755)"
fi

# Install scripts (root-owned)
install -d -m 755 -o root -g root /opt/agy-usage-bot
install -m 755 -o root -g root "$HERE/bot.py" /opt/agy-usage-bot/bot.py
install -m 755 -o root -g root "$HERE/agy-accounts.py" /opt/agy-usage-bot/agy-accounts
install -m 755 -o root -g root "$HERE/web.py" /opt/agy-usage-bot/web.py
if [ -f "$HERE/web/dist/index.html" ]; then
  rm -rf /opt/agy-usage-bot/web-dist.new /opt/agy-usage-bot/web-dist.old
  cp -r "$HERE/web/dist" /opt/agy-usage-bot/web-dist.new
  chown -R root:root /opt/agy-usage-bot/web-dist.new
  chmod -R a+rX /opt/agy-usage-bot/web-dist.new
  if [ -d /opt/agy-usage-bot/web-dist ]; then mv /opt/agy-usage-bot/web-dist /opt/agy-usage-bot/web-dist.old; fi
  mv /opt/agy-usage-bot/web-dist.new /opt/agy-usage-bot/web-dist
  rm -rf /opt/agy-usage-bot/web-dist.old
elif { [ ! -f /opt/agy-usage-bot/web-dist/index.html ] || [ "${FETCH_WEB_DIST:-0}" = "1" ]; } && command -v curl >/dev/null 2>&1; then
  rm -rf /opt/agy-usage-bot/web-dist.new /opt/agy-usage-bot/web-dist.old
  mkdir -p /opt/agy-usage-bot/web-dist.new
  DL_TMP="$(mktemp -d)"
  REL_BASE="https://github.com/minpeter/agy-usage-bot/releases/latest/download"
  if curl -fsSL --max-time 30 "$REL_BASE/web-dist.tar.gz" -o "$DL_TMP/web-dist.tar.gz" \
      && curl -fsSL --max-time 15 "$REL_BASE/SHA256SUMS.txt" -o "$DL_TMP/SHA256SUMS.txt" \
      && (cd "$DL_TMP" && if command -v sha256sum >/dev/null 2>&1; then sha256sum -c SHA256SUMS.txt >/dev/null; else shasum -a 256 -c SHA256SUMS.txt >/dev/null; fi) \
      && tar -C /opt/agy-usage-bot/web-dist.new -xzf "$DL_TMP/web-dist.tar.gz" 2>/dev/null \
      && [ -f /opt/agy-usage-bot/web-dist.new/index.html ]; then
    chown -R root:root /opt/agy-usage-bot/web-dist.new
    chmod -R a+rX /opt/agy-usage-bot/web-dist.new
    if [ -d /opt/agy-usage-bot/web-dist ]; then mv /opt/agy-usage-bot/web-dist /opt/agy-usage-bot/web-dist.old; fi
    mv /opt/agy-usage-bot/web-dist.new /opt/agy-usage-bot/web-dist
    rm -rf /opt/agy-usage-bot/web-dist.old
  else
    rm -rf /opt/agy-usage-bot/web-dist.new
  fi
  rm -rf "$DL_TMP"
fi

cat > /opt/agy-usage-bot/poll.sh <<EOF
#!/usr/bin/env bash
set -euo pipefail
export AGY_BIN="$AGY_BIN"
exec /opt/agy-usage-bot/bot.py --poll-accounts "\$@"
EOF
chmod 755 /opt/agy-usage-bot/poll.sh
chown root:root /opt/agy-usage-bot/poll.sh

# Config + state + isolated accounts directory
install -d -m 750 -o root -g "$AGY_USER" /etc/agy-usage-bot
install -d -m 750 -o "$AGY_USER" -g "$AGY_USER" /var/lib/agy-usage-bot
install -d -m 700 -o "$AGY_USER" -g "$AGY_USER" /var/lib/agy-usage-bot/accounts

if [ -z "$ENV_FILE" ] && [ -f "$HERE/config.env" ]; then
  ENV_FILE="$HERE/config.env"
fi

if [ -n "$ENV_FILE" ]; then
  [ -f "$ENV_FILE" ] || die "ENV_FILE not found: $ENV_FILE"
  umask 077
  install -m 600 -o "$AGY_USER" -g "$AGY_USER" "$ENV_FILE" /etc/agy-usage-bot/config.env
  umask 022
elif [ ! -f /etc/agy-usage-bot/config.env ] && [ ! -f /etc/agy-usage-bot/telegram.env ]; then
  umask 077
  install -m 600 -o "$AGY_USER" -g "$AGY_USER" "$HERE/.env.example" /etc/agy-usage-bot/config.env
  umask 022
  echo "install: created template /etc/agy-usage-bot/config.env — edit it with your bot token/webhook!"
fi

# Systemd units
umask 022
cat > /etc/systemd/system/agy-usage-poll.service <<UNIT
[Unit]
Description=Poll Antigravity (agy) usage for all accounts and send notifications
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=$AGY_USER
ExecStart=/opt/agy-usage-bot/poll.sh
TimeoutStartSec=300
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/var/lib/agy-usage-bot
MemoryMax=512M
UNIT

cat > /etc/systemd/system/agy-usage-poll.timer <<UNIT
[Unit]
Description=Poll Antigravity usage every 30 minutes

[Timer]
OnBootSec=2min
OnCalendar=*:0/30
Persistent=true
RandomizedDelaySec=20

[Install]
WantedBy=timers.target
UNIT

cat > /etc/systemd/system/agy-usage-remind.service <<UNIT
[Unit]
Description=Check saved AGY usage state for 1-hour pre-reset reminders
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=$AGY_USER
ExecStart=/opt/agy-usage-bot/bot.py --check-reminders
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/var/lib/agy-usage-bot
MemoryMax=256M
UNIT

cat > /etc/systemd/system/agy-usage-remind.timer <<UNIT
[Unit]
Description=Check AGY reset reminders every 5 minutes

[Timer]
OnBootSec=1min
OnCalendar=*:0/5
AccuracySec=30s

[Install]
WantedBy=timers.target
UNIT

cat > /etc/systemd/system/agy-usage-web.service <<UNIT
[Unit]
Description=AGY usage web dashboard
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$AGY_USER
ExecStart=/opt/agy-usage-bot/web.py
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/var/lib/agy-usage-bot
MemoryMax=512M

[Install]
WantedBy=multi-user.target
UNIT

chmod 644 /etc/systemd/system/agy-usage-poll.{service,timer} /etc/systemd/system/agy-usage-remind.{service,timer} /etc/systemd/system/agy-usage-web.service
systemctl daemon-reload
systemctl enable --now agy-usage-poll.timer agy-usage-remind.timer agy-usage-web.service
systemctl restart agy-usage-web.service

echo "install: done!"
echo "Next steps:"
echo "  1. Edit /etc/agy-usage-bot/config.env (if not already configured)"
echo "  2. Add an account: sudo -u $AGY_USER /opt/agy-usage-bot/agy-accounts add"
echo "  3. Test:           sudo -u $AGY_USER /opt/agy-usage-bot/bot.py --test"
echo "  4. Force poll:     sudo -u $AGY_USER /opt/agy-usage-bot/poll.sh --force"
