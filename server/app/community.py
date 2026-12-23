"""Community drop box: public creator pages, teaser posts, and anonymous viewer comments woven into chats.

Viewers have no accounts and give no email. Anti-abuse without CAPTCHA services: honeypot field,
signed time-on-page challenge with a small proof-of-work, per-IP / per-handle rate limits, OpenAI
moderation before storing, a per-creator pending cap. IPs are kept only as a keyed hash.
"""
from __future__ import annotations

from collections import Counter

import hashlib
import hmac
import json
import logging
import random
import re
import secrets
import sqlite3
import time

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from . import config, db, engine, plans, ratelimit
from .auth import current_user
from .db import now
from .styles import moderate_or_raise

log = logging.getLogger("slopchat.community")
creator_router = APIRouter(prefix="/api/creator", tags=["creator"])
public_router = APIRouter(prefix="/api/public", tags=["public"])

HANDLE_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{1,28}[a-z0-9]$")
RESERVED = frozenset("""admin administrator api app auth billing c checkout support help about login logout signup
account settings pricing terms privacy refunds legal static assets www mail root system staff mod moderator
official slopchat aislopchat ai-slop-chat aisloplivechat ai-slop-livechat livechat null undefined me public creator creators
abuse security postmaster webmaster hostmaster noreply no-reply info contact team owner dashboard home index new
edit delete blog docs status jobs styles plans upload uploads download downloads cdn media img images js css
fonts favicon robots sitemap well-known oauth sso verify session sessions billing-portal stripe payments
anthropic openai claude youtube twitch tiktok kick""".split())
# Words nobody but the owner should be able to wear at either end of a handle ("official-x", "x_support").
RESERVED_EDGES = ("slopchat", "aislop", "admin", "official", "moderator")
HANDLE_RELEASE_DAYS = 90  # a handle someone gave up can't be grabbed by another account for this long
COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")
AVATAR_URL = re.compile(r"^https://[A-Za-z0-9.-]+(:\d{1,5})?(/[A-Za-z0-9._~!$&*+,;=:@%/?#\[\]-]*)?$")
NAME_MAX, TEXT_MAX = 22, 180
PENDING_CAP = 500
CHALLENGE_MAX_AGE = 2 * 3600

ratelimit.LIMITS.update({
    "challenge_ip": (60, 600),
    "comment_ip": (5, 600),
    "comment_ip_day": (40, 86400),
    "comment_ip_handle": (3, 600),
    "comment_handle": (300, 3600),
    "creator_write_user": (120, 3600),
})


# ---------- helpers ----------

def ip_hash(ip: str) -> str:
    return hmac.new(config.get().app_secret, f"ip:{ip}".encode(), hashlib.sha256).hexdigest()[:32]


def profile_by_handle(handle: str) -> sqlite3.Row:
    row = db.one("SELECT p.* FROM creator_profiles p JOIN users u ON u.id=p.user_id "
                 "WHERE p.handle=? AND u.banned=0", (handle.lower(),))
    if not row:
        raise HTTPException(404, "No creator with that handle.")
    return row


def profile_dict(p: sqlite3.Row) -> dict:
    return {"handle": p["handle"], "display_name": p["display_name"], "bio": p["bio"],
            "avatar_url": p["avatar_url"], "avatar_color": p["avatar_color"],
            "dropbox_open": bool(p["dropbox_open"]), "show_comments": bool(p["show_comments"]),
            "page_url": f"{config.get().app_url}/c/{p['handle']}"}


def post_dict(p: sqlite3.Row, counts: dict | None = None) -> dict:
    d = {"id": p["id"], "title": p["title"], "body": p["body"], "open": bool(p["open"]),
         "created_at": p["created_at"], "updated_at": p["updated_at"]}
    if counts is not None:
        d["approved_count"] = counts.get(p["id"], 0)
    return d


def comment_dict(c: sqlite3.Row) -> dict:
    return {"id": c["id"], "post_id": c["post_id"], "name": c["name"], "text": c["text"], "status": c["status"],
            "created_at": c["created_at"], "decided_at": c["decided_at"], "used_at": c["used_at"],
            "used_in_job": c["used_in_job"], "source": c["source"] or "dropbox",
            "can_block": bool(c["author_hash"]), "mod_note": c["mod_note"],  # e.g. engine.GAME_TALK_NOTE
            "likes": c["likes"]}  # None: its source doesn't count likes (drop page, Discord, webhook, a plain paste)


def clean_comment_text(s: str) -> str:
    s = engine.clean_text(s, 1000)
    return re.sub(r"\s+", " ", s).strip()[:TEXT_MAX]


# ---------- challenge (time-on-page + proof of work) ----------

