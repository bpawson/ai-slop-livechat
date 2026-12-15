"""Running unattended: the cheap liveness probe, the watchdogs that raise owner alerts, the weekly summary email and
the nightly backup schedule.

Alerts raised here (see alerts.py; each kind at most once an hour unless alerts.COOLDOWNS says otherwise):
- spend breaker tripped (guard.add_spend -> spend_crossed), worker crashed / stopped, jobs failing above
  ALERT_FAILED_JOBS_PER_HOUR, Stripe webhook signature / processing failures, a 5xx spike
  (ALERT_5XX_PER_10MIN), an AI model fallback or transcription outage (engine listener), a failed backup,
  API cost per video-minute above COST_ALERT_USD_PER_MIN (check_costs; once a day; also drives ECONOMY=auto).
"""
from __future__ import annotations

import asyncio
import collections
import datetime as dt
import logging
import threading
import time
import traceback

from fastapi import APIRouter

from . import alerts, backup, config, db, guard, plans
from .db import now

log = logging.getLogger("slopchat.ops")

router = APIRouter(tags=["health"])


@router.get("/api/health/live")
def live():
    """For uptime monitors: the process answers HTTP. No database, no disk, no engine import."""
    return {"ok": True}


# ---------- 5xx spike ----------

_5xx: collections.deque = collections.deque()
_5xx_lock = threading.Lock()
WINDOW_5XX_S = 600


def _safe_path(path: str) -> str:
    # creators' webhook secrets live in the path; never put them in an email
    if path.startswith("/api/integrations/webhook/"):
        return "/api/integrations/webhook/…"
    return path[:120]


def note_5xx(path: str, status: int) -> None:
    threshold = config.get().alert_5xx_per_10min
    if threshold <= 0:
        return
    t = time.monotonic()
    with _5xx_lock:
        _5xx.append((t, _safe_path(path), status))
        while _5xx and _5xx[0][0] < t - WINDOW_5XX_S:
            _5xx.popleft()
        n = len(_5xx)
        if n < threshold:
            return
        top = collections.Counter(f"{st} {p}" for _, p, st in _5xx).most_common(5)
        _5xx.clear()  # the next alert needs a fresh spike (and alerts.py caps it at one an hour anyway)
    alerts.raise_alert("http_5xx", f"{n} server errors in the last 10 minutes",
                       "The site answered with server errors (HTTP 5xx, not counting deliberate 503 pauses) "
                       f"{n} times in 10 minutes. Most common:\n"
                       + "\n".join(f"  {k}  x{v}" for k, v in top)
                       + "\n\nCheck the logs (Railway: the service's Deploy Logs, search for 'unhandled error').")


