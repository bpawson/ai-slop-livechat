"""Packs only (plans.PACKS): Free plus three minute packs, paid once, never expiring. No subscription is sold.

The money logic, each with a test that fails if it is wrong: the webhook credits the right pack exactly once
(replays, both completion events, two deliveries at once), an unknown pack fails loudly, the free minutes are spent
first, pack minutes never expire, a refund takes back only unspent minutes (partial refunds included), concurrent
jobs never overdraw, legacy subscription rows keep working, and the owner's money numbers match the packs."""
import threading

import pytest
from conftest import login, set_plan
from test_billing import link_customer, send, user_row

from app import admin_stats, billing, config, credits, db, ops, plans


def pack_session(uid: int, pack: str = "pack150", sid: str = "cs_pack", pi: str = "pi_pack",
                 paid: str = "paid", cus: str = "cus_p", cents: int | None = None) -> dict:
    """A completed pack checkout as Stripe sends it: amount_subtotal is the pack's price (tax comes on top)."""
    known = plans.PACKS_BY_ID.get(pack)
    return {"id": sid, "object": "checkout.session", "mode": "payment", "customer": cus, "payment_intent": pi,
            "payment_status": paid, "currency": "usd",
            "amount_subtotal": cents if cents is not None else known.price_usd * 100 if known else 999,
            "metadata": {"user_id": str(uid), "kind": "pack", "pack": pack}}


def buyer(client, email="b@example.com", cus="cus_p") -> int:
    login(client, email)
    link_customer(email, cus)
    return user_row(email)["id"]


def refund(client, pi="pi_pack", cus="cus_p", amount=1000, refunded=1000, eid=None):
    return send(client, "charge.refunded", {"id": f"ch_{pi}", "customer": cus, "payment_intent": pi,
                                            "amount": amount, "amount_refunded": refunded,
                                            "refunded": refunded >= amount}, eid=eid)


def pack_s(uid: int) -> int:
    return db.one("SELECT COALESCE(SUM(remaining_s),0) s FROM grants WHERE user_id=? AND kind='pack'", (uid,))["s"]


# ---------- what is for sale ----------

def test_the_catalog_is_free_and_three_packs(client):
    cat = client.get("/api/plans").json()
    assert [p["id"] for p in cat["plans"]] == ["free"]
    assert cat["packs"] == [{"id": "pack60", "name": "Small pack", "minutes": 60, "price_usd": 5, "expires": None},
                            {"id": "pack150", "name": "Pack", "minutes": 150, "price_usd": 10, "expires": None},
                            {"id": "pack450", "name": "Big pack", "minutes": 450, "price_usd": 25, "expires": None}]
    assert cat["pack_limits"] == plans.PAYG_PLAN.public()
    assert not {"topup", "lineup"} & set(cat)
    assert "can_buy_topup" not in plans.PLANS["free"].public()


def test_stripe_setup_makes_the_three_pack_prices():
    import importlib.util
    from pathlib import Path
    spec = importlib.util.spec_from_file_location("stripe_setup", Path(__file__).parent.parent / "scripts" / "stripe_setup.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    assert [(k, cents) for k, _, _, cents in m.catalog()] == [
        ("slopchat_pack_60", 500), ("slopchat_pack_150", 1000), ("slopchat_pack_450", 2500)]
    assert [p.lookup_key for p in plans.PACKS] == [k for k, *_ in m.catalog()]


# ---------- the webhook credits the right pack exactly once ----------

@pytest.mark.parametrize("pack", plans.PACKS, ids=lambda p: p.id)
def test_each_pack_is_credited_its_own_minutes_once(client, pack):
    uid = buyer(client)
    s = pack_session(uid, pack.id, sid=f"cs_{pack.id}")
    send(client, "checkout.session.completed", s, eid="evt_same")
    assert send(client, "checkout.session.completed", s, eid="evt_same").json().get("duplicate") is True  # replay
    send(client, "checkout.session.completed", s)  # another delivery, new event id: still one grant
    send(client, "checkout.session.async_payment_succeeded", s)  # and the other completion event: still one
    g = db.one("SELECT COUNT(*) n, MAX(amount_s) a, MAX(expires_at) e, MAX(plan) p FROM grants WHERE kind='pack'")
    assert g["n"] == 1 and g["a"] == pack.minutes * 60 and g["e"] is None and g["p"] == pack.id
    me = client.get("/api/me").json()
    assert me["balance"]["pack_minutes"] == pack.minutes and me["plan"] == "payg"
    assert me["limits"]["max_video_minutes"] == plans.PAYG_PLAN.max_video_minutes


