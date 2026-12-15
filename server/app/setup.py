"""Easy setup (/start): a tiny per-user progress record, the YouTube channel lookup that pre-fills the drop page,
and a handle availability check.

- GET/PUT /api/setup: where the creator is in the guided setup (resumable on any device) plus the facts the wizard
  needs in one call (plan, drop page, Discord/YouTube availability).
- POST /api/setup/youtube-channel: a channel URL / @handle / video URL -> channel title, avatar, a free drop-page
  handle and the latest upload, via the official YouTube Data API v3 (channels.list + playlistItems.list, and
  videos.list for a video link: 1 quota unit each, reserved through youtube.py's daily guard). Results are cached
  in memory for an hour. Only the channel and video *ids* are stored (in the setup record), never titles.
- GET /api/setup/handle?h=: is this drop-page handle valid and free? Offers alternatives when it isn't.
"""
from __future__ import annotations

import json
import logging
import re
import sqlite3
import threading
import time
from collections import OrderedDict
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from . import community, config, db, discord_oauth, plans, ratelimit, youtube
from .auth import current_user
from .db import now

log = logging.getLogger("slopchat.setup")
router = APIRouter(prefix="/api/setup", tags=["setup"])

# The setup record lives in its own small table (created with the schema on startup; see db.init).
db.INDEXES.append("CREATE TABLE IF NOT EXISTS setup_state (user_id INTEGER PRIMARY KEY REFERENCES users(id), "
                  "state_json TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL)")

STEPS = ("account", "make", "channel", "community", "biolink", "first", "done")
# web/js/overlay-presets.js CONTENT_PRESETS ids
PRESETS = ("fortnite", "minecraft", "valorant", "cs2", "apex", "rocketleague", "lol", "gtarp", "chatting", "irl",
           "reaction", "shorts")
CHANNEL_ID = re.compile(r"^UC[A-Za-z0-9_-]{22}$")
YT_HANDLE = re.compile(r"^[A-Za-z0-9._-]{3,30}$")
API_ROOT = "https://www.googleapis.com/youtube/v3"
CACHE_TTL = 3600
CACHE_MAX = 512

ratelimit.LIMITS.update({
    "setup_write_user": (120, 3600),
    "setup_yt_user": (12, 3600),
    "setup_yt_user_day": (40, 86400),
    "setup_handle_user": (60, 600),
})


# ---------- the setup record ----------

def load_state(user_id: int) -> dict:
    row = db.one("SELECT state_json FROM setup_state WHERE user_id=?", (user_id,))
    try:
        st = json.loads(row["state_json"]) if row else {}
    except ValueError:
        st = {}
    return st if isinstance(st, dict) else {}


def save_state(user_id: int, patch: dict) -> dict:
    with db.tx() as c:
        row = c.execute("SELECT state_json FROM setup_state WHERE user_id=?", (user_id,)).fetchone()
        try:
            st = json.loads(row["state_json"]) if row else {}
        except ValueError:
            st = {}
        st = {**(st if isinstance(st, dict) else {}), **patch, "v": 1}
        st = {k: v for k, v in st.items() if v is not None}  # None = clear
        if len(json.dumps(st)) > 4096:
            raise HTTPException(413, "Setup state is too big.")
        c.execute("INSERT INTO setup_state(user_id, state_json, updated_at) VALUES(?,?,?) ON CONFLICT(user_id) "
                  "DO UPDATE SET state_json=excluded.state_json, updated_at=excluded.updated_at",
                  (user_id, json.dumps(st, separators=(",", ":")), now()))
    return st


def facts(user: sqlite3.Row) -> dict:
    s = config.get()
    plan = plans.for_user(user)
    prof = community.own_profile(user["id"])
    link = db.one("SELECT label FROM discord_links WHERE user_id=?", (user["id"],))
    counts = db.one("SELECT (SELECT COUNT(*) FROM posts WHERE user_id=? AND deleted_at IS NULL AND open=1) posts, "
                    "(SELECT COUNT(*) FROM jobs WHERE user_id=?) jobs", (user["id"], user["id"]))
    return {
        "plan": plan.id,
        "allowed": {k: plan.allows_integration(k) for k in plans.INTEGRATIONS},
        "profile": community.profile_dict(prof) if prof else None,
        "suggested_handle": None if prof else community.suggest_handle(user["email"]),
        "discord": {"configured": bool(s.discord_app_id and s.discord_public_key), "oauth": discord_oauth.configured(),
                    "linked": link is not None, "label": link["label"] if link else None},
        "youtube": {"configured": bool(s.youtube_api_key), "available": youtube.available()},
        "open_posts": counts["posts"], "jobs": counts["jobs"],
    }


