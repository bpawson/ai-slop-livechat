"""Referrals: ?ref cookie -> attached at sign-up -> both sides rewarded on the referee's first payment."""
import json
import time

import stripe
from conftest import WEBHOOK_SECRET, login

from app import db, referrals

_n = iter(range(10_000))


def send(client, etype: str, obj: dict):
    event = {"id": f"evt_ref_{next(_n)}", "object": "event", "type": etype, "data": {"object": obj}}
    body, ts = json.dumps(event), int(time.time())
    sig = stripe.WebhookSignature._compute_signature(f"{ts}.{body}", WEBHOOK_SECRET)
    r = client.post("/api/webhooks/stripe", content=body,
                    headers={"Stripe-Signature": f"t={ts},v1={sig}", "Content-Type": "application/json"})
    assert r.status_code == 200, r.text
    return r


def pay_first_invoice(client, email: str, inv: str, amount_paid: int | None = 900, pi: str | None = None):
    cus = f"cus_{inv}"
    db.run("UPDATE users SET stripe_customer_id=? WHERE email=?", (cus, email))
    end = int(time.time()) + 30 * 86400
    obj = {"id": inv, "object": "invoice", "customer": cus, "billing_reason": "subscription_create",
           "payment_intent": pi or f"pi_{inv}",
           "parent": {"type": "subscription_details", "subscription_details": {"subscription": f"sub_{inv}"}},
           "lines": {"data": [{"period": {"start": end - 30 * 86400, "end": end},
                               "pricing": {"price_details": {"price": "price_creator"}}}]}}
    if amount_paid is not None:
        obj["amount_paid"] = amount_paid
    return send(client, "invoice.paid", obj)


def code_of(client, email: str) -> str:
    login(client, email)
    return client.get("/api/referrals").json()["code"]


def signup_with_ref(client, email: str, code: str | None, keep_cookie_for_verify: bool = True) -> None:
    client.cookies.clear()
    if code:
        r = client.get(f"/?ref={code}")
        assert r.cookies.get(referrals.COOKIE) == code or client.cookies.get(referrals.COOKIE) == code
    r = client.post("/api/auth/magic-link", json={"email": email})
    assert r.status_code == 200, r.text
    token = client.links[-1].split("token=")[1]
    if not keep_cookie_for_verify:
        client.cookies.clear()  # opened on another device
    r = client.post("/api/auth/verify", json={"token": token})
    assert r.status_code == 200, r.text


def bonus_minutes(email: str) -> float:
    row = db.one("SELECT COALESCE(SUM(g.remaining_s),0) s FROM grants g JOIN users u ON u.id=g.user_id "
                 "WHERE u.email=? AND g.kind='bonus' AND g.revoked_at IS NULL", (email,))
    return row["s"] / 60


def test_code_and_link(client):
    login(client, "ref@example.com")
    d = client.get("/api/referrals").json()
    assert referrals.CODE_RE.fullmatch(d["code"]) and d["link"] == f"http://testserver/?ref={d['code']}"
    assert d["reward"]["referrer_minutes"] == 30 and d["reward"]["referee_minutes"] == 15
    assert d["stats"]["signed_up"] == 0 and d["referred"] is None
    assert client.get("/api/referrals").json()["code"] == d["code"]  # stable
    client.cookies.clear()
    assert client.get("/api/referrals").status_code == 401


def test_cookie_capture_rules(client):
    code = code_of(client, "a@example.com")
    client.cookies.clear()
    r = client.get(f"/?ref={code.upper()}")
    sc = r.headers.get("set-cookie", "")
    assert f"{referrals.COOKIE}={code}" in sc and "Max-Age=2592000" in sc and "HttpOnly" in sc and "SameSite=lax" in sc
    # first touch wins
    other = code_of(client, "b@example.com")
    client.cookies.clear()
    client.cookies.set(referrals.COOKIE, code)
    assert "set-cookie" not in client.get(f"/?ref={other}").headers
    # unknown / malformed codes set nothing; the API never sets it
    client.cookies.clear()
    assert "set-cookie" not in client.get("/?ref=zzzzzzzz").headers
    assert "set-cookie" not in client.get("/?ref=<script>").headers
    assert referrals.COOKIE not in client.get(f"/api/health?ref={code}").headers.get("set-cookie", "")


