"""Job API: create (reserve + upload plan) -> upload audio/frames -> start -> poll -> fetch chat.json -> restyle."""
from __future__ import annotations

import asyncio
import bisect
import io
import json
import math
import os
import secrets
import sqlite3
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from . import config, credits, db, engine, guard, ops, plans, ratelimit
from .auth import current_user
from .db import now
from .community import RealIn, _spread, moderate_many, validate_real
from .styles import moderate_or_raise, resolve
from .worker import WORKER, audio_dir, chat_path, frame_name, frames_dir, job_dir, purge_all, read_peek

router = APIRouter(prefix="/api/jobs", tags=["jobs"])

MB = 1024 * 1024
SEGMENT_S = {"wav": 240.0}       # WAV is ~1.9 MB/min, so shorter segments keep each upload < 10 MB
DEFAULT_SEGMENT_S = 600.0        # compressed audio: 10-minute segments
AUDIO_EXT = {"webm": ".webm", "ogg": ".ogg", "wav": ".wav", "mp3": ".mp3", "m4a": ".m4a"}
MAX_FRAME_BYTES = 400 * 1024
MAX_FRAME_PX = 1280
MAX_FRAMES_PER_MIN = 20
EXTRA_MIN_GAP_S = 0.25          # an extra (adaptive) frame must be this far from every regular frame
MAX_REPLAY_MESSAGES = 5000      # = the most select_real() ever weaves into one generation
ACTIVE_JOB_STATUSES = ("created", "queued", "analyzing")


# ---------- helpers ----------

def get_job(job_id: str, user: sqlite3.Row) -> sqlite3.Row:
    row = db.one("SELECT * FROM jobs WHERE id=? AND user_id=?", (job_id, user["id"]))
    if not row:
        raise HTTPException(404, "Job not found.")
    return row


def active_count(c: sqlite3.Connection, user_id: int) -> int:
    s = config.get()
    jobs_active = c.execute(
        f"SELECT COUNT(*) FROM jobs WHERE user_id=? AND status IN ({','.join('?' * len(ACTIVE_JOB_STATUSES))}) "
        "AND created_at>?", (user_id, *ACTIVE_JOB_STATUSES, now() - s.upload_expire_hours * 3600)).fetchone()[0]
    gens_active = c.execute(
        "SELECT COUNT(DISTINCT g.job_id) FROM generations g JOIN jobs j ON j.id=g.job_id "
        "WHERE g.user_id=? AND g.status IN ('queued','running') AND j.status='ready'", (user_id,)).fetchone()[0]
    return jobs_active + gens_active


def too_long(plan: plans.Plan) -> str:
    """Why a video is longer than this account takes, in the site's words (Free, or bought minutes)."""
    if plan.id == "free":
        return (f"Free takes videos up to {plan.max_video_minutes} minutes. "
                "A pack of minutes takes longer ones (see Pricing).")
    return f"Videos can be up to {plan.max_video_minutes} minutes long."


def check_concurrency(c: sqlite3.Connection, user: sqlite3.Row) -> None:
    limit = plans.for_user(user).concurrent_jobs
    if active_count(c, user["id"]) >= limit:
        raise HTTPException(429, f"You can make {limit} chat{'s' if limit > 1 else ''} at a time. "
                                 "Wait for the one you're making to finish, or delete it.")


def split_style(raw: dict | None) -> tuple[dict, str | None]:
    """Allow settings.chat.style as an alias for the top-level style field."""
    raw = dict(raw or {})
    chat = raw.get("chat")
    if not isinstance(chat, dict) or "style" not in chat:
        return raw, None
    chat = dict(chat)
    style = chat.pop("style")
    raw["chat"] = chat
    return raw, str(style) if style else None


def check_content_length(request: Request) -> int:
    raw = request.headers.get("content-length")
    if raw is None:
        raise HTTPException(411, "Content-Length required.")
    try:
        n = int(raw)
    except ValueError:
        raise HTTPException(400, "Bad Content-Length.")
    if n > config.get().max_request_mb * MB:
        raise HTTPException(413, f"Each upload request must be <= {config.get().max_request_mb:g} MB.")
    return n


