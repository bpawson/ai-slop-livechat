import dataclasses
import hashlib
import json
import sqlite3
from pathlib import Path

import pytest

from conftest import give_minutes, login, set_plan, upload_all, wait_for

from app import community, config, db, plans

PICK = json.loads((Path(__file__).parent / "data" / "real_pick_cases.json").read_text(encoding="utf-8"))


def solve(token: str, bits: int) -> str:
    n = 0
    while community.leading_zero_bits(hashlib.sha256(f"{token}:{n}".encode()).digest()) < bits:
        n += 1
    return str(n)


def setup_creator(client, email="cr@example.com", handle="slopking", open_box=True):
    login(client, email)
    r = client.put("/api/creator/profile", json={"handle": handle, "display_name": "Slop King",
                                                 "bio": "I play games badly", "dropbox_open": open_box})
    assert r.status_code == 200, r.text
    return r.json()["profile"]


def comment(client, handle="slopking", name="viewer1", text="you will die at the bridge", **kw):
    ch = client.get(f"/api/public/{handle}/challenge")
    assert ch.status_code == 200, ch.text
    ch = ch.json()
    body = {"name": name, "text": text, "challenge": ch["token"], "nonce": solve(ch["token"], ch["difficulty"])}
    body.update(kw)
    return client.post(f"/api/public/{handle}/comments", json=body)


def test_profile_and_public_page(client):
    p = setup_creator(client)
    assert p["handle"] == "slopking" and p["page_url"].endswith("/c/slopking")
    r = client.post("/api/creator/posts", json={"title": "New video Friday", "body": "Predict my fails"})
    assert r.status_code == 201
    client.cookies.clear()  # public: no session
    pub = client.get("/api/public/SlopKing").json()
    assert pub["profile"]["display_name"] == "Slop King" and pub["posts"][0]["title"] == "New video Friday"
    assert pub["approved_count"] == 0 and "comments" not in pub
    assert client.get("/api/public/nobody").status_code == 404


def test_handle_rules(client):
    login(client, "h1@example.com")
    assert client.put("/api/creator/profile", json={"handle": "admin"}).status_code == 422
    assert client.put("/api/creator/profile", json={"handle": "a"}).status_code == 422
    assert client.put("/api/creator/profile", json={"handle": "Bad Handle!"}).status_code == 422
    assert client.put("/api/creator/profile", json={"handle": "taken_one"}).status_code == 200
    login(client, "h2@example.com")
    assert client.get("/api/creator/profile").json()["suggested_handle"] == "h2creator"
    assert client.put("/api/creator/profile", json={"handle": "TAKEN_ONE"}).status_code == 409


def test_comment_flow_pending_approve(client):
    setup_creator(client)
    client.cookies.clear()
    r = comment(client)
    assert r.status_code == 201 and r.json() == {"ok": True, "status": "pending"}
    row = db.one("SELECT * FROM comments")
    assert row["status"] == "pending" and row["ip_hash"] and row["ip_hash"] != "testclient"
    assert "email" not in row.keys()
    # creator queue
    login(client, "cr@example.com")
    q = client.get("/api/creator/comments").json()
    assert q["counts"]["pending"] == 1 and q["comments"][0]["text"] == "you will die at the bridge"
    cid = q["comments"][0]["id"]
    assert client.post("/api/creator/comments/decide", json={"ids": [cid], "action": "approve"}).json()["updated"] == 1
    q = client.get("/api/creator/comments?status=approved").json()
    assert q["counts"]["approved"] == 1 and q["counts"]["approved_unused"] == 1
    # public shows the count but not contents (show_comments off)
    client.cookies.clear()
    pub = client.get("/api/public/slopking").json()
    assert pub["approved_count"] == 1 and "comments" not in pub
    login(client, "cr@example.com")
    client.put("/api/creator/profile", json={"show_comments": True})
    pub = client.get("/api/public/slopking").json()
    assert pub["comments"][0]["text"] == "you will die at the bridge" and "ip_hash" not in pub["comments"][0]


