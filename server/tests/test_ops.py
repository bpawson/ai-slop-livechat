"""Running unattended: proxy-aware client IPs, the soft-launch switch + waitlist, owner alerts, health, backups.
The email sender is always mocked; no network."""
from __future__ import annotations

import datetime as dt
import gzip
import json
import sqlite3
import time

import httpx
import pytest
from conftest import WEBHOOK_SECRET, login
from fastapi.testclient import TestClient
from starlette.requests import Request

from app import alerts, auth, backup, config, db, guard, ops, ratelimit, worker


@pytest.fixture
def sent(monkeypatch):
    """Every owner alert / email that would go out: (to, subject, text)."""
    from app import email
    out: list[tuple] = []

    def fake_send(to, subject, text, html_body=None, *, kind="email"):
        out.append((list(to) if not isinstance(to, str) else [to], subject, text))
        return "email"
    monkeypatch.setattr(email, "send", fake_send)
    return out


def _settle():
    alerts.drain()


# ---------- client IP behind a proxy ----------

def _req(peer, headers=None):
    hdrs = [(k.lower().encode(), v.encode()) for k, v in (headers or {}).items()]
    return Request({"type": "http", "method": "GET", "path": "/", "headers": hdrs, "client": (peer, 1234)})


def test_railway_mode_uses_x_real_ip_from_any_peer(env, monkeypatch):
    monkeypatch.setenv("TRUST_PROXY_HEADERS", "railway")
    config.reload()
    # the edge's own address is the peer; X-Real-IP is the client (Railway sets it, clients can't)
    assert ratelimit.client_ip(_req("100.64.0.3", {"X-Real-IP": "203.0.113.9"})) == "203.0.113.9"
    # X-Forwarded-For is ignored in this mode (Railway doesn't document how it treats a client-sent one)
    assert ratelimit.client_ip(_req("100.64.0.3", {"X-Forwarded-For": "6.6.6.6"})) == "100.64.0.3"
    assert ratelimit.client_ip(_req("100.64.0.3", {"X-Real-IP": "garbage"})) == "100.64.0.3"
    assert ratelimit.client_ip(_req("100.64.0.3", {"X-Real-IP": "2001:db8::7"})) == "2001:db8::7"
    # different clients behind the same edge get different rate-limit buckets
    for _ in range(5):
        ratelimit.hit_ip("magic_ip", _req("100.64.0.3", {"X-Real-IP": "198.51.100.1"}))
    with pytest.raises(Exception):
        ratelimit.hit_ip("magic_ip", _req("100.64.0.3", {"X-Real-IP": "198.51.100.1"}))
    ratelimit.hit_ip("magic_ip", _req("100.64.0.3", {"X-Real-IP": "198.51.100.2"}))  # someone else: fine


def test_railway_mode_with_trusted_proxies_checks_the_peer(env, monkeypatch):
    monkeypatch.setenv("TRUST_PROXY_HEADERS", "railway")
    monkeypatch.setenv("TRUSTED_PROXIES", "100.64.0.0/10")
    config.reload()
    assert ratelimit.client_ip(_req("100.70.1.2", {"X-Real-IP": "203.0.113.9"})) == "203.0.113.9"
    assert ratelimit.client_ip(_req("198.51.100.5", {"X-Real-IP": "203.0.113.9"})) == "198.51.100.5"


