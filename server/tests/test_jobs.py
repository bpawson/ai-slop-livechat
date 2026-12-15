import json

import pytest
from conftest import give_minutes, login, make_audio, make_jpeg, set_plan, upload_all, wait_for

from app import db, worker


def create(client, **kw):
    body = {"duration_s": 30, "interval": 4, "context": "minecraft gameplay"}
    body.update(kw)
    return client.post("/api/jobs", json=body)


def run_job(client, tmp_path, **kw):
    r = create(client, **kw)
    assert r.status_code == 201, r.text
    job = r.json()
    upload_all(client, job, tmp_path, fmt=kw.get("audio_format", "webm"))
    r = client.post(f"/api/jobs/{job['id']}/start")
    assert r.status_code == 200, r.text
    return wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))


# ---------- pipeline ----------

def test_full_pipeline(client, tmp_path):
    login(client)
    r = create(client)
    job = r.json()
    plan = job["upload"]
    assert job["state"] == "awaiting_upload" and job["minutes_charged"] == 0.5
    assert plan["frames"]["timestamps"][:2] == [2.0, 6.0]  # mid-window (k+0.5)*interval
    assert plan["frames"]["count"] == 8 and plan["audio"]["segments"] == [{"seg": 0, "start": 0.0, "duration": 30.0}]
    assert client.get("/api/me").json()["balance"]["total_minutes"] == 9.5

    upload_all(client, job, tmp_path)
    r = client.post(f"/api/jobs/{job['id']}/start")
    assert r.status_code == 200, r.text
    done = wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))
    assert done["state"] == "done", done
    assert done["measured_s"] == pytest.approx(30, abs=0.2)
    assert done["api_usd"] > 0
    assert done["generations"][0]["status"] == "done"
    chat = client.get(f"/api/jobs/{job['id']}/chat.json").json()
    assert chat["ai_label"] == "AI SLOP LIVECHAT" and chat["style"] == "brainrot"
    assert any(m["kind"] == "ai" for m in chat["messages"])
    assert all(0 <= m["t"] < 30.1 for m in chat["messages"])
    # moderation was on for the generation
    assert chat["settings"]["moderate"] is True and client.fake.calls["moderate"] >= 1
    # raw media deleted right after analysis; analysis kept
    d = worker.job_dir(job["id"])
    assert not (d / "audio").exists() and not (d / "frames").exists() and (d / "moments.json").exists()
    assert db.one("SELECT media_purged_at FROM jobs")["media_purged_at"] is not None
    # charged on measured duration (ceil of ~30.0s)
    assert client.get("/api/me").json()["balance"]["total_minutes"] == pytest.approx(10 - 31 / 60, abs=0.02)
    # spend recorded for the circuit breaker
    assert db.one("SELECT usd FROM spend_daily")["usd"] > 0


def test_restyle_and_extra_generation_cost(client, tmp_path):
    login(client)
    done = run_job(client, tmp_path)
    jid = done["id"]
    from app import plans
    for i in range(plans.INCLUDED_GENERATIONS - 1):  # the rest of the included generations
        r = client.post(f"/api/jobs/{jid}/generate", json={"style": ["dynamic", "wholesome"][i % 2]})
        assert r.status_code == 202, r.text
        wait_for(client, jid, lambda j: j["state"] == "done")
    before = client.get("/api/me").json()["balance"]["total_minutes"]
    r = client.post(f"/api/jobs/{jid}/generate", json={"style": "brainrot", "settings": {"chat": {"density": 2}}})
    assert r.status_code == 202
    j = wait_for(client, jid, lambda j: j["state"] == "done")
    n_extra, cost = plans.INCLUDED_GENERATIONS + 1, 0.5 * plans.EXTRA_GENERATION_FACTOR  # 30 s video
    assert j["generations"][-1]["n"] == n_extra
    assert j["generations"][-1]["minutes_charged"] == pytest.approx(cost, abs=0.02)
    after = client.get("/api/me").json()["balance"]["total_minutes"]
    assert before - after == pytest.approx(cost, abs=0.02)
    chat_extra = client.get(f"/api/jobs/{jid}/chat.json?generation={n_extra}").json()
    assert chat_extra["settings"]["density"] == 2
    assert client.get(f"/api/jobs/{jid}/chat.json?generation=2").json()["style"] == "dynamic"


