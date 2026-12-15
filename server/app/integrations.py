"""Creator-side integration settings and the bulk importers (YouTube, paste/CSV) plus the public webhook.

Everything lands in the same comment queue as the drop box (see ingest.py), tagged with its `source`.
"""
from __future__ import annotations

import asyncio
import csv
import datetime as dt
import io
import json
import logging
import re
import secrets
import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from . import community, config, db, engine, ingest, plans, ratelimit, youtube
from .auth import current_user
from .db import now

log = logging.getLogger("slopchat.integrations")
creator_router = APIRouter(prefix="/api/creator", tags=["integrations"])
public_router = APIRouter(prefix="/api/integrations", tags=["integrations"])

LINK_CODE_TTL = 600
LINK_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # no I/L/O/0/1
PASTE_MAX_LINES = 500
PASTE_MAX_CHARS = 200_000
WEBHOOK_MAX_ITEMS = 50
WEBHOOK_MAX_BODY = 64 * 1024
WEBHOOK_TOKEN = re.compile(r"^slopwh_[A-Za-z0-9_-]{20,80}$")

ratelimit.LIMITS.update({
    "link_code_user": (20, 3600),
    "youtube_import_user": (10, 3600),
    "youtube_import_user_day": (30, 86400),
    "paste_user": (30, 3600),
    "webhook_ip": (240, 600),
    "webhook_bad_ip": (20, 600),
    "webhook_user": (120, 3600),
    "webhook_items_day": (2000, 86400),
})


# ---------- status ----------

def _discord_status(user_id: int) -> dict:
    s = config.get()
    row = db.one("SELECT * FROM discord_links WHERE user_id=?", (user_id,))
    out = {"configured": bool(s.discord_app_id and s.discord_public_key), "linked": row is not None}
    if row:
        gid = row["guild_id"]
        out.update({"guild_id_hint": f"…{gid[-4:]}", "label": row["label"],
                    "channel_name": row["channel_name"], "restrict_channel": bool(row["restrict_channel"]),
                    "linked_at": row["created_at"]})
    code = db.one("SELECT expires_at FROM link_codes WHERE user_id=? AND kind='discord' AND used_at IS NULL "
                  "AND expires_at>? ORDER BY expires_at DESC LIMIT 1", (user_id, now()))
    out["code_pending_until"] = code["expires_at"] if code else None
    return out


def _webhook_status(user_id: int) -> dict:
    row = db.one("SELECT * FROM webhook_tokens WHERE user_id=?", (user_id,))
    if not row:
        return {"active": False}
    return {"active": True, "hint": row["hint"], "created_at": row["created_at"], "last_used_at": row["last_used_at"]}


@creator_router.get("/integrations")
def status(user: sqlite3.Row = Depends(current_user)):
    plan = plans.for_user(user)
    s = config.get()
    by_source = {r["source"]: r["n"] for r in db.all_(
        "SELECT source, COUNT(*) n FROM comments WHERE user_id=? GROUP BY source", (user["id"],))}
    return {
        "allowed": {k: plan.allows_integration(k) for k in plans.INTEGRATIONS},
        "discord": _discord_status(user["id"]),
        "youtube": {"configured": bool(s.youtube_api_key), "available": youtube.available(),
                    "max_comments": youtube.MAX_COMMENTS},
        "paste": {"max_lines": PASTE_MAX_LINES},
        "webhook": _webhook_status(user["id"]),
        "blocked_authors": db.one("SELECT COUNT(*) n FROM author_bans WHERE user_id=?", (user["id"],))["n"],
        "comment_counts_by_source": {k: by_source.get(k, 0) for k in plans.INTEGRATIONS},
    }


# ---------- Discord (creator side) ----------

