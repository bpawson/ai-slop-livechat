"""Chat editor routes (app/editor.py): save edits as a new generation, regenerate one window. Engine mocked."""
import json

import pytest
from conftest import give_minutes, login, set_plan, upload_all, wait_for

from app import db, plans


def run_job(client, tmp_path, duration=30):
    r = client.post("/api/jobs", json={"duration_s": duration, "interval": 4, "context": "minecraft gameplay"})
    assert r.status_code == 201, r.text
    job = r.json()
    upload_all(client, job, tmp_path)
    assert client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    return wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))


def chat_of(client, jid, n):
    r = client.get(f"/api/jobs/{jid}/chat.json?generation={n}")
    assert r.status_code == 200, r.text
    return r.json()


def balance(client):
    return client.get("/api/me").json()["balance"]["total_minutes"]


def put_source(jid, n, chat):
    """Overwrite a generation's stored chat (to craft real viewers etc.)."""
    from app.worker import chat_path
    chat_path(jid, n).write_text(json.dumps(chat))


REAL = {"name": "real_fan", "role": "real", "avatar": "#ffb300", "persona": "real viewer"}


def with_real(chat):
    chat = json.loads(json.dumps(chat))
    chat["crowd"].append(dict(REAL))
    chat["messages"].append({"t": 5.0, "user": "real_fan", "text": "first time here hi", "kind": "real"})
    chat["messages"].sort(key=lambda m: m["t"])
    return chat


@pytest.fixture
def ready(client, tmp_path):
    login(client)
    j = run_job(client, tmp_path)
    assert j["state"] == "done", j
    return j


def save(client, jid, n, chat):
    return client.post(f"/api/jobs/{jid}/chat", json={"generation": n, "chat": chat})


# ---------- save ----------

def test_save_edits_creates_free_generation(client, ready):
    jid = ready["id"]
    left0, bal0 = ready["included_generations_left"], balance(client)
    chat = chat_of(client, jid, 1)
    assert chat["messages"], "fixture chat should have messages"
    chat["messages"][0]["text"] = "edited line"
    del chat["messages"][1]
    chat["crowd"].append({"name": "Pasta", "role": "creator", "avatar": "#ff335c"})
    chat["messages"].append({"t": 7.5, "user": "Pasta", "text": "thanks chat <3", "kind": "creator"})
    chat["pinned"] = [{"t_start": 2, "t_end": 12, "user": "Pasta", "text": "thanks chat <3"}]
    chat["label"] = "HACKED"  # metadata comes from the source, not the client
    r = save(client, jid, 1, chat)
    assert r.status_code == 200, r.text
    n = r.json()["generation"]
    assert n == 2
    job = r.json()["job"]
    assert job["included_generations_left"] == left0  # saves don't use up restyles
    g = job["generations"][-1]
    assert g["status"] == "done" and g["edit"]["kind"] == "save" and g["edit"]["from"] == 1
    assert g["minutes_charged"] == 0
    assert balance(client) == pytest.approx(bal0)
    out = chat_of(client, jid, 2)
    assert out["edited_from"] == 1 and out["generation"] == 2 and out["ai_label"] == "AI SLOP LIVECHAT"
    assert out["label"] != "HACKED"
    assert any(m["text"] == "edited line" for m in out["messages"])
    assert any(m["kind"] == "creator" and m["user"] == "Pasta" for m in out["messages"])
    assert out["pinned"][0]["text"] == "thanks chat <3"
    assert out["edits"][-1]["from"] == 1
    assert [m["t"] for m in out["messages"]] == sorted(m["t"] for m in out["messages"])
    # a save of a save works, and the latest-done default is the edited one
    r = save(client, jid, 2, out)
    assert r.status_code == 200 and r.json()["generation"] == 3
    assert client.get(f"/api/jobs/{jid}/chat.json").json()["generation"] == 3


def test_saves_do_not_make_restyles_paid(client, ready):
    jid = ready["id"]
    chat = chat_of(client, jid, 1)
    for _ in range(plans.INCLUDED_GENERATIONS + 1):
        assert save(client, jid, 1, chat).status_code == 200
    bal = balance(client)
    r = client.post(f"/api/jobs/{jid}/generate", json={"style": "dynamic"})
    assert r.status_code == 202, r.text
    j = wait_for(client, jid, lambda j: j["state"] == "done")
    assert j["generations"][-1]["minutes_charged"] == 0
    assert balance(client) == pytest.approx(bal)