def test_failed_generation_refunds_extra_cost(client, tmp_path):
    login(client)
    jid = run_job(client, tmp_path)["id"]
    from app import plans
    for _ in range(plans.INCLUDED_GENERATIONS - 1):
        client.post(f"/api/jobs/{jid}/generate", json={"style": "dynamic"})
        wait_for(client, jid, lambda j: j["state"] == "done")
    before = client.get("/api/me").json()["balance"]["total_minutes"]
    client.fake.fail_chat = True
    client.post(f"/api/jobs/{jid}/generate", json={"style": "dynamic"})
    j = wait_for(client, jid, lambda j: j["state"] == "done")
    assert j["generations"][-1]["status"] == "failed"
    assert client.get("/api/me").json()["balance"]["total_minutes"] == pytest.approx(before, abs=0.001)


def test_analysis_failure_refunds_everything(client, tmp_path):
    login(client)
    client.fake.fail_vision = True
    j = run_job(client, tmp_path)
    assert j["state"] == "failed" and "refunded" in j["error"]
    assert "HTTP 500" not in j["error"]  # internal details stay internal
    assert client.get("/api/me").json()["balance"]["total_minutes"] == 10
    assert j["generations"][0]["status"] == "failed"


def test_custom_style_generation(client, tmp_path):
    login(client, "c@example.com")
    set_plan("c@example.com", "creator")
    give_minutes("c@example.com", 60)
    r = client.post("/api/styles/custom", json={"name": "Pirates", "base": "dynamic", "label": "Pirate crew",
                                                "voice": "Everyone talks like a pirate, arr, about the plunder.",
                                                "rules": ["say arr a lot"], "filler": ["arr", "yo ho"]})
    assert r.status_code == 201, r.text
    sid = r.json()["id"]
    j = run_job(client, tmp_path, custom_style_id=sid)
    assert j["state"] == "done", j
    chat = client.get(f"/api/jobs/{j['id']}/chat.json").json()
    assert chat["style"] == f"custom:{sid}" and chat["label"] == "Pirate crew"


def test_resume_after_restart(client, tmp_path):
    """A job left 'analyzing' by a crash is re-queued at startup and completes."""
    login(client)
    r = create(client)
    job = r.json()
    upload_all(client, job, tmp_path)
    worker.WORKER.queue = None  # simulate: start accepted, then the process died before running it
    r = client.post(f"/api/jobs/{job['id']}/start")
    db.run("UPDATE jobs SET status='analyzing' WHERE id=?", (job["id"],))
    worker.WORKER.queue = __import__("asyncio").PriorityQueue()
    # restart the worker inside the running loop
    client.portal.call(worker.WORKER.stop)
    client.portal.call(worker.WORKER.start)
    j = wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))
    assert j["state"] == "done"


# ---------- limits & gating ----------

def test_free_plan_limits(client):
    login(client)
    assert create(client, duration_s=11 * 60).status_code == 403
    r = create(client, style="cynical")
    assert r.status_code == 403 and r.json()["detail"] == "The cynical crowd needs a pack of minutes."
    assert client.post("/api/styles/custom", json={"name": "x", "label": "x", "voice": "a long enough voice"}
                       ).status_code == 403
    styles = client.get("/api/styles").json()
    allowed = {p["name"] for p in styles["presets"] if p["allowed"]}
    assert allowed == {"brainrot", "dynamic", "wholesome"}
    assert all({"label", "tagline", "accent"} <= set(p) for p in styles["presets"])


