"""Community integrations: Discord interactions, YouTube import, paste/CSV, webhook. No real network calls:
Discord's follow-up PATCH and YouTube's API are replaced; moderation is the FakeOpenAI from conftest."""
import itertools
import json
import time
from pathlib import Path

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from conftest import login, set_plan, upload_all, wait_for

from app import community, config, db, discord, integrations, plans, ratelimit, youtube

APP_ID = "123456789012345678"
GUILD = "111111111111111111"
CHANNEL = "222222222222222222"
OTHER_CHANNEL = "222222222222222299"
VIEWER = "333333333333333333"
_ids = itertools.count(900000000000000000)


# ---------------------------------------------------------------- helpers

@pytest.fixture
def dc(client, monkeypatch):
    """Discord configured with a fresh Ed25519 keypair; follow-ups captured instead of sent."""
    key = Ed25519PrivateKey.generate()
    pub = key.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw).hex()
    monkeypatch.setenv("DISCORD_PUBLIC_KEY", pub)
    monkeypatch.setenv("DISCORD_APP_ID", APP_ID)
    config.reload()
    sent: list[dict] = []
    replies: list[int] = []

    async def fake_patch(url, body):
        sent.append({"url": url, "body": body})
        return (replies.pop(0) if replies else 200), {}
    monkeypatch.setattr(discord, "_http_patch", fake_patch)
    client.dc_key, client.dc_sent, client.dc_replies = key, sent, replies
    return client


def signed(client, payload, ts=None, key=None, raw=None, sig=None):
    body = raw if raw is not None else json.dumps(payload).encode()
    ts = str(int(time.time()) if ts is None else ts)
    signature = sig if sig is not None else (key or client.dc_key).sign(ts.encode() + body).hex()
    return client.post("/api/integrations/discord/interactions", content=body,
                       headers={"X-Signature-Ed25519": signature, "X-Signature-Timestamp": ts,
                                "Content-Type": "application/json"})


def cmd(name, options=None, guild=GUILD, channel=CHANNEL, channel_name="general", user=VIEWER, perms="0",
        nick=None, global_name="Cool Viewer", kind=2):
    return {"type": kind, "id": str(next(_ids)), "application_id": APP_ID, "token": "tok_" + "a" * 60,
            "guild_id": guild, "channel_id": channel, "channel": {"id": channel, "name": channel_name},
            "member": {"nick": nick, "permissions": perms,
                       "user": {"id": user, "username": "coolviewer", "global_name": global_name}},
            "data": {"name": name, "options": [{"name": k, "value": v, "type": 3} for k, v in (options or {}).items()]}}


def say(client, name, options=None, **kw):
    r = signed(client, cmd(name, options, **kw))
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["type"] == 4 and j["data"]["flags"] == 64 and j["data"]["allowed_mentions"] == {"parse": []}
    return j["data"]["content"]


def creator(client, email="cr@example.com", handle="slopking", plan="creator", open_box=True):
    login(client, email)
    set_plan(email, plan)
    r = client.put("/api/creator/profile", json={"handle": handle, "display_name": "Slop King", "dropbox_open": open_box})
    assert r.status_code == 200, r.text


def link(client, **kw):
    r = client.post("/api/creator/integrations/discord/link-code")
    assert r.status_code == 200, r.text
    code = r.json()["code"]
    out = say(client, "slop-link", {"code": code, **kw.pop("options", {})}, perms="32", **kw)
    assert out.startswith("Linked"), out
    return code


def comments(source=None):
    sql, args = "SELECT * FROM comments", ()
    if source:
        sql, args = sql + " WHERE source=?", (source,)
    return db.all_(sql + " ORDER BY id", args)


# ---------------------------------------------------------------- Discord: transport

def test_signature_verification_and_ping(dc):
    assert signed(dc, {"type": 1}).json() == {"type": 1}
    # wrong key, tampered body, stale / future timestamp, garbage headers
    other = Ed25519PrivateKey.generate()
    assert signed(dc, {"type": 1}, key=other).status_code == 401
    body = json.dumps({"type": 1}).encode()
    ts = str(int(time.time()))
    good = dc.dc_key.sign(ts.encode() + body).hex()
    assert signed(dc, None, ts=ts, raw=body + b" ", sig=good).status_code == 401
    assert signed(dc, {"type": 1}, ts=int(time.time()) - 400).status_code == 401
    assert signed(dc, {"type": 1}, ts=int(time.time()) + 400).status_code == 401
    assert signed(dc, {"type": 1}, sig="zz").status_code == 401
    r = dc.post("/api/integrations/discord/interactions", json={"type": 1})
    assert r.status_code == 401 and r.json() == {"detail": "invalid request signature"}
    # signed, but for another application
    p = cmd("slop", {"message": "hi"})
    p["application_id"] = "999999999999999999"
    assert signed(dc, p).status_code == 401


def test_bad_signatures_are_rate_limited_and_body_capped(dc):
    for _ in range(30):
        assert dc.post("/api/integrations/discord/interactions", json={"type": 1}).status_code == 401
    assert dc.post("/api/integrations/discord/interactions", json={"type": 1}).status_code == 429
    ratelimit.reset()
    big = {"type": 1, "pad": "x" * (discord.MAX_BODY + 10)}
    assert signed(dc, big).status_code == 413


def test_not_configured(client):
    r = client.post("/api/integrations/discord/interactions", json={"type": 1})
    assert r.status_code == 503
    info = client.get("/api/integrations/discord/info").json()
    assert info["configured"] is False and info["invite_url"] is None


def test_info_and_command_definitions(dc):
    info = dc.get("/api/integrations/discord/info").json()
    assert info["configured"] and info["app_id"] == APP_ID
    assert info["invite_url"] == f"https://discord.com/oauth2/authorize?client_id={APP_ID}&scope=applications.commands"
    assert "bot" not in info["invite_url"].split("scope=")[1]
    names = {c["name"]: c for c in discord.COMMANDS}
    assert set(names) == {"slop", "slop-teaser", "slop-link", "slop-channel", "slop-unlink"}
    for c in discord.COMMANDS:  # Discord's limits
        assert 1 <= len(c["description"]) <= 100, c["name"]
        assert c["contexts"] == [0]
        for o in c.get("options", []):
            assert 1 <= len(o["description"]) <= 100, (c["name"], o["name"])
    for n in ("slop-link", "slop-channel", "slop-unlink"):
        assert names[n]["default_member_permissions"] == "32"  # Manage Server
    assert "default_member_permissions" not in names["slop"]
    d = names["slop"]["description"]
    assert "display name" in d and "✅" in d
    assert names["slop"]["options"][0]["max_length"] == 180