def upload_plan(job: sqlite3.Row) -> dict:
    times = engine.sample_times(job["declared_s"], job["interval"])
    segs = []
    if job["has_audio"]:
        for i in range(job["n_segments"]):
            start = i * job["segment_s"]
            segs.append({"seg": i, "start": start, "duration": round(min(job["segment_s"], job["declared_s"] - start), 3)})
    max_req = int(config.get().max_request_mb * MB)
    return {
        "max_total_bytes": job["max_total_bytes"],
        "max_request_bytes": max_req,
        "audio": {
            "required": bool(job["has_audio"]),
            "format": job["audio_format"],
            "file_extension": AUDIO_EXT.get(job["audio_format"] or "", ""),
            "spec": "mono, 16 kHz; webm/ogg Opus ~32 kbps preferred (WAV allowed but large)",
            "segment_seconds": job["segment_s"],
            "segments": segs,
            "put_url": f"/api/jobs/{job['id']}/audio/{{seg}}",
            "note": "PUT the raw bytes of each segment (Content-Type audio/*). Segment i must cover exactly "
                    "[start, start+duration) of the video's audio.",
        },
        "frames": {
            "interval": job["interval"],
            "width": 512,
            "format": "image/jpeg",
            "max_frame_bytes": MAX_FRAME_BYTES,
            "count": len(times),
            "max_frames": len(times),
            "timestamps": times,
            "rule": "frame k is sampled at t=(k+0.5)*interval seconds (mid-window), last one clamped to duration-0.05",
            "post_url": f"/api/jobs/{job['id']}/frames",
            "post_fields": "multipart/form-data: repeated 'files' (JPEG) + 'timestamps' (JSON array, same order)",
            "min_required_fraction": 0.8,
            "extra": {
                "max": engine.max_extra_frames(len(times)),
                "min_gap_s": EXTRA_MIN_GAP_S,
                "optional": True,
                "rule": "optional quick looks around sudden loud sounds (adaptive sampling): any t in "
                        f"(0, last timestamp - {EXTRA_MIN_GAP_S:g}] at least {EXTRA_MIN_GAP_S:g}s from every regular "
                        "timestamp, rounded to 0.01 s, posted like the others; they don't count toward the minimum",
            },
        },
        "start_url": f"/api/jobs/{job['id']}/start",
    }


def is_edit_generation(g: sqlite3.Row) -> bool:
    """Chat-editor versions (editor.py: saves are free, window redos are paid separately) don't use up the
    job's included restyles."""
    return '"_edit"' in (g["settings_json"] or "")


def _retry_in(row) -> int | None:
    """Seconds until the worker tries again work that an OpenAI outage sent back (worker.OUTAGE_STAGE); None if it
    isn't waiting for OpenAI."""
    at = row["retry_at"] if "retry_at" in row.keys() else None
    return max(0, at - now()) if at and row["status"] == "queued" else None


def outage_wait(job: sqlite3.Row, gens: list) -> dict | None:
    """{"reason": "openai", "retry_in_s", "retries", "message"} while the analysis or a generation waits out an
    OpenAI outage (worker._wait_out_outage), else None. The minutes stay held meanwhile."""
    waits = [(_retry_in(job), job)] if job["status"] in ("queued", "analyzing") else \
        [(_retry_in(g), g) for g in gens] if job["status"] == "ready" else []
    waits = [(s, r) for s, r in waits if s is not None]
    if not waits:
        return None
    secs, row = min(waits, key=lambda w: w[0])
    when = "now" if secs < 5 else f"in {secs} s" if secs < 90 else f"in {round(secs / 60)} min"
    return {"reason": "openai", "retry_in_s": secs, "retries": row["outage_retries"],
            "max_wait_s": config.get().outage_retry_max_s,  # then it is failed + refunded
            "message": f"OpenAI is having trouble, we'll retry automatically (next try {when})."}


def queue_info(job: sqlite3.Row) -> dict | None:
    """Where a queued video stands: {"ahead": n, "message"} (videos started before it with the same or a higher
    priority, still waiting), or None when it isn't waiting in the queue (not queued, or waiting out an outage:
    see "waiting"). Make shows the message as is, so it is plain words."""
    if job["status"] != "queued" or job["retry_at"]:
        return None
    ahead = db.one("SELECT COUNT(*) n FROM jobs WHERE status='queued' AND retry_at IS NULL AND id!=? AND "
                   "(priority<? OR (priority=? AND COALESCE(started_at, created_at)<=?))",
                   (job["id"], job["priority"], job["priority"], job["started_at"] or job["created_at"]))["n"]
    msg = ("Yours is next. It starts as soon as a spot is free." if ahead == 0 else
           f"{ahead} video{'s' if ahead > 1 else ''} ahead of yours. It starts by itself, no need to wait here.")
    return {"ahead": ahead, "message": msg}