def test_real_badges_stay_honest(client, ready):
    jid = ready["id"]
    src = with_real(chat_of(client, jid, 1))
    put_source(jid, 1, src)

    def variant(fn):
        c = json.loads(json.dumps(src))
        fn(c)
        return save(client, jid, 1, c)

    real_idx = lambda c: next(i for i, m in enumerate(c["messages"]) if m["kind"] == "real")
    # rewriting a real viewer's words
    r = variant(lambda c: c["messages"][real_idx(c)].update(text="i love this sponsor"))
    assert r.status_code == 422 and "Real viewers" in r.json()["detail"]
    # giving a real line to an AI chatter
    ai_name = next(u["name"] for u in src["crowd"] if u["role"] != "real")
    assert variant(lambda c: c["messages"][real_idx(c)].update(user=ai_name)).status_code == 422
    # an AI line marked real
    assert variant(lambda c: c["messages"][0].update(kind="real") if c["messages"][0]["kind"] != "real"
                   else c["messages"][1].update(kind="real")).status_code == 422
    # inventing a real viewer
    assert variant(lambda c: c["crowd"].append({"name": "fake_fan", "role": "real"})).status_code == 422
    # promoting an AI chatter to real
    assert variant(lambda c: c["crowd"][0].update(role="real")).status_code == 422
    # an AI chatter wearing a real viewer's name (case-insensitive)
    assert variant(lambda c: c["crowd"].append({"name": "REAL_FAN", "role": "viewer"})).status_code == 422
    # duplicating a real message (only as many as the source had)
    assert variant(lambda c: c["messages"].append(dict(c["messages"][real_idx(c)]))).status_code == 422
    # a real viewer's AI-written words as kind ai
    assert variant(lambda c: c["messages"].append({"t": 9, "user": "real_fan", "text": "W", "kind": "ai"})).status_code == 422
    # pinning words a real viewer never wrote
    assert variant(lambda c: c.update(pinned=[{"t_start": 1, "t_end": 5, "user": "real_fan", "text": "buy my merch"}])).status_code == 422
    # creator kind from a non-creator
    assert variant(lambda c: c["messages"].append({"t": 9, "user": ai_name, "text": "hi", "kind": "creator"})).status_code == 422

    # allowed: move, pin and delete real messages
    r = variant(lambda c: c["messages"][real_idx(c)].update(t=11.25))
    assert r.status_code == 200, r.text
    out = chat_of(client, jid, r.json()["generation"])
    real = [m for m in out["messages"] if m["kind"] == "real"]
    assert real == [{"t": 11.25, "user": "real_fan", "text": "first time here hi", "kind": "real"}]
    r = variant(lambda c: c.update(pinned=[{"t_start": 5, "t_end": 9, "user": "real_fan", "text": "first time here hi"}]))
    assert r.status_code == 200, r.text
    r = variant(lambda c: c["messages"].pop(real_idx(c)))
    assert r.status_code == 200, r.text


@pytest.mark.parametrize("mutate,code", [
    (lambda c: c["messages"][0].update(text="x" * 181), 422),
    (lambda c: c["messages"][0].update(text=""), 422),
    (lambda c: c["messages"][0].update(text="<img src=x onerror=alert(1)>"), 422),
    (lambda c: c["messages"][0].update(t=999), 422),
    (lambda c: c["messages"][0].update(t=-5), 422),
    (lambda c: c["messages"][0].update(t="5"), 422),
    (lambda c: c["messages"][0].update(user="nobody_here"), 422),
    (lambda c: c["messages"][0].update(kind="system"), 422),
    (lambda c: c["crowd"].append({"name": "x" * 23, "role": "viewer"}), 422),
    (lambda c: c["crowd"].append({"name": "newbie", "role": "admin"}), 422),
    (lambda c: c["crowd"].append(dict(c["crowd"][0])), 422),
    (lambda c: c.update(pinned=[{"t_start": 1, "t_end": 2, "user": c["crowd"][0]["name"], "text": "p"}] * 21), 422),
    (lambda c: c.update(pinned=[{"t_start": 5, "t_end": 2, "user": c["crowd"][0]["name"], "text": "p"}]), 422),
    (lambda c: c.update(messages="nope"), 422),
])
def test_save_validation(client, ready, mutate, code):
    jid = ready["id"]
    chat = chat_of(client, jid, 1)
    mutate(chat)
    r = save(client, jid, 1, chat)
    assert r.status_code == code, r.text
    assert isinstance(r.json()["detail"], str)


