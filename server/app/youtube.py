"""YouTube comment import via the official YouTube Data API v3 (commentThreads.list). No scraping, no yt-dlp.

Each page (<= 100 top-level comments) costs 1 quota unit; a key gets 10,000 units per day (reset at midnight
Pacific time). Units are reserved in the database *before* each call so concurrent imports can't overshoot
YOUTUBE_DAILY_UNITS. The API key travels in the X-goog-api-key header, so it never appears in a URL or log line.
"""
from __future__ import annotations

import datetime as dt
import logging
import re
from urllib.parse import parse_qs, urlsplit

import httpx
from fastapi import HTTPException

from . import config, db

log = logging.getLogger("slopchat.youtube")

API = "https://www.googleapis.com/youtube/v3/commentThreads"
MAX_COMMENTS = 500          # per import
PAGE_SIZE = 100
UNITS_PER_PAGE = 1
VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com",
          "www.youtube-nocookie.com"}


class YouTubeError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status, self.message = status, message


def video_id(raw: str) -> str:
    """A video/Short/live URL or a bare 11-character id -> the id. 422 for anything else."""
    s = (raw or "").strip()
    if VIDEO_ID.fullmatch(s):
        return s
    if len(s) > 300:
        raise HTTPException(422, "That doesn't look like a YouTube video link.")
    if "://" not in s:
        s = "https://" + s
    try:
        u = urlsplit(s)
        host = (u.hostname or "").lower()
    except ValueError:
        raise HTTPException(422, "That doesn't look like a YouTube video link.")
    cand = None
    if host in ("youtu.be", "www.youtu.be"):
        cand = u.path.strip("/").split("/")[0]
    elif host in _HOSTS:
        parts = [p for p in u.path.split("/") if p]
        if parts[:1] == ["watch"]:
            cand = (parse_qs(u.query).get("v") or [""])[0]
        elif len(parts) >= 2 and parts[0] in ("shorts", "live", "embed", "v", "e"):
            cand = parts[1]
    if cand and VIDEO_ID.fullmatch(cand):
        return cand
    raise HTTPException(422, "That doesn't look like a YouTube video link.")


# ---------- quota ----------

def quota_day() -> str:
    """YouTube's quota day (midnight to midnight US Pacific time)."""
    try:
        from zoneinfo import ZoneInfo
        return dt.datetime.now(ZoneInfo("America/Los_Angeles")).strftime("%Y-%m-%d")
    except Exception:  # no tz database: UTC-8 errs on the side of an early reset by at most an hour
        return (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=8)).strftime("%Y-%m-%d")


def units_used() -> int:
    row = db.one("SELECT units FROM youtube_quota WHERE day=?", (quota_day(),))
    return int(row["units"]) if row else 0


def reserve_unit(n: int = UNITS_PER_PAGE) -> bool:
    cap = config.get().youtube_daily_units
    with db.tx() as c:
        day = quota_day()
        c.execute("INSERT OR IGNORE INTO youtube_quota(day, units) VALUES(?, 0)", (day,))
        return bool(c.execute("UPDATE youtube_quota SET units=units+? WHERE day=? AND units+?<=?",
                              (n, day, n, cap)).rowcount)


def exhaust_today() -> None:
    """YouTube said the key's quota is gone: stop calling until the quota day turns over."""
    cap = config.get().youtube_daily_units
    with db.tx() as c:
        c.execute("INSERT INTO youtube_quota(day, units) VALUES(?, ?) ON CONFLICT(day) DO UPDATE SET units=?",
                  (quota_day(), cap, cap))


def available() -> bool:
    s = config.get()
    return bool(s.youtube_api_key) and units_used() + UNITS_PER_PAGE <= s.youtube_daily_units


# ---------- API ----------

def _http_get(url: str, params: dict, headers: dict) -> tuple[int, dict]:
    """The only network call (tests replace it). Returns (status, json-or-{})."""
    with httpx.Client(timeout=httpx.Timeout(10.0, connect=5.0), follow_redirects=False) as c:
        r = c.get(url, params=params, headers=headers)
    try:
        data = r.json()
    except ValueError:
        data = {}
    return r.status_code, data if isinstance(data, dict) else {}


def _reason(data: dict) -> str:
    err = data.get("error") or {}
    errs = err.get("errors") or [{}]
    return str((errs[0] or {}).get("reason") or err.get("status") or "")


def fetch_page(vid: str, page_token: str | None) -> dict:
    params = {"part": "snippet", "videoId": vid, "maxResults": PAGE_SIZE, "order": "relevance",
              "textFormat": "plainText"}
    if page_token:
        params["pageToken"] = page_token
    if not reserve_unit():
        raise YouTubeError(429, "YouTube imports have hit today's limit for this site. Try again tomorrow.")
    try:
        status, data = _http_get(API, params, {"X-goog-api-key": config.get().youtube_api_key,
                                               "Accept": "application/json"})
    except httpx.HTTPError as e:
        log.warning("youtube request failed: %s", type(e).__name__)  # never the URL/headers (key)
        raise YouTubeError(502, "Couldn't reach YouTube right now. Try again in a minute.")
    if status == 200:
        return data
    reason = _reason(data)
    log.info("youtube commentThreads %s: %s", status, reason[:60])
    if reason in ("quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded"):
        if reason in ("quotaExceeded", "dailyLimitExceeded"):
            exhaust_today()
        raise YouTubeError(429, "YouTube imports have hit today's limit for this site. Try again tomorrow.")
    if reason == "commentsDisabled":
        raise YouTubeError(422, "Comments are turned off for that video.")
    if status == 404 or reason == "videoNotFound":
        raise YouTubeError(404, "Video not found. Is it private, deleted, or is the link wrong?")
    if status == 403:
        raise YouTubeError(403, "That video's comments aren't available (private, members-only or age-restricted).")
    if status == 400:
        raise YouTubeError(422, "YouTube didn't accept that video id. Check the link.")
    raise YouTubeError(502, "YouTube had a problem answering. Try again in a minute.")


def _likes(raw) -> int | None:
    """snippet.likeCount -> a whole number of likes, or None when YouTube didn't say."""
    try:
        n = int(raw)
    except (TypeError, ValueError):
        return None
    return n if n >= 0 else None


def fetch_comments(vid: str, limit: int = MAX_COMMENTS) -> tuple[list[dict], int, bool]:
    """-> ([{id, name, text, channel, likes}], pages fetched, more_available). Errors on the first page raise;
    errors on later pages keep what was already fetched."""
    out: list[dict] = []
    token: str | None = None
    pages = 0
    more = False
    while len(out) < limit:
        try:
            data = fetch_page(vid, token)
        except YouTubeError:
            if pages == 0:
                raise
            more = True
            break
        pages += 1
        for item in data.get("items") or []:
            try:
                top = item["snippet"]["topLevelComment"]
                sn = top["snippet"]
                out.append({"id": str(top.get("id") or item.get("id") or ""),
                            "name": str(sn.get("authorDisplayName") or ""),
                            "text": str(sn.get("textOriginal") or sn.get("textDisplay") or ""),
                            "channel": str((sn.get("authorChannelId") or {}).get("value") or ""),
                            "likes": _likes(sn.get("likeCount"))})
            except (KeyError, TypeError, AttributeError):
                continue
        token = data.get("nextPageToken")
        if not token or not isinstance(token, str) or len(token) > 500:
            break
    if token and len(out) >= limit:
        more = True
    return out[:limit], pages, more
