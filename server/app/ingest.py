"""One way into the comment queue for every integration (Discord, YouTube import, paste/CSV, webhook).

Every item gets the same treatment as a drop-box comment: invisible/control characters stripped, the name
cleaned to an overlay-safe handle, length limits, OpenAI moderation (fails closed), the creator's pending cap,
and it lands as `pending` with its `source` (and its likes, when the source has them). External ids (Discord user
ids, YouTube channel / comment ids, webhook item ids) are only ever stored as keyed hashes.
"""
from __future__ import annotations

import hashlib
import hmac
import html
import logging
import re
import sqlite3
from dataclasses import dataclass, field

from fastapi import HTTPException

from . import community, config, db, engine, plans
from .db import now

log = logging.getLogger("slopchat.ingest")

SOURCES = plans.INTEGRATIONS
SOURCE_LABELS = {"dropbox": "drop box", "discord": "Discord", "youtube": "YouTube import", "paste": "paste / CSV",
                 "webhook": "webhook"}
NAME_MAX, TEXT_MAX = community.NAME_MAX, community.TEXT_MAX
MODERATION_BATCH = 100
# Paste/CSV has no external ids, so the same lines pasted twice would be queued (and woven into a chat) twice: a
# line whose (name, text) this creator already has from the last DEDUPE_WINDOW_S, from any source, is a duplicate.
DEDUPE_SOURCES = ("paste",)
DEDUPE_WINDOW_S = 30 * 86400
_TAG = re.compile(r"<[^>]{0,500}>")


def keyed_hash(kind: str, value: str) -> str:
    """HMAC(APP_SECRET) of an external id: stable for bans / dedupe / rate limits, useless to anyone else."""
    return hmac.new(config.get().app_secret, f"{kind}:{value}".encode(), hashlib.sha256).hexdigest()[:32]


def strip_html(s: str) -> str:
    return html.unescape(_TAG.sub(" ", s or ""))


def clean_name(raw: str | None) -> str:
    raw = engine.clean_text(raw or "", 80).lstrip("@")
    return engine.viewer_name(raw) if raw.strip() else "viewer"


def clean_text(raw: str | None) -> str:
    """Whitespace-collapsed text; returns "" for empty. Callers check the length *before* cutting."""
    s = engine.clean_text(raw or "", 4000)
    return re.sub(r"\s+", " ", s).strip()


def require_plan(user: sqlite3.Row, source: str) -> plans.Plan:
    plan = plans.for_user(user)
    if not plan.allows_integration(source):
        raise HTTPException(403, f"The {SOURCE_LABELS.get(source, source)} integration needs a pack of minutes.")
    return plan


def own_post(user_id: int, post_id: int | None, require_open: bool) -> None:
    if post_id is None:
        return
    post = db.one("SELECT * FROM posts WHERE id=? AND user_id=? AND deleted_at IS NULL", (post_id, user_id))
    if not post:
        raise HTTPException(404, "That post doesn't exist.")
    if require_open and not post["open"]:
        raise HTTPException(403, "Comments on that post are closed.")


@dataclass
class Item:
    name: str | None
    text: str | None
    post_id: int | None = None
    author_hash: str | None = None   # keyed hash of the person (bans)
    ext_hash: str | None = None      # keyed hash of the external item id (dedupe across imports)
    likes: int | None = None         # likes where it came from (YouTube, a paste's likes column); None = not known


@dataclass
class Result:
    received: int = 0
    imported: int = 0
    flagged: int = 0
    duplicates: int = 0
    skipped: int = 0
    reasons: dict = field(default_factory=dict)
    ids: list = field(default_factory=list)

    def skip(self, reason: str, n: int = 1) -> None:
        if n:
            self.skipped += n
            self.reasons[reason] = self.reasons.get(reason, 0) + n

    def public(self) -> dict:
        return {"received": self.received, "imported": self.imported, "flagged": self.flagged,
                "duplicates": self.duplicates, "skipped": self.skipped, "skip_reasons": self.reasons}


def banned_authors(user_id: int, hashes: set[str]) -> set[str]:
    hashes = {h for h in hashes if h}
    if not hashes:
        return set()
    marks = ",".join("?" * len(hashes))
    return {r["author_hash"] for r in db.all_(
        f"SELECT author_hash FROM author_bans WHERE user_id=? AND author_hash IN ({marks})", (user_id, *hashes))}