# ---------------------------------------------------------------- Discord: linking

def test_link_code_single_use_and_expiry(dc):
    creator(dc)
    r = dc.post("/api/creator/integrations/discord/link-code")
    assert r.status_code == 200
    code = r.json()["code"]
    assert len(code) == 9 and code[4] == "-" and r.json()["expires_in"] == 600
    assert r.json()["command"] == f"/slop-link code:{code}"
    # hashed at rest
    row = db.one("SELECT * FROM link_codes")
    assert code.replace("-", "") not in json.dumps(dict(row)) and code not in json.dumps(dict(row))
    assert dc.get("/api/creator/integrations").json()["discord"]["code_pending_until"]
    # needs Manage Server
    assert "Manage Server" in say(dc, "slop-link", {"code": code}, perms="0")
    # lower case / spaces are fine; single use
    out = say(dc, "slop-link", {"code": code.lower().replace("-", " ")}, perms="32")
    assert out.startswith("Linked") and "Slop King" in out
    assert "invalid or expired" in say(dc, "slop-link", {"code": code}, perms="32", guild="444444444444444444")
    st = dc.get("/api/creator/integrations").json()["discord"]
    assert st["linked"] and st["guild_id_hint"] == "…" + GUILD[-4:] and st["channel_name"] == "general"
    assert st["code_pending_until"] is None
    # expiry
    r = dc.post("/api/creator/integrations/discord/link-code")
    code2 = r.json()["code"]
    db.run("UPDATE link_codes SET expires_at=? WHERE used_at IS NULL", (int(time.time()) - 1,))
    assert "invalid or expired" in say(dc, "slop-link", {"code": code2}, perms="32")
    # a new code invalidates the previous unused one
    c3 = dc.post("/api/creator/integrations/discord/link-code").json()["code"]
    c4 = dc.post("/api/creator/integrations/discord/link-code").json()["code"]
    assert "invalid or expired" in say(dc, "slop-link", {"code": c3}, perms="32")
    assert say(dc, "slop-link", {"code": c4}, perms="8").startswith("Linked")  # Administrator works too
    assert "doesn't look right" in say(dc, "slop-link", {"code": "abc"}, perms="32")


def test_one_guild_one_creator(dc):
    creator(dc)
    link(dc)
    creator(dc, "cr2@example.com", "otherguy")
    code = dc.post("/api/creator/integrations/discord/link-code").json()["code"]
    assert "already linked to another creator" in say(dc, "slop-link", {"code": code}, perms="32")
    # the refused attempt didn't burn the code: after the server unlinks, it works
    assert say(dc, "slop-unlink", perms="32").startswith("Unlinked")
    assert say(dc, "slop-link", {"code": code}, perms="32").startswith("Linked")
    assert db.one("SELECT u.email FROM discord_links l JOIN users u ON u.id=l.user_id")["email"] == "cr2@example.com"
    # a creator linking a second server moves the link
    code = dc.post("/api/creator/integrations/discord/link-code").json()["code"]
    say(dc, "slop-link", {"code": code}, perms="32", guild="555555555555555555")
    assert [r["guild_id"] for r in db.all_("SELECT guild_id FROM discord_links")] == ["555555555555555555"]
    # unlink needs Manage Server
    assert "Manage Server" in say(dc, "slop-unlink", guild="555555555555555555")


def test_link_requires_paid_plan(dc):
    creator(dc, plan="free")
    r = dc.post("/api/creator/integrations/discord/link-code")
    assert r.status_code == 403 and "needs a pack" in r.json()["detail"]


def test_link_code_needs_profile_and_config(dc, monkeypatch):
    login(dc, "np@example.com")
    set_plan("np@example.com", "pro")
    assert dc.post("/api/creator/integrations/discord/link-code").status_code == 409
    monkeypatch.delenv("DISCORD_PUBLIC_KEY")
    config.reload()
    assert dc.post("/api/creator/integrations/discord/link-code").status_code == 503


# ---------------------------------------------------------------- Discord: /slop

def test_slop_happy_path(dc):
    creator(dc)
    link(dc)
    out = say(dc, "slop", {"message": "  you   will fall off the bridge "}, nick="Mr. Nick 🎮")
    assert out.startswith("Sent for review ✅") and "display name" in out and "✅ badge" in out
    assert "personal info" in out
    rows = comments("discord")
    assert len(rows) == 1
    c = rows[0]
    assert c["text"] == "you will fall off the bridge" and c["status"] == "pending" and c["name"] == "Mr._Nick"
    assert c["author_hash"] and c["ip_hash"] is None
    # the Discord user id is never stored in clear
    for table in ("comments", "discord_links", "author_bans", "ext_seen", "used_challenges"):
        for r in db.all_(f"SELECT * FROM {table}"):
            assert VIEWER not in json.dumps(dict(r)), table
    q = dc.get("/api/creator/comments").json()
    assert q["comments"][0]["source"] == "discord" and q["comments"][0]["can_block"] is True
    assert "author_hash" not in q["comments"][0]
    assert dc.get("/api/creator/comments?source=discord").json()["comments"]
    assert dc.get("/api/creator/comments?source=bogus").status_code == 422
    # global name is used when there's no nickname
    say(dc, "slop", {"message": "second one"}, user="777777777777777777")
    assert comments("discord")[-1]["name"] == "Cool_Viewer"


def test_slop_moderation_flagged_and_unavailable(dc, monkeypatch):
    creator(dc)
    link(dc)
    dc.fake.flag_words = {"badword"}
    assert "can't be posted" in say(dc, "slop", {"message": "this is a badword"})
    assert comments("discord") == []

    def down(texts):
        raise RuntimeError("openai down")
    monkeypatch.setattr(discord.ingest.engine, "moderation_results", down)
    assert "Couldn't check your message" in say(dc, "slop", {"message": "fine text"}, user="888888888888888888")
    assert comments("discord") == []


