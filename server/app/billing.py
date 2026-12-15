"""Stripe billing: minute packs through hosted Checkout in one-time payment mode (Managed Payments = Stripe as
merchant of record), the Customer Portal, webhooks. No subscription is sold.

Minutes are granted from webhooks only (never from the success redirect):
- checkout.session.completed / .async_payment_succeeded (payment mode, paid) -> the pack named in the session's
                                 metadata (set by checkout() below, never by the buyer), once per session
- charge.refunded             -> unused minutes of the refunded purchase revoked (pro rata for partial)
- charge.dispute.created      -> unused minutes of the disputed purchase revoked
Legacy subscriptions (Creator / Pro, sold before packs): nothing sells them, but an existing one still renews, so
these stay: invoice.paid -> monthly plan bucket (expires at period end, no rollover; an upgrade invoice tops it up
pro rata), customer.subscription.* -> plan + status in sync (an immediate downgrade claws back the unused share).
Idempotency: each event id is recorded in stripe_events; grants are unique per invoice / session (source_ref).
Ordering: Stripe doesn't deliver in order and retries for days, so plan/status changes carry the event's
`created` time and an older event never overwrites a newer state (users.stripe_state_at).
"""
from __future__ import annotations

import asyncio
import json
import logging
import sqlite3

import stripe
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from . import config, credits, db, ops, plans, ratelimit, referrals
from .auth import current_user
from .db import now

log = logging.getLogger("slopchat.billing")
router = APIRouter(tags=["billing"])

PLAN_GRACE_S = 12 * 3600  # renewal invoices can land a little after the period ends
NOT_SET_UP = "Checkout isn't set up yet. Nothing was charged."


def stripe_client() -> stripe.StripeClient:
    s = config.get()
    if not s.stripe_secret_key:
        raise HTTPException(503, NOT_SET_UP)
    return stripe.StripeClient(s.stripe_secret_key)


def _get(obj, *path, default=None):
    """Safe nested lookup on Stripe JSON (shapes differ between API versions)."""
    cur = obj
    for p in path:
        if isinstance(cur, dict):
            cur = cur.get(p)
        elif isinstance(cur, list) and isinstance(p, int) and -len(cur) <= p < len(cur):
            cur = cur[p]
        else:
            return default
        if cur is None:
            return default
    return cur


def _id(v) -> str | None:
    return v.get("id") if isinstance(v, dict) else v


# ---------- checkout & portal ----------

def ensure_customer(user: sqlite3.Row) -> str:
    if user["stripe_customer_id"]:
        return user["stripe_customer_id"]
    cust = stripe_client().v1.customers.create(
        params={"email": user["email"], "metadata": {"user_id": str(user["id"])}},
        options={"idempotency_key": f"customer-{user['id']}"})
    db.run("UPDATE users SET stripe_customer_id=? WHERE id=? AND stripe_customer_id IS NULL", (cust.id, user["id"]))
    row = db.one("SELECT stripe_customer_id FROM users WHERE id=?", (user["id"],))
    return row["stripe_customer_id"]


class CheckoutIn(BaseModel):
    price: str  # a pack id: pack60 | pack150 | pack450 (plans.PACKS)


def pack_price_id(sc: stripe.StripeClient, pack: plans.Pack) -> str:
    """The pack's Stripe Price, by lookup key. Refused unless it is an active one-time USD price of exactly the
    pack's amount: the minutes granted come from plans.py, so the price charged must too."""
    found = sc.v1.prices.list(params={"lookup_keys": [pack.lookup_key], "active": True, "limit": 1}).data
    price = found[0] if found else None
    want = pack.price_usd * 100
    if price is None or _get(price, "unit_amount") != want or _get(price, "currency") != "usd" \
            or _get(price, "type", default="one_time") != "one_time":
        log.error("Stripe price %s for %s: %s (plans.py wants %s USD cents, one time). Run scripts/stripe_setup.py.",
                  pack.lookup_key, pack.id, "missing" if price is None else
                  f"{_get(price, 'unit_amount')} {_get(price, 'currency')} {_get(price, 'type')}", want)
        raise HTTPException(503, NOT_SET_UP)
    return _get(price, "id")