def _seen(user_id: int, hashes: list[str]) -> set[str]:
    out: set[str] = set()
    hashes = [h for h in hashes if h]
    for i in range(0, len(hashes), 500):
        part = hashes[i:i + 500]
        marks = ",".join("?" * len(part))
        out |= {r["h"] for r in db.all_(f"SELECT h FROM ext_seen WHERE user_id=? AND h IN ({marks})",
                                        (user_id, *part))}
    return out


def _recent_lines(user_id: int, since: int) -> set[tuple[str, str]]:
    """(name, text), lower-cased, of this creator's comments created since `since` (any source, any status)."""
    return {(r["name"].lower(), r["text"].lower()) for r in db.all_(
        "SELECT name, text FROM comments WHERE user_id=? AND created_at>=?", (user_id, since))}


def moderate_flags(texts: list[str]) -> list[str]:
    """Moderation for a batch, 100 at a time: per text "ok", "game" (game talk, queued with engine.GAME_TALK_NOTE)
    or "flagged" (refused). Raises 503 when moderation is unreachable (fail closed)."""
    flags: list[str] = []
    try:
        for i in range(0, len(texts), MODERATION_BATCH):
            flags += engine.moderate_comments(texts[i:i + MODERATION_BATCH])
    except Exception as e:
        log.error("moderation unavailable: %s", type(e).__name__)
        raise HTTPException(503, "Couldn't check those messages right now, try again shortly.")
    if len(flags) != len(texts):
        raise HTTPException(503, "Couldn't check those messages right now, try again shortly.")
    return flags


def add(user_id: int, items: list[Item], source: str) -> Result:
    """Clean -> dedupe -> ban check -> moderate -> insert as pending. Per-item problems are counted, not raised;
    moderation being unreachable raises 503 and stores nothing."""
    assert source in SOURCES
    res = Result(received=len(items))
    ready: list[tuple[Item, str, str]] = []
    relikes: list[tuple[int, int, str]] = []  # comments already here: a re-import refreshes their likes
    seen_in_batch: set[str] = set()
    already = _seen(user_id, [i.ext_hash for i in items if i.ext_hash])
    lines = _recent_lines(user_id, now() - DEDUPE_WINDOW_S) if source in DEDUPE_SOURCES else None
    banned = banned_authors(user_id, {i.author_hash for i in items if i.author_hash})
    for it in items:
        text = clean_text(strip_html(it.text) if source == "youtube" else it.text)
        if not text:
            res.skip("empty"); continue
        if len(text) > TEXT_MAX:
            res.skip("too_long"); continue
        if it.ext_hash and (it.ext_hash in already or it.ext_hash in seen_in_batch):
            if it.likes is not None and it.ext_hash in already:
                relikes.append((it.likes, user_id, it.ext_hash))
            res.duplicates += 1; continue
        if it.author_hash and it.author_hash in banned:
            res.skip("blocked_author"); continue
        name = clean_name(it.name)
        if lines is not None:
            key = (name.lower(), text.lower())
            if key in lines:
                res.duplicates += 1; continue
            lines.add(key)  # the same line twice in one paste counts once too
        if it.ext_hash:
            seen_in_batch.add(it.ext_hash)
        ready.append((it, name, text))
    if relikes:
        with db.tx() as c:
            c.executemany("UPDATE comments SET likes=? WHERE user_id=? AND ext_hash=?", relikes)
    if not ready:
        return res
    flags = moderate_flags([f"{name}: {text}" for _, name, text in ready])
    t = now()
    with db.tx() as c:
        pending = c.execute("SELECT COUNT(*) FROM comments WHERE user_id=? AND status='pending'",
                            (user_id,)).fetchone()[0]
        for (it, name, text), verdict in zip(ready, flags):
            flagged = verdict == "flagged"
            if not flagged and pending >= community.PENDING_CAP:
                res.skip("queue_full")  # not remembered: it can come in with a later import
                continue
            if it.ext_hash:  # remembered even when flagged, so a re-import doesn't re-moderate (or re-add) it
                c.execute("INSERT OR IGNORE INTO ext_seen(user_id, h, created_at) VALUES(?,?,?)",
                          (user_id, it.ext_hash, t))
            if flagged:
                res.flagged += 1
                continue
            note = engine.GAME_TALK_NOTE if verdict == "game" else None
            cid = c.execute("INSERT INTO comments(user_id, post_id, name, text, status, source, author_hash, "
                            "created_at, mod_note, likes, ext_hash) VALUES(?,?,?,?, 'pending', ?,?,?,?,?,?)",
                            (user_id, it.post_id, name, text, source, it.author_hash, t, note, it.likes,
                             it.ext_hash)).lastrowid
            res.ids.append(cid)
            res.imported += 1
            pending += 1
    return res
