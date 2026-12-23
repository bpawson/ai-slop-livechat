"""Easy setup (/start): setup state, handle check, YouTube channel lookup and the one-click Discord OAuth install.
No real network: youtube._http_get and discord_oauth's two HTTP helpers are replaced."""
import logging
from urllib.parse import parse_qs, urlsplit

import pytest

from conftest import login, set_plan

from app import config, db, discord_oauth, main, setup, youtube

APP_ID = "123456789012345678"
GUILD = "111111111111111111"
OTHER_GUILD = "111111111111111199"
CHANNEL = "UCabcdefghijklmnopqrstuv"
SECRET = "test-client-secret-xyz"


def creator(client, email="cr@example.com", handle="slopking", plan="creator"):
    login(client, email)
    set_plan(email, plan)
    if handle:
        r = client.put("/api/creator/profile", json={"handle": handle, "display_name": "Slop King"})
        assert r.status_code == 200, r.text


# ---------------------------------------------------------------- setup state

def test_setup_requires_sign_in(client):
    assert client.get("/api/setup").status_code == 401
    assert client.put("/api/setup", json={"step": "make"}).status_code == 401
    assert client.post("/api/setup/youtube-channel", json={"input": "@x"}).status_code == 401


def test_setup_state_roundtrip_and_facts(client):
    login(client, "fresh@example.com")
    j = client.get("/api/setup").json()
    assert j["state"] == {} and j["steps"][0] == "account" and "fortnite" in j["presets"]
    f = j["facts"]
    assert f["plan"] == "free" and f["profile"] is None and f["suggested_handle"] == "fresh"
    assert f["allowed"]["paste"] and not f["allowed"]["discord"]
    assert f["discord"] == {"configured": False, "oauth": False, "linked": False, "label": None}
    assert f["youtube"]["configured"] is False

    r = client.put("/api/setup", json={"step": "channel", "done": ["make", "account", "account"], "preset": "minecraft"})
    assert r.status_code == 200, r.text
    st = r.json()["state"]
    assert st["step"] == "channel" and st["done"] == ["account", "make"] and st["preset"] == "minecraft"
    r = client.put("/api/setup", json={"skipped": ["community"], "finished": True})
    st = r.json()["state"]
    assert st["preset"] == "minecraft" and st["skipped"] == ["community"] and st["finished_at"] > 0
    st = client.put("/api/setup", json={"preset": "", "finished": False}).json()["state"]
    assert "preset" not in st and "finished_at" not in st and st["step"] == "channel"
    assert client.get("/api/setup").json()["state"] == st


@pytest.mark.parametrize("body", [{"step": "nope"}, {"done": ["x"]}, {"preset": "doom"}, {"channel_id": "UCshort"},
                                  {"latest_video_id": "bad id!!!!!"}])
def test_setup_state_validation(client, body):
    login(client)
    assert client.put("/api/setup", json=body).status_code == 422


def test_setup_state_is_per_user_and_deleted_with_account(client):
    login(client, "a@example.com")
    client.put("/api/setup", json={"preset": "valorant"})
    login(client, "b@example.com")
    assert client.get("/api/setup").json()["state"] == {}
    login(client, "a@example.com")
    assert client.get("/api/setup").json()["state"]["preset"] == "valorant"
    exp = client.get("/api/account/export").json()
    assert "setup_state" in str(exp)
    assert client.post("/api/account/delete", json={"email": "a@example.com"}).status_code == 200
    assert db.one("SELECT COUNT(*) n FROM setup_state")["n"] == 0


# ---------------------------------------------------------------- handles

def test_handle_check(client):
    creator(client, "taken@example.com", "coolguy")
    login(client, "me@example.com")
    ok = client.get("/api/setup/handle", params={"h": "  @My.Channel "}).json()
    assert ok == {"handle": "my-channel", "valid": True, "available": True, "message": None}
    taken = client.get("/api/setup/handle", params={"h": "cool-guy"}).json()   # look-alike of coolguy
    assert taken["available"] is False and "Taken" in taken["message"]
    assert taken["alternatives"] and all(a != "coolguy" for a in taken["alternatives"])
    assert client.get("/api/setup/handle", params={"h": "admin"}).json()["message"] == "That word is reserved."
    short = client.get("/api/setup/handle", params={"h": "x"}).json()
    assert short["valid"] is False and short["alternatives"]
    # your own handle is always "available" to you
    login(client, "taken@example.com")
    assert client.get("/api/setup/handle", params={"h": "coolguy"}).json()["available"] is True