@router.post("/api/billing/checkout")
def checkout(body: CheckoutIn, user: sqlite3.Row = Depends(current_user)):
    s = config.get()
    pack = plans.PACKS_BY_ID.get(body.price)
    if pack is None:
        raise HTTPException(422, f"Pick a pack: {', '.join(plans.PACKS_BY_ID)}.")
    ratelimit.hit("checkout_user", str(user["id"]))
    if not s.stripe_enabled:
        raise HTTPException(503, NOT_SET_UP)
    try:
        sc = stripe_client()
        price_id = pack_price_id(sc, pack)
        customer = ensure_customer(user)
        meta = {"user_id": str(user["id"]), "kind": "pack", "pack": pack.id}
        params: dict = {
            "mode": "payment",
            "customer": customer,
            "client_reference_id": str(user["id"]),
            "line_items": [{"price": price_id, "quantity": 1}],
            "success_url": f"{s.app_url}/account/?checkout=success&session_id={{CHECKOUT_SESSION_ID}}",
            "cancel_url": f"{s.app_url}/pricing/?checkout=cancelled",
            "metadata": meta,
            "payment_intent_data": {"metadata": meta},
        }
        if s.stripe_managed_payments:
            # Stripe acts as merchant of record. Incompatible params (automatic_tax, tax_id_collection,
            # payment_method_types, customer_update, invoice_creation, ...) must not be sent.
            params["managed_payments"] = {"enabled": True}
        session = sc.v1.checkout.sessions.create(params=params)
    except stripe.StripeError as e:  # a bad key, Stripe down: plain words, nothing charged; the owner sees the log
        log.error("checkout for user %s, %s failed at Stripe: %s", user["id"], pack.id, type(e).__name__)
        raise HTTPException(502, "Couldn't reach the payment provider. Nothing was charged. Try again in a minute.")
    return {"url": session.url, "id": session.id}


@router.post("/api/billing/portal")
def portal(user: sqlite3.Row = Depends(current_user)):
    """Stripe's billing portal: invoices and cancelling, for a legacy subscription. (Pack receipts come from Link,
    Stripe's merchant of record, by email.)"""
    s = config.get()
    if not user["stripe_customer_id"]:
        raise HTTPException(409, "No billing account yet.")
    sess = stripe_client().v1.billing_portal.sessions.create(
        params={"customer": user["stripe_customer_id"], "return_url": f"{s.app_url}/account/"})
    return {"url": sess.url}


# ---------- webhooks ----------

_version_warned = False


@router.post("/api/webhooks/stripe")
async def webhook(request: Request):
    s = config.get()
    if not s.stripe_webhook_secret:
        raise HTTPException(503, "Webhook secret not configured.")
    payload = await request.body()
    sig = request.headers.get("stripe-signature")
    try:
        stripe.WebhookSignature.verify_header(payload.decode("utf-8"), sig, s.stripe_webhook_secret, tolerance=300)
        event = json.loads(payload)
    except (stripe.SignatureVerificationError, ValueError, UnicodeDecodeError):
        ops.stripe_signature_failed(sig)  # owner alert when real-looking deliveries keep failing
        raise HTTPException(400, "Bad signature.")
    if not isinstance(event, dict) or not event.get("id"):
        raise HTTPException(400, "Bad event.")
    _check_version(event)
    try:
        return await asyncio.to_thread(process_event, event)
    except HTTPException:
        raise
    except Exception as e:  # 500 -> Stripe retries; the owner hears about it
        ops.stripe_processing_failed(event, e)
        raise