def _sign(msg: str) -> str:
    return hmac.new(config.get().app_secret, msg.encode(), hashlib.sha256).hexdigest()[:32]


def make_challenge(handle: str) -> dict:
    s = config.get()
    issued = int(time.time())
    body = f"{handle.lower()}.{issued}.{secrets.token_hex(8)}"
    return {"token": f"{body}.{_sign(body)}", "difficulty": s.pow_bits, "min_wait_ms": s.pow_min_wait_s * 1000,
            "expires_in": CHALLENGE_MAX_AGE,
            "algorithm": "find integer nonce so sha256(token + ':' + nonce) has `difficulty` leading zero bits"}


def leading_zero_bits(digest: bytes) -> int:
    bits = 0
    for byte in digest:
        if byte == 0:
            bits += 8
            continue
        return bits + 8 - byte.bit_length()
    return bits


def verify_challenge(handle: str, token: str, nonce: str) -> str:
    """Returns the token signature (for single-use bookkeeping). Raises 400 on any problem."""
    s = config.get()
    try:
        h, issued, rand, sig = token.split(".")
        issued_i = int(issued)
    except (ValueError, AttributeError):
        raise HTTPException(400, "Refresh the page and try again.")
    if h != handle.lower() or not hmac.compare_digest(sig, _sign(f"{h}.{issued}.{rand}")):
        raise HTTPException(400, "Refresh the page and try again.")
    age = time.time() - issued_i
    if age < s.pow_min_wait_s:
        raise HTTPException(400, "Slow down a little and try again.")
    if age > CHALLENGE_MAX_AGE:
        raise HTTPException(400, "This page is stale; refresh and try again.")
    if len(str(nonce)) > 32 or leading_zero_bits(hashlib.sha256(f"{token}:{nonce}".encode()).digest()) < s.pow_bits:
        raise HTTPException(400, "Verification failed; refresh and try again.")
    return sig


# ---------- public ----------

def _approved_counts(user_id: int) -> tuple[dict, int]:
    rows = db.all_("SELECT post_id, COUNT(*) n FROM comments WHERE user_id=? AND status='approved' GROUP BY post_id",
                   (user_id,))
    by_post = {r["post_id"]: r["n"] for r in rows}
    return by_post, sum(by_post.values())


def _public_comments(user_id: int, post_id: int | None, limit: int = 100) -> list[dict]:
    if post_id is None:
        rows = db.all_("SELECT name, text, created_at FROM comments WHERE user_id=? AND post_id IS NULL AND "
                       "status='approved' ORDER BY id DESC LIMIT ?", (user_id, limit))
    else:
        rows = db.all_("SELECT name, text, created_at FROM comments WHERE user_id=? AND post_id=? AND "
                       "status='approved' ORDER BY id DESC LIMIT ?", (user_id, post_id, limit))
    return [dict(r) for r in rows]


def _public_posts(p: sqlite3.Row) -> list[dict]:
    counts, _ = _approved_counts(p["user_id"])
    out = []
    for row in db.all_("SELECT * FROM posts WHERE user_id=? AND deleted_at IS NULL ORDER BY id DESC LIMIT 50",
                       (p["user_id"],)):
        d = post_dict(row, counts)
        if p["show_comments"]:
            d["comments"] = _public_comments(p["user_id"], row["id"])
        out.append(d)
    return out


# The drop page's "see it in chat" panel: a few AI crowd lines from the creator's newest published watch page, so
# a viewer sees their own line land in this creator's chat. Only what /w/{slug} already shows publicly, and only AI
# lines: never a real viewer's ✅ comment or the creator's own lines. Parsed chats are cached per page version.
PREVIEW_LINES = 7
_PREVIEW_ROLES = {"viewer", "member", "mod"}
_PREVIEW_LOOK = ("skin", "font", "name_colors", "avatars", "badges", "colon", "bubbles", "bubble_color",
                 "bubble_opacity", "panel_color", "text_color", "outline", "outline_color", "name_weight",
                 "text_weight", "line_height", "radius", "label_color", "label_ink")
_LABEL_LOOK = ("label_color", "label_ink")  # paid: only shown for a creator whose plan has label_restyle
_preview_cache: dict[tuple, dict | None] = {}


