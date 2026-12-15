"""Regression tests for the auth / abuse / community / headers audit."""
import hashlib
import json

import pytest
from conftest import login, make_jpeg
from fastapi.testclient import TestClient
from starlette.requests import Request
from test_community import _replay_lines, comment, setup_creator

from app import auth, config, headers, ratelimit


# ---------- auth ----------

@pytest.mark.parametrize("raw,ok", [
    ("/account", True), ("/c/x?a=1&b=2#top", True), ("/a?r=//x", True),
    ("//evil.com", False), ("/\\evil.com", False), ("/\t/evil.com", False), ("/\n/evil.com", False),
    ("/x\n", False), ("/a//b", False), ("https://evil.com", False), ("javascript:alert(1)", False),
    ("/∕∕evil.com", False), (None, False), ("/" + "a" * 400, False),
])
def test_safe_next_rejects_open_redirect_tricks(raw, ok):
    assert (auth.safe_next(raw) == raw) is ok


def test_verify_page_autosubmits_only_in_the_requesting_browser(client):
    client.cookies.clear()
    client.post("/api/auth/magic-link", json={"email": "victim@example.com"})
    token = client.links[-1].split("token=")[1]
    r = client.get(f"/api/auth/verify?token={token}")
    assert "document.forms[0].submit()" in r.text
    csp = r.headers["content-security-policy"]
    assert "script-src 'nonce-" in csp and "unsafe-inline" not in csp
    assert r.headers["referrer-policy"] == "same-origin"
    # an attacker mails / links *their own* token to someone else: no silent login, the account is shown
    client.cookies.clear()
    r = client.get(f"/api/auth/verify?token={token}")
    assert "submit()" not in r.text and "v*****@example.com" in r.text
    # the click still works (it's the legitimate cross-device case)
    r = client.post("/api/auth/verify", data={"token": token}, follow_redirects=False)
    # (a brand-new account with no specific destination starts at Easy setup)
    assert r.status_code == 303 and r.headers["location"] == "http://testserver/start/"


def test_bad_link_lands_on_login_page(client):
    r = client.post("/api/auth/verify", data={"token": "nope"}, follow_redirects=False)
    assert r.status_code == 303
    assert r.headers["location"].startswith("http://testserver/login.html?login_error=")


def test_verify_rejects_non_object_json(client):
    r = client.post("/api/auth/verify", content=b"[1,2]", headers={"Content-Type": "application/json"})
    assert r.status_code == 400
    r = client.post("/api/auth/verify", content=b"{not json", headers={"Content-Type": "application/json"})
    assert r.status_code == 400


def test_session_endpoint(client):
    client.cookies.clear()
    r = client.get("/api/auth/session")
    assert r.status_code == 200 and r.json() == {"signed_in": False}
    login(client, "s1@example.com")
    j = client.get("/api/auth/session").json()
    assert j["signed_in"] is True and j["user"]["email"] == "s1@example.com" and j["user"]["plan"] == "free"