@creator_router.post("/integrations/discord/link-code")
def discord_link_code(user: sqlite3.Row = Depends(current_user)):
    ingest.require_plan(user, "discord")
    s = config.get()
    if not (s.discord_app_id and s.discord_public_key):
        raise HTTPException(503, "Discord isn't available yet.")
    ratelimit.hit("link_code_user", str(user["id"]))
    if not community.own_profile(user["id"]):
        raise HTTPException(409, "Set up your drop page first (Drop page tab), then link Discord.")
    code = "".join(secrets.choice(LINK_CODE_ALPHABET) for _ in range(8))
    t = now()
    with db.tx() as c:  # only the newest code works
        c.execute("DELETE FROM link_codes WHERE user_id=? AND kind='discord' AND used_at IS NULL", (user["id"],))
        c.execute("INSERT INTO link_codes(code_hash, user_id, kind, created_at, expires_at) VALUES(?,?,?,?,?)",
                  (ingest.keyed_hash("linkcode", code), user["id"], "discord", t, t + LINK_CODE_TTL))
    pretty = f"{code[:4]}-{code[4:]}"
    return {"code": pretty, "expires_at": t + LINK_CODE_TTL, "expires_in": LINK_CODE_TTL,
            "command": f"/slop-link code:{pretty}"}


class DiscordSettingsIn(BaseModel):
    restrict_channel: bool | None = None
    label: str | None = Field(default=None, max_length=80)


@creator_router.put("/integrations/discord")
def discord_settings(body: DiscordSettingsIn, user: sqlite3.Row = Depends(current_user)):
    ratelimit.hit("creator_write_user", str(user["id"]))
    row = db.one("SELECT * FROM discord_links WHERE user_id=?", (user["id"],))
    if not row:
        raise HTTPException(404, "No Discord server is linked.")
    restrict = row["restrict_channel"] if body.restrict_channel is None else int(body.restrict_channel)
    if restrict and not row["channel_id"]:
        raise HTTPException(409, "Run /slop-channel in the channel you want first.")
    label = row["label"] if body.label is None else (engine.clean_text(body.label, 40) or None)
    db.run("UPDATE discord_links SET restrict_channel=?, label=? WHERE user_id=?", (restrict, label, user["id"]))
    return {"discord": _discord_status(user["id"])}


@creator_router.delete("/integrations/discord")
def discord_unlink(user: sqlite3.Row = Depends(current_user)):
    with db.tx() as c:
        n = c.execute("DELETE FROM discord_links WHERE user_id=?", (user["id"],)).rowcount
        c.execute("DELETE FROM link_codes WHERE user_id=? AND used_at IS NULL", (user["id"],))
    return {"ok": True, "unlinked": n}


# ---------- YouTube import ----------

class YouTubeIn(BaseModel):
    url: str = Field(min_length=1, max_length=300)
    post_id: int | None = None
    max: int = Field(default=youtube.MAX_COMMENTS, ge=1, le=youtube.MAX_COMMENTS)


@creator_router.post("/integrations/youtube/import")
def youtube_import(body: YouTubeIn, user: sqlite3.Row = Depends(current_user)):
    ingest.require_plan(user, "youtube")
    if not config.get().youtube_api_key:
        raise HTTPException(503, "YouTube import isn't available yet.")
    vid = youtube.video_id(body.url)
    ingest.own_post(user["id"], body.post_id, require_open=False)
    ratelimit.hit("youtube_import_user", str(user["id"]))
    ratelimit.hit("youtube_import_user_day", str(user["id"]))
    try:
        found, pages, more = youtube.fetch_comments(vid, body.max)
    except youtube.YouTubeError as e:
        raise HTTPException(e.status, e.message)
    items = [ingest.Item(c["name"], c["text"], body.post_id,
                         author_hash=ingest.keyed_hash("youtube", c["channel"]) if c["channel"] else None,
                         ext_hash=ingest.keyed_hash("ytcomment", c["id"]) if c["id"] else None, likes=c["likes"])
             for c in found]
    res = ingest.add(user["id"], items, "youtube")
    return {"ok": True, "video_id": vid, "fetched": len(found), "pages": pages, "more_available": more,
            **res.public()}


# ---------- paste / CSV ----------

_NAME_COLS = ("name", "author", "user", "username", "display_name", "displayname", "viewer", "from")
_TEXT_COLS = ("message", "text", "comment", "body", "content", "msg")
_LIKE_COLS = ("likes", "like", "like_count", "likecount", "likes_count")
_LINE = re.compile(r"^\s*([^:\n]{1,30}?)\s*:\s+(\S.*)$")
_LIKE_NUM = re.compile(r"^(\d+(?:\.\d+)?)([km]?)$")
Row = tuple  # (name, message), or (name, message, likes) when the paste has a likes column