def test_railway_is_detected_in_production(env, monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("RAILWAY_ENVIRONMENT", "production")
    assert config.reload().trust_proxy_headers == "railway"
    monkeypatch.setenv("TRUST_PROXY_HEADERS", "off")  # explicit always wins
    assert config.reload().trust_proxy_headers == "off"
    monkeypatch.delenv("RAILWAY_ENVIRONMENT")
    monkeypatch.delenv("TRUST_PROXY_HEADERS")
    assert config.reload().trust_proxy_headers == "xff"  # Hetzner/Caddy default (TRUST_PROXY defaults on in prod)


def test_xff_mode_walks_past_trusted_proxies(env, monkeypatch):
    monkeypatch.setenv("TRUST_PROXY_HEADERS", "xff")
    monkeypatch.setenv("TRUSTED_PROXIES", "10.0.0.0/8")
    config.reload()
    # client, then a load balancer of ours (10.x) appended; peer = our nginx on 10.x
    assert ratelimit.client_ip(_req("10.1.1.1", {"X-Forwarded-For": "6.6.6.6, 203.0.113.4, 10.2.2.2"})) == "203.0.113.4"
    assert ratelimit.client_ip(_req("8.8.8.8", {"X-Forwarded-For": "6.6.6.6"})) == "8.8.8.8"  # untrusted peer


def test_bad_proxy_settings_fail_loudly(env, monkeypatch):
    monkeypatch.setenv("TRUSTED_PROXIES", "10.0.0.0/8, not-a-net")
    with pytest.raises(ValueError, match="TRUSTED_PROXIES"):
        config.reload()
    monkeypatch.delenv("TRUSTED_PROXIES")
    monkeypatch.setenv("TRUST_PROXY_HEADERS", "maybe")
    with pytest.raises(ValueError, match="TRUST_PROXY_HEADERS"):
        config.reload()
    monkeypatch.delenv("TRUST_PROXY_HEADERS")
    monkeypatch.setenv("SIGNUPS", "sometimes")
    with pytest.raises(ValueError, match="SIGNUPS"):
        config.reload()
    monkeypatch.delenv("SIGNUPS")


# ---------- soft launch ----------

def _magic(client, email):
    client.cookies.clear()
    return client.post("/api/auth/magic-link", json={"email": email})


def test_signups_closed_blocks_only_new_accounts(client, monkeypatch):
    login(client, "early@example.com")
    monkeypatch.setenv("SIGNUPS", "closed")
    config.reload()
    r = _magic(client, "newbie@example.com")
    assert r.status_code == 403
    assert r.json() == {"detail": "AI Slop Livechat isn't open for new accounts yet.", "code": "signups_closed"}
    assert _magic(client, "early@example.com").status_code == 200   # existing account
    assert _magic(client, "OWNER@example.com").status_code == 200   # admin, even without an account yet
    assert db.one("SELECT COUNT(*) n FROM users WHERE email='newbie@example.com'")["n"] == 0


def test_signups_invite_mode(client, monkeypatch):
    monkeypatch.setenv("SIGNUPS", "invite")
    monkeypatch.setenv("INVITE_EMAILS", "Friend.One@gmail.com, pal@example.org")
    config.reload()
    assert _magic(client, "friend.one@gmail.com").status_code == 200
    assert _magic(client, "friendone+yt@gmail.com").status_code == 200  # same inbox
    assert _magic(client, "pal@example.org").status_code == 200
    assert _magic(client, "stranger@example.org").json()["code"] == "signups_closed"


def test_link_sent_while_open_is_refused_after_closing(client, monkeypatch):
    assert _magic(client, "late@example.com").status_code == 200
    token = client.links[-1].split("token=")[1]
    monkeypatch.setenv("SIGNUPS", "closed")
    config.reload()
    r = client.post("/api/auth/verify", json={"token": token})
    assert r.status_code == 403 and r.json()["detail"] == auth.SIGNUPS_CLOSED


def test_verify_and_session_report_new_accounts(client):
    _magic(client, "fresh@example.com")
    r = client.post("/api/auth/verify", json={"token": client.links[-1].split("token=")[1]})
    assert r.json() == {"ok": True, "next": "/", "new_account": True}
    assert client.get("/api/auth/session").json()["new_account"] is True
    # signing in again later: not new
    _magic(client, "fresh@example.com")
    r = client.post("/api/auth/verify", json={"token": client.links[-1].split("token=")[1]})
    assert r.json()["new_account"] is False
    db.run("UPDATE users SET created_at=created_at-3600 WHERE email='fresh@example.com'")
    assert client.get("/api/auth/session").json()["new_account"] is False


def test_emailed_link_sends_new_accounts_to_easy_setup_unless_going_somewhere(client):
    def click(email, nxt=None):
        client.cookies.clear()
        client.post("/api/auth/magic-link", json={"email": email, **({"next": nxt} if nxt else {})})
        token = client.links[-1].split("token=")[1]
        return client.post("/api/auth/verify", data={"token": token}, follow_redirects=False).headers["location"]
    assert click("a1@example.com") == "http://testserver/start/"
    assert click("a2@example.com", "/app.html") == "http://testserver/start/"
    assert click("a3@example.com", "/pricing.html?plan=pro") == "http://testserver/pricing.html?plan=pro"
    assert click("a4@example.com", "/c/somebody") == "http://testserver/c/somebody"
    assert click("a1@example.com") == "http://testserver/"  # existing account


def test_waitlist(client, monkeypatch):
    # while sign-ups are open nothing is stored
    assert client.post("/api/waitlist", json={"email": "w@example.com"}).json() == {"ok": True, "signups_open": True}
    monkeypatch.setenv("SIGNUPS", "closed")
    config.reload()
    assert client.post("/api/waitlist", json={"email": "  Wait.Er@Example.com "}).json() == {"ok": True}
    assert client.post("/api/waitlist", json={"email": "wait.er@example.com"}).json() == {"ok": True}  # no dup
    assert client.post("/api/waitlist", json={"email": "x@mailinator.com"}).status_code == 422
    assert client.post("/api/waitlist", json={"email": "nope"}).status_code == 422
    rows = db.all_("SELECT email FROM waitlist")
    assert [r["email"] for r in rows] == ["wait.er@example.com"]
    assert isinstance(client.post("/api/waitlist", json={"email": "x@mailinator.com"}).json()["detail"], str)
    ratelimit.reset()
    for i in range(5):
        assert client.post("/api/waitlist", json={"email": f"p{i}@example.net"}).status_code == 200
    assert client.post("/api/waitlist", json={"email": "p9@example.net"}).status_code == 429  # per IP
    ratelimit.reset()
    # owner sees it
    login(client, "owner@example.com")
    stats = client.get("/api/admin/stats").json()["ops"]
    assert stats["signups"]["mode"] == "closed" and stats["waitlist"]["count"] >= 1
    assert any(e["email"] == "wait.er@example.com" for e in client.get("/api/admin/waitlist").json()["entries"])
    # signing up (once invited) takes them off the list
    monkeypatch.setenv("SIGNUPS", "invite")
    monkeypatch.setenv("INVITE_EMAILS", "wait.er@example.com")
    config.reload()
    login(client, "wait.er@example.com")
    assert db.one("SELECT COUNT(*) n FROM waitlist WHERE email='wait.er@example.com'")["n"] == 0


def test_waitlist_retention_and_account_deletion(client, monkeypatch):
    monkeypatch.setenv("SIGNUPS", "closed")
    config.reload()
    login(client, "owner@example.com")
    client.post("/api/waitlist", json={"email": "owner@example.com"})  # an account holder joining anyway
    client.post("/api/waitlist", json={"email": "old@example.com"})
    db.run("UPDATE waitlist SET created_at=created_at-366*86400 WHERE email='old@example.com'")
    worker.janitor_pass()
    assert db.one("SELECT COUNT(*) n FROM waitlist WHERE email='old@example.com'")["n"] == 0
    assert client.post("/api/account/delete", json={"email": "owner@example.com"}).status_code == 200
    assert db.one("SELECT COUNT(*) n FROM waitlist")["n"] == 0


# ---------- owner alerts ----------

def test_alerts_are_rate_limited_per_kind_and_count_repeats(env, sent):
    db.init()
    alerts.raise_alert("backup_failed", "one", "body")
    _settle()
    alerts.raise_alert("backup_failed", "two", "body")
    alerts.raise_alert("backup_failed", "three", "body")
    alerts.raise_alert("model_fallback", "other kind", "body")
    _settle()
    assert [s[1] for s in sent] == ["[AI Slop Livechat] one", "[AI Slop Livechat] other kind"]
    assert sent[0][0] == ["owner@example.com"] and "Owner panel: http://testserver/admin/" in sent[0][2]
    db.run("UPDATE alert_state SET last_sent_at=last_sent_at-3601 WHERE kind='backup_failed'")
    alerts.raise_alert("backup_failed", "four", "body")
    _settle()
    assert sent[-1][1].endswith("four") and "2 more times" in sent[-1][2]
    assert [a["subject"] for a in alerts.recent()][:1] == ["four"]


def test_alerts_off_and_no_recipients(env, sent, monkeypatch):
    db.init()
    monkeypatch.setenv("ALERTS", "off")
    config.reload()
    alerts.raise_alert("http_5xx", "quiet", "body")
    _settle()
    assert sent == []
    monkeypatch.setenv("ALERTS", "on")
    monkeypatch.setenv("ADMIN_EMAILS", "")
    config.reload()
    alerts.raise_alert("http_5xx", "nobody", "body")
    _settle()
    assert sent == [] and alerts.recent()[0]["delivery"] == "no_recipients"


def test_alert_emails_override(env, sent, monkeypatch):
    db.init()
    monkeypatch.setenv("ALERT_EMAILS", "pager@example.com,me@example.com")
    config.reload()
    alerts.raise_alert("test", "x", "y")
    _settle()
    assert sent[0][0] == ["me@example.com", "pager@example.com"]


def test_test_alert_button(client, sent):
    login(client, "user@example.com")
    assert client.post("/api/admin/test-alert").status_code == 404
    login(client, "owner@example.com")
    r = client.post("/api/admin/test-alert")
    assert r.status_code == 200 and r.json() == {"ok": True, "delivery": "email", "recipients": 1}
    assert client.post("/api/admin/test-alert").status_code == 200  # ignores the hourly cooldown
    assert len(sent) == 2 and "Test alert" in sent[0][1]


def test_test_alert_reports_provider_failure(client, monkeypatch):
    from app import email

    def refuse(*a, **k):
        raise RuntimeError("email send failed")
    monkeypatch.setattr(email, "send", refuse)
    login(client, "owner@example.com")
    r = client.post("/api/admin/test-alert")
    assert r.status_code == 502 and "RESEND_API_KEY" in r.json()["detail"]


def test_spend_breaker_alerts_once_per_threshold(env, sent, monkeypatch):
    monkeypatch.setenv("DAILY_SPEND_CAP_USD", "10")
    config.reload()
    db.init()
    guard.add_spend(5.0)
    guard.add_spend(0.5)
    _settle()
    assert sent == []
    guard.add_spend(1.0)   # 6.5 >= 60%
    guard.add_spend(1.0)
    _settle()
    assert len(sent) == 1 and "Free generations paused" in sent[0][1]
    guard.add_spend(3.0)   # 10.5 >= 100%
    _settle()
    assert len(sent) == 2 and "ALL generations paused" in sent[1][1]
    assert guard.state()["paused_all"]


def test_stripe_signature_failures_alert_only_for_real_looking_deliveries(client, sent):
    for _ in range(5):  # scanners: no Stripe-Signature header
        assert client.post("/api/webhooks/stripe", content=b"{}").status_code == 400
    for _ in range(3):
        r = client.post("/api/webhooks/stripe", content=b'{"id":"evt_1"}',
                        headers={"Stripe-Signature": f"t={int(time.time())},v1=deadbeef"})
        assert r.status_code == 400
    _settle()
    assert len(sent) == 1 and "bad signature" in sent[0][1]
    assert "STRIPE_WEBHOOK_SECRET" in sent[0][2] and WEBHOOK_SECRET not in sent[0][2]


def test_stripe_processing_failure_alerts_and_returns_500(env, fake_openai, sent, monkeypatch):
    import stripe

    from app import billing, main

    def boom(c, obj, at=0):
        raise KeyError("shape changed")
    monkeypatch.setitem(billing.HANDLERS, "invoice.paid", boom)
    event = {"id": "evt_x", "object": "event", "type": "invoice.paid", "data": {"object": {"id": "in_1"}}}
    body = json.dumps(event)
    ts = int(time.time())
    sig = stripe.WebhookSignature._compute_signature(f"{ts}.{body}", WEBHOOK_SECRET)
    with TestClient(main.create_app(), base_url="http://testserver", raise_server_exceptions=False) as c:
        r = c.post("/api/webhooks/stripe", content=body,
                   headers={"Stripe-Signature": f"t={ts},v1={sig}", "Content-Type": "application/json"})
        assert r.status_code == 500
    _settle()
    assert any("Stripe webhook failed to process (invoice.paid)" in s[1] for s in sent)
    assert db.one("SELECT COUNT(*) n FROM stripe_events")["n"] == 0  # not marked done: Stripe's retry will apply it


def test_5xx_spike_alert(env, sent, monkeypatch):
    monkeypatch.setenv("ALERT_5XX_PER_10MIN", "3")
    config.reload()
    db.init()
    ops.note_5xx("/api/jobs", 502)
    ops.note_5xx("/api/integrations/webhook/slopwh_secret123", 500)
    _settle()
    assert sent == []
    ops.note_5xx("/api/jobs", 502)
    _settle()
    assert len(sent) == 1 and "3 server errors" in sent[0][1]
    assert "slopwh_secret123" not in sent[0][2] and "502 /api/jobs  x2" in sent[0][2]


def test_unhandled_exceptions_count_as_5xx(env, fake_openai, sent, monkeypatch):
    from app import main
    monkeypatch.setenv("ALERT_5XX_PER_10MIN", "2")
    config.reload()
    app = main.create_app()

    @app.get("/api/boom-test")
    def boom():
        raise RuntimeError("kaboom")
    with TestClient(app, base_url="http://testserver", raise_server_exceptions=False) as c:
        for _ in range(2):
            assert c.get("/api/boom-test").status_code == 500
        assert c.get("/api/health/live").json() == {"ok": True}
    _settle()
    assert len(sent) == 1 and "server errors" in sent[0][1]


def test_paused_503s_are_not_a_5xx_spike(env, sent, monkeypatch):
    monkeypatch.setenv("ALERT_5XX_PER_10MIN", "1")
    config.reload()
    db.init()
    mw = ops.ErrorRateMiddleware(None)

    async def app503(scope, receive, send):
        await send({"type": "http.response.start", "status": 503, "headers": []})
        await send({"type": "http.response.body", "body": b""})
    mw.app = app503
    import asyncio

    async def noop(msg):
        pass
    asyncio.run(mw({"type": "http", "path": "/api/jobs"}, None, noop))
    _settle()
    assert sent == []


def test_model_fallback_and_transcription_outage_alert(env, fake_openai, sent):
    from app import engine
    db.init()
    oa = engine.mod().openai_api
    assert ops.on_model_fallback in oa._listeners
    oa._mark_unavailable("gpt-5.4-mini", "chat", RuntimeError("The model `gpt-5.4-mini` does not exist"), "gpt-5-mini")
    oa._mark_unavailable("whisper-1", "transcribe", RuntimeError("gone"), None)
    _settle()
    subjects = [s[1] for s in sent]
    assert any("gpt-5.4-mini -> gpt-5-mini" in x for x in subjects)
    assert any("Transcription is unavailable (whisper-1)" in x for x in subjects)


def test_job_continues_without_speech_when_transcription_is_gone(client, tmp_path, sent, monkeypatch):
    from conftest import upload_all, wait_for

    from app import engine
    oa = engine.mod().openai_api

    def gone(audio, model, seconds, ledger=None):
        oa._mark_unavailable(model, "transcribe", RuntimeError("model_not_found"), None)
        raise oa.TranscriptionUnavailable(f"transcription model {model} is unavailable")
    monkeypatch.setattr(oa, "transcribe", gone)
    login(client)
    job = client.post("/api/jobs", json={"duration_s": 20, "interval": 4, "context": "gameplay"}).json()
    upload_all(client, job, tmp_path)
    assert client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    done = wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))
    assert done["state"] == "done", done
    moments = json.loads((worker.job_dir(job["id"]) / "moments.json").read_text())
    assert moments["transcript"] == []
    _settle()
    assert any("Transcription is unavailable" in s[1] for s in sent)