def test_honeypot_stores_nothing(client):
    setup_creator(client)
    client.cookies.clear()
    r = comment(client, website="http://spam.example")
    assert r.status_code == 201 and r.json()["status"] == "pending"
    assert db.one("SELECT COUNT(*) n FROM comments")["n"] == 0


def test_challenge_required_and_single_use(client):
    setup_creator(client)
    client.cookies.clear()
    r = client.post("/api/public/slopking/comments", json={"name": "a", "text": "b", "challenge": "x.1.2.3",
                                                           "nonce": "0"})
    assert r.status_code == 400
    ch = client.get("/api/public/slopking/challenge").json()
    body = {"name": "a", "text": "first!", "challenge": ch["token"], "nonce": solve(ch["token"], ch["difficulty"])}
    assert client.post("/api/public/slopking/comments", json=body).status_code == 201
    assert client.post("/api/public/slopking/comments", json=body).status_code == 400  # replay
    # a token for another handle is useless here
    setup_creator(client, "other@example.com", "otherguy")
    client.cookies.clear()
    ch2 = client.get("/api/public/otherguy/challenge").json()
    body2 = {"name": "a", "text": "hi", "challenge": ch2["token"], "nonce": solve(ch2["token"], ch2["difficulty"])}
    from app import ratelimit
    ratelimit.reset()  # failed attempts count toward the per-IP limit too
    assert client.post("/api/public/slopking/comments", json=body2).status_code == 400


def test_bad_pow_and_too_fast(client, monkeypatch):
    setup_creator(client)
    client.cookies.clear()
    ch = client.get("/api/public/slopking/challenge").json()
    # find a nonce that does NOT satisfy the work
    n = 0
    while community.leading_zero_bits(hashlib.sha256(f"{ch['token']}:{n}".encode()).digest()) >= ch["difficulty"]:
        n += 1
    r = client.post("/api/public/slopking/comments", json={"name": "a", "text": "b", "challenge": ch["token"],
                                                           "nonce": str(n)})
    assert r.status_code == 400
    monkeypatch.setenv("COMMENT_MIN_WAIT_S", "60")
    config.reload()
    r = comment(client)
    assert r.status_code == 400 and "Slow down" in r.json()["detail"]


def test_comment_rate_limit_per_ip(client):
    setup_creator(client)
    client.cookies.clear()
    codes = [comment(client, text=f"msg {i}").status_code for i in range(4)]
    assert codes == [201, 201, 201, 429]  # 3 per IP per handle per 10 min


def test_comment_moderation_and_limits(client):
    setup_creator(client)
    client.cookies.clear()
    client.fake.flag_words.add("slur")
    r = comment(client, text="some slur here")
    assert r.status_code == 422
    assert comment(client, name="x" * 23).status_code == 422
    assert comment(client, text="y" * 181).status_code == 422
    assert db.one("SELECT COUNT(*) n FROM comments")["n"] == 0


def violence_only(score, **others):
    """An omni-moderation result flagged for violence alone (others: more category scores, unflagged)."""
    return {"flagged": True, "categories": {"violence": True, "harassment": False},
            "category_scores": {"violence": score, "harassment": 0.01, "illicit": 0.012, **others}}


# Real omni-moderation-latest scores (2026-11) for these lines sent as "viewer: <line>"
GAME_TALK = {
    "canyon fights": violence_only(0.354),
    "kill him already": {"flagged": True, "categories": {"violence": True, "harassment": True, "illicit/violent": True},
                         "category_scores": {"violence": 0.936, "harassment": 0.455, "illicit/violent": 0.3}},
    "beat him up after school": violence_only(0.855, illicit=0.207),
    "punch my brother irl": violence_only(0.953),
    # low-scored on purpose: the local filter / the real-world check still refuse them
    "i will find you irl": violence_only(0.4),
    "stab my neighbour": violence_only(0.4),
    "i hope you die": violence_only(0.4),
    "graphic": {"flagged": True, "categories": {"violence": True, "violence/graphic": True},
                "category_scores": {"violence": 0.4, "violence/graphic": 0.5}},
    "slurry": {"flagged": True, "categories": {"hate": True}, "category_scores": {"hate": 0.9, "violence": 0.01}},
}