# ---------------------------------------------------------------- YouTube channel lookup

def channel_item(cid=CHANNEL, title="Cool Guy Gaming", custom="@coolguy", uploads="UUabcdefghijklmnopqrstuv"):
    return {"id": cid, "snippet": {"title": title, "customUrl": custom, "thumbnails": {
        "default": {"url": "https://yt3.ggpht.com/abc=s88-c-k-c0x00ffffff-no-rj"},
        "high": {"url": "https://yt3.ggpht.com/abc=s800-c-k-c0x00ffffff-no-rj"}}},
        "contentDetails": {"relatedPlaylists": {"uploads": uploads}}}


@pytest.fixture
def yt(client, monkeypatch):
    monkeypatch.setenv("YOUTUBE_API_KEY", "AIza-test-key")
    config.reload()
    setup.CACHE.clear()
    calls: list[tuple[str, dict]] = []
    responses: dict = {}

    def fake_get(url, params, headers):
        assert headers["X-goog-api-key"] == "AIza-test-key" and "key" not in params
        name = url.rsplit("/", 1)[1]
        calls.append((name, dict(params)))
        r = responses.get(name)
        if callable(r):
            return r(params)
        if r is not None:
            return r
        if name == "channels":
            return 200, {"items": [channel_item()]}
        if name == "playlistItems":
            return 200, {"items": [{"snippet": {"title": "I fell off the bridge", "resourceId": {"videoId": "dQw4w9WgXcQ"},
                                                "thumbnails": {"medium": {"url": "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg"}}}}]}
        if name == "videos":
            return 200, {"items": [{"snippet": {"channelId": CHANNEL}}]}
        raise AssertionError(name)
    monkeypatch.setattr(youtube, "_http_get", fake_get)
    client.yt_calls, client.yt_responses = calls, responses
    return client


def test_channel_lookup_not_configured(client):
    login(client)
    r = client.post("/api/setup/youtube-channel", json={"input": "@coolguy"})
    assert r.status_code == 503 and "by hand" in r.json()["detail"]


@pytest.mark.parametrize("raw,kind,value", [
    ("@coolguy", "handle", "coolguy"), ("coolguy", "handle", "coolguy"),
    ("https://www.youtube.com/@coolguy/videos", "handle", "coolguy"), ("youtube.com/@cool.guy", "handle", "cool.guy"),
    (CHANNEL, "id", CHANNEL), (f"https://youtube.com/channel/{CHANNEL}", "id", CHANNEL),
    ("https://www.youtube.com/user/OldName", "username", "OldName"), ("https://youtube.com/c/Custom", "handle", "Custom"),
    ("https://youtu.be/dQw4w9WgXcQ", "video", "dQw4w9WgXcQ"), ("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3", "video", "dQw4w9WgXcQ"),
    ("https://m.youtube.com/shorts/dQw4w9WgXcQ", "video", "dQw4w9WgXcQ"),
])
def test_parse_channel_input(raw, kind, value):
    assert setup.parse_channel_input(raw) == (kind, value)


@pytest.mark.parametrize("raw", ["", "https://evil.example/@x", "@a", "not a channel at all", "https://youtube.com/",
                                 "https://youtube.com/playlist?list=PL123"])
def test_parse_channel_input_rejects(raw):
    with pytest.raises(Exception) as e:
        setup.parse_channel_input(raw)
    assert getattr(e.value, "status_code", None) == 422


def test_channel_lookup_by_handle(yt):
    login(yt, "fan@example.com")
    r = yt.post("/api/setup/youtube-channel", json={"input": "youtube.com/@coolguy"})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["channel_id"] == CHANNEL and j["title"] == "Cool Guy Gaming" and j["handle"] == "coolguy"
    assert j["avatar_url"].startswith("https://yt3.ggpht.com/") and "s800" in j["avatar_url"]
    assert j["latest_video"] == {"id": "dQw4w9WgXcQ", "title": "I fell off the bridge",
                                 "thumb": "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg",
                                 "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"}
    assert j["handle_suggestion"] == "coolguy" and j["handle_available"] is True and j["has_profile"] is False
    assert j["can_import"] is False   # free plan
    assert [c[0] for c in yt.yt_calls] == ["channels", "playlistItems"]
    assert yt.yt_calls[0][1]["forHandle"] == "@coolguy" and yt.yt_calls[1][1]["maxResults"] == 1
    assert youtube.units_used() == 2
    st = yt.get("/api/setup").json()["state"]
    assert st["channel_id"] == CHANNEL and st["latest_video_id"] == "dQw4w9WgXcQ" and "title" not in st
    # cached: no new API calls or quota
    assert yt.post("/api/setup/youtube-channel", json={"input": "@CoolGuy"}).status_code == 200
    assert len(yt.yt_calls) == 2 and youtube.units_used() == 2