def _check_version(event: dict) -> None:
    global _version_warned
    v = event.get("api_version")
    if v and v != stripe.api_version and not _version_warned:
        _version_warned = True
        log.warning("Stripe webhook API version %s differs from the library's %s: payload shapes may differ. "
                    "Recreate the endpoint with scripts/stripe_setup.py (it pins the version).", v, stripe.api_version)


def process_event(event: dict) -> dict:
    eid, etype = event["id"], event.get("type", "")
    if db.one("SELECT 1 FROM stripe_events WHERE id=?", (eid,)):
        return {"ok": True, "duplicate": True}
    obj = _get(event, "data", "object", default={})
    handler = HANDLERS.get(etype)
    with db.tx() as c:
        if c.execute("SELECT 1 FROM stripe_events WHERE id=?", (eid,)).fetchone():
            return {"ok": True, "duplicate": True}
        if handler and isinstance(obj, dict):
            handler(c, obj, int(event.get("created") or now()))
        c.execute("INSERT INTO stripe_events(id, type, created_at) VALUES(?,?,?)", (eid, etype, now()))
    return {"ok": True}


PLAN_RANK = {"free": 0, "creator": 1, "pro": 2}


def _fresh(user: sqlite3.Row, at: int) -> bool:
    """Is an event created at `at` at least as new as the last plan/status change we applied?"""
    return at >= (user["stripe_state_at"] or 0)


def _user_for(c: sqlite3.Connection, obj: dict) -> sqlite3.Row | None:
    meta_uid = _get(obj, "metadata", "user_id") or obj.get("client_reference_id") \
        or _get(obj, "subscription_details", "metadata", "user_id") \
        or _get(obj, "parent", "subscription_details", "metadata", "user_id")
    cust = _id(obj.get("customer"))
    row = None
    if cust:
        row = c.execute("SELECT * FROM users WHERE stripe_customer_id=?", (cust,)).fetchone()
    if row is None and meta_uid and str(meta_uid).isdigit():
        row = c.execute("SELECT * FROM users WHERE id=?", (int(meta_uid),)).fetchone()
        if row is not None and cust and not row["stripe_customer_id"]:
            c.execute("UPDATE users SET stripe_customer_id=? WHERE id=?", (cust, row["id"]))
    if row is None:
        log.warning("stripe object %s: no matching user (customer=%s)", obj.get("id"), cust)
    return row


def _paid_usd_cents(session: dict) -> tuple[int | None, str | None]:
    """What the session charged before tax, in this account's own currency. With Adaptive Pricing the buyer pays in
    their currency and Stripe puts the original amount under currency_conversion."""
    conv = session.get("currency_conversion")
    if isinstance(conv, dict) and conv.get("source_currency"):
        return conv.get("amount_subtotal"), str(conv["source_currency"]).lower()
    cur = session.get("currency")
    return session.get("amount_subtotal"), str(cur).lower() if cur else None


def _paid_pack(session: dict) -> plans.Pack:
    """The pack this session really paid for: the one whose price is what was charged (before tax). The metadata
    (written by checkout()) only breaks a tie. Nothing matching raises, so the event fails loudly (owner alert,
    Stripe retries) instead of keeping someone's money for nothing or handing out the wrong minutes."""
    cents, cur = _paid_usd_cents(session)
    named = plans.PACKS_BY_ID.get(_get(session, "metadata", "pack") or "")
    paid = [p for p in plans.PACKS if cur == "usd" and cents == p.price_usd * 100]
    if named in paid:
        return named
    if paid:
        log.error("checkout %s: metadata says %s but %s cents were paid: granting %s", session.get("id"),
                  named.id if named else None, cents, paid[0].id)
        return paid[0]
    raise RuntimeError(f"checkout {session.get('id')} paid {cents} {cur} for pack "
                       f"{_get(session, 'metadata', 'pack')!r}, which matches no pack: grant its minutes by hand")