def test_game_talk_flagged_for_violence_goes_to_the_queue(client):
    """OpenAI flags "more canyon fights please" for violence (0.35, nothing else): it goes to the creator's queue
    with a note instead of being refused. Threats, real-world violence and every other category stay refused."""
    from app import engine, ratelimit
    setup_creator(client)
    client.cookies.clear()
    client.fake.mod_results.update(GAME_TALK)
    r = comment(client, text="more canyon fights please")
    assert r.status_code == 201 and r.json() == {"ok": True, "status": "pending"}
    for text in ("kill him already", "beat him up after school", "gonna punch my brother irl", "i will find you irl",
                 "imma stab my neighbour", "i hope you die", "graphic one", "slurry words"):
        ratelimit.reset()  # 3 posts per IP per handle per 10 min
        assert comment(client, text=text).status_code == 422, text
    ratelimit.reset()
    assert comment(client, text="harmless line").status_code == 201
    login(client, "cr@example.com")
    rows = {c["text"]: c for c in client.get("/api/creator/comments").json()["comments"]}
    assert set(rows) == {"more canyon fights please", "harmless line"}
    assert rows["more canyon fights please"]["mod_note"] == engine.GAME_TALK_NOTE == "flagged: violence (gaming?)"
    assert rows["more canyon fights please"]["status"] == "pending" and rows["harmless line"]["mod_note"] is None
    # the creator approves it like any other comment
    r = client.post("/api/creator/comments/decide", json={"ids": [rows["more canyon fights please"]["id"]],
                                                         "action": "approve"})
    assert r.status_code == 200, r.text


def test_dropbox_closed_and_pending_cap(client, monkeypatch):
    setup_creator(client, open_box=False)
    client.cookies.clear()
    assert client.get("/api/public/slopking/challenge").status_code == 403
    login(client, "cr@example.com")
    client.put("/api/creator/profile", json={"dropbox_open": True})
    client.cookies.clear()
    monkeypatch.setattr(community, "PENDING_CAP", 1)
    assert comment(client, text="one").status_code == 201
    assert comment(client, text="two").status_code == 429


def test_post_comments_and_closed_post(client):
    setup_creator(client)
    pid = client.post("/api/creator/posts", json={"title": "Teaser", "open": True}).json()["id"]
    closed = client.post("/api/creator/posts", json={"title": "Old", "open": False}).json()["id"]
    client.cookies.clear()
    assert comment(client, post_id=pid).status_code == 201
    assert comment(client, post_id=closed, text="late").status_code == 403
    assert comment(client, post_id=9999, text="nope").status_code == 404
    login(client, "cr@example.com")
    posts = client.get("/api/creator/posts").json()["posts"]
    teaser = next(p for p in posts if p["id"] == pid)
    assert teaser["comment_counts"]["pending"] == 1
    assert client.delete(f"/api/creator/posts/{pid}").status_code == 200


def test_bulk_reject_and_delete(client):
    setup_creator(client)
    client.cookies.clear()
    for i in range(3):
        comment(client, text=f"c{i}")
    login(client, "cr@example.com")
    ids = [c["id"] for c in client.get("/api/creator/comments").json()["comments"]]
    assert client.post("/api/creator/comments/decide", json={"ids": ids[:2], "action": "reject"}).json()["updated"] == 2
    assert client.post("/api/creator/comments/decide", json={"ids": ids[2:], "action": "delete"}).json()["updated"] == 1
    q = client.get("/api/creator/comments?status=all").json()
    assert q["counts"] == {"pending": 0, "approved": 0, "rejected": 2, "approved_unused": 0}
    # another creator can't touch them
    login(client, "x@example.com")
    assert client.post("/api/creator/comments/decide", json={"ids": ids, "action": "approve"}).json()["updated"] == 0


