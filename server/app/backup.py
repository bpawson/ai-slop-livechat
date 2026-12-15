"""Nightly SQLite backups, kept on the data volume and (optionally) copied off-site.

- Online and consistent: sqlite3's backup API copies the live database page by page while the app keeps running
  (WAL readers and writers are fine), then the copy is integrity-checked and gzipped.
- Layout: BACKUP_DIR (default DATA_DIR/backups)/daily/app-YYYY-MM-DD.db.gz and weekly/app-YYYY-Www.db.gz;
  BACKUP_KEEP_DAILY (7) + BACKUP_KEEP_WEEKLY (4) are kept, older ones deleted.
- Off-site: when all of BACKUP_S3_ENDPOINT / _BUCKET / _ACCESS_KEY_ID / _SECRET_ACCESS_KEY are set, each new file is
  PUT to S3-compatible storage (Cloudflare R2, Backblaze B2, AWS S3, MinIO) under BACKUP_S3_PREFIX, and the remote
  copy of every file that rotates out locally is deleted, so both sides keep the same set.
  The S3 client is ~60 lines of AWS Signature V4 over httpx (already a dependency) instead of boto3: boto3 +
  botocore add ~25 MB and several packages to the image for two HTTP calls (PUT, DELETE) plus GET for restores.
- Job files (frames, audio, chats) are not backed up: they are temporary by design (30-day retention).
- Restore: server/scripts/restore_backup.py (see deploy/DEPLOY.md, "Backups and restore").
"""
from __future__ import annotations

import datetime as dt
import gzip
import hashlib
import hmac
import logging
import shutil
import sqlite3
from pathlib import Path
from urllib.parse import quote, urlsplit

import httpx

from . import config, db

log = logging.getLogger("slopchat.backup")

DAILY, WEEKLY = "daily", "weekly"


class BackupError(RuntimeError):
    pass


# ---------- naming + rotation ----------

def daily_name(d: dt.date) -> str:
    return f"app-{d.isoformat()}.db.gz"


def weekly_name(d: dt.date) -> str:
    y, w, _ = d.isocalendar()
    return f"app-{y}-W{w:02d}.db.gz"


def list_backups(root: Path | None = None) -> dict[str, list[Path]]:
    root = root or config.get().backup_dir
    return {kind: sorted((root / kind).glob("app-*.db.gz")) for kind in (DAILY, WEEKLY)}


def rotate(folder: Path, keep: int) -> list[Path]:
    """Delete all but the newest `keep` backups in folder (names sort chronologically). Returns what was deleted."""
    files = sorted(folder.glob("app-*.db.gz"))
    doomed = files[:-keep] if keep > 0 else files
    for p in doomed:
        p.unlink(missing_ok=True)
    return doomed


# ---------- snapshot ----------

