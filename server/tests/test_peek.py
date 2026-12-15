"""GET /api/jobs/{id} "peek": what the AI just found, for Make's live progress view (worker.update_peek)."""
import json
import re

import pytest
from conftest import login, upload_all, wait_for

from app import engine, worker


def create(client, **kw):
    body = {"duration_s": 30, "interval": 4, "context": "fortnite duo"}
    body.update(kw)
    r = client.post("/api/jobs", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def run(client, tmp_path):
    job = create(client)
    upload_all(client, job, tmp_path)
    assert client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    return wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))


@pytest.fixture
def planner(client, monkeypatch):
    """The fake model also answers the showrunner (a cast with a bet, a running bit) and reads text off the screen."""
    base = client.fake.chat_json

    def chat_json(model, system, content, schema_name, schema, temperature=None, ledger=None):
        if schema_name == "moments":
            out = base(model, system, content, schema_name, schema, temperature, ledger)
            out["moments"][0]["onscreen_text"] = "DOUBLE ELIMINATION"
            return out
        if schema_name == "show_cast":
            names = re.findall(r"^(\S+) - ", content, re.M)
            return {"cast": [{"user": names[k], "stance": "doubter" if k == 0 else "believer", "catchphrase": "nah fr",
                              "pal": names[k + 1], "pal_type": "rival",
                              "bet": {"m": 1, "text": "no shot they win this", "resolve": 6, "right": k == 1},
                              "turn": {"m": -1, "to": ""}} for k in range(3)]}
        if schema_name == "show":
            return {"premise": "a duo who never rotates", "nicknames": [], "lore": [{"m": 2, "tag": "the jump"}],
                    "bits": [{"name": "the counter", "beats": [{"m": 1, "do": "start it"}, {"m": 6, "do": "pay it off"}]}],
                    "copypasta": None, "polls": []}
        return base(model, system, content, schema_name, schema, temperature, ledger)
    monkeypatch.setattr(engine.mod().openai_api, "chat_json", chat_json)
    return chat_json


def test_peek_fills_in_as_the_job_runs(client, tmp_path, planner):
    login(client)
    done = run(client, tmp_path)
    assert done["state"] == "done", done
    p = done["peek"]
    assert p["v"] == 1 and set(p) == {"v", "watch", "story", "cast", "write"}
    w = p["watch"]
    assert w["done"] == w["total"] >= 1 and w["upto"] >= 28
    assert w["heard"] == 1 and w["quotes"] == [{"t": 1.0, "text": "let's go chat"}]   # the creator's own words
    assert w["read"] == 1 and w["reads"] == [{"t": 2.0, "text": "DOUBLE ELIMINATION"}]
    assert isinstance(p["story"]["acts"], list) and "summary" not in p["story"]       # read; the receipt is the acts
    c = p["cast"]
    assert c["gen"] == 1 and c["lore"] == 1 and c["room"] >= 8
    assert [b["name"] for b in c["bits"]] == ["the counter"] and c["bits"][0]["beats"] == [6.0, 26.0]
    assert len(c["regulars"]) == 3 and all(re.fullmatch(r"#[0-9a-f]{6}", r["avatar"]) for r in c["regulars"])
    assert c["regulars"][0]["stance"] == "doubter" and c["regulars"][0]["pal_type"] == "rival"
    assert p["write"]["gen"] == 1 and p["write"]["done"] == p["write"]["total"] >= 1
    assert 0 < len(p["write"]["lines"]) <= 4 and all({"user", "text", "avatar"} <= set(x) for x in p["write"]["lines"])
    # nothing private or internal: no paths, costs, keys, errors, emails
    blob = json.dumps(p)
    for bad in ("/tmp", "/home", "data/jobs", "api_usd", "usd", "sk-", "@example.com", "Traceback", "error"):
        assert bad not in blob
    assert len(blob.encode()) <= worker.PEEK_MAX_BYTES
    # the chat it made carries the same plan, with each bet's outcome stored
    chat = client.get(f"/api/jobs/{done['id']}/chat.json").json()
    outcomes = {x["user"]: x["bet"]["outcome"] for x in chat["plan"]["cast"] if x.get("bet")}
    assert set(outcomes.values()) <= {"paid_off", "busted", "never_settled"}
    assert chat["story"]["moments"] and all({"t", "s", "h"} <= set(m) for m in chat["story"]["moments"])