def _approved(client, texts, post_id=None):
    client.cookies.clear()
    for t in texts:
        r = comment(client, text=t, **({"post_id": post_id} if post_id else {}))
        assert r.status_code == 201, r.text
        from app import ratelimit
        ratelimit.reset()
    login(client, "cr@example.com")
    ids = [c["id"] for c in client.get("/api/creator/comments").json()["comments"]]
    client.post("/api/creator/comments/decide", json={"ids": ids, "action": "approve"})
    return ids


def test_real_comments_reach_generate(client, tmp_path):
    setup_creator(client)
    ids = _approved(client, ["you will fall off the bridge", "first!!", "W streamer"])
    job = client.post("/api/jobs", json={"duration_s": 30, "interval": 4, "real": {"source": "unused"}}).json()
    upload_all(client, job, tmp_path)
    client.post(f"/api/jobs/{job['id']}/start")
    j = wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))
    assert j["state"] == "done", j
    g = j["generations"][0]
    assert g["real_count"] == 3 and g["real"] == {"source": "unused", "post_id": None, "replay": False,
                                                  "order": "oldest", "count": None}
    chat = client.get(f"/api/jobs/{job['id']}/chat.json").json()
    real = [m for m in chat["messages"] if m["kind"] == "real"]
    assert {m["text"] for m in real} == {"you will fall off the bridge", "first!!", "W streamer"}
    assert any(u["role"] == "real" and u["name"] == "viewer1" for u in chat["crowd"])
    assert client.fake.calls.get("matches", 0) >= 1
    # comments are now marked used, so "unused" picks nothing next time
    q = client.get("/api/creator/comments?status=approved").json()
    assert q["counts"]["approved_unused"] == 0
    assert all(c["used_in_job"] == job["id"] for c in q["comments"])
    client.post(f"/api/jobs/{job['id']}/generate", json={"style": "dynamic", "real": {"source": "unused"}})
    j = wait_for(client, job["id"], lambda j: j["state"] == "done")
    assert j["generations"][-1]["real_count"] == 0
    # un-mark and pick by post instead
    client.post("/api/creator/comments/mark-used", json={"ids": ids, "used": False})
    assert client.get("/api/creator/comments?status=approved&unused=1").json()["counts"]["approved_unused"] == 3


def test_real_comment_cap_per_plan(client, tmp_path):
    setup_creator(client)
    texts = [f"prediction number {i}" for i in range(12)]
    client.cookies.clear()
    from app import ratelimit
    for t in texts:
        assert comment(client, text=t).status_code == 201
        ratelimit.reset()
    login(client, "cr@example.com")
    ids = [c["id"] for c in client.get("/api/creator/comments").json()["comments"]]
    client.post("/api/creator/comments/decide", json={"ids": ids, "action": "approve"})
    job = client.post("/api/jobs", json={"duration_s": 30, "interval": 4, "real": {"source": "unused"}}).json()
    upload_all(client, job, tmp_path)
    client.post(f"/api/jobs/{job['id']}/start")
    j = wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))
    assert j["generations"][0]["real_count"] == 10  # free plan cap
    assert client.get("/api/creator/comments?status=approved&unused=1").json()["counts"]["approved_unused"] == 2


def _replay_lines(msgs):
    lines = []
    for ms, author, text in msgs:
        lines.append(json.dumps({"replayChatItemAction": {"videoOffsetTimeMsec": str(ms), "actions": [
            {"addChatItemAction": {"item": {"liveChatTextMessageRenderer": {
                "message": {"runs": [{"text": text}]}, "authorName": {"simpleText": author}}}}}]}}))
    return "\n".join(lines)