def test_worker_crash_and_stopped_alerts(client, sent, monkeypatch):
    async def explode(ident, w=None):
        raise RuntimeError("bug in the pipeline")
    monkeypatch.setattr(worker, "run_analysis", explode)
    worker.WORKER.enqueue("analyze", "job-x")
    deadline = time.time() + 5
    while time.time() < deadline and not sent:
        _settle()
        time.sleep(0.05)
    assert sent and "Worker crashed on analyze job-x" in sent[0][1] and "bug in the pipeline" in sent[0][2]
    assert ops.check_worker(worker.WORKER) is True
    monkeypatch.setattr(worker.WORKER, "healthy", lambda: False)  # as if the dispatcher loop had died
    assert ops.check_worker(worker.WORKER) is False
    assert client.get("/api/health").status_code == 503  # uptime monitors see it too
    _settle()
    assert any("worker is not running" in s[1] for s in sent)


def test_failing_jobs_alert_needs_volume_and_ratio(env, sent, monkeypatch):
    monkeypatch.setenv("ALERT_FAILED_JOBS_PER_HOUR", "3")
    config.reload()
    db.init()
    t = int(time.time())
    db.run("INSERT INTO users(id, email, created_at) VALUES(1, 'u@example.com', ?)", (t,))

    def job(i, status, err=None):
        db.run("INSERT INTO jobs(id, user_id, status, error, declared_s, interval, context, segment_s, n_segments, "
               "expected_frames, max_total_bytes, created_at, finished_at) VALUES(?,?,?,?,30,4,'x',600,1,8,1,?,?)",
               (f"j{i}", 1, status, err, t - 60, t - 30))
    job(1, "failed", "OpenAI is down")
    job(2, "failed", "OpenAI is down")
    assert ops.check_failures()["alert"] is False
    job(3, "failed", "OpenAI is down")
    assert ops.check_failures()["alert"] is True
    _settle()
    assert "3 jobs failed" in sent[0][1] and "OpenAI is down" in sent[0][2]