def test_paid_plan_limits(client):
    login(client, "p@example.com")
    set_plan("p@example.com", "creator")
    give_minutes("p@example.com", 100)
    assert create(client, duration_s=44 * 60, style="cynical").status_code == 201
    assert create(client, duration_s=46 * 60).status_code == 403
    me = client.get("/api/me").json()
    assert me["limits"]["export"] == "1080p60" and me["limits"]["green_screen"] is True
    # lapsed subscription falls back to free limits
    set_plan("p@example.com", "creator", status="canceled")
    assert client.get("/api/me").json()["plan"] == "free"


def test_custom_style_quota_and_moderation(client):
    login(client, "q@example.com")
    set_plan("q@example.com", "creator")
    body = {"name": "s", "label": "L", "voice": "a perfectly fine voice"}
    for _ in range(3):
        assert client.post("/api/styles/custom", json=body).status_code == 201
    assert client.post("/api/styles/custom", json=body).status_code == 403
    sid = client.get("/api/styles").json()["custom"][0]["id"]
    assert client.delete(f"/api/styles/custom/{sid}").status_code == 200
    client.fake.flag_words.add("badword")
    r = client.post("/api/styles/custom", json={**body, "voice": "says badword constantly"})
    assert r.status_code == 422
    assert client.post("/api/styles/custom", json=body).status_code == 201


def test_insufficient_minutes(client):
    login(client)
    db.run("UPDATE grants SET remaining_s=20")
    r = create(client)
    assert r.status_code == 402


def test_concurrency_limit_free(client):
    login(client)
    assert create(client, duration_s=20).status_code == 201
    assert create(client, duration_s=20).status_code == 429


def test_settings_whitelist(client):
    login(client)
    r = create(client, settings={"chat": {"model": "gpt-4.1"}})
    assert r.status_code == 422
    r = create(client, settings={"analysis": {"workers": 64}})
    assert r.status_code == 422
    r = create(client, settings={"chat": {"crowd_size": 500, "extra": "x" * 1000}})
    assert r.status_code == 201
    s = json.loads(db.one("SELECT settings_json FROM jobs")["settings_json"])
    assert s["chat"]["crowd_size"] == 60 and len(s["chat"]["extra"]) == 300


def test_chat_engine_v2_settings(client):
    login(client)
    ok = {"audience": "Huge", "regulars": 1.7, "humor": -1, "helpfulness": 0.9, "callbacks": False, "arcs": "true",
          "events": "all,-mod", "language": "es", "safety": "strict"}
    r = create(client, settings={"chat": ok})
    assert r.status_code == 201, r.text
    s = json.loads(db.one("SELECT settings_json FROM jobs")["settings_json"])["chat"]
    assert s["audience"] == "huge" and s["regulars"] == 1.0 and s["humor"] == 0.0 and s["arcs"] is True
    assert s["events"] == "all,-mod" and s["language"] == "es" and s["safety"] == "strict"
    for bad in ({"audience": "stadium"}, {"audience": "-5"}, {"language": "english!"}, {"safety": "off"},
                {"events": "all,teleport"}, {"model": "gpt-5.4-mini"}, {"showrunner_model": "gpt-4.1"},
                {"names": "everyone"}):
        assert create(client, settings={"chat": bad}).status_code == 422, bad


def test_wordiness_and_names_settings(client):
    login(client)
    r = create(client, settings={"chat": {"wordiness": 1.8, "names": "Creator_Only"}})
    assert r.status_code == 201, r.text
    s = json.loads(db.one("SELECT settings_json FROM jobs")["settings_json"])["chat"]
    assert s["wordiness"] == 1.0 and s["names"] == "creator_only"   # clamped / normalised
    from app import engine
    cfg = engine.build_cfg({"chat": s}, 4, "gameplay", style="cynical")
    assert cfg["chat"]["wordiness"] == 1.0 and cfg["chat"]["names"] == "creator_only"
    cfg = engine.build_cfg({}, 4, "gameplay", style="cynical")
    assert cfg["chat"]["wordiness"] == 0.35 and cfg["chat"]["names"] == "anyone"  # the crowd's own default


