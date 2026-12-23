"""Riding out an OpenAI outage instead of failing (worker.OUTAGE_STAGE), parallel transcription of long videos
(worker.transcribe_all) and the owner panel's rate-limit readout (admin_stats.openai_limits).

Before: an OpenAI outage longer than the client's ~50 s of retries failed every running job (refunded, the user had to
start again: the load test's outage scenario), and a 3-hour video's 18 audio segments were transcribed one after
another. The end-to-end tests here talk to scripts/fake_openai.py over a real socket (fixtures from
test_openai_faults.py), with the worker's retry waits shortened to seconds."""
from __future__ import annotations

import asyncio
import threading
import time

import pytest
from conftest import give_minutes, login, make_audio, set_plan, upload_all, wait_for
from test_openai_faults import fake, no_backoff, oa, real_client  # noqa: F401  (fixtures: the OpenAI stand-in)

from app import admin_stats, alerts, config, db, engine, worker


@pytest.fixture
def fast_retries(monkeypatch):
    """Outage retries after 1, 2, 4... s instead of minutes (call it again to change the total)."""
    def set_(first: int = 1, total: int = 60) -> None:
        monkeypatch.setenv("OUTAGE_RETRY_FIRST_S", str(first))
        monkeypatch.setenv("OUTAGE_RETRY_MAX_S", str(total))
        config.reload()
    set_()
    return set_


def _job(client, tmp_path, duration=30) -> dict:
    """Created + uploaded, not started (creating one moderates its context: do it while OpenAI is up)."""
    r = client.post("/api/jobs", json={"duration_s": duration, "interval": 4, "style": "brainrot"})
    assert r.status_code == 201, r.text
    job = r.json()
    upload_all(client, job, tmp_path)
    return job


def balance(client) -> float:
    return client.get("/api/me").json()["balance"]["total_minutes"]


def row(table: str, ident, cols: str = "*"):
    return db.one(f"SELECT {cols} FROM {table} WHERE id=?", (ident,))


# ---------- the rules ----------

def test_retry_waits_double_and_add_up_to_the_cap(env, monkeypatch):
    config.reload()
    assert [worker.outage_delay(n) for n in range(6)] == [60, 120, 240, 480, 900, None]  # 1, 2, 4, 8, 15 min
    assert worker.outage_waited(5) == 1800
    monkeypatch.setenv("OUTAGE_RETRY_FIRST_S", "2")
    monkeypatch.setenv("OUTAGE_RETRY_MAX_S", "8")
    config.reload()
    assert [worker.outage_delay(n) for n in range(4)] == [2, 4, 2, None]
    monkeypatch.setenv("OUTAGE_RETRY_MAX_S", "0")  # off: an outage fails the work at once, as before
    config.reload()
    assert worker.outage_delay(0) is None


def test_only_failures_caused_by_openai_being_down_are_waited_out(env):
    o = engine.mod().openai_api
    p = "/v1/chat/completions"

    def led(**failed):
        return {"_ledger": type("L", (), {"failed": failed})()}
    waits = [o.OpenAIError(p, 503, "{}"), o.OpenAIError(p, 500, "{}"), o.OpenAIError(p, 408, "{}"),
             o.Unreachable(f"OpenAI {p} unreachable: TimeoutError: timed out"), o.RateLimited(p, 429, "{}")]
    fails = [o.QuotaExceeded(p, 429, "{}"), o.OpenAIError(p, 401, "{}"), o.OpenAIError(p, 403, "{}"),
             o.OpenAIError(p, 400, "{}"), o.ModelUnavailable(p, 404, "{}"), o.Refused("model refused: no"),
             worker.PublicError("No frames were uploaded."), KeyError("moments"), ValueError("not JSON"),
             RuntimeError("engine exited")]
    for e in waits:
        assert engine.outage_failure(e, None), e
    for e in fails:
        assert not engine.outage_failure(e, None), e
    # the engine's stages raise one plain RuntimeError for "too many batches / chunks failed": the run's ledger decides
    agg = RuntimeError("vision failed for 5/8 batches: OpenAI /v1/chat/completions HTTP 503: ...")
    assert engine.outage_failure(agg, led(unavailable=5))
    assert engine.outage_failure(agg, led(unavailable=3, refused=2))
    assert not engine.outage_failure(agg, led(unavailable=1, refused=4))  # mostly refusals: a content problem
    assert not engine.outage_failure(agg, led(unavailable=5, quota=1))    # no credit: waiting can't fix that
    assert not engine.outage_failure(agg, led(unavailable=5, rejected=1))  # a bad request
    assert not engine.outage_failure(agg, led()) and not engine.outage_failure(agg, None)
    assert not engine.outage_failure(o.OpenAIError(p, 503, "{}"), led(auth=1))  # a revoked key in the same run


