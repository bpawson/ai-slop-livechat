"""OpenAI failures the load test (scripts/loadtest.py) found, end to end against a real HTTP stand-in
(scripts/fake_openai.py on a free localhost port). Unlike the rest of the suite, the engine's HTTP client is NOT
mocked here: requests really go over a socket, so dropped connections and truncated bodies really happen."""
from __future__ import annotations

import socket
import sys
import time

import pytest
from fastapi.testclient import TestClient
from conftest import SERVER, login, make_audio, upload_all, wait_for

sys.path.insert(0, str(SERVER / "scripts"))
import fake_openai  # noqa: E402

SCHEMA = {"type": "object", "additionalProperties": False, "required": ["ok"], "properties": {"ok": {"type": "boolean"}}}


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class _NoSleep:
    """openai_api's `time` module with sleep() skipped: its retry backoffs (1.5 s, 3 s...) cost nothing here."""

    def __getattr__(self, name):
        return getattr(time, name)

    @staticmethod
    def sleep(_s):
        pass


@pytest.fixture
def fake(env, monkeypatch):
    from app import config, engine
    srv, st = fake_openai.serve(_free_port(), fake_openai.Faults(latency_scale=0, seed=3))
    monkeypatch.setenv("OPENAI_BASE_URL", f"http://127.0.0.1:{srv.server_address[1]}/v1")
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-FAKE-not-a-real-key")
    config.reload()
    oa = engine.mod().openai_api
    assert oa.base_url().startswith("http://127.0.0.1:")  # never the real API
    oa.reset_limiters()
    oa.reset_fallbacks()
    yield st
    srv.shutdown()
    srv.server_close()
    srv.stop_sampler.set()
    oa.reset_limiters()
    oa.reset_fallbacks()


@pytest.fixture
def no_backoff(monkeypatch):
    from app import engine
    monkeypatch.setattr(engine.mod().openai_api, "time", _NoSleep())


@pytest.fixture
def real_client(fake, monkeypatch):
    from app import auth, main
    links: list[str] = []
    monkeypatch.setattr(auth, "send_magic_link", lambda to, link: links.append(link))
    with TestClient(main.create_app(), base_url="http://testserver") as c:
        c.links = links
        c.fake = fake
        yield c


def oa():
    from app import engine
    return engine.mod().openai_api


# ---------- transport errors are retried, never fatal on the first one ----------

def test_dropped_truncated_and_html_responses_are_retried(fake, no_backoff, tmp_path):
    """RemoteDisconnected / IncompleteRead / an HTML page with HTTP 200 used to escape every caller's except clause:
    one flaky response failed a whole analysis or generation."""
    fake.faults.update({"script": ["drop", "truncate", "garbage"]})
    out = oa().chat_json("gpt-5.4-nano", "sys", "user", "x", SCHEMA)
    assert isinstance(out["ok"], bool)
    assert fake.stats()["requests"]["chat"] == 4 and not fake.faults.script
    fake.faults.update({"script": ["drop", "garbage"]})
    assert oa().moderate(["hello"]) == [False]
    audio = tmp_path / "a.webm"
    make_audio(audio, 6.0)
    fake.faults.update({"script": ["drop"]})
    resp = oa().transcribe(audio, "whisper-1", 6.0)
    assert resp["segments"] and resp["language"] == "english"


def test_transport_errors_that_never_stop_end_as_a_runtime_error(fake, no_backoff):
    """After the usual 5 retries a dead connection is a RuntimeError, which every engine stage already handles
    (a failed vision batch / chat chunk is tolerated, the rest of the video carries on)."""
    fake.faults.update({"script": ["drop"] * 6})
    with pytest.raises(RuntimeError, match="unreachable"):
        oa().chat_json("gpt-5.4-nano", "sys", "user", "x", SCHEMA)
    assert fake.stats()["requests"]["chat"] == 6