@router.get("")
def get_setup(user: sqlite3.Row = Depends(current_user)):
    return {"state": load_state(user["id"]), "steps": list(STEPS), "presets": list(PRESETS), "facts": facts(user)}


class SetupIn(BaseModel):
    step: str | None = None
    done: list[str] | None = Field(default=None, max_length=len(STEPS))
    skipped: list[str] | None = Field(default=None, max_length=len(STEPS))
    preset: str | None = Field(default=None, max_length=20)          # "" clears it
    channel_id: str | None = Field(default=None, max_length=24)      # "" clears it
    latest_video_id: str | None = Field(default=None, max_length=11)
    finished: bool | None = None


@router.put("")
def put_setup(body: SetupIn, user: sqlite3.Row = Depends(current_user)):
    ratelimit.hit("setup_write_user", str(user["id"]))
    patch: dict = {}
    if body.step is not None:
        if body.step not in STEPS:
            raise HTTPException(422, "Unknown setup step.")
        patch["step"] = body.step
    for key in ("done", "skipped"):
        val = getattr(body, key)
        if val is not None:
            if any(v not in STEPS for v in val):
                raise HTTPException(422, "Unknown setup step.")
            patch[key] = [s for s in STEPS if s in set(val)]
    if body.preset is not None:
        if body.preset and body.preset not in PRESETS:
            raise HTTPException(422, "Unknown preset.")
        patch["preset"] = body.preset or None
    if body.channel_id is not None:
        if body.channel_id and not CHANNEL_ID.fullmatch(body.channel_id):
            raise HTTPException(422, "That isn't a YouTube channel id.")
        patch["channel_id"] = body.channel_id or None
    if body.latest_video_id is not None:
        if body.latest_video_id and not youtube.VIDEO_ID.fullmatch(body.latest_video_id):
            raise HTTPException(422, "That isn't a YouTube video id.")
        patch["latest_video_id"] = body.latest_video_id or None
    if body.finished is not None:
        patch["finished_at"] = now() if body.finished else None
    if not patch:
        return {"state": load_state(user["id"])}
    return {"state": save_state(user["id"], patch)}  # a None in the patch clears that key


# ---------- drop-page handles ----------

def normalize_handle(raw: str) -> str:
    s = (raw or "").strip().lower().lstrip("@")
    s = re.sub(r"[\s.]+", "-", s)
    s = re.sub(r"[^a-z0-9_-]", "", s)
    s = re.sub(r"-{2,}", "-", s).strip("-_")
    return s[:30].strip("-_")


def handle_problem(c: sqlite3.Connection, handle: str, user_id: int) -> str | None:
    """None if `handle` is usable by this user, else a short reason."""
    if not community.HANDLE_RE.fullmatch(handle):
        return "Use 3-30 characters: a-z, 0-9, - and _."
    own = c.execute("SELECT handle FROM creator_profiles WHERE user_id=?", (user_id,)).fetchone()
    if own and own["handle"] == handle:
        return None
    if community.handle_reserved(handle):
        return "That word is reserved."
    if community.handle_unavailable(c, handle, user_id):
        return "Taken (or too close to one that is)."
    return None


def alternatives(base: str, user_id: int, n: int = 3) -> list[str]:
    base = normalize_handle(base)[:24] or "creator"
    if len(base) < 3:
        base = f"{base}tv"
    cands = [base, f"{base}tv", f"{base}live", f"{base}plays", f"{base}-yt", f"its{base}", f"{base}clips"]
    cands += [f"{base}{d}" for d in (1, 7, 22, 99, 101, 777)]
    out: list[str] = []
    with db.read() as c:
        for cand in cands:
            cand = cand[:30]
            if cand not in out and handle_problem(c, cand, user_id) is None:
                out.append(cand)
            if len(out) >= n:
                break
    return out


@router.get("/handle")
def check_handle(h: str = "", user: sqlite3.Row = Depends(current_user)):
    ratelimit.hit("setup_handle_user", str(user["id"]))
    handle = normalize_handle(h[:60])
    with db.read() as c:
        problem = handle_problem(c, handle, user["id"])
    out = {"handle": handle, "valid": bool(community.HANDLE_RE.fullmatch(handle)), "available": problem is None,
           "message": problem}
    if problem:
        out["alternatives"] = alternatives(handle or user["email"].split("@")[0], user["id"])
    return out