def _chat_preview(user_id: int) -> dict | None:
    row = db.one("SELECT id, updated_at, chat_json, overlay_json FROM published_pages WHERE user_id=? "
                 "ORDER BY updated_at DESC, id DESC LIMIT 1", (user_id,))
    if not row:
        return None
    key = (row["id"], row["updated_at"], hash(row["chat_json"]), hash(row["overlay_json"]))
    if key in _preview_cache:
        return _preview_cache[key]
    out = None
    try:
        chat, look = json.loads(row["chat_json"]), json.loads(row["overlay_json"] or "{}")
    except ValueError:
        chat, look = {}, {}
    chat, look = (chat if isinstance(chat, dict) else {}), (look if isinstance(look, dict) else {})
    crowd = {u.get("name"): u for u in chat.get("crowd") or [] if isinstance(u, dict)}
    ai = [m for m in chat.get("messages") or [] if isinstance(m, dict) and m.get("kind") == "ai"
          and isinstance(m.get("text"), str) and 2 <= len(m["text"]) <= 70
          and crowd.get(m.get("user"), {}).get("role", "viewer") in _PREVIEW_ROLES]
    if len(ai) >= 3:
        start = min(len(ai) // 3, max(0, len(ai) - PREVIEW_LINES))  # a stretch from the body of the video
        lines = []
        for m in ai[start:start + PREVIEW_LINES]:
            u = crowd.get(m["user"], {})
            line = {"user": m["user"], "text": m["text"], "role": u.get("role", "viewer")}
            if isinstance(u.get("avatar"), str):
                line["avatar"] = u["avatar"]
            lines.append(line)
        out = {"style": chat.get("style") or "", "label": chat.get("label") or "", "accent": chat.get("accent"),
               "overlay": {k: look[k] for k in _PREVIEW_LOOK if k in look},
               "lines": lines}
    if len(_preview_cache) > 256:
        _preview_cache.clear()
    _preview_cache[key] = out
    return out


@public_router.get("/{handle}")
def public_profile(handle: str):
    p = profile_by_handle(handle)
    counts, total = _approved_counts(p["user_id"])
    out = {"profile": {k: v for k, v in profile_dict(p).items()}, "posts": _public_posts(p),
           "approved_count": total, "general_approved_count": counts.get(None, 0)}
    if p["show_comments"]:
        out["comments"] = _public_comments(p["user_id"], None)
    preview = _chat_preview(p["user_id"])
    if preview:
        owner = db.one("SELECT * FROM users WHERE id=?", (p["user_id"],))
        if owner is None or not plans.for_user(owner).label_restyle:  # the label's colours are paid (= watch.py)
            preview = {**preview, "overlay": {k: v for k, v in preview["overlay"].items() if k not in _LABEL_LOOK}}
        out["preview"] = preview
    return out


@public_router.get("/{handle}/posts")
def public_posts(handle: str):
    return {"posts": _public_posts(profile_by_handle(handle))}


@public_router.get("/{handle}/challenge")
def challenge(handle: str, request: Request):
    ratelimit.hit_ip("challenge_ip", request)
    p = profile_by_handle(handle)
    if not p["dropbox_open"]:
        raise HTTPException(403, "This creator's drop box is closed.")
    return make_challenge(p["handle"])


class CommentIn(BaseModel):
    name: str = Field(max_length=200)
    text: str = Field(max_length=2000)
    post_id: int | None = None
    challenge: str = Field(max_length=200)
    nonce: str = Field(max_length=32)
    website: str | None = None  # honeypot: humans never see this field


@public_router.post("/{handle}/comments", status_code=201)
def post_comment(handle: str, body: CommentIn, request: Request):
    ip = ratelimit.client_ip(request)
    key = ratelimit.ip_key(ip)  # IPv6: the whole /64
    p = profile_by_handle(handle)
    if body.website:  # bot filled the hidden field: pretend it worked, store nothing
        log.info("honeypot hit on %s", p["handle"])
        return {"ok": True, "status": "pending"}
    ratelimit.hit("comment_ip", key)
    ratelimit.hit("comment_ip_day", key)
    ratelimit.hit("comment_ip_handle", f"{key}|{p['handle']}")
    ratelimit.hit("comment_handle", p["handle"])
    if not p["dropbox_open"]:
        raise HTTPException(403, "This creator's drop box is closed.")
    sig = verify_challenge(p["handle"], body.challenge, body.nonce)
    name = engine.viewer_name(engine.clean_text(body.name, 60))
    text = clean_comment_text(body.text)
    if not text or len(body.name.strip()) == 0:
        raise HTTPException(422, "Add a name and a message.")
    if len(body.name.strip()) > NAME_MAX or len(body.text.strip()) > TEXT_MAX:
        raise HTTPException(422, f"Names are up to {NAME_MAX} characters, messages up to {TEXT_MAX}.")
    if body.post_id is not None:
        post = db.one("SELECT * FROM posts WHERE id=? AND user_id=? AND deleted_at IS NULL", (body.post_id, p["user_id"]))
        if not post:
            raise HTTPException(404, "That post doesn't exist.")
        if not post["open"]:
            raise HTTPException(403, "Comments on that post are closed.")
    # Burn the challenge *before* moderation: a replayed token is refused without costing a moderation call
    # (and concurrent replays race on the primary key, so exactly one wins).
    with db.tx() as c:
        if not c.execute("INSERT OR IGNORE INTO used_challenges(sig, expires_at) VALUES(?, ?)",
                         (sig, now() + CHALLENGE_MAX_AGE + 60)).rowcount:
            raise HTTPException(400, "Refresh the page and try again.")
    try:  # fails closed (503) when moderation is unreachable
        verdict = engine.moderate_comments([f"{name}: {text}"])[0]
    except Exception as e:
        log.error("moderation unavailable: %s", type(e).__name__)
        raise HTTPException(503, "Couldn't check that text right now, try again shortly.")
    if verdict == "flagged":
        raise HTTPException(422, "That message can't be posted (no hate, sexual content, harassment or "
                                 "personal info, please).")
    note = engine.GAME_TALK_NOTE if verdict == "game" else None  # game talk: the creator decides, as for every comment
    with db.tx() as c:
        pending = c.execute("SELECT COUNT(*) FROM comments WHERE user_id=? AND status='pending'",
                            (p["user_id"],)).fetchone()[0]
        if pending >= PENDING_CAP:
            raise HTTPException(429, "This drop box is full right now. Try again later.")
        c.execute("INSERT INTO comments(user_id, post_id, name, text, status, ip_hash, created_at, mod_note) "
                  "VALUES(?,?,?,?, 'pending', ?, ?, ?)",
                  (p["user_id"], body.post_id, name, text, ip_hash(ip), now(), note))
    return {"ok": True, "status": "pending"}


# ---------- creator: profile ----------

_CONFUSABLE = str.maketrans({"0": "o", "1": "l", "i": "l", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b",
                             "9": "g", "-": None, "_": None})


def handle_key(handle: str) -> str:
    """Visual skeleton of a handle: two handles with the same key look alike (mr-beast / mrbeast / mrb3ast,
    rn vs m). Uniqueness and the reserved list are enforced on this, not the raw string."""
    k = handle.lower().replace("rn", "m").replace("vv", "w").translate(_CONFUSABLE)
    return re.sub(r"(.)\1+", r"\1", k)  # "aadmin" ~ "admin"


_RESERVED_KEYS = frozenset(handle_key(r) for r in RESERVED)


def handle_reserved(handle: str) -> bool:
    k = handle_key(handle)
    return k in _RESERVED_KEYS or any(k.startswith(handle_key(w)) or k.endswith(handle_key(w))
                                      for w in RESERVED_EDGES)


def handle_unavailable(c: sqlite3.Connection, handle: str, user_id: int) -> bool:
    """Taken (or a look-alike of one taken / recently released) by another account."""
    k = handle_key(handle)
    if c.execute("SELECT 1 FROM creator_profiles WHERE (handle=? OR handle_key=?) AND user_id!=?",
                 (handle, k, user_id)).fetchone():
        return True
    return bool(c.execute("SELECT 1 FROM released_handles WHERE key=? AND user_id!=? AND released_at>?",
                          (k, user_id, now() - HANDLE_RELEASE_DAYS * 86400)).fetchone())


def backfill_handle_keys() -> None:
    with db.tx() as c:
        for r in c.execute("SELECT user_id, handle FROM creator_profiles WHERE handle_key IS NULL").fetchall():
            c.execute("UPDATE creator_profiles SET handle_key=? WHERE user_id=?", (handle_key(r["handle"]), r["user_id"]))


def own_profile(user_id: int) -> sqlite3.Row | None:
    return db.one("SELECT * FROM creator_profiles WHERE user_id=?", (user_id,))


def suggest_handle(email: str) -> str:
    base = re.sub(r"[^a-z0-9]", "", email.split("@")[0].lower())[:20] or "creator"
    if len(base) < 3:
        base = f"{base}creator"
    cand = base
    with db.read() as c:
        for _ in range(50):
            if not handle_reserved(cand) and not handle_unavailable(c, cand, 0):
                return cand
            cand = f"{base}{random.randint(10, 9999)}"
    return f"creator{secrets.randbelow(10**8)}"


@creator_router.get("/profile")
def get_profile(user: sqlite3.Row = Depends(current_user)):
    p = own_profile(user["id"])
    return {"profile": profile_dict(p) if p else None,
            "suggested_handle": None if p else suggest_handle(user["email"])}


class ProfileIn(BaseModel):
    handle: str | None = Field(default=None, max_length=40)
    display_name: str | None = Field(default=None, max_length=60)
    bio: str | None = Field(default=None, max_length=600)
    avatar_url: str | None = Field(default=None, max_length=400)
    avatar_color: str | None = None
    dropbox_open: bool | None = None
    show_comments: bool | None = None


@creator_router.put("/profile")
def put_profile(body: ProfileIn, user: sqlite3.Row = Depends(current_user)):
    ratelimit.hit("creator_write_user", str(user["id"]))
    cur = own_profile(user["id"])
    handle = (body.handle or (cur["handle"] if cur else "")).strip().lower()
    if not handle:
        handle = suggest_handle(user["email"])
    if not HANDLE_RE.fullmatch(handle) or (handle_reserved(handle) and not (cur and cur["handle"] == handle)):
        raise HTTPException(422, "Handles are 3-30 characters: a-z, 0-9, - and _ (and some words are reserved).")
    with db.read() as c:
        if handle_unavailable(c, handle, user["id"]):
            raise HTTPException(409, "That handle (or one that looks just like it) is taken.")
    display = engine.clean_text(body.display_name if body.display_name is not None else
                                (cur["display_name"] if cur else handle), 40) or handle
    bio = engine.clean_text(body.bio if body.bio is not None else (cur["bio"] if cur else ""), 300)
    avatar_url = body.avatar_url if body.avatar_url is not None else (cur["avatar_url"] if cur else None)
    if avatar_url:
        # conservative URL alphabet: no quotes, parens, backslashes, spaces or angle brackets, so the value is
        # inert even if a page drops it into an attribute or a CSS url()
        if not AVATAR_URL.fullmatch(avatar_url) or len(avatar_url) > 400:
            raise HTTPException(422, "avatar_url must be an https:// image URL.")
    else:
        avatar_url = None
    color = body.avatar_color if body.avatar_color is not None else (cur["avatar_color"] if cur else None)
    if color and not COLOR.fullmatch(color):
        raise HTTPException(422, "avatar_color must look like #a3ff12")
    dropbox = body.dropbox_open if body.dropbox_open is not None else bool(cur["dropbox_open"] if cur else False)
    show = body.show_comments if body.show_comments is not None else bool(cur["show_comments"] if cur else False)
    if (not cur) or display != cur["display_name"] or bio != cur["bio"] or handle != cur["handle"]:
        moderate_or_raise([handle, display, bio])
    try:
        with db.tx() as c:
            if handle_unavailable(c, handle, user["id"]):  # re-checked under the write lock
                raise HTTPException(409, "That handle (or one that looks just like it) is taken.")
            if cur and cur["handle"] != handle:
                c.execute("INSERT INTO released_handles(key, user_id, released_at) VALUES(?,?,?) ON CONFLICT(key) "
                          "DO UPDATE SET user_id=excluded.user_id, released_at=excluded.released_at",
                          (handle_key(cur["handle"]), user["id"], now()))
            c.execute("INSERT INTO creator_profiles(user_id, handle, handle_key, display_name, bio, avatar_url, "
                      "avatar_color, dropbox_open, show_comments, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) "
                      "ON CONFLICT(user_id) DO UPDATE SET handle=excluded.handle, handle_key=excluded.handle_key, "
                      "display_name=excluded.display_name, bio=excluded.bio, avatar_url=excluded.avatar_url, "
                      "avatar_color=excluded.avatar_color, dropbox_open=excluded.dropbox_open, "
                      "show_comments=excluded.show_comments, updated_at=excluded.updated_at",
                      (user["id"], handle, handle_key(handle), display, bio, avatar_url, color, int(dropbox), int(show),
                       now(), now()))
    except sqlite3.IntegrityError:
        raise HTTPException(409, "That handle is taken.")
    return {"profile": profile_dict(own_profile(user["id"]))}


# ---------- creator: posts ----------

class PostIn(BaseModel):
    title: str = Field(min_length=1, max_length=100)
    body: str = Field(default="", max_length=1000)
    open: bool = True


def _own_post(user_id: int, post_id: int) -> sqlite3.Row:
    row = db.one("SELECT * FROM posts WHERE id=? AND user_id=? AND deleted_at IS NULL", (post_id, user_id))
    if not row:
        raise HTTPException(404, "Post not found.")
    return row


def _post_counts(user_id: int) -> dict:
    out: dict = {}
    for r in db.all_("SELECT post_id, status, COUNT(*) n FROM comments WHERE user_id=? GROUP BY post_id, status",
                     (user_id,)):
        out.setdefault(r["post_id"], {"pending": 0, "approved": 0, "rejected": 0})[r["status"]] = r["n"]
    return out


@creator_router.get("/posts")
def list_posts(user: sqlite3.Row = Depends(current_user)):
    counts = _post_counts(user["id"])
    rows = db.all_("SELECT * FROM posts WHERE user_id=? AND deleted_at IS NULL ORDER BY id DESC", (user["id"],))
    return {"posts": [{**post_dict(r), "comment_counts": counts.get(r["id"], {"pending": 0, "approved": 0,
                                                                              "rejected": 0})} for r in rows]}


@creator_router.post("/posts", status_code=201)
def create_post(body: PostIn, user: sqlite3.Row = Depends(current_user)):
    ratelimit.hit("creator_write_user", str(user["id"]))
    if not own_profile(user["id"]):
        raise HTTPException(409, "Set up your creator page first (PUT /api/creator/profile).")
    title, text = engine.clean_text(body.title, 100), engine.clean_text(body.body, 1000)
    moderate_or_raise([title, text])
    pid = db.run("INSERT INTO posts(user_id, title, body, open, created_at, updated_at) VALUES(?,?,?,?,?,?)",
                 (user["id"], title, text, int(body.open), now(), now()))
    return post_dict(_own_post(user["id"], pid))


@creator_router.put("/posts/{post_id}")
def update_post(post_id: int, body: PostIn, user: sqlite3.Row = Depends(current_user)):
    ratelimit.hit("creator_write_user", str(user["id"]))
    cur = _own_post(user["id"], post_id)
    title, text = engine.clean_text(body.title, 100), engine.clean_text(body.body, 1000)
    if title != cur["title"] or text != cur["body"]:
        moderate_or_raise([title, text])
    db.run("UPDATE posts SET title=?, body=?, open=?, updated_at=? WHERE id=?",
           (title, text, int(body.open), now(), post_id))
    return post_dict(_own_post(user["id"], post_id))


@creator_router.delete("/posts/{post_id}")
def delete_post(post_id: int, user: sqlite3.Row = Depends(current_user)):
    _own_post(user["id"], post_id)
    db.run("UPDATE posts SET deleted_at=?, open=0 WHERE id=?", (now(), post_id))
    return {"ok": True}


# ---------- creator: comment queue ----------

@creator_router.get("/comments")
def list_comments(status: str = "pending", post_id: int | None = None, unused: bool = False,
                  limit: int = 100, before_id: int | None = None, source: str | None = None,
                  user: sqlite3.Row = Depends(current_user)):
    if status not in ("pending", "approved", "rejected", "all"):
        raise HTTPException(422, "status must be pending, approved, rejected or all")
    if source is not None and source not in plans.INTEGRATIONS:
        raise HTTPException(422, "source must be one of " + ", ".join(plans.INTEGRATIONS))
    sql, args = "SELECT * FROM comments WHERE user_id=?", [user["id"]]
    if status != "all":
        sql += " AND status=?"; args.append(status)
    if source is not None:
        sql += " AND source=?"; args.append(source)
    if post_id is not None:
        sql += " AND post_id=?"; args.append(post_id)
    if unused:
        sql += " AND used_at IS NULL"
    if before_id is not None:
        sql += " AND id<?"; args.append(before_id)
    sql += " ORDER BY id DESC LIMIT ?"; args.append(max(1, min(500, limit)))
    rows = db.all_(sql, tuple(args))
    counts = {r["status"]: r["n"] for r in db.all_(
        "SELECT status, COUNT(*) n FROM comments WHERE user_id=? GROUP BY status", (user["id"],))}
    unused_n = db.one("SELECT COUNT(*) n FROM comments WHERE user_id=? AND status='approved' AND used_at IS NULL",
                      (user["id"],))["n"]
    return {"comments": [comment_dict(r) for r in rows],
            "counts": {"pending": counts.get("pending", 0), "approved": counts.get("approved", 0),
                       "rejected": counts.get("rejected", 0), "approved_unused": unused_n},
            "pending_cap": PENDING_CAP}


class DecideIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=500)
    action: str  # approve | reject | delete


