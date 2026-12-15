"""SQLite (WAL) with plain SQL. One short-lived connection per unit of work."""
from __future__ import annotations

import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from . import config

SCHEMA = Path(__file__).with_name("schema.sql")

# Columns added after first release: (table, column, definition). Applied when missing.
COLUMNS = [
    ("generations", "real_opts_json", "TEXT"),          # {"source": none|post|unused, "post_id":, "replay": bool}
    ("generations", "real_count", "INTEGER NOT NULL DEFAULT 0"),
    ("generations", "real_comment_ids_json", "TEXT"),
    ("generations", "plan_status", "TEXT"),            # the chat's memory plan: ok | repaired | fallback (see showrunner)
    ("creator_profiles", "handle_key", "TEXT"),        # look-alike skeleton, see community.handle_key()
    ("users", "stripe_state_at", "INTEGER"),           # Stripe event.created of the last applied plan/status change
    ("comments", "source", "TEXT NOT NULL DEFAULT 'dropbox'"),  # dropbox | discord | youtube | paste | webhook
    ("comments", "author_hash", "TEXT"),               # keyed hash of a Discord user / YouTube channel (bans, limits)
    ("comments", "mod_note", "TEXT"),                  # why moderation let a flagged comment through to the queue
    ("jobs", "attempts", "INTEGER NOT NULL DEFAULT 0"),         # analysis runs started (worker.MAX_ATTEMPTS)
    ("generations", "attempts", "INTEGER NOT NULL DEFAULT 0"),  # generation runs started (worker.MAX_ATTEMPTS)
    # an OpenAI outage the worker is waiting out (worker.outage_delay): retries so far, and when the next one starts
    ("jobs", "outage_retries", "INTEGER NOT NULL DEFAULT 0"),
    ("jobs", "retry_at", "INTEGER"),                            # epoch s; NULL = not waiting for OpenAI
    ("generations", "outage_retries", "INTEGER NOT NULL DEFAULT 0"),
    ("generations", "retry_at", "INTEGER"),
    ("comments", "likes", "INTEGER"),                  # likes where it came from (YouTube, a paste's likes column); NULL = none
    ("comments", "ext_hash", "TEXT"),                  # keyed hash of its external id: a re-import refreshes the likes
]
INDEXES = [
    "CREATE INDEX IF NOT EXISTS creator_profiles_key ON creator_profiles(handle_key)",
    "CREATE INDEX IF NOT EXISTS comments_author ON comments(user_id, author_hash)",
    "CREATE INDEX IF NOT EXISTS comments_ext ON comments(user_id, ext_hash)",
]


def now() -> int:
    return int(time.time())


def connect() -> sqlite3.Connection:
    s = config.get()
    s.data_dir.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(s.db_path, timeout=30, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=30000")
    return conn


def init() -> None:
    conn = connect()
    try:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.executescript(SCHEMA.read_text())
        for table, col, ddl in COLUMNS:
            have = {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}
            if col not in have:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {col} {ddl}")
        for ddl in INDEXES:
            conn.execute(ddl)
    finally:
        conn.close()


@contextmanager
def tx() -> Iterator[sqlite3.Connection]:
    """BEGIN IMMEDIATE transaction: serialises writers, so credit maths can't race."""
    conn = connect()
    try:
        conn.execute("BEGIN IMMEDIATE")
        try:
            yield conn
        except BaseException:
            conn.execute("ROLLBACK")
            raise
        else:
            conn.execute("COMMIT")
    finally:
        conn.close()


@contextmanager
def read() -> Iterator[sqlite3.Connection]:
    conn = connect()
    try:
        yield conn
    finally:
        conn.close()


def one(sql: str, args: tuple = ()) -> sqlite3.Row | None:
    with read() as c:
        return c.execute(sql, args).fetchone()


def all_(sql: str, args: tuple = ()) -> list[sqlite3.Row]:
    with read() as c:
        return c.execute(sql, args).fetchall()


def run(sql: str, args: tuple = ()) -> int:
    with tx() as c:
        cur = c.execute(sql, args)
        return cur.lastrowid


def flag(name: str) -> str | None:
    row = one("SELECT value FROM flags WHERE name=?", (name,))
    return row["value"] if row else None


def set_flag(name: str, value: str | None) -> None:
    with tx() as c:
        if value is None:
            c.execute("DELETE FROM flags WHERE name=?", (name,))
        else:
            c.execute("INSERT INTO flags(name, value) VALUES(?, ?) ON CONFLICT(name) DO UPDATE SET value=excluded.value",
                      (name, value))