def _grant_pack(c: sqlite3.Connection, user: sqlite3.Row, session: dict) -> None:
    """A paid pack checkout: the pack's minutes, never expiring, once per session (source_ref)."""
    pack = _paid_pack(session)
    gid = credits.grant(c, user["id"], "pack", credits.seconds(pack.minutes), None, f"checkout:{session['id']}",
                        payment_ref=_id(session.get("payment_intent")), plan=pack.id)
    if gid is not None:
        referrals.on_first_payment(c, user["id"], gid)


def _is_pack(session: dict) -> bool:
    return session.get("mode") == "payment" and _get(session, "metadata", "kind") == "pack"


def on_checkout_completed(c: sqlite3.Connection, session: dict, at: int = 0) -> None:
    """Paid by card: the minutes now. A delayed method (a bank debit) completes unpaid and waits for
    async_payment_succeeded."""
    if not _is_pack(session) or session.get("payment_status") != "paid":
        return
    user = _user_for(c, session)
    if user is not None:
        _grant_pack(c, user, session)


def on_async_payment_succeeded(c: sqlite3.Connection, session: dict, at: int = 0) -> None:
    if not _is_pack(session):
        return
    user = _user_for(c, session)
    if user is not None:
        _grant_pack(c, user, session)


def _line_price(line: dict) -> str | None:
    return _id(_get(line, "pricing", "price_details", "price")) or _id(_get(line, "price"))


def _is_proration(line: dict) -> bool:
    return bool(line.get("proration") or _get(line, "parent", "subscription_item_details", "proration")
                or _get(line, "parent", "invoice_item_details", "proration"))


def _invoice_price(invoice: dict) -> str | None:
    """The plan this invoice pays for. Proration lines carry the *old* price too ("Unused time on Creator"),
    so prefer regular lines, then positive proration lines, latest period first."""
    lines = [ln for ln in (_get(invoice, "lines", "data", default=[]) or []) if isinstance(ln, dict)]
    s = config.get()
    known = [ln for ln in lines if s.plan_for_price(_line_price(ln))]
    cands = [ln for ln in known if not _is_proration(ln)] or \
        [ln for ln in known if (ln.get("amount") or 0) > 0] or known
    if cands:
        return _line_price(max(cands, key=lambda ln: _get(ln, "period", "end", default=0) or 0))
    for line in lines:
        if _line_price(line):
            return _line_price(line)
    return None


def _invoice_period_end(invoice: dict) -> int:
    ends = [_get(line, "period", "end") for line in (_get(invoice, "lines", "data", default=[]) or [])]
    ends = [e for e in ends if isinstance(e, int)]
    return max(ends) if ends else (invoice.get("period_end") or now() + 31 * 86400)


def _invoice_payment_intent(invoice: dict) -> str | None:
    return _id(invoice.get("payment_intent")) or \
        _id(_get(invoice, "payments", "data", 0, "payment", "payment_intent"))


def _current_plan_bucket(c: sqlite3.Connection, user_id: int) -> sqlite3.Row | None:
    return c.execute("SELECT * FROM grants WHERE user_id=? AND kind='plan' AND revoked_at IS NULL AND "
                     "(expires_at IS NULL OR expires_at>?) ORDER BY id DESC LIMIT 1", (user_id, now())).fetchone()


def _fraction_left(bucket: sqlite3.Row | None, period_end: int | None = None) -> float:
    """Share of the current billing period still ahead (what Stripe prorates on)."""
    if bucket is not None and bucket["expires_at"]:
        start, end = bucket["created_at"], bucket["expires_at"] - PLAN_GRACE_S
    else:
        end = period_end or now()
        start = end - 30 * 86400
    if end <= start:
        return 0.0
    return min(1.0, max(0.0, (end - now()) / (end - start)))


def _monthly_s(plan_id: str | None) -> int:
    p = plans.PLANS.get(plan_id or "free")
    return credits.seconds(p.monthly_minutes) if p else 0