def test_slop_rate_limits(dc):
    creator(dc)
    link(dc)
    for i in range(3):
        assert say(dc, "slop", {"message": f"msg {i}"}).startswith("Sent")
    assert "Slow down" in say(dc, "slop", {"message": "msg 4"})
    assert len(comments("discord")) == 3
    # another member isn't affected
    assert say(dc, "slop", {"message": "hi"}, user="666666666666666666").startswith("Sent")


def test_slop_limits_closed_box_posts_and_unlinked(dc):
    creator(dc)
    assert "isn't linked" in say(dc, "slop", {"message": "hello"})
    link(dc)
    assert "up to 180" in say(dc, "slop", {"message": "x" * 181})
    assert "Add a message" in say(dc, "slop", {"message": "   "})
    p1 = dc.post("/api/creator/posts", json={"title": "Friday video", "body": "predict"}).json()
    p2 = dc.post("/api/creator/posts", json={"title": "Old one", "body": "", "open": False}).json()
    # autocomplete: open posts only, filtered by what's typed
    p = cmd("slop", kind=4)
    p["data"]["options"] = [{"name": "message", "value": "x", "type": 3},
                            {"name": "post", "value": "fri", "type": 3, "focused": True}]
    r = signed(dc, p).json()
    assert r == {"type": 8, "data": {"choices": [{"name": "Friday video", "value": str(p1["id"])}]}}
    assert say(dc, "slop", {"message": "on a post", "post": str(p1["id"])}).startswith("Sent")
    assert comments("discord")[-1]["post_id"] == p1["id"]
    assert say(dc, "slop", {"message": "typed title", "post": "friday VIDEO"}, user="1234567890123").startswith("Sent")
    assert "closed" in say(dc, "slop", {"message": "late", "post": str(p2["id"])}, user="1234567890124")
    assert "couldn't find" in say(dc, "slop", {"message": "nope", "post": "99999"}, user="1234567890125")
    dc.put("/api/creator/profile", json={"dropbox_open": False})
    assert "drop box is closed" in say(dc, "slop", {"message": "closed?"}, user="1234567890126")


def test_slop_channel_restriction(dc):
    creator(dc)
    link(dc, options={"this_channel_only": True})
    assert "only works in #general" in say(dc, "slop", {"message": "wrong place"}, channel=OTHER_CHANNEL)
    assert say(dc, "slop", {"message": "right place"}).startswith("Sent")
    r = dc.put("/api/creator/integrations/discord", json={"restrict_channel": False, "label": "My server"})
    assert r.status_code == 200 and r.json()["discord"]["label"] == "My server"
    assert say(dc, "slop", {"message": "anywhere now"}, channel=OTHER_CHANNEL,
               user="1234567890127").startswith("Sent")
    # /slop-channel from Discord (managers only)
    assert "Manage Server" in say(dc, "slop-channel", {"where": "here"})
    assert "#memes" in say(dc, "slop-channel", {"where": "here"}, perms="32", channel=OTHER_CHANNEL,
                           channel_name="memes")
    assert dc.get("/api/creator/integrations").json()["discord"]["restrict_channel"] is True
    assert "#memes" in say(dc, "slop", {"message": "x"}, user="1234567890128")
    assert "every channel" in say(dc, "slop-channel", {"where": "anywhere"}, perms="32")


def test_plan_downgrade_pauses_link(dc):
    creator(dc)
    link(dc)
    set_plan("cr@example.com", "free", None)
    assert "paused" in say(dc, "slop", {"message": "hello"})
    set_plan("cr@example.com", "creator", "canceled")  # lapsed subscription = free limits
    assert "paused" in say(dc, "slop", {"message": "hello"})


def test_replayed_interaction_does_nothing(dc):
    creator(dc)
    link(dc)
    p = cmd("slop", {"message": "only once"})
    assert signed(dc, p).json()["data"]["content"].startswith("Sent")
    assert signed(dc, p).json()["data"]["content"] == "Already handled."
    assert len(comments("discord")) == 1


def test_teaser_and_unknown_command(dc):
    creator(dc)
    link(dc)
    assert "no open post" in say(dc, "slop-teaser")
    dc.post("/api/creator/posts", json={"title": "Old_post", "body": "a"})
    dc.post("/api/creator/posts", json={"title": "Big *reveal*", "body": "Guess the boss @everyone"})
    out = say(dc, "slop-teaser")
    assert "Big \\*reveal\\*" in out and "/c/slopking" in out and "Old" not in out and "✅ badge" in out
    assert "know that command" in say(dc, "nope")


def test_deferred_followup_path(dc, monkeypatch):
    creator(dc)
    link(dc)
    monkeypatch.setattr(discord, "DEFER_AFTER", 0.05)
    real_moderate = dc.fake.moderation_results  # viewer comments: engine.moderate_comments reads the full results

    def slow(texts):
        time.sleep(0.3)
        return real_moderate(texts)
    monkeypatch.setattr(discord.ingest.engine, "moderation_results", slow)
    dc.dc_replies.extend([404, 429, 200])  # deferral not processed yet, then rate limited, then fine
    r = signed(dc, cmd("slop", {"message": "slow but steady"}))
    assert r.json() == {"type": 5, "data": {"flags": 64}}
    deadline = time.time() + 10
    while time.time() < deadline and len(dc.dc_sent) < 3:
        time.sleep(0.05)
    assert len(dc.dc_sent) == 3, dc.dc_sent
    last = dc.dc_sent[-1]
    assert last["url"] == f"https://discord.com/api/v10/webhooks/{APP_ID}/tok_{'a' * 60}/messages/@original"
    assert last["body"]["content"].startswith("Sent for review") and last["body"]["allowed_mentions"] == {"parse": []}
    assert len(comments("discord")) == 1

    # a failure while deferred still answers the viewer
    def slow_down(texts):
        time.sleep(0.3)
        raise RuntimeError("moderation down")
    monkeypatch.setattr(discord.ingest.engine, "moderation_results", slow_down)
    dc.dc_sent.clear()
    r = signed(dc, cmd("slop", {"message": "will fail"}, user="1234567890129"))
    assert r.json()["type"] == 5
    deadline = time.time() + 5
    while time.time() < deadline and not dc.dc_sent:
        time.sleep(0.05)
    assert "Couldn't check your message" in dc.dc_sent[0]["body"]["content"]
    assert len(comments("discord")) == 1