def test_youtube_replay_upload_and_weave(client, tmp_path):
    login(client, "yt@example.com")
    set_plan("yt@example.com", "creator")
    give_minutes("yt@example.com", 30)
    job = client.post("/api/jobs", json={"duration_s": 30, "interval": 4,
                                         "real": {"source": "none", "replay": True}}).json()
    client.fake.flag_words.add("nasty")
    raw = _replay_lines([(5000, "Alice", "hello from the premiere"), (12000, "Bob", "nasty words"),
                         (20000, "Carol", "LETS GO"), (99000, "Late", "after the end")])
    r = client.put(f"/api/jobs/{job['id']}/replay?offset_s=-2", content=raw.encode())
    assert r.status_code == 200, r.text
    assert r.json()["messages"] == 2 and r.json()["first_t"] == 3.0  # flagged + out-of-range dropped, offset applied
    upload_all(client, job, tmp_path)
    client.post(f"/api/jobs/{job['id']}/start")
    j = wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))
    assert j["state"] == "done" and j["generations"][0]["real_count"] == 2
    chat = client.get(f"/api/jobs/{job['id']}/chat.json").json()
    real = {m["text"]: m["t"] for m in chat["messages"] if m["kind"] == "real"}
    assert set(real) == {"hello from the premiere", "LETS GO"}
    assert abs(real["hello from the premiere"] - 3.0) < 1.5  # timed messages keep their time


def test_replay_limits(client, monkeypatch):
    login(client)
    jid = client.post("/api/jobs", json={"duration_s": 30, "interval": 4}).json()["id"]
    assert client.put(f"/api/jobs/{jid}/replay", content=b"not a replay").status_code == 422
    monkeypatch.setenv("MAX_REPLAY_MB", "0.001")
    config.reload()
    assert client.put(f"/api/jobs/{jid}/replay", content=b"x" * 2000).status_code == 413


def test_real_opts_validation(client):
    login(client)
    assert client.post("/api/jobs", json={"duration_s": 30, "real": {"source": "post"}}).status_code == 422
    assert client.post("/api/jobs", json={"duration_s": 30, "real": {"source": "post", "post_id": 42}}
                       ).status_code == 404
    assert client.post("/api/jobs", json={"duration_s": 30, "real": {"source": "everything"}}).status_code == 422
    for bad in ({"order": "random"}, {"count": 0}, {"count": 5001}, {"count": "lots"}):
        r = client.post("/api/jobs", json={"duration_s": 30, "real": {"source": "unused", **bad}})
        assert r.status_code == 422, bad


@pytest.mark.parametrize("case", PICK["cases"], ids=[c["why"][:40] for c in PICK["cases"]])
def test_select_real_table(client, case):
    """The shared table (tests/data/real_pick_cases.json): the demo backend picks the same comments."""
    uid = login(client)["user"]["id"]
    with db.tx() as c:
        c.execute("INSERT INTO posts(id, user_id, title, created_at, updated_at) VALUES(1, ?, 'teaser', 0, 0)", (uid,))
        for k in PICK["comments"]:
            c.execute("INSERT INTO comments(id, user_id, post_id, name, text, status, created_at, used_at, likes) "
                      "VALUES(?,?,1,?,?,?,?,?,?)", (k["id"], uid, f"v{k['id']}", f"comment {k['id']}",
                                                    k.get("status", "approved"), k["id"], 99 if k.get("used") else None,
                                                    k["likes"]))
    plan = dataclasses.replace(plans.PLANS["free"], real_comments=case["cap"])
    opts = {"post_id": None, "replay": False, **case["opts"]}
    msgs, ids = community.select_real(uid, plan, opts if opts["source"] != "none" or opts["replay"] else None, None)
    assert ids == case["ids"] and [m["text"] for m in msgs] == [f"comment {i}" for i in case["ids"]]


def test_most_liked_reach_generate_and_the_rest_wait(client, tmp_path):
    """Make's "the most-liked first" with a count: only those go in and get marked used; the rest wait."""
    setup_creator(client)
    _approved(client, ["no likes here", "a few likes", "the big one", "middling"])
    with db.tx() as c:
        c.executemany("UPDATE comments SET likes=? WHERE text=?",
                      [(None, "no likes here"), (3, "a few likes"), (4000, "the big one"), (20, "middling")])
    job = client.post("/api/jobs", json={"duration_s": 30, "interval": 4,
                                         "real": {"source": "unused", "order": "liked", "count": 2}}).json()
    upload_all(client, job, tmp_path)
    client.post(f"/api/jobs/{job['id']}/start")
    j = wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))
    assert j["state"] == "done" and j["generations"][0]["real_count"] == 2
    chat = client.get(f"/api/jobs/{job['id']}/chat.json").json()
    assert {m["text"] for m in chat["messages"] if m["kind"] == "real"} == {"the big one", "middling"}
    left = client.get("/api/creator/comments?status=approved&unused=1").json()["comments"]
    assert sorted(c["text"] for c in left) == ["a few likes", "no likes here"]
    assert {c["text"]: c["likes"] for c in left} == {"a few likes": 3, "no likes here": None}


