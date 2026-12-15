"""Who am I, what can I do, how many minutes are left; data export and account deletion."""
from __future__ import annotations

import json
import logging
import re
import sqlite3
import time

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from . import config, credits, db, guard, looks, plans, ratelimit
from .auth import clear_session_cookie, current_user, is_admin
from .worker import purge_all

log = logging.getLogger("slopchat.account")

router = APIRouter(prefix="/api", tags=["account"])


@router.get("/plans")
def plan_catalog():
    return plans.public_catalog()


@router.get("/me")
def me(user: sqlite3.Row = Depends(current_user)):
    plan = plans.for_user(user)
    with db.read() as c:
        bal = credits.balance(c, user["id"])
        n_custom = c.execute("SELECT COUNT(*) FROM custom_styles WHERE user_id=? AND deleted_at IS NULL",
                             (user["id"],)).fetchone()[0]
    st = guard.state()
    return {
        "user": {"id": user["id"], "email": user["email"], "created_at": user["created_at"],
                 "is_admin": is_admin(user)},
        "plan": plan.id,
        "limits": {**plan.public(), "custom_styles_used": n_custom,
                   "max_video_seconds": plan.max_video_minutes * 60,
                   "included_generations": plans.INCLUDED_GENERATIONS,
                   "extra_generation_factor": plans.EXTRA_GENERATION_FACTOR},
        "balance": {k: v for k, v in bal.items() if k.endswith("_minutes") or k == "buckets"},
        "subscription": {"status": user["subscription_status"], "plan": user["plan"],
                         "current_period_end": user["current_period_end"],
                         "has_billing_account": bool(user["stripe_customer_id"])},
        "service": {"paused": st["paused_all"] or (plan.id == "free" and st["paused_free"])},
    }


@router.get("/usage")
def usage(user: sqlite3.Row = Depends(current_user), limit: int = 100):
    with db.read() as c:
        bal = credits.balance(c, user["id"])
        rows = c.execute("SELECT delta_s, reason, job_id, generation_id, created_at FROM ledger WHERE user_id=? "
                         "ORDER BY id DESC LIMIT ?", (user["id"], max(1, min(500, limit)))).fetchall()
        used_30d = -c.execute("SELECT COALESCE(SUM(delta_s),0) FROM ledger WHERE user_id=? AND created_at>? AND "
                              "reason NOT LIKE 'grant:%' AND reason!='refund_revoke'",
                              (user["id"], db.now() - 30 * 86400)).fetchone()[0]
    return {"balance": {k: v for k, v in bal.items() if k.endswith("_minutes") or k == "buckets"},
            "used_minutes_30d": round(max(0, used_30d) / 60, 2),
            "ledger": [{"minutes": round(r["delta_s"] / 60, 2), "reason": r["reason"], "job_id": r["job_id"],
                        "generation_id": r["generation_id"], "at": r["created_at"]} for r in rows]}


# ---------- data export & account deletion (see legal/privacy.md) ----------

ratelimit.LIMITS.setdefault("account_export_user", (10, 3600))
ratelimit.LIMITS.setdefault("account_delete_user", (5, 3600))

# Column names that never leave the server, whatever table they're in.
_SECRET_COL = re.compile(r"(secret|hash|token|password|key|signature)", re.I)
# Tables handled explicitly below (anything else with a user_id column is exported generically, minus secrets).
_KNOWN_TABLES = {"users", "sessions", "magic_tokens", "grants", "holds", "ledger", "jobs", "audio_segments", "frames",
                 "generations", "custom_styles", "creator_profiles", "posts", "comments", "released_handles",
                 "free_claims", "account_deletions", "looks"}


def _loads(raw, default):
    try:
        return json.loads(raw) if raw else default
    except (TypeError, ValueError):
        return default


def _rows(c: sqlite3.Connection, sql: str, args: tuple) -> list[dict]:
    return [dict(r) for r in c.execute(sql, args).fetchall()]


