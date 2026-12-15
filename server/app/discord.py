"""Discord integration over HTTP interactions: no gateway connection, no bot process.

Discord POSTs every slash command to /api/integrations/discord/interactions, signed with Ed25519. We verify the
signature against DISCORD_PUBLIC_KEY, refuse stale timestamps and replays, and answer within Discord's 3-second
deadline. /slop needs a moderation call that can be slow: if the answer isn't ready after DEFER_AFTER seconds
we send a deferred (ephemeral) response and PATCH the real answer onto it from a background task.

Privacy: Discord user ids are never stored. Rate limits, bans and "who linked this server" use a keyed hash.
The viewer's display name and message text go into the creator's queue like any drop-box comment.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import sqlite3
import time
from urllib.parse import urlencode

import httpx
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse

from . import community, config, db, ingest, plans, ratelimit
from .db import now

log = logging.getLogger("slopchat.discord")
router = APIRouter(prefix="/api/integrations/discord", tags=["integrations"])

API_BASE = "https://discord.com/api/v10"
# interaction types / response types
PING, APPLICATION_COMMAND, AUTOCOMPLETE = 1, 2, 4
R_PONG, R_MESSAGE, R_DEFERRED, R_AUTOCOMPLETE = 1, 4, 5, 8
EPHEMERAL = 1 << 6
MANAGE_GUILD, ADMINISTRATOR = 1 << 5, 1 << 3
MAX_AGE = 300            # seconds a signed request stays valid
MAX_BODY = 64 * 1024     # interaction payloads are a few KB
DEFER_AFTER = 2.0        # Discord wants the first response within 3 s
FOLLOWUP_ATTEMPTS = 5
NO_MENTIONS = {"parse": []}

ratelimit.LIMITS.update({
    "discord_badsig_ip": (30, 600),
    "discord_user": (3, 600),
    "discord_user_day": (40, 86400),
    "discord_guild": (120, 600),
    "discord_link_user": (10, 600),
    "discord_link_guild": (20, 600),
})

CONSENT = ("Heads-up: your message and Discord display name may appear in {who}'s videos with a ✅ badge. "
           "Please don't include personal info.")

# Registered globally by scripts/discord_setup.py. Descriptions are <= 100 characters (Discord's limit).
_GUILD_ONLY = {"contexts": [0], "integration_types": [0]}
COMMANDS = [
    {"name": "slop", "type": 1, **_GUILD_ONLY,
     "description": "Comment for the creator's next video. Text + display name may show with a ✅ badge.",
     "options": [
         {"type": 3, "name": "message", "required": True, "min_length": 1, "max_length": community.TEXT_MAX,
          "description": "Your comment (max 180). No personal info: it may appear in a video with a ✅ badge."},
         {"type": 3, "name": "post", "required": False, "autocomplete": True, "max_length": 100,
          "description": "Reply to one of the creator's posts (optional)"},
     ]},
    {"name": "slop-teaser", "type": 1, **_GUILD_ONLY,
     "description": "See the creator's latest post (only you see the reply)"},
    {"name": "slop-link", "type": 1, **_GUILD_ONLY, "default_member_permissions": str(MANAGE_GUILD),
     "description": "Link this server to an AI Slop Livechat creator (one-time code from their dashboard)",
     "options": [
         {"type": 3, "name": "code", "required": True, "min_length": 8, "max_length": 20,
          "description": "The one-time code shown in the creator's AI Slop Livechat dashboard"},
         {"type": 5, "name": "this_channel_only", "required": False,
          "description": "Only accept /slop in this channel"},
     ]},
    {"name": "slop-channel", "type": 1, **_GUILD_ONLY, "default_member_permissions": str(MANAGE_GUILD),
     "description": "Choose where /slop works in this server",
     "options": [{"type": 3, "name": "where", "required": True, "description": "Where members can use /slop",
                  "choices": [{"name": "Only this channel", "value": "here"},
                              {"name": "Any channel", "value": "anywhere"}]}]},
    {"name": "slop-unlink", "type": 1, **_GUILD_ONLY, "default_member_permissions": str(MANAGE_GUILD),
     "description": "Unlink this server from its AI Slop Livechat creator"},
]


def invite_url(app_id: str) -> str:
    # applications.commands is all HTTP interactions need: no bot user joins the server, no permissions.
    return "https://discord.com/oauth2/authorize?" + urlencode({"client_id": app_id, "scope": "applications.commands"})


@router.get("/info")
def info():
    s = config.get()
    configured = bool(s.discord_app_id and s.discord_public_key)
    return {"configured": configured, "app_id": s.discord_app_id or None,
            "invite_url": invite_url(s.discord_app_id) if configured else None,
            # one-click install that links the server too (discord_oauth.py; needs DISCORD_CLIENT_SECRET)
            "oauth": configured and bool(s.discord_client_secret),
            "commands": [{"name": c["name"], "description": c["description"],
                          "managers_only": "default_member_permissions" in c} for c in COMMANDS]}


# ---------- signature ----------

def verify(public_key_hex: str, signature_hex: str, timestamp: str, body: bytes, t: float | None = None) -> bool:
    """Ed25519 over timestamp + raw body, and the timestamp must be fresh."""
    try:
        key = Ed25519PublicKey.from_public_bytes(bytes.fromhex(public_key_hex))
        sig = bytes.fromhex(signature_hex)
        ts = int(timestamp)
    except (ValueError, TypeError):
        return False
    if len(sig) != 64 or abs((time.time() if t is None else t) - ts) > MAX_AGE:
        return False
    try:
        key.verify(sig, timestamp.encode() + body)
        return True
    except InvalidSignature:
        return False


# ---------- payload helpers ----------

def _options(data: dict) -> dict:
    out = {}
    for o in (data or {}).get("options") or []:
        if isinstance(o, dict) and isinstance(o.get("name"), str):
            out[o["name"]] = o
    return out


def _opt(data: dict, name: str):
    o = _options(data).get(name)
    return o.get("value") if o else None


def _person(p: dict) -> tuple[str | None, str]:
    """-> (discord user id, display name) of whoever ran the command."""
    member = p.get("member") if isinstance(p.get("member"), dict) else None
    user = (member or {}).get("user") or p.get("user") or {}
    if not isinstance(user, dict):
        user = {}
    uid = str(user.get("id") or "") or None
    name = ((member or {}).get("nick") or user.get("global_name") or user.get("username") or "viewer")
    return uid, str(name)


def _can_manage(p: dict) -> bool:
    try:
        perms = int(((p.get("member") or {}).get("permissions")) or 0)
    except (TypeError, ValueError):
        return False
    return bool(perms & (MANAGE_GUILD | ADMINISTRATOR))


_MD = re.compile(r"([\\*_~`|>\[\]()#-])")


def md(s: str) -> str:
    """Escape Discord markdown in text we didn't write (creator names, post titles)."""
    return _MD.sub(r"\\\1", s or "")


