import json
import time
from types import SimpleNamespace

import pytest
import stripe
from conftest import WEBHOOK_SECRET, login, set_plan

from app import billing, db, plans


def signed(payload: dict, secret: str = WEBHOOK_SECRET, ts: int | None = None) -> tuple[str, dict]:
    body = json.dumps(payload)
    ts = ts or int(time.time())
    sig = stripe.WebhookSignature._compute_signature(f"{ts}.{body}", secret)
    return body, {"Stripe-Signature": f"t={ts},v1={sig}", "Content-Type": "application/json"}


_n = iter(range(10_000))


def send(client, etype: str, obj: dict, eid: str | None = None, **kw):
    event = {"id": eid or f"evt_{next(_n)}", "object": "event", "type": etype, "data": {"object": obj}}
    body, headers = signed(event, **kw)
    return client.post("/api/webhooks/stripe", content=body, headers=headers)


def user_row(email):
    return db.one("SELECT * FROM users WHERE email=?", (email,))


def link_customer(email, cus="cus_1"):
    db.run("UPDATE users SET stripe_customer_id=? WHERE email=?", (cus, email))


def invoice(inv_id="in_1", price="price_creator", reason="subscription_create", cus="cus_1", sub="sub_1"):
    end = int(time.time()) + 30 * 86400
    # 2025+ API shape: subscription under parent.subscription_details, price under pricing.price_details
    return {"id": inv_id, "object": "invoice", "customer": cus, "billing_reason": reason,
            "parent": {"type": "subscription_details", "subscription_details": {"subscription": sub}},
            "lines": {"data": [{"period": {"start": end - 30 * 86400, "end": end},
                                "pricing": {"price_details": {"price": price}}}]}}


def test_bad_signature_rejected(client):
    body, headers = signed({"id": "evt_x", "type": "invoice.paid", "data": {"object": {}}}, secret="whsec_wrong")
    assert client.post("/api/webhooks/stripe", content=body, headers=headers).status_code == 400
    assert client.post("/api/webhooks/stripe", content=body).status_code == 400
    # stale timestamp (replay) rejected
    body, headers = signed({"id": "evt_y", "type": "x", "data": {"object": {}}}, ts=int(time.time()) - 3600)
    assert client.post("/api/webhooks/stripe", content=body, headers=headers).status_code == 400


def test_subscription_checkout_and_monthly_grant(client):
    me = login(client, "s@example.com")
    link_customer("s@example.com")
    r = send(client, "checkout.session.completed", {
        "id": "cs_1", "object": "checkout.session", "mode": "subscription", "customer": "cus_1",
        "subscription": "sub_1", "client_reference_id": str(me["user"]["id"]), "payment_status": "paid",
        "metadata": {"user_id": str(me["user"]["id"]), "kind": "creator"}})
    assert r.status_code == 200
    r = send(client, "invoice.paid", invoice(), eid="evt_inv1")
    assert r.status_code == 200
    me = client.get("/api/me").json()
    assert me["plan"] == "creator"
    assert me["balance"]["plan_minutes"] == 120 and me["balance"]["free_minutes"] == 10
    # duplicate delivery is a no-op
    r = send(client, "invoice.paid", invoice(), eid="evt_inv1")
    assert r.json().get("duplicate") is True
    assert client.get("/api/me").json()["balance"]["plan_minutes"] == 120
    # renewal: new bucket, old one expires (no rollover)
    db.run("UPDATE grants SET remaining_s=100 WHERE kind='plan'")
    send(client, "invoice.paid", invoice("in_2", reason="subscription_cycle"))
    assert client.get("/api/me").json()["balance"]["plan_minutes"] == 120