def _extra_user_tables(c: sqlite3.Connection) -> list[tuple[str, list[str]]]:
    """Tables added later (integrations etc.) that are keyed by user_id: (name, exportable columns)."""
    out = []
    for (name,) in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"):
        if name in _KNOWN_TABLES:
            continue
        cols = [r[1] for r in c.execute(f'PRAGMA table_info("{name}")')]
        if "user_id" in cols:
            out.append((name, [col for col in cols if not _SECRET_COL.search(col)]))
    return out


def build_export(user_id: int) -> dict:
    with db.read() as c:
        u = c.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
        bal = credits.balance(c, user_id)
        jobs = c.execute("SELECT * FROM jobs WHERE user_id=? ORDER BY created_at", (user_id,)).fetchall()
        gens: dict[str, list[dict]] = {}
        for g in c.execute("SELECT * FROM generations WHERE user_id=? ORDER BY job_id, n", (user_id,)).fetchall():
            gens.setdefault(g["job_id"], []).append({
                "n": g["n"], "style": g["style"], "status": g["status"], "error": g["error"],
                "settings": _loads(g["settings_json"], {}), "message_count": g["message_count"],
                "real_viewer_messages": g["real_count"], "minutes_charged": round((g["charged_s"] or 0) / 60, 2),
                "created_at": g["created_at"], "finished_at": g["finished_at"]})
        out = {
            "format": "ai-slop-livechat-export/1",
            "exported_at": db.now(),
            "account": {"id": u["id"], "email": u["email"], "plan": plans.for_user(u).id,
                        "subscription_status": u["subscription_status"],
                        "current_period_end": u["current_period_end"],
                        "has_billing_account": bool(u["stripe_customer_id"]),
                        "created_at": u["created_at"], "last_login_at": u["last_login_at"]},
            "sessions": _rows(c, "SELECT created_at, expires_at, ip, user_agent FROM sessions WHERE user_id=? "
                                 "AND expires_at>? ORDER BY created_at", (user_id, db.now())),
            "minutes": {"balance": {k: v for k, v in bal.items() if k.endswith("_minutes")},
                        "grants": [{"kind": g["kind"], "plan": g["plan"],
                                    "amount_minutes": round(g["amount_s"] / 60, 2),
                                    "remaining_minutes": round(g["remaining_s"] / 60, 2),
                                    "expires_at": g["expires_at"], "created_at": g["created_at"],
                                    "revoked_at": g["revoked_at"]}
                                   for g in c.execute("SELECT * FROM grants WHERE user_id=? ORDER BY id", (user_id,))]},
            "ledger": [{"minutes": round(r["delta_s"] / 60, 2), "reason": r["reason"], "job_id": r["job_id"],
                        "generation_id": r["generation_id"], "at": r["created_at"]}
                       for r in c.execute("SELECT * FROM ledger WHERE user_id=? ORDER BY id", (user_id,))],
            "jobs": [{"id": j["id"], "status": j["status"], "title": j["title"], "context": j["context"],
                      "declared_seconds": j["declared_s"], "measured_seconds": j["measured_s"],
                      "frame_interval": j["interval"], "has_audio": bool(j["has_audio"]),
                      "width": j["width"], "height": j["height"], "settings": _loads(j["settings_json"], {}),
                      "api_usd": j["api_usd"], "created_at": j["created_at"], "started_at": j["started_at"],
                      "finished_at": j["finished_at"], "files_deleted_at": j["purged_at"],
                      "generations": gens.get(j["id"], [])} for j in jobs],
            "custom_styles": [{"id": s["id"], "name": s["name"], "base": s["base"], "label": s["label"],
                               "voice": s["voice"], "rules": _loads(s["rules_json"], []),
                               "filler": _loads(s["filler_json"], []), "accent": s["accent"],
                               "created_at": s["created_at"], "updated_at": s["updated_at"]}
                              for s in c.execute("SELECT * FROM custom_styles WHERE user_id=? AND deleted_at IS NULL "
                                                 "ORDER BY id", (user_id,))],
            "looks": looks.export_rows(c, user_id),
            "creator_profile": None,
            "posts": _rows(c, "SELECT id, title, body, open, created_at, updated_at FROM posts WHERE user_id=? "
                              "AND deleted_at IS NULL ORDER BY id", (user_id,)),
            "viewer_comments": _rows(c, "SELECT id, post_id, name, text, status, created_at, decided_at, used_at, "
                                        "used_in_job FROM comments WHERE user_id=? ORDER BY id", (user_id,)),
            "notes": ["Times are Unix seconds (UTC).",
                      "Generated chats (chat.json) aren't included: download them from the workspace while the job "
                      "is kept (30 days). Your video file was never uploaded, so it isn't here either."],
        }
        p = c.execute("SELECT * FROM creator_profiles WHERE user_id=?", (user_id,)).fetchone()
        if p:
            out["creator_profile"] = {"handle": p["handle"], "display_name": p["display_name"], "bio": p["bio"],
                                      "avatar_url": p["avatar_url"], "avatar_color": p["avatar_color"],
                                      "dropbox_open": bool(p["dropbox_open"]), "show_comments": bool(p["show_comments"]),
                                      "created_at": p["created_at"], "updated_at": p["updated_at"]}
        for name, cols in _extra_user_tables(c):
            sel = ", ".join(f'"{col}"' for col in cols if col != "user_id")
            if sel:
                out.setdefault("other", {})[name] = _rows(c, f'SELECT {sel} FROM "{name}" WHERE user_id=?', (user_id,))
    return out