def on_invoice_paid(c: sqlite3.Connection, invoice: dict, at: int = 0) -> None:
    user = _user_for(c, invoice)
    if user is None:
        return
    sub = _id(invoice.get("subscription")) or _id(_get(invoice, "parent", "subscription_details", "subscription"))
    if not sub:
        return  # not a subscription invoice (top-ups are granted from checkout)
    plan_id = config.get().plan_for_price(_invoice_price(invoice)) or (
        user["plan"] if user["plan"] != "free" else None)
    if plan_id not in ("creator", "pro"):
        log.warning("invoice %s: unknown price, no minutes granted", invoice.get("id"))
        return
    period_end = _invoice_period_end(invoice) + PLAN_GRACE_S
    pay_ref = _invoice_payment_intent(invoice) or invoice["id"]
    if invoice.get("billing_reason") == "subscription_update":
        _upgrade_topup(c, user, invoice, plan_id, period_end, pay_ref)
    else:
        gid = credits.grant(c, user["id"], "plan", _monthly_s(plan_id), period_end, f"invoice:{invoice['id']}",
                            payment_ref=pay_ref, plan=plan_id)
        if gid is not None:  # no rollover: older plan buckets end now
            c.execute("UPDATE grants SET expires_at=? WHERE user_id=? AND kind='plan' AND id!=? AND "
                      "(expires_at IS NULL OR expires_at>?)", (now(), user["id"], gid, now()))
            # referral bonus on the referee's first real payment ($0 trial / 100%-coupon invoices don't count)
            referrals.on_first_payment(c, user["id"], gid, paid=invoice.get("amount_paid") != 0)
    if _fresh(user, at) and (not user["stripe_subscription_id"] or user["stripe_subscription_id"] == sub
                             or user["subscription_status"] not in plans.ACTIVE_SUB_STATUSES):
        c.execute("UPDATE users SET plan=?, stripe_subscription_id=?, subscription_status='active', "
                  "current_period_end=?, stripe_state_at=? WHERE id=?",
                  (plan_id, sub, period_end - PLAN_GRACE_S, at, user["id"]))


def _upgrade_topup(c: sqlite3.Connection, user: sqlite3.Row, invoice: dict, plan_id: str, period_end: int,
                   pay_ref: str) -> None:
    """Mid-period upgrade (Stripe invoices the prorated difference now): add the new plan's extra minutes for
    the share of the period that is left - not the whole month, or upgrading on the last day and downgrading
    again would buy a month of Pro minutes for pennies."""
    # one top-up per invoice, whatever happens to event ids
    if not c.execute("INSERT OR IGNORE INTO grants(user_id, kind, amount_s, remaining_s, source_ref, plan, created_at) "
                     "VALUES(?, 'marker', 0, 0, ?, ?, ?)", (user["id"], f"invoice:{invoice['id']}", plan_id, now())
                     ).rowcount:
        return
    current = _current_plan_bucket(c, user["id"])
    if current is None:  # no live bucket (e.g. renewal still unpaid): prorated share of the new plan
        add = round(_monthly_s(plan_id) * _fraction_left(None, period_end - PLAN_GRACE_S))
        if add > 0:
            credits.grant(c, user["id"], "plan", add, period_end, f"upgrade:{invoice['id']}", payment_ref=pay_ref,
                          plan=plan_id)
        return
    old_plan = current["plan"] if current["plan"] in plans.PLANS else user["plan"]
    add = round((_monthly_s(plan_id) - _monthly_s(old_plan)) * _fraction_left(current))
    if add <= 0:
        return
    c.execute("UPDATE grants SET amount_s=amount_s+?, remaining_s=remaining_s+?, plan=?, expires_at=? WHERE id=?",
              (add, add, plan_id, max(period_end, current["expires_at"] or 0), current["id"]))
    credits._log(c, user["id"], current["id"], None, None, add, "grant:plan_upgrade")