def test_failing_jobs_alert_ignores_free_editor_saves(env, sent, monkeypatch):
    """Chat-editor saves never call OpenAI: during an outage (load test, outage scenario) people kept editing their
    finished chats, and those saves counted as successes that outnumbered the failures, so no alert went out."""
    monkeypatch.setenv("ALERT_FAILED_JOBS_PER_HOUR", "3")
    config.reload()
    db.init()
    t = int(time.time())
    db.run("INSERT INTO users(id, email, created_at) VALUES(1, 'u@example.com', ?)", (t,))
    for i in range(3):
        db.run("INSERT INTO jobs(id, user_id, status, error, declared_s, interval, context, segment_s, n_segments, "
               "expected_frames, max_total_bytes, created_at, finished_at) VALUES(?,1,'failed','OpenAI is down',30,4,"
               "'x',600,1,8,1,?,?)", (f"f{i}", t - 60, t - 30))
    db.run("INSERT INTO jobs(id, user_id, status, declared_s, interval, context, segment_s, n_segments, "
           "expected_frames, max_total_bytes, created_at) VALUES('ok',1,'ready',30,4,'x',600,1,8,1,?)", (t,))
    for n in range(1, 6):  # five saves of a finished chat (free, no AI), one with a broken settings blob
        settings = json.dumps({"_edit": {"from": 1, "kind": "save" if n % 2 else "auto"}}) if n < 5 else "{oops"
        db.run("INSERT INTO generations(job_id, user_id, n, style, settings_json, status, created_at, finished_at) "
               "VALUES('ok',1,?,'brainrot',?,'done',?,?)", (n, settings, t, t))
    out = ops.check_failures()
    assert out["alert"] is True and out["done"] == 1  # only the blob that isn't a save marker counts
    db.run("INSERT INTO generations(job_id, user_id, n, style, settings_json, status, created_at, finished_at) "
           "VALUES('ok',1,9,'brainrot',?,'done',?,?)", (json.dumps({"_edit": {"from": 1, "kind": "window"}}), t, t))
    assert ops.check_failures()["done"] == 2  # a window redo did go through the AI


