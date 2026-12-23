"""Owner alerts: short, plain-language emails to ALERT_EMAILS (default: ADMIN_EMAILS) when something needs a human.

- At most one email per alert kind per hour (COOLDOWN_S; a few slow-moving kinds use a longer COOLDOWNS entry).
  The bookkeeping lives in the database, so a crash loop or a restart can't turn into an email storm; repeats inside
  the cooldown are counted and mentioned in the next email.
- raise_alert() never blocks and never touches the database itself: one background thread does the bookkeeping and
  the sending. That makes it safe to call from request handlers, worker threads, the event loop or from inside an
  open transaction.
- Without RESEND_API_KEY in dev, email.send() logs the alert to the console instead.
- ALERTS=off silences everything except the admin panel's "Send test alert" button.
"""
from __future__ import annotations

import logging
import queue
import threading
from dataclasses import dataclass, field

from . import config, db
from . import email as mailer
from .db import now

log = logging.getLogger("slopchat.alerts")

COOLDOWN_S = 3600
# Kinds that need a different cooldown (seconds). Everything else keeps COOLDOWN_S.
COOLDOWNS = {
    "cost_drift": 86400,  # a 3-day average moves slowly: once a day is plenty
}
PREFIX = "[AI Slop Livechat] "

# kind -> what the admin panel calls it
KINDS = {
    "spend_free_paused": "Spend cap: free generations paused",
    "spend_all_paused": "Spend cap: all generations paused",
    "worker_crash": "Worker crashed on a job",
    "worker_stopped": "Worker stopped",
    "jobs_failing": "Many jobs failing",
    "stripe_signature": "Stripe webhook signatures failing",
    "stripe_processing": "Stripe webhook processing failed",
    "http_5xx": "Server errors (5xx) spike",
    "model_fallback": "AI model fallback in use",
    "transcription_unavailable": "Transcription unavailable",
    "backup_failed": "Backup failed",
    "cost_drift": "API cost per minute above the alarm",
    "plan_fallback": "Chat memory plan fell back (no running bits / lore)",
    "openai_quota": "OpenAI account out of credit (every job fails)",
    "openai_key": "OpenAI rejected the API key (every job fails)",
    "openai_outage": "OpenAI down too long: waiting jobs failed (refunded)",
    "test": "Test alert",
    "weekly_summary": "Weekly summary",
}


@dataclass
class _Item:
    kind: str
    subject: str
    body: str
    done: threading.Event = field(default_factory=threading.Event)


_q: queue.Queue[_Item] = queue.Queue()
_lock = threading.Lock()
_pending: dict[str, int] = {}       # kind -> occurrences waiting in the queue (one queue entry per kind)
_thread: threading.Thread | None = None


def raise_alert(kind: str, subject: str, body: str) -> None:
    """Queue an alert; returns at once. Repeats of a kind already waiting are folded into it."""
    if kind not in KINDS:
        raise ValueError(f"unknown alert kind {kind!r}")
    log.warning("ALERT %s: %s", kind, subject)  # always in the logs, whatever happens to the email
    with _lock:
        if kind in _pending:
            _pending[kind] += 1
            return
        _pending[kind] = 1
    _q.put(_Item(kind, subject, body))
    _ensure_thread()


def send_now(kind: str, subject: str, body: str) -> dict:
    """Send immediately on the caller's thread, ignoring the cooldown and ALERTS=off (test alert, weekly summary).
    Returns {"delivery": email|console|no_recipients, "recipients": n}; raises if the email provider refuses."""
    delivery = _deliver(kind, subject, body, 0, raise_errors=True)
    _log(kind, subject, delivery, 0)
    return {"delivery": delivery, "recipients": len(config.get().alert_emails)}


def drain(timeout: float = 10.0) -> None:
    """Wait until every queued alert has been processed (tests, shutdown)."""
    done = threading.Event()

    def waiter():
        _q.join()
        done.set()
    threading.Thread(target=waiter, daemon=True).start()
    done.wait(timeout)


def recent(limit: int = 10) -> list[dict]:
    rows = db.all_("SELECT kind, subject, delivery, repeats, created_at FROM alert_log ORDER BY id DESC LIMIT ?",
                   (limit,))
    return [{"kind": r["kind"], "label": KINDS.get(r["kind"], r["kind"]), "subject": r["subject"],
             "delivery": r["delivery"], "repeats": r["repeats"], "at": r["created_at"]} for r in rows]


def cooldown(kind: str) -> int:
    """Seconds between two emails of this kind."""
    return COOLDOWNS.get(kind, COOLDOWN_S)


# ---------- internals ----------

def _ensure_thread() -> None:
    global _thread
    with _lock:
        if _thread is None or not _thread.is_alive():
            _thread = threading.Thread(target=_run, name="owner-alerts", daemon=True)
            _thread.start()


def _run() -> None:
    while True:
        item = _q.get()
        try:
            _process(item)
        except Exception:  # the alert path must never die
            log.exception("alert %s could not be processed", item.kind)
        finally:
            item.done.set()
            _q.task_done()


def _process(item: _Item) -> None:
    with _lock:
        n = _pending.pop(item.kind, 1)
    if not config.get().alerts_enabled:
        return
    t = now()
    with db.tx() as c:
        row = c.execute("SELECT last_sent_at, suppressed FROM alert_state WHERE kind=?", (item.kind,)).fetchone()
        if row and row["last_sent_at"] and t - row["last_sent_at"] < cooldown(item.kind):
            c.execute("UPDATE alert_state SET suppressed=suppressed+? WHERE kind=?", (n, item.kind))
            return
        repeats = (row["suppressed"] if row else 0) + n - 1
        c.execute("INSERT INTO alert_state(kind, last_sent_at, suppressed) VALUES(?,?,0) ON CONFLICT(kind) DO UPDATE "
                  "SET last_sent_at=excluded.last_sent_at, suppressed=0", (item.kind, t))
    delivery = _deliver(item.kind, item.subject, item.body, repeats)
    _log(item.kind, item.subject, delivery, repeats)


def _deliver(kind: str, subject: str, body: str, repeats: int, raise_errors: bool = False) -> str:
    s = config.get()
    to = sorted(s.alert_emails)
    if not to:
        log.warning("alert %s not emailed: set ADMIN_EMAILS (or ALERT_EMAILS)", kind)
        return "no_recipients"
    text = body.rstrip()
    if repeats > 0:
        text += f"\n\n(This happened {repeats} more time{'s' if repeats != 1 else ''} since the last email about it.)"
    text += f"\n\n--\nOwner panel: {s.app_url}/admin/"
    if kind not in ("weekly_summary", "test"):
        per = "day" if cooldown(kind) >= 86400 else "hour"
        text += f"\nYou get at most one email per kind of alert per {per}. ALERTS=off turns them off."
    try:
        return mailer.send(to, PREFIX + subject, text, kind=f"alert:{kind}")
    except Exception as e:
        log.error("alert %s email failed: %s", kind, type(e).__name__)
        if raise_errors:
            raise
        return "failed"


def _log(kind: str, subject: str, delivery: str, repeats: int) -> None:
    t = now()
    with db.tx() as c:
        c.execute("INSERT INTO alert_log(kind, subject, delivery, repeats, created_at) VALUES(?,?,?,?,?)",
                  (kind, subject[:200], delivery, repeats, t))
        c.execute("DELETE FROM alert_log WHERE created_at<?", (t - 90 * 86400,))
