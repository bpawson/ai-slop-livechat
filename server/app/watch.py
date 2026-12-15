"""Watch-with-chat pages: a creator publishes one generation's chat beside their YouTube video at /w/{slug}.

Nothing is rendered or re-uploaded: the page embeds the creator's own YouTube video (youtube-nocookie.com, IFrame
Player API) and replays the AI chat in sync on a canvas. The chat is copied into `published_pages` at publish
time (trimmed to what the player draws), so a page outlives the 30-day job retention until the creator
unpublishes it or deletes the account (account deletion clears every table keyed by user_id).
"""
from __future__ import annotations

import json
import math
import re
import secrets
import sqlite3
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, Response
from pydantic import BaseModel

from . import config, db, engine, pages, plans, ratelimit
from .auth import current_user
from .db import now
from .styles import moderate_or_raise
from .worker import chat_path

router = APIRouter(tags=["watch"])

ratelimit.LIMITS.update({
    "publish_user": (30, 3600),     # publish / update / unpublish
    "watch_ip": (300, 600),         # public page data
})

AI_LABEL = "AI SLOP LIVECHAT"
SLUG_RE = re.compile(r"^[a-z0-9]{10}$")
_SLUG_ABC = "abcdefghijkmnpqrstuvwxyz23456789"
YT_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
YT_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be",
            "youtube-nocookie.com", "www.youtube-nocookie.com"}
LAYOUTS = ("side", "overlay")
TITLE_MAX = 100
OFFSET_MAX = 3600.0
MAX_MESSAGES = 50_000
MAX_CHAT_BYTES = 5 * 1024 * 1024   # trimmed copy; a 3 h Pro video is ~1 MB
KINDS = {"ai", "filler", "spam", "real", "creator"}
ROLES = {"viewer", "member", "mod", "real", "creator"}
MAX_PINS = 20
COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")

# Saved look settings (DEFAULT_OVERLAY in web/js/skins.js / slopchat/settings.py) a page may carry.
# The label text can't be changed and its size follows the creator's plan (Free = large), so neither is accepted.
_NUM = {"width": (0.05, 1.0), "top": (0.0, 0.95), "bottom": (0.05, 1.0), "margin": (0.0, 0.2),
        "font_scale": (0.3, 3.0), "opacity": (0.0, 1.0), "radius": (0, 40), "name_weight": (100, 900),
        "text_weight": (100, 900), "text_size": (8, 48), "line_height": (1.0, 2.5), "bubble_opacity": (0.0, 1.0),
        "outline": (0.0, 8.0), "anim_ms": (0, 1000)}
_INT = {"radius", "name_weight", "text_weight", "text_size", "anim_ms"}
_BOOL = {"header", "colon", "avatars", "badges", "timestamps", "bubbles", "fade_top", "animate"}
# the AI label's own colours (paid: plan.label_restyle; both renderers keep them at 7:1 contrast)
LABEL_COLOR_KEYS = ("label_color", "label_ink")
_COLOR_KEYS = {"panel_color", "text_color", "bubble_color", "outline_color", *LABEL_COLOR_KEYS}
_ENUM = {"skin": {"replay", "purple", "bubbles", "floating", "daylight", "terminal", "arcade", "comic"},
         "layout": {"auto", "landscape", "portrait"}, "side": {"left", "right"},
         "font": {"noto", "inter", "nunito", "mono", "pixel", "comic"}, "anim": {"scroll", "fade"}}
SUBLABEL_MAX = 40


# ---------- validation ----------

def youtube_id(raw: str | None) -> str:
    """A YouTube link (watch, youtu.be, shorts, live, embed) or a bare 11-character id -> the id."""
    s = (raw or "").strip()
    if YT_ID.fullmatch(s):
        return s
    bad = HTTPException(422, "Paste a YouTube video link (youtube.com/watch?v=... or youtu.be/...).")
    if not s or len(s) > 300 or any(ch.isspace() for ch in s):
        raise bad
    if "://" not in s:
        s = "https://" + s
    try:
        u = urlsplit(s)
    except ValueError:
        raise bad
    host = (u.hostname or "").lower()
    if u.scheme not in ("http", "https") or host not in YT_HOSTS or u.username or u.password:
        raise bad
    parts = [p for p in u.path.split("/") if p]
    vid = None
    if host.endswith("youtu.be"):
        vid = parts[0] if parts else None
    elif parts[:1] == ["watch"] or not parts:
        vid = (parse_qs(u.query).get("v") or [None])[0]
    elif len(parts) >= 2 and parts[0] in ("shorts", "live", "embed", "v", "e"):
        vid = parts[1]
    if not vid or not YT_ID.fullmatch(vid):
        raise bad
    return vid