# ---------- YouTube channel lookup ----------

class YTError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status, self.message = status, message


def parse_channel_input(raw: str) -> tuple[str, str]:
    """-> (kind, value) with kind in handle | id | username | video. 422 when it can't be a channel."""
    s = (raw or "").strip()
    bad = HTTPException(422, "Paste your channel link (youtube.com/@you), your @handle, or a link to one of your videos.")
    if not s or len(s) > 300:
        raise bad
    if CHANNEL_ID.fullmatch(s):
        return "id", s
    if s.startswith("@"):
        if YT_HANDLE.fullmatch(s[1:]):
            return "handle", s[1:]
        raise bad
    looks_url = "/" in s or s.lower().startswith(("youtube.", "www.", "m.", "youtu.be", "http"))
    if not looks_url:
        if YT_HANDLE.fullmatch(s):
            return "handle", s
        raise bad
    url = s if "://" in s else "https://" + s
    try:
        u = urlsplit(url)
        host = (u.hostname or "").lower()
    except ValueError:
        raise bad
    if host in ("youtu.be", "www.youtu.be"):
        return "video", youtube.video_id(url)
    if host not in ("youtube.com", "www.youtube.com", "m.youtube.com"):
        raise bad
    parts = [p for p in u.path.split("/") if p]
    if not parts:
        raise bad
    first = parts[0]
    if first.startswith("@") and YT_HANDLE.fullmatch(first[1:]):
        return "handle", first[1:]
    if first == "channel" and len(parts) > 1 and CHANNEL_ID.fullmatch(parts[1]):
        return "id", parts[1]
    if first == "user" and len(parts) > 1 and YT_HANDLE.fullmatch(parts[1]):
        return "username", parts[1]
    if first == "c" and len(parts) > 1 and YT_HANDLE.fullmatch(parts[1]):
        return "handle", parts[1]   # old custom URLs usually match the channel's handle
    if first in ("watch", "shorts", "live", "embed"):
        return "video", youtube.video_id(url)
    raise bad


def _call(endpoint: str, params: dict) -> dict:
    """One YouTube Data API call (1 quota unit, reserved first). The key goes in a header, never a URL or log."""
    if not youtube.reserve_unit(1):
        raise YTError(429, "YouTube lookups have hit today's limit. Fill in your details by hand for now.")
    try:
        status, data = youtube._http_get(f"{API_ROOT}/{endpoint}", params,
                                         {"X-goog-api-key": config.get().youtube_api_key, "Accept": "application/json"})
    except httpx.HTTPError as e:
        log.warning("youtube %s failed: %s", endpoint, type(e).__name__)
        raise YTError(502, "Couldn't reach YouTube right now. Try again in a minute, or fill it in by hand.")
    if status == 200:
        return data
    reason = youtube._reason(data)
    log.info("youtube %s %s: %s", endpoint, status, reason[:60])
    if reason in ("quotaExceeded", "dailyLimitExceeded"):
        youtube.exhaust_today()
    if reason in ("quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded"):
        raise YTError(429, "YouTube lookups have hit today's limit. Fill in your details by hand for now.")
    if status == 404 or reason in ("playlistNotFound", "channelNotFound", "videoNotFound"):
        raise YTError(404, "We couldn't find that on YouTube.")
    raise YTError(502, "YouTube had a problem answering. Try again in a minute, or fill it in by hand.")


def _thumb(thumbs) -> str | None:
    if not isinstance(thumbs, dict):
        return None
    for size in ("high", "medium", "default"):
        url = (thumbs.get(size) or {}).get("url") if isinstance(thumbs.get(size), dict) else None
        if isinstance(url, str) and url.startswith("https://") and community.AVATAR_URL.fullmatch(url) and len(url) <= 400:
            return url
    return None


