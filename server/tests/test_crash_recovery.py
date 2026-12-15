"""What a crash (kill -9, an out-of-memory kill, a redeploy that runs out of grace time) leaves behind, and how the next
start cleans it up. Found by the crash scenario of scripts/loadtest.py; each test fakes the leftover state directly and
restarts the worker the way a fresh process would (WORKER.stop + WORKER.start -> resume())."""
from __future__ import annotations

import json

import pytest
from conftest import login, upload_all, wait_for

from app import alerts, credits, db, worker


def run_job(client, tmp_path, duration=30):
    r = client.post("/api/jobs", json={"duration_s": duration, "interval": 4, "context": "minecraft gameplay"})
    assert r.status_code == 201, r.text
    job = r.json()
    upload_all(client, job, tmp_path)
    assert client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    return wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))


def restart_worker(client):
    client.portal.call(worker.WORKER.stop)
    client.portal.call(worker.WORKER.start)


def balance(client):
    return client.get("/api/me").json()["balance"]["total_minutes"]


def interrupted_redo(jid: str, n: int = 50, created_at: int | None = None, hold_s: int = 30) -> int:
    """A chat-editor window redo that was running when the process died: 'editing', minutes held."""
    with db.tx() as c:
        uid = c.execute("SELECT user_id FROM jobs WHERE id=?", (jid,)).fetchone()[0]
        gid = c.execute("INSERT INTO generations(job_id, user_id, n, style, settings_json, status, created_at) "
                        "VALUES(?,?,?,?,?,?,?)", (jid, uid, n, "brainrot",
                                                  '{"_edit": {"kind": "window", "from": 1, "window": [4, 16]}}',
                                                  "editing", created_at or db.now())).lastrowid
        credits.reserve(c, uid, hold_s, jid, gid, reason="regenerate_window")
    return gid


@pytest.fixture
def ready(client, tmp_path):
    login(client)
    j = run_job(client, tmp_path)
    assert j["state"] == "done", j
    return j


# ---------- interrupted chat-editor redos ----------

def test_interrupted_redo_is_refunded_at_startup_and_unblocks_the_next_one(client, ready, tmp_path):
    """Before: the dead redo stayed 'editing' with its minutes held, and the free plan's one-redo-at-a-time check
    answered 429 "Another part is still being redone" to every redo of that user (any job) for 15 minutes; on
    other jobs until the user happened to redo on the interrupted one."""
    jid = ready["id"]
    bal0 = balance(client)
    other = run_job(client, tmp_path)          # a second video of the same (free) user
    bal1 = balance(client)
    gid = interrupted_redo(jid)
    assert balance(client) == pytest.approx(bal1 - 0.5, abs=0.01)
    r = client.post(f"/api/jobs/{other['id']}/regenerate-window", json={"generation": 1, "t0": 4, "t1": 16})
    assert r.status_code == 429  # the old behaviour, while the dead redo still counts as running
    restart_worker(client)
    assert db.one("SELECT status FROM generations WHERE id=?", (gid,))["status"] == "failed"
    assert db.one("SELECT COUNT(*) n FROM holds WHERE generation_id=?", (gid,))["n"] == 0
    assert balance(client) == pytest.approx(bal1, abs=0.01)
    r = client.post(f"/api/jobs/{other['id']}/regenerate-window", json={"generation": 1, "t0": 4, "t1": 16})
    assert r.status_code == 200, r.text
    assert bal0 > 0


def test_janitor_sweeps_stale_redos_across_jobs(client, ready):
    jid = ready["id"]
    fresh = interrupted_redo(jid, n=60)                                 # still running for all we know
    stale = interrupted_redo(jid, n=61, created_at=db.now() - 3600)     # nothing runs an hour
    stats = worker.janitor_pass()
    assert stats["edits_swept"] == 1
    assert db.one("SELECT status FROM generations WHERE id=?", (stale,))["status"] == "failed"
    assert db.one("SELECT status FROM generations WHERE id=?", (fresh,))["status"] == "editing"


# ---------- work that keeps dying with the process ----------

def test_a_job_interrupted_too_often_is_failed_and_refunded(client, tmp_path):
    """A job that crashes the process (out of memory) used to be re-queued at every start: a crash loop that re-spent
    on OpenAI each time until the platform stopped restarting the service."""
    login(client)
    bal0 = balance(client)
    r = client.post("/api/jobs", json={"duration_s": 30, "interval": 4})
    job = r.json()
    upload_all(client, job, tmp_path)
    worker.WORKER.queue = None  # the start is accepted, then the process "dies" before the worker runs it
    assert client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    db.run("UPDATE jobs SET status='analyzing', attempts=? WHERE id=?", (worker.MAX_ATTEMPTS, job["id"]))
    worker.WORKER.queue = __import__("asyncio").PriorityQueue()
    restart_worker(client)
    j = client.get(f"/api/jobs/{job['id']}").json()
    assert j["status"] == "failed" and "refunded" in j["error"]
    assert balance(client) == pytest.approx(bal0, abs=0.01)
    alerts.drain()
    assert db.one("SELECT 1 FROM alert_log WHERE kind='worker_crash'")