@creator_router.post("/comments/decide")
def decide(body: DecideIn, user: sqlite3.Row = Depends(current_user)):
    if body.action not in ("approve", "reject", "delete"):
        raise HTTPException(422, "action must be approve, reject or delete")
    marks = ",".join("?" * len(body.ids))
    with db.tx() as c:
        if body.action == "delete":
            n = c.execute(f"DELETE FROM comments WHERE user_id=? AND id IN ({marks})", (user["id"], *body.ids)).rowcount
        else:
            status = "approved" if body.action == "approve" else "rejected"
            n = c.execute(f"UPDATE comments SET status=?, decided_at=? WHERE user_id=? AND id IN ({marks})",
                          (status, now(), user["id"], *body.ids)).rowcount
    return {"ok": True, "updated": n}


class MarkUsedIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=2000)
    used: bool = True
    job_id: str | None = None


@creator_router.post("/comments/mark-used")
def mark_used(body: MarkUsedIn, user: sqlite3.Row = Depends(current_user)):
    marks = ",".join("?" * len(body.ids))
    with db.tx() as c:
        if body.used:
            n = c.execute(f"UPDATE comments SET used_at=?, used_in_job=COALESCE(?, used_in_job) WHERE user_id=? "
                          f"AND id IN ({marks})", (now(), body.job_id, user["id"], *body.ids)).rowcount
        else:
            n = c.execute(f"UPDATE comments SET used_at=NULL, used_in_job=NULL WHERE user_id=? AND id IN ({marks})",
                          (user["id"], *body.ids)).rowcount
    return {"ok": True, "updated": n}