# Everything Make's Chat tab can send (web/js/api.js toServerSettings): the room, Advanced and the pace sliders.
MAKE_ROOM = {"audience": "tiny", "regulars": 0.9, "humor": 0.2, "helpfulness": 0.7, "callbacks": False, "arcs": False,
             "events": "all,-mod,-copypasta", "language": "es", "safety": "strict",
             "density": 1.2, "filler": 0.5, "reaction_delay": 2.0, "typing_cps": 9.0, "stream_delay": 1.5,
             "spam_waves": False, "streamer": "Pasta", "pronouns": "they/them", "extra": "chat loves the duo",
             "wordiness": 0.6, "names": "creator_only"}  # The room -> Line length, Advanced -> Who chat can name


def test_v2_settings_round_trip_through_job_and_restyle(client, tmp_path):
    """Make -> POST /api/jobs -> worker -> engine cfg -> chat.json, then a restyle that changes some of them."""
    login(client, "room@example.com")
    set_plan("room@example.com", "pro")
    give_minutes("room@example.com", 30)
    done = run_job(client, tmp_path, style="backseat", settings={"chat": MAKE_ROOM})
    assert done["state"] == "done", done
    jid = done["id"]
    chat = client.get(f"/api/jobs/{jid}/chat.json").json()
    assert chat["style"] == "backseat" and chat["engine"] == 2
    s = chat["settings"]
    for k, v in MAKE_ROOM.items():  # every key reached the engine as sent (nothing silently dropped or renamed)
        assert s[k] == v, (k, s[k], v)
    assert s["crowd_size"] == 30  # Make no longer sends crowd size: the audience preset sets the room

    # restyle: per-generation settings win over the job's, untouched ones carry over, and the new crowd's own
    # starting room fills in nothing the user already set
    r = client.post(f"/api/jobs/{jid}/generate", json={"style": "studyhall", "settings": {"chat": {
        "audience": "huge", "events": "none", "safety": "standard", "callbacks": True, "language": "auto",
        "names": "anyone"}}})
    assert r.status_code == 202, r.text
    wait_for(client, jid, lambda j: j["state"] == "done")
    gen = json.loads(db.one("SELECT settings_json FROM generations WHERE job_id=? AND n=2", (jid,))["settings_json"])
    assert gen == {"chat": {"audience": "huge", "events": "none", "safety": "standard", "callbacks": True,
                            "language": "auto", "names": "anyone"}}
    s2 = client.get(f"/api/jobs/{jid}/chat.json?generation=2").json()["settings"]
    assert s2["style"] == "studyhall" and s2["audience"] == "huge" and s2["events"] == "none"
    assert s2["safety"] == "standard" and s2["callbacks"] is True and s2["language"] == "auto"
    assert s2["regulars"] == 0.9 and s2["humor"] == 0.2 and s2["helpfulness"] == 0.7 and s2["arcs"] is False
    assert s2["names"] == "anyone"
    assert s2["wordiness"] == 0.6  # the job's, not studyhall's own 0.35
    # the generation's own settings come back on the job view too (the version chips use them)
    assert [g["style"] for g in client.get(f"/api/jobs/{jid}").json()["generations"]] == ["backseat", "studyhall"]


def test_crowd_room_defaults_apply_to_room_keys_left_out(client, tmp_path):
    """A client that leaves room keys out gets the crowd's own starting room (GET /api/styles presets[].defaults);
    Make sends the whole room as it shows it, which is the same values."""
    login(client, "room2@example.com")
    set_plan("room2@example.com", "creator")
    give_minutes("room2@example.com", 30)
    done = run_job(client, tmp_path, style="studyhall", settings={"chat": {"humor": 0.65}})
    s = client.get(f"/api/jobs/{done['id']}/chat.json").json()["settings"]
    assert s["audience"] == "small" and s["regulars"] == 0.75 and s["helpfulness"] == 0.9  # studyhall.json defaults
    assert s["humor"] == 0.65  # ...except what the user set
    assert s["events"] == "all" and s["language"] == "auto" and s["safety"] == "standard"
    assert s["callbacks"] is True and s["arcs"] is True