def test_followup_gives_up_and_validates_token(dc):
    import asyncio
    dc.dc_replies.extend([400])
    assert asyncio.run(discord.send_followup(APP_ID, "tok_" + "b" * 40, "x")) is False
    assert asyncio.run(discord.send_followup(APP_ID, "../../evil", "x")) is False
    assert asyncio.run(discord.send_followup("abc", "tok_" + "b" * 40, "x")) is False


def test_block_author_and_unlink(dc):
    creator(dc)
    link(dc)
    say(dc, "slop", {"message": "spam 1"})
    say(dc, "slop", {"message": "spam 2"})
    ids = [c["id"] for c in comments("discord")]
    r = dc.post("/api/creator/comments/block", json={"ids": ids[:1]})
    assert r.json() == {"ok": True, "blocked": 1, "rejected": 2}
    assert dc.get("/api/creator/integrations").json()["blocked_authors"] == 1
    ratelimit.reset()
    # blocked people get the same answer, but nothing is stored
    assert say(dc, "slop", {"message": "spam 3"}).startswith("Sent")
    assert len(comments("discord")) == 2
    assert dc.delete("/api/creator/integrations/blocks").json()["removed"] == 1
    assert say(dc, "slop", {"message": "back again"}).startswith("Sent")
    assert len(comments("discord")) == 3
    # dashboard unlink
    assert dc.delete("/api/creator/integrations/discord").json()["unlinked"] == 1
    assert "isn't linked" in say(dc, "slop", {"message": "hello"}, user="1234567890130")
    assert dc.put("/api/creator/integrations/discord", json={"restrict_channel": True}).status_code == 404


# ---------------------------------------------------------------- YouTube

def yt_page(n, start=0, token=None, extra=None, likes=lambda i: i * 10):
    items = [{"id": f"thread{i}", "snippet": {"topLevelComment": {"id": f"c{i}", "snippet": {
        "authorDisplayName": f"@fan{i}", "textOriginal": f"great video {i}", "likeCount": likes(i),
        "authorChannelId": {"value": f"UC{i:022d}"}}}}} for i in range(start, start + n)]
    out = {"items": items + (extra or [])}
    if token:
        out["nextPageToken"] = token
    return out


@pytest.fixture
def yt(client, monkeypatch):
    monkeypatch.setenv("YOUTUBE_API_KEY", "AIzaTESTKEY")
    config.reload()
    calls: list[dict] = []
    pages: list = []

    def fake_get(url, params, headers):
        calls.append({"url": url, "params": dict(params), "headers": dict(headers)})
        return pages.pop(0) if pages else (200, {"items": []})
    monkeypatch.setattr(youtube, "_http_get", fake_get)
    client.yt_calls, client.yt_pages = calls, pages
    return client


def test_video_id_parsing():
    vid = "dQw4w9WgXcQ"
    for raw in (vid, f"https://www.youtube.com/watch?v={vid}&t=10s", f"youtube.com/watch?v={vid}",
                f"https://youtu.be/{vid}?si=abc", f"https://www.youtube.com/shorts/{vid}",
                f"https://m.youtube.com/watch?feature=share&v={vid}", f"https://www.youtube.com/live/{vid}",
                f"https://music.youtube.com/watch?v={vid}"):
        assert youtube.video_id(raw) == vid, raw
    for bad in ("", "hello", "https://evil.com/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/@channel",
                "https://youtu.be/short", "javascript:alert(1)", "x" * 400):
        with pytest.raises(Exception) as e:
            youtube.video_id(bad)
        assert getattr(e.value, "status_code", None) == 422


def test_youtube_import_moderate_dedupe(yt):
    creator(yt)
    yt.fake.flag_words = {"great video 37"}
    long = {"id": "tlong", "snippet": {"topLevelComment": {"id": "clong", "snippet": {
        "authorDisplayName": "@longwinded", "textOriginal": "y" * 300, "authorChannelId": {"value": "UClong"}}}}}
    html = {"id": "thtml", "snippet": {"topLevelComment": {"id": "chtml", "snippet": {
        "authorDisplayName": "@html", "textOriginal": "<b>bold</b> &amp; brave", "authorChannelId": {"value": "UCh"}}}}}
    yt.yt_pages.extend([(200, yt_page(100, 0, "PAGE2", [long])), (200, yt_page(50, 100, None, [html]))])
    r = yt.post("/api/creator/integrations/youtube/import", json={"url": "https://youtu.be/dQw4w9WgXcQ"})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["video_id"] == "dQw4w9WgXcQ" and j["pages"] == 2 and j["fetched"] == 152
    assert j["imported"] == 150 and j["flagged"] == 1 and j["skipped"] == 1 and j["skip_reasons"] == {"too_long": 1}
    # official API only, key in a header (never in the URL / params), relevance order, 100 per page
    c0, c1 = yt.yt_calls
    assert c0["url"] == "https://www.googleapis.com/youtube/v3/commentThreads"
    assert c0["params"]["part"] == "snippet" and c0["params"]["maxResults"] == 100 and c0["params"]["order"] == "relevance"
    assert "key" not in c0["params"] and c0["headers"]["X-goog-api-key"] == "AIzaTESTKEY"
    assert c1["params"]["pageToken"] == "PAGE2"
    rows = comments("youtube")
    assert len(rows) == 150 and rows[0]["name"] == "fan0" and rows[0]["status"] == "pending"
    assert any(r["text"] == "bold & brave" for r in rows)
    assert all("UC" not in (r["author_hash"] or "") for r in rows)
    # re-import: everything is a duplicate (flagged ones too), nothing new
    yt.yt_pages.extend([(200, yt_page(100, 0, "PAGE2", [long])), (200, yt_page(50, 100, None, [html]))])
    j = yt.post("/api/creator/integrations/youtube/import", json={"url": "dQw4w9WgXcQ"}).json()
    assert j["imported"] == 0 and j["duplicates"] == 151 and len(comments("youtube")) == 150
    assert yt.get("/api/creator/integrations").json()["comment_counts_by_source"]["youtube"] == 150