# ---------- weaving real viewers into a generation ----------

class RealIn(BaseModel):
    """Which real viewer messages to weave into a generation."""
    source: str = "none"            # none | post | unused
    post_id: int | None = None      # with source=post
    replay: bool = False            # include the job's uploaded YouTube replay chat
    order: str = "oldest"           # oldest | liked: which comments go in first when there are more than fit
    count: int | None = Field(default=None, ge=1, le=5000)  # at most this many queued comments (None: up to the plan's cap)


# site/src/lib/realpick.js sorts the same way (the demo); server/tests/data/real_pick_cases.json holds both to it
REAL_ORDERS = {
    "oldest": "id",
    # the most-liked first; comments without likes (drop page, Discord, webhook, a plain paste) after every liked
    # one, newest first; equal likes newest first too
    "liked": "likes IS NULL, likes DESC, id DESC",
}


def validate_real(user: sqlite3.Row, real: RealIn | None) -> dict | None:
    if real is None or (real.source == "none" and not real.replay):
        return None
    if real.source not in ("none", "post", "unused"):
        raise HTTPException(422, "real.source must be none, post or unused")
    if real.order not in REAL_ORDERS:
        raise HTTPException(422, "real.order must be oldest or liked")
    if real.source == "post":
        if real.post_id is None:
            raise HTTPException(422, "real.post_id is required with source=post")
        _own_post_any(user["id"], real.post_id)
    return {"source": real.source, "post_id": real.post_id, "replay": bool(real.replay), "order": real.order,
            "count": real.count}