def test_styles_list_eight_crowds_with_their_starting_room(client):
    from app import engine
    login(client)
    presets = {p["name"]: p for p in client.get("/api/styles").json()["presets"]}
    assert set(presets) == {"brainrot", "dynamic", "cynical", "devotional", "wholesome", "sportscaster",
                            "backseat", "studyhall"}
    assert presets["backseat"]["label"] == "Backseat Pros" and presets["backseat"]["accent"] == "#3ec7ff"
    assert presets["studyhall"]["label"] == "Study Hall" and presets["studyhall"]["accent"] == "#ffb347"
    # free: 3 crowds; the two new ones are paid-only
    assert {n for n, p in presets.items() if p["allowed"]} == {"brainrot", "dynamic", "wholesome"}
    assert create(client, style="backseat").status_code == 403
    assert create(client, style="studyhall").status_code == 403
    for name, p in presets.items():  # each crowd's starting room is its style file's defaults block
        style = engine.load_preset(name)
        assert set(p["defaults"]) == set(engine.ROOM_KEYS)
        for k, v in style["defaults"]["chat"].items():
            if k in engine.ROOM_KEYS:
                assert p["defaults"][k] == v, (name, k)
    assert presets["studyhall"]["defaults"] == {"audience": "small", "regulars": 0.75, "humor": 0.4, "helpfulness": 0.9,
                                                "wordiness": 0.35}
    assert presets["backseat"]["defaults"]["wordiness"] == 0.2 and presets["brainrot"]["defaults"]["wordiness"] == 0.25
    set_plan("user@example.com", "creator")
    assert all(p["allowed"] for p in client.get("/api/styles").json()["presets"])


def test_interval_bounds(client):
    login(client)
    assert create(client, interval=2).status_code == 422
    assert create(client, interval=11).status_code == 422


def test_upload_limits(client, tmp_path):
    login(client)
    job = create(client).json()
    jid, plan = job["id"], job["upload"]
    # oversized request
    big = b"\0" * (10 * 1024 * 1024 + 1)
    assert client.put(f"/api/jobs/{jid}/audio/0", content=big).status_code == 413
    # garbage audio
    assert client.put(f"/api/jobs/{jid}/audio/0", content=b"not audio at all").status_code == 422
    # wrong segment index
    assert client.put(f"/api/jobs/{jid}/audio/5", content=b"x").status_code == 404
    # audio longer than the segment
    long = make_audio(tmp_path / "long.webm", 40)
    assert client.put(f"/api/jobs/{jid}/audio/0", content=long).status_code == 422
    # frames: wrong timestamp (too close to a regular frame / after the last one / negative), not a jpeg, count mismatch
    for bad in ("[2.1]", "[29.8]", "[31.0]", "[-1.0]"):
        r = client.post(f"/api/jobs/{jid}/frames", files=[("files", ("a.jpg", make_jpeg(1), "image/jpeg"))],
                        data={"timestamps": bad})
        assert r.status_code == 422, bad
    r = client.post(f"/api/jobs/{jid}/frames", files=[("files", ("a.jpg", b"\xff\xd8garbage", "image/jpeg"))],
                    data={"timestamps": "[2.0]"})
    assert r.status_code == 422
    r = client.post(f"/api/jobs/{jid}/frames", files=[("files", ("a.jpg", make_jpeg(1), "image/jpeg"))],
                    data={"timestamps": "[2.0, 6.0]"})
    assert r.status_code == 422
    # too-large frame dimensions
    r = client.post(f"/api/jobs/{jid}/frames", files=[("files", ("a.jpg", make_jpeg(1, (2000, 1000)), "image/jpeg"))],
                    data={"timestamps": "[2.0]"})
    assert r.status_code == 422
    # start without uploads
    assert client.post(f"/api/jobs/{jid}/start").status_code == 409
    # upload budget: shrink it and try a frame
    db.run("UPDATE jobs SET max_total_bytes=100 WHERE id=?", (jid,))
    r = client.post(f"/api/jobs/{jid}/frames", files=[("files", ("a.jpg", make_jpeg(1), "image/jpeg"))],
                    data={"timestamps": "[2.0]"})
    assert r.status_code == 413
    assert plan["max_total_bytes"] == int(1.5 * 1024 * 1024) + 1024 * 1024


