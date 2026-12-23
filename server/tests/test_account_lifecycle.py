"""Data export (GET /api/account/export) and account deletion (POST /api/account/delete)."""
import json
from types import SimpleNamespace

from conftest import give_minutes, login, set_plan

from app import account, billing, community, db, worker


def create_job(client):
    r = client.post("/api/jobs", json={"duration_s": 30, "interval": 4, "context": "minecraft gameplay",
                                       "title": "my secret title"})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def make_creator(client):
    r = client.put("/api/creator/profile", json={"handle": "deleteme", "display_name": "Del", "bio": "hi",
                                                 "dropbox_open": True})
    assert r.status_code == 200, r.text
    r = client.post("/api/creator/posts", json={"title": "teaser", "body": "next video", "open": True})
    assert r.status_code == 201, r.text
    return r.json()


class FakeSubs:
    def __init__(self, fail=False):
        self.cancelled, self.fail = [], fail

    def cancel(self, sub_id, *a, **k):
        if self.fail:
            raise RuntimeError("stripe down")
        self.cancelled.append(sub_id)
        return SimpleNamespace(id=sub_id, status="canceled")


def fake_stripe(monkeypatch, fail=False):
    subs = FakeSubs(fail)
    monkeypatch.setattr(billing, "stripe_client", lambda: SimpleNamespace(v1=SimpleNamespace(subscriptions=subs)))
    return subs


def test_export_requires_sign_in(client):
    assert client.get("/api/account/export").status_code == 401
    assert client.post("/api/account/delete", json={"email": "x@example.com"}).status_code == 401


def test_export_contents_without_secrets(client):
    me = login(client, "exp@example.com")
    jid = create_job(client)
    make_creator(client)
    db.run("UPDATE users SET stripe_customer_id='cus_secretish' WHERE id=?", (me["user"]["id"],))
    r = client.get("/api/account/export")
    assert r.status_code == 200
    assert "attachment" in r.headers["content-disposition"]
    data = r.json()
    assert data["format"] == "ai-slop-livechat-export/1"
    assert data["account"]["email"] == "exp@example.com" and data["account"]["has_billing_account"] is True
    assert [j["id"] for j in data["jobs"]] == [jid] and data["jobs"][0]["title"] == "my secret title"
    assert data["creator_profile"]["handle"] == "deleteme" and data["posts"][0]["title"] == "teaser"
    assert data["minutes"]["balance"]["total_minutes"] == 9.5
    assert any(l["reason"] for l in data["ledger"])
    assert len(data["sessions"]) == 1 and "ip" in data["sessions"][0]
    raw = r.text
    for secret in ("token_hash", "ip_hash", "cus_secretish", "payment_ref", "source_ref", "free_claims"):
        assert secret not in raw


def test_export_is_private(client):
    login(client, "a1@example.com")
    create_job(client)
    login(client, "b1@example.com")
    data = client.get("/api/account/export").json()
    assert data["account"]["email"] == "b1@example.com" and data["jobs"] == []


def test_delete_needs_exact_email(client):
    login(client, "keep@example.com")
    r = client.post("/api/account/delete", json={"email": "nope@example.com"})
    assert r.status_code == 422
    assert client.get("/api/me").status_code == 200


def test_delete_free_account(client):
    me = login(client, "Gone@Example.com")
    uid = me["user"]["id"]
    jid = create_job(client)
    worker.job_dir(jid).mkdir(parents=True, exist_ok=True)
    (worker.job_dir(jid) / "x.txt").write_text("frames")
    make_creator(client)
    client.post("/api/styles/custom", json={"name": "mine", "base": "dynamic", "label": "Mine",
                                            "voice": "a calm and kind crowd of viewers", "rules": [], "filler": []})
    r = client.post("/api/account/delete", json={"email": " gone@example.com "})
    assert r.status_code == 200, r.text
    assert r.json() == {"ok": True, "subscription": "none"}
    # signed out everywhere
    assert client.get("/api/me").status_code == 401
    assert db.one("SELECT COUNT(*) n FROM sessions WHERE user_id=?", (uid,))["n"] == 0
    u = db.one("SELECT * FROM users WHERE id=?", (uid,))
    assert u["email"] == f"deleted-{uid}@deleted.invalid" and u["banned"] == 1
    assert db.one("SELECT * FROM users WHERE email='gone@example.com'") is None
    # content gone, billing metadata kept
    j = db.one("SELECT * FROM jobs WHERE id=?", (jid,))
    assert j["status"] == "purged" and j["title"] is None and j["context"] == ""
    assert not worker.job_dir(jid).exists()
    for table in ("creator_profiles", "posts", "comments", "custom_styles", "holds"):
        assert db.one(f"SELECT COUNT(*) n FROM {table} WHERE user_id=?", (uid,))["n"] == 0
    assert db.one("SELECT SUM(remaining_s) s FROM grants WHERE user_id=?", (uid,))["s"] == 0
    assert db.one("SELECT 1 FROM ledger WHERE user_id=? AND reason='forfeit:account_deleted'", (uid,))
    # the handle stays blocked for look-alikes; the free-claim hash stays (no second free 10 minutes)
    assert db.one("SELECT 1 FROM released_handles WHERE key=?", (community.handle_key("deleteme"),))
    assert db.one("SELECT 1 FROM free_claims WHERE user_id=?", (uid,))
    rec = db.one("SELECT * FROM account_deletions WHERE user_id=?", (uid,))
    assert rec and rec["followup"] is None
    # signing up again with the same inbox makes a fresh, empty account with no free minutes
    again = login(client, "gone@example.com")
    assert again["user"]["id"] != uid and again["balance"]["total_minutes"] == 0
    assert client.get("/api/account/export").json()["jobs"] == []