def clean_overlay(raw) -> dict:
    """Whitelist + clamp the saved look; anything unknown or malformed is dropped (the player falls back to
    the default look), never echoed."""
    if raw is None:
        return {}
    if not isinstance(raw, dict) or len(raw) > 80:
        raise HTTPException(422, "overlay must be an object of look settings.")
    out: dict = {}
    for k, v in raw.items():
        if k in _NUM and isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v):
            lo, hi = _NUM[k]
            v = min(hi, max(lo, v))
            out[k] = int(round(v)) if k in _INT else round(float(v), 4)
        elif k in _BOOL and isinstance(v, bool):
            out[k] = v
        elif k in _COLOR_KEYS and isinstance(v, str) and COLOR.fullmatch(v):
            out[k] = v.lower()
        elif k in _ENUM and isinstance(v, str) and v in _ENUM[k]:
            out[k] = v
        elif k == "name_colors" and isinstance(v, str) and (v in ("role", "vivid") or COLOR.fullmatch(v)):
            out[k] = v.lower()
        elif k == "sublabel" and isinstance(v, str):
            out[k] = engine.clean_text(v, SUBLABEL_MAX)
    if "top" in out and "bottom" in out and out["bottom"] < out["top"] + 0.05:
        out["bottom"] = min(1.0, out["top"] + 0.1)
    return out


def _text(v, limit: int) -> str:
    return engine.clean_text(v, limit) if isinstance(v, str) else ""


def trim_chat(chat: dict) -> dict:
    """Only what the player draws: messages {t,user,text,kind}, the crowd's name/role/avatar for people who speak,
    style label + accent. Personas, plan notes and generation settings stay private."""
    if not isinstance(chat, dict) or not isinstance(chat.get("messages"), list):
        raise HTTPException(409, "That chat file is unreadable; generate it again.")
    msgs = []
    for m in chat["messages"]:
        if not isinstance(m, dict):
            continue
        t = m.get("t")
        if not isinstance(t, (int, float)) or isinstance(t, bool) or not math.isfinite(t) or t < 0:
            continue
        user, text = _text(m.get("user"), 40), _text(m.get("text"), 500)
        if not user or not text:
            continue
        kind = m.get("kind") if m.get("kind") in KINDS else "ai"
        msgs.append({"t": round(float(t), 2), "user": user, "text": text, "kind": kind})
    if not msgs:
        raise HTTPException(409, "That chat has no messages to publish.")
    if len(msgs) > MAX_MESSAGES:
        raise HTTPException(413, f"That chat is too long to publish (over {MAX_MESSAGES} messages).")
    msgs.sort(key=lambda m: m["t"])
    pinned = []  # pinned bars from the chat editor ({t_start, t_end, user, text})
    for p in (chat.get("pinned") or [])[:MAX_PINS]:
        if not isinstance(p, dict):
            continue
        a, b = p.get("t_start"), p.get("t_end")
        user, text = _text(p.get("user"), 40), _text(p.get("text"), 500)
        if (user and text and all(isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)
                                  for x in (a, b)) and 0 <= a < b):
            pinned.append({"t_start": round(float(a), 2), "t_end": round(float(b), 2), "user": user, "text": text})
    speaking = {m["user"] for m in msgs} | {p["user"] for p in pinned}
    crowd = []
    for u in chat.get("crowd") or []:
        if not isinstance(u, dict):
            continue
        name = _text(u.get("name"), 40)
        if name not in speaking:
            continue
        entry = {"name": name, "role": u.get("role") if u.get("role") in ROLES else "viewer"}
        if isinstance(u.get("avatar"), str) and COLOR.fullmatch(u["avatar"]):
            entry["avatar"] = u["avatar"]
        crowd.append(entry)
    out = {"version": 1, "style": _text(chat.get("style"), 40), "label": _text(chat.get("label"), 40),
           "accent": chat["accent"] if isinstance(chat.get("accent"), str) and COLOR.fullmatch(chat["accent"]) else None,
           "duration": round(float(chat["duration"]), 2) if isinstance(chat.get("duration"), (int, float))
           and not isinstance(chat.get("duration"), bool) and math.isfinite(chat["duration"]) else msgs[-1]["t"],
           "crowd": crowd, "messages": msgs}
    if pinned:
        out["pinned"] = pinned
    return out