def test_weekly_summary(env, sent, monkeypatch):
    db.init()
    assert ops.weekly_due() is False  # off by default
    monkeypatch.setenv("WEEKLY_SUMMARY", "on")
    config.reload()
    monday_9 = dt.datetime(2026, 11, 2, 9, 0, tzinfo=dt.timezone.utc)
    assert ops.weekly_due(monday_9) is True
    out = ops.send_weekly_summary()
    assert out["delivery"] == "email" and "Weekly summary" in sent[0][1] and "New sign-ups" in sent[0][2]
    assert ops.weekly_due(dt.datetime.now(dt.timezone.utc)) is False
    db.set_flag("weekly_summary_at", str(int(monday_9.timestamp()) - 86400))
    assert ops.weekly_due(monday_9) is True and ops.weekly_due(monday_9 - dt.timedelta(hours=2)) is False


# ---------- health ----------

def test_live_probe_and_health_warnings(client):
    assert client.get("/api/health/live").json() == {"ok": True}
    h = client.get("/api/health").json()
    assert h["warnings"] == [] and h["worker"]["healthy"] is True


def test_production_sends_sign_in_mail_from_the_sites_own_domain(env, fake_openai, monkeypatch):
    """EMAIL_FROM unset: the sender follows APP_URL (login@ that domain, the one verified in Resend), so it's no
    longer something the owner has to supply; nor is APP_SECRET (made once, kept on the volume)."""
    from app import main
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("APP_URL", "https://www.slop.example")
    monkeypatch.setenv("RESEND_API_KEY", "re_test_not_real")
    config.reload()
    calls = []
    monkeypatch.setattr(httpx, "post", lambda *a, **k: calls.append(k) or httpx.Response(200, json={"id": "x"}))
    with TestClient(main.create_app(), base_url="https://www.slop.example") as c:
        h = c.get("/api/health")
        assert "email_from_not_set" not in h.json()["warnings"] and "app_secret_not_set" not in h.json()["warnings"]
        assert h.headers["strict-transport-security"].startswith("max-age=31536000")
        r = c.post("/api/auth/magic-link", json={"email": "p@example.com"})
        assert r.status_code == 200, r.text
    assert calls and calls[0]["json"]["from"] == "AI Slop Livechat <login@slop.example>"