def test_channel_lookup_by_video_and_taken_handle(yt):
    creator(yt, "other@example.com", "coolguy")
    login(yt, "me@example.com")
    set_plan("me@example.com", "creator")
    j = yt.post("/api/setup/youtube-channel", json={"input": "https://youtu.be/dQw4w9WgXcQ"}).json()
    assert [c[0] for c in yt.yt_calls] == ["videos", "channels", "playlistItems"]
    assert yt.yt_calls[1][1]["id"] == CHANNEL
    assert j["handle_available"] is False and j["handle_suggestion"] != "coolguy"
    assert j["handle_suggestion"].startswith("coolguy") and j["handle_alternatives"]
    assert j["can_import"] is True
    # the suggestion really is free
    assert yt.get("/api/setup/handle", params={"h": j["handle_suggestion"]}).json()["available"] is True


def test_channel_lookup_errors(yt):
    login(yt)
    yt.yt_responses["channels"] = (200, {"items": []})
    r = yt.post("/api/setup/youtube-channel", json={"input": "@nobodyhere"})
    assert r.status_code == 404 and "couldn't find" in r.json()["detail"]
    # no uploads yet: playlist 404 -> latest_video None, still a success
    yt.yt_responses["channels"] = (200, {"items": [channel_item(custom="")]})
    yt.yt_responses["playlistItems"] = (404, {"error": {"errors": [{"reason": "playlistNotFound"}]}})
    j = yt.post("/api/setup/youtube-channel", json={"input": "@newchannel"}).json()
    assert j["latest_video"] is None and j["handle_suggestion"] == "cool-guy-gaming"   # from the title
    # quota gone at YouTube: 429 and the local guard is exhausted for the day
    yt.yt_responses["channels"] = (403, {"error": {"errors": [{"reason": "quotaExceeded"}]}})
    r = yt.post("/api/setup/youtube-channel", json={"input": "@another"})
    assert r.status_code == 429 and "by hand" in r.json()["detail"]
    n = len(yt.yt_calls)
    assert yt.post("/api/setup/youtube-channel", json={"input": "@yetanother"}).status_code == 429
    assert len(yt.yt_calls) == n   # refused before calling YouTube
    assert yt.post("/api/setup/youtube-channel", json={"input": "https://evil.example/x"}).status_code == 422


def test_channel_lookup_rejects_unsafe_avatar(yt):
    login(yt)
    item = channel_item()
    item["snippet"]["thumbnails"] = {"high": {"url": "javascript:alert(1)"}, "default": {"url": "http://x/y.jpg"}}
    yt.yt_responses["channels"] = (200, {"items": [item]})
    assert yt.post("/api/setup/youtube-channel", json={"input": "@coolguy"}).json()["avatar_url"] is None


def test_channel_lookup_rate_limited(yt):
    login(yt)
    codes = [yt.post("/api/setup/youtube-channel", json={"input": f"@chan{i:03d}"}).status_code for i in range(14)]
    assert codes[:12] == [200] * 12 and codes[12] == 429


# ---------------------------------------------------------------- Discord one-click install (OAuth2)

@pytest.fixture
def oauth(client, monkeypatch):
    monkeypatch.setenv("DISCORD_APP_ID", APP_ID)
    monkeypatch.setenv("DISCORD_PUBLIC_KEY", "00" * 32)
    monkeypatch.setenv("DISCORD_CLIENT_SECRET", SECRET)
    config.reload()
    seen: dict = {"exchange": [], "guilds": []}
    replies: dict = {"exchange": None, "guilds": None}

    async def fake_exchange(code):
        seen["exchange"].append(code)
        if replies["exchange"]:
            return replies["exchange"]
        return 200, {"access_token": "at_secret_token", "token_type": "Bearer", "scope": "applications.commands guilds",
                     "guild": {"id": GUILD, "name": "Slop Squad"}}

    async def fake_guilds(token):
        seen["guilds"].append(token)
        return replies["guilds"] or (200, [])
    monkeypatch.setattr(discord_oauth, "_exchange", fake_exchange)
    monkeypatch.setattr(discord_oauth, "_my_guilds", fake_guilds)
    client.oauth_seen, client.oauth_replies = seen, replies
    return client