def published_limit(plan: plans.Plan) -> int | None:
    return plans.PUBLISHED_PAGES.get(plan.id, 1)


# ---------- storage helpers ----------

def _new_slug(c: sqlite3.Connection) -> str:
    while True:
        slug = "".join(secrets.choice(_SLUG_ABC) for _ in range(10))
        if not c.execute("SELECT 1 FROM published_pages WHERE slug=?", (slug,)).fetchone():
            return slug


def page_url(slug: str) -> str:
    return f"{config.get().app_url}/w/{slug}"


def page_dict(r: sqlite3.Row) -> dict:
    return {"slug": r["slug"], "url": page_url(r["slug"]), "path": f"/w/{r['slug']}", "job_id": r["job_id"],
            "generation": r["generation"], "youtube_id": r["youtube_id"],
            "youtube_url": f"https://www.youtube.com/watch?v={r['youtube_id']}", "title": r["title"],
            "offset_s": r["offset_s"], "overlay": json.loads(r["overlay_json"] or "{}"), "layout": r["layout"],
            "message_count": r["message_count"], "created_at": r["created_at"], "updated_at": r["updated_at"]}


def _own_page(slug: str, user_id: int) -> sqlite3.Row:
    row = db.one("SELECT * FROM published_pages WHERE slug=? AND user_id=?", (slug, user_id)) \
        if SLUG_RE.fullmatch(slug or "") else None
    if not row:
        raise HTTPException(404, "No published page with that link.")
    return row


def _load_generation_chat(job_id: str, user: sqlite3.Row, generation: int) -> tuple[sqlite3.Row, str, int]:
    """(job, trimmed chat JSON, message count) for a finished generation the user owns."""
    job = db.one("SELECT * FROM jobs WHERE id=? AND user_id=?", (job_id, user["id"]))
    if not job:
        raise HTTPException(404, "Job not found.")
    g = db.one("SELECT n FROM generations WHERE job_id=? AND n=? AND status='done'", (job_id, generation))
    if not g:
        raise HTTPException(404, "No finished chat for that generation.")
    p = chat_path(job_id, g["n"])
    if job["status"] == "purged" or not p.exists():
        raise HTTPException(409, "That chat has already been deleted (chats are kept 30 days); publish a newer one.")
    try:
        chat = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError, UnicodeDecodeError):
        raise HTTPException(409, "That chat file is unreadable; generate it again.")
    trimmed = trim_chat(chat)
    blob = json.dumps(trimmed, ensure_ascii=False, separators=(",", ":"))
    if len(blob.encode("utf-8")) > MAX_CHAT_BYTES:
        raise HTTPException(413, "That chat is too large to publish.")
    return job, blob, len(trimmed["messages"])


# ---------- creator routes ----------

class PublishIn(BaseModel):
    generation: int
    youtube_url: str
    title: str | None = None
    offset_s: float = 0.0
    overlay: dict | None = None
    layout: str = "side"


class PublishUpdate(BaseModel):
    generation: int | None = None
    youtube_url: str | None = None
    title: str | None = None
    offset_s: float | None = None
    overlay: dict | None = None
    layout: str | None = None


def _offset(v: float) -> float:
    if not math.isfinite(v):
        raise HTTPException(422, "offset_s must be a number of seconds.")
    return round(min(OFFSET_MAX, max(-OFFSET_MAX, v)), 2)


def _layout(v: str) -> str:
    if v not in LAYOUTS:
        raise HTTPException(422, "layout must be side or overlay.")
    return v