def test_a_whole_job_survives_a_flaky_network(real_client, no_backoff, tmp_path):
    login(real_client)
    r = real_client.post("/api/jobs", json={"duration_s": 30, "interval": 4, "style": "brainrot"})
    assert r.status_code == 201, r.text
    job = r.json()
    upload_all(real_client, job, tmp_path)
    # the next OpenAI requests (transcription, vision, story, showrunner, writer...) hit these, in order
    real_client.fake.faults.update({"script": ["drop", "truncate", "ok", "garbage", "drop", "ok", "truncate", "drop"]})
    assert real_client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    j = wait_for(real_client, job["id"], lambda j: j["state"] in ("done", "failed"), timeout=60)
    assert j["state"] == "done", j
    assert j["generations"][0]["status"] == "done", j["generations"][0]
    assert not real_client.fake.faults.script  # every scripted fault really happened
    chat = real_client.get(f"/api/jobs/{job['id']}/chat.json").json()
    assert sum(m["kind"] == "ai" for m in chat["messages"]) > 5


# ---------- request handlers never wait out the background retry policy ----------

def test_request_moderation_gives_up_fast_when_openai_is_down(real_client, monkeypatch):
    """Creating a job moderates its context. During an outage that used to block the request (and one of the
    server's request threads) for ~50 s of 5xx backoff; on a hung connection for up to 6 x 300 s."""
    from app import engine
    monkeypatch.setattr(engine, "REQUEST_MODERATION_BUDGET_S", 2.0)
    login(real_client)
    real_client.fake.faults.update({"outage": True})
    t0 = time.monotonic()
    r = real_client.post("/api/jobs", json={"duration_s": 30, "interval": 4})
    assert r.status_code == 503 and "try again" in r.json()["detail"]
    assert time.monotonic() - t0 < 6
    real_client.fake.faults.update({"outage": False, "slow": 1.0, "slow_s": 30.0})  # answers only after 30 s
    t0 = time.monotonic()
    r = real_client.post("/api/jobs", json={"duration_s": 30, "interval": 4})
    assert r.status_code == 503 and time.monotonic() - t0 < 6
    real_client.fake.faults.update({"slow": 0.0})
    assert real_client.post("/api/jobs", json={"duration_s": 30, "interval": 4}).status_code == 201  # back to normal


def test_background_moderation_keeps_the_patient_retry_policy(fake, no_backoff):
    """Only request handlers get the budget: the worker's moderation of a finished chat still retries."""
    fake.faults.update({"script": ["err503", "err503", "drop"]})
    assert oa().moderate(["a finished chat line"]) == [False]
    assert fake.stats()["requests"]["moderation"] == 4


def test_budget_also_bounds_rate_limit_pauses(fake):
    fake.faults.update({"rate429": 1.0, "retry_after_s": 5.0})
    t0 = time.monotonic()
    with pytest.raises(oa().RateLimited):
        oa().moderate(["hello"], budget_s=1.0)
    assert time.monotonic() - t0 < 3


# ---------- an empty OpenAI balance / a revoked key: clear failure, refund, owner alert, no retry storm ----------

def test_quota_exhausted_fails_at_once_refunds_and_alerts_the_owner(real_client, tmp_path):
    from app import alerts, db
    login(real_client)
    before = real_client.get("/api/me").json()["balance"]["total_minutes"]
    r = real_client.post("/api/jobs", json={"duration_s": 30, "interval": 4, "style": "brainrot"})
    job = r.json()
    upload_all(real_client, job, tmp_path)
    real_client.fake.faults.update({"quota": 1.0, "endpoints": ["chat", "transcribe"]})
    assert real_client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    j = wait_for(real_client, job["id"], lambda j: j["state"] in ("done", "failed"), timeout=30)
    assert j["state"] == "failed" and "refunded" in j["error"]
    assert real_client.get("/api/me").json()["balance"]["total_minutes"] == before
    hits = real_client.fake.stats()["faults_hit"]["insufficient_quota"]
    assert hits <= 2  # failed at once: no retries against an empty account
    # a new job while the account is still empty: a fast, plain answer
    real_client.fake.faults.update({"endpoints": ["chat", "transcribe", "moderation"]})
    t0 = time.monotonic()
    r = real_client.post("/api/jobs", json={"duration_s": 30, "interval": 4})
    assert r.status_code == 503 and time.monotonic() - t0 < 3
    assert "unavailable right now" in r.json()["detail"]  # refused up front, before any upload (ops.openai_blocked)
    alerts.drain()
    rows = db.all_("SELECT kind, subject FROM alert_log WHERE kind='openai_quota'")
    assert len(rows) == 1 and "out of credit" in rows[0]["subject"]  # once, however many requests failed


