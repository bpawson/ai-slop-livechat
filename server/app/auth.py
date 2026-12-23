"""Magic-link sign-in and cookie sessions.

Tokens: 32 random bytes, only the SHA-256 is stored, 15 min expiry, single use.
GET /verify renders a tiny page that POSTs the token, so email link-scanners that prefetch GET URLs
don't burn the single-use token.
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import html
import re
import secrets
import sqlite3
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from pydantic import BaseModel

from . import config, credits, db, plans, ratelimit
from .db import now
from .email import EmailNotConfigured, send_magic_link

router = APIRouter(prefix="/api/auth", tags=["auth"])

LOGIN_PAGE = "/login.html"  # shows ?login_error=... (bad / expired / used links land here)

EMAIL_RE = re.compile(r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$")

# Small built-in blocklist of throwaway inbox providers (extend via DISPOSABLE_DOMAINS_EXTRA env, comma-separated).
DISPOSABLE_DOMAINS = frozenset("""
mailinator.com guerrillamail.com guerrillamail.net guerrillamail.org sharklasers.com grr.la 10minutemail.com
10minutemail.net tempmail.com temp-mail.org temp-mail.io tempmail.net tempmailo.com tempr.email yopmail.com
yopmail.net yopmail.fr trashmail.com trashmail.de throwawaymail.com getnada.com nada.email dispostable.com
maildrop.cc mailnesia.com mintemail.com mohmal.com fakeinbox.com emailondeck.com spamgourmet.com
mailcatch.com moakt.com tempinbox.com burnermail.io discard.email inboxkitten.com mail.tm mail.gw
emailfake.com fakemail.net tmpmail.org tmpmail.net harakirimail.com mytemp.email tempail.com 33mail.com
spambox.us getairmail.com mailpoof.com linshiyouxiang.net 1secmail.com 1secmail.org 1secmail.net
""".split())


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def normalize_email(raw: str) -> str:
    email = (raw or "").strip().lower()
    if len(email) > 254 or not EMAIL_RE.fullmatch(email):
        raise HTTPException(422, "Enter a valid email address.")
    return email


def is_disposable(email: str) -> bool:
    import os
    domain = email.rsplit("@", 1)[1]
    extra = {d.strip().lower() for d in os.environ.get("DISPOSABLE_DOMAINS_EXTRA", "").split(",") if d.strip()}
    blocked = DISPOSABLE_DOMAINS | extra
    parts = domain.split(".")
    return any(".".join(parts[i:]) in blocked for i in range(len(parts) - 1))


# A same-site path: "/" then a conservative URL alphabet. No "//" or "/\\" (protocol-relative), no whitespace or
# control characters (browsers strip tab/CR/LF, so "/\t/evil.com" would become "//evil.com"), no backslashes.
_SAFE_NEXT = re.compile(r"^/(?![/\\])[A-Za-z0-9\-._~!$&'()*+,;=:@%/?#]*$")


def safe_next(raw: str | None) -> str:
    if raw and len(raw) < 300 and _SAFE_NEXT.fullmatch(raw) and "//" not in raw.split("?", 1)[0]:
        return raw
    return "/"


def canonical_inbox(email: str) -> str:
    """The real inbox behind an address: lower-case, drop +tags, gmail ignores dots (and googlemail = gmail)."""
    local, domain = email.lower().rsplit("@", 1)
    local = local.split("+", 1)[0]
    if domain in ("gmail.com", "googlemail.com"):
        domain, local = "gmail.com", local.replace(".", "")
    return f"{local}@{domain}"


def free_key(email: str) -> str:
    """One free grant per real inbox (canonical_inbox)."""
    # stored forever to stop free-tier farming, so keep only a keyed hash, never the address itself
    return hmac.new(config.get().app_secret, f"free:{canonical_inbox(email)}".encode(), hashlib.sha256).hexdigest()[:40]


# ---------- soft launch (SIGNUPS=open|invite|closed) ----------

SIGNUPS_CLOSED = "AI Slop Livechat isn't open for new accounts yet."
NEW_ACCOUNT_S = 1800  # /api/auth/session reports new_account for this long after sign-up (until the first job)


def signups_closed_response() -> JSONResponse:
    return JSONResponse({"detail": SIGNUPS_CLOSED, "code": "signups_closed"}, status_code=403)


def account_exists(c: sqlite3.Connection, email: str) -> bool:
    return c.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone() is not None


def may_sign_up(email: str) -> bool:
    """May this (normalised) email create a NEW account right now? Existing accounts can always sign in."""
    s = config.get()
    if s.signups == "open" or email in s.admin_emails:
        return True
    if s.signups == "invite":
        inbox = canonical_inbox(email)
        return email in s.invite_emails or any(canonical_inbox(e) == inbox for e in s.invite_emails if "@" in e)
    return False


def _ip_hash(ip: str) -> str:
    return hmac.new(config.get().app_secret, f"signup:{ratelimit.ip_key(ip)}".encode(), hashlib.sha256).hexdigest()[:32]


# ---------- users & sessions ----------

def get_or_create_user(c: sqlite3.Connection, email: str, ip: str | None = None) -> sqlite3.Row:
    row = c.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
    if row:
        return row
    uid = c.execute("INSERT INTO users(email, plan, created_at) VALUES(?, 'free', ?)", (email, now())).lastrowid
    c.execute("DELETE FROM waitlist WHERE email=?", (email,))  # signed up: no longer waiting
    free = plans.PLANS["free"].one_time_minutes
    if free and _may_claim_free(c, email, uid, ip):
        credits.grant(c, uid, "free", credits.seconds(free), None, f"free:{uid}")
    return c.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()


def _may_claim_free(c: sqlite3.Connection, email: str, uid: int, ip: str | None) -> bool:
    """Free minutes once per canonical inbox (a+1@x, A.B@gmail ... are the same person), and at most
    FREE_GRANTS_PER_IP_WEEK new free accounts per network (/64 for IPv6) per week. The account itself
    is always created; it just starts with 0 minutes."""
    ih = _ip_hash(ip) if ip else None
    cap = config.get().free_grants_per_ip_week
    if ih and cap > 0 and c.execute("SELECT COUNT(*) FROM free_claims WHERE ip_hash=? AND created_at>?",
                                    (ih, now() - 7 * 86400)).fetchone()[0] >= cap:
        return False
    return bool(c.execute("INSERT OR IGNORE INTO free_claims(key, user_id, ip_hash, created_at) VALUES(?,?,?,?)",
                          (free_key(email), uid, ih, now())).rowcount)


def create_session(c: sqlite3.Connection, user_id: int, request: Request) -> str:
    token = secrets.token_urlsafe(32)
    s = config.get()
    c.execute("INSERT INTO sessions(token_hash, user_id, created_at, expires_at, ip, user_agent) VALUES(?,?,?,?,?,?)",
              (hash_token(token), user_id, now(), now() + s.session_days * 86400, ratelimit.client_ip(request),
               (request.headers.get("user-agent") or "")[:200]))
    c.execute("UPDATE users SET last_login_at=? WHERE id=?", (now(), user_id))
    return token


# A readable mark beside the session cookie, holding nothing but "1", so the site's bar can say "Account" instead
# of "Sign in" with no request (site/src/components/account/bar.js). It comes and goes with the session cookie.
SIGNED_IN_COOKIE = "slop_in"


def set_session_cookie(resp: Response, token: str) -> None:
    s = config.get()
    resp.set_cookie(s.cookie_name, token, max_age=s.session_days * 86400, httponly=True, secure=s.cookie_secure,
                    samesite="lax", path="/")
    resp.set_cookie(SIGNED_IN_COOKIE, "1", max_age=s.session_days * 86400, secure=s.cookie_secure, samesite="lax", path="/")


def clear_session_cookie(resp: Response) -> None:
    s = config.get()
    resp.delete_cookie(s.cookie_name, path="/", secure=s.cookie_secure, httponly=True, samesite="lax")
    resp.delete_cookie(SIGNED_IN_COOKIE, path="/", secure=s.cookie_secure, samesite="lax")


def optional_user(request: Request) -> sqlite3.Row | None:
    token = request.cookies.get(config.get().cookie_name)
    if not token:
        return None
    row = db.one("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?",
                 (hash_token(token), now()))
    if row and row["banned"]:
        raise HTTPException(403, "This account is suspended.")
    return row


def current_user(user: sqlite3.Row | None = Depends(optional_user)) -> sqlite3.Row:
    if user is None:
        raise HTTPException(401, "Sign in first.")
    return user


def is_admin(user: sqlite3.Row) -> bool:
    return user["email"].lower() in config.get().admin_emails


def admin_user(user: sqlite3.Row = Depends(current_user)) -> sqlite3.Row:
    if not is_admin(user):
        raise HTTPException(404, "Not found")
    return user


# ---------- routes ----------

class MagicLinkIn(BaseModel):
    email: str
    next: str | None = None


@router.post("/magic-link")
def request_magic_link(body: MagicLinkIn, request: Request):
    ip = ratelimit.hit_ip("magic_ip", request)
    email = normalize_email(body.email)
    if is_disposable(email):
        raise HTTPException(422, "Disposable email addresses can't be used. Please use your real inbox.")
    ratelimit.hit("magic_email", free_key(email))  # per real inbox: +tags / dots can't multiply it
    banned = db.one("SELECT banned FROM users WHERE email=?", (email,))
    if banned and banned["banned"]:
        return {"ok": True}  # don't reveal account state
    if banned is None and not may_sign_up(email):
        return signups_closed_response()
    token = secrets.token_urlsafe(32)
    s = config.get()
    with db.tx() as c:
        c.execute("INSERT INTO magic_tokens(token_hash, email, next, ip, created_at, expires_at) VALUES(?,?,?,?,?,?)",
                  (hash_token(token), email, safe_next(body.next), ip, now(), now() + s.magic_ttl_min * 60))
        from . import referrals  # late import (referrals imports auth)
        referrals.remember_for_token(c, hash_token(token), request)
    link = f"{s.app_url}/api/auth/verify?token={quote(token)}"
    try:
        send_magic_link(email, link)
    except EmailNotConfigured:
        raise HTTPException(503, "Sign-in by email isn't available yet.")
    except Exception:
        raise HTTPException(502, "Couldn't send the email, try again in a minute.")
    resp = JSONResponse({"ok": True})
    resp.set_cookie(LOGIN_COOKIE, _browser_mark(hash_token(token)), max_age=s.magic_ttl_min * 60, httponly=True,
                    secure=s.cookie_secure, samesite="lax", path="/api/auth")
    return resp


VERIFY_PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Signing in · AI Slop Livechat</title>
<style nonce="{nonce}">body{{font-family:system-ui,sans-serif;background:#120f1f;color:#f3f0fa;display:grid;
place-items:center;min-height:100vh;margin:0;padding:16px;text-align:center}}button{{font:inherit;padding:.7em 1.4em;
border-radius:10px;border:0;background:#5bfd28;color:#031400;font-weight:700;cursor:pointer}}
button:hover{{background:#7fff61}}button:focus-visible{{outline:3px solid #ff85df;outline-offset:2px}}</style></head><body>
<form method="post" action="/api/auth/verify"><input type="hidden" name="token" value="{token}">
<p>{message}</p><button type="submit">Continue</button></form>{script}</body></html>"""

