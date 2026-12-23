"""Waitlist for the soft launch: while SIGNUPS is invite / closed, people can leave an email to hear when new
accounts open. Only the normalised address and the time are stored (privacy.md: removed on sign-up, on account
deletion, on request, or after 12 months). The owner exports it from the admin panel (GET /api/admin/waitlist)."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from . import auth, config, db, ratelimit
from .db import now

router = APIRouter(tags=["waitlist"])

ratelimit.LIMITS.setdefault("waitlist_ip", (5, 3600))
ratelimit.LIMITS.setdefault("waitlist_email", (3, 86400))


class WaitlistIn(BaseModel):
    email: str


@router.post("/api/waitlist")
def join(body: WaitlistIn, request: Request):
    """Always {ok: true} for a valid address (never reveals whether it was already listed or has an account).
    While sign-ups are open nothing is stored: {ok: true, signups_open: true} (just sign in instead)."""
    ratelimit.hit_ip("waitlist_ip", request)
    email = auth.normalize_email(body.email)
    if auth.is_disposable(email):
        raise HTTPException(422, "Disposable email addresses can't be used. Please use your real inbox.")
    ratelimit.hit("waitlist_email", auth.free_key(email))
    if config.get().signups == "open":
        return {"ok": True, "signups_open": True}
    db.run("INSERT INTO waitlist(email, created_at) VALUES(?, ?) ON CONFLICT(email) DO NOTHING", (email, now()))
    return {"ok": True}


def export() -> list[dict]:
    return [{"email": r["email"], "created_at": r["created_at"]}
            for r in db.all_("SELECT email, created_at FROM waitlist ORDER BY created_at")]