def test_extra_adaptive_frames(client, tmp_path):
    """Adaptive sampling: a few optional quick looks off the regular grid, capped, never counted as regular."""
    login(client)
    job = client.post("/api/jobs", json={"duration_s": 60, "interval": 4}).json()
    jid, fr = job["id"], job["upload"]["frames"]
    assert fr["count"] == 15 and fr["extra"]["max"] == 2 and fr["extra"]["min_gap_s"] == 0.25
    post = lambda ts: client.post(f"/api/jobs/{jid}/frames", data={"timestamps": json.dumps(ts)},
                                  files=[("files", (f"{t}.jpg", make_jpeg(int(t * 10)), "image/jpeg")) for t in ts])
    assert post([12.5]).status_code == 200
    assert post([12.5, 29.1]).status_code == 200        # re-sending one counts once
    r = post([40.75])
    assert r.status_code == 422 and "at most 2" in r.text  # budget is per job, across requests
    # extras alone never satisfy the regular-frame minimum
    assert client.post(f"/api/jobs/{jid}/start").status_code == 409
    for seg in job["upload"]["audio"]["segments"]:
        data = make_audio(tmp_path / f"s{seg['seg']}.webm", seg["duration"])
        assert client.put(f"/api/jobs/{jid}/audio/{seg['seg']}", content=data).status_code == 200
    assert post(fr["timestamps"]).status_code == 200
    assert client.post(f"/api/jobs/{jid}/start").status_code == 200
    done = wait_for(client, jid, lambda j: j["state"] in ("done", "failed"))
    assert done["state"] == "done", done
    analysis = json.loads((worker.job_dir(jid) / "moments.json").read_text())
    assert analysis["analysis_version"] == 2
    assert [m["t"] for m in analysis["moments"]] == fr["timestamps"]   # one moment per regular frame, exact
    assert analysis["sampling"]["extra_frames"] == [12.5, 29.1] and analysis["sampling"]["vision_images"] == 17
    assert analysis["audio"] and "audio" in analysis["moments"][0] and analysis["story"]["acts"]


def test_v1_analysis_still_generates(client, tmp_path):
    """Analyses are kept 30 days: one written before analysis_version 2 must still restyle."""
    login(client)
    done = run_job(client, tmp_path)
    p = worker.job_dir(done["id"]) / "moments.json"
    v2 = json.loads(p.read_text())
    v1 = {k: v2[k] for k in ("duration", "width", "height", "interval", "context", "transcript")}
    v1["moments"] = [{k: m[k] for k in ("t", "event", "hype", "mood", "hooks", "static", "speech", "speech_end")}
                     for m in v2["moments"]]
    p.write_text(json.dumps(v1))
    r = client.post(f"/api/jobs/{done['id']}/generate", json={"style": "dynamic"})
    assert r.status_code in (200, 201, 202), r.text
    j = wait_for(client, done["id"], lambda j: j["generations"][-1]["status"] in ("done", "failed"))
    assert j["generations"][-1]["status"] == "done", j["generations"][-1]


def test_frames_only_after_start_rejected(client, tmp_path):
    login(client)
    done = run_job(client, tmp_path)
    r = client.post(f"/api/jobs/{done['id']}/frames", files=[("files", ("a.jpg", make_jpeg(1), "image/jpeg"))],
                    data={"timestamps": "[2.0]"})
    assert r.status_code == 409