def test_invoice_paid_old_api_shape_and_pro(client):
    login(client, "o@example.com")
    link_customer("o@example.com", "cus_o")
    inv = {"id": "in_o", "customer": "cus_o", "subscription": "sub_o", "billing_reason": "subscription_create",
           "lines": {"data": [{"period": {"end": int(time.time()) + 86400 * 30}, "price": {"id": "price_pro"}}]}}
    send(client, "invoice.paid", inv)
    me = client.get("/api/me").json()
    assert me["plan"] == "pro" and me["balance"]["plan_minutes"] == 500 and me["limits"]["priority"] is True


def test_upgrade_mid_period_tops_up(client):
    login(client, "u@example.com")
    link_customer("u@example.com", "cus_u")
    send(client, "invoice.paid", invoice("in_a", cus="cus_u"))
    db.run("UPDATE grants SET remaining_s=remaining_s-1200 WHERE kind='plan'")  # used 20 min
    send(client, "invoice.paid", invoice("in_b", price="price_pro", reason="subscription_update", cus="cus_u"))
    me = client.get("/api/me").json()
    assert me["plan"] == "pro" and me["balance"]["plan_minutes"] == 480


def test_subscription_updated_and_deleted(client):
    login(client, "d@example.com")
    link_customer("d@example.com", "cus_d")
    send(client, "invoice.paid", invoice("in_d", cus="cus_d", sub="sub_d"))
    sub = {"id": "sub_d", "object": "subscription", "customer": "cus_d", "status": "active",
           "items": {"data": [{"price": {"id": "price_pro"}, "current_period_end": int(time.time()) + 86400}]}}
    send(client, "customer.subscription.updated", sub)
    assert client.get("/api/me").json()["plan"] == "pro"
    send(client, "customer.subscription.updated", {**sub, "status": "unpaid"})
    assert client.get("/api/me").json()["plan"] == "free"
    send(client, "customer.subscription.updated", sub)
    send(client, "customer.subscription.deleted", {**sub, "status": "canceled"})
    me = client.get("/api/me").json()
    assert me["plan"] == "free" and me["subscription"]["status"] == "canceled"
    # paid minutes stay until the bucket expires
    assert me["balance"]["plan_minutes"] == 120


def test_refund_of_subscription_revokes_plan_bucket(client):
    login(client, "r@example.com")
    link_customer("r@example.com", "cus_r")
    send(client, "invoice.paid", invoice("in_r", cus="cus_r"))
    send(client, "charge.refunded", {"id": "ch_r", "customer": "cus_r", "payment_intent": "pi_unknown",
                                     "amount": 900, "amount_refunded": 900, "refunded": True})
    assert client.get("/api/me").json()["balance"]["plan_minutes"] == 0


def test_unhandled_event_is_acknowledged(client):
    assert send(client, "customer.created", {"id": "cus_z"}).status_code == 200


class FakeStripe:
    """Checkout sessions, customers, the portal, and the pack prices by lookup key (`prices` overrides one:
    lookup_key -> dict, or None for missing)."""

    def __init__(self, prices: dict | None = None):
        self.created = []
        outer = self
        self.prices = {p.lookup_key: {"id": f"price_{p.id}", "unit_amount": p.price_usd * 100, "currency": "usd",
                                      "type": "one_time"} for p in plans.PACKS} | (prices or {})

        class Sessions:
            def create(self, params=None, options=None):
                outer.created.append(params)
                return SimpleNamespace(id="cs_fake", url="https://checkout.stripe.com/c/pay/cs_fake")

        class Customers:
            def create(self, params=None, options=None):
                return SimpleNamespace(id="cus_fake")

        class Portal:
            def create(self, params=None, options=None):
                return SimpleNamespace(url="https://billing.stripe.com/p/session/x")

        class Prices:
            def list(self, params=None, options=None):
                assert params["active"] is True
                found = [outer.prices.get(k) for k in params["lookup_keys"]]
                return SimpleNamespace(data=[p for p in found if p])

        self.v1 = SimpleNamespace(checkout=SimpleNamespace(sessions=Sessions()), customers=Customers(),
                                  billing_portal=SimpleNamespace(sessions=Portal()), prices=Prices())