def lookup_channel(kind: str, value: str) -> dict:
    if kind == "video":
        data = _call("videos", {"part": "snippet", "id": value, "fields": "items(snippet(channelId))"})
        items = data.get("items") or []
        cid = str(((items[0] if items else {}).get("snippet") or {}).get("channelId") or "")
        if not CHANNEL_ID.fullmatch(cid):
            raise YTError(404, "We couldn't find that video. Is it public?")
        kind, value = "id", cid
    params = {"part": "snippet,contentDetails",
              "fields": "items(id,snippet(title,customUrl,thumbnails),contentDetails(relatedPlaylists(uploads)))"}
    params[{"handle": "forHandle", "id": "id", "username": "forUsername"}[kind]] = "@" + value if kind == "handle" else value
    data = _call("channels", params)
    items = data.get("items") or []
    if not items or not isinstance(items[0], dict):
        raise YTError(404, "We couldn't find that channel. Check the spelling of the @handle.")
    ch = items[0]
    sn = ch.get("snippet") or {}
    cid = str(ch.get("id") or "")
    if not CHANNEL_ID.fullmatch(cid):
        raise YTError(404, "We couldn't find that channel.")
    custom = str(sn.get("customUrl") or "").lstrip("@")
    out = {"channel_id": cid, "title": str(sn.get("title") or "")[:100], "handle": custom[:30] or None,
           "avatar_url": _thumb(sn.get("thumbnails")), "latest_video": None}
    uploads = str(((ch.get("contentDetails") or {}).get("relatedPlaylists") or {}).get("uploads") or "")
    if re.fullmatch(r"[A-Za-z0-9_-]{10,40}", uploads):
        try:
            pl = _call("playlistItems", {"part": "snippet", "playlistId": uploads, "maxResults": 1,
                                         "fields": "items(snippet(title,thumbnails,resourceId(videoId)))"})
        except YTError as e:
            if e.status != 404:
                raise
            pl = {}
        first = (pl.get("items") or [None])[0]
        if isinstance(first, dict):
            psn = first.get("snippet") or {}
            vid = str((psn.get("resourceId") or {}).get("videoId") or "")
            if youtube.VIDEO_ID.fullmatch(vid):
                out["latest_video"] = {"id": vid, "title": str(psn.get("title") or "")[:200],
                                       "thumb": _thumb(psn.get("thumbnails")),
                                       "url": f"https://www.youtube.com/watch?v={vid}"}
    return out


class _Cache:
    def __init__(self):
        self.lock = threading.Lock()
        self.items: OrderedDict[str, tuple[float, dict]] = OrderedDict()

    def get(self, key: str) -> dict | None:
        with self.lock:
            hit = self.items.get(key)
            if not hit or hit[0] < time.monotonic():
                self.items.pop(key, None)
                return None
            self.items.move_to_end(key)
            return hit[1]

    def put(self, key: str, val: dict) -> None:
        with self.lock:
            self.items[key] = (time.monotonic() + CACHE_TTL, val)
            self.items.move_to_end(key)
            while len(self.items) > CACHE_MAX:
                self.items.popitem(last=False)

    def clear(self) -> None:
        with self.lock:
            self.items.clear()


CACHE = _Cache()


class ChannelIn(BaseModel):
    input: str = Field(min_length=1, max_length=300)


@router.post("/youtube-channel")
def youtube_channel(body: ChannelIn, user: sqlite3.Row = Depends(current_user)):
    if not config.get().youtube_api_key:
        raise HTTPException(503, "Channel lookup isn't available yet. Fill in your details by hand.")
    kind, value = parse_channel_input(body.input)
    key = f"{kind}:{value.lower() if kind != 'id' and kind != 'video' else value}"
    found = CACHE.get(key)
    if found is None:
        ratelimit.hit("setup_yt_user", str(user["id"]))
        ratelimit.hit("setup_yt_user_day", str(user["id"]))
        try:
            found = lookup_channel(kind, value)
        except YTError as e:
            raise HTTPException(e.status, e.message)
        CACHE.put(key, found)
    prof = community.own_profile(user["id"])
    base = found["handle"] or found["title"] or user["email"].split("@")[0]
    if prof:  # already has a drop page: keep it, but say what the channel would suggest
        suggestion, available = prof["handle"], True
        alts = []
    else:
        alts = alternatives(base, user["id"], 4)
        suggestion = alts[0] if alts else community.suggest_handle(user["email"])
        available = bool(alts) and alts[0] == normalize_handle(base)[:30]
        alts = alts[1:]
    save_state(user["id"], {"channel_id": found["channel_id"],
                            "latest_video_id": (found["latest_video"] or {}).get("id")})
    plan = plans.for_user(user)
    return {**found, "handle_suggestion": suggestion, "handle_available": available,
            "handle_alternatives": alts, "has_profile": prof is not None,
            "can_import": plan.allows_integration("youtube") and youtube.available()}