def test_youtube_import_keeps_likes_and_a_reimport_refreshes_them(yt):
    creator(yt)
    odd = [{"id": f"t{k}", "snippet": {"topLevelComment": {"id": f"c{k}", "snippet": {
        "authorDisplayName": f"@odd{k}", "textOriginal": f"odd one {k}", "likeCount": v}}}}
        for k, v in (("none", None), ("text", "lots"), ("neg", -3))]
    yt.yt_pages.append((200, yt_page(3, 0, None, odd)))
    assert yt.post("/api/creator/integrations/youtube/import", json={"url": "dQw4w9WgXcQ"}).json()["imported"] == 6
    got = {c["text"]: c["likes"] for c in yt.get("/api/creator/comments").json()["comments"]}
    assert got == {"great video 0": 0, "great video 1": 10, "great video 2": 20,
                   "odd one none": None, "odd one text": None, "odd one neg": None}
    # a week later the same video has more likes: importing it again adds nothing and refreshes the counts
    yt.yt_pages.append((200, yt_page(3, 0, None, likes=lambda i: 1000 + i)))
    j = yt.post("/api/creator/integrations/youtube/import", json={"url": "dQw4w9WgXcQ"}).json()
    assert j["imported"] == 0 and j["duplicates"] == 3
    got = {c["text"]: c["likes"] for c in yt.get("/api/creator/comments").json()["comments"]}
    assert [got[f"great video {i}"] for i in range(3)] == [1000, 1001, 1002] and got["odd one none"] is None


def test_paste_likes_column(client):
    creator(client, plan="free")
    text = "name,message,likes\nann,you will miss that jump,\"1,204\"\nbob,the boss has a phase 2,\ncat,third,2.5K\n"
    j = client.post("/api/creator/integrations/paste", json={"text": text}).json()
    assert j["imported"] == 3
    got = {c["name"]: c["likes"] for c in client.get("/api/creator/comments").json()["comments"]}
    assert got == {"ann": 1204, "bob": None, "cat": 2500}


def test_youtube_import_cap_and_post(yt):
    creator(yt)
    post = yt.post("/api/creator/posts", json={"title": "Teaser", "body": ""}).json()
    yt.yt_pages.extend([(200, yt_page(100, i * 100, f"P{i}")) for i in range(6)])
    j = yt.post("/api/creator/integrations/youtube/import",
                json={"url": "dQw4w9WgXcQ", "post_id": post["id"]}).json()
    assert j["fetched"] == 500 and j["pages"] == 5 and j["more_available"] is True
    assert {r["post_id"] for r in comments("youtube")} == {post["id"]}
    assert yt.post("/api/creator/integrations/youtube/import",
                   json={"url": "dQw4w9WgXcQ", "post_id": 99999}).status_code == 404
    assert yt.post("/api/creator/integrations/youtube/import",
                   json={"url": "dQw4w9WgXcQ", "max": 501}).status_code == 422


def test_youtube_errors(yt):
    creator(yt)
    url = {"url": "dQw4w9WgXcQ"}

    def err(status, reason):
        return status, {"error": {"code": status, "errors": [{"reason": reason}]}}
    cases = [(err(403, "commentsDisabled"), 422, "turned off"), (err(404, "videoNotFound"), 404, "not found"),
             (err(403, "forbidden"), 403, "private"), (err(400, "invalidParameter"), 422, "Check the link"),
             (err(500, "backendError"), 502, "Try again")]
    for page, status, words in cases:
        yt.yt_pages.append(page)
        r = yt.post("/api/creator/integrations/youtube/import", json=url)
        assert r.status_code == status and words in r.json()["detail"], (page, r.text)
        assert "AIza" not in r.text
    assert yt.post("/api/creator/integrations/youtube/import", json={"url": "not a link"}).status_code == 422
    ratelimit.reset()
    # network failure
    import httpx

    def boom(*a, **k):
        raise httpx.ConnectError("no route to https://www.googleapis.com/?key=AIzaTESTKEY")
    youtube_get = youtube._http_get
    try:
        youtube._http_get = boom
        r = yt.post("/api/creator/integrations/youtube/import", json=url)
        assert r.status_code == 502 and "AIza" not in r.text
    finally:
        youtube._http_get = youtube_get
    # YouTube says the key's quota is gone -> no more calls today
    yt.yt_pages.append(err(403, "quotaExceeded"))
    assert yt.post("/api/creator/integrations/youtube/import", json=url).status_code == 429
    n = len(yt.yt_calls)
    assert yt.post("/api/creator/integrations/youtube/import", json=url).status_code == 429
    assert len(yt.yt_calls) == n
    assert yt.get("/api/creator/integrations").json()["youtube"]["available"] is False


def test_youtube_quota_guard_and_rate_limit(yt, monkeypatch):
    monkeypatch.setenv("YOUTUBE_DAILY_UNITS", "3")
    config.reload()
    creator(yt)
    yt.yt_pages.extend([(200, yt_page(100, 0, "P1")), (200, yt_page(100, 100, "P2")), (200, yt_page(100, 200, "P3")),
                        (200, yt_page(100, 300, "P4"))])
    j = yt.post("/api/creator/integrations/youtube/import", json={"url": "dQw4w9WgXcQ"}).json()
    assert j["pages"] == 3 and j["more_available"] is True and j["imported"] == 300  # stopped at the budget
    assert youtube.units_used() == 3
    r = yt.post("/api/creator/integrations/youtube/import", json={"url": "abcdefghijk"})
    assert r.status_code == 429 and "today's limit" in r.json()["detail"]
    assert len(yt.yt_calls) == 3
    # per-creator import rate limit
    monkeypatch.setitem(ratelimit.LIMITS, "youtube_import_user", (1, 3600))
    ratelimit.reset()
    monkeypatch.setenv("YOUTUBE_DAILY_UNITS", "100")
    config.reload()
    assert yt.post("/api/creator/integrations/youtube/import", json={"url": "abcdefghijk"}).status_code == 200
    assert yt.post("/api/creator/integrations/youtube/import", json={"url": "abcdefghijk"}).status_code == 429


def test_youtube_gating(client, monkeypatch):
    creator(client, plan="free")
    assert client.post("/api/creator/integrations/youtube/import", json={"url": "dQw4w9WgXcQ"}).status_code == 403
    set_plan("cr@example.com", "pro")
    r = client.post("/api/creator/integrations/youtube/import", json={"url": "dQw4w9WgXcQ"})
    assert r.status_code == 503 and "isn't available yet" in r.json()["detail"]


