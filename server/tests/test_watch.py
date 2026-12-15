"""Watch-with-chat pages: publish a generation next to a YouTube video at /w/{slug}."""
import json
import secrets

import pytest
from conftest import login, set_plan
from fastapi.testclient import TestClient

from app import config, db, headers, watch
from app.db import now
from app.worker import chat_path, janitor_pass, job_dir

CHAT = {
    "version": 1, "style": "brainrot", "label": "Brain-rot", "duration": 60.0, "seed": 1, "accent": "#a3ff12",
    "settings": {"model": "secret-model", "extra": "private notes"},
    "plan": {"bits": [{"bit": "private plan"}]},
    "crowd": [{"name": "lowkey.boss", "role": "viewer", "avatar": "#ff0000", "persona": "private persona"},
              {"name": "real_ann", "role": "real", "avatar": "#00ff00", "persona": "x"},
              {"name": "silent", "role": "mod", "avatar": "#0000ff", "persona": "never speaks"}],
    "messages": [{"t": 5.123, "user": "real_ann", "text": "hi from the drop box", "kind": "real", "about": "x"},
                 {"t": 1.0, "user": "lowkey.boss", "text": "W play", "kind": "ai", "moment": 3},
                 {"t": "bad", "user": "x", "text": "dropped"},
                 {"t": 9.0, "user": "lowkey.boss", "text": "lol‮", "kind": "weird"}],
}


