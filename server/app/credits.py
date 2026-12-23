"""Credit buckets (grants), holds and the ledger. All amounts are integer video-seconds.

Lifecycle: `reserve` at job creation (declared duration) -> `settle` to the measured duration when the job
starts -> `release` everything on failure/expiry. Extra generations reserve their own hold.
Every function takes an open transaction (db.tx()) so callers can combine steps atomically.
"""
from __future__ import annotations

import math
import sqlite3

from . import plans
from .db import now


class InsufficientCredits(Exception):
    def __init__(self, needed_s: int, available_s: int):
        super().__init__(f"needs {needed_s / 60:.1f} min, {available_s / 60:.1f} min available")
        self.needed_s, self.available_s = needed_s, available_s


def seconds(minutes: float) -> int:
    return int(round(minutes * 60))


def cost_s(duration_s: float) -> int:
    return max(1, math.ceil(duration_s))


def extra_generation_cost_s(video_s: float) -> int:
    return max(1, math.ceil(video_s * plans.EXTRA_GENERATION_FACTOR))


def _valid_grants(c: sqlite3.Connection, user_id: int) -> list[sqlite3.Row]:
    rows = c.execute(
        "SELECT * FROM grants WHERE user_id=? AND revoked_at IS NULL AND remaining_s>0 "
        "AND (expires_at IS NULL OR expires_at>?)", (user_id, now())).fetchall()
    return sorted(rows, key=lambda g: (plans.SPEND_ORDER.get(g["kind"], 9),
                                       g["expires_at"] if g["expires_at"] is not None else 1 << 62, g["id"]))


def balance(c: sqlite3.Connection, user_id: int) -> dict:
    kinds = ("free", "pack", "bonus", "admin", "plan", "topup")  # plan / topup: legacy subscription buckets
    out = {"total_s": 0, **{f"{k}_s": 0 for k in kinds}, "buckets": []}
    for g in _valid_grants(c, user_id):
        out["total_s"] += g["remaining_s"]
        out[f"{g['kind']}_s"] = out.get(f"{g['kind']}_s", 0) + g["remaining_s"]
        out["buckets"].append({"kind": g["kind"], "remaining_minutes": round(g["remaining_s"] / 60, 2),
                               "amount_minutes": round(g["amount_s"] / 60, 2), "expires_at": g["expires_at"]})
    for k in ("total",) + kinds:
        out[f"{k}_minutes"] = round(out[f"{k}_s"] / 60, 2)
    return out


def grant(c: sqlite3.Connection, user_id: int, kind: str, amount_s: int, expires_at: int | None,
          source_ref: str | None, payment_ref: str | None = None, plan: str | None = None) -> int | None:
    """Idempotent on source_ref: returns None when that grant already exists."""
    if source_ref and c.execute("SELECT 1 FROM grants WHERE source_ref=?", (source_ref,)).fetchone():
        return None
    gid = c.execute(
        "INSERT INTO grants(user_id, kind, amount_s, remaining_s, expires_at, source_ref, payment_ref, plan, created_at)"
        " VALUES(?,?,?,?,?,?,?,?,?)",
        (user_id, kind, amount_s, amount_s, expires_at, source_ref, payment_ref, plan, now())).lastrowid
    _log(c, user_id, gid, None, None, amount_s, f"grant:{kind}")
    return gid


def _log(c, user_id, grant_id, job_id, generation_id, delta_s, reason):
    c.execute("INSERT INTO ledger(user_id, grant_id, job_id, generation_id, delta_s, reason, created_at)"
              " VALUES(?,?,?,?,?,?,?)", (user_id, grant_id, job_id, generation_id, delta_s, reason, now()))


def held(c: sqlite3.Connection, job_id: str, generation_id: int | None = None) -> int:
    if generation_id is None:
        r = c.execute("SELECT COALESCE(SUM(amount_s),0) FROM holds WHERE job_id=? AND generation_id IS NULL",
                      (job_id,)).fetchone()
    else:
        r = c.execute("SELECT COALESCE(SUM(amount_s),0) FROM holds WHERE job_id=? AND generation_id=?",
                      (job_id, generation_id)).fetchone()
    return int(r[0])


def reserve(c: sqlite3.Connection, user_id: int, amount_s: int, job_id: str,
            generation_id: int | None = None, reason: str = "reserve") -> None:
    if amount_s <= 0:
        return
    grants = _valid_grants(c, user_id)
    available = sum(g["remaining_s"] for g in grants)
    if available < amount_s:
        raise InsufficientCredits(amount_s, available)
    left = amount_s
    for g in grants:
        take = min(left, g["remaining_s"])
        if take <= 0:
            continue
        c.execute("UPDATE grants SET remaining_s=remaining_s-? WHERE id=?", (take, g["id"]))
        c.execute("INSERT INTO holds(user_id, job_id, generation_id, grant_id, amount_s, created_at)"
                  " VALUES(?,?,?,?,?,?)", (user_id, job_id, generation_id, g["id"], take, now()))
        _log(c, user_id, g["id"], job_id, generation_id, -take, reason)
        left -= take
        if left == 0:
            break


def release(c: sqlite3.Connection, job_id: str, generation_id: int | None = None,
            amount_s: int | None = None, reason: str = "refund") -> int:
    """Give credits back to the grants they came from (most recently taken first). Returns seconds released.

    A grant never goes above its amount: if it was revoked (refund / dispute) or cut down (partial refund)
    while the seconds were held, the part that no longer fits is forfeited (ledger: forfeit:<reason>, 0 delta)
    instead of silently re-crediting a refunded purchase."""
    if generation_id is None:
        holds = c.execute("SELECT * FROM holds WHERE job_id=? AND generation_id IS NULL ORDER BY id DESC",
                          (job_id,)).fetchall()
    else:
        holds = c.execute("SELECT * FROM holds WHERE job_id=? AND generation_id=? ORDER BY id DESC",
                          (job_id, generation_id)).fetchall()
    left = sum(h["amount_s"] for h in holds) if amount_s is None else amount_s
    released = 0
    for h in holds:
        if left <= 0:
            break
        give = min(left, h["amount_s"])
        g = c.execute("SELECT amount_s, remaining_s, revoked_at FROM grants WHERE id=?", (h["grant_id"],)).fetchone()
        room = 0 if (g is None or g["revoked_at"] is not None) else max(0, g["amount_s"] - g["remaining_s"])
        back = min(give, room)
        if back:
            c.execute("UPDATE grants SET remaining_s=remaining_s+? WHERE id=?", (back, h["grant_id"]))
            _log(c, h["user_id"], h["grant_id"], job_id, generation_id, back, reason)
        if give > back:
            _log(c, h["user_id"], h["grant_id"], job_id, generation_id, 0, f"forfeit:{reason}")
        if give == h["amount_s"]:
            c.execute("DELETE FROM holds WHERE id=?", (h["id"],))
        else:
            c.execute("UPDATE holds SET amount_s=amount_s-? WHERE id=?", (give, h["id"]))
        left -= give
        released += back
    return released


def settle(c: sqlite3.Connection, user_id: int, job_id: str, actual_s: int,
           generation_id: int | None = None) -> None:
    """Move the hold to exactly `actual_s`: refund the surplus or reserve the shortfall (may raise)."""
    current = held(c, job_id, generation_id)
    if actual_s < current:
        release(c, job_id, generation_id, current - actual_s, reason="settle_refund")
    elif actual_s > current:
        reserve(c, user_id, actual_s - current, job_id, generation_id, reason="settle_extra")