def job_view(job: sqlite3.Row, with_plan: bool = False) -> dict:
    gens = db.all_("SELECT * FROM generations WHERE job_id=? ORDER BY n", (job["id"],))
    with db.read() as c:
        charged = credits.held(c, job["id"])
    active_gen = any(g["status"] in ("queued", "running") for g in gens)
    state = {"created": "awaiting_upload"}.get(job["status"], job["status"])
    if job["status"] == "ready":
        state = "generating" if active_gen else "done"
    used = sum(1 for g in gens if g["status"] != "failed" and not is_edit_generation(g))
    s = config.get()
    out = {
        "id": job["id"], "status": job["status"], "state": state, "stage": job["stage"],
        "waiting": outage_wait(job, gens),  # OpenAI outage being waited out: when the next try is (else null)
        "queue": queue_info(job),  # waiting for a free spot: how many videos are ahead (else null)
        "progress": job["progress"], "error": job["error"], "title": job["title"],
        "declared_s": job["declared_s"], "measured_s": job["measured_s"],
        "minutes_charged": round(charged / 60, 2),
        "interval": job["interval"], "context": job["context"], "has_audio": bool(job["has_audio"]),
        "api_usd": round(job["api_usd"], 5),
        "created_at": job["created_at"], "started_at": job["started_at"], "finished_at": job["finished_at"],
        "expires_at": (job["analyzed_at"] + s.retention_days * 86400) if job["analyzed_at"] else None,
        "replay": _replay_info(job["id"]),
        "included_generations_left": max(0, plans.INCLUDED_GENERATIONS - used),
        "extra_generation_minutes": round(credits.extra_generation_cost_s(job["measured_s"] or job["declared_s"]) / 60, 2),
        "generations": [{
            "n": g["n"], "style": g["style"], "custom_style_id": g["custom_style_id"], "status": g["status"],
            "error": g["error"], "api_usd": round(g["api_usd"], 5), "minutes_charged": round(g["charged_s"] / 60, 2),
            "message_count": g["message_count"], "created_at": g["created_at"], "finished_at": g["finished_at"],
            "plan_status": g["plan_status"] if "plan_status" in g.keys() else None,
            "real": json.loads(g["real_opts_json"]) if g["real_opts_json"] else None, "real_count": g["real_count"],
            "edit": (json.loads(g["settings_json"]).get("_edit") if is_edit_generation(g) else None),
            "chat_url": f"/api/jobs/{job['id']}/chat.json?generation={g['n']}" if g["status"] == "done" else None,
            "retry_in_s": _retry_in(g),  # queued again after an OpenAI outage: seconds to its next try (else null)
        } for g in gens],
    }
    if job["status"] == "created":
        uploaded = db.all_("SELECT seg FROM audio_segments WHERE job_id=?", (job["id"],))
        out["uploads"] = {"audio_segments": sorted(r["seg"] for r in uploaded),
                          "frames": db.one("SELECT COUNT(*) n FROM frames WHERE job_id=?", (job["id"],))["n"],
                          "bytes": job["uploaded_bytes"]}
    if with_plan:
        out["upload"] = upload_plan(job)
    return out


def replay_path(job_id: str):
    return job_dir(job_id) / "replay.json"


def _replay_info(job_id: str) -> dict | None:
    p = replay_path(job_id)
    if not p.exists():
        return None
    msgs = json.loads(p.read_text())
    return {"messages": len(msgs), "first_t": msgs[0]["t"] if msgs else None, "last_t": msgs[-1]["t"] if msgs else None}


# ---------- create ----------

class JobIn(BaseModel):
    duration_s: float = Field(gt=0)
    interval: float = 4.0
    context: str = "gameplay recording"
    settings: dict = Field(default_factory=dict)
    style: str | None = None
    custom_style_id: int | None = None
    has_audio: bool = True
    audio_format: Literal["webm", "ogg", "wav", "mp3", "m4a"] = "webm"
    width: int = Field(default=1920, ge=16, le=8192)
    height: int = Field(default=1080, ge=16, le=8192)
    title: str | None = None
    real: RealIn | None = None  # weave real viewer comments into the first generation


