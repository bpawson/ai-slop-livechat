"""Referrals: every account has a code; `?ref=CODE` on any page sets a first-party cookie for 30 days, and a
sign-up with that cookie is attached to the referrer.

Nobody is rewarded at sign-up (free accounts are cheap to farm). When the referred account makes its FIRST
PAYMENT (Stripe webhook, see billing.py) both sides get a bonus bucket: referrer REFERRAL_REFERRER_MIN
(default 30) and referee REFERRAL_REFEREE_MIN (default 15) video-minutes, valid 12 months, spent like a top-up.
Blocked: referring yourself, a referee whose canonical inbox is the referrer's (auth.free_key: case, +tags,
gmail dots), banned/deleted referrers. The referrer earns at most REFERRAL_MONTHLY_CAP rewards per rolling 30
days (the referee still gets theirs). If the qualifying purchase is fully refunded or disputed, the unused part
of both bonus buckets is revoked.
"""
from __future__ import annotations

import os
import re
import secrets
import sqlite3

from fastapi import APIRouter, Depends, Request, Response

from . import config, credits, db
from .auth import current_user, free_key
from .db import now

router = APIRouter(tags=["referrals"])

COOKIE = "slop_ref"
COOKIE_DAYS = 30
CODE_RE = re.compile(r"^[a-z2-9]{8}$")
_ABC = "abcdefghjkmnpqrstuvwxyz23456789"  # no 0/o/1/l/i look-alikes
BONUS_VALID_DAYS = 365
NEW_ACCOUNT_S = 120  # a sign-up counts as new when the account was created this long ago at most


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, "").strip() or default)
    except ValueError:
        return default


def enabled() -> bool:
    return os.environ.get("REFERRALS_ENABLED", "1").strip().lower() not in ("0", "false", "no", "off")


def rewards() -> dict:
    # 30 + 15: every pack still makes money with every bonus minute used at the cost alarm's AI price (60 + 30 lost
    # money on a Small pack; docs/money/COST.md). Raising it: OWNER.md, section 7.
    return {"referrer_minutes": _env_int("REFERRAL_REFERRER_MIN", 30),
            "referee_minutes": _env_int("REFERRAL_REFEREE_MIN", 15),
            "valid_days": BONUS_VALID_DAYS, "monthly_cap": _env_int("REFERRAL_MONTHLY_CAP", 10)}


def norm_code(raw: str | None) -> str | None:
    code = (raw or "").strip().lower()
    return code if CODE_RE.fullmatch(code) else None


def ensure_code(c: sqlite3.Connection, user_id: int) -> str:
    row = c.execute("SELECT code FROM referral_codes WHERE user_id=?", (user_id,)).fetchone()
    if row:
        return row["code"]
    while True:
        code = "".join(secrets.choice(_ABC) for _ in range(8))
        if c.execute("INSERT OR IGNORE INTO referral_codes(user_id, code, created_at) VALUES(?,?,?)",
                     (user_id, code, now())).rowcount:
            return code
        row = c.execute("SELECT code FROM referral_codes WHERE user_id=?", (user_id,)).fetchone()
        if row:  # a concurrent call won
            return row["code"]


# ---------- capture (?ref=CODE on any page -> cookie) ----------

def capture(request: Request, response: Response) -> None:
    """Called by the HTTP middleware for page GETs. First touch wins for 30 days; unknown codes are ignored."""
    code = norm_code(request.query_params.get("ref"))
    if not code or not enabled() or norm_code(request.cookies.get(COOKIE)):
        return
    if not db.one("SELECT 1 FROM referral_codes WHERE code=?", (code,)):
        return
    response.set_cookie(COOKIE, code, max_age=COOKIE_DAYS * 86400, httponly=True, secure=config.get().cookie_secure,
                        samesite="lax", path="/")


# ---------- sign-up (called from auth inside its transactions) ----------

def remember_for_token(c: sqlite3.Connection, token_hash: str, request: Request) -> None:
    """The browser asking for a magic link carries the cookie; the link may be opened on another device."""
    code = norm_code(request.cookies.get(COOKIE))
    c.execute("DELETE FROM referral_pending WHERE created_at<?", (now() - 86400,))
    if code and enabled():
        c.execute("INSERT OR REPLACE INTO referral_pending(token_hash, code, created_at) VALUES(?,?,?)",
                  (token_hash, code, now()))


def attach_signup(c: sqlite3.Connection, user: sqlite3.Row, token_hash: str, request: Request) -> None:
    pending = c.execute("SELECT code FROM referral_pending WHERE token_hash=?", (token_hash,)).fetchone()
    c.execute("DELETE FROM referral_pending WHERE token_hash=?", (token_hash,))
    code = norm_code(request.cookies.get(COOKIE)) or (pending and norm_code(pending["code"]))
    # only a brand-new account (never signed in: auth sets last_login_at right after this) can be referred
    if not code or not enabled() or user["last_login_at"] is not None or now() - (user["created_at"] or 0) > NEW_ACCOUNT_S:
        return
    if c.execute("SELECT 1 FROM referrals WHERE referee_id=?", (user["id"],)).fetchone():
        return
    ref = c.execute("SELECT u.* FROM referral_codes r JOIN users u ON u.id=r.user_id WHERE r.code=?",
                    (code,)).fetchone()
    if ref is None or ref["id"] == user["id"]:
        return
    reason = None
    if ref["banned"]:
        reason = "referrer_unavailable"
    elif free_key(ref["email"]) == free_key(user["email"]):
        reason = "same_inbox"
    c.execute("INSERT INTO referrals(referrer_id, referee_id, code, status, reason, created_at) VALUES(?,?,?,?,?,?)",
              (ref["id"], user["id"], code, "blocked" if reason else "pending", reason, now()))


