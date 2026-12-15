"""One-click "Add to Discord": OAuth2 install with a redirect back to us, which links the chosen server.

Flow: the signed-in creator asks for a URL (POST .../discord/oauth/start) -> Discord's own authorize screen with its
server picker (scope applications.commands: still no bot user, no permissions) -> Discord redirects the browser to
GET /api/integrations/discord/oauth/callback?code&state&guild_id -> we exchange the code server-to-server with
DISCORD_CLIENT_SECRET, learn which server it was, link it exactly like `/slop-link` does (same discord_links
row), and send the browser back to /start/?discord=linked (or the dashboard).

`state` = "{user id}.{expiry}.{nonce}.{return}.{HMAC}" signed with APP_SECRET: it must verify, be unexpired
(10 minutes), be used once (used_challenges), and belong to the account signed in at callback time. The access
token is used for at most one call and never stored; codes, tokens and the secret are never logged (main.py also
redacts code=/state= from the access log).

Which server? Discord puts a `guild` object in the token response for server installs; we trust only that (it
comes server-to-server). The `guilds` scope is also requested so that, if a token response ever lacks it, the
redirect's guild_id is accepted only when /users/@me/guilds says this person owns or manages that server. That scope
is read once and the token discarded, so we never keep a list of anyone's servers.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import secrets
import sqlite3
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

from . import community, config, db, engine, ingest, plans, ratelimit
from .auth import current_user, optional_user
from .db import now
from .discord import ADMINISTRATOR, API_BASE, MANAGE_GUILD

log = logging.getLogger("slopchat.discord_oauth")
router = APIRouter(tags=["integrations"])

AUTHORIZE_URL = "https://discord.com/oauth2/authorize"
TOKEN_URL = f"{API_BASE}/oauth2/token"
MY_GUILDS_URL = f"{API_BASE}/users/@me/guilds"
SCOPES = "applications.commands guilds"
STATE_TTL = 600
CALLBACK_PATH = "/api/integrations/discord/oauth/callback"
RETURNS = {"s": "/start/?discord={r}#community", "d": "/dashboard.html?discord={r}#integrations"}
RESULTS = ("linked", "cancelled", "expired", "signin", "error", "taken", "plan", "noguild", "config")

ratelimit.LIMITS.update({
    "discord_oauth_user": (20, 3600),
    "discord_oauth_cb_ip": (30, 600),
})


def configured() -> bool:
    s = config.get()
    return bool(s.discord_app_id and s.discord_public_key and s.discord_client_secret)


def redirect_uri() -> str:
    return config.get().app_url + CALLBACK_PATH


# ---------- signed one-time state ----------

def _sig(body: str) -> str:
    mac = hmac.new(config.get().app_secret, f"discord-oauth:{body}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac[:24]).decode().rstrip("=")


def make_state(user_id: int, ret: str = "s", t: int | None = None) -> str:
    body = f"{int(user_id)}.{(t or now()) + STATE_TTL}.{secrets.token_urlsafe(12)}.{ret if ret in RETURNS else 's'}"
    return f"{body}.{_sig(body)}"


class StateError(Exception):
    def __init__(self, result: str, ret: str = "s"):
        super().__init__(result)
        self.result, self.ret = result, ret


def parse_state(raw: str) -> tuple[int, int, str, str]:
    """-> (user id, expiry, nonce, return key). Signature and shape only; expiry/use are checked by the caller."""
    try:
        uid, exp, nonce, ret, sig = (raw or "").split(".")
        uid_i, exp_i = int(uid), int(exp)
    except (ValueError, AttributeError):
        raise StateError("error")
    if len(raw) > 200 or ret not in RETURNS or not hmac.compare_digest(sig, _sig(f"{uid}.{exp}.{nonce}.{ret}")):
        raise StateError("error")
    return uid_i, exp_i, nonce, ret


def _spend(nonce: str, exp: int) -> bool:
    with db.tx() as c:
        return bool(c.execute("INSERT OR IGNORE INTO used_challenges(sig, expires_at) VALUES(?, ?)",
                              (f"discord-oauth:{nonce}", exp + 60)).rowcount)


# ---------- start ----------

class StartIn(BaseModel):
    return_to: str = "start"   # start | dashboard


@router.post("/api/creator/integrations/discord/oauth/start")
def oauth_start(body: StartIn | None = None, user: sqlite3.Row = Depends(current_user)):
    ingest.require_plan(user, "discord")
    if not configured():
        raise HTTPException(503, "One-click Discord isn't available yet. Use the link code instead.")
    ratelimit.hit("discord_oauth_user", str(user["id"]))
    if not community.own_profile(user["id"]):
        raise HTTPException(409, "Pick your drop-page handle first, then add Discord.")
    ret = "d" if body and body.return_to == "dashboard" else "s"
    s = config.get()
    url = AUTHORIZE_URL + "?" + urlencode({
        "client_id": s.discord_app_id, "scope": SCOPES, "response_type": "code",
        "redirect_uri": redirect_uri(), "state": make_state(user["id"], ret),
        "integration_type": "0",   # install to a server (Discord shows its server picker)
    })
    return {"url": url, "expires_in": STATE_TTL, "redirect_uri": redirect_uri()}


# ---------- Discord HTTP (tests replace these two) ----------

async def _exchange(code: str) -> tuple[int, dict]:
    s = config.get()
    data = {"grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri(),
            "client_id": s.discord_app_id, "client_secret": s.discord_client_secret}
    async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=5.0), follow_redirects=False) as c:
        r = await c.post(TOKEN_URL, data=data, headers={"Accept": "application/json"})
    try:
        out = r.json()
    except ValueError:
        out = {}
    return r.status_code, out if isinstance(out, dict) else {}


async def _my_guilds(access_token: str) -> tuple[int, list]:
    async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=5.0), follow_redirects=False) as c:
        r = await c.get(MY_GUILDS_URL, headers={"Authorization": f"Bearer {access_token}"})
    try:
        out = r.json()
    except ValueError:
        out = []
    return r.status_code, out if isinstance(out, list) else []


# ---------- linking (same table and rules as /slop-link) ----------

def link_guild(user_id: int, guild_id: str, name: str | None) -> str:
    """-> "linked" | "taken" | "plan". One server <-> one creator; a new link replaces the creator's old one."""
    label = engine.clean_text(name or "", 40) or None
    with db.tx() as c:
        owner = c.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
        if owner is None or owner["banned"] or not plans.for_user(owner).allows_integration("discord"):
            return "plan"
        other = c.execute("SELECT user_id FROM discord_links WHERE guild_id=?", (guild_id,)).fetchone()
        if other and other["user_id"] != user_id:
            return "taken"
        c.execute("DELETE FROM discord_links WHERE user_id=? AND guild_id!=?", (user_id, guild_id))
        c.execute("INSERT INTO discord_links(guild_id, user_id, label, channel_id, channel_name, restrict_channel, "
                  "linked_by_hash, created_at) VALUES(?,?,?,NULL,NULL,0,?,?) ON CONFLICT(guild_id) DO UPDATE SET "
                  "label=COALESCE(discord_links.label, excluded.label), linked_by_hash=excluded.linked_by_hash",
                  (guild_id, user_id, label, ingest.keyed_hash("discord-oauth", str(user_id)), now()))
        # a pending link code is pointless now
        c.execute("DELETE FROM link_codes WHERE user_id=? AND kind='discord' AND used_at IS NULL", (user_id,))
    return "linked"


