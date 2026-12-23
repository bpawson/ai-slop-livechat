"""Regression tests for the money / credit-integrity audit (metering, races, Stripe ordering, refunds)."""
import asyncio
import json
import struct
import time

import pytest
import stripe
from conftest import WEBHOOK_SECRET, give_minutes, login, make_audio, make_jpeg, upload_all
from fastapi.testclient import TestClient

from app import billing, config, credits, db, engine, worker


# ---------- fixtures / helpers ----------

@pytest.fixture
def quiet(env, fake_openai, monkeypatch):
    """Like `client`, but the in-process worker is off so tests can drive (and interleave) the pipeline."""
    monkeypatch.setenv("WORKER_ENABLED", "0")
    config.reload()
    from app import auth, main
    links: list[str] = []
    monkeypatch.setattr(auth, "send_magic_link", lambda to, link: links.append(link))
    with TestClient(main.create_app(), base_url="http://testserver") as c:
        c.links, c.fake = links, fake_openai
        yield c


def new_job(client, **kw):
    body = {"duration_s": 30, "interval": 4, "context": "gameplay"}
    body.update(kw)
    r = client.post("/api/jobs", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def upload_frames(client, job):
    ts = job["upload"]["frames"]["timestamps"]
    files = [("files", (f"f{i}.jpg", make_jpeg(i), "image/jpeg")) for i in range(len(ts))]
    r = client.post(job["upload"]["frames"]["post_url"], files=files, data={"timestamps": json.dumps(ts)})
    assert r.status_code == 200, r.text


def lying_webm(tmp_path, real_s: float, header_s: float) -> bytes:
    """A real Opus/WebM file whose Segment Duration element claims `header_s` seconds."""
    data = make_audio(tmp_path / "real.webm", real_s)
    i = data.find(b"\x44\x89\x88")  # Duration, 8-byte float, in TimecodeScale (ms) units
    assert i > 0
    return data[:i + 3] + struct.pack(">d", header_s * 1000.0) + data[i + 11:]


def held_s(job_id):
    with db.read() as c:
        return credits.held(c, job_id)


def signed_event(etype, obj, created=None, eid=None):
    eid = eid or f"evt_{time.time_ns()}"
    event = {"id": eid, "object": "event", "type": etype, "data": {"object": obj}}
    if created is not None:
        event["created"] = created
    body = json.dumps(event)
    ts = int(time.time())
    sig = stripe.WebhookSignature._compute_signature(f"{ts}.{body}", WEBHOOK_SECRET)
    return body, {"Stripe-Signature": f"t={ts},v1={sig}", "Content-Type": "application/json"}


def send(client, etype, obj, created=None, eid=None):
    body, headers = signed_event(etype, obj, created, eid)
    r = client.post("/api/webhooks/stripe", content=body, headers=headers)
    assert r.status_code == 200, r.text
    return r


def link(email, cus):
    db.run("UPDATE users SET stripe_customer_id=? WHERE email=?", (cus, email))


def line(price, amount=900, proration=False, start=None, end=None, new_shape=True):
    end = end or int(time.time()) + 30 * 86400
    ln = {"amount": amount, "period": {"start": start or end - 30 * 86400, "end": end}}
    if new_shape:
        ln["pricing"] = {"price_details": {"price": price}}
        ln["parent"] = {"subscription_item_details": {"proration": proration}}
    else:
        ln["price"] = {"id": price}
        ln["proration"] = proration
    return ln


def inv(inv_id, cus, lines, reason="subscription_cycle", sub="sub_1", pi=None):
    d = {"id": inv_id, "object": "invoice", "customer": cus, "billing_reason": reason,
         "parent": {"subscription_details": {"subscription": sub}}, "lines": {"data": lines}}
    if pi:
        d["payment_intent"] = pi
    return d


def me(client):
    return client.get("/api/me").json()


# ---------- metering ----------

def test_audio_duration_header_cannot_undercharge(quiet, tmp_path):
    """A WebM whose header says 1 s but holds 60 s of audio is measured by decoding, not by the header."""
    login(quiet)
    job = new_job(quiet, duration_s=5)
    fake = lying_webm(tmp_path, 60, 1)
    r = quiet.put(f"/api/jobs/{job['id']}/audio/0", content=fake, headers={"Content-Type": "audio/webm"})
    assert r.status_code == 422 and "longer than expected" in r.json()["detail"]
    (tmp_path / "lie.webm").write_bytes(fake)
    assert engine.probe_audio(tmp_path / "lie.webm", "webm")["duration"] == pytest.approx(60, abs=0.1)


def test_short_audio_is_billed_on_frame_span(quiet, tmp_path):
    """Declare 60 s, upload every frame but only 2 s of audio: still billed for the 60 s the frames cover."""
    login(quiet)
    job = new_job(quiet, duration_s=60)
    upload_frames(quiet, job)
    r = quiet.put(f"/api/jobs/{job['id']}/audio/0", content=make_audio(tmp_path / "s.webm", 2),
                  headers={"Content-Type": "audio/webm"})
    assert r.status_code == 200, r.text
    r = quiet.post(f"/api/jobs/{job['id']}/start")
    assert r.status_code == 200, r.text
    assert r.json()["measured_s"] == pytest.approx(60, abs=0.01)
    assert held_s(job["id"]) == 60


def test_wrong_container_and_playlists_rejected(quiet, tmp_path):
    """The demuxer is forced from the declared format: an Ogg file, an HLS playlist (SSRF / local-file reads in
    ffmpeg) or random text can't be uploaded as 'webm'."""
    login(quiet)
    job = new_job(quiet)
    url = f"/api/jobs/{job['id']}/audio/0"
    ogg = make_audio(tmp_path / "a.ogg", 5, "ogg")
    hls = b"#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\nfile:///etc/passwd\n#EXT-X-ENDLIST\n"
    for body in (ogg, hls, b"hello world" * 100):
        r = quiet.put(url, content=body, headers={"Content-Type": "audio/webm"})
        assert r.status_code == 422, r.text
    assert db.one("SELECT uploaded_bytes FROM jobs WHERE id=?", (job["id"],))["uploaded_bytes"] == 0


def test_upload_racing_start_is_rejected(quiet, tmp_path, monkeypatch):
    """Once start has measured and billed the audio, a segment upload that was still in flight can't swap in
    a longer file (it would be transcribed but never billed)."""
    login(quiet)
    job = new_job(quiet)
    jid = job["id"]
    upload_frames(quiet, job)
    good = make_audio(tmp_path / "g.webm", 30)
    assert quiet.put(f"/api/jobs/{jid}/audio/0", content=good, headers={"Content-Type": "audio/webm"}).status_code == 200
    real_probe = engine.probe_audio

    def probe_then_start_wins(path, fmt=None, max_s=None):
        info = real_probe(path, fmt, max_s)
        db.run("UPDATE jobs SET status='queued' WHERE id=?", (jid,))  # start committed meanwhile
        return info

    monkeypatch.setattr(engine, "probe_audio", probe_then_start_wins)
    other = make_audio(tmp_path / "o.webm", 29)
    r = quiet.put(f"/api/jobs/{jid}/audio/0", content=other, headers={"Content-Type": "audio/webm"})
    assert r.status_code == 409
    seg = db.one("SELECT * FROM audio_segments WHERE job_id=?", (jid,))
    assert seg["bytes"] == len(good)
    assert (worker.audio_dir(jid) / seg["filename"]).read_bytes() == good
    assert not list(worker.audio_dir(jid).glob(".*.part"))


def test_upload_budget_reserved_before_body_and_released_on_failure(quiet, tmp_path):
    login(quiet)
    job = new_job(quiet)
    jid = job["id"]
    cap = db.one("SELECT max_total_bytes FROM jobs WHERE id=?", (jid,))["max_total_bytes"]
    db.run("UPDATE jobs SET uploaded_bytes=? WHERE id=?", (cap - 100, jid))
    audio = make_audio(tmp_path / "a.webm", 30)
    r = quiet.put(f"/api/jobs/{jid}/audio/0", content=audio, headers={"Content-Type": "audio/webm"})
    assert r.status_code == 413
    assert db.one("SELECT uploaded_bytes FROM jobs WHERE id=?", (jid,))["uploaded_bytes"] == cap - 100
    db.run("UPDATE jobs SET uploaded_bytes=0 WHERE id=?", (jid,))
    r = quiet.put(f"/api/jobs/{jid}/audio/0", content=b"\x1a\x45\xdf\xa3" + b"\0" * 5000,
                  headers={"Content-Type": "audio/webm"})
    assert r.status_code == 422
    assert db.one("SELECT uploaded_bytes FROM jobs WHERE id=?", (jid,))["uploaded_bytes"] == 0


def _started_job(client, tmp_path, **kw):
    login(client)
    job = new_job(client, **kw)
    upload_all(client, job, tmp_path)
    r = client.post(f"/api/jobs/{job['id']}/start")
    assert r.status_code == 200, r.text
    return job["id"]


def test_job_deleted_or_expired_mid_analysis_is_not_resurrected(quiet, tmp_path, monkeypatch):
    jid = _started_job(quiet, tmp_path)
    real_analyze = engine.analyze

    def analyze_while_purged(*a, **k):
        db.run("UPDATE jobs SET status='purged' WHERE id=?", (jid,))
        return real_analyze(*a, **k)

    monkeypatch.setattr(engine, "analyze", analyze_while_purged)
    asyncio.run(worker.run_analysis(jid))
    row = db.one("SELECT status FROM jobs WHERE id=?", (jid,))
    assert row["status"] == "purged"
    assert db.one("SELECT status FROM generations WHERE job_id=?", (jid,))["status"] == "queued"  # never ran


def test_purged_job_is_not_analysed(quiet, tmp_path):
    jid = _started_job(quiet, tmp_path)
    db.run("UPDATE jobs SET status='purged' WHERE id=?", (jid,))
    asyncio.run(worker.run_analysis(jid))
    assert quiet.fake.calls["transcribe"] == 0


def test_janitor_cannot_expire_a_job_started_after_its_scan(quiet, tmp_path, monkeypatch):
    jid = _started_job(quiet, tmp_path)
    before = held_s(jid)
    real_all = db.all_

    def stale_scan(sql, args=()):
        if sql.startswith("SELECT id FROM jobs WHERE status='created'"):
            return [{"id": jid}]  # the janitor read the job just before start() committed
        return real_all(sql, args)

    monkeypatch.setattr(worker.db, "all_", stale_scan)
    worker.janitor_pass()
    assert db.one("SELECT status FROM jobs WHERE id=?", (jid,))["status"] == "queued"
    assert held_s(jid) == before > 0


def test_delete_after_start_refunds_nothing(quiet, tmp_path):
    jid = _started_job(quiet, tmp_path)
    total = me(quiet)["balance"]["total_minutes"]
    assert quiet.delete(f"/api/jobs/{jid}").status_code == 409
    assert me(quiet)["balance"]["total_minutes"] == total


def test_spend_breaker_holds_already_queued_work(quiet, tmp_path):
    jid = _started_job(quiet, tmp_path)
    db.set_flag("pause_all", "1")
    asyncio.run(worker.run_analysis(jid))
    j = db.one("SELECT status, stage FROM jobs WHERE id=?", (jid,))
    assert j["status"] == "queued" and "paused" in j["stage"]
    assert quiet.fake.calls["transcribe"] == 0
    db.set_flag("pause_all", None)
    asyncio.run(worker.run_analysis(jid))
    assert db.one("SELECT status FROM jobs WHERE id=?", (jid,))["status"] == "ready"


def test_generation_runs_once(quiet, tmp_path):
    jid = _started_job(quiet, tmp_path)
    asyncio.run(worker.run_analysis(jid))
    gid = db.one("SELECT id FROM generations WHERE job_id=?", (jid,))["id"]
    calls = quiet.fake.calls["chat_json"]
    db.run("UPDATE generations SET status='running' WHERE id=?", (gid,))  # another task is on it
    asyncio.run(worker.run_generation(gid))
    assert quiet.fake.calls["chat_json"] == calls


def test_analysis_error_message_never_leaks_internals(quiet, tmp_path, monkeypatch):
    jid = _started_job(quiet, tmp_path)

    def boom(*a, **k):
        raise FileNotFoundError("[Errno 2] No such file: '/var/lib/slopchat/jobs/x/secret' key=sk-abc")

    monkeypatch.setattr(engine, "analyze", boom)
    asyncio.run(worker.run_analysis(jid))
    j = quiet.get(f"/api/jobs/{jid}").json()
    assert j["status"] == "failed" and "/var" not in j["error"] and "sk-" not in j["error"]
    assert "refunded" in j["error"] and j["minutes_charged"] == 0


# ---------- refunds / disputes vs held credits ----------

def _pack_user(client, email, cus, pi):
    login(client, email)
    link(email, cus)
    uid = db.one("SELECT id FROM users WHERE email=?", (email,))["id"]
    send(client, "checkout.session.completed", {
        "id": f"cs_{pi}", "mode": "payment", "customer": cus, "payment_intent": pi, "payment_status": "paid",
        "currency": "usd", "amount_subtotal": 1000,
        "metadata": {"user_id": str(uid), "kind": "pack", "pack": "pack150"}})
    return uid


def test_partial_refund_caps_credits_held_by_a_running_job(quiet):
    uid = _pack_user(quiet, "pr@example.com", "cus_pr", "pi_pr")
    with db.tx() as c:
        credits.reserve(c, uid, 9600, "job_hold")  # the free 10 and the whole 150-min pack are held by a job
    send(quiet, "charge.refunded", {"id": "ch", "customer": "cus_pr", "payment_intent": "pi_pr",
                                    "amount": 1000, "amount_refunded": 500, "refunded": False})
    with db.tx() as c:
        credits.release(c, "job_hold", reason="refund_failed")  # the job fails afterwards
    assert me(quiet)["balance"]["pack_minutes"] == 75 and me(quiet)["balance"]["free_minutes"] == 10  # not 150


def test_full_refund_then_release_forfeits(quiet):
    uid = _pack_user(quiet, "fr@example.com", "cus_fr", "pi_fr")
    with db.tx() as c:
        credits.reserve(c, uid, 3600, "job_hold2")  # the free 10, then 50 of the pack
    send(quiet, "charge.refunded", {"id": "ch2", "customer": "cus_fr", "payment_intent": "pi_fr",
                                    "amount": 1000, "amount_refunded": 1000, "refunded": True})
    with db.tx() as c:
        assert credits.release(c, "job_hold2") == 600  # the free 10 come back; the refunded pack part does not
    assert me(quiet)["balance"]["pack_minutes"] == 0
    assert db.one("SELECT 1 FROM ledger WHERE reason='forfeit:refund' AND user_id=?", (uid,))


def test_dispute_revokes_remaining_minutes(quiet):
    _pack_user(quiet, "dp@example.com", "cus_dp", "pi_dp")
    assert me(quiet)["balance"]["pack_minutes"] == 150
    send(quiet, "charge.dispute.created", {"id": "dp_1", "object": "dispute", "charge": "ch_dp",
                                           "payment_intent": "pi_dp", "amount": 1000})
    assert me(quiet)["balance"]["pack_minutes"] == 0


# ---------- subscriptions: upgrades, downgrades, ordering ----------

def _subscribe(client, email, cus, price="price_creator", sub="sub_1", created=None):
    login(client, email)
    link(email, cus)
    send(client, "invoice.paid", inv(f"in_{cus}", cus, [line(price)], reason="subscription_create", sub=sub),
         created=created)


def test_upgrade_late_in_period_is_prorated(quiet):
    _subscribe(quiet, "up@example.com", "cus_up")
    day = 86400
    db.run("UPDATE grants SET created_at=?, expires_at=? WHERE kind='plan'",
           (int(time.time()) - 29 * day, int(time.time()) + day + billing.PLAN_GRACE_S))
    end = int(time.time()) + day
    send(quiet, "invoice.paid", inv("in_up2", "cus_up", [
        line("price_creator", -30, proration=True, start=int(time.time()), end=end),
        line("price_pro", 80, proration=True, start=int(time.time()), end=end)], reason="subscription_update"))
    m = me(quiet)
    assert m["plan"] == "pro"
    # 1/30 of the 380 extra minutes, not all of them
    assert m["balance"]["plan_minutes"] == pytest.approx(120 + 380 / 30, abs=0.2)
    # the same upgrade invoice delivered again under a new event id adds nothing
    send(quiet, "invoice.paid", inv("in_up2", "cus_up", [line("price_pro", 80, proration=True)],
                                    reason="subscription_update"))
    assert me(quiet)["balance"]["plan_minutes"] == pytest.approx(120 + 380 / 30, abs=0.2)


def test_renewal_with_proration_lines_grants_the_new_plan(quiet):
    _subscribe(quiet, "rn@example.com", "cus_rn")
    send(quiet, "invoice.paid", inv("in_rn2", "cus_rn", [
        line("price_creator", -450, proration=True, new_shape=False),
        line("price_pro", 1200, proration=True, new_shape=False),
        line("price_pro", 2400, end=int(time.time()) + 60 * 86400, new_shape=False)]))
    m = me(quiet)
    assert m["plan"] == "pro" and m["balance"]["plan_minutes"] == 500


def test_downgrade_claws_back_unused_share(quiet):
    _subscribe(quiet, "dn@example.com", "cus_dn", price="price_pro")
    day = 86400
    db.run("UPDATE grants SET created_at=?, expires_at=? WHERE kind='plan'",
           (int(time.time()) - 15 * day, int(time.time()) + 15 * day + billing.PLAN_GRACE_S))
    sub = {"id": "sub_1", "object": "subscription", "customer": "cus_dn", "status": "active",
           "items": {"data": [{"price": {"id": "price_creator"}, "current_period_end": int(time.time()) + 15 * day}]}}
    send(quiet, "customer.subscription.updated", sub)
    m = me(quiet)
    assert m["plan"] == "creator"
    assert m["balance"]["plan_minutes"] == pytest.approx(500 - 380 / 2, abs=0.2)
    send(quiet, "customer.subscription.updated", sub)  # a second update: nothing more taken
    assert me(quiet)["balance"]["plan_minutes"] == pytest.approx(500 - 380 / 2, abs=0.2)


def test_late_invoice_event_does_not_revive_cancelled_subscription(quiet):
    t0 = int(time.time())
    _subscribe(quiet, "oo@example.com", "cus_oo", created=t0)
    sub = {"id": "sub_1", "object": "subscription", "customer": "cus_oo", "status": "canceled"}
    send(quiet, "customer.subscription.deleted", sub, created=t0 + 100)
    # Stripe retries an older invoice.paid (our server was down when it was first sent)
    send(quiet, "invoice.paid", inv("in_old", "cus_oo", [line("price_creator")]), created=t0 + 50)
    m = me(quiet)
    assert m["plan"] == "free" and m["subscription"]["status"] == "canceled"
    assert m["balance"]["plan_minutes"] == 120  # they did pay for that invoice


def test_restyle_charge_uses_billed_duration(quiet, tmp_path):
    """Extra generations are priced off the billed duration, so a 2 s audio clip doesn't make them ~free."""
    login(quiet)
    give_minutes("user@example.com", 30)
    job = new_job(quiet, duration_s=60)
    upload_frames(quiet, job)
    quiet.put(f"/api/jobs/{job['id']}/audio/0", content=make_audio(tmp_path / "s.webm", 2),
              headers={"Content-Type": "audio/webm"})
    j = quiet.post(f"/api/jobs/{job['id']}/start").json()
    from app import plans
    assert j["extra_generation_minutes"] == pytest.approx(1.0 * plans.EXTRA_GENERATION_FACTOR, abs=0.01)


def test_concurrent_reservations_never_overdraw(quiet):
    """20 threads race to reserve 60 s each from a 600 s balance: exactly 10 win, the balance never goes below 0."""
    import threading
    login(quiet, "race@example.com")
    uid = db.one("SELECT id FROM users WHERE email='race@example.com'")["id"]
    wins, losses = [], []

    def go(i):
        try:
            with db.tx() as c:
                credits.reserve(c, uid, 60, f"race{i}")
            wins.append(i)
        except credits.InsufficientCredits:
            losses.append(i)

    threads = [threading.Thread(target=go, args=(i,)) for i in range(20)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(wins) == 10 and len(losses) == 10
    assert db.one("SELECT MIN(remaining_s) m FROM grants WHERE user_id=?", (uid,))["m"] == 0
    assert db.one("SELECT SUM(amount_s) s FROM holds WHERE user_id=?", (uid,))["s"] == 600