def test_two_deliveries_at_once_still_credit_once(client):
    uid = buyer(client)
    event = {"id": "evt_race", "type": "checkout.session.completed", "created": 1,
             "data": {"object": pack_session(uid, "pack450")}}
    errors = []

    def go():
        try:
            billing.process_event(event)
        except Exception as e:  # noqa: BLE001 - the test reports it
            errors.append(e)
    threads = [threading.Thread(target=go) for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert not errors and pack_s(uid) == 450 * 60


def test_an_unpaid_bank_debit_waits_for_the_money(client):
    uid = buyer(client)
    s = pack_session(uid, "pack60", paid="unpaid")
    send(client, "checkout.session.completed", s)
    assert pack_s(uid) == 0 and client.get("/api/me").json()["plan"] == "free"
    send(client, "checkout.session.async_payment_succeeded", {**s, "payment_status": "paid"})
    assert pack_s(uid) == 60 * 60


def test_a_pack_the_server_doesnt_know_fails_loudly_and_is_retried(client, monkeypatch):
    seen = []
    monkeypatch.setattr(ops, "stripe_processing_failed", lambda event, e: seen.append((event["id"], str(e))))
    uid = buyer(client)
    with pytest.raises(RuntimeError):  # the TestClient re-raises the 500
        send(client, "checkout.session.completed", pack_session(uid, "pack999"), eid="evt_unknown")
    assert pack_s(uid) == 0 and seen and "pack999" in seen[0][1]
    assert db.one("SELECT 1 FROM stripe_events WHERE id='evt_unknown'") is None  # not marked done: Stripe retries


def test_the_minutes_follow_what_was_paid_not_the_label(client):
    """A price edited in the Dashboard, or a mis-made product: the pack is the one whose price was charged."""
    uid = buyer(client)
    send(client, "checkout.session.completed", pack_session(uid, "pack450", cents=500))  # $5 paid, labelled Big
    assert pack_s(uid) == 60 * 60
    # Adaptive Pricing: the buyer paid in their own currency; Stripe keeps the USD amount under currency_conversion
    aud = {**pack_session(uid, "pack150", sid="cs_aud"), "currency": "aud", "amount_subtotal": 1532,
           "currency_conversion": {"source_currency": "usd", "amount_subtotal": 1000, "amount_total": 1100}}
    send(client, "checkout.session.completed", aud)
    assert pack_s(uid) == (60 + 150) * 60


@pytest.mark.parametrize("cents,currency", [(700, "usd"), (1000, "aud"), (None, None)])
def test_a_payment_that_matches_no_pack_fails_loudly(client, monkeypatch, cents, currency):
    monkeypatch.setattr(ops, "stripe_processing_failed", lambda event, e: None)
    uid = buyer(client)
    s = {**pack_session(uid, "pack150"), "amount_subtotal": cents, "currency": currency}
    with pytest.raises(RuntimeError):
        send(client, "checkout.session.completed", s)
    assert pack_s(uid) == 0


def test_a_charge_that_matches_no_purchase_cuts_nothing(client):
    """Before: an unmatched charge cut the newest plan bucket. A pack buyer's refund must find its own pack."""
    uid = buyer(client)
    send(client, "checkout.session.completed", pack_session(uid, "pack60"))
    with db.tx() as c:  # someone who once had a legacy plan bucket, but no subscription now
        credits.grant(c, uid, "plan", 600, None, "invoice:in_old", plan="creator")
    refund(client, pi="pi_other")
    assert pack_s(uid) == 60 * 60
    assert db.one("SELECT remaining_s FROM grants WHERE kind='plan'")["remaining_s"] == 600


def test_subscription_and_topup_checkouts_grant_nothing(client):
    """Nothing sells them any more; a stray session of either kind must not hand out minutes."""
    uid = buyer(client)
    send(client, "checkout.session.completed", {**pack_session(uid), "metadata": {"user_id": str(uid), "kind": "topup"}})
    send(client, "checkout.session.completed", {"id": "cs_sub", "mode": "subscription", "customer": "cus_p",
                                                "subscription": "sub_x", "payment_status": "paid",
                                                "metadata": {"user_id": str(uid), "kind": "pro"}})
    me = client.get("/api/me").json()
    assert me["plan"] == "free" and me["balance"]["total_minutes"] == 10


# ---------- spending ----------

def test_free_minutes_go_first_and_packs_never_expire(client):
    uid = buyer(client)
    send(client, "checkout.session.completed", pack_session(uid, "pack60"))
    with db.tx() as c:
        credits.reserve(c, uid, 9 * 60, "job_a")  # 9 of the free 10
        credits.reserve(c, uid, 3 * 60, "job_b")  # the last free minute, then 2 from the pack
        rows = c.execute("SELECT h.job_id, g.kind, h.amount_s FROM holds h JOIN grants g ON g.id=h.grant_id "
                         "ORDER BY h.id").fetchall()
    assert [tuple(r) for r in rows] == [("job_a", "free", 540), ("job_b", "free", 60), ("job_b", "pack", 120)]
    db.run("UPDATE grants SET created_at=created_at-10*365*86400 WHERE kind='pack'")  # ten years on
    with db.tx() as c:
        assert credits.balance(c, uid)["pack_s"] == 58 * 60


def test_concurrent_jobs_never_spend_the_same_pack_minute_twice(client):
    uid = buyer(client)
    send(client, "checkout.session.completed", pack_session(uid, "pack60"))  # 60 + the free 10 = 70 minutes
    wins, losses = [], []

    def go(i):
        try:
            with db.tx() as c:
                credits.reserve(c, uid, 5 * 60, f"race{i}")
            wins.append(i)
        except credits.InsufficientCredits:
            losses.append(i)
    threads = [threading.Thread(target=go, args=(i,)) for i in range(20)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(wins) == 14 and len(losses) == 6
    assert db.one("SELECT MIN(remaining_s) m FROM grants WHERE user_id=?", (uid,))["m"] == 0
    assert db.one("SELECT SUM(amount_s) s FROM holds WHERE user_id=?", (uid,))["s"] == 70 * 60


def test_pack_limits_follow_the_owner_of_a_link_row(client):
    """plans.for_user gets Discord link rows too (id = the link, user_id = the creator)."""
    uid = buyer(client, "l@example.com", "cus_l")
    with db.tx() as c:
        credits.grant(c, uid, "pack", 600, None, "test:pack", plan="pack60")
    assert plans.for_user({"id": 999999, "user_id": uid, "plan": "free", "subscription_status": None}).id == "payg"
    assert plans.for_user({"plan": "free", "subscription_status": None}).id == "free"  # watch page: no id at all


def test_a_legacy_subscriber_row_keeps_its_plan(client):
    login(client, "old@example.com")
    set_plan("old@example.com", "pro")
    me = client.get("/api/me").json()
    assert me["plan"] == "pro" and me["limits"]["export"] == plans.PLANS["pro"].export
    set_plan("old@example.com", "pro", status="canceled")  # lapsed: Free again, nothing breaks
    assert client.get("/api/me").json()["plan"] == "free"


# ---------- refunds take back only unspent minutes ----------

def test_a_full_refund_takes_back_the_unspent_pack(client):
    uid = buyer(client)
    send(client, "checkout.session.completed", pack_session(uid, "pack150"))
    with db.tx() as c:
        credits.reserve(c, uid, 10 * 60, "j_free")  # the free 10 first
        credits.reserve(c, uid, 40 * 60, "j_pack")  # then 40 of the pack: spent, stays spent
    assert client.get("/api/me").json()["plan"] == "payg"
    refund(client)
    g = db.one("SELECT * FROM grants WHERE kind='pack'")
    assert g["remaining_s"] == 0 and g["revoked_at"] is not None
    assert db.one("SELECT delta_s FROM ledger WHERE reason='refund_revoke'")["delta_s"] == -110 * 60  # only the unspent
    me = client.get("/api/me").json()
    assert me["plan"] == "free" and me["balance"]["total_minutes"] == 0


def test_partial_refunds_are_shares_of_what_was_bought(client):
    """Stripe sends the running total each time: 25% then 50% refunded keeps half the pack, not 0.75 x 0.5."""
    uid = buyer(client)
    send(client, "checkout.session.completed", pack_session(uid, "pack150"))
    refund(client, refunded=250)
    assert pack_s(uid) == int(150 * 60 * 0.75)
    refund(client, refunded=500)
    assert pack_s(uid) == 75 * 60
    refund(client, refunded=500)  # the same total again (a retried delivery with a new event id): no change
    assert pack_s(uid) == 75 * 60


def test_refunding_the_unused_part_leaves_nothing_extra(client):
    """The refund policy: money back for the unused minutes. 50 of 150 used, $6.67 back: the 100 go, nothing more,
    and the 50 used stay used (before, the cut kept 50 of the unused too: paid back and still spendable)."""
    uid = buyer(client)
    send(client, "checkout.session.completed", pack_session(uid, "pack150"))
    with db.tx() as c:
        credits.reserve(c, uid, 10 * 60 + 50 * 60, "j")  # the free 10, then 50 of the pack
    refund(client, amount=1000, refunded=667)
    g = db.one("SELECT * FROM grants WHERE kind='pack'")
    assert g["remaining_s"] == 0 and g["amount_s"] == int(150 * 60 * (1 - 667 / 1000))
    assert db.one("SELECT SUM(delta_s) s FROM ledger WHERE reason='refund_revoke'")["s"] == -100 * 60


def test_a_partial_refund_never_takes_spent_minutes(client):
    uid = buyer(client)
    send(client, "checkout.session.completed", pack_session(uid, "pack60"))
    with db.tx() as c:
        credits.reserve(c, uid, 10 * 60 + 50 * 60, "j")  # free 10 + 50 of the 60, held by a running job
    refund(client, amount=500, refunded=250)  # half the money back: 30 minutes' worth kept, 50 already in use
    g = db.one("SELECT * FROM grants WHERE kind='pack'")
    assert g["remaining_s"] == 0 and g["amount_s"] == 30 * 60  # never below zero, the 50 in use stay in use
    with db.tx() as c:  # the job fails afterwards: what it held comes back only up to the 30 still paid for
        credits.release(c, "j")
    assert pack_s(uid) == 30 * 60


def test_a_dispute_takes_what_is_left(client):
    uid = buyer(client)
    send(client, "checkout.session.completed", pack_session(uid, "pack450"))
    send(client, "charge.dispute.created", {"id": "dp_1", "object": "dispute", "charge": "ch_x",
                                            "payment_intent": "pi_pack", "amount": 2500})
    assert pack_s(uid) == 0


# ---------- the owner's money numbers match the packs ----------

def test_the_owner_panel_counts_each_pack_at_its_price(client):
    before = admin_stats.extended()["money"]
    a, b = buyer(client, "a@example.com", "cus_a"), buyer(client, "c@example.com", "cus_c")
    send(client, "checkout.session.completed", pack_session(a, "pack60", "cs_1", "pi_1", cus="cus_a"))
    send(client, "checkout.session.completed", pack_session(a, "pack450", "cs_2", "pi_2", cus="cus_a"))
    send(client, "checkout.session.completed", pack_session(b, "pack150", "cs_3", "pi_3", cus="cus_c"))
    m = admin_stats.extended()["money"]
    assert m["revenue_30d_usd_est"] - before["revenue_30d_usd_est"] == 40
    assert m["packs_30d"] == {"pack60": 1, "pack150": 1, "pack450": 1} and m["buyers_30d"] == 2
    fees = plans.fee_usd(5) + plans.fee_usd(10) + plans.fee_usd(25)
    assert m["fees_30d_usd_est"] == round(fees, 2)
    assert m["margin_30d_usd_est"] == round(m["revenue_30d_usd_est"] - m["fees_30d_usd_est"] - m["api_usd_30d"], 2)
    assert "mrr_usd" not in m
    # a half refund halves that pack's revenue; a full one drops it (Stripe's fee stays a cost)
    refund(client, "pi_2", "cus_a", amount=2500, refunded=1250)
    refund(client, "pi_3", "cus_c", amount=1000, refunded=1000)
    m = admin_stats.extended()["money"]
    assert m["revenue_30d_usd_est"] - before["revenue_30d_usd_est"] == 5 + 12.5
    assert m["packs_30d"] == {"pack60": 1, "pack150": 0, "pack450": 1} and m["fees_30d_usd_est"] == round(fees, 2)
    assert admin_stats.extended()["usage"]["paying_users"] == 1


def test_the_cost_alarm_margins_are_the_packs_after_stripes_fee():
    rows = {m["id"]: m for m in ops.plan_margins(0.021)}
    assert list(rows) == ["pack60", "pack150", "pack450", "free"]
    small = rows["pack60"]
    assert small["fee_usd"] == round(5 * (0.029 + 0.035) + 0.30, 2)
    assert small["margin_usd"] == round(5 - (5 * 0.064 + 0.30) - 60 * 0.021, 2)
    assert rows["free"]["margin_usd"] == round(-10 * 0.021, 2)


def test_fee_without_managed_payments(env, monkeypatch):
    monkeypatch.setenv("STRIPE_MANAGED_PAYMENTS", "0")
    config.reload()
    assert {m["id"]: m["fee_usd"] for m in ops.plan_margins(0.02)}["pack450"] == round(25 * 0.029 + 0.30, 2)
