#!/usr/bin/env python3
"""Manage isolated AGY accounts under /var/lib/agy-usage-bot/accounts."""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

ACCOUNTS_DIR = os.environ.get("AGY_ACCOUNTS_DIR", "/var/lib/agy-usage-bot/accounts")
AGY_BIN = os.environ.get("AGY_BIN", "/usr/local/bin/agy")
TOKEN_REL = os.path.join(".gemini", "antigravity-cli", "antigravity-oauth-token")
SCOPE_REL = os.path.join(".config", "antigravity", "credential-user-scope")


def read_email(account_dir):
    try:
        with open(os.path.join(account_dir, TOKEN_REL)) as f:
            data = json.load(f)
        if isinstance(data, dict) and data.get("id_token_email"):
            return str(data["id_token_email"]).strip().lower()
    except (OSError, ValueError):
        pass
    return None


def atomic_install(src, dst, mode=0o600):
    os.makedirs(os.path.dirname(dst), mode=0o700, exist_ok=True)
    tmp = dst + ".new"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    try:
        with os.fdopen(fd, "wb") as out_f, open(src, "rb") as in_f:
            shutil.copyfileobj(in_f, out_f)
        os.chmod(tmp, mode)
        os.replace(tmp, dst)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def slugify(email):
    s = re.sub(r"[^a-zA-Z0-9._@-]+", "_", email.strip().lower()).strip("._")
    return s or "account"


def cmd_list():
    if not os.path.isdir(ACCOUNTS_DIR):
        print("(no accounts)")
        return 0
    rows = []
    for name in sorted(os.listdir(ACCOUNTS_DIR)):
        if name.startswith("."):
            continue
        full = os.path.join(ACCOUNTS_DIR, name)
        if os.path.isdir(full) and os.path.isfile(os.path.join(full, TOKEN_REL)):
            rows.append((read_email(full) or name, name))
    if not rows:
        print("(no accounts)")
        return 0
    for email, name in sorted(rows, key=lambda r: r[0].lower()):
        print("%s\t(%s)" % (email, name))
    return 0


def cmd_add():
    if not os.path.isfile(AGY_BIN) or not os.access(AGY_BIN, os.X_OK):
        print("error: agy binary not executable at %s" % AGY_BIN, file=sys.stderr)
        return 1
    os.makedirs(ACCOUNTS_DIR, mode=0o700, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix=".login-", dir=ACCOUNTS_DIR)
    os.chmod(tmp, 0o700)
    try:
        env = {
            k: v for k, v in os.environ.items()
            if k not in ("GEMINI_HOME",)
        }
        env["HOME"] = tmp
        env["XDG_CONFIG_HOME"] = os.path.join(tmp, ".config")
        env["AGY_ACP_FORCE_FILE_STORAGE"] = "1"
        env["AGY_CLI_DISABLE_AUTO_UPDATE"] = "true"
        env.setdefault("TERM", "xterm-256color")
        env.setdefault("SSH_CONNECTION", "127.0.0.1 1 127.0.0.1 22")
        print("Launching isolated agy login. Complete Google OAuth, then press Ctrl+D twice to exit.")
        subprocess.run([AGY_BIN, "--log-file", "/dev/null"], env=env, cwd=tmp)
        tok = os.path.join(tmp, TOKEN_REL)
        if not os.path.isfile(tok):
            print("error: login did not produce a token file", file=sys.stderr)
            return 1
        email = read_email(tmp)
        if not email:
            print("error: could not determine account email from token file", file=sys.stderr)
            return 1
        slug = slugify(email)
        dest = os.path.join(ACCOUNTS_DIR, slug)
        os.makedirs(dest, mode=0o700, exist_ok=True)
        os.chmod(dest, 0o700)
        atomic_install(tok, os.path.join(dest, TOKEN_REL), 0o600)
        scope = os.path.join(tmp, SCOPE_REL)
        if os.path.isfile(scope):
            atomic_install(scope, os.path.join(dest, SCOPE_REL), 0o600)
        print("Registered account: %s (%s)" % (email, dest))
        return 0
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def cmd_remove(target):
    if not os.path.isdir(ACCOUNTS_DIR):
        print("error: accounts dir not found", file=sys.stderr)
        return 1
    needle = target.strip().lower()
    for name in sorted(os.listdir(ACCOUNTS_DIR)):
        if name.startswith("."):
            continue
        full = os.path.join(ACCOUNTS_DIR, name)
        if not os.path.isdir(full):
            continue
        email = read_email(full) or name
        if name.lower() == needle or email.lower() == needle:
            shutil.rmtree(full)
            print("Removed account: %s (%s)" % (email, name))
            return 0
    print("error: account not found: %s" % target, file=sys.stderr)
    return 1


def main():
    args = sys.argv[1:]
    if not args or args[0] == "list":
        return cmd_list()
    if args[0] == "add":
        return cmd_add()
    if args[0] == "remove" and len(args) == 2:
        return cmd_remove(args[1])
    print("Usage: agy-accounts <list | add | remove <email-or-slug>>", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