def test_a_job_interrupted_less_often_resumes_and_counts_its_attempts(client, tmp_path):
    login(client)
    r = client.post("/api/jobs", json={"duration_s": 30, "interval": 4})
    job = r.json()
    upload_all(client, job, tmp_path)
    worker.WORKER.queue = None
    assert client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    db.run("UPDATE jobs SET status='analyzing', attempts=? WHERE id=?", (worker.MAX_ATTEMPTS - 1, job["id"]))
    worker.WORKER.queue = __import__("asyncio").PriorityQueue()
    restart_worker(client)
    j = wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))
    assert j["state"] == "done"
    assert db.one("SELECT attempts FROM jobs WHERE id=?", (job["id"],))["attempts"] == worker.MAX_ATTEMPTS
    assert db.one("SELECT attempts FROM generations WHERE job_id=? AND n=1", (job["id"],))["attempts"] == 1


def test_a_generation_interrupted_too_often_is_failed_and_refunded(client, ready):
    jid = ready["id"]
    bal0 = balance(client)
    r = client.post(f"/api/jobs/{jid}/generate", json={"style": "wholesome"})  # the included 2nd generation
    assert r.status_code == 202
    wait_for(client, jid, lambda j: j["generations"][-1]["status"] in ("done", "failed"))
    r = client.post(f"/api/jobs/{jid}/generate", json={"style": "dynamic"})   # a paid extra one
    assert r.status_code == 202
    wait_for(client, jid, lambda j: j["generations"][-1]["status"] in ("done", "failed"))
    gid = db.one("SELECT id FROM generations WHERE job_id=? ORDER BY n DESC LIMIT 1", (jid,))["id"]
    paid = balance(client)
    assert paid < bal0
    # pretend it was mid-run when the process died for the third time
    db.run("UPDATE generations SET status='running', attempts=? WHERE id=?", (worker.MAX_ATTEMPTS, gid))
    restart_worker(client)
    g = db.one("SELECT status, error FROM generations WHERE id=?", (gid,))
    assert g["status"] == "failed" and "refunded" in g["error"]
    assert balance(client) == pytest.approx(bal0, abs=0.01)  # the extra generation's minutes came back


# ---------- half-written files ----------

def test_a_truncated_analysis_file_is_redone_not_trusted(client, tmp_path):
    """moments.json is written in place by the engine; a crash in the middle of that write left a partial file. It
    used to count as "analysis finished": the job went ready, its media was purged and every generation failed."""
    login(client)
    r = client.post("/api/jobs", json={"duration_s": 30, "interval": 4})
    job = r.json()
    upload_all(client, job, tmp_path)
    worker.WORKER.queue = None
    assert client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    db.run("UPDATE jobs SET status='analyzing' WHERE id=?", (job["id"],))
    (worker.job_dir(job["id"]) / "moments.json").write_text('{"analysis_version": 2, "moments": [{"t": 2.0, "ev')
    worker.WORKER.queue = __import__("asyncio").PriorityQueue()
    restart_worker(client)
    j = wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))
    assert j["state"] == "done" and j["generations"][0]["status"] == "done", j
    data = json.loads((worker.job_dir(job["id"]) / "moments.json").read_text())
    assert len(data["moments"]) == 8


def test_upload_budget_and_temp_files_are_reconciled_at_startup(client, tmp_path):
    """An audio upload reserves its byte budget before reading the body; one killed mid-stream never gave it back
    (and left a .part file), so re-sending that segment after the restart could answer 413 "budget exceeded"."""
    login(client)
    r = client.post("/api/jobs", json={"duration_s": 30, "interval": 4})
    job = r.json()
    ts = job["upload"]["frames"]["timestamps"]
    from conftest import make_jpeg
    files = [("files", (f"f{i}.jpg", make_jpeg(i), "image/jpeg")) for i in range(len(ts))]
    assert client.post(job["upload"]["frames"]["post_url"], files=files,
                       data={"timestamps": json.dumps(ts)}).status_code == 200
    stored = db.one("SELECT uploaded_bytes FROM jobs WHERE id=?", (job["id"],))["uploaded_bytes"]
    db.run("UPDATE jobs SET uploaded_bytes=max_total_bytes WHERE id=?", (job["id"],))  # a dead upload's hold
    part = worker.audio_dir(job["id"]) / ".seg_000.webm.dead.part"
    part.parent.mkdir(parents=True, exist_ok=True)
    part.write_bytes(b"\0" * 1000)
    restart_worker(client)
    assert db.one("SELECT uploaded_bytes FROM jobs WHERE id=?", (job["id"],))["uploaded_bytes"] == stored
    assert not part.exists()
    upload_all(client, job, tmp_path)  # the segment goes through again


# ---------- spend of interrupted work ----------

def test_spend_reaches_the_daily_breaker_call_by_call(env):
    """A run's OpenAI cost used to reach spend_daily only when its stage ended, so a crash or kill mid-stage hid it
    from DAILY_SPEND_CAP_USD (crash scenario: 64% of the billed cost was recorded; now everything but the calls in
    flight at the kill)."""
    from app import engine, guard
    db.init()
    cfg = engine.build_cfg({}, 4.0, "gameplay")
    cfg["_ledger"].add("gpt-5.4-nano", 100_000, 10_000)    # $0.02 in + $0.0125 out
    assert guard.spent_today() == pytest.approx(0.0325)    # on the breaker at once: a kill now can't hide it
    engine.flush_spend(cfg)                                 # the end of the stage adds nothing twice
    assert guard.spent_today() == pytest.approx(0.0325)
    plain = {"_ledger": engine.mod().openai_api.Ledger()}  # a ledger that doesn't record by itself
    plain["_ledger"].add("whisper-1", usd=0.01)
    engine.flush_spend(plain)
    engine.flush_spend(plain)
    assert guard.spent_today() == pytest.approx(0.0425)
    engine.flush_spend(None)                                # a stage that failed before it had a cfg