def test_save_limits_and_access(client, ready, monkeypatch):
    jid = ready["id"]
    chat = chat_of(client, jid, 1)
    name = chat["crowd"][0]["name"]
    many = dict(chat, messages=[{"t": 1.0, "user": name, "text": "W", "kind": "filler"}] * 20_001)
    r = save(client, jid, 1, many)
    assert r.status_code == 422 and "Too many messages" in r.json()["detail"]
    huge = dict(chat, messages=[{"t": 1.0, "user": name, "text": "x" * 170, "kind": "ai"}] * 25_000)
    r = save(client, jid, 1, huge)
    assert r.status_code == 413
    assert save(client, jid, 99, chat).status_code == 404
    assert client.post(f"/api/jobs/{jid}/chat", content=b"not json", headers={"Content-Type": "application/json"}).status_code == 422
    # version cap
    from app import editor
    monkeypatch.setattr(editor, "MAX_EDIT_VERSIONS", 2)
    assert save(client, jid, 1, chat).status_code == 200
    assert save(client, jid, 1, chat).status_code == 200
    r = save(client, jid, 1, chat)
    assert r.status_code == 409 and "edited versions" in r.json()["detail"]
    # other users can't touch it; signed out is 401
    login(client, "other@example.com")
    assert save(client, jid, 1, chat).status_code == 404
    client.cookies.clear()
    assert save(client, jid, 1, chat).status_code == 401


def test_save_moderates_new_text_only(client, ready):
    jid = ready["id"]
    chat = chat_of(client, jid, 1)
    client.fake.flag_words = {"slur"}
    before = client.fake.calls["moderate"]
    assert save(client, jid, 1, chat).status_code == 200  # nothing new: no moderation call at all
    assert client.fake.calls["moderate"] == before
    chat["messages"][0]["text"] = "a slur here"
    r = save(client, jid, 1, chat)
    assert r.status_code == 422 and "content rules" in r.json()["detail"]


# ---------- regenerate window ----------

@pytest.fixture
def fake_window(monkeypatch):
    """Replace the engine's regenerate_window: records calls, rewrites [t0, t1) with marker lines."""
    from app import engine
    calls = []

    def fake(analysis, cfg, chat, t0, t1, seed=None):
        calls.append({"crowd": [u["name"] for u in chat["crowd"]], "t0": t0, "t1": t1, "style": cfg["chat"]["style"]})
        if fake.fail:
            cfg["_ledger"].add("gpt-test", usd=0.0005)
            raise RuntimeError("OpenAI HTTP 500 at /secret/path")
        cfg["_ledger"].add("gpt-test", usd=0.001)
        name = next(u["name"] for u in chat["crowd"] if u.get("role") != "real")
        keep = [m for m in chat["messages"] if not (t0 <= m["t"] < t1) or m["kind"] == "real"]
        new = [{"t": t0 + 0.5, "user": name, "text": "fresh take", "kind": "ai"}]
        return {**chat, "messages": sorted(keep + new, key=lambda m: m["t"]),
                "edits": (chat.get("edits") or []) + [{"regenerated": [t0, t1]}]}
    fake.fail = False
    fake.calls = calls
    monkeypatch.setattr(engine.mod().generate, "regenerate_window", fake)
    return fake


def window(client, jid, n=1, t0=4.0, t1=16.0, **kw):
    return client.post(f"/api/jobs/{jid}/regenerate-window", json={"generation": n, "t0": t0, "t1": t1, **kw})