def _own_post_any(user_id: int, post_id: int) -> None:
    if not db.one("SELECT 1 FROM posts WHERE id=? AND user_id=?", (post_id, user_id)):
        raise HTTPException(404, "Post not found.")


def _spread(items: list, n: int) -> list:
    """n items evenly across a time-ordered list (keeps the replay's shape)."""
    if len(items) <= n:
        return items
    step = len(items) / n
    return [items[int(i * step)] for i in range(n)]


def select_real(user_id: int, plan: plans.Plan, opts: dict | None, replay_path) -> tuple[list[dict], list[int]]:
    """-> (real messages for generate(), comment ids used). Queued comments first (the oldest or the most-liked,
    up to `count` and the plan's cap), then the replay fills the rest of the cap."""
    if not opts:
        return [], []
    cap = plan.real_comments if plan.real_comments is not None else 10**9
    out: list[dict] = []
    ids: list[int] = []
    if opts.get("source") in ("post", "unused"):
        sql = "SELECT id, name, text, source FROM comments WHERE user_id=? AND status='approved'"
        args: list = [user_id]
        if opts["source"] == "post":
            sql += " AND post_id=?"; args.append(opts.get("post_id"))
        else:
            sql += " AND used_at IS NULL"
        sql += f" ORDER BY {REAL_ORDERS[opts.get('order') or 'oldest']} LIMIT ?"
        args.append(min(cap, opts.get("count") or cap, 5000))
        for r in db.all_(sql, tuple(args)):
            out.append({"name": r["name"], "text": r["text"], "source": r["source"] or "dropbox"})
            ids.append(r["id"])
    if opts.get("replay") and replay_path is not None and replay_path.exists() and len(out) < cap:
        msgs = json.loads(replay_path.read_text())
        out += [{**m, "source": "replay"} for m in _spread(msgs, min(cap - len(out), 5000))]
    return out[:cap], ids