def _link(guild_id: str | None) -> sqlite3.Row | None:
    if not guild_id:
        return None
    return db.one("SELECT l.*, u.plan, u.subscription_status, u.banned FROM discord_links l "
                  "JOIN users u ON u.id=l.user_id WHERE l.guild_id=?", (str(guild_id),))


def _creator_name(user_id: int) -> tuple[str, str | None]:
    p = community.own_profile(user_id)
    if not p:
        return "the creator", None
    return p["display_name"] or p["handle"], f"{config.get().app_url}/c/{p['handle']}"


class Refusal(Exception):
    """A friendly ephemeral answer instead of the normal one."""


def _usable_link(p: dict, check_channel: bool = True) -> sqlite3.Row:
    link = _link(p.get("guild_id"))
    if link is None:
        raise Refusal("This server isn't linked to an AI Slop Livechat creator yet. A server manager can link it "
                      "with /slop-link and a code from the creator's dashboard.")
    if link["banned"]:
        raise Refusal("This creator isn't accepting comments right now.")
    if not plans.for_user(link).allows_integration("discord"):
        raise Refusal("This server's AI Slop Livechat link is paused (the creator has no pack of minutes right now).")
    if check_channel and link["restrict_channel"] and link["channel_id"] and \
            str(p.get("channel_id") or "") != link["channel_id"]:
        where = f"#{md(link['channel_name'])}" if link["channel_name"] else "one channel"
        raise Refusal(f"On this server, /slop only works in {where}.")
    return link