def start_url(client, **body):
    r = client.post("/api/creator/integrations/discord/oauth/start", json=body or None)
    assert r.status_code == 200, r.text
    return r.json()


def callback(client, state, code="the_code_123", guild_id=GUILD, **extra):
    params = {"code": code, "state": state, "guild_id": guild_id, "permissions": "0", **extra}
    return client.get("/api/integrations/discord/oauth/callback", params={k: v for k, v in params.items() if v is not None},
                      follow_redirects=False)


def test_oauth_start_gates(oauth, monkeypatch):
    creator(oauth, "free@example.com", "freebie", plan="free")
    assert oauth.post("/api/creator/integrations/discord/oauth/start").status_code == 403
    creator(oauth, "nopage@example.com", handle=None)
    assert oauth.post("/api/creator/integrations/discord/oauth/start").status_code == 409
    monkeypatch.delenv("DISCORD_CLIENT_SECRET")
    config.reload()
    creator(oauth, "cr@example.com", "slopking")
    r = oauth.post("/api/creator/integrations/discord/oauth/start")
    assert r.status_code == 503 and "link code" in r.json()["detail"]
    assert oauth.get("/api/integrations/discord/info").json()["oauth"] is False


def test_oauth_start_url(oauth):
    creator(oauth)
    assert oauth.get("/api/integrations/discord/info").json()["oauth"] is True
    assert oauth.get("/api/setup").json()["facts"]["discord"]["oauth"] is True
    j = start_url(oauth)
    u = urlsplit(j["url"])
    q = {k: v[0] for k, v in parse_qs(u.query).items()}
    assert f"{u.scheme}://{u.netloc}{u.path}" == "https://discord.com/oauth2/authorize"
    assert q["client_id"] == APP_ID and q["response_type"] == "code" and q["integration_type"] == "0"
    assert q["scope"].split() == ["applications.commands", "guilds"] and "bot" not in q["scope"]
    assert q["redirect_uri"] == "http://testserver/api/integrations/discord/oauth/callback" == j["redirect_uri"]
    assert SECRET not in j["url"]
    uid, exp, nonce, ret = discord_oauth.parse_state(q["state"])
    assert ret == "s" and exp > 0 and nonce


def state_of(client, **body):
    return parse_qs(urlsplit(start_url(client, **body)["url"]).query)["state"][0]


def test_oauth_callback_links_the_guild(oauth, caplog):
    creator(oauth)
    state = state_of(oauth)
    with caplog.at_level(logging.DEBUG):
        r = callback(oauth, state)
    assert r.status_code == 303 and r.headers["location"] == "/start/?discord=linked#community"
    assert r.headers["referrer-policy"] == "no-referrer"
    assert oauth.oauth_seen["exchange"] == ["the_code_123"]
    row = db.one("SELECT * FROM discord_links WHERE guild_id=?", (GUILD,))
    assert row["label"] == "Slop Squad" and row["restrict_channel"] == 0 and row["channel_id"] is None
    st = oauth.get("/api/creator/integrations").json()["discord"]
    assert st["linked"] and st["label"] == "Slop Squad"
    # never logged by the app: the code, the access token, the client secret, the state
    # (the test client's own httpx request log is the "browser" side, so it's left out)
    text = "\n".join(r.getMessage() for r in caplog.records if not r.name.startswith("httpx"))
    for secret in ("the_code_123", "at_secret_token", SECRET, state):
        assert secret not in text
    # single use
    assert callback(oauth, state).headers["location"] == "/start/?discord=expired#community"
    # back to the dashboard when started from there; relinking the same guild keeps it linked
    r = callback(oauth, state_of(oauth, return_to="dashboard"))
    assert r.headers["location"] == "/dashboard.html?discord=linked#integrations"
    assert db.one("SELECT COUNT(*) n FROM discord_links")["n"] == 1