REPLAY_MATCH_S = 3.0  # a replay line lands at its own replay time (community.place: exact); allow the engine's nudges


def tag_sources(chat: dict, real: list[dict]) -> None:
    """Carry each real viewer's source (dropbox | discord | youtube | paste | webhook | replay) into chat.json:
    on their messages (kind "real") and on their crowd entry (role "real"). The engine keeps names and texts as given.

    A name alone isn't enough: a Premiere replay viewer can share a name with a queued comment's author, so each
    message is matched on (name, text) first, and when that still leaves two sources, on time (replay lines carry
    their replay time; queued comments have none). A crowd entry takes the source most of its messages have."""
    by_key: dict[tuple, list[dict]] = {}
    by_name: dict[str, list[dict]] = {}
    for r in real:
        t = r.get("t")
        item = {"source": r.get("source") or "dropbox",
                "t": float(t) if isinstance(t, (int, float)) and not isinstance(t, bool) else None}
        by_key.setdefault((r.get("name", ""), r.get("text", "")), []).append(item)
        by_name.setdefault(r.get("name", ""), []).append(item)

    def pick(cands: list[dict], t) -> str:
        if len({c["source"] for c in cands}) == 1:
            return cands[0]["source"]
        timed = [c for c in cands if c["t"] is not None]
        if isinstance(t, (int, float)) and timed:
            best = min(timed, key=lambda c: abs(c["t"] - t))
            if abs(best["t"] - t) <= REPLAY_MATCH_S:
                return best["source"]
        untimed = [c for c in cands if c["t"] is None]
        return (untimed or cands)[0]["source"]

    seen: dict[str, Counter] = {}
    for m in chat.get("messages") or []:
        if m.get("kind") != "real":
            continue
        cands = by_key.get((m.get("user"), m.get("text"))) or by_name.get(m.get("user"))
        if cands:
            m["source"] = pick(cands, m.get("t"))
            seen.setdefault(m["user"], Counter())[m["source"]] += 1
    for u in chat.get("crowd") or []:
        if u.get("role") == "real" and u.get("name") in by_name:
            got = seen.get(u["name"])
            u["source"] = got.most_common(1)[0][0] if got else pick(by_name[u["name"]], None)