@router.get("/account/export")
def export_account(user: sqlite3.Row = Depends(current_user)):
    ratelimit.hit("account_export_user", str(user["id"]))
    day = time.strftime("%Y-%m-%d", time.gmtime())
    return JSONResponse(build_export(user["id"]), headers={
        "Content-Disposition": f'attachment; filename="ai-slop-livechat-export-{day}.json"'})


class DeleteIn(BaseModel):
    email: str


_DELETIONS_DDL = """CREATE TABLE IF NOT EXISTS account_deletions (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    stripe_customer_id TEXT,
    stripe_subscription_id TEXT,
    followup TEXT,                   -- NULL = nothing to do by hand; 'cancel_subscription' = cancel it in Stripe
    done_at INTEGER
)"""


def _busy(c: sqlite3.Connection, user_id: int) -> bool:
    return bool(c.execute("SELECT 1 FROM jobs WHERE user_id=? AND status IN ('queued','analyzing')", (user_id,)).fetchone()
                or c.execute("SELECT 1 FROM generations WHERE user_id=? AND status IN ('queued','running')",
                             (user_id,)).fetchone())


def _cancel_subscription(user: sqlite3.Row) -> str:
    """'none' | 'cancelled' | 'manual'. Raises 502 (and nothing is deleted) if Stripe refuses."""
    sub = user["stripe_subscription_id"]
    if not sub or (user["subscription_status"] or "") not in plans.ACTIVE_SUB_STATUSES:
        return "none"
    if not config.get().stripe_enabled:
        log.warning("account %s deleted with subscription %s while billing is unconfigured: cancel it by hand",
                    user["id"], sub)
        return "manual"
    from . import billing  # late import: keeps account importable without the Stripe SDK loaded first
    try:
        billing.stripe_client().v1.subscriptions.cancel(sub)
    except Exception as e:
        log.error("couldn't cancel subscription %s for account deletion of %s: %s", sub, user["id"], type(e).__name__)
        raise HTTPException(502, "We couldn't cancel your subscription with our payment provider, so nothing was "
                                 "deleted. Try again in a minute, or contact support.")
    return "cancelled"