def test_checkout_sells_each_pack_once_paid(client, monkeypatch):
    fake = FakeStripe()
    monkeypatch.setattr(billing, "stripe_client", lambda: fake)
    login(client, "k@example.com")
    for pack in plans.PACKS:
        r = client.post("/api/billing/checkout", json={"price": pack.id})
        assert r.status_code == 200 and r.json()["url"].startswith("https://checkout.stripe.com")
        p = fake.created[-1]
        assert p["mode"] == "payment" and p["managed_payments"] == {"enabled": True}
        assert p["line_items"] == [{"price": f"price_{pack.id}", "quantity": 1}] and p["customer"] == "cus_fake"
        assert p["metadata"] == p["payment_intent_data"]["metadata"] == {
            "user_id": str(user_row("k@example.com")["id"]), "kind": "pack", "pack": pack.id}
        assert p["cancel_url"].endswith("/pricing/?checkout=cancelled")
        assert "automatic_tax" not in p and "payment_method_types" not in p and "subscription_data" not in p
    assert user_row("k@example.com")["stripe_customer_id"] == "cus_fake"
    # nothing else is for sale: no subscription, no top-up, no made-up pack
    for price in ("creator", "pro", "topup", "pack", "pack999"):
        r = client.post("/api/billing/checkout", json={"price": price})
        assert r.status_code == 422 and "Pick a pack" in r.json()["detail"]
    set_plan("k@example.com", "creator")  # a legacy subscriber can buy packs too
    assert client.post("/api/billing/checkout", json={"price": "pack60"}).status_code == 200
    assert client.post("/api/billing/portal").json()["url"].startswith("https://billing.stripe.com")


@pytest.mark.parametrize("price", [None, {"id": "price_x", "unit_amount": 900, "currency": "usd"},
                                   {"id": "price_x", "unit_amount": 1000, "currency": "aud"},
                                   {"id": "price_x", "unit_amount": 1000, "currency": "usd", "type": "recurring"}])
def test_checkout_refuses_a_stripe_price_that_isnt_the_packs(client, monkeypatch, price):
    """The minutes come from plans.py, so a missing or different Stripe price must not sell (owner runs setup)."""
    fake = FakeStripe({"slopchat_pack_150": price})
    monkeypatch.setattr(billing, "stripe_client", lambda: fake)
    login(client, "w@example.com")
    r = client.post("/api/billing/checkout", json={"price": "pack150"})
    assert r.status_code == 503 and r.json()["detail"] == billing.NOT_SET_UP and not fake.created


def test_checkout_when_stripe_fails_says_nothing_was_charged(client, monkeypatch):
    import stripe

    def broken():
        raise stripe.APIConnectionError("down")
    fake = FakeStripe()
    fake.v1.prices.list = lambda params=None, options=None: broken()
    monkeypatch.setattr(billing, "stripe_client", lambda: fake)
    login(client, "x@example.com")
    r = client.post("/api/billing/checkout", json={"price": "pack60"})
    assert r.status_code == 502 and "Nothing was charged" in r.json()["detail"]


def test_managed_payments_flag_off(client, monkeypatch):
    from app import config
    monkeypatch.setenv("STRIPE_MANAGED_PAYMENTS", "0")
    config.reload()
    fake = FakeStripe()
    monkeypatch.setattr(billing, "stripe_client", lambda: fake)
    login(client, "m@example.com")
    client.post("/api/billing/checkout", json={"price": "pack450"})
    assert "managed_payments" not in fake.created[-1]


def test_checkout_without_stripe_keys_says_so_plainly(client, monkeypatch):
    from app import config
    monkeypatch.delenv("STRIPE_SECRET_KEY")
    config.reload()
    login(client, "n@example.com")
    r = client.post("/api/billing/checkout", json={"price": "pack60"})
    assert r.status_code == 503 and r.json()["detail"] == "Checkout isn't set up yet. Nothing was charged."