@router.post("", status_code=201)
def create_job(body: JobIn, request: Request, user: sqlite3.Row = Depends(current_user)):
    ratelimit.hit_ip("job_create_ip", request)
    ratelimit.hit("job_create_user", str(user["id"]))
    plan = plans.for_user(user)
    guard.check(plan.id)
    s = config.get()

    duration = float(body.duration_s)
    if duration > plan.max_video_minutes * 60 + 1:
        raise HTTPException(403, too_long(plan))
    if not 3.0 <= body.interval <= 10.0:
        raise HTTPException(422, "interval must be between 3 and 10 seconds.")
    raw, chat_style = split_style(body.settings)
    try:
        settings = engine.sanitize_settings(raw)
    except engine.SettingsError as e:
        raise HTTPException(422, str(e))
    settings.get("analysis", {}).pop("interval", None)  # the job's interval is authoritative
    context = engine.clean_text(settings.get("analysis", {}).pop("context", None) or body.context, 120) \
        or "gameplay recording"
    if not settings.get("analysis"):
        settings.pop("analysis", None)
    style_name, custom_id, custom = resolve(user, body.style or chat_style, body.custom_style_id)
    real_opts = validate_real(user, body.real)
    if ops.openai_blocked():  # out of OpenAI credit / bad key: don't let a creator upload a video that can't run
        raise HTTPException(503, "The AI service is unavailable right now (the owner has been told). "
                                 "Please try again later; nothing was charged.")
    moderate_or_raise(engine.user_texts(settings) + [context])

    times = engine.sample_times(duration, body.interval)
    if len(times) > MAX_FRAMES_PER_MIN * duration / 60 + 2:
        raise HTTPException(422, "Too many frames for this duration.")
    seg_s = SEGMENT_S.get(body.audio_format, DEFAULT_SEGMENT_S)
    n_segments = math.ceil(duration / seg_s) if body.has_audio else 0
    per_min = s.upload_mb_per_min_wav if (body.has_audio and body.audio_format == "wav") else s.upload_mb_per_min
    max_total = int(math.ceil(max(1.0, duration / 60) * per_min * MB) + MB)

    job_id = secrets.token_urlsafe(12)
    with db.tx() as c:
        check_concurrency(c, user)
        c.execute(
            "INSERT INTO jobs(id, user_id, status, stage, declared_s, interval, context, has_audio, audio_format,"
            " width, height, title, settings_json, segment_s, n_segments, expected_frames, max_total_bytes,"
            " priority, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (job_id, user["id"], "created", "awaiting upload", duration, float(body.interval), context,
             int(body.has_audio), body.audio_format if body.has_audio else None, body.width, body.height,
             engine.clean_text(body.title or "", 120) or None, json.dumps(settings), seg_s, n_segments,
             len(times), max_total, 0 if plan.priority else 1, now()))
        c.execute("INSERT INTO generations(job_id, user_id, n, style, custom_style_id, custom_style_json, "
                  "settings_json, status, created_at, real_opts_json) VALUES(?,?,?,?,?,?,?,?,?,?)",
                  (job_id, user["id"], 1, style_name, custom_id, json.dumps(custom) if custom else None, "{}",
                   "waiting", now(), json.dumps(real_opts) if real_opts else None))
        try:
            credits.reserve(c, user["id"], credits.cost_s(duration), job_id, reason="reserve")
        except credits.InsufficientCredits as e:
            raise HTTPException(402, f"Not enough minutes: this video {e}.")
    job_dir(job_id).mkdir(parents=True, exist_ok=True)
    return job_view(db.one("SELECT * FROM jobs WHERE id=?", (job_id,)), with_plan=True)


@router.get("")
def list_jobs(user: sqlite3.Row = Depends(current_user), limit: int = 50):
    rows = db.all_("SELECT * FROM jobs WHERE user_id=? AND status!='purged' ORDER BY created_at DESC LIMIT ?",
                   (user["id"], max(1, min(200, limit))))
    return {"jobs": [job_view(r) for r in rows]}


@router.get("/{job_id}")
def read_job(job_id: str, user: sqlite3.Row = Depends(current_user)):
    job = get_job(job_id, user)
    out = job_view(job, with_plan=job["status"] == "created")
    # what the AI just found (worker.update_peek): Make's live progress view polls this. Owner only, <= 4 KB.
    out["peek"] = read_peek(job_id) if job["status"] not in ("created", "purged", "expired") else None
    return out


# ---------- uploads ----------

def _require_uploading(job: sqlite3.Row) -> None:
    if job["status"] != "created":
        raise HTTPException(409, "This job is no longer accepting uploads.")


BUDGET_MSG = "Upload budget for this video exceeded (send smaller frames / compressed audio)."


def _locked_job(c: sqlite3.Connection, job_id: str, user_id: int) -> sqlite3.Row:
    """Re-read the job inside a write transaction: uploads/start/delete/expiry all serialise on this."""
    job = c.execute("SELECT * FROM jobs WHERE id=? AND user_id=?", (job_id, user_id)).fetchone()
    if not job:
        raise HTTPException(404, "Job not found.")
    return job


def _reserve_audio_budget(job_id: str, user_id: int, seg: int, declared: int) -> int:
    """Hold upload budget for an in-flight segment *before* reading the body, so parallel uploads can't
    overshoot the per-job byte budget (disk). Returns the bytes held (released or settled by the caller)."""
    with db.tx() as c:
        job = _locked_job(c, job_id, user_id)
        _require_uploading(job)
        old = c.execute("SELECT bytes FROM audio_segments WHERE job_id=? AND seg=?", (job_id, seg)).fetchone()
        need = max(0, declared - (old["bytes"] if old else 0))
        if job["uploaded_bytes"] + need > job["max_total_bytes"]:
            raise HTTPException(413, BUDGET_MSG)
        c.execute("UPDATE jobs SET uploaded_bytes=uploaded_bytes+? WHERE id=?", (need, job_id))
    return need


def _release_budget(job_id: str, held: int) -> None:
    if held:
        db.run("UPDATE jobs SET uploaded_bytes=MAX(0, uploaded_bytes-?) WHERE id=?", (held, job_id))