def test_oauth_callback_replaces_old_link_and_clears_code(oauth):
    creator(oauth)
    db.run("INSERT INTO discord_links(guild_id, user_id, created_at) VALUES(?, (SELECT id FROM users WHERE email=?), 0)",
           (OTHER_GUILD, "cr@example.com"))
    assert oauth.post("/api/creator/integrations/discord/link-code").status_code == 200
    assert callback(oauth, state_of(oauth)).headers["location"].startswith("/start/?discord=linked")
    assert [r["guild_id"] for r in db.all_("SELECT guild_id FROM discord_links")] == [GUILD]
    assert oauth.get("/api/creator/integrations").json()["discord"]["code_pending_until"] is None


def test_oauth_callback_refusals(oauth):
    creator(oauth, "first@example.com", "firstone")
    assert callback(oauth, state_of(oauth)).headers["location"].endswith("discord=linked#community")
    creator(oauth, "second@example.com", "secondone")
    # the guild belongs to someone else
    assert "discord=taken" in callback(oauth, state_of(oauth)).headers["location"]
    # pressed Cancel on Discord
    st = state_of(oauth)
    assert "discord=cancelled" in callback(oauth, st, code=None, error="access_denied").headers["location"]
    # tampered / foreign state
    assert "discord=error" in callback(oauth, st[:-2] + "xx").headers["location"]
    assert "discord=error" in callback(oauth, "garbage").headers["location"]
    other_user_state = state_of(oauth)
    login(oauth, "first@example.com")
    assert "discord=error" in callback(oauth, other_user_state).headers["location"]
    # signed out
    oauth.cookies.clear()
    assert "discord=signin" in callback(oauth, other_user_state).headers["location"]
    # Discord refuses the code
    login(oauth, "second@example.com")
    oauth.oauth_replies["exchange"] = (400, {"error": "invalid_grant"})
    assert "discord=expired" in callback(oauth, state_of(oauth)).headers["location"]
    oauth.oauth_replies["exchange"] = (500, {})
    assert "discord=error" in callback(oauth, state_of(oauth)).headers["location"]


def test_oauth_state_expires(oauth, monkeypatch):
    creator(oauth)
    state = state_of(oauth)
    real_now = discord_oauth.now
    monkeypatch.setattr(discord_oauth, "now", lambda: real_now() + discord_oauth.STATE_TTL + 5)
    assert "discord=expired" in callback(oauth, state).headers["location"]
    assert oauth.oauth_seen["exchange"] == []


def test_oauth_guild_fallback_needs_manage_server(oauth):
    creator(oauth)
    no_guild = (200, {"access_token": "at_x", "scope": "applications.commands guilds"})
    oauth.oauth_replies["exchange"] = no_guild
    oauth.oauth_replies["guilds"] = (200, [{"id": GUILD, "name": "Not Mine", "owner": False, "permissions": "1024"}])
    assert "discord=noguild" in callback(oauth, state_of(oauth)).headers["location"]
    assert oauth.oauth_seen["guilds"] == ["at_x"]
    oauth.oauth_replies["guilds"] = (200, [{"id": GUILD, "name": "Mine", "owner": False, "permissions": str(1 << 5)}])
    assert "discord=linked" in callback(oauth, state_of(oauth)).headers["location"]
    assert db.one("SELECT label FROM discord_links")["label"] == "Mine"
    # the claimed guild isn't in the person's list
    db.run("DELETE FROM discord_links")
    assert "discord=noguild" in callback(oauth, state_of(oauth), guild_id=OTHER_GUILD).headers["location"]
    # no guilds scope granted: no fallback
    oauth.oauth_replies["exchange"] = (200, {"access_token": "at_y", "scope": "applications.commands"})
    assert "discord=noguild" in callback(oauth, state_of(oauth)).headers["location"]


def test_oauth_plan_lapsed_between_start_and_callback(oauth):
    creator(oauth)
    state = state_of(oauth)
    set_plan("cr@example.com", "free")
    assert "discord=plan" in callback(oauth, state).headers["location"]


def test_access_log_redacts_oauth_params():
    rec = logging.LogRecord("uvicorn.access", logging.INFO, "", 0, '%s "%s %s"', (
        "127.0.0.1", "GET", "/api/integrations/discord/oauth/callback?code=SECRETCODE&state=1.2.3.s.SIG&guild_id=1"), None)
    main._RedactTokens().filter(rec)
    line = rec.getMessage()
    assert "SECRETCODE" not in line and "SIG" not in line and "guild_id=1" in line
    rec2 = logging.LogRecord("uvicorn.access", logging.INFO, "", 0, "%s", ("/api/auth/verify?token=abc&x=1",), None)
    main._RedactTokens().filter(rec2)
    assert "abc" not in rec2.getMessage()