# ---------------------------------------------------------------- paste / CSV

PASTE_CASES = json.loads((Path(__file__).parent / "data" / "paste_cases.json").read_text(encoding="utf-8"))["cases"]


@pytest.mark.parametrize("case", PASTE_CASES, ids=[c["why"][:40] for c in PASTE_CASES])
def test_parse_paste_table(case):
    """The shared table (tests/data/paste_cases.json): the site's paste box preview and the demo read the same."""
    rows, extra = integrations.parse_paste(case["text"], case["format"])
    assert [list(r) for r in rows] == case["rows"] and extra == case.get("extra", 0)


def test_parse_paste_cap():
    rows, extra = integrations.parse_paste("\n".join(f"line {i}" for i in range(520)))
    assert len(rows) == 500 and extra == 20


def test_paste_import_from_a_spreadsheet(client):
    creator(client, plan="free")
    text = "Name\tMessage\nann\tyou will miss that jump\nbob\tthe boss has a phase 2\n"
    j = client.post("/api/creator/integrations/paste", json={"text": text}).json()
    assert j["imported"] == 2 and j["lines"] == 2
    assert [(c["name"], c["text"]) for c in comments("paste")] == [("ann", "you will miss that jump"), ("bob", "the boss has a phase 2")]


def test_paste_import(client):
    creator(client, plan="free")  # paste is on every plan
    client.fake.flag_words = {"nasty"}
    text = "alice: first!\nnasty words\nbob: " + "z" * 200 + "\nlast one"
    r = client.post("/api/creator/integrations/paste", json={"text": text})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["imported"] == 2 and j["flagged"] == 1 and j["skipped"] == 1 and j["lines"] == 4
    rows = comments("paste")
    assert [(c["name"], c["text"]) for c in rows] == [("alice", "first!"), ("viewer", "last one")]
    assert client.get("/api/creator/comments").json()["comments"][0]["source"] == "paste"
    # cap
    j = client.post("/api/creator/integrations/paste", json={"text": "\n".join(f"m{i}" for i in range(505))}).json()
    # 505 lines: 500 processed, and the queue (2 already pending) fills up at the 500 pending cap
    assert j["truncated"] == 5 and j["imported"] == 498
    assert j["skip_reasons"] == {"over_line_cap": 5, "queue_full": 2}
    assert db.one("SELECT COUNT(*) n FROM comments WHERE status='pending'")["n"] == community.PENDING_CAP
    # limits and validation
    assert client.post("/api/creator/integrations/paste", json={"text": "x" * 200_001}).status_code == 422
    assert client.post("/api/creator/integrations/paste", json={"text": "\n \n"}).status_code == 422
    assert client.post("/api/creator/integrations/paste", json={"text": "hi", "format": "xml"}).status_code == 422
    assert client.post("/api/creator/integrations/paste", json={"text": "hi", "post_id": 424242}).status_code == 404


def test_paste_game_talk_is_queued_with_a_note_and_threats_are_flagged(client):
    """Imports (paste, webhook, Discord, YouTube) share ingest.add: game talk that only trips OpenAI's violence
    category at a low score is queued with a note; threats and other categories are counted as flagged."""
    from test_community import GAME_TALK
    creator(client)
    client.fake.mod_results.update(GAME_TALK)
    r = client.post("/api/creator/integrations/paste", json={"text": "ann: more canyon fights please\n"
                                                                     "bob: i will find you irl\ncid: kill him already\n"
                                                                     "dee: beat him up after school\neve: gg"})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["imported"] == 2 and j["flagged"] == 3
    rows = comments("paste")
    assert [(c["name"], c["mod_note"]) for c in rows] == [("ann", "flagged: violence (gaming?)"), ("eve", None)]
    listed = {c["name"]: c for c in client.get("/api/creator/comments").json()["comments"]}
    assert listed["ann"]["mod_note"] == "flagged: violence (gaming?)" and listed["ann"]["status"] == "pending"


def test_paste_moderation_fails_closed(client, monkeypatch):
    creator(client)

    def down(texts):
        raise RuntimeError("down")
    monkeypatch.setattr(integrations.ingest.engine, "moderation_results", down)
    r = client.post("/api/creator/integrations/paste", json={"text": "hello\nworld"})
    assert r.status_code == 503 and comments() == []