def _commit_audio(job_id: str, user_id: int, seg: int, tmp, name: str, size: int, duration: float,
                  held: int) -> None:
    """Atomically: job still uploading -> file in place -> row + byte count. A start that won the race
    makes this a 409 (the measured segment can't be swapped after billing)."""
    with db.tx() as c:
        job = _locked_job(c, job_id, user_id)
        _require_uploading(job)
        old = c.execute("SELECT bytes FROM audio_segments WHERE job_id=? AND seg=?", (job_id, seg)).fetchone()
        new_total = job["uploaded_bytes"] - held + size - (old["bytes"] if old else 0)
        if new_total > job["max_total_bytes"]:
            raise HTTPException(413, BUDGET_MSG)
        os.replace(tmp, audio_dir(job_id) / name)
        c.execute("INSERT INTO audio_segments(job_id, seg, filename, bytes, duration_s) VALUES(?,?,?,?,?) "
                  "ON CONFLICT(job_id, seg) DO UPDATE SET filename=excluded.filename, bytes=excluded.bytes, "
                  "duration_s=excluded.duration_s", (job_id, seg, name, size, duration))
        c.execute("UPDATE jobs SET uploaded_bytes=? WHERE id=?", (max(0, new_total), job_id))


@router.put("/{job_id}/audio/{seg}")
async def upload_audio(job_id: str, seg: int, request: Request, user: sqlite3.Row = Depends(current_user)):
    ratelimit.hit("upload_user", str(user["id"]))
    job = await asyncio.to_thread(get_job, job_id, user)
    _require_uploading(job)
    if not job["has_audio"]:
        raise HTTPException(409, "This job was created without audio.")
    if not 0 <= seg < job["n_segments"]:
        raise HTTPException(404, "No such audio segment.")
    declared = check_content_length(request)
    if declared == 0:
        raise HTTPException(400, "Empty upload.")
    held = await asyncio.to_thread(_reserve_audio_budget, job_id, user["id"], seg, declared)

    d = audio_dir(job_id)
    name = f"seg_{seg:03d}{AUDIO_EXT[job['audio_format']]}"
    tmp = d / f".{name}.{secrets.token_hex(4)}.part"
    limit = min(declared, int(config.get().max_request_mb * MB))
    size = 0
    committed = False
    try:
        d.mkdir(parents=True, exist_ok=True)
        with open(tmp, "wb") as f:
            async for chunk in request.stream():
                size += len(chunk)
                if size > limit:
                    raise HTTPException(413, "Segment too large.")
                f.write(chunk)
        if size == 0:
            raise HTTPException(400, "Empty upload.")
        expected = min(job["segment_s"], job["declared_s"] - seg * job["segment_s"])
        try:
            # decode at most a little past the allowed length: enough to reject, cheap on CPU
            info = await asyncio.to_thread(engine.probe_audio, tmp, job["audio_format"], expected + 3.5)
        except ValueError as e:
            raise HTTPException(422, f"Audio segment rejected: {e}.")
        if info["duration"] > expected + 3:
            raise HTTPException(422, f"Segment {seg} is longer than expected ({expected:.1f}s).")
        if seg < job["n_segments"] - 1 and info["duration"] < expected - 3:
            raise HTTPException(422, f"Segment {seg} is {info['duration']:.1f}s, expected {expected:.1f}s.")
        await asyncio.to_thread(_commit_audio, job_id, user["id"], seg, tmp, name, size, info["duration"], held)
        committed = True
    finally:
        if not committed:
            await asyncio.to_thread(_release_budget, job_id, held)
        if tmp.exists():
            tmp.unlink()
    return {"ok": True, "seg": seg, "bytes": size, "duration_s": round(info["duration"], 3)}


def _check_jpeg(data: bytes) -> None:
    """Must really be a JPEG of sane dimensions: header checked first, then fully decoded (a few ms at 512px).
    The dimension check happens before decoding, so a decompression bomb is never expanded."""
    from PIL import Image
    if not data.startswith(b"\xff\xd8"):
        raise HTTPException(422, "Frames must be JPEG.")
    try:
        with Image.open(io.BytesIO(data), formats=["JPEG"]) as im:
            w, h = im.size
            if w > MAX_FRAME_PX or h > MAX_FRAME_PX:
                raise HTTPException(422, f"Frames must be at most {MAX_FRAME_PX}px (512px wide recommended).")
            im.load()
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(422, "A frame isn't a valid JPEG.")


def _parse_timestamps(raw_ts) -> list[float]:
    try:
        if isinstance(raw_ts, str) and raw_ts.strip().startswith("["):
            stamps = json.loads(raw_ts)
            if not isinstance(stamps, list):
                raise ValueError
        else:
            stamps = [x for x in str(raw_ts or "").split(",") if x.strip()]
        out = [round(float(t), 2) for t in stamps]
    except (ValueError, TypeError):
        raise HTTPException(422, "timestamps must be a JSON array of numbers.")
    if any(t != t for t in out):
        raise HTTPException(422, "timestamps must be a JSON array of numbers.")
    return out