def test_wav_segments_are_shorter(client):
    login(client, "w@example.com")
    set_plan("w@example.com", "creator")
    give_minutes("w@example.com", 30)
    job = create(client, duration_s=600, audio_format="wav").json()
    assert job["upload"]["audio"]["segment_seconds"] == 240
    assert len(job["upload"]["audio"]["segments"]) == 3


def test_jobs_are_private(client, tmp_path):
    login(client, "a@example.com")
    jid = create(client).json()["id"]
    login(client, "b@example.com")
    assert client.get(f"/api/jobs/{jid}").status_code == 404
    assert client.post(f"/api/jobs/{jid}/start").status_code == 404


def test_delete_unstarted_job_refunds(client):
    login(client)
    jid = create(client).json()["id"]
    assert client.get("/api/me").json()["balance"]["total_minutes"] == 9.5
    assert client.delete(f"/api/jobs/{jid}").status_code == 200
    assert client.get("/api/me").json()["balance"]["total_minutes"] == 10
    assert not worker.job_dir(jid).exists()


# ---------- kill switches & circuit breaker ----------

def test_pause_free_env(client, monkeypatch):
    from app import config
    login(client, "pf@example.com")
    monkeypatch.setenv("PAUSE_FREE", "1")
    config.reload()
    assert create(client).status_code == 503
    set_plan("pf@example.com", "creator")
    assert create(client).status_code == 201


def test_pause_all_env(client, monkeypatch):
    from app import config
    login(client, "pa@example.com")
    set_plan("pa@example.com", "pro")
    monkeypatch.setenv("PAUSE_ALL", "1")
    config.reload()
    assert create(client).status_code == 503


def test_spend_breaker(client):
    from app import guard
    login(client, "sb@example.com")
    guard.add_spend(15.5)  # > 60% of the $25 default cap: free paused
    assert create(client).status_code == 503
    set_plan("sb@example.com", "creator")
    assert create(client).status_code == 201
    guard.add_spend(10)    # cap reached: everyone paused
    assert create(client).status_code == 503


def test_admin_runtime_pause(client):
    login(client, "owner@example.com")
    r = client.post("/api/admin/pause", json={"pause_free": True})
    assert r.json()["paused_free"] is True
    assert create(client).status_code == 503
    client.post("/api/admin/pause", json={"pause_free": False})
    assert create(client).status_code == 201


# ---------- retention ----------

def test_retention_purges_old_jobs(client, tmp_path):
    login(client)
    done = run_job(client, tmp_path)
    jid = done["id"]
    db.run("UPDATE jobs SET analyzed_at=analyzed_at-31*86400 WHERE id=?", (jid,))
    stats = worker.janitor_pass()
    assert stats["purged"] == 1
    assert not worker.job_dir(jid).exists()
    assert client.get(f"/api/jobs/{jid}/chat.json").status_code == 404


def test_abandoned_upload_expires_and_refunds(client):
    login(client)
    jid = create(client).json()["id"]
    db.run("UPDATE jobs SET created_at=created_at-7*3600 WHERE id=?", (jid,))
    assert worker.janitor_pass()["expired"] == 1
    assert client.get("/api/me").json()["balance"]["total_minutes"] == 10
    assert client.get(f"/api/jobs/{jid}").json()["status"] == "expired"


def test_failed_job_files_purged_after_24h(client, tmp_path):
    login(client)
    client.fake.fail_vision = True
    j = run_job(client, tmp_path)
    assert worker.job_dir(j["id"]).exists()
    db.run("UPDATE jobs SET finished_at=finished_at-25*3600")
    assert worker.janitor_pass()["failed_purged"] == 1
    assert not worker.job_dir(j["id"]).exists()


def test_health(client):
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["ok"] is True and r.json()["worker"]["running"] is True