# ---------- end to end, against the OpenAI stand-in ----------

def test_an_outage_during_analysis_is_waited_out_and_the_job_finishes(real_client, no_backoff, fast_retries,
                                                                      tmp_path):
    login(real_client)
    job = _job(real_client, tmp_path)
    real_client.fake.faults.update({"outage": True})
    assert real_client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    held = balance(real_client)
    j = wait_for(real_client, job["id"], lambda j: j["waiting"] is not None or j["status"] == "failed", timeout=30)
    assert j["status"] == "queued" and j["state"] == "queued" and j["stage"] == worker.OUTAGE_STAGE, j
    w = j["waiting"]
    assert w["reason"] == "openai" and w["retry_in_s"] <= 2 and w["max_wait_s"] == 60
    assert w["message"].startswith("OpenAI is having trouble, we'll retry automatically (next try ")
    assert j["minutes_charged"] > 0 and balance(real_client) == held    # minutes stay held: nothing refunded yet
    r = row("jobs", job["id"], "attempts, outage_retries")
    assert r["attempts"] == 0 and r["outage_retries"] >= 1              # an outage try is no crash attempt
    assert wait_for(real_client, job["id"], lambda j: row("jobs", job["id"])["outage_retries"] >= 2, timeout=20)
    real_client.fake.faults.update({"outage": False})
    j = wait_for(real_client, job["id"], lambda j: j["state"] in ("done", "failed"), timeout=60)
    assert j["state"] == "done" and j["waiting"] is None and j["error"] is None, j
    assert j["generations"][0]["status"] == "done"
    assert real_client.get(f"/api/jobs/{job['id']}/chat.json").json()["messages"]
    alerts.drain()
    assert not db.one("SELECT 1 FROM alert_log WHERE kind='openai_outage'")


def test_an_outage_past_the_cap_fails_refunds_and_alerts_the_owner_once(real_client, no_backoff, fast_retries,
                                                                        tmp_path):
    fast_retries(first=1, total=2)  # waits of 1 s + 1 s, then give up
    login(real_client, "pro@example.com")
    set_plan("pro@example.com", "creator")  # two jobs at once
    give_minutes("pro@example.com", 10)
    before = balance(real_client)
    jobs = [_job(real_client, tmp_path) for _ in range(2)]
    real_client.fake.faults.update({"outage": True})
    for job in jobs:
        assert real_client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    for job in jobs:
        j = wait_for(real_client, job["id"], lambda j: j["state"] in ("done", "failed"), timeout=60)
        assert j["state"] == "failed" and j["waiting"] is None, j
        assert "OpenAI" in j["error"] and "refunded" in j["error"] and "Something went wrong" not in j["error"]
        assert row("jobs", job["id"], "outage_retries")["outage_retries"] == 2
    assert balance(real_client) == pytest.approx(before, abs=0.01)
    alerts.drain()
    rows = db.all_("SELECT subject FROM alert_log WHERE kind='openai_outage'")
    assert len(rows) == 1 and "OpenAI" in rows[0]["subject"]  # one email for both jobs (repeats are counted)