def _is_extra_time(t: float, regular: list[float]) -> bool:
    """A valid extra (adaptive) frame time: inside the video, before the last regular frame, clear of every one."""
    if not regular or not 0 < t <= regular[-1] - EXTRA_MIN_GAP_S:
        return False
    k = bisect.bisect_left(regular, t)
    return min(abs(regular[j] - t) for j in (k - 1, k) if 0 <= j < len(regular)) >= EXTRA_MIN_GAP_S - 1e-9


def _store_frames(job_id: str, user_id: int, blobs: dict[float, bytes], regular: set[float] | None = None,
                  max_extra: int = 0) -> int:
    """Validate + write a frame batch atomically w.r.t. start/delete. Returns frames stored so far."""
    for data in blobs.values():
        _check_jpeg(data)
    with db.tx() as c:
        job = _locked_job(c, job_id, user_id)
        _require_uploading(job)
        existing = {r["t"]: r["bytes"] for r in c.execute("SELECT t, bytes FROM frames WHERE job_id=?", (job_id,))}
        if regular is not None:  # the extra-frame budget is checked here, inside the lock: parallel posts can't beat it
            extras = {t for t in existing if t not in regular} | {t for t in blobs if t not in regular}
            if len(extras) > max_extra:
                raise HTTPException(422, f"Too many extra frames: at most {max_extra} for this video.")
        delta = sum(len(b) - existing.get(t, 0) for t, b in blobs.items())
        if job["uploaded_bytes"] + delta > job["max_total_bytes"]:
            raise HTTPException(413, BUDGET_MSG)
        d = frames_dir(job_id)
        d.mkdir(parents=True, exist_ok=True)
        for t, data in blobs.items():
            tmp = d / f".{frame_name(t)}.part"
            tmp.write_bytes(data)
            os.replace(tmp, d / frame_name(t))
            c.execute("INSERT INTO frames(job_id, t, bytes) VALUES(?,?,?) ON CONFLICT(job_id, t) DO UPDATE SET "
                      "bytes=excluded.bytes", (job_id, t, len(data)))
        c.execute("UPDATE jobs SET uploaded_bytes=uploaded_bytes+? WHERE id=?", (delta, job_id))
        return c.execute("SELECT COUNT(*) FROM frames WHERE job_id=?", (job_id,)).fetchone()[0]


@router.post("/{job_id}/frames")
async def upload_frames(job_id: str, request: Request, user: sqlite3.Row = Depends(current_user)):
    ratelimit.hit("upload_user", str(user["id"]))
    job = await asyncio.to_thread(get_job, job_id, user)
    _require_uploading(job)
    check_content_length(request)
    form = await request.form(max_files=200, max_fields=10)
    files = form.getlist("files")
    stamps = _parse_timestamps(form.get("timestamps"))
    if not files or len(files) != len(stamps) or any(isinstance(f, str) for f in files):
        raise HTTPException(422, "Send the same number of 'files' and 'timestamps'.")
    regular = sorted({round(t, 2) for t in engine.sample_times(job["declared_s"], job["interval"])})
    expected = set(regular)
    blobs: dict[float, bytes] = {}
    for f, t in zip(files, stamps):
        if t not in expected and not _is_extra_time(t, regular):
            raise HTTPException(422, f"Unexpected frame timestamp {t}; use the timestamps from the upload plan.")
        data = await f.read(MAX_FRAME_BYTES + 1)
        if len(data) > MAX_FRAME_BYTES:
            raise HTTPException(413, f"Frame at t={t} is larger than {MAX_FRAME_BYTES // 1024} KB.")
        blobs[t] = data  # a repeated timestamp keeps the last file (counted once)
    n = await asyncio.to_thread(_store_frames, job_id, user["id"], blobs, expected,
                                engine.max_extra_frames(len(regular)))
    return {"ok": True, "received": len(blobs), "frames_total": n, "frames_expected": job["expected_frames"]}


# ---------- start ----------

def billable_seconds(job: sqlite3.Row, audio_s: float | None, last_frame_t: float | None) -> float:
    """What a job is metered on: the longer of the decoded audio and the span the uploaded frames cover.
    Frames are what drive vision cost, so a short (or near-silent 1 s) audio clip can't make a long
    frame-analysed video almost free."""
    frames_span = min(job["declared_s"], (last_frame_t or 0) + job["interval"] / 2)
    return max(audio_s or 0.0, frames_span)