def test_paste_rate_limit_and_auth(client, monkeypatch):
    r = client.post("/api/creator/integrations/paste", json={"text": "hi"})
    assert r.status_code == 401
    creator(client)
    monkeypatch.setitem(ratelimit.LIMITS, "paste_user", (2, 3600))
    for _ in range(2):
        assert client.post("/api/creator/integrations/paste", json={"text": "hi"}).status_code == 200
    assert client.post("/api/creator/integrations/paste", json={"text": "hi"}).status_code == 429
    # CSRF rules still apply to creator endpoints
    r = client.post("/api/creator/integrations/paste", json={"text": "hi"}, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403


# ---------------------------------------------------------------- webhook

def make_webhook(client):
    r = client.post("/api/creator/integrations/webhook")
    assert r.status_code == 201, r.text
    j = r.json()
    assert j["url"] == f"http://testserver/api/integrations/webhook/{j['token']}" and j["active"]
    return j["token"], "/api/integrations/webhook/" + j["token"]


def test_webhook_flow(client):
    creator(client)
    token, path = make_webhook(client)
    # stored hashed only
    row = db.one("SELECT * FROM webhook_tokens")
    assert token not in json.dumps(dict(row)) and row["hint"] == token[-4:]
    st = client.get("/api/creator/integrations").json()["webhook"]
    assert st["active"] and "token" not in st and "url" not in st
    client.cookies.clear()  # no session needed: the secret URL is the auth
    r = client.post(path, json={"name": "zapier fan", "text": "from a form"})
    assert r.status_code == 200 and r.json()["imported"] == 1
    r = client.post(path, json=[{"name": "a", "text": "one", "id": "row-1"}, {"text": "two", "id": "row-2"},
                                {"name": "c", "message": "three"}])
    assert r.json()["imported"] == 3
    r = client.post(path, json=[{"text": "one again", "id": "row-1"}])  # retried automation step
    assert r.json()["duplicates"] == 1 and r.json()["imported"] == 0
    rows = comments("webhook")
    assert [c["name"] for c in rows] == ["zapier_fan", "a", "viewer", "c"]
    # browsers posting from other sites are fine (server-to-server endpoint, no cookies involved)
    assert client.post(path, json={"text": "cross"}, headers={"Origin": "https://hooks.zapier.com"}).status_code == 200
    # validation
    assert client.post(path, json=[{"text": f"m{i}"} for i in range(51)]).status_code == 413
    assert client.post(path, content=b"x" * (65 * 1024), headers={"Content-Type": "application/json"}).status_code == 413
    assert client.post(path, json={"name": "no text"}).status_code == 422
    assert client.post(path, json={"text": "hi", "post_id": "1"}).status_code == 422
    assert client.post(path, json={"text": "hi", "post_id": 999}).status_code == 404
    assert client.post(path, json=[]).status_code == 422
    assert client.post(path, content=b"not json", headers={"Content-Type": "application/json"}).status_code == 422
    assert client.post(path, json=[1, 2]).status_code == 422


def test_webhook_rotation_revoke_and_bad_tokens(client):
    creator(client)
    token, path = make_webhook(client)
    token2, path2 = make_webhook(client)  # rotate
    assert token2 != token
    assert client.post(path, json={"text": "old"}).status_code == 404
    assert client.post(path2, json={"text": "new"}).status_code == 200
    assert client.delete("/api/creator/integrations/webhook").json()["revoked"] is True
    assert client.post(path2, json={"text": "gone"}).status_code == 404
    assert client.get("/api/creator/integrations").json()["webhook"] == {"active": False}
    r = client.post("/api/integrations/webhook/not-a-token", json={"text": "x"})
    assert r.status_code == 404 and r.json() == {"detail": "Unknown webhook."}
    for _ in range(20):
        client.post("/api/integrations/webhook/slopwh_" + "x" * 40, json={"text": "x"})
    assert client.post("/api/integrations/webhook/slopwh_" + "y" * 40, json={"text": "x"}).status_code == 429


def test_webhook_gating_closed_box_and_limits(client, monkeypatch):
    creator(client, plan="free")
    assert client.post("/api/creator/integrations/webhook").status_code == 403
    set_plan("cr@example.com", "pro")
    token, path = make_webhook(client)
    set_plan("cr@example.com", "free")  # downgraded: the URL stops accepting
    assert client.post(path, json={"text": "x"}).status_code == 403
    set_plan("cr@example.com", "pro")
    client.put("/api/creator/profile", json={"dropbox_open": False})
    assert client.post(path, json={"text": "x"}).status_code == 403
    client.put("/api/creator/profile", json={"dropbox_open": True})
    post = client.post("/api/creator/posts", json={"title": "Closed", "body": "", "open": False}).json()
    assert client.post(path, json={"text": "x", "post_id": post["id"]}).status_code == 403
    client.fake.flag_words = {"slur"}
    assert client.post(path, json={"text": "a slur"}).json()["flagged"] == 1
    monkeypatch.setitem(ratelimit.LIMITS, "webhook_user", (1, 3600))
    ratelimit.reset()
    assert client.post(path, json={"text": "ok"}).status_code == 200
    assert client.post(path, json={"text": "too many"}).status_code == 429


def test_webhook_moderation_fails_closed(client, monkeypatch):
    creator(client)
    token, path = make_webhook(client)

    def down(texts):
        raise RuntimeError("down")
    monkeypatch.setattr(integrations.ingest.engine, "moderation_results", down)
    assert client.post(path, json={"text": "hello"}).status_code == 503
    assert comments("webhook") == []


def test_webhook_token_redacted_from_access_log():
    from app import main
    line = main._TOKEN_QS.sub(r"\1REDACTED", 'POST /api/integrations/webhook/slopwh_abcDEF123_-xyz HTTP/1.1')
    assert line == "POST /api/integrations/webhook/REDACTED HTTP/1.1"
    assert main._TOKEN_QS.sub(r"\1REDACTED", "/api/auth/verify?token=abc&x=1") == "/api/auth/verify?token=REDACTED&x=1"


# ---------------------------------------------------------------- plans, queue, chat.json

def test_plan_gating_catalog_and_status(client):
    cat = client.get("/api/plans").json()
    assert cat["plans"][0]["integrations"] == ["dropbox", "paste"]
    assert cat["pack_limits"]["integrations"] == list(plans.INTEGRATIONS)
    creator(client, plan="free")
    st = client.get("/api/creator/integrations").json()
    assert st["allowed"] == {"dropbox": True, "discord": False, "youtube": False, "paste": True, "webhook": False}
    set_plan("cr@example.com", "creator")
    assert all(client.get("/api/creator/integrations").json()["allowed"].values())
    client.cookies.clear()
    assert client.get("/api/creator/integrations").status_code == 401


def test_dropbox_comments_have_source(client):
    from test_community import comment
    creator(client)
    client.cookies.clear()
    assert comment(client).status_code == 201
    login(client, "cr@example.com")
    c = client.get("/api/creator/comments").json()["comments"][0]
    assert c["source"] == "dropbox" and c["can_block"] is False


def test_tag_sources_unit():
    chat = {"crowd": [{"name": "a", "role": "real"}, {"name": "b", "role": "viewer"}, {"name": "r", "role": "real"}],
            "messages": [{"user": "a", "kind": "real"}, {"user": "b", "kind": "ai"}, {"user": "r", "kind": "real"}]}
    community.tag_sources(chat, [{"name": "a", "text": "x", "source": "discord"},
                                 {"name": "r", "text": "y", "source": "replay"}])
    assert chat["crowd"][0]["source"] == "discord" and "source" not in chat["crowd"][1]
    assert chat["crowd"][2]["source"] == "replay"
    assert chat["messages"][0]["source"] == "discord" and "source" not in chat["messages"][1]


def test_sources_reach_chat_json(client, tmp_path):
    creator(client)
    client.post("/api/creator/integrations/paste", json={"text": "pastefan: you will fall off the bridge"})
    token, path = make_webhook(client)
    client.post(path, json={"name": "hookfan", "text": "W streamer"})
    ids = [c["id"] for c in client.get("/api/creator/comments").json()["comments"]]
    client.post("/api/creator/comments/decide", json={"ids": ids, "action": "approve"})
    job = client.post("/api/jobs", json={"duration_s": 30, "interval": 4, "real": {"source": "unused"}}).json()
    upload_all(client, job, tmp_path)
    client.post(f"/api/jobs/{job['id']}/start")
    j = wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))
    assert j["state"] == "done", j
    chat = client.get(f"/api/jobs/{job['id']}/chat.json").json()
    crowd = {u["name"]: u for u in chat["crowd"] if u["role"] == "real"}
    assert crowd["pastefan"]["source"] == "paste" and crowd["hookfan"]["source"] == "webhook"
    assert {m["source"] for m in chat["messages"] if m["kind"] == "real"} == {"paste", "webhook"}