def _open_posts(user_id: int, limit: int = 25) -> list[sqlite3.Row]:
    return db.all_("SELECT id, title, body FROM posts WHERE user_id=? AND open=1 AND deleted_at IS NULL "
                   "ORDER BY id DESC LIMIT ?", (user_id, limit))


def _resolve_post(user_id: int, raw) -> int | None:
    if raw is None or str(raw).strip() == "":
        return None
    raw = str(raw).strip()
    post = None
    if raw.isdigit() and len(raw) < 12:
        post = db.one("SELECT * FROM posts WHERE id=? AND user_id=? AND deleted_at IS NULL", (int(raw), user_id))
    if post is None:  # typed a title instead of picking a suggestion
        post = db.one("SELECT * FROM posts WHERE user_id=? AND deleted_at IS NULL AND lower(title)=lower(?) "
                      "ORDER BY id DESC LIMIT 1", (user_id, raw[:100]))
    if post is None:
        raise Refusal("I couldn't find that post. Pick one from the list, or leave `post` empty.")
    if not post["open"]:
        raise Refusal("Comments on that post are closed.")
    return post["id"]


# ---------- commands ----------

def cmd_slop(p: dict) -> str:
    link = _usable_link(p)
    creator = link["user_id"]
    prof = community.own_profile(creator)
    if not prof or not prof["dropbox_open"]:
        raise Refusal("This creator's drop box is closed right now.")
    uid, display = _person(p)
    if not uid:
        raise Refusal("Use /slop inside a server.")
    author = ingest.keyed_hash("discord", uid)
    data = p.get("data") or {}
    raw = _opt(data, "message")
    text = ingest.clean_text(raw if isinstance(raw, str) else "")
    if not text:
        raise Refusal("Add a message: `/slop message:your comment`.")
    if len(text) > community.TEXT_MAX:
        raise Refusal(f"Messages are up to {community.TEXT_MAX} characters.")
    post_id = _resolve_post(creator, _opt(data, "post"))
    try:
        ratelimit.hit("discord_user", author)
        ratelimit.hit("discord_user_day", author)
        ratelimit.hit("discord_guild", str(link["guild_id"]))
        ratelimit.hit("comment_handle", prof["handle"])
    except HTTPException:
        raise Refusal("Slow down a little: you can send another comment in a few minutes.")
    who = md(prof["display_name"] or prof["handle"])
    try:
        res = ingest.add(creator, [ingest.Item(display, text, post_id, author_hash=author)], "discord")
    except HTTPException as e:
        if e.status_code == 503:
            raise Refusal("Couldn't check your message right now. Try again in a minute.")
        raise
    if res.flagged:
        raise Refusal("That message can't be posted (no hate, sexual content, harassment or personal info, please).")
    if res.reasons.get("queue_full"):
        raise Refusal("This creator's queue is full right now. Try again later.")
    # imported, or quietly dropped for a blocked author (they get the same answer: no ban evasion hints)
    return "Sent for review ✅ It might show up in the next video.\n" + CONSENT.format(who=who)


def cmd_teaser(p: dict) -> str:
    link = _usable_link(p, check_channel=False)
    name, url = _creator_name(link["user_id"])
    posts = _open_posts(link["user_id"], 1)
    if not posts:
        return f"{md(name)} has no open post right now. You can still send a general comment with `/slop`."
    post = posts[0]
    body = post["body"] or ""
    if len(body) > 1200:
        body = body[:1200] + "…"
    lines = [f"**{md(post['title'])}**"]
    if body:
        lines.append(md(body))
    lines.append(f"\nReply with `/slop` and pick this post in the `post` option. {CONSENT.format(who=md(name))}")
    if url:
        lines.append(f"<{url}>")
    return "\n".join(lines)