def test_an_outage_during_a_restyle_is_waited_out(real_client, no_backoff, fast_retries, tmp_path):
    login(real_client)
    job = _job(real_client, tmp_path)
    assert real_client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    assert wait_for(real_client, job["id"], lambda j: j["state"] in ("done", "failed"), timeout=60)["state"] == "done"
    held = balance(real_client)
    real_client.fake.faults.update({"outage": True})
    r = real_client.post(f"/api/jobs/{job['id']}/generate", json={"style": "wholesome", "settings": {}})
    assert r.status_code == 202, r.text
    last = lambda j: j["generations"][-1]  # noqa: E731
    j = wait_for(real_client, job["id"], lambda j: j["waiting"] or last(j)["status"] in ("done", "failed"), timeout=30)
    assert last(j)["status"] == "queued" and last(j)["retry_in_s"] is not None, j
    assert j["state"] == "generating" and j["stage"] == worker.OUTAGE_STAGE and j["waiting"]["reason"] == "openai"
    gid = db.one("SELECT id FROM generations WHERE job_id=? AND n=?", (job["id"], last(j)["n"]))["id"]
    assert row("generations", gid, "attempts")["attempts"] == 0
    real_client.fake.faults.update({"outage": False})
    j = wait_for(real_client, job["id"], lambda j: last(j)["status"] in ("done", "failed"), timeout=60)
    assert last(j)["status"] == "done" and j["waiting"] is None and last(j)["retry_in_s"] is None, j
    assert balance(real_client) == held


def test_refusals_are_not_mistaken_for_an_outage(real_client, no_backoff, fast_retries, tmp_path):
    login(real_client)
    job = _job(real_client, tmp_path)
    real_client.fake.faults.update({"refuse": 1.0, "endpoints": ["chat"]})
    assert real_client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    j = wait_for(real_client, job["id"], lambda j: j["state"] in ("done", "failed") or j["waiting"], timeout=30)
    assert j["state"] == "failed" and not j["waiting"], j
    assert row("jobs", job["id"], "outage_retries")["outage_retries"] == 0


# ---------- restarts, the crash-loop guard and the pause switches ----------

def restart_worker(client):
    client.portal.call(worker.WORKER.stop)
    client.portal.call(worker.WORKER.start)


def test_a_restart_keeps_the_wait_and_the_pause_switch_still_holds_the_retry(client, tmp_path, monkeypatch):
    login(client)
    job = _job(client, tmp_path)
    worker.WORKER.queue = None  # accepted, then "the process dies" before the worker runs it
    assert client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    db.run("UPDATE jobs SET stage=?, retry_at=?, outage_retries=1 WHERE id=?",
           (worker.OUTAGE_STAGE, db.now() + 3600, job["id"]))
    worker.WORKER.queue = asyncio.PriorityQueue()
    restart_worker(client)
    time.sleep(0.3)
    j = client.get(f"/api/jobs/{job['id']}").json()
    assert j["status"] == "queued" and j["stage"] == worker.OUTAGE_STAGE and j["waiting"]["retry_in_s"] > 3500
    # the wait is over, but everything is paused: the retry goes through the switch, not around it
    monkeypatch.setattr(worker, "DEFER_S", 0.3)
    db.run("UPDATE jobs SET retry_at=? WHERE id=?", (db.now(), job["id"]))
    db.set_flag("pause_all", "1")
    restart_worker(client)
    j = wait_for(client, job["id"], lambda j: "paused" in (j["stage"] or ""))
    assert j["status"] == "queued" and j["waiting"] is None
    db.set_flag("pause_all", None)
    j = wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))
    assert j["state"] == "done", j
    assert row("jobs", job["id"], "attempts")["attempts"] == 1


