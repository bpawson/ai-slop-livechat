#!/usr/bin/env python3
"""List and restore AI Slop Livechat database backups (made nightly by the app, see app/backup.py).

Run it where the database lives, with the same environment as the app (DATA_DIR, BACKUP_DIR, BACKUP_S3_*):

    python scripts/restore_backup.py list
    python scripts/restore_backup.py restore latest            # newest daily backup (asks to confirm)
    python scripts/restore_backup.py restore app-2026-11-02.db.gz --yes
    python scripts/restore_backup.py fetch app-2026-11-02.db.gz # download from the off-site bucket first
    python scripts/restore_backup.py restore /path/to/file.db.gz

Restoring is online-safe: the backup is integrity-checked first, the current database is saved to
BACKUP_DIR/pre-restore/ (so a restore can itself be undone), then the backup is written into the live database
with SQLite's backup API. Pause generation in the owner panel first, and restart the service afterwards so the
job queue is rebuilt from the restored data. On Railway: `railway ssh`, then `cd /app/server && python
scripts/restore_backup.py restore latest`, then Restart the deployment. Full procedure: deploy/DEPLOY.md.
"""
from __future__ import annotations

import argparse
import datetime as dt
import gzip
import os
import sqlite3
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import backup, config, db  # noqa: E402


def human(n: int) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024
    return str(n)


def find(name: str) -> Path:
    root = config.get().backup_dir
    if name == "latest":
        files = backup.list_backups(root)
        pick = (files["daily"] or files["weekly"])
        if not pick:
            sys.exit(f"No backups in {root}. Use `fetch` to download one from the off-site bucket.")
        return pick[-1]
    p = Path(name)
    if p.is_file():
        return p
    for sub in ("daily", "weekly", "offsite", "pre-restore"):
        if (root / sub / name).is_file():
            return root / sub / name
    sys.exit(f"Backup {name!r} not found (looked in {root}/daily, weekly, offsite, pre-restore).")


def verify_copy(path: Path) -> Path:
    """Decompress to a temp file next to the database, integrity-check it, return the temp path."""
    s = config.get()
    s.data_dir.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".restore-", suffix=".db", dir=s.data_dir)
    os.close(fd)
    tmp_p = Path(tmp)
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rb") as fin, open(tmp_p, "wb") as fout:
        while chunk := fin.read(1024 * 1024):
            fout.write(chunk)
    conn = sqlite3.connect(tmp_p)
    try:
        check = conn.execute("PRAGMA integrity_check").fetchone()[0]
        if check != "ok":
            raise SystemExit(f"{path.name} is damaged ({check[:200]}); pick another backup.")
        if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'").fetchone():
            raise SystemExit(f"{path.name} isn't an AI Slop Livechat database (no users table).")
        users = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    finally:
        conn.close()
    print(f"  {path.name}: integrity ok, {users} accounts")
    return tmp_p


def restore(path: Path, yes: bool = False) -> Path | None:
    s = config.get()
    print(f"Restoring {path} into {s.db_path}")
    tmp = verify_copy(path)
    try:
        if not yes:
            answer = input("This replaces the current database (a safety copy is kept). Type 'restore' to go on: ")
            if answer.strip().lower() != "restore":
                print("Cancelled; nothing changed.")
                return None
        safety = None
        if s.db_path.exists():
            stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
            safety = s.backup_dir / "pre-restore" / f"pre-restore-{stamp}.db.gz"
            size = backup.snapshot(safety)
            print(f"  current database saved to {safety} ({human(size)})")
        src = sqlite3.connect(tmp)
        live = db.connect()
        try:
            src.backup(live)  # page-by-page copy into the live file; other connections see the new data
            check = live.execute("PRAGMA integrity_check").fetchone()[0]
            if check != "ok":
                raise SystemExit(f"restored database failed its integrity check ({check[:200]}); restore {safety}")
        finally:
            live.close()
            src.close()
        print("Done. Now restart the service (Railway: Deployments -> Restart; VPS: systemctl restart slopchat)\n"
              "so queued jobs are rebuilt from the restored data, then switch generation back on in the owner panel.")
        return safety
    finally:
        tmp.unlink(missing_ok=True)


def fetch(name: str) -> Path:
    s = config.get()
    if not s.backup_s3_enabled:
        sys.exit("Off-site storage isn't configured (BACKUP_S3_ENDPOINT, _BUCKET, _ACCESS_KEY_ID, _SECRET_ACCESS_KEY).")
    kind = "weekly" if "-W" in name else "daily"
    key = f"{s.backup_s3_prefix}/{kind}/{name}" if s.backup_s3_prefix else f"{kind}/{name}"
    data = backup.get_object(key)
    out = s.backup_dir / "offsite" / name
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    print(f"Downloaded {key} -> {out} ({human(len(data))}). Restore it with: restore {name}")
    return out


def list_all() -> None:
    s = config.get()
    print(f"Backups in {s.backup_dir}:")
    for kind, files in backup.list_backups().items():
        print(f"  {kind}:")
        for p in reversed(files):
            st = p.stat()
            when = dt.datetime.fromtimestamp(st.st_mtime, dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
            print(f"    {p.name:28} {human(st.st_size):>9}  made {when}")
        if not files:
            print("    (none)")
    pre = sorted((s.backup_dir / "pre-restore").glob("*.db.gz"))
    if pre:
        print("  pre-restore safety copies: " + ", ".join(p.name for p in pre[-3:]))
    if s.backup_s3_enabled:
        print(f"  off-site: {s.backup_s3_endpoint} bucket {s.backup_s3_bucket}, prefix {s.backup_s3_prefix or '-'}"
              " (use `fetch <name>` to download one)")


def as_app_user() -> None:
    """`railway ssh` / `docker exec` give a root shell: write files as the app's user so it can still use them."""
    if os.name != "posix" or os.getuid() != 0:
        return
    try:
        import pwd
        pw = pwd.getpwnam("slopchat")
    except (ImportError, KeyError):
        return
    os.setgroups([])
    os.setgid(pw.pw_gid)
    os.setuid(pw.pw_uid)


def main(argv: list[str] | None = None) -> int:
    as_app_user()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    r = sub.add_parser("restore")
    r.add_argument("backup", help="latest | a file name from `list` | a path")
    r.add_argument("--yes", action="store_true", help="don't ask for confirmation")
    f = sub.add_parser("fetch")
    f.add_argument("name", help="e.g. app-2026-11-02.db.gz or app-2026-W45.db.gz")
    args = ap.parse_args(argv)
    if args.cmd == "list":
        list_all()
    elif args.cmd == "restore":
        restore(find(args.backup), yes=args.yes)
    else:
        fetch(args.name)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