def cmd_link(p: dict) -> str:
    guild = p.get("guild_id")
    if not guild:
        raise Refusal("Run /slop-link inside the server you want to link.")
    if not _can_manage(p):
        raise Refusal("Only members with the Manage Server permission can link this server.")
    uid, _ = _person(p)
    try:
        ratelimit.hit("discord_link_user", ingest.keyed_hash("discord", uid or "?"))
        ratelimit.hit("discord_link_guild", str(guild))
    except HTTPException:
        raise Refusal("Too many attempts. Wait a few minutes and try again.")
    data = p.get("data") or {}
    code = re.sub(r"[^A-Za-z0-9]", "", str(_opt(data, "code") or "")).upper()
    if len(code) != 8:
        raise Refusal("That code doesn't look right. Copy it from your AI Slop Livechat dashboard (Integrations).")
    channel = p.get("channel") if isinstance(p.get("channel"), dict) else {}
    channel_id = str(p.get("channel_id") or channel.get("id") or "") or None
    channel_name = ingest.clean_text(str(channel.get("name") or ""))[:100] or None
    only_here = bool(_opt(data, "this_channel_only"))
    t = now()
    with db.tx() as c:
        row = c.execute("SELECT * FROM link_codes WHERE code_hash=? AND kind='discord' AND used_at IS NULL "
                        "AND expires_at>?", (ingest.keyed_hash("linkcode", code), t)).fetchone()
        if row is None:
            raise Refusal("That code is invalid or expired. Generate a new one in the dashboard (they last 10 minutes).")
        owner = c.execute("SELECT * FROM users WHERE id=?", (row["user_id"],)).fetchone()
        if owner is None or owner["banned"] or not plans.for_user(owner).allows_integration("discord"):
            raise Refusal("That account can't link a Discord server (Discord needs a pack of minutes).")
        other = c.execute("SELECT user_id FROM discord_links WHERE guild_id=?", (str(guild),)).fetchone()
        if other and other["user_id"] != row["user_id"]:
            raise Refusal("This server is already linked to another creator. Run /slop-unlink first, or ask "
                          "them to unlink it in their dashboard.")
        if not c.execute("UPDATE link_codes SET used_at=? WHERE code_hash=? AND used_at IS NULL",
                         (t, row["code_hash"])).rowcount:
            raise Refusal("That code was already used. Generate a new one in the dashboard.")
        # one creator <-> one server: a new link replaces the creator's previous one
        c.execute("DELETE FROM discord_links WHERE user_id=? AND guild_id!=?", (row["user_id"], str(guild)))
        c.execute("INSERT INTO discord_links(guild_id, user_id, channel_id, channel_name, restrict_channel, "
                  "linked_by_hash, created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(guild_id) DO UPDATE SET "
                  "channel_id=excluded.channel_id, channel_name=excluded.channel_name, "
                  "restrict_channel=excluded.restrict_channel, linked_by_hash=excluded.linked_by_hash",
                  (str(guild), row["user_id"], channel_id, channel_name, int(only_here and bool(channel_id)),
                   ingest.keyed_hash("discord", uid or "?"), t))
    name, url = _creator_name(row["user_id"])
    where = f" in #{md(channel_name)}" if only_here and channel_name else ""
    return (f"Linked ✅ Comments sent with `/slop`{where} now go to {md(name)}'s review queue"
            f"{f' (<{url}>)' if url else ''}. Members can try `/slop-teaser` to see the latest post.")


def cmd_channel(p: dict) -> str:
    if not _can_manage(p):
        raise Refusal("Only members with the Manage Server permission can change this.")
    link = _link(p.get("guild_id"))
    if link is None:
        raise Refusal("This server isn't linked yet. Use /slop-link first.")
    where = _opt(p.get("data") or {}, "where")
    if where == "here":
        channel = p.get("channel") if isinstance(p.get("channel"), dict) else {}
        cid = str(p.get("channel_id") or channel.get("id") or "") or None
        if not cid:
            raise Refusal("Run this inside the channel you want to use.")
        cname = ingest.clean_text(str(channel.get("name") or ""))[:100] or None
        db.run("UPDATE discord_links SET channel_id=?, channel_name=?, restrict_channel=1 WHERE guild_id=?",
               (cid, cname, link["guild_id"]))
        return f"Done: /slop now only works in {'#' + md(cname) if cname else 'this channel'}."
    db.run("UPDATE discord_links SET restrict_channel=0 WHERE guild_id=?", (link["guild_id"],))
    return "Done: /slop works in every channel of this server."