def _moderate(title: str, overlay: dict) -> None:
    moderate_or_raise([title, overlay.get("sublabel", "")])


@router.post("/api/jobs/{job_id}/publish", status_code=201)
def publish(job_id: str, body: PublishIn, user: sqlite3.Row = Depends(current_user)):
    ratelimit.hit("publish_user", str(user["id"]))
    vid = youtube_id(body.youtube_url)
    layout, offset = _layout(body.layout), _offset(body.offset_s)
    overlay = clean_overlay(body.overlay)
    _, blob, count = _load_generation_chat(job_id, user, body.generation)
    title = engine.clean_text(body.title or "", TITLE_MAX)  # never defaults to the job title (often a file name)
    _moderate(title, overlay)
    plan = plans.for_user(user)
    limit = published_limit(plan)
    t = now()
    from . import referrals  # the page's "Made with" link carries the creator's referral code
    with db.tx() as c:
        used = c.execute("SELECT COUNT(*) FROM published_pages WHERE user_id=?", (user["id"],)).fetchone()[0]
        if limit is not None and used >= limit:
            more = " A pack of minutes allows more." if plan.id == "free" else ""
            raise HTTPException(403, f"You can have {limit} watch page{'s' if limit != 1 else ''} live. "
                                     f"Unpublish one first.{more}")
        slug = _new_slug(c)
        c.execute("INSERT INTO published_pages(slug, user_id, job_id, generation, youtube_id, title, offset_s, "
                  "overlay_json, layout, chat_json, message_count, created_at, updated_at) "
                  "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                  (slug, user["id"], job_id, body.generation, vid, title, offset, json.dumps(overlay), layout, blob,
                   count, t, t))
        referrals.ensure_code(c, user["id"])
        row = c.execute("SELECT * FROM published_pages WHERE slug=?", (slug,)).fetchone()
    return {"page": page_dict(row), "slug": slug, "url": page_url(slug)}


@router.get("/api/published")
def list_published(user: sqlite3.Row = Depends(current_user)):
    rows = db.all_("SELECT * FROM published_pages WHERE user_id=? ORDER BY created_at DESC", (user["id"],))
    limit = published_limit(plans.for_user(user))
    return {"pages": [page_dict(r) for r in rows], "used": len(rows),
            "limit": limit if limit is not None else "unlimited"}


@router.get("/api/published/{slug}")
def get_published(slug: str, user: sqlite3.Row = Depends(current_user)):
    return {"page": page_dict(_own_page(slug, user["id"]))}


@router.put("/api/published/{slug}")
def update_published(slug: str, body: PublishUpdate, user: sqlite3.Row = Depends(current_user)):
    ratelimit.hit("publish_user", str(user["id"]))
    row = _own_page(slug, user["id"])
    sets: dict = {}
    if body.youtube_url is not None:
        sets["youtube_id"] = youtube_id(body.youtube_url)
    if body.layout is not None:
        sets["layout"] = _layout(body.layout)
    if body.offset_s is not None:
        sets["offset_s"] = _offset(body.offset_s)
    overlay = json.loads(row["overlay_json"] or "{}")
    if body.overlay is not None:
        overlay = clean_overlay(body.overlay)
        sets["overlay_json"] = json.dumps(overlay)
    title = row["title"]
    if body.title is not None:
        title = sets["title"] = engine.clean_text(body.title, TITLE_MAX)
    if body.generation is not None and body.generation != row["generation"]:
        _, blob, count = _load_generation_chat(row["job_id"], user, body.generation)
        sets.update(generation=body.generation, chat_json=blob, message_count=count)
    if "title" in sets or "overlay_json" in sets:
        _moderate(title, overlay)
    if sets:
        sets["updated_at"] = now()
        cols = ", ".join(f"{k}=?" for k in sets)
        db.run(f"UPDATE published_pages SET {cols} WHERE id=?", (*sets.values(), row["id"]))
    return {"page": page_dict(_own_page(slug, user["id"]))}


@router.delete("/api/published/{slug}")
def unpublish(slug: str, user: sqlite3.Row = Depends(current_user)):
    ratelimit.hit("publish_user", str(user["id"]))
    row = _own_page(slug, user["id"])
    db.run("DELETE FROM published_pages WHERE id=?", (row["id"],))  # the copied chat goes with it
    return {"ok": True}