def test_production_without_a_sender_or_an_address_refuses_mail_clearly(env, monkeypatch):
    from app import email
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.delenv("APP_URL")
    monkeypatch.setenv("RESEND_API_KEY", "re_test_not_real")
    config.reload()
    assert "EMAIL_FROM is not set (nor APP_URL" in email.config_problem()


# ---------- backups ----------

@pytest.fixture
def bdb(env):
    db.init()
    db.run("INSERT INTO users(email, created_at) VALUES('keep@example.com', 1)")
    return env


def _restore(path):
    raw = gzip.decompress(path.read_bytes())
    p = path.with_suffix(".check.db")
    p.write_bytes(raw)
    conn = sqlite3.connect(p)
    try:
        return conn.execute("SELECT email FROM users").fetchall()
    finally:
        conn.close()


def test_backup_is_a_consistent_restorable_copy(bdb):
    out = backup.run(dt.date(2026, 11, 3))
    daily = config.get().backup_dir / "daily" / "app-2026-11-03.db.gz"
    weekly = config.get().backup_dir / "weekly" / "app-2026-W45.db.gz"
    assert out["file"] == daily.name and out["weekly"] is True and daily.exists() and weekly.exists()
    assert _restore(daily) == [("keep@example.com",)]
    st = backup.status()
    assert st["last_bytes"] == daily.stat().st_size and st["last_error"] is None and st["count"] == {"daily": 1, "weekly": 1}
    assert not list(config.get().backup_dir.rglob(".*"))  # no temp files left behind