def test_restyle_replaces_the_cast_and_keeps_the_watch(client, tmp_path, planner):
    login(client)
    done = run(client, tmp_path)
    r = client.post(f"/api/jobs/{done['id']}/generate", json={"style": "dynamic"})
    assert r.status_code == 202, r.text
    again = wait_for(client, done["id"], lambda j: j["state"] == "done" and len(j["generations"]) == 2
                     and j["generations"][1]["status"] in ("done", "failed"))
    assert again["generations"][1]["status"] == "done"
    p = again["peek"]
    assert p["cast"]["gen"] == 2 and p["write"]["gen"] == 2
    assert p["watch"] == done["peek"]["watch"]                         # the video wasn't watched again


def test_peek_is_the_owners_only(client, tmp_path, planner):
    login(client, "a@example.com")
    done = run(client, tmp_path)
    assert done["peek"]
    assert all("peek" not in j for j in client.get("/api/jobs").json()["jobs"])     # the list stays small
    login(client, "b@example.com")
    r = client.get(f"/api/jobs/{done['id']}")
    assert r.status_code == 404 and "peek" not in r.text
    client.cookies.clear()
    assert client.get(f"/api/jobs/{done['id']}").status_code == 401


def test_unstarted_job_has_no_peek(client):
    login(client)
    job = create(client)
    assert client.get(f"/api/jobs/{job['id']}").json()["peek"] is None


def test_peek_stays_small_whatever_the_engine_sends(env):
    from app import db
    db.init()
    jid = "peektest"
    worker.job_dir(jid).mkdir(parents=True)
    long = "word " * 200
    watch = worker.peek_hook(jid)
    for k in range(40):  # a 3-hour video: hundreds of quotes and screen reads, each far too long
        watch("watch", {"done": k + 1, "total": 40, "upto": 270.0 * (k + 1),
                        "quotes": [{"t": k * 270 + i, "text": f"{k}-{i} {long}"} for i in range(30)],
                        "reads": [{"t": k * 270 + i, "text": f"READ {k}-{i} {long}"} for i in range(30)]
                        + [{"t": 1.0, "text": "12 3"}]})
        assert len(worker.peek_path(jid).read_bytes()) <= worker.PEEK_MAX_BYTES
    p = worker.read_peek(jid)
    assert p["watch"]["heard"] == 1200 and p["watch"]["read"] == 1200                 # bare numbers aren't reads
    assert len(p["watch"]["quotes"]) == worker.PEEK_KEEP and all(len(q["text"]) <= 90 for q in p["watch"]["quotes"])
    worker.update_peek(jid, lambda p: worker._peek_story(p, {"summary": long * 5, "acts": [
        {"t0": i * 10.0, "t1": i * 10.0 + 10, "label": long} for i in range(20)]}))
    gen = worker.peek_hook(jid, 1)
    crowd = [{"name": f"chatter_with_a_very_long_name_{i}" * 3, "avatar": "#cddc39"} for i in range(60)]
    plan = {"cast": [{"user": u["name"], "stance": long, "pal": crowd[i + 1]["name"], "pal_type": "bestie",
                      "bet": {"text": long}} for i, u in enumerate(crowd[:30])],
            "bits": [{"bit": long, "beats": [{"t": float(t)} for t in range(20)]} for _ in range(20)], "lore": [{}] * 50}
    gen("cast", {"plan": plan, "crowd": crowd})
    for k in range(30):
        gen("write", {"done": k + 1, "total": 30, "lines": [{"user": crowd[0]["name"], "text": long}] * 40})
        assert len(worker.peek_path(jid).read_bytes()) <= worker.PEEK_MAX_BYTES
    p = worker.read_peek(jid)
    assert len(p["cast"]["regulars"]) <= 12 and len(p["cast"]["bits"]) <= 6 and len(p["write"]["lines"]) <= 4
    assert len(p["story"]["acts"]) <= 6 and p["cast"]["lore"] == 50
    gen("explode", {"x": object()})                                     # unknown kinds and odd data never raise
    worker.peek_hook(jid, 1)("cast", {"plan": "garbage", "crowd": None})
    # a deleted job is never brought back by a late report
    worker.purge_all(jid)
    watch("watch", {"done": 1, "total": 1, "quotes": [], "reads": []})
    assert not worker.job_dir(jid).exists()