def test_null_origin_and_cross_site_posts_blocked(client):
    login(client)
    assert client.post("/api/auth/logout", headers={"Origin": "null"}).status_code == 403
    assert client.post("/api/auth/logout", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403
    assert client.post("/api/auth/logout", headers={"Origin": "https://evil.example"}).status_code == 403
    # a same-origin page with a no-referrer policy legitimately sends Origin: null
    r = client.post("/api/auth/logout", headers={"Origin": "null", "Sec-Fetch-Site": "same-origin"})
    assert r.status_code == 200
    # Stripe's webhook is exempt
    assert client.post("/api/webhooks/stripe", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 400


def test_free_minutes_once_per_inbox(client):
    assert login(client, "Jane.Doe+one@gmail.com")["balance"]["free_minutes"] == 10
    assert login(client, "janedoe@googlemail.com")["balance"]["free_minutes"] == 0
    assert login(client, "j.a.n.e.d.o.e+two@gmail.com")["balance"]["free_minutes"] == 0
    ratelimit.reset()  # (5 sign-in emails per address per 10 min)
    assert login(client, "bob+a@example.com")["balance"]["free_minutes"] == 10
    assert login(client, "BOB+b@example.com")["balance"]["free_minutes"] == 0
    assert login(client, "bob.x@example.com")["balance"]["free_minutes"] == 10  # dots only matter at gmail


def test_free_minutes_capped_per_network(client, monkeypatch):
    monkeypatch.setenv("FREE_GRANTS_PER_IP_WEEK", "2")
    config.reload()
    assert login(client, "n1@example.com")["balance"]["free_minutes"] == 10
    assert login(client, "n2@example.com")["balance"]["free_minutes"] == 10
    third = login(client, "n3@example.com")
    assert third["user"]["email"] == "n3@example.com" and third["balance"]["free_minutes"] == 0


def test_magic_link_rate_limit_is_per_inbox(client):
    for i in range(3):
        assert client.post("/api/auth/magic-link", json={"email": f"x+{i}@example.com"}).status_code == 200
    assert client.post("/api/auth/magic-link", json={"email": "x+9@example.com"}).status_code == 429


# ---------- client IP / rate limits ----------

def _req(peer, xff=None):
    hdrs = [(b"x-forwarded-for", xff.encode())] if xff else []
    return Request({"type": "http", "method": "GET", "path": "/", "headers": hdrs, "client": (peer, 1234)})


def test_forwarded_for_only_trusted_from_local_proxy(env, monkeypatch):
    monkeypatch.setenv("TRUST_PROXY", "1")
    config.reload()
    assert ratelimit.client_ip(_req("127.0.0.1", "1.1.1.1, 9.9.9.9")) == "9.9.9.9"
    assert ratelimit.client_ip(_req("::1", "2001:db8::5")) == "2001:db8::5"
    # app port reached directly: a client can't pick its own address
    assert ratelimit.client_ip(_req("203.0.113.7", "9.9.9.9")) == "203.0.113.7"
    assert ratelimit.client_ip(_req("127.0.0.1", "not-an-ip")) == "127.0.0.1"
    monkeypatch.setenv("TRUST_PROXY", "0")
    config.reload()
    assert ratelimit.client_ip(_req("127.0.0.1", "9.9.9.9")) == "127.0.0.1"


def test_ipv6_rate_limits_group_by_64():
    assert ratelimit.ip_key("2001:db8:1:2::1") == ratelimit.ip_key("2001:db8:1:2:ffff::9")
    assert ratelimit.ip_key("2001:db8:1:2::1") != ratelimit.ip_key("2001:db8:1:3::1")
    assert ratelimit.ip_key("::ffff:1.2.3.4") == "1.2.3.4"
    assert ratelimit.ip_key("1.2.3.4") == "1.2.3.4"


def test_rate_limiter_forgets_idle_keys(monkeypatch):
    ratelimit.reset()
    t = [1000.0]
    monkeypatch.setattr(ratelimit.time, "monotonic", lambda: t[0])
    monkeypatch.setattr(ratelimit, "SWEEP_EVERY", 10)
    for i in range(9):
        ratelimit.hit("magic_ip", f"10.0.0.{i}")
    t[0] += 601
    ratelimit.hit("magic_ip", "10.0.1.1")  # 10th call sweeps
    assert len(ratelimit._hits) == 1
    ratelimit.reset()


# ---------- uploads ----------

def test_frames_must_fully_decode_and_be_small(client):
    login(client)
    job = client.post("/api/jobs", json={"duration_s": 30, "interval": 4}).json()
    url, ts = job["upload"]["frames"]["post_url"], job["upload"]["frames"]["timestamps"]

    def post(data):
        return client.post(url, files=[("files", ("f.jpg", data, "image/jpeg"))], data={"timestamps": json.dumps(ts[:1])})

    good = make_jpeg(1)
    assert post(good[:300]).status_code == 422                       # truncated: header OK, pixels missing
    assert post(make_jpeg(2, size=(2000, 20))).status_code == 422     # too wide
    assert post(b"\xff\xd8" + b"<script>" * 50).status_code == 422   # JPEG magic, not a JPEG
    assert client.post(url, data={"timestamps": json.dumps(ts[:1]), "files": "x"}).status_code == 422
    assert post(good).status_code == 200


def test_replay_garbage_is_422_and_large_replays_are_sampled(client, monkeypatch):
    from app import jobs
    login(client)
    jid = client.post("/api/jobs", json={"duration_s": 30, "interval": 4}).json()["id"]
    bad = b'[1,2,3]\n{"replayChatItemAction": {"videoOffsetTimeMsec": "abc", "actions": []}}'
    assert client.put(f"/api/jobs/{jid}/replay", content=bad).status_code == 422
    monkeypatch.setattr(jobs, "MAX_REPLAY_MESSAGES", 10)
    raw = _replay_lines([(i * 500, f"u{i}", f"msg {i}") for i in range(50)])
    calls = client.fake.calls["moderate"]
    r = client.put(f"/api/jobs/{jid}/replay", content=raw.encode())
    assert r.status_code == 200 and r.json()["messages"] == 10
    assert client.fake.calls["moderate"] - calls == 1


# ---------- community ----------

def test_replayed_challenge_costs_no_moderation_call(client):
    setup_creator(client)
    client.cookies.clear()
    ch = client.get("/api/public/slopking/challenge").json()
    n = 0
    while True:
        d = hashlib.sha256(f"{ch['token']}:{n}".encode()).digest()
        from app import community
        if community.leading_zero_bits(d) >= ch["difficulty"]:
            break
        n += 1
    body = {"name": "v", "text": "hello", "challenge": ch["token"], "nonce": str(n)}
    assert client.post("/api/public/slopking/comments", json=body).status_code == 201
    calls = client.fake.calls["moderate"]
    assert client.post("/api/public/slopking/comments", json=body).status_code == 400
    assert client.fake.calls["moderate"] == calls


def test_invisible_and_bidi_characters_are_stripped(client):
    setup_creator(client)
    r = client.put("/api/creator/profile", json={"display_name": "Mr​Beast‮", "bio": "a⁦b‍"})
    p = r.json()["profile"]
    assert p["display_name"] == "MrBeast" and p["bio"] == "ab‍"  # ZWJ kept for emoji sequences
    client.cookies.clear()
    assert comment(client, name="eve‮resu", text="hi​ there⁧").status_code == 201
    login(client, "cr@example.com")
    c = client.get("/api/creator/comments").json()["comments"][0]
    assert "‮" not in c["name"] and c["text"] == "hi there"


def test_lookalike_and_reserved_handles(client):
    login(client, "h1@example.com")
    assert client.put("/api/creator/profile", json={"handle": "mrbeast"}).status_code == 200
    login(client, "h2@example.com")
    for h in ("mr-beast", "mr_beast", "mrb3ast", "mrbeeast", "rnrbeast"):
        assert client.put("/api/creator/profile", json={"handle": h}).status_code == 409, h
    for h in ("adm1n", "admin-team", "slopchat-official", "official_x", "support", "suppport"):
        assert client.put("/api/creator/profile", json={"handle": h}).status_code == 422, h
    assert client.put("/api/creator/profile", json={"handle": "badminton"}).status_code == 200


def test_released_handle_cooldown(client):
    login(client, "o1@example.com")
    assert client.put("/api/creator/profile", json={"handle": "famous"}).status_code == 200
    assert client.put("/api/creator/profile", json={"handle": "renamed"}).status_code == 200
    login(client, "o2@example.com")
    assert client.put("/api/creator/profile", json={"handle": "famous"}).status_code == 409
    login(client, "o1@example.com")
    assert client.put("/api/creator/profile", json={"handle": "famous"}).status_code == 200


def test_validation_regexes_reject_trailing_newline(client):
    setup_creator(client)
    assert client.put("/api/creator/profile", json={"avatar_color": "#aaaaaa\n"}).status_code == 422
    assert client.put("/api/creator/profile", json={"avatar_url": "https://x.example/a.png\n"}).status_code == 422
    assert client.put("/api/creator/profile",
                      json={"avatar_url": "https://x.example/a.png)};background:url(//evil"}).status_code == 422
    assert client.put("/api/creator/profile", json={"avatar_url": "https://x.example/a.png?s=64"}).status_code == 200


# ---------- errors & headers ----------

def test_unhandled_errors_are_generic_json(env, fake_openai, monkeypatch):
    from app import account, main

    def boom():
        raise RuntimeError("sqlite3 at /var/lib/slopchat/app.db: key sk-live-123")

    monkeypatch.setattr(account.plans, "public_catalog", boom)
    with TestClient(main.create_app(), raise_server_exceptions=False) as c:
        r = c.get("/api/plans")
    assert r.status_code == 500
    assert r.json() == {"detail": "Something went wrong on our side. Please try again."}


def test_validation_errors_are_plain_strings(client):
    login(client)
    r = client.post("/api/jobs", json={"duration_s": "<script>alert(1)</script>"})
    assert r.status_code == 422 and isinstance(r.json()["detail"], str) and "<script>" not in r.json()["detail"]


def test_security_and_cache_headers(env, fake_openai, monkeypatch, tmp_path):
    web = tmp_path / "web"
    (web / "assets").mkdir(parents=True)
    (web / "js").mkdir()
    script = 'location.replace("/x")'
    (web / "index.html").write_text(f'<html><script>{script}</script><form onsubmit="return false"></form>'
                                    '<script type="module" src="/js/app.js"></script></html>')
    (web / "js" / "app.js").write_text("console.log(1)")
    (web / "assets" / "logo.png").write_bytes(b"\x89PNG")
    monkeypatch.setenv("WEB_DIR", str(web))
    config.reload()
    from app import main
    with TestClient(main.create_app()) as c:
        r = c.get("/")
        csp = r.headers["content-security-policy"]
        assert headers._sha(script) in csp and headers._sha("return false") in csp and "'unsafe-hashes'" in csp
        assert "script-src 'self' 'wasm-unsafe-eval'" in csp and "'unsafe-inline'" not in csp.split("style-src")[0]
        # outside hosts only when the site names them (test_launch_security): this one names none
        assert "jsdelivr" not in csp and "fonts.googleapis.com" not in csp and "fonts.gstatic.com" not in csp
        assert "frame-ancestors 'self'" in csp
        assert r.headers["x-content-type-options"] == "nosniff"
        assert r.headers["cache-control"] == "no-cache" and r.headers.get("etag")
        assert c.get("/js/app.js").headers["cache-control"] == "no-cache"
        assert c.get("/assets/logo.png").headers["cache-control"] == "public, max-age=86400"
        api = c.get("/api/health")
        assert api.headers["content-security-policy"] == headers.API_CSP and api.headers["cache-control"] == "no-store"
    monkeypatch.setenv("CONTENT_SECURITY_POLICY", "default-src 'self'")
    config.reload()
    with TestClient(main.create_app()) as c:
        assert c.get("/").headers["content-security-policy"] == "default-src 'self'"


def test_static_cache_rules():
    assert headers.static_cache_control("/assets/app.3f9a12bc.js") == "public, max-age=86400"
    assert headers.static_cache_control("/assets/app.js") == "no-cache"
    assert headers.static_cache_control("/assets/fonts/x.woff2") == "public, max-age=86400"
    assert headers.static_cache_control("/index.html") == "no-cache"
    assert headers.static_cache_control("/logo.png") == "no-cache"


def test_small_json_routes_refuse_big_bodies(client):
    big = b'{"email": "' + b"a" * (2 * 1024 * 1024) + b'"}'
    r = client.post("/api/auth/magic-link", content=big, headers={"Content-Type": "application/json"})
    assert r.status_code == 413
    r = client.post("/api/webhooks/stripe", content=big, headers={"Content-Type": "application/json"})
    assert r.status_code == 413

    def chunks():
        yield b'{"email": "x@example.com"}'
    r = client.post("/api/auth/magic-link", content=chunks(), headers={"Content-Type": "application/json"})
    assert r.status_code == 411


def test_login_rotates_previous_session(client):
    login(client, "rot@example.com")
    old = client.cookies.get("slop_session")
    client.post("/api/auth/magic-link", json={"email": "rot@example.com"})
    token = client.links[-1].split("token=")[1]
    client.post("/api/auth/verify", json={"token": token})
    assert client.cookies.get("slop_session") != old
    from app import db
    assert db.one("SELECT 1 FROM sessions WHERE token_hash=?", (auth.hash_token(old),)) is None


def test_janitor_forgets_signup_ip_hashes(client):
    from app import db, worker
    login(client, "ret@example.com")
    db.run("UPDATE free_claims SET ip_hash='x', created_at=created_at-9*86400")
    worker.janitor_pass()
    assert db.one("SELECT ip_hash FROM free_claims")["ip_hash"] is None