# ---------- public ----------

def _public_row(slug: str) -> sqlite3.Row | None:
    if not SLUG_RE.fullmatch(slug or ""):
        return None
    return db.one("SELECT p.*, u.plan AS u_plan, u.subscription_status AS u_status FROM published_pages p "
                  "JOIN users u ON u.id=p.user_id WHERE p.slug=? AND u.banned=0", (slug,))


def _creator(user_id: int) -> dict | None:
    p = db.one("SELECT * FROM creator_profiles WHERE user_id=?", (user_id,))
    if not p:
        return None
    return {"handle": p["handle"], "display_name": p["display_name"], "avatar_url": p["avatar_url"],
            "avatar_color": p["avatar_color"], "dropbox_open": bool(p["dropbox_open"]), "page_url": f"/c/{p['handle']}"}


@router.get("/api/public/watch/{slug}")
def public_watch(slug: str, request: Request):
    ratelimit.hit_ip("watch_ip", request)
    row = _public_row(slug)
    if not row:
        raise HTTPException(404, "This page doesn't exist or was unpublished.")
    # the page owner's limits; user_id lets plans.for_user see bought minutes (a pack holder isn't Free)
    plan = plans.for_user({"plan": row["u_plan"], "subscription_status": row["u_status"], "user_id": row["user_id"]})
    code = db.one("SELECT code FROM referral_codes WHERE user_id=?", (row["user_id"],))
    overlay = json.loads(row["overlay_json"] or "{}")
    overlay.update(label=AI_LABEL, label_scale=1.5 if plan.label_large else 1.0)
    if not plan.label_restyle:  # the label's own colours are paid; without them the player draws the default label
        for k in LABEL_COLOR_KEYS:
            overlay.pop(k, None)
    meta = {"slug": row["slug"], "title": row["title"], "youtube_id": row["youtube_id"], "offset_s": row["offset_s"],
            "layout": row["layout"], "overlay": overlay, "creator": _creator(row["user_id"]),
            "ai_label": AI_LABEL, "message_count": row["message_count"], "updated_at": row["updated_at"],
            "made_with_url": f"/?ref={code['code']}" if code else "/"}
    # chat_json is our own serialisation (trim_chat): splice it in instead of parsing a megabyte per request
    body = json.dumps(meta, ensure_ascii=False)[:-1] + ',"chat":' + row["chat_json"] + "}"
    return Response(body, media_type="application/json",
                    headers={"Cache-Control": "public, max-age=60", "X-Robots-Tag": "noindex"})


# ---------- /w/{slug} HTML with per-page Open Graph tags ----------

def _template() -> str | None:
    p: Path = config.get().web_dir / "w" / "index.html"
    try:
        return p.read_text(encoding="utf-8")
    except OSError:
        return None


def page_html(slug: str) -> Response:
    """The static player shell with title / description / og:image for this page (link previews don't run JS)."""
    tpl = _template()
    if tpl is None:
        return JSONResponse({"detail": "Not found"}, status_code=404)
    if not SLUG_RE.fullmatch(slug or ""):
        return HTMLResponse(tpl)  # /w/index.html?demo=1 and friends: the generic tags
    row = _public_row(slug)
    if not row:
        return HTMLResponse(tpl, status_code=404)
    creator = _creator(row["user_id"])
    who = creator["display_name"] if creator else ""
    title = row["title"] or (f"{who}'s video" if who else "Watch with AI chat")
    desc = (f"Watch {who}'s video with an AI-generated live chat replay (AI SLOP LIVECHAT)." if who else
            "Watch this video with an AI-generated live chat replay (AI SLOP LIVECHAT).")
    # the creator's own video is the picture (YouTube's 480x360 thumbnail)
    meta = pages.share_meta(title=title, page_title=f"{title} · watch with AI chat", description=desc,
                            url=page_url(row["slug"]), kind="video.other", image_size=(480, 360),
                            image=f"https://i.ytimg.com/vi/{row['youtube_id']}/hqdefault.jpg")
    return HTMLResponse(pages.fill_meta(tpl, "W:META", meta))