def test_delete_cancels_subscription(client, monkeypatch):
    subs = fake_stripe(monkeypatch)
    me = login(client, "paid@example.com")
    set_plan("paid@example.com", "creator")
    db.run("UPDATE users SET stripe_customer_id='cus_9', stripe_subscription_id='sub_9' WHERE id=?",
           (me["user"]["id"],))
    give_minutes("paid@example.com", 120, kind="plan", ref="inv_9")
    r = client.post("/api/account/delete", json={"email": "paid@example.com"})
    assert r.status_code == 200 and r.json()["subscription"] == "cancelled"
    assert subs.cancelled == ["sub_9"]
    u = db.one("SELECT * FROM users WHERE id=?", (me["user"]["id"],))
    assert u["plan"] == "free" and u["subscription_status"] == "canceled"
    assert u["stripe_customer_id"] == "cus_9"  # kept for billing records and late webhooks


def test_delete_aborts_when_stripe_fails(client, monkeypatch):
    fake_stripe(monkeypatch, fail=True)
    me = login(client, "stuck@example.com")
    set_plan("stuck@example.com", "pro")
    db.run("UPDATE users SET stripe_subscription_id='sub_x' WHERE id=?", (me["user"]["id"],))
    r = client.post("/api/account/delete", json={"email": "stuck@example.com"})
    assert r.status_code == 502
    assert client.get("/api/me").json()["user"]["email"] == "stuck@example.com"  # nothing deleted


def test_delete_without_billing_config_records_followup(client, monkeypatch):
    from app import config
    monkeypatch.delenv("STRIPE_SECRET_KEY")
    config.reload()
    me = login(client, "manual@example.com")
    set_plan("manual@example.com", "creator")
    db.run("UPDATE users SET stripe_subscription_id='sub_m' WHERE id=?", (me["user"]["id"],))
    r = client.post("/api/account/delete", json={"email": "manual@example.com"})
    assert r.status_code == 200 and r.json()["subscription"] == "manual"
    rec = db.one("SELECT * FROM account_deletions WHERE user_id=?", (me["user"]["id"],))
    assert rec["followup"] == "cancel_subscription" and rec["stripe_subscription_id"] == "sub_m"


def test_delete_refused_while_processing(client):
    me = login(client, "busy@example.com")
    jid = create_job(client)
    db.run("UPDATE jobs SET status='analyzing' WHERE id=?", (jid,))
    r = client.post("/api/account/delete", json={"email": "busy@example.com"})
    assert r.status_code == 409
    assert db.one("SELECT email FROM users WHERE id=?", (me["user"]["id"],))["email"] == "busy@example.com"


def test_delete_keeps_other_users_data(client):
    login(client, "other@example.com")
    other_job = create_job(client)
    login(client, "leaver@example.com")
    assert client.post("/api/account/delete", json={"email": "leaver@example.com"}).status_code == 200
    login(client, "other@example.com")
    assert client.get(f"/api/jobs/{other_job}").json()["title"] == "my secret title"


def test_export_includes_unknown_user_tables_without_secrets(client):
    me = login(client, "ext@example.com")
    with db.tx() as c:
        c.execute("CREATE TABLE IF NOT EXISTS test_integrations (id INTEGER PRIMARY KEY, user_id INTEGER, "
                  "kind TEXT, webhook_secret TEXT, token_hash TEXT)")
        c.execute("INSERT INTO test_integrations(user_id, kind, webhook_secret, token_hash) VALUES(?,?,?,?)",
                  (me["user"]["id"], "discord", "shh", "h"))
    data = client.get("/api/account/export").json()
    assert data["other"]["test_integrations"] == [{"id": 1, "kind": "discord"}]
    assert "shh" not in json.dumps(data)
    assert client.post("/api/account/delete", json={"email": "ext@example.com"}).status_code == 200
    assert db.one("SELECT COUNT(*) n FROM test_integrations")["n"] == 0
    assert account._extra_user_tables  # helper stays importable
