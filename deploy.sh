#!/usr/bin/env bash
# Idempotent remote deploy for agy-usage-bot onto a Proxmox CT or SSH host.
# Everything runs inside the target host (no local timer, no local push script).
#
#   CT_EXEC='ssh pve pct exec 105 -- bash -s' ENV_FILE=./config.env ./deploy.sh ct
#   CT_EXEC='ssh root@10.0.0.5 bash -s'       ENV_FILE=./config.env ./deploy.sh ct
#
# Env:
#   CT_EXEC     (required) command that runs a ROOT shell script read from stdin on the target
#   ENV_FILE    config env file to install on the target (default ../secrets/telegram.env)
#
# Steps:  ct | test | status | all (= ct test)
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STEP="${1:-all}"
ENV_FILE="${ENV_FILE:-$HERE/../secrets/telegram.env}"
AGY_USER="${AGY_USER:-agybot}"

die() { echo "deploy: $*" >&2; exit 1; }
need() { [ -n "${!1:-}" ] || die "$1 is required (see header of deploy.sh)"; }
ct() { bash -c "$CT_EXEC"; }   # reads script from stdin

step_ct() {
  need CT_EXEC
  [ -f "$ENV_FILE" ] || die "config env file not found: $ENV_FILE"
  if ! grep -qE '^(TELEGRAM_BOT_TOKEN|DISCORD_WEBHOOK_URL|SLACK_WEBHOOK_URL)=.' "$ENV_FILE"; then
    die "$ENV_FILE must define at least one notifier (TELEGRAM_BOT_TOKEN, DISCORD_WEBHOOK_URL, or SLACK_WEBHOOK_URL)"
  fi
  local b64bot b64acc b64web b64env b64dist=""
  b64bot="$(base64 -w0 "$HERE/bot.py")"
  b64acc="$(base64 -w0 "$HERE/agy-accounts.py")"
  b64web="$(base64 -w0 "$HERE/web.py")"
  b64env="$(base64 -w0 "$ENV_FILE")"
  if [ -f "$HERE/web/dist/index.html" ]; then
    b64dist="$(tar -C "$HERE/web/dist" -czf - . | base64 -w0)"
  fi
  ct <<EOF
set -eu
command -v python3 >/dev/null || { echo "python3 missing on target" >&2; exit 1; }
command -v /usr/local/bin/agy >/dev/null || { echo "/usr/local/bin/agy missing on target" >&2; exit 1; }
id $AGY_USER >/dev/null 2>&1 || useradd -m -s /bin/bash $AGY_USER
if getent shadow $AGY_USER | cut -d: -f2 | grep -q '^!'; then usermod -p '*' $AGY_USER; fi

# bot code & wrappers (root-owned)
install -d -m 755 -o root -g root /opt/agy-usage-bot
echo '$b64bot' | base64 -d > /opt/agy-usage-bot/bot.py.new
chmod 755 /opt/agy-usage-bot/bot.py.new; chown root:root /opt/agy-usage-bot/bot.py.new
mv -f /opt/agy-usage-bot/bot.py.new /opt/agy-usage-bot/bot.py

umask 022
cat > /opt/agy-usage-bot/poll.sh.new <<'POLL'
#!/usr/bin/env bash
set -euo pipefail
exec /opt/agy-usage-bot/bot.py --poll-accounts "\$@"
POLL
chmod 755 /opt/agy-usage-bot/poll.sh.new; chown root:root /opt/agy-usage-bot/poll.sh.new
mv -f /opt/agy-usage-bot/poll.sh.new /opt/agy-usage-bot/poll.sh

echo '$b64acc' | base64 -d > /opt/agy-usage-bot/agy-accounts.new
chmod 755 /opt/agy-usage-bot/agy-accounts.new; chown root:root /opt/agy-usage-bot/agy-accounts.new
mv -f /opt/agy-usage-bot/agy-accounts.new /opt/agy-usage-bot/agy-accounts

echo '$b64web' | base64 -d > /opt/agy-usage-bot/web.py.new
chmod 755 /opt/agy-usage-bot/web.py.new; chown root:root /opt/agy-usage-bot/web.py.new
mv -f /opt/agy-usage-bot/web.py.new /opt/agy-usage-bot/web.py

if [ -n '$b64dist' ]; then
  rm -rf /opt/agy-usage-bot/web-dist.new
  mkdir -p /opt/agy-usage-bot/web-dist.new
  echo '$b64dist' | base64 -d | tar -C /opt/agy-usage-bot/web-dist.new -xzf -
  chown -R root:root /opt/agy-usage-bot/web-dist.new
  chmod -R a+rX /opt/agy-usage-bot/web-dist.new
  rm -rf /opt/agy-usage-bot/web-dist.old
  [ -d /opt/agy-usage-bot/web-dist ] && mv /opt/agy-usage-bot/web-dist /opt/agy-usage-bot/web-dist.old || true
  mv /opt/agy-usage-bot/web-dist.new /opt/agy-usage-bot/web-dist
  rm -rf /opt/agy-usage-bot/web-dist.old
fi

# secrets + state + isolated accounts directory
install -d -m 750 -o root -g $AGY_USER /etc/agy-usage-bot
umask 077
echo '$b64env' | base64 -d > /etc/agy-usage-bot/config.env.new
chown $AGY_USER:$AGY_USER /etc/agy-usage-bot/config.env.new; chmod 600 /etc/agy-usage-bot/config.env.new
mv -f /etc/agy-usage-bot/config.env.new /etc/agy-usage-bot/config.env
rm -f /etc/agy-usage-bot/telegram.env
install -d -m 750 -o $AGY_USER -g $AGY_USER /var/lib/agy-usage-bot
install -d -m 700 -o $AGY_USER -g $AGY_USER /var/lib/agy-usage-bot/accounts

# One-time migration: copy existing legacy /home/agybot token into accounts/ if accounts/ is empty
runuser -u $AGY_USER -- python3 - <<'MIGRATE'
import json, os, re, shutil
accs = "/var/lib/agy-usage-bot/accounts"
home = os.path.expanduser("~")
tok_rel = os.path.join(".gemini", "antigravity-cli", "antigravity-oauth-token")
scope_rel = os.path.join(".config", "antigravity", "credential-user-scope")
existing = [n for n in os.listdir(accs) if not n.startswith(".") and os.path.isfile(os.path.join(accs, n, tok_rel))]
src_tok = os.path.join(home, tok_rel)
if not existing and os.path.isfile(src_tok):
    email = "default"
    try:
        d = json.load(open(src_tok))
        if isinstance(d, dict) and d.get("id_token_email"):
            email = str(d["id_token_email"]).strip().lower()
    except Exception:
        pass
    slug = re.sub(r"[^a-zA-Z0-9._@-]+", "_", email).strip("._") or "default"
    dest = os.path.join(accs, slug)
    os.makedirs(os.path.join(dest, ".gemini", "antigravity-cli"), mode=0o700, exist_ok=True)
    os.makedirs(os.path.join(dest, ".config", "antigravity"), mode=0o700, exist_ok=True)
    os.chmod(dest, 0o700)
    shutil.copy2(src_tok, os.path.join(dest, tok_rel))
    os.chmod(os.path.join(dest, tok_rel), 0o600)
    src_scope = os.path.join(home, scope_rel)
    if os.path.isfile(src_scope):
        shutil.copy2(src_scope, os.path.join(dest, scope_rel))
        os.chmod(os.path.join(dest, scope_rel), 0o600)
    print("deploy: migrated existing account ->", email)
MIGRATE

# systemd units (standalone multi-account polling + 5-min pre-reset reminder)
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
echo "deploy: installed multi-account bot.py, web.py, poll.sh, agy-accounts, config.env, timers & web service"
EOF
}

step_test() {
  need CT_EXEC
  echo "test: standalone multi-account poll on target"
  echo "runuser -u $AGY_USER -- /opt/agy-usage-bot/poll.sh" | ct \
    || die "test: poll failed on target"
  echo "test: ok"
}

step_status() {
  need CT_EXEC
  ct <<EOF
runuser -u $AGY_USER -- /opt/agy-usage-bot/agy-accounts list || true
systemctl list-timers agy-usage-poll.timer agy-usage-remind.timer --no-pager || true
systemctl status agy-usage-poll.service agy-usage-remind.service agy-usage-web.service --no-pager -n 10 || true
EOF
}

case "$STEP" in
  ct) step_ct ;;
  test) step_test ;;
  status) step_status ;;
  all) step_ct; step_test ;;
  *) die "unknown step '$STEP' (ct|test|status|all)" ;;
esac