def cmd_unlink(p: dict) -> str:
    if not _can_manage(p):
        raise Refusal("Only members with the Manage Server permission can unlink this server.")
    if not db.one("SELECT 1 FROM discord_links WHERE guild_id=?", (str(p.get("guild_id") or ""),)):
        return "This server isn't linked to anyone."
    db.run("DELETE FROM discord_links WHERE guild_id=?", (str(p.get("guild_id")),))
    return "Unlinked. /slop won't send comments anywhere until a server manager links a creator again."


HANDLERS = {"slop": cmd_slop, "slop-teaser": cmd_teaser, "slop-link": cmd_link,
            "slop-channel": cmd_channel, "slop-unlink": cmd_unlink}


def run_command(p: dict) -> str:
    """Never raises: every problem becomes a friendly sentence."""
    name = str((p.get("data") or {}).get("name") or "")
    fn = HANDLERS.get(name)
    if fn is None:
        return "I don't know that command (yet)."
    try:
        return fn(p)
    except Refusal as r:
        return str(r)
    except Exception as e:
        log.error("discord command %s failed: %s", name, type(e).__name__, exc_info=e)
        return "Something went wrong on our side. Please try again in a minute."


def autocomplete(p: dict) -> list[dict]:
    link = _link(p.get("guild_id"))
    if link is None or link["banned"] or not plans.for_user(link).allows_integration("discord"):
        return []
    typed = ""
    for o in _options(p.get("data") or {}).values():
        if o.get("focused"):
            typed = str(o.get("value") or "").lower()[:100]
    out = []
    for r in _open_posts(link["user_id"], 50):
        if typed and typed not in r["title"].lower():
            continue
        title = re.sub(r"\s+", " ", r["title"]).strip()[:100] or f"Post {r['id']}"
        out.append({"name": title, "value": str(r["id"])})
        if len(out) == 25:
            break
    return out


# ---------- responses ----------

def message(content: str) -> dict:
    return {"type": R_MESSAGE, "data": {"content": content[:2000], "flags": EPHEMERAL,
                                       "allowed_mentions": NO_MENTIONS}}


_TOKEN = re.compile(r"^[A-Za-z0-9._-]{20,500}$")
_ID = re.compile(r"^\d{5,25}$")
_tasks: set[asyncio.Task] = set()


def outbound_allowed() -> bool:
    """Real calls to discord.com only from a production server with a real Discord app configured. A dev or test
    server (APP_ENV other than production, or no DISCORD_APP_ID) logs what it would have sent instead."""
    s = config.get()
    return not s.dev and bool(s.discord_app_id)


async def _http_patch(url: str, body: dict) -> tuple[int, dict]:
    """The only outbound Discord call (tests replace it). No auth header: the interaction token is the auth."""
    if not outbound_allowed():
        log.info("dev: Discord follow-up NOT sent (no outbound calls outside production): %r",
                 str(body.get("content", ""))[:200])  # never the URL (it holds the token)
        return 200, {}
    async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=5.0)) as c:
        r = await c.patch(url, json=body)
    try:
        data = r.json()
    except ValueError:
        data = {}
    return r.status_code, data if isinstance(data, dict) else {}


