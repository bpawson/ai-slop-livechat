"""Extra numbers for the owner panel (the Admin face), merged into GET /api/admin/stats.

Days are UTC. Revenue is a gross *estimate* from the grants the webhooks created: each pack at its price times the
share that wasn't refunded (a refund cuts the grant, billing._cut_grant), legacy plan invoices at list price. Fees
are estimated with plans.fee_usd (US card + Managed Payments). Stripe is the source of truth.
"""
from __future__ import annotations

import datetime as dt
import sqlite3

from . import config, db, plans
from .db import now

DAYS = 30


def _day_keys(t: int, n: int = DAYS) -> list[str]:
    today = dt.datetime.fromtimestamp(t, dt.timezone.utc).date()
    return [(today - dt.timedelta(days=i)).isoformat() for i in range(n - 1, -1, -1)]


def _series(c: sqlite3.Connection, sql: str, since: int, keys: list[str]) -> list[float]:
    got = {r[0]: r[1] for r in c.execute(sql, (since,))}
    return [round(float(got.get(k) or 0), 4) for k in keys]


def _top_errors(c: sqlite3.Connection, since: int) -> list[dict]:
    rows = c.execute(
        "SELECT error, COUNT(*) n, MAX(at) last FROM ("
        " SELECT error, COALESCE(finished_at, created_at) at FROM jobs WHERE error IS NOT NULL AND error!='' AND created_at>?"
        " UNION ALL"
        " SELECT error, COALESCE(finished_at, created_at) at FROM generations WHERE error IS NOT NULL AND error!='' "
        " AND created_at>?) GROUP BY error ORDER BY n DESC, last DESC LIMIT 8", (since, since)).fetchall()
    return [{"error": (r["error"] or "")[:200], "count": r["n"], "last_at": r["last"]} for r in rows]