@router.post("/account/delete")
def delete_account(body: DeleteIn, user: sqlite3.Row = Depends(current_user)):
    """Close the account: cancel any subscription, delete content, anonymise what billing/tax law makes us keep."""
    ratelimit.hit("account_delete_user", str(user["id"]))
    if (body.email or "").strip().lower() != user["email"].lower():
        raise HTTPException(422, "Type your account email exactly to confirm.")
    with db.read() as c:
        if _busy(c, user["id"]):
            raise HTTPException(409, "A video is still processing. Wait for it to finish, then try again.")
    sub_state = _cancel_subscription(user)
    uid, t = user["id"], db.now()
    with db.tx() as c:
        if _busy(c, uid):  # re-checked under the write lock
            raise HTTPException(409, "A video is still processing. Wait for it to finish, then try again.")
        c.execute(_DELETIONS_DDL)
        job_ids = [r[0] for r in c.execute("SELECT id FROM jobs WHERE user_id=?", (uid,))]
        for jid in c.execute("SELECT id FROM jobs WHERE user_id=? AND status='created'", (uid,)).fetchall():
            credits.release(c, jid[0], None, reason="refund_cancelled")
        # content: jobs keep only billing metadata (ids, durations, minutes) for the ledger
        c.execute("UPDATE jobs SET status='purged', stage='deleted', title=NULL, context='', settings_json='{}', "
                  "error=NULL, purged_at=COALESCE(purged_at, ?) WHERE user_id=?", (t, uid))
        c.execute("UPDATE generations SET settings_json='{}', custom_style_json=NULL, real_opts_json=NULL, "
                  "real_comment_ids_json=NULL, error=NULL, status=CASE WHEN status='waiting' THEN 'failed' "
                  "ELSE status END WHERE user_id=?", (uid,))
        c.execute("DELETE FROM custom_styles WHERE user_id=?", (uid,))
        c.execute("DELETE FROM looks WHERE user_id=?", (uid,))
        c.execute("DELETE FROM comments WHERE user_id=?", (uid,))
        c.execute("DELETE FROM posts WHERE user_id=?", (uid,))
        p = c.execute("SELECT handle FROM creator_profiles WHERE user_id=?", (uid,)).fetchone()
        if p:  # nobody may take a look-alike of the handle for a while (anti-impersonation, as on a rename)
            from .community import handle_key
            c.execute("INSERT INTO released_handles(key, user_id, released_at) VALUES(?,?,?) ON CONFLICT(key) "
                      "DO UPDATE SET user_id=excluded.user_id, released_at=excluded.released_at",
                      (handle_key(p["handle"]), uid, t))
            c.execute("DELETE FROM creator_profiles WHERE user_id=?", (uid,))
        for name, _cols in _extra_user_tables(c):
            try:
                c.execute(f'DELETE FROM "{name}" WHERE user_id=?', (uid,))
            except sqlite3.DatabaseError as e:  # a table we don't know may be referenced elsewhere: flag it
                log.warning("account %s deletion: couldn't clear %s (%s); clear it by hand", uid, name, e)
        # unused minutes are forfeited (recorded in the ledger, which is kept for billing records)
        for g in c.execute("SELECT id, remaining_s FROM grants WHERE user_id=? AND remaining_s>0", (uid,)).fetchall():
            c.execute("INSERT INTO ledger(user_id, grant_id, delta_s, reason, created_at) VALUES(?,?,?,?,?)",
                      (uid, g["id"], -g["remaining_s"], "forfeit:account_deleted", t))
        c.execute("UPDATE grants SET remaining_s=0 WHERE user_id=?", (uid,))
        c.execute("DELETE FROM holds WHERE user_id=?", (uid,))
        c.execute("DELETE FROM sessions WHERE user_id=?", (uid,))
        c.execute("DELETE FROM magic_tokens WHERE email=?", (user["email"],))
        c.execute("DELETE FROM waitlist WHERE email=?", (user["email"],))
        c.execute("UPDATE users SET email=?, banned=1, last_login_at=NULL, plan='free', "
                  "subscription_status=CASE WHEN ?='cancelled' THEN 'canceled' ELSE subscription_status END "
                  "WHERE id=?", (f"deleted-{uid}@deleted.invalid", sub_state, uid))
        c.execute("INSERT INTO account_deletions(user_id, created_at, stripe_customer_id, stripe_subscription_id, "
                  "followup) VALUES(?,?,?,?,?)", (uid, t, user["stripe_customer_id"], user["stripe_subscription_id"],
                                                  "cancel_subscription" if sub_state == "manual" else None))
    for jid in job_ids:
        purge_all(jid)
    log.info("account %s deleted (subscription: %s)", uid, sub_state)
    resp = JSONResponse({"ok": True, "subscription": sub_state})
    clear_session_cookie(resp)
    return resp