def _snowflake(v) -> str | None:
    s = str(v or "")
    return s if s.isdigit() and 5 <= len(s) <= 25 else None


async def _resolve_guild(token: dict, claimed: str | None) -> tuple[str | None, str | None]:
    g = token.get("guild")
    if isinstance(g, dict) and _snowflake(g.get("id")):
        return _snowflake(g.get("id")), str(g.get("name") or "")[:100] or None
    access = token.get("access_token")
    if not claimed or not isinstance(access, str) or "guilds" not in str(token.get("scope") or "").split():
        return None, None
    try:
        status, guilds = await _my_guilds(access)
    except httpx.HTTPError as e:
        log.warning("discord guild check failed: %s", type(e).__name__)
        return None, None
    if status != 200:
        log.info("discord guild check refused: HTTP %s", status)
        return None, None
    for item in guilds:
        if isinstance(item, dict) and str(item.get("id")) == claimed:
            try:
                perms = int(item.get("permissions") or 0)
            except (TypeError, ValueError):
                perms = 0
            if item.get("owner") is True or perms & (MANAGE_GUILD | ADMINISTRATOR):
                return claimed, str(item.get("name") or "")[:100] or None
            return None, None
    return None, None


def _back(ret: str, result: str) -> RedirectResponse:
    resp = RedirectResponse(RETURNS.get(ret, RETURNS["s"]).format(r=result), status_code=303)
    resp.headers["Cache-Control"] = "no-store"
    resp.headers["Referrer-Policy"] = "no-referrer"   # the URL that brought us here holds the code
    return resp


@router.get(CALLBACK_PATH, include_in_schema=False)
async def oauth_callback(request: Request, code: str = "", state: str = "", guild_id: str = "", error: str = "",
                         user: sqlite3.Row | None = Depends(optional_user)):
    ratelimit.hit_ip("discord_oauth_cb_ip", request)
    try:
        uid, exp, nonce, ret = parse_state(state)
    except StateError as e:
        return _back("s", e.result)
    if error:  # e.g. access_denied: the person pressed Cancel on Discord's screen
        _spend(nonce, exp)
        return _back(ret, "cancelled")
    if exp < now():
        return _back(ret, "expired")
    if user is None:
        return _back(ret, "signin")
    if user["id"] != uid:  # someone else's state (or a link opened in another account's browser)
        return _back(ret, "error")
    if not configured():
        return _back(ret, "config")
    if not code or len(code) > 200 or not _spend(nonce, exp):
        return _back(ret, "expired" if code else "error")
    try:
        status, token = await _exchange(code)
    except httpx.HTTPError as e:
        log.warning("discord token exchange failed: %s", type(e).__name__)   # never the code or the secret
        return _back(ret, "error")
    if status != 200 or not isinstance(token.get("access_token"), str):
        log.info("discord token exchange refused: HTTP %s %s", status, str(token.get("error") or "")[:40])
        return _back(ret, "expired" if token.get("error") == "invalid_grant" else "error")
    gid, name = await _resolve_guild(token, _snowflake(guild_id))
    if not gid:
        return _back(ret, "noguild")
    result = link_guild(uid, gid, name)
    log.info("discord oauth for user %s: %s", uid, result)
    return _back(ret, result)