def test_reward_only_on_first_payment(client):
    code = code_of(client, "referrer@example.com")
    signup_with_ref(client, "newbie@example.com", code)
    r = db.one("SELECT * FROM referrals")
    assert r["status"] == "pending"
    assert bonus_minutes("newbie@example.com") == 0 and bonus_minutes("referrer@example.com") == 0  # not at sign-up
    assert client.get("/api/referrals").json()["referred"] == "pending"
    pay_first_invoice(client, "newbie@example.com", "in_a")
    assert bonus_minutes("newbie@example.com") == 15 and bonus_minutes("referrer@example.com") == 30
    g = db.one("SELECT * FROM grants WHERE kind='bonus' AND source_ref LIKE '%:referee'")
    assert 364 * 86400 < g["expires_at"] - time.time() <= 365 * 86400
    # renewals and duplicates don't pay again
    pay_first_invoice(client, "newbie@example.com", "in_b")
    assert bonus_minutes("newbie@example.com") == 15 and bonus_minutes("referrer@example.com") == 30
    login(client, "referrer@example.com")
    stats = client.get("/api/referrals").json()["stats"]
    assert stats["rewarded"] == 1 and stats["minutes_earned"] == 30 and stats["rewards_left_this_month"] == 9
    # the bonus is spendable balance
    me = client.get("/api/me").json()
    assert any(b["kind"] == "bonus" for b in me["balance"]["buckets"])


def test_zero_amount_invoice_is_not_a_payment(client):
    code = code_of(client, "r0@example.com")
    signup_with_ref(client, "trial@example.com", code)
    pay_first_invoice(client, "trial@example.com", "in_trial", amount_paid=0)
    assert bonus_minutes("trial@example.com") == 0
    assert db.one("SELECT status FROM referrals")["status"] == "pending"


def test_existing_account_is_not_attached(client):
    code = code_of(client, "r1@example.com")
    login(client, "old@example.com")
    signup_with_ref(client, "old@example.com", code)  # signs in again with a ref cookie
    assert db.one("SELECT COUNT(*) n FROM referrals")["n"] == 0


def test_self_and_same_inbox_blocked(client):
    code = code_of(client, "Jane.Doe@gmail.com")
    signup_with_ref(client, "janedoe+alt@googlemail.com", code)
    r = db.one("SELECT * FROM referrals")
    assert r["status"] == "blocked" and r["reason"] == "same_inbox"
    pay_first_invoice(client, "janedoe+alt@googlemail.com", "in_s")
    assert bonus_minutes("jane.doe@gmail.com") == 0 and bonus_minutes("janedoe+alt@googlemail.com") == 0
    # own code while signed in as yourself does nothing either
    login(client, "jane.doe@gmail.com")
    client.get(f"/?ref={code}")
    assert db.one("SELECT COUNT(*) n FROM referrals")["n"] == 1


def test_cross_device_signup_keeps_the_referral(client):
    code = code_of(client, "r2@example.com")
    signup_with_ref(client, "phone@example.com", code, keep_cookie_for_verify=False)
    assert db.one("SELECT status FROM referrals")["status"] == "pending"
    assert db.one("SELECT COUNT(*) n FROM referral_pending")["n"] == 0


def test_monthly_cap(client, monkeypatch):
    monkeypatch.setenv("REFERRAL_MONTHLY_CAP", "1")
    code = code_of(client, "busy@example.com")
    for i in range(2):
        signup_with_ref(client, f"friend{i}@example.com", code)
        pay_first_invoice(client, f"friend{i}@example.com", f"in_c{i}")
    assert bonus_minutes("busy@example.com") == 30  # capped at one reward
    assert bonus_minutes("friend0@example.com") == 15 and bonus_minutes("friend1@example.com") == 15
    assert db.one("SELECT reason FROM referrals WHERE referee_id=(SELECT id FROM users WHERE "
                  "email='friend1@example.com')")["reason"] == "referrer_monthly_cap"


def test_refund_of_first_payment_revokes_bonuses(client):
    code = code_of(client, "r3@example.com")
    signup_with_ref(client, "refunder@example.com", code)
    pay_first_invoice(client, "refunder@example.com", "in_r", pi="pi_refund")
    assert bonus_minutes("r3@example.com") == 30
    send(client, "charge.refunded", {"id": "ch_1", "object": "charge", "customer": "cus_in_r",
                                     "payment_intent": "pi_refund", "amount": 900, "amount_refunded": 900,
                                     "refunded": True})
    assert bonus_minutes("r3@example.com") == 0 and bonus_minutes("refunder@example.com") == 0
    assert db.one("SELECT status FROM referrals")["status"] == "revoked"


def test_disabled(client, monkeypatch):
    code = code_of(client, "r4@example.com")
    monkeypatch.setenv("REFERRALS_ENABLED", "0")
    client.cookies.clear()
    assert "set-cookie" not in client.get(f"/?ref={code}").headers
    signup_with_ref(client, "nobody@example.com", None)
    assert db.one("SELECT COUNT(*) n FROM referrals")["n"] == 0


def test_admin_stats_extended(client):
    login(client, "owner@example.com")
    d = client.get("/api/admin/stats").json()
    assert len(d["daily"]["days"]) == 30 and len(d["daily"]["signups"]) == 30 and d["daily"]["signups"][-1] >= 1
    for k in ("money", "usage", "top_errors_7d", "comments", "published", "referrals", "guard", "users"):
        assert k in d
    login(client, "notowner@example.com")
    assert client.get("/api/admin/stats").status_code == 404