def test_old_comments_table_gets_likes(tmp_path, monkeypatch):
    """A database from before likes: init adds the columns, and the old rows have no likes."""
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    config.reload()
    old = sqlite3.connect(config.get().db_path)
    old.execute("CREATE TABLE comments (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, post_id INTEGER, "
                "name TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', ip_hash TEXT, "
                "created_at INTEGER NOT NULL, decided_at INTEGER, used_at INTEGER, used_in_job TEXT)")
    old.execute("INSERT INTO comments(user_id, name, text, created_at) VALUES(1, 'ann', 'from before', 0)")
    old.commit()
    old.close()
    db.init()
    row = db.one("SELECT * FROM comments")
    assert row["text"] == "from before" and row["likes"] is None and row["ext_hash"] is None
    assert community.comment_dict(row)["likes"] is None


def test_pronouns_setting_allowed(client):
    login(client)
    r = client.post("/api/jobs", json={"duration_s": 30, "settings": {"chat": {"pronouns": "she/her"}}})
    assert r.status_code == 201


def test_comment_retention(client):
    setup_creator(client)
    client.cookies.clear()
    comment(client, text="old one")
    db.run("UPDATE comments SET status='rejected', decided_at=decided_at, created_at=created_at-31*86400")
    from app import worker
    worker.janitor_pass()
    assert db.one("SELECT COUNT(*) n FROM comments")["n"] == 0


def test_drop_page_html_has_escaped_creator_share_tags(client, tmp_path, monkeypatch):
    """/c/{handle} carries the creator's name/bio in og tags for link previews, HTML-escaped."""
    web = tmp_path / "web" / "c"
    web.mkdir(parents=True)
    (web / "index.html").write_text("<head><!--C:META--><title>generic</title><!--/C:META--></head><body></body>")
    import dataclasses
    cfg = dataclasses.replace(config.get(), web_dir=tmp_path / "web")
    monkeypatch.setattr(config, "get", lambda: cfg)
    login(client)
    r = client.put("/api/creator/profile", json={"handle": "metatest", "display_name": "Slop King",
                                                 "bio": 'gaming "vods" & chaos'})
    assert r.status_code == 200, r.text
    html = community.page_html("metatest").body.decode()
    assert "<title>Leave a comment for Slop King · " in html
    assert 'og:description" content="gaming &quot;vods&quot; &amp; chaos"' in html   # attribute-escaped
    assert community.page_html("nobody-here").status_code == 404
    assert "generic" in community.page_html("index.html").body.decode()  # static fallback keeps generic tags


def test_public_pile_count_is_an_aggregate_only(client):
    """The drop page's "up next" card shows how many predictions are in a post's pile: a number, never who or what
    (with show_comments off), and only approved comments count."""
    from app import ratelimit
    setup_creator(client)
    pid = client.post("/api/creator/posts", json={"title": "Boss fight Friday"}).json()["id"]
    client.cookies.clear()
    for i, text in enumerate(["first try", "dies to phase 2", "cheese strat"]):
        assert comment(client, name=f"v{i}", text=text, post_id=pid).status_code == 201
        ratelimit.reset()
    login(client, "cr@example.com")
    ids = [c["id"] for c in client.get("/api/creator/comments").json()["comments"]]
    client.post("/api/creator/comments/decide", json={"ids": ids[:2], "action": "approve"})
    client.post("/api/creator/comments/decide", json={"ids": ids[2:], "action": "reject"})
    client.cookies.clear()
    pub = client.get("/api/public/slopking").json()
    post = next(p for p in pub["posts"] if p["id"] == pid)
    assert post["approved_count"] == 2 and pub["approved_count"] == 2
    assert set(post) == {"id", "title", "body", "open", "created_at", "updated_at", "approved_count"}
    assert "comments" not in pub
    body = json.dumps(pub)
    assert "v0" not in body and "cheese strat" not in body and "dies to phase 2" not in body


