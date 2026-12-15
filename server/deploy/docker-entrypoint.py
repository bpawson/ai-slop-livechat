#!/usr/bin/env python3
"""Container entrypoint (Dockerfile ENTRYPOINT).

Railway mounts volumes owned by root, so the container starts as root, makes DATA_DIR writable for the unprivileged
`slopchat` user (only entries that aren't already its own are touched, so a big volume costs one quick walk), drops
root for good, then execs the server - or whatever command was passed (e.g. `python scripts/preflight.py`).
"""
from __future__ import annotations

import os
import pwd
import sys
from pathlib import Path

APP_USER = "slopchat"


def server_argv() -> list[str]:
    # --no-proxy-headers: the app itself decides which forwarding headers to trust (TRUST_PROXY_HEADERS; on
    # Railway the edge's X-Real-IP). Letting uvicorn rewrite the client address too would double-trust them.
    return ["uvicorn", "app.main:app", "--host", os.environ.get("HOST", "0.0.0.0"),
            "--port", os.environ.get("PORT", "8000"), "--workers", "1", "--no-proxy-headers",
            "--no-server-header", "--timeout-graceful-shutdown", "20"]


def own_data_dir(uid: int, gid: int) -> None:
    data = Path(os.environ.get("DATA_DIR", "/data"))
    data.mkdir(parents=True, exist_ok=True)
    for root, dirs, files in os.walk(data):
        for name in [root, *(os.path.join(root, n) for n in dirs + files)]:
            try:
                st = os.lstat(name)
                if st.st_uid != uid:
                    os.lchown(name, uid, gid)
            except OSError:
                pass
    data.chmod(0o700)


def drop_root() -> None:
    pw = pwd.getpwnam(APP_USER)
    own_data_dir(pw.pw_uid, pw.pw_gid)
    os.setgroups([])
    os.setgid(pw.pw_gid)
    os.setuid(pw.pw_uid)
    os.environ["HOME"] = pw.pw_dir
    os.environ["USER"] = APP_USER


def main() -> None:
    argv = sys.argv[1:] or server_argv()
    if os.getuid() == 0:
        try:
            drop_root()
        except KeyError:
            print(f"entrypoint: no {APP_USER} user, running as root", file=sys.stderr)
    os.execvp(argv[0], argv)


if __name__ == "__main__":
    main()