def test_plan_fallback_is_recorded_and_alerted(client, tmp_path, monkeypatch):
    """A chat whose memory plan fell back (showrunner: status "fallback") still ships, but the generation row and
    the job view say so, and the owner gets an alert: the server can retry or look into it."""
    from app import alerts, engine
    raised = []
    monkeypatch.setattr(alerts, "raise_alert", lambda kind, subject, body: raised.append((kind, subject, body)))
    real = engine.generate

    def degraded(analysis, cfg, real_msgs=None):
        chat = real(analysis, cfg, real_msgs)
        chat["plan"] = {**chat["plan"], "status": "fallback", "issues": ["show: no answer", "show try 1: timeout"]}
        return chat
    monkeypatch.setattr(engine, "generate", degraded)
    login(client, "plan@example.com")
    done = run_job(client, tmp_path)
    assert done["state"] == "done", done
    g = client.get(f"/api/jobs/{done['id']}").json()["generations"][0]
    assert g["plan_status"] == "fallback" and g["status"] == "done"
    assert db.one("SELECT plan_status FROM generations WHERE job_id=?", (done["id"],))["plan_status"] == "fallback"
    assert [k for k, _, _ in raised].count("plan_fallback") == 1 and "show: no answer" in raised[-1][2]
    assert "plan_fallback" in alerts.KINDS
    # a healthy plan is recorded as such, with no alert
    monkeypatch.setattr(engine, "generate", real)
    raised.clear()
    done = run_job(client, tmp_path)
    g = client.get(f"/api/jobs/{done['id']}").json()["generations"][0]
    assert g["plan_status"] in ("ok", "repaired", "fallback")          # always recorded
    assert ("plan_fallback" in [k for k, _, _ in raised]) == (g["plan_status"] == "fallback")  # alert iff fallback


# ---------- rebuild crew (2026-11-08): plain states for Make ----------

def test_queue_position_in_the_job_view(client):
    """A queued video says how many are ahead of it, in words Make can show as is; nothing once it runs."""
    login(client, "q1@example.com")
    ids = [create(client).json()["id"] for _ in range(1)]
    login(client, "q2@example.com")
    ids += [create(client).json()["id"]]
    login(client, "q3@example.com")
    ids += [create(client).json()["id"]]
    for k, jid in enumerate(ids):  # three videos started in order, all waiting for a spot
        db.run("UPDATE jobs SET status='queued', stage='queued', started_at=? WHERE id=?", (1000 + k, jid))
    view = client.get(f"/api/jobs/{ids[2]}").json()
    assert view["queue"] == {"ahead": 2, "message": "2 videos ahead of yours. It starts by itself, no need to wait here."}
    db.run("UPDATE jobs SET priority=0 WHERE id=?", (ids[2],))  # priority (Pro) jumps the line
    assert client.get(f"/api/jobs/{ids[2]}").json()["queue"]["ahead"] == 0
    assert client.get(f"/api/jobs/{ids[2]}").json()["queue"]["message"].startswith("Yours is next")
    db.run("UPDATE jobs SET retry_at=? WHERE id=?", (2_000_000_000, ids[2]))  # waiting out an outage instead
    assert client.get(f"/api/jobs/{ids[2]}").json()["queue"] is None
    db.run("UPDATE jobs SET status='analyzing', retry_at=NULL WHERE id=?", (ids[2],))
    assert client.get(f"/api/jobs/{ids[2]}").json()["queue"] is None


def test_start_errors_are_plain_words(client, tmp_path):
    login(client)
    job = create(client).json()
    r = client.post(f"/api/jobs/{job['id']}/start")
    assert r.status_code == 409
    assert r.json()["detail"] == "The audio didn't finish uploading (part 1 of 1 is missing). Try again."
    seg = job["upload"]["audio"]["segments"][0]
    client.put(job["upload"]["audio"]["put_url"].format(seg=0),
               content=make_audio(tmp_path / "a.webm", seg["duration"]), headers={"Content-Type": "audio/webm"})
    r = client.post(f"/api/jobs/{job['id']}/start")
    assert r.status_code == 409 and r.json()["detail"].endswith("video frames arrived. Try again.")
    assert "[" not in r.json()["detail"]