def test_backup_rotation_keeps_7_daily_and_4_weekly(bdb):
    start = dt.date(2026, 9, 1)
    for i in range(40):
        backup.run(start + dt.timedelta(days=i))
    files = backup.list_backups()
    assert [p.name for p in files["daily"]] == [backup.daily_name(start + dt.timedelta(days=i)) for i in range(33, 40)]
    assert len(files["weekly"]) == 4
    assert files["weekly"][-1].name == backup.weekly_name(start + dt.timedelta(days=39))


def test_rotate_unit(tmp_path):
    for d in range(1, 11):
        (tmp_path / f"app-2026-01-{d:02d}.db.gz").write_bytes(b"x")
    gone = backup.rotate(tmp_path, 3)
    assert [p.name for p in gone][-1] == "app-2026-01-07.db.gz"
    assert sorted(p.name for p in tmp_path.iterdir()) == ["app-2026-01-08.db.gz", "app-2026-01-09.db.gz",
                                                         "app-2026-01-10.db.gz"]


def test_backup_due(bdb, monkeypatch):
    monkeypatch.setenv("BACKUP_HOUR_UTC", "3")
    config.reload()
    t = dt.datetime(2026, 11, 3, 1, 0, tzinfo=dt.timezone.utc)
    assert backup.due(t) is True  # never backed up: do it now
    backup.run(dt.date(2026, 11, 2))
    assert backup.due(t) is False   # yesterday's exists, before 03:00
    assert backup.due(t.replace(hour=4)) is True
    backup.run(dt.date(2026, 11, 3))
    assert backup.due(t.replace(hour=4)) is False