async def send_followup(app_id: str, token: str, content: str) -> bool:
    """Replace the deferred "thinking..." message with the real answer. Retries while Discord hasn't processed
    the deferral yet (404), on rate limits (429, honouring retry_after) and on 5xx."""
    if not _ID.fullmatch(app_id or "") or not _TOKEN.fullmatch(token or ""):
        return False
    url = f"{API_BASE}/webhooks/{app_id}/{token}/messages/@original"
    body = {"content": content[:2000], "allowed_mentions": NO_MENTIONS}
    delay = 0.5
    for attempt in range(FOLLOWUP_ATTEMPTS):
        try:
            status, data = await _http_patch(url, body)
        except httpx.HTTPError as e:
            status, data = 0, {}
            log.warning("discord follow-up failed: %s", type(e).__name__)  # never the URL (it holds the token)
        if 200 <= status < 300:
            return True
        if status == 429:
            try:
                wait = float(data.get("retry_after", delay))
            except (TypeError, ValueError):
                wait = delay
            await asyncio.sleep(min(max(wait, 0.1), 10.0))
            continue
        if status in (0, 404) or status >= 500:
            await asyncio.sleep(delay)
            delay = min(delay * 2, 8.0)
            continue
        log.warning("discord follow-up refused: HTTP %s", status)
        return False
    log.warning("discord follow-up gave up after %s attempts", FOLLOWUP_ATTEMPTS)
    return False


async def _finish_later(work: asyncio.Future, app_id: str, token: str) -> None:
    try:
        content = await work
    except Exception as e:
        log.error("deferred discord command failed: %s", type(e).__name__)
        content = "Something went wrong on our side. Please try again in a minute."
    await send_followup(app_id, token, content)


def _spawn(coro) -> None:
    task = asyncio.ensure_future(coro)
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


# ---------- endpoint ----------

@router.post("/interactions")
async def interactions(request: Request):
    s = config.get()
    if not s.discord_public_key:
        return JSONResponse({"detail": "Discord isn't set up on this server."}, status_code=503)
    raw_len = request.headers.get("content-length", "")
    if raw_len.isdigit() and int(raw_len) > MAX_BODY:
        return JSONResponse({"detail": "Request body too large."}, status_code=413)
    body = await request.body()
    if len(body) > MAX_BODY:
        return JSONResponse({"detail": "Request body too large."}, status_code=413)
    sig = request.headers.get("x-signature-ed25519", "")
    ts = request.headers.get("x-signature-timestamp", "")
    if not verify(s.discord_public_key, sig, ts, body):
        ratelimit.hit_ip("discord_badsig_ip", request)
        return JSONResponse({"detail": "invalid request signature"}, status_code=401)
    try:
        p = json.loads(body)
    except ValueError:
        return JSONResponse({"detail": "Invalid JSON."}, status_code=400)
    if not isinstance(p, dict):
        return JSONResponse({"detail": "Invalid payload."}, status_code=400)
    kind = p.get("type")
    if kind == PING:
        return JSONResponse({"type": R_PONG})
    app_id = str(p.get("application_id") or "")
    if s.discord_app_id and app_id != s.discord_app_id:
        return JSONResponse({"detail": "invalid request signature"}, status_code=401)
    iid = str(p.get("id") or "")
    if not _ID.fullmatch(iid):
        return JSONResponse({"detail": "Invalid payload."}, status_code=400)
    if kind == AUTOCOMPLETE:
        choices = await asyncio.to_thread(autocomplete, p)
        return JSONResponse({"type": R_AUTOCOMPLETE, "data": {"choices": choices}})
    if kind != APPLICATION_COMMAND:
        return JSONResponse(message("That interaction isn't supported."))

    def first_time() -> bool:  # a captured, still-fresh request replayed at us does nothing
        with db.tx() as c:
            return bool(c.execute("INSERT OR IGNORE INTO used_challenges(sig, expires_at) VALUES(?, ?)",
                                  (f"discord:{iid}", now() + MAX_AGE * 2 + 60)).rowcount)
    if not await asyncio.to_thread(first_time):
        return JSONResponse(message("Already handled."))

    work = asyncio.ensure_future(asyncio.to_thread(run_command, p))
    try:
        content = await asyncio.wait_for(asyncio.shield(work), DEFER_AFTER)
    except asyncio.TimeoutError:
        _spawn(_finish_later(work, app_id, str(p.get("token") or "")))
        return JSONResponse({"type": R_DEFERRED, "data": {"flags": EPHEMERAL}})
    return JSONResponse(message(content))