def on_subscription_updated(c: sqlite3.Connection, sub: dict, at: int = 0) -> None:
    user = _user_for(c, sub)
    if user is None or not _fresh(user, at):
        return
    if user["stripe_subscription_id"] and user["stripe_subscription_id"] != sub.get("id") \
            and user["subscription_status"] in plans.ACTIVE_SUB_STATUSES and sub.get("status") not in plans.ACTIVE_SUB_STATUSES:
        return  # stale event about an older subscription
    price = _id(_get(sub, "items", "data", 0, "price"))
    plan_id = config.get().plan_for_price(price) or user["plan"]
    period_end = _get(sub, "items", "data", 0, "current_period_end") or sub.get("current_period_end")
    status = sub.get("status")
    if status not in plans.ACTIVE_SUB_STATUSES:
        plan_id = "free"
    elif PLAN_RANK.get(plan_id, 0) < PLAN_RANK.get(user["plan"], 0) and plan_id != "free" \
            and user["subscription_status"] in plans.ACTIVE_SUB_STATUSES:
        _downgrade_clawback(c, user, user["plan"], plan_id)
    c.execute("UPDATE users SET plan=?, stripe_subscription_id=?, subscription_status=?, current_period_end=?, "
              "stripe_state_at=? WHERE id=?", (plan_id, sub.get("id"), status, period_end, at, user["id"]))


def _downgrade_clawback(c: sqlite3.Connection, user: sqlite3.Row, old_plan: str, new_plan: str) -> None:
    """Immediate downgrade (portal proration = create_prorations / always_invoice): Stripe credits the unused
    share of the old plan back to the customer, so the same share of the extra minutes goes too. Only from a
    bucket that was actually filled at the old plan's level, and never below zero."""
    current = _current_plan_bucket(c, user["id"])
    if current is None or current["plan"] != old_plan:
        return
    claw = min(current["remaining_s"], round((_monthly_s(old_plan) - _monthly_s(new_plan)) * _fraction_left(current)))
    c.execute("UPDATE grants SET plan=? WHERE id=?", (new_plan, current["id"]))
    if claw > 0:
        c.execute("UPDATE grants SET remaining_s=remaining_s-?, amount_s=amount_s-? WHERE id=?",
                  (claw, claw, current["id"]))
        credits._log(c, user["id"], current["id"], None, None, -claw, "plan_downgrade")


def on_subscription_deleted(c: sqlite3.Connection, sub: dict, at: int = 0) -> None:
    user = _user_for(c, sub)
    if user is None or not _fresh(user, at):
        return
    if user["stripe_subscription_id"] and user["stripe_subscription_id"] != sub.get("id"):
        return
    # Paid-for minutes in the current bucket stay usable until they expire; plan features end now.
    c.execute("UPDATE users SET plan='free', subscription_status='canceled', stripe_state_at=? WHERE id=?",
              (at, user["id"]))


def _grant_for_charge(c: sqlite3.Connection, user: sqlite3.Row, obj: dict) -> sqlite3.Row | None:
    """The purchase a charge / dispute belongs to: by payment intent, then invoice, then (a legacy subscriber's
    charges, on API versions where charges don't reference invoices) the newest plan bucket. A pack is always found
    by its payment intent; anything else matches nothing (and is logged) rather than cutting the wrong minutes."""
    pi = _id(obj.get("payment_intent"))
    if pi:
        g = c.execute("SELECT * FROM grants WHERE user_id=? AND payment_ref=? AND kind!='marker' ORDER BY id DESC",
                      (user["id"], pi)).fetchone()
        if g:
            return g
    inv = _id(obj.get("invoice"))
    if inv:
        g = c.execute("SELECT * FROM grants WHERE user_id=? AND source_ref=?", (user["id"], f"invoice:{inv}")).fetchone()
        if g:
            return g
    g = c.execute("SELECT * FROM grants WHERE user_id=? AND kind='plan' AND created_at>? ORDER BY id DESC LIMIT 1",
                  (user["id"], now() - 120 * 86400)).fetchone() if user["stripe_subscription_id"] else None
    if g is None:
        log.warning("charge %s for user %s matches no purchase (payment intent %s): no minutes changed", obj.get("id"),
                    user["id"], pi)
    return g