def test_retention_janitor(client):
    creator(client)
    client.post("/api/creator/integrations/paste", json={"text": "hi"})
    t = int(time.time())
    with db.tx() as c:
        c.execute("INSERT INTO link_codes(code_hash, user_id, kind, created_at, expires_at) VALUES('x',1,'discord',?,?)",
                  (t - 3 * 86400, t - 2 * 86400))
        c.execute("INSERT INTO ext_seen(user_id, h, created_at) VALUES(1, 'old', ?)", (t - 400 * 86400,))
        c.execute("INSERT INTO youtube_quota(day, units) VALUES('2000-01-01', 5)")
        c.execute("UPDATE comments SET author_hash='abc', status='approved', created_at=?", (t - 31 * 86400,))
        integrations.janitor(c, t)
    assert db.one("SELECT COUNT(*) n FROM link_codes")["n"] == 0
    assert db.one("SELECT COUNT(*) n FROM ext_seen")["n"] == 0
    assert db.one("SELECT COUNT(*) n FROM youtube_quota")["n"] == 0
    assert db.one("SELECT author_hash FROM comments")["author_hash"] is None


def test_youtube_comments_purged_after_30_days():
    """YouTube API data isn't kept past 30 days; other sources keep their normal retention."""
    import time
    from app import db, integrations
    now = int(time.time())
    with db.tx() as c:
        uid = c.execute("INSERT INTO users(email, created_at) VALUES('yt-retention@example.com', ?)", (now,)).lastrowid
        for src in ("youtube", "dropbox"):
            c.execute("INSERT INTO comments(user_id, name, text, status, source, created_at) VALUES(?,?,?,?,?,?)",
                      (uid, "v", f"old {src}", "approved", src, now - 31 * 86400))
        integrations.janitor(c, now)
        left = [r[0] for r in c.execute("SELECT source FROM comments WHERE user_id=?", (uid,))]
    assert left == ["dropbox"]


# ---------- rebuild crew fixes (2026-11-08) ----------

def test_tag_sources_replay_viewer_sharing_a_queued_authors_name():
    """A Premiere replay viewer called mod_dave and a pasted comment by mod_dave: each line keeps its own source
    (matched on name + text, then on time), not whichever one the name happened to meet first."""
    real = [{"name": "mod_dave", "text": "hi", "source": "paste"},
            {"name": "mod_dave", "text": "gg", "source": "paste"},
            {"name": "mod_dave", "text": "what a clutch", "t": 12.0, "source": "replay"},
            {"name": "mod_dave", "text": "gg", "t": 30.0, "source": "replay"}]
    chat = {"crowd": [{"name": "mod_dave", "role": "real"}],
            "messages": [{"user": "mod_dave", "text": "hi", "kind": "real", "t": 5.1},
                         {"user": "mod_dave", "text": "what a clutch", "kind": "real", "t": 12.0},
                         {"user": "mod_dave", "text": "gg", "kind": "real", "t": 30.4},   # the replay's gg (its time)
                         {"user": "mod_dave", "text": "gg", "kind": "real", "t": 8.0}]}   # the pasted gg
    community.tag_sources(chat, real)
    assert [m["source"] for m in chat["messages"]] == ["paste", "replay", "replay", "paste"]
    assert chat["crowd"][0]["source"] in ("paste", "replay")
    # the replay first in the list (the old name-only map took the first one it met for every line)
    chat2 = {"crowd": [], "messages": [{"user": "mod_dave", "text": "hi", "kind": "real", "t": 40.0}]}
    community.tag_sources(chat2, list(reversed(real)))
    assert chat2["messages"][0]["source"] == "paste"


def test_paste_twice_imports_once(client):
    creator(client, plan="free")
    text = "fan1: you will fall off the bridge\nfan2: W\nfan2: W"  # the same line twice in one paste counts once
    j = client.post("/api/creator/integrations/paste", json={"text": text}).json()
    assert j["imported"] == 2 and j["duplicates"] == 1
    j = client.post("/api/creator/integrations/paste", json={"text": text.upper().replace("FAN", "fan")}).json()
    assert j["imported"] == 0 and j["duplicates"] == 3  # case doesn't make it new
    j = client.post("/api/creator/integrations/paste", json={"text": "fan1: W\nfan3: W"}).json()
    assert j["imported"] == 2 and j["duplicates"] == 0  # same words from someone else are a new comment
    assert len(comments("paste")) == 4
    # outside the window it's a new comment again
    from app import db as _db
    _db.run("UPDATE comments SET created_at=created_at-? WHERE source='paste'", (31 * 86400,))
    assert client.post("/api/creator/integrations/paste", json={"text": "fan2: W"}).json()["imported"] == 1


def test_discord_followup_never_calls_out_outside_production(monkeypatch, caplog):
    """The real _http_patch (not the tests' fake): a dev/test server, or one with no Discord app configured, logs
    the follow-up instead of calling discord.com."""
    import asyncio
    import httpx as _httpx

    def boom(*a, **k):
        raise AssertionError("tried to reach discord.com")
    monkeypatch.setattr(_httpx, "AsyncClient", boom)
    for env, app_id in (("dev", APP_ID), ("test", APP_ID), ("production", "")):
        monkeypatch.setenv("APP_ENV", env)
        monkeypatch.setenv("DISCORD_APP_ID", app_id)
        config.reload()
        assert not discord.outbound_allowed()
        with caplog.at_level("INFO", logger="slopchat.discord"):
            ok = asyncio.run(discord.send_followup(APP_ID, "tok_" + "a" * 60, "your comment is in the queue"))
        assert ok and "NOT sent" in caplog.text and "tok_" not in caplog.text
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("DISCORD_APP_ID", APP_ID)
    config.reload()
    assert discord.outbound_allowed()