def test_offsite_copy_signs_requests_and_mirrors_rotation(bdb, monkeypatch):
    monkeypatch.setenv("BACKUP_S3_ENDPOINT", "https://acct.r2.cloudflarestorage.com")
    monkeypatch.setenv("BACKUP_S3_BUCKET", "slop-backups")
    monkeypatch.setenv("BACKUP_S3_ACCESS_KEY_ID", "AKIDTEST")
    monkeypatch.setenv("BACKUP_S3_SECRET_ACCESS_KEY", "secret-test")
    monkeypatch.setenv("BACKUP_KEEP_DAILY", "2")
    monkeypatch.setenv("BACKUP_KEEP_WEEKLY", "1")
    config.reload()
    seen = []

    def handler(request: httpx.Request):
        seen.append((request.method, request.url.path, request.headers["authorization"]))
        return httpx.Response(200)
    client = httpx.Client(transport=httpx.MockTransport(handler))
    monkeypatch.setattr(backup, "httpx", type("H", (), {"request": client.request}))
    for d in (1, 2, 3):
        backup.run(dt.date(2026, 11, d))
    puts = [p for m, p, _ in seen if m == "PUT"]
    dels = [p for m, p, _ in seen if m == "DELETE"]
    assert "/slop-backups/slopchat/daily/app-2026-11-03.db.gz" in puts
    assert "/slop-backups/slopchat/weekly/app-2026-W45.db.gz" in puts  # Nov 2 starts ISO week 45
    assert dels == ["/slop-backups/slopchat/weekly/app-2026-W44.db.gz", "/slop-backups/slopchat/daily/app-2026-11-01.db.gz"]
    assert all(a.startswith("AWS4-HMAC-SHA256 Credential=AKIDTEST/") and "/auto/s3/aws4_request" in a
               for _, _, a in seen)
    assert "secret-test" not in str(seen)
    assert backup.status()["offsite"]["last_at"] is not None


def test_sigv4_matches_aws_reference_vector():
    # AWS S3 docs, "Signature Calculations for the Authorization Header", example: GET Object
    h = {"host": "examplebucket.s3.amazonaws.com", "range": "bytes=0-9",
         "x-amz-content-sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
         "x-amz-date": "20130524T000000Z"}
    auth_header = backup.sign_v4("GET", "https://examplebucket.s3.amazonaws.com/test.txt", h,
                                 h["x-amz-content-sha256"], "AKIAIOSFODNN7EXAMPLE",
                                 "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "us-east-1", "20130524T000000Z")
    assert auth_header.endswith("Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41")


def test_backup_failure_alerts_and_shows_in_admin(client, sent, monkeypatch):
    def full(dest):
        raise OSError(28, "No space left on device")
    monkeypatch.setattr(backup, "snapshot", full)
    login(client, "owner@example.com")
    r = client.post("/api/admin/backup")
    assert r.status_code == 500
    _settle()
    assert any("backup failed" in s[1] for s in sent)
    b = client.get("/api/admin/stats").json()["ops"]["backups"]
    assert "No space left" in b["last_error"]["error"]


def test_admin_backup_now(client):
    login(client, "owner@example.com")
    r = client.post("/api/admin/backup")
    assert r.status_code == 200 and r.json()["ok"] is True
    st = client.get("/api/admin/stats").json()["ops"]["backups"]
    assert st["last_at"] and st["last_bytes"] > 0 and st["count"]["daily"] == 1


def test_worker_heals_a_dead_loop_by_itself(client, sent):
    """A crashed dispatcher loop is restarted in place by the watchdog; no owner alert, health stays 200."""
    import asyncio
    w = worker.WORKER

    async def kill_and_check():
        w.loop_tasks[0].cancel()
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert not w.healthy()
        ok = ops.check_worker(w)
        return ok, w.healthy()

    loop = getattr(w.loop_tasks[0], "get_loop")()
    ok, healthy = asyncio.run_coroutine_threadsafe(kill_and_check(), loop).result(5)
    assert ok and healthy
    assert client.get("/api/health").status_code == 200
    _settle()
    assert not any("worker is not running" in s[1] for s in sent)