# ---------- reward on first payment (called from billing webhooks inside their transaction) ----------

def on_first_payment(c: sqlite3.Connection, user_id: int, purchase_grant_id: int | None, paid: bool = True) -> None:
    """Idempotent: only a still-pending referral is rewarded, once, on the referee's first paid purchase."""
    if not paid or not enabled():
        return
    r = c.execute("SELECT * FROM referrals WHERE referee_id=? AND status='pending'", (user_id,)).fetchone()
    if r is None:
        return
    t, rw = now(), rewards()
    referee = c.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
    referrer = c.execute("SELECT * FROM users WHERE id=?", (r["referrer_id"],)).fetchone()
    if referee is None or referee["banned"]:
        c.execute("UPDATE referrals SET status='blocked', reason='referee_unavailable' WHERE id=?", (r["id"],))
        return
    expires = t + BONUS_VALID_DAYS * 86400
    referee_gid = credits.grant(c, user_id, "bonus", credits.seconds(rw["referee_minutes"]), expires,
                                f"referral:{r['id']}:referee") if rw["referee_minutes"] > 0 else None
    referrer_gid, reason = None, None
    if referrer is None or referrer["banned"]:
        reason = "referrer_unavailable"
    elif c.execute("SELECT COUNT(*) FROM referrals WHERE referrer_id=? AND referrer_grant_id IS NOT NULL AND "
                   "rewarded_at>?", (referrer["id"], t - 30 * 86400)).fetchone()[0] >= rw["monthly_cap"]:
        reason = "referrer_monthly_cap"
    elif rw["referrer_minutes"] > 0:
        referrer_gid = credits.grant(c, referrer["id"], "bonus", credits.seconds(rw["referrer_minutes"]), expires,
                                     f"referral:{r['id']}:referrer")
    c.execute("UPDATE referrals SET status='rewarded', reason=?, rewarded_at=?, purchase_grant_id=?, "
              "referrer_grant_id=?, referee_grant_id=? WHERE id=?",
              (reason, t, purchase_grant_id, referrer_gid, referee_gid, r["id"]))


def on_purchase_revoked(c: sqlite3.Connection, grant_id: int) -> None:
    """The qualifying purchase was fully refunded / disputed: what's left of both bonuses goes too."""
    r = c.execute("SELECT * FROM referrals WHERE purchase_grant_id=? AND status='rewarded'", (grant_id,)).fetchone()
    if r is None:
        return
    for gid in (r["referrer_grant_id"], r["referee_grant_id"]):
        g = c.execute("SELECT * FROM grants WHERE id=?", (gid,)).fetchone() if gid else None
        if g is None or g["revoked_at"] is not None:
            continue
        c.execute("UPDATE grants SET remaining_s=0, revoked_at=? WHERE id=?", (now(), gid))
        if g["remaining_s"]:
            credits._log(c, g["user_id"], gid, None, None, -g["remaining_s"], "refund_revoke")
    c.execute("UPDATE referrals SET status='revoked', reason='purchase_refunded' WHERE id=?", (r["id"],))


# ---------- API ----------

@router.get("/api/referrals")
def my_referrals(user: sqlite3.Row = Depends(current_user)):
    with db.tx() as c:
        code = ensure_code(c, user["id"])
        rows = c.execute("SELECT status, reason, referrer_grant_id, rewarded_at FROM referrals WHERE referrer_id=?",
                         (user["id"],)).fetchall()
        earned = c.execute("SELECT COALESCE(SUM(g.amount_s),0) FROM referrals r JOIN grants g ON "
                           "g.id=r.referrer_grant_id WHERE r.referrer_id=?", (user["id"],)).fetchone()[0]
        referred_by = c.execute("SELECT status FROM referrals WHERE referee_id=?", (user["id"],)).fetchone()
    rw = rewards()
    t = now()
    recent = sum(1 for r in rows if r["referrer_grant_id"] and (r["rewarded_at"] or 0) > t - 30 * 86400)
    return {
        "code": code,
        "link": f"{config.get().app_url}/?ref={code}",
        "enabled": enabled(),
        "reward": rw,
        "stats": {"signed_up": sum(1 for r in rows if r["status"] != "blocked"),
                  "pending": sum(1 for r in rows if r["status"] == "pending"),
                  "rewarded": sum(1 for r in rows if r["referrer_grant_id"]),
                  "blocked": sum(1 for r in rows if r["status"] == "blocked"),
                  "minutes_earned": round(earned / 60, 2),
                  "rewards_left_this_month": max(0, rw["monthly_cap"] - recent)},
        # the referee side: "pending" until the first payment, then "rewarded"
        "referred": referred_by["status"] if referred_by else None,
    }