def test_revoked_key_alerts_the_owner(real_client):
    from app import alerts, db
    real_client.fake.faults.update({"script": ["auth"]})
    with pytest.raises(oa().OpenAIError) as e:
        oa().chat_json("gpt-5.4-nano", "sys", "user", "x", SCHEMA)
    assert e.value.status == 401
    alerts.drain()
    assert db.one("SELECT 1 FROM alert_log WHERE kind='openai_key'")


# ---------- the fake itself ----------

def test_fake_answers_the_engines_real_schemas_validly():
    """The load test is only meaningful if the fake's answers survive the engine's normalisers: it validates its
    own output against the request's schema (stats()["invalid"]) and builds content from the prompt."""
    from slopchat import analyze, generate, showrunner
    import random
    rng = random.Random(1)
    vision = "Moment 1: t=2 (00:02)\nMoment 2: t=6 (00:06)"
    m = fake_openai.generate_content("moments", analyze.MOMENT_SCHEMA, "", [{"type": "text", "text": vision}], rng)
    assert not fake_openai.validate(analyze.MOMENT_SCHEMA, m) and [x["i"] for x in m["moments"]] == [1, 2]
    log = 't=2 h3 chill | walking | said: "Chat, should I push? I got them."\nt=6 h7 hype | a fight'
    st = fake_openai.generate_content("story", analyze.STORY_SCHEMA, "", log, rng)
    assert not fake_openai.validate(analyze.STORY_SCHEMA, st)
    assert {q["text"] for q in st["quotes"] + st["asks"]} <= {"Chat, should I push?", "I got them."}
    sys_ = "Every m and resolve is a moment INDEX: the first number on a log line (0-11)."
    vlog = "Crowd (most active first):\nalpha - a fan\nbeta - a hater\n\nVideo log:\n0 0:02 h3 chill: x\n11 0:46 h8 hype: y"
    for keys, name in ((["premise", "nicknames", "lore", "bits", "copypasta", "polls"], "show"), (["cast"], "show_cast")):
        schema = showrunner.show_schema(False, keys)
        part = fake_openai.generate_content(name, schema, sys_ + " - cast: 2 regulars", vlog, rng)
        assert not fake_openai.validate(schema, part)
    assert {c["user"] for c in part["cast"]} <= {"alpha", "beta"}
    writer = "moment 3 at 00:14 | hype 5\n  -> write exactly 3 messages: 2 tiny (1-3 words), 1 short (4-7 words)"
    ch = fake_openai.generate_content("chat", generate.CHAT_SCHEMA, "Crowd (user - persona):\nzed - x\n\n", writer, rng)
    assert not fake_openai.validate(generate.CHAT_SCHEMA, ch)
    assert ch["bursts"][0]["moment"] == 3 and len(ch["bursts"][0]["messages"]) == 3
    assert fake_openai.validate(SCHEMA, {"ok": "yes"})  # and the validator does reject bad output


def test_request_moderation_remembers_passed_texts(monkeypatch):
    """A creator's repeated context ("Fortnite duos") is checked once; a flagged text is never remembered."""
    from app import engine
    calls = []

    def fake(texts, budget_s=None):
        calls.append(list(texts))
        return ["bad" in t for t in texts]
    monkeypatch.setattr(engine.mod().openai_api, "moderate", fake)
    assert engine.moderate(["Fortnite duos", "bad words"]) == [False, True]
    assert engine.moderate(["fortnite  DUOS", "bad words"]) == [False, True]  # same text, normalised
    assert calls == [["Fortnite duos", "bad words"], ["bad words"]]