LOGIN_COOKIE = "slop_login"  # marks the browser that asked for the link (see verify_page)


def _browser_mark(token_hash: str) -> str:
    return hmac.new(config.get().app_secret, f"login:{token_hash}".encode(), hashlib.sha256).hexdigest()


def mask_email(email: str) -> str:
    local, domain = email.rsplit("@", 1)
    return f"{local[:1]}{'*' * min(6, max(1, len(local) - 1))}@{domain}"


@router.get("/verify", response_class=HTMLResponse)
def verify_page(request: Request, token: str = ""):
    """Never consumes the token (mail scanners prefetch GETs). Auto-continues only in the browser that requested
    the link; anywhere else it asks for a click and shows which account it signs into. Otherwise anyone could
    send a victim their own link and silently sign them into the attacker's account (login CSRF), where the
    victim's uploads and payments would land."""
    th = hash_token(token[:200])
    row = db.one("SELECT email FROM magic_tokens WHERE token_hash=? AND used_at IS NULL AND expires_at>?", (th, now()))
    same_browser = bool(row) and hmac.compare_digest(request.cookies.get(LOGIN_COOKIE, ""), _browser_mark(th))
    nonce = secrets.token_urlsafe(16)
    if row and same_browser:
        message, script = "Signing you in to AI Slop Livechat&hellip;", f'<script nonce="{nonce}">document.forms[0].submit()</script>'
    elif row:
        message, script = f"Sign in to AI Slop Livechat as <b>{html.escape(mask_email(row['email']))}</b>?", ""
    else:
        message, script = "Continue to AI Slop Livechat", ""
    page = VERIFY_PAGE.format(token=html.escape(token, quote=True), nonce=nonce, message=message, script=script)
    return HTMLResponse(page, headers={
        "Cache-Control": "no-store",
        # same-origin (not no-referrer): the form POST must carry a real Origin header for the CSRF check
        "Referrer-Policy": "same-origin",
        "Content-Security-Policy": f"default-src 'none'; style-src 'nonce-{nonce}'; script-src 'nonce-{nonce}'; "
                                   "form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    })


def consume_token(token: str, request: Request) -> tuple[str, str, bool]:
    """Returns (session token, next path, new account?). Raises 400 when invalid/expired/used."""
    if not token or len(token) > 200:
        raise HTTPException(400, "This sign-in link is invalid.")
    with db.tx() as c:
        row = c.execute("SELECT * FROM magic_tokens WHERE token_hash=?", (hash_token(token),)).fetchone()
        if not row or row["used_at"] is not None:
            raise HTTPException(400, "This sign-in link was already used. Request a new one.")
        if row["expires_at"] <= now():
            raise HTTPException(400, "This sign-in link expired. Request a new one.")
        new_account = not account_exists(c, row["email"])
        if new_account and not may_sign_up(row["email"]):  # sign-ups closed after the link was sent
            raise HTTPException(403, SIGNUPS_CLOSED)
        c.execute("UPDATE magic_tokens SET used_at=? WHERE token_hash=?", (now(), row["token_hash"]))
        user = get_or_create_user(c, row["email"], ratelimit.client_ip(request))
        if user["banned"]:
            raise HTTPException(403, "This account is suspended.")
        from . import referrals  # late import (referrals imports auth)
        referrals.attach_signup(c, user, row["token_hash"], request)  # new accounts only; rewards come on payment
        return create_session(c, user["id"], request), row["next"] or "/", new_account


@router.post("/verify")
async def verify(request: Request):
    ratelimit.hit_ip("verify_ip", request)
    ctype = request.headers.get("content-type", "")
    as_json = ctype.startswith("application/json")
    try:
        data = await request.json() if as_json else await request.form()
    except Exception:
        data = None
    token = data.get("token", "") if hasattr(data, "get") else ""
    token = token if isinstance(token, str) else ""
    try:
        session, nxt, new_account = await asyncio.to_thread(consume_token, token, request)
    except HTTPException as e:
        if as_json:
            raise
        s = config.get()
        return RedirectResponse(f"{s.app_url}{LOGIN_PAGE}?login_error={quote(str(e.detail))}", status_code=303)
    nxt = safe_next(nxt)
    if new_account and not as_json and _generic_page(nxt):
        # the emailed link (form POST): brand-new accounts start at Easy setup unless they were on their way somewhere
        # specific. JSON callers get new_account and apply the same rule themselves (site/src/components/account/session.js).
        nxt = SETUP_URL
    old = request.cookies.get(config.get().cookie_name)
    if old:  # rotate: whatever session this browser carried before is ended, not left valid alongside
        await asyncio.to_thread(db.run, "DELETE FROM sessions WHERE token_hash=?", (hash_token(old),))
    resp: Response = JSONResponse({"ok": True, "next": nxt, "new_account": new_account}) if as_json else \
        RedirectResponse(f"{config.get().app_url}{nxt}", status_code=303)
    set_session_cookie(resp, session)
    resp.delete_cookie(LOGIN_COOKIE, path="/api/auth", secure=config.get().cookie_secure, httponly=True, samesite="lax")
    return resp


@router.get("/session")
def session_state(user: sqlite3.Row | None = Depends(optional_user)):
    """Signed in or not, always 200 (pages can check without a 401 in the console)."""
    if user is None:
        return {"signed_in": False}
    return {"signed_in": True, "new_account": is_new_account(user),
            "user": {"id": user["id"], "email": user["email"], "plan": plans.for_user(user).id,
                     "is_admin": is_admin(user)}}


SETUP_URL = "/start/"
_GENERIC_PAGES = frozenset({"", "app.html", "login.html", "start", "make", "signin"})  # the site's own generic landing pages, old and new addresses


def _generic_page(path: str) -> bool:
    if "?" in path or "#" in path:
        return False
    key = re.sub(r"(^|/)index\.html$", r"\1", path.lstrip("/")).rstrip("/")
    return key in _GENERIC_PAGES


def is_new_account(user: sqlite3.Row) -> bool:
    """Signed up in the last NEW_ACCOUNT_S and hasn't started a job: the sign-in tab sends it to Easy setup."""
    if user["created_at"] < now() - NEW_ACCOUNT_S:
        return False
    return db.one("SELECT 1 FROM jobs WHERE user_id=? LIMIT 1", (user["id"],)) is None


@router.post("/logout")
def logout(request: Request):
    s = config.get()
    token = request.cookies.get(s.cookie_name)
    if token:
        db.run("DELETE FROM sessions WHERE token_hash=?", (hash_token(token),))
    resp = JSONResponse({"ok": True})
    clear_session_cookie(resp)
    return resp