class ErrorRateMiddleware:
    """Pure ASGI middleware: counts 5xx answers and unhandled exceptions (which never reach other middleware)."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        seen: dict = {}

        async def send_wrapper(message):
            if message["type"] == "http.response.start":
                seen["status"] = message["status"]
            await send(message)
        try:
            await self.app(scope, receive, send_wrapper)
        except Exception:
            note_5xx(scope.get("path", ""), 500)
            raise
        st = seen.get("status", 0)
        if st >= 500 and st != 503:  # 503 = deliberate (paused, not configured); it has its own alerts
            note_5xx(scope.get("path", ""), st)


# ---------- Stripe ----------

_sig_fail: collections.deque = collections.deque()
SIG_FAILS = 3


def stripe_signature_failed(header: str | None) -> None:
    """Requests without a Stripe-looking signature header are internet noise; repeated *real-looking* failures
    mean STRIPE_WEBHOOK_SECRET doesn't match the endpoint (e.g. it was recreated) and payments aren't recorded."""
    if not header or "t=" not in header or "v1=" not in header:
        return
    t = time.monotonic()
    with _5xx_lock:
        _sig_fail.append(t)
        while _sig_fail and _sig_fail[0] < t - 3600:
            _sig_fail.popleft()
        n = len(_sig_fail)
    if n >= SIG_FAILS:
        alerts.raise_alert("stripe_signature", "Stripe webhooks are being rejected (bad signature)",
                           f"{n} Stripe webhook deliveries in the last hour failed signature checks, so pack "
                           "purchases and refunds are NOT being recorded.\n\nMost likely STRIPE_WEBHOOK_SECRET doesn't "
                           "match the webhook endpoint (it changes when the endpoint is recreated, and test and live "
                           "mode have different secrets). Fix: Stripe Dashboard -> Developers -> Webhooks -> your "
                           "endpoint -> Signing secret -> copy it into STRIPE_WEBHOOK_SECRET and redeploy. Stripe "
                           "retries failed deliveries for 3 days, so nothing is lost if you fix it soon.")


def stripe_processing_failed(event: dict, exc: BaseException) -> None:
    alerts.raise_alert("stripe_processing", f"A Stripe webhook failed to process ({event.get('type', '?')})",
                       f"Event {event.get('id', '?')} ({event.get('type', '?')}) raised {type(exc).__name__} while "
                       "being applied. Stripe will retry it automatically (for up to 3 days); if this keeps "
                       "happening, check the logs for the traceback and the customer in the Stripe Dashboard.")


# ---------- spend breaker ----------

def spend_crossed(before: float, after: float) -> None:
    s = config.get()
    cap = s.daily_spend_cap_usd
    if cap <= 0:
        return
    if before < cap <= after:
        alerts.raise_alert("spend_all_paused", f"Daily AI spend cap reached (${after:.2f}): ALL generations paused",
                           f"Today's OpenAI spend reached ${after:.2f} of the ${cap:.2f} DAILY_SPEND_CAP_USD, so every "
                           "new job and restyle is paused until 00:00 UTC. Queued work waits and resumes by itself.\n\n"
                           "If this is real demand: raise DAILY_SPEND_CAP_USD and redeploy. If it looks like abuse: "
                           "check the owner panel's top users / errors.")
    elif before < cap * s.free_pause_fraction <= after:
        alerts.raise_alert("spend_free_paused", f"Free generations paused: AI spend at "
                                                f"{round(100 * after / cap)}% of today's cap",
                           f"Today's OpenAI spend reached ${after:.2f}, {round(100 * s.free_pause_fraction)}% of the "
                           f"${cap:.2f} cap, so Free accounts' generations are paused until 00:00 UTC. Bought minutes keep "
                           f"working until 100%.")


# ---------- engine (model fallback / transcription / account errors) ----------

# After OpenAI says the account is out of credit or the key is bad, new jobs are refused up front for a few minutes
# (jobs.create -> openai_blocked) instead of letting creators upload a whole video that then fails. Any later success
# would still be fine: the block simply runs out, and the next job tries OpenAI again.
OPENAI_BLOCK_S = 300.0
_openai_block: dict = {"until": 0.0, "kind": ""}


def openai_blocked() -> str | None:
    """'quota' / 'auth' while a recent account-level OpenAI error blocks new jobs, else None."""
    return _openai_block["kind"] if now() < _openai_block["until"] else None


def on_openai_error(event: dict) -> None:
    """slopchat.openai_api error listener: account-level problems that fail EVERY job until a human fixes them.
    Called on every occurrence; alerts.py sends at most one email per kind an hour and counts the repeats."""
    if event.get("kind") in ("quota", "auth"):
        _openai_block.update(until=now() + OPENAI_BLOCK_S, kind=event["kind"])
    if event.get("kind") == "quota":
        alerts.raise_alert("openai_quota", "OpenAI says the account is out of credit: every job is failing",
                           "OpenAI answered 429 insufficient_quota: the API account has no credit left (or its "
                           f"monthly budget was reached). Detail: {event.get('reason') or '-'}\n\n"
                           "Until that's fixed new jobs are refused up front (\"The AI service is unavailable right now\") and "
                           "running ones fail at once and are refunded automatically. Nothing retries in a loop.\n\n"
                           "Fix: platform.openai.com -> Settings -> Billing: add credit (and turn on auto-recharge), "
                           "or raise the project's monthly budget under Limits. It works again within a minute, no "
                           "redeploy needed. Users whose jobs failed can simply start them again.")
    elif event.get("kind") == "auth":
        alerts.raise_alert("openai_key", "OpenAI rejected the API key: every job is failing",
                           "OpenAI answered 401 (invalid or revoked API key) to "
                           f"{event.get('path')}. Detail: {event.get('reason') or '-'}\n\n"
                           "Every job fails and is refunded until the key is fixed. Fix: create a new key at "
                           "platform.openai.com -> API keys, put it in OPENAI_API_KEY (Railway -> Variables) and "
                           "redeploy.")


def outage_gave_up(what: str, ident, waited_s: int) -> None:
    """Work that waited out an OpenAI outage (worker.outage_delay) for the whole retry budget was failed + refunded.
    Called once per job / generation; alerts.py turns any number of them into one email an hour (repeats counted)."""
    m = max(1, round(waited_s / 60))
    mins = f"{m} minute{'s' if m != 1 else ''}"
    alerts.raise_alert("openai_outage", f"OpenAI has been down for over {mins}: waiting jobs are now failing",
                       f"OpenAI kept failing (server errors, timeouts or rate limits) for a {what} ({ident}) through "
                       f"{mins} of automatic retries, so it was failed and the "
                       "customer's minutes were refunded. Other jobs that hit the same outage get the same treatment "
                       "(this email counts them; you get at most one an hour).\n\n"
                       "Usually there is nothing to fix on your side: check https://status.openai.com. Every job "
                       "keeps retrying by itself for up to OUTAGE_RETRY_MAX_S (default 30 minutes) before it gives up, "
                       "and once OpenAI is back everything works again with no redeploy. If status.openai.com says "
                       "all is well, check the OPENAI_API_KEY / OPENAI_BASE_URL settings and the server's logs. A long "
                       "outage: Pause ALL generations in the owner panel, so customers get a clear 'paused' message.")


def on_model_fallback(event: dict) -> None:
    if event.get("role") == "transcribe":
        alerts.raise_alert("transcription_unavailable", f"Transcription is unavailable ({event.get('model')})",
                           f"OpenAI refused the transcription model {event.get('model')}: {event.get('reason')}\n\n"
                           "Jobs keep working without the streamer's speech (chat reacts to the visuals only), so "
                           "quality drops for talking-heavy videos. whisper-1 is the only model that returns segment "
                           "timestamps; check https://platform.openai.com/docs/deprecations and your project's model "
                           "access. It is retried automatically every 6 hours.")
        return
    nxt = event.get("fallback")
    alerts.raise_alert("model_fallback", f"AI model fallback: {event.get('model')} -> {nxt or 'none left'}",
                       f"OpenAI refused the {event.get('role')} model {event.get('model')}: {event.get('reason')}\n\n"
                       + (f"Requests now go to {nxt} automatically (chat still works; quality or cost may differ "
                          "slightly). " if nxt else "No fallback model is left: these requests now FAIL. ")
                       + "The refused model is retried every 6 hours. If it was retired, update the model chains in "
                         "slopchat/settings.py (MODEL_FALLBACKS / DEFAULTS).")


# ---------- watchdog ----------

def check_worker(worker) -> bool:
    s = config.get()
    if not s.worker_enabled or worker.healthy():
        return True
    heal = getattr(worker, "heal", None)
    if heal and heal() and worker.healthy():  # restarted in place: nothing for the owner to do
        log.warning("job worker loop died and was restarted automatically")
        return True
    alerts.raise_alert("worker_stopped", "The job worker is not running",
                       "The background worker that runs uploads through the AI has stopped, so new jobs will sit in "
                       "the queue. A restart re-queues everything automatically.\n\nFix: Railway -> the service -> "
                       "Deployments -> ... -> Restart (or redeploy). Then check the logs for 'worker' errors.")
    return False


def check_failures(t: int | None = None) -> dict:
    s = config.get()
    t = t or now()
    since = t - 3600
    with db.read() as c:
        failed_jobs = c.execute("SELECT COUNT(*) FROM jobs WHERE status='failed' AND finished_at>?", (since,)).fetchone()[0]
        failed_gens = c.execute("SELECT COUNT(*) FROM generations WHERE status='failed' AND finished_at>? AND "
                                "COALESCE(error,'') NOT IN ('analysis failed','upload expired')", (since,)).fetchone()[0]
        # successes = work that went through the AI: chat-editor saves (free, no OpenAI call: editor.py) don't count,
        # or a busy editing session would hide an OpenAI outage that fails every new job (load test, outage scenario)
        done = c.execute("SELECT COUNT(*) FROM generations WHERE status='done' AND finished_at>? AND COALESCE(CASE WHEN "
                         "json_valid(settings_json) THEN json_extract(settings_json, '$._edit.kind') END, '') "
                         "NOT IN ('save', 'auto')", (since,)).fetchone()[0]
        errors = c.execute("SELECT error, COUNT(*) n FROM (SELECT error FROM jobs WHERE status='failed' AND "
                           "finished_at>? UNION ALL SELECT error FROM generations WHERE status='failed' AND "
                           "finished_at>?) GROUP BY error ORDER BY n DESC LIMIT 3", (since, since)).fetchall()
    failed = failed_jobs + failed_gens
    out = {"failed": failed, "done": done, "alert": False}
    limit = s.alert_failed_jobs_per_hour
    if limit > 0 and failed >= limit and failed >= done:
        out["alert"] = True
        alerts.raise_alert("jobs_failing", f"{failed} jobs failed in the last hour",
                           f"{failed} jobs/generations failed in the last hour ({done} succeeded). Users were "
                           "refunded automatically. Most common errors:\n"
                           + "\n".join(f"  x{r['n']}  {(r['error'] or '?')[:160]}" for r in errors)
                           + "\n\nCheck the owner panel (Top errors) and the logs ('analysis failed' / "
                             "'generation ... failed'): usually an OpenAI outage, an exhausted OpenAI budget or a "
                             "model problem.")
    return out


def worker_crashed(kind: str, ident) -> None:
    alerts.raise_alert("worker_crash", f"Worker crashed on {kind} {ident}",
                       f"An unexpected error escaped the job pipeline ({kind} {ident}). The worker keeps running; the "
                       "job may be stuck. Traceback (newest call last):\n\n" + traceback.format_exc()[-2500:])


# ---------- API cost per video-minute (margin protection) ----------
# Debt is already impossible (the OpenAI project budget + DAILY_SPEND_CAP_USD stop the spending), but a price rise
# or a pricier model could quietly eat the margin. This compares what the AI really cost with the video-minutes
# customers actually used, emails the owner when it drifts up, and (ECONOMY=auto) switches economy mode on/off.

# Measured 2026-11-03 on the 5-minute fixture, chat engine v2b (Ledger prices): transcription $0.006 + frames
# $0.0037 + story $0.0005 = analysis ~$0.010 per video-minute; each crowd (gpt-5.4-nano) $0.0043-0.0054. So a
# video-minute costs ~$0.0155 with one crowd and ~$0.020-0.021 with both included crowds.
NORMAL_USD_PER_MIN = (0.015, 0.021)
# Economy mode, measured the same way: the writer on gpt-5-nano costs $0.0015 a crowd-minute instead of $0.0054
# (-73%); transcription and frames stay as they are (gpt-5-nano frame descriptions missed every elimination banner,
# and gpt-4.1-nano is retired). A video-minute $0.0155 -> $0.0116 (one crowd) / $0.021 -> $0.013 (both crowds).
ECONOMY_SAVING = "about 25-40% less API cost per video-minute"
ECONOMY_SAVING_DETAIL = "the chat writer itself ~70% cheaper; transcription and frame descriptions cost the same"


def cost_window(t: int | None = None) -> dict:
    """Real API cost per CONSUMED video-minute over the last COST_ALERT_WINDOW_DAYS (from the start of that UTC day).

    Cost = spend_daily (every job's and generation's Ledger usd, guard.add_spend). Consumed = net seconds charged in
    the credits ledger over the same span: charges minus refunds, job-linked rows only (grants, plan changes and
    revocations aren't usage). Free minutes count too: they cost the same to serve."""
    s = config.get()
    t = t or now()
    first = dt.datetime.fromtimestamp(t - s.cost_window_days * 86400, dt.timezone.utc).date()
    since = int(dt.datetime(first.year, first.month, first.day, tzinfo=dt.timezone.utc).timestamp())
    with db.read() as c:
        usd = float(c.execute("SELECT COALESCE(SUM(usd),0) FROM spend_daily WHERE day>=?",
                              (first.isoformat(),)).fetchone()[0])
        net_s = -int(c.execute("SELECT COALESCE(SUM(delta_s),0) FROM ledger WHERE job_id IS NOT NULL AND created_at>=?",
                               (since,)).fetchone()[0])
    minutes = max(0, net_s) / 60
    rate = round(usd / minutes, 5) if minutes > 0 else None
    thr = s.cost_alert_usd_per_min
    return {"days": s.cost_window_days, "since": since, "usd": round(usd, 4), "minutes": round(minutes, 1),
            "usd_per_min": rate, "threshold": thr, "min_minutes": s.cost_alert_min_minutes,
            "enough_data": minutes > 0 and minutes >= s.cost_alert_min_minutes,
            "over": bool(thr > 0 and rate is not None and rate > thr),
            "normal_usd_per_min": list(NORMAL_USD_PER_MIN),
            "margins": plan_margins(rate) if rate is not None else []}


def plan_margins(usd_per_min: float) -> list[dict]:
    """What each pack leaves if its buyer uses every minute at this cost: the price, less Stripe's fee
    (plans.fee_usd: US card + Managed Payments when on) and the AI. Before tax (Stripe as merchant of record adds and
    remits it). Prices and minutes come from plans.py, so a price change shows up here by itself."""
    managed = config.get().stripe_managed_payments
    out = []
    for p in plans.PACKS:
        cost, fee = p.minutes * usd_per_min, plans.fee_usd(p.price_usd, managed)
        left = p.price_usd - fee - cost
        out.append({"id": p.id, "name": p.name, "price_usd": p.price_usd, "minutes": p.minutes,
                    "api_usd": round(cost, 2), "fee_usd": round(fee, 2), "margin_usd": round(left, 2),
                    "margin_pct": round(100 * left / p.price_usd, 1),
                    "break_even_usd_per_min": round((p.price_usd - fee) / p.minutes, 4)})
    free = plans.PLANS["free"].one_time_minutes
    out.append({"id": "free", "name": "Free", "price_usd": 0, "minutes": free, "api_usd": round(free * usd_per_min, 2),
                "fee_usd": 0,
                "margin_usd": round(-free * usd_per_min, 2), "margin_pct": None, "break_even_usd_per_min": None})
    return out


def margins_line(w: dict) -> str:
    """One line for emails: "Small pack $3.11 (62%) · Pack ..." (the free 10 minutes are a cost, not a margin)."""
    return " · ".join(f"{m['name']} {'-' if m['margin_usd'] < 0 else ''}${abs(m['margin_usd']):.2f} "
                      f"({m['margin_pct']:.0f}%)"
                      for m in w["margins"] if m["margin_pct"] is not None) or "no minutes used yet"


def check_costs(t: int | None = None) -> dict:
    """The cost-drift alarm (Monitor._watch, every 5 minutes): email the owner at most once a day while the API cost
    per consumed video-minute is above COST_ALERT_USD_PER_MIN, and run ECONOMY=auto's hysteresis (on above the
    threshold, off again below 80% of it). Skipped below COST_ALERT_MIN_MINUTES; COST_ALERT_USD_PER_MIN=0 = off."""
    s = config.get()
    t = t or now()
    w = cost_window(t)
    w.update(alert=False, economy_auto=None)
    thr, rate = s.cost_alert_usd_per_min, w["usd_per_min"]
    if s.economy != "auto" or thr <= 0:
        if guard.auto_state() is not None:  # nothing may hold automatic economy on any more
            guard.set_auto(None)
            w["economy_auto"] = "off"
            log.warning("economy mode (auto) cleared: ECONOMY=%s, COST_ALERT_USD_PER_MIN=%s", s.economy, thr)
    if thr <= 0:
        w["status"] = "off"
        return w
    if not w["enough_data"]:
        w["status"] = "not_enough_data"  # too few minutes to judge: automatic economy keeps its current state
        return w
    w["status"] = "over" if rate > thr else "ok"
    eco = guard.economy()  # before any change below: what the owner's switches are doing right now
    if s.economy == "auto":
        cur = guard.auto_state()
        if rate > thr and (cur is None or cur.get("usd_per_min") != round(rate, 4)):
            guard.set_auto({"since": (cur or {}).get("since") or t, "usd_per_min": round(rate, 4), "threshold": thr,
                            "days": w["days"]})
            if cur is None:
                w["economy_auto"] = "on"
                log.warning("economy mode switched ON automatically: $%.4f per video-minute > $%.4f", rate, thr)
        elif cur is not None and rate < thr * guard.AUTO_OFF_FRACTION:
            guard.set_auto(None)
            w["economy_auto"] = "off"
            log.warning("economy mode switched OFF automatically: $%.4f per video-minute < $%.4f", rate,
                        thr * guard.AUTO_OFF_FRACTION)
    if rate > thr:
        w["alert"] = True
        alerts.raise_alert("cost_drift", f"API costs are up: ${rate:.3f} per video-minute (alarm at ${thr:.3f})",
                           cost_alert_text(w, eco))
    return w


def cost_alert_text(w: dict, eco: dict) -> str:
    s = config.get()
    rate, thr = w["usd_per_min"], w["threshold"]
    lo, hi = NORMAL_USD_PER_MIN
    rows = []
    for m in w["margins"]:
        if m["margin_pct"] is None:
            rows.append(f"  {m['name']:<10} {m['minutes']} free minutes cost you ${m['api_usd']:.2f} per new account")
        else:
            keep = (f"you keep ${m['margin_usd']:.2f}" if m["margin_usd"] >= 0
                    else f"you LOSE ${-m['margin_usd']:.2f}")
            rows.append(f"  {m['name']:<10} ${m['price_usd']:g} for {m['minutes']} min: Stripe ${m['fee_usd']:.2f}, "
                        f"the AI ${m['api_usd']:.2f}, {keep} ({m['margin_pct']:.0f}%)"
                        + ("  <- LOSING MONEY" if m["margin_usd"] < 0 else ""))
    if w.get("economy_auto") == "on":
        eco_line = (f"ECONOMY=auto has just switched economy mode ON by itself. It switches off again once the cost "
                    f"falls below ${thr * guard.AUTO_OFF_FRACTION:.3f} per minute.")
    elif eco["on"]:
        eco_line = (f"Economy mode is already on ({eco['reason']}). If the cost stays high with it on, the prices "
                    "need a look (option 2).")
    else:
        eco_line = "Economy mode is off."
    saving = f"{ECONOMY_SAVING} ({ECONOMY_SAVING_DETAIL}), and the chat gets noticeably plainer"
    if eco["on"] or w.get("economy_auto") == "on":
        step1 = (f"  1. Keep economy mode on while the cost is high (chat by {s.economy_chat_model}: {saving}). "
                 "The owner panel -> Kill switches -> Economy mode shows why it is on.\n")
    else:
        step1 = (f"  1. Turn on economy mode: owner panel -> Kill switches -> Economy mode. Chat is then written by "
                 f"{s.economy_chat_model}: {saving}. Instant, no redeploy; switch it off the same way.\n")
    fallback = ""
    try:  # a model fallback to a pricier model is a common cause; name it if one is active
        from . import engine
        gone = engine.mod().openai_api.unavailable_models()
        if gone:
            fallback = ("\n\nRight now these models are unavailable and a fallback is doing their work (it may cost "
                        "more): " + ", ".join(f"{m['model']} ({m['role']})" for m in gone) + ".")
    except Exception:
        pass
    return (f"Over the last {w['days']} days the AI cost ${w['usd']:.2f} for the {w['minutes']:.0f} video-minutes "
            f"customers used: ${rate:.3f} per minute. Normal is about ${lo:.3f}-{hi:.3f}, and the alarm is set at "
            f"${thr:.3f}. Usual causes: an OpenAI price rise, a change of model (or a fallback to a pricier one), "
            "or lots of extra restyles." + fallback
            + "\n\nIf every buyer used all their minutes at this cost, this is what you'd keep per pack (after "
              "Stripe's fee, before tax):\n" + "\n".join(rows)
            + f"\n\n{eco_line}\n\nWhat to do{':' if step1.startswith('  1. Keep') else ' (either one):'}\n" + step1
            + "  2. Review pricing: check https://openai.com/api/pricing (and the PRICES table in slopchat/openai_api.py), "
            "then raise pack prices or cut pack minutes (server/app/plans.py PACKS, the site's offer.json and "
            "scripts/stripe_setup.py for the new Stripe prices: ask Claude). Minutes already bought keep working; a "
            "new price applies from the next sale.\n\n"
            "You can't go into debt from this: DAILY_SPEND_CAP_USD and your OpenAI project budget still stop the "
            "spending. This alarm is about margin. COST_ALERT_USD_PER_MIN changes the alarm level (0 turns it off).")


# ---------- weekly summary ----------

def _week_start(t: dt.datetime) -> dt.datetime:
    monday = (t - dt.timedelta(days=t.weekday())).replace(hour=8, minute=0, second=0, microsecond=0)
    return monday if t >= monday else monday - dt.timedelta(days=7)


def weekly_due(t: dt.datetime | None = None) -> bool:
    if not config.get().weekly_summary:
        return False
    t = t or dt.datetime.now(dt.timezone.utc)
    last = db.flag("weekly_summary_at")
    return not last or int(last) < int(_week_start(t).timestamp())


def weekly_summary_text() -> tuple[str, str]:
    from . import admin_stats  # late: admin_stats imports plans (heavier)
    t = now()
    d7 = t - 7 * 86400
    x = admin_stats.extended()
    daily = x["daily"]
    last7 = lambda k: sum(daily[k][-7:])  # noqa: E731
    with db.read() as c:
        q = lambda sql, *a: c.execute(sql, a).fetchone()[0]  # noqa: E731
        signups = q("SELECT COUNT(*) FROM users WHERE created_at>? AND email NOT LIKE 'deleted-%'", d7)
        creators = q("SELECT COUNT(DISTINCT user_id) FROM jobs WHERE created_at>?", d7)
        users = q("SELECT COUNT(*) FROM users WHERE email NOT LIKE 'deleted-%'")
        failed = q("SELECT COUNT(*) FROM jobs WHERE status='failed' AND created_at>?", d7) + \
            q("SELECT COUNT(*) FROM generations WHERE status='failed' AND created_at>?", d7)
        jobs = q("SELECT COUNT(*) FROM jobs WHERE created_at>?", d7)
        waitlist = q("SELECT COUNT(*) FROM waitlist")
        alerts_n = q("SELECT COUNT(*) FROM alert_log WHERE created_at>? AND kind NOT IN ('weekly_summary','test')", d7)
    b = backup.status()
    cw, eco = cost_window(t), guard.economy()
    lines = [
        "Last 7 days on AI Slop Livechat:",
        "",
        f"  New sign-ups ........ {signups}  (accounts: {users}; waitlist: {waitlist}; sign-ups: {config.get().signups})",
        f"  Active creators ..... {creators}",
        f"  Jobs ................ {jobs}  ({failed} failed, all refunded)",
        f"  Video minutes ....... {last7('video_minutes'):.1f}",
        f"  Revenue (estimate) .. ${last7('revenue_usd'):.2f}   ({x['usage']['paying_users']} buyers so far)",
        f"  OpenAI spend ........ ${last7('api_usd'):.2f}",
        f"  API cost per minute . " + cost_line(cw),
        f"  Margin at full use .. {margins_line(cw)}  (after Stripe's fee)",
        f"  Economy mode ........ " + (f"ON: {eco['reason']}" if eco["on"] else "off"),
        f"  Owner alerts sent ... {alerts_n}",
        f"  Last backup ......... "
        + (dt.datetime.fromtimestamp(b['last_at'], dt.timezone.utc).strftime('%Y-%m-%d %H:%M UTC')
           if b["last_at"] else "never") + (" (FAILED since)" if b["last_error"] else ""),
        "",
        "Stripe is the source of truth for money; these are estimates from the app's own records.",
    ]
    return f"Weekly summary: {signups} sign-ups, {creators} active creators, ${last7('revenue_usd'):.2f} revenue", \
        "\n".join(lines)


def cost_line(w: dict) -> str:
    """API cost per video-minute (last N days), the alarm level and how much data it rests on, in one line."""
    thr = f"alarm at ${w['threshold']:.3f}" if w["threshold"] > 0 else "alarm OFF"
    if w["usd_per_min"] is None:
        return f"no minutes used in the last {w['days']} days ({thr})"
    lo, hi = NORMAL_USD_PER_MIN
    rough = "" if w["enough_data"] else f"; rough: only {w['minutes']:.0f} min used"
    return (f"${w['usd_per_min']:.3f} over the last {w['days']} days ({thr}; normal ${lo:.3f}-{hi:.3f}{rough})"
            + ("  <- ABOVE THE ALARM" if w["over"] else ""))


def send_weekly_summary() -> dict:
    subject, body = weekly_summary_text()
    db.set_flag("weekly_summary_at", str(now()))  # first: a failing provider must not resend every 5 minutes
    return alerts.send_now("weekly_summary", subject, body + "\n\nWEEKLY_SUMMARY=off turns this email off.")


# ---------- backups ----------

def run_backup() -> dict:
    try:
        return backup.run()
    except Exception as e:
        log.error("backup failed: %s", e)
        alerts.raise_alert("backup_failed", "The nightly database backup failed",
                           f"{type(e).__name__}: {str(e)[:400]}\n\nThe site keeps running; it retries at the next "
                           "check (every 10 minutes after the backup hour). Common causes: the volume is full (Railway "
                           "-> the service -> Volume -> grow it), or the off-site bucket keys / endpoint are wrong.")
        raise


# ---------- the loops ----------

class Monitor:
    WATCH_EVERY_S = 300
    BACKUP_EVERY_S = 600
    FIRST_DELAY_S = 60

    def __init__(self):
        self.tasks: list[asyncio.Task] = []

    async def start(self, worker) -> None:
        self.tasks = [asyncio.create_task(self._watch(worker))]
        if config.get().backups_enabled:
            self.tasks.append(asyncio.create_task(self._backups()))

    async def stop(self) -> None:
        for t in self.tasks:
            t.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        self.tasks = []

    async def _watch(self, worker) -> None:
        await asyncio.sleep(self.FIRST_DELAY_S)
        while True:
            try:
                check_worker(worker)
                await asyncio.to_thread(check_failures)
                if await asyncio.to_thread(weekly_due):
                    await asyncio.to_thread(send_weekly_summary)
            except Exception:
                log.error("watchdog pass failed:\n%s", traceback.format_exc())
            try:  # its own try: a cost-check problem must never stop the other watchdogs (and vice versa)
                await asyncio.to_thread(check_costs)
            except Exception:
                log.error("cost check failed:\n%s", traceback.format_exc())
            await asyncio.sleep(self.WATCH_EVERY_S)

    async def _backups(self) -> None:
        await asyncio.sleep(self.FIRST_DELAY_S * 2)
        while True:
            try:
                if await asyncio.to_thread(backup.due):
                    await asyncio.to_thread(run_backup)
            except Exception:
                pass  # logged + alerted in run_backup
            await asyncio.sleep(self.BACKUP_EVERY_S)


MONITOR = Monitor()


def reset() -> None:
    """Forget the in-memory counters (tests)."""
    with _5xx_lock:
        _5xx.clear()
        _sig_fail.clear()
    _openai_block.update(until=0.0, kind="")


def config_warnings() -> list[str]:
    """Short codes for /api/health (public: no prose, no values). Empty in dev."""
    s = config.get()
    if s.dev:
        return []
    out = []
    if not s.resend_api_key:
        out.append("resend_api_key_not_set")
    if not s.email_from_set:
        out.append("email_from_not_set")
    if not s.admin_emails:
        out.append("admin_emails_not_set")
    if not s.app_url.startswith("https://"):
        out.append("app_url_not_https")
    if s.backups_enabled and db.flag("backup_last_error"):
        out.append("backup_failing")
    return out


def effective_models() -> dict:
    """Which models new work uses right now (engine defaults + guard.model_overrides()), for the owner panel."""
    try:
        from . import engine
        d = engine.mod().settings.DEFAULTS
        chat, vision = d["chat"]["model"], d["analysis"]["vision_model"]
    except Exception:
        chat = vision = None
    s, o = config.get(), guard.model_overrides()
    return {"chat": o.get("chat", {}).get("model", chat), "vision": o.get("analysis", {}).get("vision_model", vision),
            "normal_chat": s.chat_model or chat, "economy_chat": s.economy_chat_model,
            "base_url": s.openai_base_url or "https://api.openai.com"}


def admin_status() -> dict:
    """The owner panel's "Running it" box."""
    s = config.get()
    engine_fb = []
    try:
        from . import engine
        engine_fb = engine.mod().openai_api.unavailable_models()
    except Exception:
        pass
    with db.read() as c:
        wl_total = c.execute("SELECT COUNT(*) FROM waitlist").fetchone()[0]
        wl_7d = c.execute("SELECT COUNT(*) FROM waitlist WHERE created_at>?", (now() - 7 * 86400,)).fetchone()[0]
    from .email import config_problem
    return {
        "signups": {"mode": s.signups, "invites": len(s.invite_emails)},
        "waitlist": {"count": wl_total, "new_7d": wl_7d},
        "alerts": {"enabled": s.alerts_enabled, "recipients": len(s.alert_emails), "weekly_summary": s.weekly_summary,
                   "recent": alerts.recent(8)},
        "backups": backup.status(),
        "models_unavailable": engine_fb,
        "proxy": s.trust_proxy_headers,
        "email_problem": config_problem(),
    }
