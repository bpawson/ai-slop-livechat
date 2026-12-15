import logging

from conftest import login

from app import db


def _request_token(client, email="a@example.com"):
    r = client.post("/api/auth/magic-link", json={"email": email})
    assert r.status_code == 200, r.text
    return client.links[-1].split("token=")[1]


def test_magic_link_flow_and_free_grant(client):
    token = _request_token(client)
    # the token is stored hashed, never in clear
    row = db.one("SELECT * FROM magic_tokens")
    assert row["token_hash"] != token and len(row["token_hash"]) == 64
    assert client.get("/api/me").status_code == 401
    r = client.post("/api/auth/verify", json={"token": token})
    assert r.status_code == 200
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie and "max-age=2592000" in cookie
    me = client.get("/api/me").json()
    assert me["user"]["email"] == "a@example.com"
    assert me["plan"] == "free"
    assert me["balance"]["total_minutes"] == 10
    assert me["limits"]["max_video_minutes"] == 10
    assert set(me["limits"]["presets"]) == {"brainrot", "dynamic", "wholesome"}


def test_token_single_use(client):
    token = _request_token(client)
    assert client.post("/api/auth/verify", json={"token": token}).status_code == 200
    client.cookies.clear()
    r = client.post("/api/auth/verify", json={"token": token})
    assert r.status_code == 400 and "already used" in r.json()["detail"]


def test_token_expiry(client):
    token = _request_token(client)
    db.run("UPDATE magic_tokens SET expires_at=expires_at-16*60")
    r = client.post("/api/auth/verify", json={"token": token})
    assert r.status_code == 400 and "expired" in r.json()["detail"]


def test_token_expires_in_15_minutes(client):
    _request_token(client)
    row = db.one("SELECT created_at, expires_at FROM magic_tokens")
    assert row["expires_at"] - row["created_at"] == 15 * 60


def test_get_verify_does_not_consume(client):
    token = _request_token(client)
    r = client.get(f"/api/auth/verify?token={token}")
    assert r.status_code == 200 and "<form" in r.text
    assert db.one("SELECT used_at FROM magic_tokens")["used_at"] is None
    # the form post redirects and sets the cookie
    r = client.post("/api/auth/verify", data={"token": token}, follow_redirects=False)
    assert r.status_code == 303 and "slop_session" in r.headers["set-cookie"]


def test_bad_token_form_redirects_with_error(client):
    r = client.post("/api/auth/verify", data={"token": "nope"}, follow_redirects=False)
    assert r.status_code == 303 and "login_error" in r.headers["location"]


def test_disposable_and_invalid_email(client):
    assert client.post("/api/auth/magic-link", json={"email": "x@mailinator.com"}).status_code == 422
    assert client.post("/api/auth/magic-link", json={"email": "x@sub.yopmail.com"}).status_code == 422
    assert client.post("/api/auth/magic-link", json={"email": "not-an-email"}).status_code == 422


def test_rate_limit_per_email(client):
    for _ in range(3):
        assert client.post("/api/auth/magic-link", json={"email": "r@example.com"}).status_code == 200
    r = client.post("/api/auth/magic-link", json={"email": "r@example.com"})
    assert r.status_code == 429 and "retry-after" in r.headers


def test_rate_limit_per_ip(client):
    codes = [client.post("/api/auth/magic-link", json={"email": f"u{i}@example.com"}).status_code for i in range(6)]
    assert codes[:5] == [200] * 5 and codes[5] == 429


def test_logout(client):
    login(client)
    assert client.get("/api/me").status_code == 200
    assert client.post("/api/auth/logout").status_code == 200
    assert db.one("SELECT COUNT(*) n FROM sessions")["n"] == 0


def test_signed_in_mark_comes_and_goes_with_the_session(client):
    # the site's bar reads slop_in=1 (no request); it holds nothing else and lives exactly as long as the session
    token = _request_token(client, "mark@example.com")
    r = client.post("/api/auth/verify", json={"token": token})
    marks = [c for c in r.headers.get_list("set-cookie") if c.startswith("slop_in=")]
    assert len(marks) == 1 and marks[0].startswith("slop_in=1;")
    assert "httponly" not in marks[0].lower() and "max-age=2592000" in marks[0].lower() and "path=/" in marks[0].lower()
    assert client.cookies.get("slop_in") == "1"
    r = client.post("/api/auth/logout")
    gone = [c for c in r.headers.get_list("set-cookie") if c.startswith("slop_in=")]
    assert len(gone) == 1 and ("max-age=0" in gone[0].lower() or "expires=" in gone[0].lower())
    assert client.cookies.get("slop_in") is None


def test_free_grant_only_once(client):
    login(client, "once@example.com")
    login(client, "once@example.com")
    assert db.one("SELECT COUNT(*) n FROM grants WHERE kind='free'")["n"] == 1


def test_cross_origin_post_blocked(client):
    r = client.post("/api/auth/logout", headers={"Origin": "https://evil.example"})
    assert r.status_code == 403


def test_admin_stats_guarded(client):
    login(client, "user@example.com")
    assert client.get("/api/admin/stats").status_code == 404
    login(client, "owner@example.com")
    r = client.get("/api/admin/stats")
    assert r.status_code == 200 and r.json()["users"]["total"] == 2


def test_dev_email_logs_link(env, caplog):
    from app import config
    from app.email import send_magic_link
    config.reload()
    with caplog.at_level(logging.WARNING):
        send_magic_link("x@example.com", "http://testserver/api/auth/verify?token=abc")
    assert "token=abc" in caplog.text


def test_prod_without_email_key_returns_503(env, monkeypatch):
    from fastapi.testclient import TestClient

    from app import config, main
    monkeypatch.setenv("APP_ENV", "production")
    config.reload()
    with TestClient(main.create_app(), base_url="http://testserver") as c:
        r = c.post("/api/auth/magic-link", json={"email": "p@example.com"})
        assert r.status_code == 503