def extended() -> dict:
    t = now()
    keys = _day_keys(t)
    since = int(dt.datetime.fromisoformat(keys[0]).replace(tzinfo=dt.timezone.utc).timestamp())
    d30, d7 = t - 30 * 86400, t - 7 * 86400
    price = {p.id: p.price_usd for p in plans.PLANS.values()}
    with db.read() as c:
        q = lambda sql, *a: c.execute(sql, a).fetchone()[0]  # noqa: E731
        day = "date({col},'unixepoch')"
        daily = {
            "days": keys,
            "signups": _series(c, f"SELECT {day.format(col='created_at')} d, COUNT(*) FROM users WHERE created_at>=? "
                                  "GROUP BY d", since, keys),
            "active_users": _series(c, f"SELECT {day.format(col='created_at')} d, COUNT(DISTINCT user_id) FROM jobs "
                                       "WHERE created_at>=? GROUP BY d", since, keys),
            "jobs": _series(c, f"SELECT {day.format(col='created_at')} d, COUNT(*) FROM jobs WHERE created_at>=? "
                               "GROUP BY d", since, keys),
            "jobs_failed": _series(c, f"SELECT {day.format(col='created_at')} d, COUNT(*) FROM jobs WHERE "
                                      "status='failed' AND created_at>=? GROUP BY d", since, keys),
            "video_minutes": _series(c, f"SELECT {day.format(col='started_at')} d, SUM(measured_s)/60.0 FROM jobs "
                                        "WHERE started_at>=? GROUP BY d", since, keys),
            "api_usd": [0.0] * len(keys),
            "revenue_usd": [0.0] * len(keys),
        }
        spend = {r["day"]: r["usd"] for r in c.execute("SELECT day, usd FROM spend_daily WHERE day>=?", (keys[0],))}
        daily["api_usd"] = [round(spend.get(k, 0.0), 4) for k in keys]
        rev = dict.fromkeys(keys, 0.0)
        sold = dict.fromkeys(plans.PACKS_BY_ID, 0)
        fees = 0.0
        managed = config.get().stripe_managed_payments
        for r in c.execute(f"SELECT {day.format(col='created_at')} d, kind, plan, source_ref, amount_s FROM grants "
                           "WHERE created_at>=? AND kind IN ('plan','pack')", (since,)):
            if r["kind"] == "pack":
                pack = plans.PACKS_BY_ID.get(r["plan"] or "")
                if pack is None:
                    continue
                kept = min(1.0, r["amount_s"] / (pack.minutes * 60))  # 0 once fully refunded / disputed
                rev[r["d"]] = rev.get(r["d"], 0.0) + pack.price_usd * kept
                fees += plans.fee_usd(pack.price_usd, managed)  # Stripe keeps its fee on a refund too
                sold[pack.id] += kept > 0
            elif (r["source_ref"] or "").startswith("invoice:"):  # a legacy subscription renewal
                rev[r["d"]] = rev.get(r["d"], 0.0) + price.get(r["plan"] or "", 0)
        daily["revenue_usd"] = [round(rev.get(k, 0.0), 2) for k in keys]

        subs = {r["plan"]: r["n"] for r in c.execute(
            "SELECT plan, COUNT(*) n FROM users WHERE plan!='free' AND subscription_status IN "
            "('active','trialing','past_due') GROUP BY plan")}
        buyers = q("SELECT COUNT(DISTINCT user_id) FROM grants WHERE kind='pack' AND amount_s>0")
        buyers_30 = q("SELECT COUNT(DISTINCT user_id) FROM grants WHERE kind='pack' AND amount_s>0 AND created_at>=?",
                      since)
        api_30 = round(q("SELECT COALESCE(SUM(usd),0) FROM spend_daily WHERE day>=?", keys[0]), 2)
        rev_30 = round(sum(daily["revenue_usd"]), 2)
        comments = {r["status"]: r["n"] for r in c.execute("SELECT status, COUNT(*) n FROM comments GROUP BY status")}
        gens = {r["status"]: r["n"] for r in c.execute(
            "SELECT status, COUNT(*) n FROM generations WHERE created_at>? GROUP BY status", (d7,))}
        refs = {r["status"]: r["n"] for r in c.execute("SELECT status, COUNT(*) n FROM referrals GROUP BY status")}
        out = {
            "daily": daily,
            "money": {
                "packs_30d": sold, "buyers_30d": buyers_30,
                "revenue_30d_usd_est": rev_30, "api_usd_30d": api_30,
                "fees_30d_usd_est": round(fees, 2),
                "margin_30d_usd_est": round(rev_30 - fees - api_30, 2),  # what's left after Stripe and the AI
                "api_usd_per_video_minute_30d": round(api_30 / max(1e-9, sum(daily["video_minutes"])), 4)
                if sum(daily["video_minutes"]) else None,
            },
            "usage": {
                "video_minutes_30d": round(sum(daily["video_minutes"]), 1),
                "active_users_30d": q("SELECT COUNT(DISTINCT user_id) FROM jobs WHERE created_at>?", d30),
                "paying_users": buyers + sum(subs.values()),  # anyone who bought a pack (and kept it), + legacy subs
                "generations_7d_by_status": gens,
            },
            "top_errors_7d": _top_errors(c, d7),
            "comments": {"by_status": comments,
                         "created_24h": q("SELECT COUNT(*) FROM comments WHERE created_at>?", t - 86400),
                         "creators_with_pending": q("SELECT COUNT(DISTINCT user_id) FROM comments WHERE "
                                                    "status='pending'")},
            "published": {"total": q("SELECT COUNT(*) FROM published_pages"),
                          "new_7d": q("SELECT COUNT(*) FROM published_pages WHERE created_at>?", d7),
                          "creators": q("SELECT COUNT(DISTINCT user_id) FROM published_pages")},
            "referrals": {"by_status": refs,
                          "rewarded_30d": q("SELECT COUNT(*) FROM referrals WHERE rewarded_at>?", d30),
                          "bonus_minutes_30d": round(q("SELECT COALESCE(SUM(amount_s),0) FROM grants WHERE "
                                                       "kind='bonus' AND created_at>?", d30) / 60, 1)},
        }
    st = config.get()
    # what the panel's switches control (guard.state() reports the effective result incl. env vars + spend cap)
    out["switches"] = {"pause_free": db.flag("pause_free") == "1", "pause_all": db.flag("pause_all") == "1",
                       "env_pause_free": st.pause_free, "env_pause_all": st.pause_all,
                       "economy": db.flag("economy") == "1", "env_economy": st.economy}  # env: off | on | auto
    return out