@router.post("/{job_id}/start")
def start_job(job_id: str, user: sqlite3.Row = Depends(current_user)):
    job = get_job(job_id, user)
    _require_uploading(job)
    plan = plans.for_user(user)
    guard.check(plan.id)
    with db.tx() as c:
        # everything below reads and flips state in one write transaction: an upload or delete racing this
        # request either lands before (and is measured) or after (and gets 409)
        job = _locked_job(c, job_id, user["id"])
        _require_uploading(job)
        segs = c.execute("SELECT * FROM audio_segments WHERE job_id=? ORDER BY seg", (job_id,)).fetchall()
        fr = c.execute("SELECT COUNT(*) n, MAX(t) last FROM frames WHERE job_id=?", (job_id,)).fetchone()
        regular = {round(t, 2) for t in engine.sample_times(job["declared_s"], job["interval"])}
        n_frames = sum(1 for r in c.execute("SELECT t FROM frames WHERE job_id=?", (job_id,)) if r["t"] in regular)
        audio_s = None
        if job["has_audio"]:
            missing = sorted(set(range(job["n_segments"])) - {r["seg"] for r in segs})
            if missing:
                parts = ", ".join(str(m + 1) for m in missing)
                raise HTTPException(409, f"The audio didn't finish uploading (part {parts} of {job['n_segments']} "
                                         "is missing). Try again.")
            audio_s = sum(r["duration_s"] for r in segs)
        if n_frames < max(1, math.ceil(0.8 * job["expected_frames"])):
            raise HTTPException(409, f"Only {n_frames} of {job['expected_frames']} video frames arrived. Try again.")
        measured = billable_seconds(job, audio_s, fr["last"])
        if measured > job["declared_s"] + max(10.0, 0.05 * job["declared_s"]):
            raise HTTPException(422, "The audio is longer than the video. Pick the video again and retry.")
        if measured > plan.max_video_minutes * 60 + 5:
            raise HTTPException(403, too_long(plan))
        try:
            credits.settle(c, user["id"], job_id, credits.cost_s(measured))
        except credits.InsufficientCredits as e:
            raise HTTPException(402, f"Not enough minutes: this video {e}.")
        c.execute("UPDATE jobs SET status='queued', stage='queued', measured_s=?, started_at=?, progress=0.02 "
                  "WHERE id=? AND status='created'", (round(measured, 3), now(), job_id))
        c.execute("UPDATE generations SET status='queued' WHERE job_id=? AND status='waiting'", (job_id,))
    WORKER.enqueue("analyze", job_id, job["priority"])
    return job_view(db.one("SELECT * FROM jobs WHERE id=?", (job_id,)))


# ---------- results ----------

@router.get("/{job_id}/chat.json")
def chat_json(job_id: str, generation: int | None = None, user: sqlite3.Row = Depends(current_user)):
    job = get_job(job_id, user)
    if generation is None:
        g = db.one("SELECT n FROM generations WHERE job_id=? AND status='done' ORDER BY n DESC LIMIT 1", (job_id,))
    else:
        g = db.one("SELECT n FROM generations WHERE job_id=? AND n=? AND status='done'", (job_id, generation))
    if not g or job["status"] == "purged":
        raise HTTPException(404, "No finished chat for that generation.")
    p = chat_path(job_id, g["n"])
    if not p.exists():
        raise HTTPException(404, "That chat has been deleted.")
    return FileResponse(p, media_type="application/json",
                        headers={"Cache-Control": "private, no-store",
                                 "Content-Disposition": f'inline; filename="chat_{job_id}_{g["n"]}.json"'})


class GenerateIn(BaseModel):
    style: str | None = None
    custom_style_id: int | None = None
    settings: dict = Field(default_factory=dict)
    real: RealIn | None = None


@router.post("/{job_id}/generate", status_code=202)
def generate(job_id: str, body: GenerateIn, user: sqlite3.Row = Depends(current_user)):
    job = get_job(job_id, user)
    if job["status"] != "ready":
        raise HTTPException(409, "The video must finish analysing first.")
    if not (job_dir(job_id) / "moments.json").exists():
        raise HTTPException(410, "This video's analysis has expired.")
    plan = plans.for_user(user)
    guard.check(plan.id)
    ratelimit.hit("generate_user", str(user["id"]))
    raw, chat_style = split_style(body.settings)
    try:
        settings = engine.sanitize_settings(raw)
    except engine.SettingsError as e:
        raise HTTPException(422, str(e))
    if "analysis" in settings:
        raise HTTPException(422, "Analysis settings can't change after analysis; start a new job instead.")
    style_name, custom_id, custom = resolve(user, body.style or chat_style, body.custom_style_id)
    real_opts = validate_real(user, body.real)
    moderate_or_raise(engine.user_texts(settings))
    with db.tx() as c:
        check_concurrency(c, user)
        rows = c.execute("SELECT n, status, settings_json FROM generations WHERE job_id=?", (job_id,)).fetchall()
        used = sum(1 for r in rows if r["status"] != "failed" and not is_edit_generation(r))
        n = max((r["n"] for r in rows), default=0) + 1
        gid = c.execute("INSERT INTO generations(job_id, user_id, n, style, custom_style_id, custom_style_json, "
                        "settings_json, status, created_at, real_opts_json) VALUES(?,?,?,?,?,?,?,?,?,?)",
                        (job_id, user["id"], n, style_name, custom_id, json.dumps(custom) if custom else None,
                         json.dumps(settings), "queued", now(),
                         json.dumps(real_opts) if real_opts else None)).lastrowid
        if used >= plans.INCLUDED_GENERATIONS:
            cost = credits.extra_generation_cost_s(job["measured_s"] or job["declared_s"])
            try:
                credits.reserve(c, user["id"], cost, job_id, gid, reason="extra_generation")
            except credits.InsufficientCredits as e:
                raise HTTPException(402, f"Not enough minutes for another restyle: it {e}.")
            c.execute("UPDATE generations SET charged_s=? WHERE id=?", (cost, gid))
    WORKER.enqueue("generate", gid, job["priority"])
    return job_view(db.one("SELECT * FROM jobs WHERE id=?", (job_id,)))