def mark_comments_used(ids: list[int], job_id: str) -> None:
    if not ids:
        return
    marks = ",".join("?" * len(ids))
    db.run(f"UPDATE comments SET used_at=?, used_in_job=? WHERE id IN ({marks})", (now(), job_id, *ids))


def moderate_many(msgs: list[dict]) -> list[dict]:
    """Drop flagged messages (free endpoint, batches of 100). Raises if moderation is unreachable."""
    keep = []
    for i in range(0, len(msgs), 100):
        batch = msgs[i:i + 100]
        flags = engine.moderate([f"{m['name']}: {m['text']}" for m in batch])
        keep += [m for m, f in zip(batch, flags) if not f]
    return keep


def janitor(c: sqlite3.Connection, t: int) -> None:
    """Retention for viewer data (see legal/privacy.md)."""
    c.execute("DELETE FROM used_challenges WHERE expires_at<?", (t,))
    c.execute("DELETE FROM comments WHERE status='rejected' AND COALESCE(decided_at, created_at)<?", (t - 30 * 86400,))
    c.execute("DELETE FROM comments WHERE used_at IS NOT NULL AND used_at<?", (t - 90 * 86400,))
    c.execute("DELETE FROM comments WHERE status='pending' AND created_at<?", (t - 90 * 86400,))
    c.execute("DELETE FROM comments WHERE created_at<?", (t - 365 * 86400,))
    c.execute("UPDATE comments SET ip_hash=NULL WHERE ip_hash IS NOT NULL AND created_at<?", (t - 30 * 86400,))


# ---------- /c/{handle} HTML with per-creator Open Graph tags (link previews don't run JS) ----------

def page_html(handle: str):
    """The static drop-page shell, with this creator's name and bio in title / description / og tags."""
    from fastapi.responses import HTMLResponse, JSONResponse
    from . import pages
    web = config.get().web_dir
    try:
        tpl = (web / "c" / "index.html").read_text(encoding="utf-8")
    except OSError:
        return JSONResponse({"detail": "Not found"}, status_code=404)
    h = (handle or "").lower()
    if not HANDLE_RE.fullmatch(h):
        return HTMLResponse(tpl)  # /c/index.html?h=... and other static fallbacks keep the generic tags
    try:
        p = profile_by_handle(h)
    except HTTPException:
        return HTMLResponse(tpl, status_code=404)
    who = p["display_name"] or p["handle"]
    title = f"Leave a comment for {who}"
    desc = (p["bio"] or "").strip()[:150] or f"Your message might show up in {who}'s next video, in the AI chat."
    origin = config.get().app_url
    img = pages.drop_image(web, origin)
    meta = pages.share_meta(title=title, page_title=f"{title} · AI Slop Livechat", description=desc,
                            url=f"{origin}/c/{p['handle']}", kind="profile", image=img and img[0],
                            image_size=img and img[1], image_alt=img and img[2])
    return HTMLResponse(pages.fill_meta(tpl, "C:META", meta))