def on_charge_refunded(c: sqlite3.Connection, charge: dict, at: int = 0) -> None:
    user = _user_for(c, charge)
    if user is None:
        return
    grant = _grant_for_charge(c, user, charge)
    if grant is None:
        return
    amount = charge.get("amount") or 0
    refunded = charge.get("amount_refunded") or 0  # Stripe sends the running total, every refund event
    if charge.get("refunded") or (amount and refunded >= amount):
        keep = 0
    else:  # the share still paid for, of what was bought (not of what an earlier partial refund left)
        keep = int(_bought_s(c, grant) * (1 - refunded / amount)) if amount else grant["amount_s"]
    _cut_grant(c, user["id"], grant, keep, "refund_revoke")


def _bought_s(c: sqlite3.Connection, grant: sqlite3.Row) -> int:
    """What the purchase gave, before any refund cut it: the grant plus upgrade top-ups, minus downgrade
    clawbacks (legacy plan buckets), from the ledger."""
    got = c.execute("SELECT SUM(delta_s) FROM ledger WHERE grant_id=? AND job_id IS NULL AND "
                    "(reason LIKE 'grant:%' OR reason='plan_downgrade')", (grant["id"],)).fetchone()[0]
    return int(got) if got is not None else grant["amount_s"]


def on_dispute_created(c: sqlite3.Connection, dispute: dict, at: int = 0) -> None:
    """Chargeback: whatever is left of that purchase stops being spendable (the owner decides the rest)."""
    user = _user_for(c, dispute)
    if user is None:
        pi = _id(dispute.get("payment_intent"))
        g = c.execute("SELECT user_id FROM grants WHERE payment_ref=? AND kind!='marker'", (pi,)).fetchone() if pi else None
        user = c.execute("SELECT * FROM users WHERE id=?", (g["user_id"],)).fetchone() if g else None
    if user is None:
        log.error("dispute %s: no matching user", dispute.get("id"))
        return
    grant = _grant_for_charge(c, user, dispute)
    log.error("DISPUTE %s opened by user %s (grant %s)", dispute.get("id"), user["id"], grant["id"] if grant else None)
    if grant is not None:
        _cut_grant(c, user["id"], grant, 0, "dispute_revoke")


def _cut_grant(c: sqlite3.Connection, user_id: int, grant: sqlite3.Row, keep: int, reason: str) -> None:
    """Shrink a grant's entitlement to `keep` seconds (0 = revoke). Seconds already spent stay spent, and they count
    against what is kept: a pack 50 minutes into its 150, refunded for its unused 100, keeps 50 and has none left.
    Seconds held by running jobs count as used until released (credits.release never refills above the amount)."""
    keep = max(0, min(keep, grant["amount_s"]))
    used = grant["amount_s"] - grant["remaining_s"]
    new_remaining = max(0, min(grant["remaining_s"], keep - used))
    revoked = grant["remaining_s"] - new_remaining
    c.execute("UPDATE grants SET amount_s=?, remaining_s=?, revoked_at=CASE WHEN ?=0 THEN ? ELSE revoked_at END "
              "WHERE id=?", (keep, new_remaining, keep, now(), grant["id"]))
    if revoked:
        credits._log(c, user_id, grant["id"], None, None, -revoked, reason)
    if keep == 0:  # a fully refunded / disputed first purchase takes its referral bonuses with it
        referrals.on_purchase_revoked(c, grant["id"])


HANDLERS = {
    "checkout.session.completed": on_checkout_completed,
    "checkout.session.async_payment_succeeded": on_async_payment_succeeded,
    "invoice.paid": on_invoice_paid,
    "customer.subscription.created": on_subscription_updated,
    "customer.subscription.updated": on_subscription_updated,
    "customer.subscription.deleted": on_subscription_deleted,
    "charge.refunded": on_charge_refunded,
    "charge.dispute.created": on_dispute_created,
}