def make_generation(email: str, chat: dict = CHAT, n: int = 1, title: str = "my_raw_file.mp4") -> str:
    """A finished job + generation without running the pipeline (the files the worker would have written)."""
    user = db.one("SELECT id FROM users WHERE email=?", (email,))
    job_id = secrets.token_hex(8)
    t = now()
    with db.tx() as c:
        c.execute("INSERT INTO jobs(id, user_id, status, stage, declared_s, measured_s, interval, context, title, "
                  "segment_s, n_segments, expected_frames, max_total_bytes, created_at, started_at, analyzed_at, "
                  "finished_at, media_purged_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                  (job_id, user["id"], "ready", "done", 60, 60, 4, "gameplay", title, 600, 1, 15, 10**6, t, t, t, t, t))
        c.execute("INSERT INTO generations(job_id, user_id, n, style, status, created_at, finished_at, message_count) "
                  "VALUES(?,?,?,?,?,?,?,?)", (job_id, user["id"], n, "brainrot", "done", t, t, len(chat["messages"])))
    job_dir(job_id).mkdir(parents=True, exist_ok=True)
    chat_path(job_id, n).write_text(json.dumps(chat))
    return job_id


def publish(client, job_id, **kw):
    body = {"generation": 1, "youtube_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "layout": "side", **kw}
    return client.post(f"/api/jobs/{job_id}/publish", json=body)


@pytest.mark.parametrize("raw,vid", [
    ("dQw4w9WgXcQ", "dQw4w9WgXcQ"),
    ("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s", "dQw4w9WgXcQ"),
    ("youtube.com/watch?feature=share&v=dQw4w9WgXcQ", "dQw4w9WgXcQ"),
    ("https://youtu.be/dQw4w9WgXcQ?si=abc", "dQw4w9WgXcQ"),
    ("https://m.youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ"),
    ("https://www.youtube.com/live/dQw4w9WgXcQ?feature=x", "dQw4w9WgXcQ"),
    ("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ"),
])
def test_youtube_ids(raw, vid):
    assert watch.youtube_id(raw) == vid


@pytest.mark.parametrize("raw", ["", "dQw4w9WgXc", "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ",
                                 "javascript:alert(1)//youtube.com/watch?v=dQw4w9WgXcQ", "https://vimeo.com/1234",
                                 "https://www.youtube.com/watch?v=dQw4w9WgXc<", "https://user@youtube.com/watch?v=dQw4w9WgXcQ",
                                 "https://www.youtube.com/channel/UCxxxxxxxxxxxx", "ftp://youtube.com/watch?v=dQw4w9WgXcQ",
                                 "https://www.youtube.com/watch?v=dQw4w9WgXcQ " + "x" * 400])
def test_bad_youtube_links(raw):
    with pytest.raises(Exception) as e:
        watch.youtube_id(raw)
    assert getattr(e.value, "status_code", None) == 422


def test_publish_and_public_page(client):
    login(client, "pub@example.com")
    job = make_generation("pub@example.com")
    r = publish(client, job, title="Clutch <b>moments</b>", offset_s=12.5,
                overlay={"skin": "purple", "label": "NOT AI", "label_scale": 0.1, "panel_color": "red",
                         "text_color": "#ABCDEF", "width": 9, "font_scale": 1.2, "evil": "<script>", "sublabel": "my chat"})
    assert r.status_code == 201, r.text
    page = r.json()["page"]
    slug = page["slug"]
    assert watch.SLUG_RE.fullmatch(slug) and r.json()["url"].endswith(f"/w/{slug}")
    assert page["youtube_id"] == "dQw4w9WgXcQ" and page["offset_s"] == 12.5 and page["layout"] == "side"
    assert page["overlay"] == {"skin": "purple", "text_color": "#abcdef", "width": 1.0, "font_scale": 1.2,
                               "sublabel": "my chat"}
    assert page["message_count"] == 3

    client.cookies.clear()  # public: no account needed
    r = client.get(f"/api/public/watch/{slug}")
    assert r.status_code == 200
    d = r.json()
    assert d["ai_label"] == "AI SLOP LIVECHAT" and d["title"] == "Clutch <b>moments</b>"  # plain text, client escapes
    assert d["overlay"]["label"] == "AI SLOP LIVECHAT" and d["overlay"]["label_scale"] == 1.5  # Free: large label
    assert d["creator"] is None and d["made_with_url"].startswith("/?ref=")
    chat = d["chat"]
    assert [m["t"] for m in chat["messages"]] == [1.0, 5.12, 9.0]
    assert chat["messages"][1] == {"t": 5.12, "user": "real_ann", "text": "hi from the drop box", "kind": "real"}
    assert chat["messages"][2]["kind"] == "ai" and "‮" not in chat["messages"][2]["text"]
    assert {u["name"] for u in chat["crowd"]} == {"lowkey.boss", "real_ann"}  # real viewers kept, silent dropped
    blob = r.text
    for private in ("persona", "secret-model", "private plan", "private notes", "settings", "seed"):
        assert private not in blob
    assert client.get("/api/public/watch/nonexistnt").status_code == 404
    assert client.get("/api/public/watch/../../etc").status_code == 404


def test_title_never_defaults_to_job_title(client):
    login(client, "t@example.com")
    job = make_generation("t@example.com", title="secret_filename.mp4")
    r = publish(client, job)
    assert r.json()["page"]["title"] == ""


def test_publish_validation(client):
    login(client, "v@example.com")
    job = make_generation("v@example.com")
    assert publish(client, job, youtube_url="https://vimeo.com/1").status_code == 422
    assert publish(client, job, layout="fullscreen").status_code == 422
    assert publish(client, job, overlay=["x"]).status_code == 422
    assert publish(client, job, generation=7).status_code == 404
    assert publish(client, "nope").status_code == 404
    client.fake.flag_words = {"badword"}
    assert publish(client, job, title="badword here").status_code == 422
    # someone else's job
    login(client, "w@example.com")
    assert publish(client, job).status_code == 404
    # an expired chat can't be published
    login(client, "v@example.com")
    chat_path(job, 1).unlink()
    assert publish(client, job).status_code == 409


def test_size_cap(client, monkeypatch):
    login(client, "big@example.com")
    job = make_generation("big@example.com")
    monkeypatch.setattr(watch, "MAX_CHAT_BYTES", 100)
    assert publish(client, job).status_code == 413


def test_plan_limits(client):
    login(client, "lim@example.com")
    a, b = make_generation("lim@example.com"), make_generation("lim@example.com")
    first = publish(client, a)
    assert first.status_code == 201
    r = publish(client, b)
    assert r.status_code == 403 and "1 watch page live. Unpublish one first. A pack of minutes allows more." in r.json()["detail"]
    lst = client.get("/api/published").json()
    assert lst["used"] == 1 and lst["limit"] == 1
    set_plan("lim@example.com", "creator")
    assert publish(client, b).status_code == 201
    assert client.get("/api/published").json()["limit"] == 25
    set_plan("lim@example.com", "pro")
    assert client.get("/api/published").json()["limit"] == "unlimited"
    assert client.get("/api/plans").json()["plans"][0]["published_pages"] == 1
    # unpublishing frees the slot again
    set_plan("lim@example.com", "free")
    slugs = [p["slug"] for p in client.get("/api/published").json()["pages"]]
    for s in slugs:
        assert client.delete(f"/api/published/{s}").status_code == 200
    assert publish(client, b).status_code == 201


def test_update_and_unpublish(client):
    login(client, "up@example.com")
    job = make_generation("up@example.com")
    slug = publish(client, job).json()["slug"]
    r = client.put(f"/api/published/{slug}", json={"youtube_url": "https://youtu.be/M7lc1UVf-VE", "layout": "overlay",
                                                    "offset_s": -99999, "title": "New title",
                                                    "overlay": {"side": "left", "top": 0.9, "bottom": 0.2}})
    assert r.status_code == 200, r.text
    p = r.json()["page"]
    assert p["youtube_id"] == "M7lc1UVf-VE" and p["layout"] == "overlay" and p["offset_s"] == -3600
    assert p["title"] == "New title" and p["overlay"]["side"] == "left" and p["overlay"]["bottom"] == 1.0
    assert client.put(f"/api/published/{slug}", json={"layout": "nope"}).status_code == 422
    # republish with another finished generation of the same job
    user = db.one("SELECT id FROM users WHERE email='up@example.com'")
    db.run("INSERT INTO generations(job_id, user_id, n, style, status, created_at) VALUES(?,?,?,?,?,?)",
           (job, user["id"], 2, "wholesome", "done", now()))
    chat_path(job, 2).write_text(json.dumps({**CHAT, "messages": CHAT["messages"][:2]}))
    r = client.put(f"/api/published/{slug}", json={"generation": 2})
    assert r.json()["page"]["generation"] == 2 and r.json()["page"]["message_count"] == 2
    # other people can't touch it
    login(client, "other@example.com")
    assert client.put(f"/api/published/{slug}", json={"title": "pwned"}).status_code == 404
    assert client.delete(f"/api/published/{slug}").status_code == 404
    assert client.get(f"/api/published/{slug}").status_code == 404
    login(client, "up@example.com")
    assert client.delete(f"/api/published/{slug}").status_code == 200
    assert client.get(f"/api/public/watch/{slug}").status_code == 404
    assert db.one("SELECT COUNT(*) n FROM published_pages")["n"] == 0  # the copied chat is gone too


def test_page_outlives_job_retention(client):
    login(client, "keep@example.com")
    job = make_generation("keep@example.com")
    slug = publish(client, job).json()["slug"]
    old = now() - 40 * 86400
    db.run("UPDATE jobs SET analyzed_at=?, created_at=? WHERE id=?", (old, old, job))
    janitor_pass()
    assert db.one("SELECT status FROM jobs WHERE id=?", (job,))["status"] == "purged"
    assert not chat_path(job, 1).exists()
    r = client.get(f"/api/public/watch/{slug}")
    assert r.status_code == 200 and len(r.json()["chat"]["messages"]) == 3
    # ... but a purged job can't be published again
    assert publish(client, job).status_code == 409


def test_creator_profile_label_and_banned(client):
    login(client, "cr@example.com")
    r = client.put("/api/creator/profile", json={"handle": "clipqueen", "display_name": "Clip Queen",
                                                 "dropbox_open": True})
    assert r.status_code == 200, r.text
    set_plan("cr@example.com", "creator")
    slug = publish(client, make_generation("cr@example.com")).json()["slug"]
    d = client.get(f"/api/public/watch/{slug}").json()
    assert d["creator"]["handle"] == "clipqueen" and d["creator"]["page_url"] == "/c/clipqueen"
    assert d["creator"]["dropbox_open"] is True and d["overlay"]["label_scale"] == 1.0
    db.run("UPDATE users SET banned=1 WHERE email='cr@example.com'")
    assert client.get(f"/api/public/watch/{slug}").status_code == 404


def test_public_rate_limit(client):
    login(client, "rl@example.com")
    slug = publish(client, make_generation("rl@example.com")).json()["slug"]
    lim = watch.ratelimit.LIMITS["watch_ip"][0]
    codes = [client.get(f"/api/public/watch/{slug}").status_code for _ in range(lim + 1)]
    assert codes[-1] == 429 and codes[0] == 200


def test_account_deletion_removes_pages(client):
    login(client, "bye@example.com")
    slug = publish(client, make_generation("bye@example.com")).json()["slug"]
    assert client.post("/api/account/delete", json={"email": "bye@example.com"}).status_code == 200
    assert client.get(f"/api/public/watch/{slug}").status_code == 404
    assert db.one("SELECT COUNT(*) n FROM published_pages")["n"] == 0


TEMPLATE = """<!doctype html><html><head><meta charset="utf-8">
<!--W:META--><title>Watch with AI chat</title><meta property="og:title" content="generic"><!--/W:META-->
</head><body><script type="module" src="/js/watch.js"></script></body></html>"""


@pytest.fixture
def web_client(env, fake_openai, monkeypatch, tmp_path):
    from app import auth, main
    web = tmp_path / "web"
    (web / "w").mkdir(parents=True)
    (web / "w" / "index.html").write_text(TEMPLATE)
    (web / "index.html").write_text("<html>home</html>")
    monkeypatch.setenv("WEB_DIR", str(web))
    config.reload()
    links = []
    monkeypatch.setattr(auth, "send_magic_link", lambda to, link: links.append(link))
    with TestClient(main.create_app(), base_url="http://testserver") as c:
        c.links, c.fake = links, fake_openai
        yield c


def test_watch_html_meta_and_csp(web_client):
    c = web_client
    login(c, "og@example.com")
    slug = publish(c, make_generation("og@example.com"), title='Big "W" <script>alert(1)</script>').json()["slug"]
    c.cookies.clear()
    r = c.get(f"/w/{slug}")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/html")
    body = r.text
    assert 'content="https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"' in body
    assert "<script>alert" not in body and "&lt;script&gt;" in body and "Big &quot;W&quot;" in body
    assert 'name="twitter:card" content="summary_large_image"' in body and "generic" not in body
    csp = r.headers["content-security-policy"]
    assert "frame-src https://www.youtube-nocookie.com https://www.youtube.com" in csp
    assert "script-src 'self' https://www.youtube.com 'wasm-unsafe-eval'" in csp
    assert "frame-ancestors 'self'" in csp and "object-src 'none'" in csp
    # a link to a moment (?t=, read by web/js/watch.js) is the same page with the same tags
    for t in ("90", "1m23s", "garbage"):
        r = c.get(f"/w/{slug}?t={t}")
        assert r.status_code == 200 and r.text == body
    # unknown slug: 404 with the generic shell; the static demo URL: 200 generic
    r = c.get("/w/aaaaaaaaaa")
    assert r.status_code == 404 and "generic" in r.text
    r = c.get("/w/index.html?demo=1")
    assert r.status_code == 200 and "generic" in r.text and "frame-src" in r.headers["content-security-policy"]
    # every other page keeps the default policy
    home = c.get("/").headers["content-security-policy"]
    assert "youtube" not in home and "frame-src" not in home
    assert home == headers.CSP.get()


def test_trim_chat_keeps_creator_role_and_pins():
    from app import watch
    chat = {"style": "dynamic", "label": "Dynamic", "duration": 60,
            "crowd": [{"name": "Me", "role": "creator", "avatar": "#ff335c"}, {"name": "v1", "role": "viewer"}],
            "messages": [{"t": 1, "user": "v1", "text": "hi", "kind": "ai"},
                         {"t": 2, "user": "Me", "text": "hello chat", "kind": "creator"}],
            "pinned": [{"t_start": 0, "t_end": 30, "user": "Me", "text": "new video Friday"},
                       {"t_start": 5, "t_end": 1, "user": "Me", "text": "backwards, dropped"}, "junk"]}
    out = watch.trim_chat(chat)
    assert {"name": "Me", "role": "creator", "avatar": "#ff335c"} in out["crowd"]
    assert out["messages"][1]["kind"] == "creator"
    assert out["pinned"] == [{"t_start": 0.0, "t_end": 30.0, "user": "Me", "text": "new video Friday"}]


def test_the_ai_labels_own_colours_are_kept_only_on_a_paid_account(client):
    """label_color / label_ink (the style lane): validated as colours, dropped from the public page for Free."""
    look = {"label_color": "#FFD400", "label_ink": "#111111", "text_color": "#eeeeee"}
    for email, paid in (("free-label@example.com", False), ("paid-label@example.com", True)):
        login(client, email)
        if paid:
            set_plan(email, "creator")
        slug = publish(client, make_generation(email), overlay=look).json()["slug"]
        assert client.get(f"/api/published/{slug}").json()["page"]["overlay"]["label_color"] == "#ffd400"
        client.cookies.clear()
        o = client.get(f"/api/public/watch/{slug}").json()["overlay"]
        assert o["text_color"] == "#eeeeee"
        if paid:
            assert o["label_color"] == "#ffd400" and o["label_ink"] == "#111111"
        else:
            assert "label_color" not in o and "label_ink" not in o
    for bad in ("red", "#fff", "#ffd400;background:url(x)", "url(javascript:x)", 12):  # never CSS: only #rrggbb
        assert not {"label_color", "label_ink"} & set(watch.clean_overlay({"label_color": bad, "label_ink": bad}))


def test_a_pack_holders_watch_page_gets_the_pack_limits_and_a_free_one_gets_frees(client):
    """public_watch passes the owner's id, so plans.for_user sees bought minutes (a pack holder's plan stays 'free')."""
    from conftest import give_minutes
    look = {"label_color": "#ffd400", "label_ink": "#111111"}
    for email, pack in (("free-owner@example.com", False), ("pack-owner@example.com", True)):
        login(client, email)
        if pack:
            give_minutes(email, 60, kind="pack", ref=f"checkout:cs_{email}")
        slug = publish(client, make_generation(email), overlay=look).json()["slug"]
        client.cookies.clear()
        o = client.get(f"/api/public/watch/{slug}").json()["overlay"]
        if pack:  # the pack's label: normal size, the owner's own colours
            assert o["label_scale"] == 1.0 and o["label_color"] == "#ffd400" and o["label_ink"] == "#111111"
        else:  # Free: the large label in the default colours
            assert o["label_scale"] == 1.5 and "label_color" not in o and "label_ink" not in o