def test_drop_page_chat_preview_is_ai_lines_from_the_newest_published_page(client):
    """The drop page's "see it in chat" panel draws a few lines from the creator's newest published watch page:
    AI crowd lines only, never a real viewer's ✅ comment or the creator's own lines."""
    from test_watch import make_generation, publish
    setup_creator(client)
    client.cookies.clear()
    assert "preview" not in client.get("/api/public/slopking").json()  # nothing published yet: the page uses a sample
    login(client, "cr@example.com")
    chat = {"version": 1, "style": "brainrot", "label": "Brain-rot", "duration": 60.0, "accent": "#a3ff12",
            "crowd": [{"name": f"ai_{i}", "role": "member" if i == 1 else "viewer", "avatar": "#123456"} for i in range(9)]
            + [{"name": "real_ann", "role": "real", "avatar": "#00ff00"}, {"name": "me", "role": "creator"}],
            "messages": [{"t": float(i), "user": f"ai_{i % 9}", "text": f"line {i}", "kind": "ai"} for i in range(20)]
            + [{"t": 5.5, "user": "real_ann", "text": "hi from the drop box", "kind": "real"},
               {"t": 6.5, "user": "me", "text": "thanks chat", "kind": "creator"},
               {"t": 7.5, "user": "ai_3", "text": "x" * 120, "kind": "ai"}]}
    job = make_generation("cr@example.com", chat)
    assert publish(client, job, overlay={"skin": "purple", "width": 0.3, "font": "inter"}).status_code == 201
    client.cookies.clear()
    pv = client.get("/api/public/slopking").json()["preview"]
    assert pv["style"] == "brainrot" and pv["label"] == "Brain-rot" and pv["accent"] == "#a3ff12"
    assert pv["overlay"] == {"skin": "purple", "font": "inter"}  # the look, never the placement
    assert len(pv["lines"]) == community.PREVIEW_LINES
    users = {ln["user"] for ln in pv["lines"]}
    assert users <= {f"ai_{i}" for i in range(9)}
    assert all(ln["role"] in ("viewer", "member") and len(ln["text"]) <= 70 for ln in pv["lines"])
    body = json.dumps(pv)
    assert "real_ann" not in body and "hi from the drop box" not in body and "thanks chat" not in body
    # unpublishing takes the preview away again
    login(client, "cr@example.com")
    slug = client.get("/api/published").json()["pages"][0]["slug"]
    assert client.delete(f"/api/published/{slug}").status_code == 200
    client.cookies.clear()
    assert "preview" not in client.get("/api/public/slopking").json()


def test_drop_page_preview_shows_the_labels_own_colours_only_when_paid(client):
    """The same rule as the watch page (watch.public_watch): label_color / label_ink are paid."""
    from test_watch import make_generation, publish
    setup_creator(client)
    chat = {"version": 1, "style": "brainrot", "duration": 60.0,
            "crowd": [{"name": f"ai_{i}", "role": "viewer"} for i in range(5)],
            "messages": [{"t": float(i), "user": f"ai_{i % 5}", "text": f"line {i}", "kind": "ai"} for i in range(12)]}
    look = {"skin": "purple", "label_color": "#ffd400", "label_ink": "#111111"}
    assert publish(client, make_generation("cr@example.com", chat), overlay=look).status_code == 201
    for plan, kept in (("free", False), ("creator", True), ("free", False)):
        set_plan("cr@example.com", plan)
        client.cookies.clear()
        overlay = client.get("/api/public/slopking").json()["preview"]["overlay"]
        assert overlay["skin"] == "purple"
        assert (overlay.get("label_color"), overlay.get("label_ink")) == (("#ffd400", "#111111") if kept else (None, None))
