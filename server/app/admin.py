"""Owner-only endpoints (ADMIN_EMAILS). Non-admins get 404."""
from __future__ import annotations

import asyncio
import logging
import sqlite3

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from . import admin_stats, alerts, db, guard, ops, ratelimit, waitlist
from .auth import admin_user
from .db import now
from .worker import WORKER

router = APIRouter(prefix="/api/admin", tags=["admin"])
log = logging.getLogger("slopchat.admin")


@router.get("/stats")
def stats(_: sqlite3.Row = Depends(admin_user)):
    t = now()
    day, week = t - 86400, t - 7 * 86400
    with db.read() as c:
        q = lambda sql, *a: c.execute(sql, a).fetchone()[0]  # noqa: E731
        spend = c.execute("SELECT day, usd FROM spend_daily ORDER BY day DESC LIMIT 14").fetchall()
        status = c.execute("SELECT status, COUNT(*) n FROM jobs GROUP BY status").fetchall()
        out = {
            "users": {"total": q("SELECT COUNT(*) FROM users"),
                      "new_24h": q("SELECT COUNT(*) FROM users WHERE created_at>?", day),
                      "new_7d": q("SELECT COUNT(*) FROM users WHERE created_at>?", week),
                      "active_7d": q("SELECT COUNT(DISTINCT user_id) FROM jobs WHERE created_at>?", week)},
            "jobs": {"by_status": {r["status"]: r["n"] for r in status},
                     "created_24h": q("SELECT COUNT(*) FROM jobs WHERE created_at>?", day),
                     "failed_24h": q("SELECT COUNT(*) FROM jobs WHERE status='failed' AND created_at>?", day),
                     "video_minutes_24h": round(q("SELECT COALESCE(SUM(measured_s),0) FROM jobs WHERE started_at>?",
                                                  day) / 60, 1),
                     "video_minutes_7d": round(q("SELECT COALESCE(SUM(measured_s),0) FROM jobs WHERE started_at>?",
                                                 week) / 60, 1),
                     "generations_24h": q("SELECT COUNT(*) FROM generations WHERE created_at>?", day),
                     "generations_failed_24h": q("SELECT COUNT(*) FROM generations WHERE status='failed' AND "
                                                 "created_at>?", day)},
            "spend": {"daily": [{"day": r["day"], "usd": round(r["usd"], 4)} for r in spend],
                      "api_usd_7d": round(q("SELECT COALESCE(SUM(api_usd),0) FROM jobs WHERE created_at>?", week), 4)},
            # pack sales per pack, buyers and paying users are in admin_stats.extended(): money.packs_30d,
            # money.buyers_30d, usage.paying_users (one place for the money numbers)
            "stripe_events_24h": q("SELECT COUNT(*) FROM stripe_events WHERE created_at>?", day),
        }
    out["guard"] = guard.state()
    out["worker"] = {"running": WORKER.running, "active": WORKER.active, "queued": WORKER.depth()}
    out["openai"] = admin_stats.openai_limits(WORKER.depth())  # rate limits per model (the shared AIMD limiters)
    out.update(admin_stats.extended())  # 30-day series, money, errors, moderation, pages, referrals (owner panel)
    out["ops"] = ops.admin_status()  # sign-ups mode, waitlist, alerts, backups, model fallbacks
    # margin protection: API cost per consumed video-minute (last N days), the alarm, margins at full usage, models
    out["costs"] = {**ops.cost_window(), "models": ops.effective_models(), "economy_saving": ops.ECONOMY_SAVING}
    return out


class PauseIn(BaseModel):
    pause_free: bool | None = None
    pause_all: bool | None = None


@router.post("/pause")
def pause(body: PauseIn, _: sqlite3.Row = Depends(admin_user)):
    """Runtime kill switches (the PAUSE_FREE / PAUSE_ALL env vars still force-pause when set)."""
    if body.pause_free is not None:
        db.set_flag("pause_free", "1" if body.pause_free else None)
    if body.pause_all is not None:
        db.set_flag("pause_all", "1" if body.pause_all else None)
    return guard.state()


class EconomyIn(BaseModel):
    on: bool


@router.post("/economy")
def economy(body: EconomyIn, user: sqlite3.Row = Depends(admin_user)):
    """Economy mode switch: cheaper models for new work (guard.economy). ECONOMY=on still forces it on and
    ECONOMY=auto can still switch it on by itself; this switch only adds or removes the owner's own "on"."""
    db.set_flag("economy", "1" if body.on else None)
    log.warning("economy mode switch %s by admin user %s", "ON" if body.on else "off", user["id"])
    return guard.state()


ratelimit.LIMITS.setdefault("admin_test_alert", (5, 3600))
ratelimit.LIMITS.setdefault("admin_backup", (6, 3600))


@router.post("/test-alert")
def test_alert(user: sqlite3.Row = Depends(admin_user)):
    """Send a test owner alert right now (ignores the hourly cooldown and ALERTS=off)."""
    ratelimit.hit("admin_test_alert", str(user["id"]))
    try:
        out = alerts.send_now("test", "Test alert: owner alerts work",
                              "This is a test from the owner panel. If you can read this, alerts reach you: spend "
                              "cap, worker, failing jobs, Stripe webhooks, 5xx spikes, AI model fallbacks and backups "
                              "will email this address (at most one email per kind per hour), and a rising API cost "
                              "per video-minute at most once a day.")
    except Exception as e:
        raise HTTPException(502, f"The email provider refused the test alert ({type(e).__name__}). "
                                 "Check RESEND_API_KEY and EMAIL_FROM (run scripts/preflight.py).") from None
    return {"ok": True, **out}


@router.post("/backup")
async def backup_now(user: sqlite3.Row = Depends(admin_user)):
    """Make a backup now (same as the nightly one; replaces today's file)."""
    ratelimit.hit("admin_backup", str(user["id"]))
    try:
        result = await asyncio.to_thread(ops.run_backup)
    except Exception as e:
        raise HTTPException(500, f"Backup failed: {type(e).__name__}. Details are in the logs.") from None
    return result


@router.get("/waitlist")
def waitlist_list(_: sqlite3.Row = Depends(admin_user)):
    rows = waitlist.export()
    return {"count": len(rows), "entries": rows}


class WaitlistRemoveIn(BaseModel):
    email: str


@router.post("/waitlist/remove")
def waitlist_remove(body: WaitlistRemoveIn, _: sqlite3.Row = Depends(admin_user)):
    """Remove one address (a removal request, or after inviting them)."""
    with db.tx() as c:
        n = c.execute("DELETE FROM waitlist WHERE email=?", ((body.email or "").strip().lower(),)).rowcount
    return {"ok": True, "removed": n}