# ---------- OpenAI rate limits (the engine's shared AIMD limiters, one per model: slopchat/openai_api.py) ----------

def openai_limits(queued: int = 0) -> dict:
    """Per model: how many requests it may have in flight right now (the AIMD limiter halves this on every burst of
    429s and grows it back on successes) against the ceiling (OPENAI_MAX_CONCURRENCY), what is in flight, the 429s
    and the time new requests were held back over the last hour, plus one plain-words verdict on what to change.
    In memory, per server process: it starts empty after a restart. `queued`: work waiting for a worker slot."""
    s = config.get()
    try:
        from . import engine
        oa = engine.mod().openai_api
        raw, ceiling = oa.limiter_stats(), int(oa.MAX_CONCURRENCY)
    except Exception:  # no engine (tests / a broken install): the panel just shows nothing here
        raw, ceiling = [], None
    models = []
    for r in sorted(raw, key=lambda r: str(r.get("key"))):
        allowed = max(1, int(r.get("limit") or 1))
        hits, paused = int(r.get("throttled_1h") or 0), float(r.get("paused_1h_s") or 0)
        status = "limited" if hits or allowed < r["ceiling"] else (
            "at_ceiling" if (r.get("peak_1h") or 0) >= r["ceiling"] else "ok")
        models.append({"model": r["key"], "allowed_now": allowed, "ceiling": r["ceiling"], "in_flight": r["in_flight"],
                       "peak_1h": r.get("peak_1h"), "throttled_1h": hits, "paused_1h_s": round(paused),
                       "paused_now_s": round(float(r.get("paused_for_s") or 0)), "status": status,
                       "requests": int(r.get("ok") or 0) + int(r.get("throttled") or 0)})
    limited = [m for m in models if m["throttled_1h"]]
    full = [m for m in models if m["status"] == "at_ceiling"]
    wc = s.worker_concurrency
    if not models:
        level, advice = "ok", "No OpenAI requests since the server last started."
    elif limited:
        n = sum(m["throttled_1h"] for m in limited)
        level, advice = "warn", (
            f"OpenAI rate-limited this server {n} time{'s' if n != 1 else ''} in the last hour "
            f"({', '.join(m['model'] for m in limited)}). Your OpenAI usage tier is the limit, so jobs just take "
            "longer. "
            f"Don't raise WORKER_CONCURRENCY ({wc}) or OPENAI_MAX_CONCURRENCY: that only adds waiting. It eases by "
            "itself as OpenAI moves the account up a tier (platform.openai.com -> Settings -> Limits).")
    elif full or queued:
        why = (f"{', '.join(m['model'] for m in full)} reached this server's own cap of {ceiling} at once"
               if full else f"{queued} job{'s' if queued != 1 else ''} waiting for a free worker slot")
        step = (f"raise WORKER_CONCURRENCY ({wc} -> 8); only if a model then sits at {ceiling} at once, raise "
                "OPENAI_MAX_CONCURRENCY too" if wc < 8 else
                f"raise OPENAI_MAX_CONCURRENCY ({ceiling} -> {(ceiling or 32) * 2}), then WORKER_CONCURRENCY")
        level, advice = "info", (
            f"No rate limits from OpenAI in the last hour, and {why}. There is room to go faster: once OpenAI's "
            f"Limits page shows usage tier 2 or higher, {step}.")
    else:
        level, advice = "ok", "No rate limits from OpenAI in the last hour. Nothing to change."
    return {"models": models, "ceiling": ceiling, "worker_concurrency": wc, "queued": queued, "level": level,
            "advice": advice, "window_s": 3600}