def _like_count(cell: str) -> int | None:
    """A likes cell -> a whole number: "1,234", "1 234", "1.2K", "3M". Anything else (or empty) -> None."""
    m = _LIKE_NUM.match(re.sub(r"[\s,_]", "", cell or "").lower())
    if not m:
        return None
    return int(float(m.group(1)) * {"": 1, "k": 1000, "m": 1000000}[m.group(2)])


def _csv_rows(text: str) -> list[list[str]]:
    try:
        return [r for r in csv.reader(io.StringIO(text)) if any(c.strip() for c in r)]
    except csv.Error:
        raise HTTPException(422, "That CSV couldn't be read. Use two columns: name,message.")


def _header_columns(cells: list[str]) -> tuple[int | None, int, int | None] | None:
    """A header row, CSV or spreadsheet ("name,message", "Author<TAB>Comment<TAB>Likes", ...) -> (name column, message
    column, likes column)."""
    low = [c.strip().lower() for c in cells]
    ti = next((i for i, c in enumerate(low) if c in _TEXT_COLS), None)
    if ti is None:
        return None
    return (next((i for i, c in enumerate(low) if c in _NAME_COLS), None), ti,
            next((i for i, c in enumerate(low) if c in _LIKE_COLS), None))


def _row(name: str, msg: str, cells: list[str], li: int | None) -> Row:
    if li is None:
        return name, msg
    return name, msg, _like_count(cells[li]) if li < len(cells) else None