def test_outage_tries_dont_count_toward_the_crash_loop_guard(client, tmp_path):
    """Three outage tries and then one crash mid-analysis: the job resumes (MAX_ATTEMPTS counts crashed runs only)."""
    login(client)
    job = _job(client, tmp_path)
    worker.WORKER.queue = None
    assert client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    # what three outage tries leave behind (each gave its attempt back), then a run the process died in
    db.run("UPDATE jobs SET status='analyzing', attempts=1, outage_retries=3 WHERE id=?", (job["id"],))
    worker.WORKER.queue = asyncio.PriorityQueue()
    restart_worker(client)
    j = wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))
    assert j["state"] == "done", j


# ---------- parallel transcription ----------

def _segments(n: int, seg_s: float = 600.0):
    return {"id": "job-transcribe", "segment_s": seg_s}, [
        {"seg": k, "filename": f"seg{k}.webm", "duration_s": seg_s} for k in range(n)]


def test_a_long_videos_segments_are_transcribed_in_parallel_in_order(env, monkeypatch):
    monkeypatch.setenv("TRANSCRIBE_PARALLEL", "6")
    config.reload()
    job, rows = _segments(18)  # a 3-hour video
    worker.job_dir(job["id"]).mkdir(parents=True)
    lock, live, peak, sent = threading.Lock(), [0], [0], []

    def transcribe_segment(path, seconds, offset, cfg):
        k = int(offset // 600)
        with lock:
            live[0] += 1
            peak[0] = max(peak[0], live[0])
            sent.append(k)
        time.sleep(0.01 + 0.04 * (18 - k) / 18)  # later segments come back first
        with lock:
            live[0] -= 1
        return [{"start": offset + 1.0, "end": offset + 2.5, "text": f"seg {k} a"},
                {"start": offset + 300.0, "end": offset + 301.0, "text": f"seg {k} b"}]
    monkeypatch.setattr(engine, "transcribe_segment", transcribe_segment)
    monkeypatch.setattr(worker, "_set", lambda *a, **k: None)  # (no database here)
    out = worker.transcribe_all(job, rows, {})
    assert [s["text"] for s in out] == [f"seg {k} {x}" for k in range(18) for x in "ab"]  # segment order
    assert [s["start"] for s in out] == [k * 600 + d for k in range(18) for d in (1.0, 300.0)]  # exact offsets
    assert 2 <= peak[0] <= 6 and sorted(sent) == list(range(18))
    sent.clear()
    assert worker.transcribe_all(job, rows, {}) == out and sent == []  # a re-run reads the per-segment caches


def test_a_segment_that_fails_for_good_stops_the_rest_and_keeps_the_finished_ones(env, monkeypatch):
    monkeypatch.setenv("TRANSCRIBE_PARALLEL", "2")
    config.reload()
    job, rows = _segments(6)
    ws = worker.job_dir(job["id"])
    ws.mkdir(parents=True)
    sent = []
    o = engine.mod().openai_api

    def transcribe_segment(path, seconds, offset, cfg):
        k = int(offset // 600)
        sent.append(k)
        if k == 1:
            time.sleep(0.05)
            raise o.OpenAIError("/v1/audio/transcriptions", 503, "{}")
        time.sleep(0.01 if k == 0 else 0.3)
        return [{"start": offset, "end": offset + 1, "text": str(k)}]
    monkeypatch.setattr(engine, "transcribe_segment", transcribe_segment)
    monkeypatch.setattr(worker, "_set", lambda *a, **k: None)
    with pytest.raises(o.OpenAIError):
        worker.transcribe_all(job, rows, {})
    assert 4 not in sent and 5 not in sent                          # not sent once one failed for good
    cached = sorted(int(p.stem.split("_")[1]) for p in ws.glob("transcript_*.json"))
    assert 0 in cached and 1 not in cached and cached == sorted(set(sent) - {1})  # what finished is kept
    assert not list(ws.glob("*.part.json"))


def test_parallel_transcription_shares_the_whisper_limiter_and_retries_each_segment(fake, no_backoff, tmp_path,
                                                                                   monkeypatch):
    """Through the real client and the fake API: the shared whisper-1 limiter caps what is in flight across segments
    (here at 3), a 503 on one segment is retried by the client like before, offsets stay exact."""
    o = oa()
    o._limiters["whisper-1"] = o.AIMDLimiter("whisper-1", ceiling=3)
    monkeypatch.setenv("TRANSCRIBE_PARALLEL", "6")
    config.reload()
    fake.faults.update({"latency_scale": 0.05, "script": ["err503"]})
    job, rows = _segments(8, seg_s=6.0)
    ws = worker.job_dir(job["id"])
    (ws / "audio").mkdir(parents=True)
    for r in rows:
        make_audio(ws / "audio" / r["filename"], 6.0)
    monkeypatch.setattr(worker, "_set", lambda *a, **k: None)
    cfg = {"analysis": {"transcribe_model": "whisper-1"}, "_ledger": o.Ledger()}
    out = worker.transcribe_all(job, rows, cfg)
    st = fake.stats()
    assert st["requests"]["transcribe"] == 9 and st["status"]["transcribe 503"] == 1  # 8 segments + 1 retry
    assert 2 <= st["peak_inflight"]["whisper-1"] <= 3 and o.limiter("whisper-1").peak <= 3
    starts = [s["start"] for s in out]
    assert starts == sorted(starts) and out
    for k in range(8):  # each segment's speech sits inside its own 6 seconds
        mine = [s for s in out if k * 6.0 <= s["start"] < (k + 1) * 6.0]
        assert mine, k
    assert cfg["_ledger"].rows["whisper-1"][0] == 8 and not cfg["_ledger"].failed


# ---------- the owner panel's rate-limit readout ----------

def test_owner_panel_reads_out_rate_limits_per_model(client):
    o = engine.mod().openai_api
    o.reset_limiters()
    try:
        login(client, "owner@example.com")
        d = client.get("/api/admin/stats").json()["openai"]
        assert d["models"] == [] and d["level"] == "ok" and "No OpenAI requests" in d["advice"]
        lim = o.limiter("gpt-5.4-nano")
        s1, _ = lim.acquire()
        s2, _ = lim.acquire()
        lim.release(s1, "throttled", 0.0)
        lim.release(s2, "throttled", 0.0)   # same burst: cut once, counted twice
        ok = o.limiter("whisper-1")
        for _ in range(3):
            s, _ = ok.acquire()
            ok.release(s, "ok")
        d = client.get("/api/admin/stats").json()["openai"]
        by = {m["model"]: m for m in d["models"]}
        nano = by["gpt-5.4-nano"]
        assert (nano["allowed_now"], nano["ceiling"], nano["throttled_1h"], nano["status"]) == (16, 32, 2, "limited")
        assert by["whisper-1"]["status"] == "ok" and by["whisper-1"]["throttled_1h"] == 0
        assert d["level"] == "warn" and "Don't raise WORKER_CONCURRENCY" in d["advice"]
        assert d["worker_concurrency"] == config.get().worker_concurrency and d["ceiling"] == 32
    finally:
        o.reset_limiters()


def test_rate_limit_advice_suggests_more_concurrency_only_without_429s(env):
    o = engine.mod().openai_api
    o.reset_limiters()
    try:
        lim = o.limiter("gpt-5.4-nano")
        slots = [lim.acquire()[0] for _ in range(lim.ceiling)]  # sat at the cap, no 429s
        for s in slots:
            lim.release(s, "ok")
        d = admin_stats.openai_limits(queued=0)
        assert d["models"][0]["status"] == "at_ceiling" and d["level"] == "info"
        assert "raise WORKER_CONCURRENCY (4 -> 8)" in d["advice"] and "tier 2" in d["advice"]
        o.reset_limiters()
        o.limiter("whisper-1")
        assert admin_stats.openai_limits(queued=3)["level"] == "info"   # jobs waiting for a worker slot
        assert admin_stats.openai_limits(queued=0)["level"] == "ok"
    finally:
        o.reset_limiters()