def snapshot(dest: Path) -> int:
    """Consistent copy of the live database into `dest` (gzipped). Returns the compressed size in bytes."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    raw = dest.with_name(f".{dest.name}.tmp.db")
    part = dest.with_name(f".{dest.name}.part")
    try:
        src = db.connect()
        try:
            out = sqlite3.connect(raw)
            try:
                src.backup(out)
                check = out.execute("PRAGMA integrity_check").fetchone()[0]
                if check != "ok":
                    raise BackupError(f"backup copy failed its integrity check: {check[:200]}")
            finally:
                out.close()
        finally:
            src.close()
        with open(raw, "rb") as fin, gzip.open(part, "wb", compresslevel=6) as fout:
            shutil.copyfileobj(fin, fout, 1024 * 1024)
        part.replace(dest)
        return dest.stat().st_size
    finally:
        raw.unlink(missing_ok=True)
        part.unlink(missing_ok=True)


def run(today: dt.date | None = None) -> dict:
    """Make today's backup (replacing an earlier one from today), the week's backup if it has none, rotate, and copy
    off-site. Records the outcome in flags (shown in the admin panel). Raises BackupError / OSError on failure."""
    s = config.get()
    today = today or dt.datetime.now(dt.timezone.utc).date()
    root = s.backup_dir
    daily = root / DAILY / daily_name(today)
    try:
        size = snapshot(daily)
        new = [daily]
        weekly = root / WEEKLY / weekly_name(today)
        if s.backup_keep_weekly > 0 and not weekly.exists():
            weekly.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(daily, weekly)
            new.append(weekly)
        gone = rotate(root / DAILY, s.backup_keep_daily) + rotate(root / WEEKLY, s.backup_keep_weekly)
    except Exception as e:
        db.set_flag("backup_last_error", f"{db.now()}|{type(e).__name__}: {str(e)[:200]}")
        raise
    db.set_flag("backup_last_at", str(db.now()))
    db.set_flag("backup_last_size", str(size))
    db.set_flag("backup_last_file", daily.name)
    db.set_flag("backup_last_error", None)
    result = {"ok": True, "file": daily.name, "bytes": size, "weekly": len(new) > 1,
              "deleted": [p.name for p in gone], "offsite": None}
    if s.backup_s3_enabled:
        try:
            for p in new:
                put_object(remote_key(p), p.read_bytes())
            for p in gone:
                delete_object(remote_key(p))
        except Exception as e:
            db.set_flag("backup_offsite_error", f"{db.now()}|{type(e).__name__}: {str(e)[:200]}")
            result["offsite"] = "failed"
            raise BackupError(f"local backup OK, off-site copy failed: {type(e).__name__}: {str(e)[:200]}") from e
        db.set_flag("backup_offsite_at", str(db.now()))
        db.set_flag("backup_offsite_error", None)
        result["offsite"] = "ok"
    return result


def due(now: dt.datetime | None = None) -> bool:
    """Today's (UTC) backup is missing and it's past BACKUP_HOUR_UTC - or there has never been a backup."""
    s = config.get()
    now = now or dt.datetime.now(dt.timezone.utc)
    if not (s.backup_dir / DAILY).is_dir() or not any((s.backup_dir / DAILY).glob("app-*.db.gz")):
        return True
    if (s.backup_dir / DAILY / daily_name(now.date())).exists():
        return False
    return now.hour >= s.backup_hour_utc


def status() -> dict:
    s = config.get()
    files = list_backups()

    def _err(name: str):
        raw = db.flag(name)
        if not raw:
            return None
        at, _, msg = raw.partition("|")
        return {"at": int(at) if at.isdigit() else None, "error": msg}
    last_at = db.flag("backup_last_at")
    offsite_at = db.flag("backup_offsite_at")
    return {
        "enabled": s.backups_enabled, "hour_utc": s.backup_hour_utc,
        "keep": {"daily": s.backup_keep_daily, "weekly": s.backup_keep_weekly},
        "last_at": int(last_at) if last_at else None,
        "last_bytes": int(db.flag("backup_last_size") or 0) or None,
        "last_file": db.flag("backup_last_file"),
        "last_error": _err("backup_last_error"),
        "count": {k: len(v) for k, v in files.items()},
        "offsite": {"enabled": s.backup_s3_enabled, "last_at": int(offsite_at) if offsite_at else None,
                    "last_error": _err("backup_offsite_error")},
    }


# ---------- S3-compatible storage (AWS Signature V4) ----------

def remote_key(p: Path) -> str:
    prefix = config.get().backup_s3_prefix
    return f"{prefix}/{p.parent.name}/{p.name}" if prefix else f"{p.parent.name}/{p.name}"


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _hmac(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode(), hashlib.sha256).digest()


def sign_v4(method: str, url: str, headers: dict[str, str], payload_hash: str, access_key: str, secret_key: str,
            region: str, amz_date: str, service: str = "s3") -> str:
    """The Authorization header value for one request (headers must include host, x-amz-date, x-amz-content-sha256).
    The URL path must already be URI-encoded; the query string is canonicalised here."""
    parts = urlsplit(url)
    query = "&".join(sorted(
        f"{quote(k, safe='-_.~')}={quote(v, safe='-_.~')}"
        for k, _, v in (q.partition("=") for q in parts.query.split("&") if q)))
    names = sorted(k.lower() for k in headers)
    lower = {k.lower(): " ".join(str(v).strip().split()) for k, v in headers.items()}
    canonical = "\n".join([method, parts.path or "/", query, "".join(f"{n}:{lower[n]}\n" for n in names),
                           ";".join(names), payload_hash])
    day = amz_date[:8]
    scope = f"{day}/{region}/{service}/aws4_request"
    to_sign = "\n".join(["AWS4-HMAC-SHA256", amz_date, scope, _sha256(canonical.encode())])
    key = _hmac(_hmac(_hmac(_hmac(("AWS4" + secret_key).encode(), day), region), service), "aws4_request")
    signature = hmac.new(key, to_sign.encode(), hashlib.sha256).hexdigest()
    return f"AWS4-HMAC-SHA256 Credential={access_key}/{scope}, SignedHeaders={';'.join(names)}, Signature={signature}"


def _request(method: str, key: str, body: bytes = b"", client: httpx.Client | None = None,
             content_type: str | None = None) -> httpx.Response:
    s = config.get()
    url = f"{s.backup_s3_endpoint}/{quote(s.backup_s3_bucket, safe='')}/{quote(key, safe='/-_.~')}"
    amz_date = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    payload_hash = _sha256(body)
    headers = {"host": urlsplit(url).netloc, "x-amz-date": amz_date, "x-amz-content-sha256": payload_hash}
    if content_type:
        headers["content-type"] = content_type
    headers["authorization"] = sign_v4(method, url, headers, payload_hash, s.backup_s3_access_key_id,
                                       s.backup_s3_secret_access_key, s.backup_s3_region, amz_date)
    send = (client or httpx).request
    r = send(method, url, content=body if body else None, headers=headers, timeout=120)
    if r.status_code >= 300 and not (method == "DELETE" and r.status_code == 404):
        raise BackupError(f"{method} {key}: HTTP {r.status_code} {r.text[:200]}")
    return r


def put_object(key: str, data: bytes, client: httpx.Client | None = None) -> None:
    _request("PUT", key, data, client, "application/gzip")


def delete_object(key: str, client: httpx.Client | None = None) -> None:
    _request("DELETE", key, b"", client)


def get_object(key: str, client: httpx.Client | None = None) -> bytes:
    return _request("GET", key, b"", client).content