def parse_paste(text: str, fmt: str = "auto") -> tuple[list[Row], int]:
    """-> ([(name, message)], lines beyond the cap). Lines are "name: message" or just "message" (name
    "viewer"), or rows copied from a spreadsheet (Calc, Sheets and Excel paste cells TAB-separated: name, then
    message; a "name<TAB>message" header row is read for its columns and dropped). Decided line by line, so a
    paste can mix them. CSV needs a header row with a message/text column (name optional) or, with fmt=csv, two
    columns. A header with a likes column gives each row a third item, its likes (None when the cell isn't a
    number)."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").lstrip("﻿")
    if fmt not in ("auto", "lines", "csv"):
        raise HTTPException(422, "format must be auto, lines or csv")
    rows: list[Row] = []
    use_csv = fmt == "csv"
    first = next((ln for ln in text.split("\n") if ln.strip()), "")
    header: list[str] = []
    if fmt in ("auto", "csv") and first:
        try:
            header = [h.strip().lower() for h in next(csv.reader([first]))]
        except (csv.Error, StopIteration):
            header = []
        if fmt == "auto" and len(header) >= 2 and any(h in _TEXT_COLS for h in header):
            use_csv = True
    if use_csv:
        data = _csv_rows(text)
        if not data:
            return [], 0
        head = _header_columns(data[0])
        if head:
            ni, ti, li = head
            data = data[1:]
        elif len(data[0]) >= 2:
            ni, ti, li = 0, 1, None   # headerless two-column CSV
        else:
            ni, ti, li = None, 0, None
        for r in data:
            msg = r[ti] if ti < len(r) else ""
            name = r[ni] if ni is not None and ni < len(r) else ""
            rows.append(_row(name.strip() or "viewer", msg, r, li))
    else:
        cols: tuple[int | None, int, int | None] = (0, 1, None)   # spreadsheet rows: name, message
        seen_row = False
        for ln in text.split("\n"):
            if not ln.strip():
                continue
            if "\t" in ln:
                cells = ln.split("\t")
                head = None if seen_row else _header_columns(cells)
                seen_row = True
                if head:
                    cols = head
                    continue
                full = [c for c in cells if c.strip()]
                if len(full) == 1:   # one filled cell: the message on its own
                    rows.append(("viewer", full[0].strip()))
                    continue
                ni, ti, li = cols
                name = cells[ni].strip() if ni is not None and ni < len(cells) else ""
                rows.append(_row(name or "viewer", cells[ti].strip() if ti < len(cells) else "", cells, li))
                continue
            m = _LINE.match(ln)
            if m and "http" not in m.group(1).lower():
                rows.append((m.group(1).strip(), m.group(2)))
            else:
                rows.append(("viewer", ln))
    extra = max(0, len(rows) - PASTE_MAX_LINES)
    return rows[:PASTE_MAX_LINES], extra


class PasteIn(BaseModel):
    text: str = Field(min_length=1, max_length=PASTE_MAX_CHARS)
    format: str = "auto"
    post_id: int | None = None


@creator_router.post("/integrations/paste")
def paste_import(body: PasteIn, user: sqlite3.Row = Depends(current_user)):
    ingest.require_plan(user, "paste")
    ingest.own_post(user["id"], body.post_id, require_open=False)
    ratelimit.hit("paste_user", str(user["id"]))
    rows, extra = parse_paste(body.text, body.format)
    if not rows:
        raise HTTPException(422, "Nothing to import: paste one comment per line (\"name: message\" or just the message).")
    res = ingest.add(user["id"], [ingest.Item(r[0], r[1], body.post_id, likes=r[2] if len(r) > 2 else None)
                                  for r in rows], "paste")
    res.skip("over_line_cap", extra)
    return {"ok": True, "lines": len(rows) + extra, "truncated": extra, **res.public()}


# ---------- webhook (connect anything) ----------

def webhook_url(token: str) -> str:
    return f"{config.get().app_url}/api/integrations/webhook/{token}"


@creator_router.post("/integrations/webhook", status_code=201)
def webhook_create(user: sqlite3.Row = Depends(current_user)):
    """Create or rotate: the old URL stops working immediately. The token is shown once, only its hash is kept."""
    ingest.require_plan(user, "webhook")
    ratelimit.hit("creator_write_user", str(user["id"]))
    token = "slopwh_" + secrets.token_urlsafe(32)
    with db.tx() as c:
        c.execute("DELETE FROM webhook_tokens WHERE user_id=?", (user["id"],))
        c.execute("INSERT INTO webhook_tokens(token_hash, user_id, hint, created_at) VALUES(?,?,?,?)",
                  (ingest.keyed_hash("webhook", token), user["id"], token[-4:], now()))
    return {"url": webhook_url(token), "token": token, **_webhook_status(user["id"])}


@creator_router.delete("/integrations/webhook")
def webhook_revoke(user: sqlite3.Row = Depends(current_user)):
    with db.tx() as c:
        n = c.execute("DELETE FROM webhook_tokens WHERE user_id=?", (user["id"],)).rowcount
    return {"ok": True, "revoked": bool(n), "webhook": _webhook_status(user["id"])}


def _webhook_items(payload) -> list[dict]:
    items = payload if isinstance(payload, list) else [payload]
    if not items:
        raise HTTPException(422, "Send {\"name\", \"text\"} or a list of them.")
    if len(items) > WEBHOOK_MAX_ITEMS:
        raise HTTPException(413, f"Up to {WEBHOOK_MAX_ITEMS} comments per request.")
    out = []
    for i, it in enumerate(items):
        if not isinstance(it, dict):
            raise HTTPException(422, f"Item {i}: expected an object like {{\"name\": \"...\", \"text\": \"...\"}}.")
        text, name = it.get("text", it.get("message")), it.get("name", "viewer")
        post_id, ext = it.get("post_id"), it.get("id")
        if not isinstance(text, str) or not text.strip():
            raise HTTPException(422, f"Item {i}: \"text\" is required.")
        if name is not None and not isinstance(name, str):
            raise HTTPException(422, f"Item {i}: \"name\" must be a string.")
        if post_id is not None and (isinstance(post_id, bool) or not isinstance(post_id, int)):
            raise HTTPException(422, f"Item {i}: \"post_id\" must be a number.")
        if ext is not None and (not isinstance(ext, (str, int)) or isinstance(ext, bool) or len(str(ext)) > 200):
            raise HTTPException(422, f"Item {i}: \"id\" must be a short string.")
        if len(text) > 2000 or len(name or "") > 200:
            raise HTTPException(422, f"Item {i}: too long.")
        out.append({"text": text, "name": name or "viewer", "post_id": post_id,
                    "id": None if ext is None else str(ext)})
    return out


@public_router.post("/webhook/{token}")
async def webhook_receive(token: str, request: Request):
    ratelimit.hit_ip("webhook_ip", request)
    if not WEBHOOK_TOKEN.fullmatch(token):
        ratelimit.hit_ip("webhook_bad_ip", request)
        raise HTTPException(404, "Unknown webhook.")
    row = db.one("SELECT w.user_id, u.* FROM webhook_tokens w JOIN users u ON u.id=w.user_id WHERE w.token_hash=?",
                 (ingest.keyed_hash("webhook", token),))
    if row is None or row["banned"]:
        ratelimit.hit_ip("webhook_bad_ip", request)
        raise HTTPException(404, "Unknown webhook.")
    uid = row["user_id"]
    ingest.require_plan(row, "webhook")
    raw_len = request.headers.get("content-length", "")
    if raw_len.isdigit() and int(raw_len) > WEBHOOK_MAX_BODY:
        raise HTTPException(413, "Request body too large (64 KB max).")
    body = await request.body()
    if len(body) > WEBHOOK_MAX_BODY:
        raise HTTPException(413, "Request body too large (64 KB max).")
    try:
        payload = json.loads(body)
    except (ValueError, UnicodeDecodeError):
        raise HTTPException(422, "Send JSON: {\"name\": \"viewer\", \"text\": \"message\"}.")
    items = _webhook_items(payload)
    prof = community.own_profile(uid)
    if not prof or not prof["dropbox_open"]:
        raise HTTPException(403, "The drop box is closed. Open it in the dashboard to accept comments.")
    for pid in {i["post_id"] for i in items if i["post_id"] is not None}:
        ingest.own_post(uid, pid, require_open=True)
    ratelimit.hit("webhook_user", str(uid))
    for _ in items:
        ratelimit.hit("webhook_items_day", str(uid))
    ratelimit.hit("comment_handle", prof["handle"])
    res = await asyncio.to_thread(
        ingest.add, uid,
        [ingest.Item(i["name"], i["text"], i["post_id"],
                     ext_hash=ingest.keyed_hash("webhookitem", i["id"]) if i["id"] else None) for i in items],
        "webhook")
    db.run("UPDATE webhook_tokens SET last_used_at=? WHERE user_id=?", (now(), uid))
    return {"ok": True, **res.public()}


# ---------- blocking authors (Discord / YouTube) ----------

class BlockIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=500)


@creator_router.post("/comments/block")
def block_authors(body: BlockIn, user: sqlite3.Row = Depends(current_user)):
    """Block the people behind these comments (only comments that carry an author hash: Discord / YouTube).
    Their pending comments are rejected and future ones are dropped silently."""
    marks = ",".join("?" * len(body.ids))
    t = now()
    with db.tx() as c:
        hashes = {r["author_hash"] for r in c.execute(
            f"SELECT author_hash FROM comments WHERE user_id=? AND author_hash IS NOT NULL AND id IN ({marks})",
            (user["id"], *body.ids)).fetchall()}
        for h in hashes:
            c.execute("INSERT OR IGNORE INTO author_bans(user_id, author_hash, created_at) VALUES(?,?,?)",
                      (user["id"], h, t))
        rejected = 0
        if hashes:
            hm = ",".join("?" * len(hashes))
            rejected = c.execute(f"UPDATE comments SET status='rejected', decided_at=? WHERE user_id=? AND "
                                 f"status='pending' AND author_hash IN ({hm})", (t, user["id"], *hashes)).rowcount
    return {"ok": True, "blocked": len(hashes), "rejected": rejected}


@creator_router.delete("/integrations/blocks")
def clear_blocks(user: sqlite3.Row = Depends(current_user)):
    with db.tx() as c:
        n = c.execute("DELETE FROM author_bans WHERE user_id=?", (user["id"],)).rowcount
    return {"ok": True, "removed": n}


def janitor(c: sqlite3.Connection, t: int) -> None:
    """Retention for integration data (see legal/privacy.md)."""
    c.execute("DELETE FROM link_codes WHERE expires_at<?", (t - 86400,))
    c.execute("DELETE FROM ext_seen WHERE created_at<?", (t - 365 * 86400,))
    c.execute("DELETE FROM youtube_quota WHERE day<?", (_day_ago(t, 7),))
    # YouTube API Services policies: data fetched from the API isn't kept past ~30 days without a refresh,
    # so imported YouTube comments are deleted after 30 days whatever their status
    c.execute("DELETE FROM comments WHERE source='youtube' AND created_at<?", (t - 30 * 86400,))
    c.execute("UPDATE comments SET author_hash=NULL WHERE author_hash IS NOT NULL AND created_at<? AND "
              "status!='pending'", (t - 30 * 86400,))


def _day_ago(t: int, days: int) -> str:
    return dt.datetime.fromtimestamp(t - days * 86400, dt.timezone.utc).strftime("%Y-%m-%d")