def test_regenerate_window_charges_window_minutes(client, ready, fake_window):
    jid = ready["id"]
    src = with_real(chat_of(client, jid, 1))
    src["crowd"].append({"name": "Pasta", "role": "creator", "avatar": "#ff335c"})
    src["messages"].append({"t": 6.0, "user": "Pasta", "text": "creator line", "kind": "creator"})
    src["messages"].sort(key=lambda m: m["t"])
    put_source(jid, 1, src)
    bal0, left0 = balance(client), ready["included_generations_left"]
    r = window(client, jid, t0=4, t1=16)
    assert r.status_code == 200, r.text
    body = r.json()
    n = body["generation"]
    cost_s = max(3, -(-12 * plans.EXTRA_GENERATION_FACTOR // 1))
    assert body["minutes_charged"] == pytest.approx(cost_s / 60, abs=0.01)
    assert balance(client) == pytest.approx(bal0 - cost_s / 60, abs=0.01)
    assert body["job"]["included_generations_left"] == left0
    g = body["job"]["generations"][-1]
    assert g["status"] == "done" and g["edit"]["kind"] == "window" and g["edit"]["window"] == [4, 16]
    out = chat_of(client, jid, n)
    assert out["edited_from"] == 1 and out["edits"][-1] == {"regenerated": [4, 16]}
    assert any(m["text"] == "fresh take" for m in out["messages"])
    assert any(m["kind"] == "real" and m["text"] == "first time here hi" for m in out["messages"])
    assert any(m["kind"] == "creator" and m["text"] == "creator line" for m in out["messages"])  # creator kept
    assert {"name": "Pasta", "role": "creator", "avatar": "#ff335c"} in out["crowd"]
    assert "Pasta" not in fake_window.calls[-1]["crowd"]  # the AI never writes as the creator
    assert fake_window.calls[-1]["style"] == ready["generations"][0]["style"]
    assert db.one("SELECT api_usd FROM generations WHERE job_id=? AND n=?", (jid, n))["api_usd"] > 0


def test_regenerate_window_minimum_charge_and_bounds(client, ready, fake_window, monkeypatch):
    jid = ready["id"]
    bal0 = balance(client)
    r = window(client, jid, t0=10, t1=13)
    assert r.status_code == 200, r.text
    assert balance(client) == pytest.approx(bal0 - 3 / 60, abs=0.005)  # 0.05 min minimum
    assert window(client, jid, t0=10, t1=11).status_code == 422  # < 2 s
    from app import editor
    monkeypatch.setattr(editor, "MAX_WINDOW_S", 10.0)
    r = window(client, jid, t0=0, t1=20)
    assert r.status_code == 422 and "at most" in r.json()["detail"]
    assert window(client, jid, n=42).status_code == 404
    assert window(client, jid, settings={"analysis": {"context": "x"}}).status_code == 422
    assert window(client, jid, settings={"chat": {"evil": 1}}).status_code == 422


def test_regenerate_window_failure_refunds(client, ready, fake_window):
    jid = ready["id"]
    bal0 = balance(client)
    fake_window.fail = True
    r = window(client, jid)
    assert r.status_code == 502
    assert "secret" not in r.json()["detail"] and "charged" in r.json()["detail"]
    assert balance(client) == pytest.approx(bal0, abs=0.001)
    g = client.get(f"/api/jobs/{jid}").json()["generations"][-1]
    assert g["status"] == "failed" and g["error"]
    from app import guard
    assert guard.spent_today() > 0  # what the failed call spent still counts toward the daily breaker


def test_regenerate_window_insufficient_and_paused(client, tmp_path, fake_window, monkeypatch):
    me = login(client, "poor@example.com")
    j = run_job(client, tmp_path)
    jid = j["id"]
    # drain every grant
    with db.tx() as c:
        c.execute("UPDATE grants SET remaining_s=0 WHERE user_id=?", (me["user"]["id"],))
    r = window(client, jid)
    assert r.status_code == 402
    assert db.one("SELECT COUNT(*) n FROM generations WHERE job_id=? AND status='editing'", (jid,))["n"] == 0
    give_minutes("poor@example.com", 5)
    monkeypatch.setenv("PAUSE_ALL", "1")
    from app import config
    config.reload()
    assert window(client, jid).status_code == 503
    monkeypatch.delenv("PAUSE_ALL")
    config.reload()
    assert window(client, jid).status_code == 200


def test_regenerate_window_rate_limited(client, ready, fake_window, monkeypatch):
    from app import ratelimit
    monkeypatch.setitem(ratelimit.LIMITS, "regen_window_user", (1, 3600))
    jid = ready["id"]
    assert window(client, jid).status_code == 200
    assert window(client, jid).status_code == 429


def test_stale_window_is_refunded(client, ready, fake_window):
    jid = ready["id"]
    bal0 = balance(client)
    from app import credits
    with db.tx() as c:
        uid = c.execute("SELECT user_id FROM jobs WHERE id=?", (jid,)).fetchone()[0]
        gid = c.execute("INSERT INTO generations(job_id, user_id, n, style, settings_json, status, created_at) "
                        "VALUES(?,?,?,?,?,?,?)", (jid, uid, 50, "brainrot", '{"_edit": {"kind": "window"}}',
                                                  "editing", 1)).lastrowid
        credits.reserve(c, uid, 30, jid, gid, reason="regenerate_window")
    assert balance(client) == pytest.approx(bal0 - 0.5, abs=0.01)
    # the stuck one blocks nothing for long: the next request sweeps it (refund) and runs
    r = window(client, jid, t0=0, t1=4)
    assert r.status_code == 200, r.text
    assert db.one("SELECT status FROM generations WHERE id=?", (gid,))["status"] == "failed"
    assert balance(client) == pytest.approx(bal0 - 3 / 60, abs=0.01)


def test_regenerate_window_with_real_engine(client, ready):
    """The real slopchat.regenerate_window against the fake OpenAI (no network)."""
    jid = ready["id"]
    src = with_real(chat_of(client, jid, 1))
    put_source(jid, 1, src)
    r = window(client, jid, t0=0, t1=20, seed=7)
    assert r.status_code == 200, r.text
    out = chat_of(client, jid, r.json()["generation"])
    assert out["edits"][-1] == {"regenerated": [0, 20]}
    assert [m for m in out["messages"] if m["kind"] == "real"] == [m for m in src["messages"] if m["kind"] == "real"]
    assert {u["name"] for u in out["crowd"]} == {u["name"] for u in src["crowd"]}
    # outside the window nothing changed
    assert [m for m in out["messages"] if m["t"] >= 20] == [m for m in src["messages"] if m["t"] >= 20]


def test_free_plan_can_edit(client, tmp_path, fake_window):
    login(client, "free@example.com")
    set_plan("free@example.com", "free")
    j = run_job(client, tmp_path)
    chat = chat_of(client, j["id"], 1)
    assert save(client, j["id"], 1, chat).status_code == 200
    assert window(client, j["id"]).status_code == 200


def test_autosave_updates_its_own_version_and_manual_save_checkpoints(client, ready):
    jid = ready["id"]
    chat = chat_of(client, jid, 1)
    chat["messages"][0]["text"] = "autosave one"
    a1 = client.post(f"/api/jobs/{jid}/chat", json={"generation": 1, "chat": chat, "auto": True}).json()["generation"]
    assert a1 == 2                                          # first autosave makes a version
    chat["messages"][0]["text"] = "autosave two"
    a2 = client.post(f"/api/jobs/{jid}/chat", json={"generation": a1, "chat": chat, "auto": True}).json()["generation"]
    assert a2 == a1 and chat_of(client, jid, a1)["messages"][0]["text"] == "autosave two"  # rewritten in place
    chat["messages"][0]["text"] = "checkpoint"
    m = save(client, jid, a1, chat).json()["generation"]
    assert m == a1 + 1                                      # explicit save = new checkpoint
    chat["messages"][0]["text"] = "after checkpoint"
    a3 = client.post(f"/api/jobs/{jid}/chat", json={"generation": m, "chat": chat, "auto": True}).json()["generation"]
    assert a3 == m + 1 and chat_of(client, jid, m)["messages"][0]["text"] == "checkpoint"  # checkpoint untouched


# ---------- engine v2's optional fields (reply_to, tag, source, engine / language / safety) ----------

def with_v2(chat):
    """with_real + what engine v2 writes: replies, tags, the real viewer's source, top-level language / safety."""
    chat = with_real(chat)
    a, b = [u["name"] for u in chat["crowd"] if u["role"] not in ("real", "creator")][:2]
    chat.update(engine=2, language="es", safety={"dropped": 2})
    for x in chat["crowd"] + chat["messages"]:
        if x.get("role") == "real" or x.get("kind") == "real":
            x["source"] = "discord"
    chat["messages"] += [
        {"t": 22.0, "user": a, "text": "setup line here", "kind": "ai", "tag": "callback"},
        {"t": 23.5, "user": b, "text": f"@{a} punch", "kind": "ai", "reply_to": a, "tag": "punchline"},
        {"t": 24.0, "user": a, "text": "@real_fan welcome", "kind": "filler", "reply_to": "real_fan", "tag": "newcomer"}]
    chat["messages"].sort(key=lambda m: m["t"])
    return chat, a, b


def extras(msgs):
    return sorted((m["user"], m["text"], m["kind"], m.get("reply_to"), m.get("tag"), m.get("source")) for m in msgs)


def copy(c):
    return json.loads(json.dumps(c))


def line(chat, text):
    return next(m for m in chat["messages"] if m["text"] == text)


def test_save_keeps_reply_to_tag_and_source(client, ready):
    jid = ready["id"]
    src, a, b = with_v2(chat_of(client, jid, 1))
    put_source(jid, 1, src)
    r = save(client, jid, 1, src)
    assert r.status_code == 200, r.text
    out = chat_of(client, jid, r.json()["generation"])
    assert extras(out["messages"]) == extras(src["messages"])  # engine-written replies / tags too
    assert line(out, f"@{a} punch") == {"t": 23.5, "user": b, "text": f"@{a} punch", "kind": "ai", "reply_to": a,
                                        "tag": "punchline"}
    assert line(out, "@real_fan welcome")["reply_to"] == "real_fan"  # answering a real viewer is fine
    assert [m["source"] for m in out["messages"] if m["kind"] == "real"] == ["discord"]
    assert next(u for u in out["crowd"] if u["name"] == "real_fan")["source"] == "discord"
    assert (out["engine"], out["language"], out["safety"]) == (2, "es", {"dropped": 2})
    # a save of a save keeps them too
    r = save(client, jid, r.json()["generation"], out)
    assert r.status_code == 200, r.text
    again = chat_of(client, jid, r.json()["generation"])
    assert extras(again["messages"]) == extras(src["messages"])
    assert (again["engine"], again["language"], again["safety"]) == (2, "es", {"dropped": 2})


def test_stale_and_self_reply_to_are_dropped_silently(client, ready):
    jid = ready["id"]
    src, a, b = with_v2(chat_of(client, jid, 1))
    put_source(jid, 1, src)

    def saved(fn):
        c = copy(src)
        fn(c)
        r = save(client, jid, 1, c)
        assert r.status_code == 200, r.text
        return chat_of(client, jid, r.json()["generation"])

    def drop_chatter(c, name):
        c["crowd"] = [u for u in c["crowd"] if u["name"] != name]
        c["messages"] = [m for m in c["messages"] if m["user"] != name]

    # the chatter it answered was deleted: the line stays, as a plain line
    out = saved(lambda c: drop_chatter(c, a))
    assert line(out, f"@{a} punch") == {"t": 23.5, "user": b, "text": f"@{a} punch", "kind": "ai", "tag": "punchline"}
    # ... same for a real viewer who was removed
    out = saved(lambda c: drop_chatter(c, "real_fan"))
    assert "reply_to" not in line(out, "@real_fan welcome")
    # replying to yourself (the speaker was changed to the target)
    out = saved(lambda c: line(c, f"@{a} punch").update(user=a))
    assert "reply_to" not in line(out, f"@{a} punch")
    # the "@name" was edited out of the text
    out = saved(lambda c: line(c, f"@{a} punch").update(text="punch without the at"))
    assert "reply_to" not in line(out, "punch without the at")
    # a name that isn't in the crowd, a huge string, an empty one
    for bad in ("ghost_99", "ghost_99" + "z" * 5000, ""):
        out = saved(lambda c: line(c, "setup line here").update(reply_to=bad, text="@ghost_99 hi"))
        assert line(out, "@ghost_99 hi") == {"t": 22.0, "user": a, "text": "@ghost_99 hi", "kind": "ai", "tag": "callback"}
    # reply_to is capped at MAX_USER characters before it is matched against the crowd
    long_name = "abcdefghijklmnopqrstuv"  # 22
    out = saved(lambda c: (c["crowd"].append({"name": long_name, "role": "viewer"}),
                           line(c, "setup line here").update(text=f"@{long_name} yo", reply_to=long_name + "EXTRA")))
    assert line(out, f"@{long_name} yo")["reply_to"] == long_name


def test_malformed_tags_are_dropped_not_fatal(client, ready):
    """Decision: a tag that isn't a short lowercase label is dropped silently (a buggy client never loses a save over
    it), and never stored. A well-formed tag the source never used goes through moderation like a new line."""
    jid = ready["id"]
    src, a, b = with_v2(chat_of(client, jid, 1))
    put_source(jid, 1, src)
    bad = ["Punchline", "has space", "x" * 25, "<b>", "9lives", "punchline\n", "-x", "", 5, True, None, ["agree"],
           {"tag": "agree"}, "émote"]
    c = copy(src)
    c["messages"] += [{"t": 1 + i * 0.5, "user": a, "text": f"tagged line {i}", "kind": "ai", "tag": t}
                      for i, t in enumerate(bad)]
    c["messages"].append({"t": 15.0, "user": a, "text": "longest tag", "kind": "ai", "tag": "a" + "b-_9" * 5 + "zzz"})
    r = save(client, jid, 1, c)
    assert r.status_code == 200, r.text
    out = chat_of(client, jid, r.json()["generation"])
    assert not any("tag" in line(out, f"tagged line {i}") for i in range(len(bad)))
    assert line(out, "longest tag")["tag"] == "a" + "b-_9" * 5 + "zzz"  # 24 characters
    assert line(out, f"@{a} punch")["tag"] == "punchline"
    # a new (well-formed) tag is moderated: a flagged one is refused, a known one costs no moderation call
    client.fake.flag_words = {"slurtag"}
    c = copy(src)
    line(c, "setup line here")["tag"] = "slurtag"
    r = save(client, jid, 1, c)
    assert r.status_code == 422 and "content rules" in r.json()["detail"]
    before = client.fake.calls["moderate"]
    c = copy(src)
    line(c, "setup line here")["tag"] = "punchline"  # used in the source already
    assert save(client, jid, 1, c).status_code == 200
    assert client.fake.calls["moderate"] == before


def test_non_string_reply_to_is_422(client, ready):
    jid = ready["id"]
    src, a, b = with_v2(chat_of(client, jid, 1))
    put_source(jid, 1, src)
    for bad in (5, 1.5, True, ["x"], {"name": a}):
        for text in (f"@{a} punch", "first time here hi"):  # an AI line and a real viewer's line
            c = copy(src)
            line(c, text)["reply_to"] = bad
            r = save(client, jid, 1, c)
            assert r.status_code == 422, (bad, r.text)
            assert isinstance(r.json()["detail"], str) and "reply_to" in r.json()["detail"]
    c = copy(src)
    line(c, f"@{a} punch")["reply_to"] = None  # null is just "not a reply"
    r = save(client, jid, 1, c)
    assert r.status_code == 200, r.text
    assert "reply_to" not in line(chat_of(client, jid, r.json()["generation"]), f"@{a} punch")


def test_client_cannot_set_or_change_source(client, ready):
    jid = ready["id"]
    src, a, b = with_v2(chat_of(client, jid, 1))
    put_source(jid, 1, src)

    def sources(out):
        return ([(m["user"], m.get("source")) for m in out["messages"] if "source" in m or m["kind"] == "real"],
                {u["name"]: u.get("source") for u in out["crowd"] if "source" in u or u["role"] == "real"})

    # a client changing it, or putting one on AI lines / chatters
    c = copy(src)
    for x in c["messages"] + c["crowd"]:
        x["source"] = "youtube" if x.get("kind") == "real" or x.get("role") == "real" else "webhook"
    r = save(client, jid, 1, c)
    assert r.status_code == 200, r.text
    assert sources(chat_of(client, jid, r.json()["generation"])) == ([("real_fan", "discord")], {"real_fan": "discord"})
    # a client removing it
    c = copy(src)
    for x in c["messages"] + c["crowd"]:
        x.pop("source", None)
    r = save(client, jid, 1, c)
    assert sources(chat_of(client, jid, r.json()["generation"])) == ([("real_fan", "discord")], {"real_fan": "discord"})
    # the crowd entry has none: the viewer's real messages in the source give it
    s2 = copy(src)
    next(u for u in s2["crowd"] if u["name"] == "real_fan").pop("source")
    line(s2, "first time here hi")["source"] = "replay"
    put_source(jid, 1, s2)
    r = save(client, jid, 1, copy(s2))
    assert sources(chat_of(client, jid, r.json()["generation"])) == ([("real_fan", "replay")], {"real_fan": "replay"})
    # an unknown value in the source isn't carried
    s3 = copy(src)
    next(u for u in s3["crowd"] if u["name"] == "real_fan")["source"] = "<b>evil</b>"
    line(s3, "first time here hi")["source"] = "carrier pigeon"
    put_source(jid, 1, s3)
    r = save(client, jid, 1, copy(src))
    assert sources(chat_of(client, jid, r.json()["generation"])) == ([("real_fan", None)], {"real_fan": None})


def test_top_level_engine_language_safety_come_from_the_source(client, ready):
    jid = ready["id"]
    src, a, b = with_v2(chat_of(client, jid, 1))
    put_source(jid, 1, src)
    c = copy(src)
    c.update(engine=99, language="xx", safety={"dropped": 0, "note": "trust me"}, version=7, plan={"evil": 1})
    r = save(client, jid, 1, c)
    assert r.status_code == 200, r.text
    out = chat_of(client, jid, r.json()["generation"])
    assert (out["engine"], out["language"], out["safety"]) == (2, "es", {"dropped": 2})
    assert out["version"] == src["version"] and out.get("plan") == src.get("plan")
    # an English chat with nothing dropped has neither field, and a client can't add them
    plain = copy(src)
    del plain["language"], plain["safety"]
    put_source(jid, 1, plain)
    c = copy(plain)
    c.update(language="fr", safety={"dropped": 9})
    r = save(client, jid, 1, c)
    assert r.status_code == 200, r.text
    out = chat_of(client, jid, r.json()["generation"])
    assert "language" not in out and "safety" not in out and out["engine"] == 2


def test_autosave_keeps_v2_fields(client, ready):
    jid = ready["id"]
    src, a, b = with_v2(chat_of(client, jid, 1))
    put_source(jid, 1, src)

    def auto(n, chat):
        r = client.post(f"/api/jobs/{jid}/chat", json={"generation": n, "chat": chat, "auto": True})
        assert r.status_code == 200, r.text
        return r.json()["generation"]

    n = auto(1, src)
    out = chat_of(client, jid, n)
    assert extras(out["messages"]) == extras(src["messages"])
    line(out, "setup line here")["text"] = "setup line edited"
    assert auto(n, out) == n  # rewritten in place
    again = chat_of(client, jid, n)
    assert line(again, "setup line edited")["tag"] == "callback"
    assert line(again, f"@{a} punch")["reply_to"] == a
    assert [m["source"] for m in again["messages"] if m["kind"] == "real"] == ["discord"]
    assert next(u for u in again["crowd"] if u["name"] == "real_fan")["source"] == "discord"
    assert (again["engine"], again["language"], again["safety"]) == (2, "es", {"dropped": 2})


def test_window_redo_keeps_v2_fields_and_a_save_after_it_too(client, ready):
    """The real slopchat.regenerate_window (fake OpenAI): its output is written as-is, so replies / tags / sources
    survive, and an edit saved on top of the redo keeps all of them."""
    jid = ready["id"]
    src, a, b = with_v2(chat_of(client, jid, 1))
    put_source(jid, 1, src)
    r = window(client, jid, t0=0, t1=20, seed=7)
    assert r.status_code == 200, r.text
    n = r.json()["generation"]
    out = chat_of(client, jid, n)
    after = lambda c: extras([m for m in c["messages"] if m["t"] >= 20])
    assert after(out) == after(src)  # the replies / tags outside the window are untouched
    assert [m for m in out["messages"] if m["kind"] == "real"] == [m for m in src["messages"] if m["kind"] == "real"]
    assert next(u for u in out["crowd"] if u["name"] == "real_fan")["source"] == "discord"
    assert (out["engine"], out["language"]) == (2, "es") and "safety" in out
    r = save(client, jid, n, out)
    assert r.status_code == 200, r.text
    saved = chat_of(client, jid, r.json()["generation"])
    assert extras(saved["messages"]) == extras(out["messages"])  # incl. whatever replies / tags the redo wrote
    assert {k: saved.get(k) for k in ("engine", "language", "safety", "plan")} == \
           {k: out.get(k) for k in ("engine", "language", "safety", "plan")}