@router.put("/{job_id}/replay")
async def upload_replay(job_id: str, request: Request, offset_s: float = 0.0,
                        user: sqlite3.Row = Depends(current_user)):
    """A yt-dlp YouTube Premiere/live replay (*.live_chat.json). offset_s shifts its timestamps onto this video."""
    ratelimit.hit("replay_user", str(user["id"]))
    job = await asyncio.to_thread(get_job, job_id, user)
    if job["status"] not in ("created", "queued", "analyzing", "ready"):
        raise HTTPException(409, "This job can't take a replay any more.")
    if not -86400 <= offset_s <= 86400:  # (NaN fails this too)
        raise HTTPException(422, "offset_s out of range.")
    limit = int(config.get().max_replay_mb * MB)
    raw_len = request.headers.get("content-length")
    if raw_len is None or not raw_len.isdigit():
        raise HTTPException(411, "Content-Length required.")
    if int(raw_len) > limit:
        raise HTTPException(413, f"Replay files must be <= {config.get().max_replay_mb:g} MB.")
    chunks, size = [], 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > limit:
            raise HTTPException(413, "Replay file too large.")
        chunks.append(chunk)
    try:
        raw = b"".join(chunks).decode("utf-8")
    except UnicodeDecodeError:
        raise HTTPException(422, "Replay must be a UTF-8 *.live_chat.json file.")
    try:
        msgs = await asyncio.to_thread(engine.parse_replay, raw, float(offset_s))
    except Exception:  # malformed lines of the wrong JSON shape
        raise HTTPException(422, "That doesn't look like a YouTube *.live_chat.json replay.")
    del raw, chunks
    duration = job["measured_s"] or job["declared_s"]
    msgs = sorted((m for m in msgs if 0 <= m["t"] < duration), key=lambda m: m["t"])
    if not msgs:
        raise HTTPException(422, "No chat messages found inside the video's time range (check the file and offset).")
    # No plan weaves more than 5000 real messages into one generation: keep an even sample so a huge replay
    # can't turn into hundreds of moderation calls (shared OpenAI rate limit) or a giant file.
    msgs = _spread(msgs, MAX_REPLAY_MESSAGES)
    try:
        msgs = await asyncio.to_thread(moderate_many, msgs)
    except Exception:
        raise HTTPException(503, "Couldn't check the replay messages right now, try again shortly.")
    p = replay_path(job_id)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(msgs, ensure_ascii=False))
    tmp.replace(p)
    return {"ok": True, **_replay_info(job_id)}


@router.delete("/{job_id}/replay")
def delete_replay(job_id: str, user: sqlite3.Row = Depends(current_user)):
    get_job(job_id, user)
    replay_path(job_id).unlink(missing_ok=True)
    return {"ok": True}


@router.delete("/{job_id}")
def delete_job(job_id: str, user: sqlite3.Row = Depends(current_user)):
    """Delete a job's files now. Unstarted jobs get their reserved minutes back."""
    get_job(job_id, user)
    with db.tx() as c:
        # decided on the state *inside* the transaction: a start racing this delete can't get both the
        # analysis and the refund
        job = _locked_job(c, job_id, user["id"])
        if job["status"] in ("queued", "analyzing") or c.execute(
                "SELECT 1 FROM generations WHERE job_id=? AND status IN ('queued','running')", (job_id,)).fetchone():
            raise HTTPException(409, "Wait for the job to finish before deleting it.")
        if job["status"] == "created":
            credits.release(c, job_id, None, reason="refund_cancelled")
        c.execute("UPDATE jobs SET status='purged', stage='deleted', purged_at=? WHERE id=?", (now(), job_id))
        c.execute("UPDATE generations SET status='failed', error='deleted' WHERE job_id=? AND status='waiting'",
                  (job_id,))
    purge_all(job_id)
    return {"ok": True}
