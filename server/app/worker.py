"""In-process job worker: an asyncio priority queue, a concurrency semaphore, blocking engine calls in threads.

Queue items are ("analyze", job_id) or ("generate", generation_id). Analysis is followed by every queued
generation of that job. Interrupted work is re-queued at startup. A janitor loop enforces retention.
"""
from __future__ import annotations

import asyncio
import itertools
import json
import logging
import shutil
import threading
import traceback
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

from . import alerts, community, config, credits, db, engine, guard, integrations, ops, plans
from .db import now

log = logging.getLogger("slopchat.worker")


def _hard_exit() -> None:
    import os
    os._exit(1)  # non-zero: Railway's "On Failure" restart policy starts a fresh process


# ---------- storage layout ----------

def job_dir(job_id: str) -> Path:
    return config.get().jobs_dir / job_id


def audio_dir(job_id: str) -> Path:
    return job_dir(job_id) / "audio"


def frames_dir(job_id: str) -> Path:
    return job_dir(job_id) / "frames"


def chat_path(job_id: str, n: int) -> Path:
    return job_dir(job_id) / f"chat_{n}.json"


def frame_name(t: float) -> str:
    return f"{t:09.2f}.jpg"


def purge_media(job_id: str) -> None:
    """Drop uploaded frames/audio (and transcription caches); keep moments.json + chats."""
    for d in (audio_dir(job_id), frames_dir(job_id)):
        shutil.rmtree(d, ignore_errors=True)
    for p in job_dir(job_id).glob("transcript_*.json"):
        p.unlink(missing_ok=True)
    db.run("UPDATE jobs SET media_purged_at=? WHERE id=? AND media_purged_at IS NULL", (now(), job_id))


def purge_all(job_id: str) -> None:
    shutil.rmtree(job_dir(job_id), ignore_errors=True)
    _peek_locks.pop(job_id, None)


# ---------- the peek: what the AI just found, for Make's live progress view (GET /api/jobs/{id} "peek") ----------
# A small JSON file in the job dir (peek.json), rewritten whole as the engine reports: the lines the creator said and
# the text read off the screen per vision batch, the story once analysed, then per generation the showrunner's cast
# and running bits and the newest lines of each part. Only the job's owner can read it (jobs.read_job), it holds
# nothing the analysis/chat files don't, and it goes with the job dir. Capped at PEEK_MAX_BYTES.

PEEK_MAX_BYTES = 4096
PEEK_KEEP = 9              # newest quotes / screen reads while watching (the receipt keeps 2 of each)
_peek_locks: dict[str, threading.Lock] = {}
_peek_locks_guard = threading.Lock()


def peek_path(job_id: str) -> Path:
    return job_dir(job_id) / "peek.json"


def read_peek(job_id: str) -> dict | None:
    try:
        data = json.loads(peek_path(job_id).read_text())
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def _ptxt(s, n: int) -> str:
    s = " ".join(str(s or "").split())
    return s if len(s) <= n else s[:n - 1].rstrip(" ,.;:-") + "…"


def _pt(t) -> float | None:
    return round(float(t), 1) if isinstance(t, (int, float)) and not isinstance(t, bool) else None


def cap_peek(peek: dict) -> dict:
    """Trim a peek until it fits PEEK_MAX_BYTES: the newest finds and the summary go last."""
    def size() -> int:
        return len(json.dumps(peek, ensure_ascii=False, separators=(",", ":")).encode())

    def keep(section: str, **n) -> None:  # keep the last (or, for the cast, first) n items of lists in a section
        sec = peek.get(section)
        if isinstance(sec, dict):
            for k, v in n.items():
                if isinstance(sec.get(k), list):
                    sec[k] = sec[k][:v] if section == "cast" else sec[k][-v:]

    def drop(section: str, key: str | None = None) -> None:
        sec = peek.get(section)
        if key is None:
            peek.pop(section, None)
        elif isinstance(sec, dict):
            sec.pop(key, None)
    steps = [
        lambda: keep("write", lines=2), lambda: keep("watch", quotes=4, reads=4),
        lambda: isinstance(peek.get("story"), dict) and peek["story"].update(summary=_ptxt(peek["story"].get("summary"), 120)),
        lambda: [r.pop("bet", None) for r in (peek.get("cast") or {}).get("regulars") or [] if isinstance(r, dict)],
        lambda: keep("cast", regulars=8, bits=4), lambda: keep("watch", quotes=1, reads=1),
        lambda: drop("write"), lambda: drop("story", "summary"),
    ]
    for step in steps:
        if size() <= PEEK_MAX_BYTES:
            break
        step()
    while size() > PEEK_MAX_BYTES and len(peek) > 1:  # (can't happen with the caps above; never ship a big one)
        peek.pop(next(k for k in reversed(list(peek)) if k != "v"))
    return peek


def update_peek(job_id: str, fn) -> None:
    """Read-modify-write the job's peek under a per-job lock (a restyle may run beside another generation)."""
    with _peek_locks_guard:
        lock = _peek_locks.setdefault(job_id, threading.Lock())
    with lock:
        d = job_dir(job_id)
        if not d.is_dir():
            return  # deleted / purged meanwhile: never recreate the job dir
        cur = read_peek(job_id) or {}
        out = fn(cur)  # fn edits the peek in place, or returns a new one
        cur = cur if out is None else out
        cur["v"] = 1
        tmp = d / "peek.json.tmp"
        tmp.write_text(json.dumps(cap_peek(cur), ensure_ascii=False, separators=(",", ":")))
        tmp.replace(peek_path(job_id))


def _peek_watch(p: dict, data: dict, seen: dict) -> None:
    w = p.setdefault("watch", {"heard": 0, "read": 0, "quotes": [], "reads": []})
    for key, field, count, n in (("quotes", "q", "heard", 90), ("reads", "r", "read", 48)):
        for x in data.get(key) or []:
            text, t = _ptxt(x.get("text") if isinstance(x, dict) else "", n), _pt(x.get("t") if isinstance(x, dict) else None)
            norm = " ".join(text.lower().split())
            if not text or t is None or norm in seen[field] or (key == "reads" and norm.replace(" ", "").isdigit()):
                continue  # a HUD read on every frame (or a bare number) counts once
            seen[field].add(norm)
            w[count] += 1
            w[key] = (w[key] + [{"t": t, "text": text}])[-PEEK_KEEP:]
    w.update(done=int(data.get("done") or 0), total=int(data.get("total") or 0), upto=_pt(data.get("upto")))


def _peek_story(p: dict, story: dict) -> None:
    acts = [{"t0": _pt(a.get("t0")), "t1": _pt(a.get("t1")), "label": _ptxt(a.get("label"), 48)}
            for a in (story.get("acts") or [])[:6] if isinstance(a, dict)]
    p["story"] = {"summary": _ptxt(story.get("summary"), 280), "acts": [a for a in acts if a["t0"] is not None]}
    w = p.get("watch")
    if w:  # watching is done: the receipt keeps two of each
        w.update(quotes=w.get("quotes", [])[-2:], reads=w.get("reads", [])[-2:])


def _peek_cast(p: dict, data: dict, gen: int, avatars: dict) -> None:
    plan = data.get("plan") if isinstance(data.get("plan"), dict) else {}
    crowd = [u for u in data.get("crowd") or [] if isinstance(u, dict)]
    avatars.update({u.get("name"): u.get("avatar") for u in crowd})
    regs = []
    for x in (plan.get("cast") or [])[:12]:
        if not isinstance(x, dict) or not x.get("user"):
            continue
        bet = x.get("bet") if isinstance(x.get("bet"), dict) else None
        regs.append({"user": _ptxt(x["user"], 32), "stance": _ptxt(x.get("stance"), 32),
                     "avatar": avatars.get(x["user"]) or "#7a7d8a",
                     **({"pal": _ptxt(x["pal"], 32), "pal_type": "bestie" if x.get("pal_type") == "bestie" else "rival"}
                        if x.get("pal") else {}),
                     **({"bet": _ptxt(bet.get("text"), 64)} if bet and bet.get("text") else {})})
    bits = [{"name": _ptxt(b.get("bit"), 40), "beats": [_pt(x.get("t")) for x in (b.get("beats") or [])[:5]
                                                         if isinstance(x, dict) and _pt(x.get("t")) is not None]}
            for b in (plan.get("bits") or [])[:6] if isinstance(b, dict) and b.get("bit")]
    p["cast"] = {"gen": gen, "regulars": regs, "bits": bits, "lore": len(plan.get("lore") or []),
                 "room": sum(1 for u in crowd if not u.get("drive_by") and u.get("role") not in ("real", "creator"))}
    p.pop("write", None)
    st = p.get("story")
    if st:  # the summary has been read; the receipt is the acts
        st.pop("summary", None)


def _peek_write(p: dict, data: dict, gen: int, avatars: dict) -> None:
    lines = [{"user": _ptxt(x.get("user"), 32), "text": _ptxt(x.get("text"), 80),
              "avatar": avatars.get(x.get("user")) or "#7a7d8a"}
             for x in (data.get("lines") or [])[-4:] if isinstance(x, dict) and x.get("user") and x.get("text")]
    p["write"] = {"gen": gen, "done": int(data.get("done") or 0), "total": int(data.get("total") or 0), "lines": lines}


def peek_hook(job_id: str, gen: int | None = None):
    """cfg["_peek"] for one analysis (gen None) or one generation: engine finds -> the job's peek. Never raises."""
    seen = {"q": set(), "r": set()}
    avatars: dict[str, str] = {}

    def hook(kind: str, data: dict) -> None:
        try:
            if kind == "watch" and gen is None:
                update_peek(job_id, lambda p: _peek_watch(p, data, seen))
            elif kind == "cast" and gen is not None:
                update_peek(job_id, lambda p: _peek_cast(p, data, gen, avatars))
            elif kind == "write" and gen is not None:
                update_peek(job_id, lambda p: _peek_write(p, data, gen, avatars))
        except Exception:  # a live view must never cost the job
            log.warning("peek update failed for %s:\n%s", job_id, traceback.format_exc())
    return hook


# ---------- worker ----------

class Worker:
    def __init__(self):
        self.queue: asyncio.PriorityQueue | None = None
        self.sem: asyncio.Semaphore | None = None
        self.tasks: set[asyncio.Task] = set()
        self.loop_tasks: list[asyncio.Task] = []
        self.seq = itertools.count()
        self.running = False
        self.active = 0

    async def start(self) -> None:
        self.queue = asyncio.PriorityQueue()
        self.sem = asyncio.Semaphore(max(1, config.get().worker_concurrency))
        self.running = True
        self.resume()
        self.loop_tasks = [asyncio.create_task(self._dispatch()), asyncio.create_task(self._janitor())]

    async def stop(self) -> None:
        self.running = False
        for t in self.loop_tasks + list(self.tasks):
            t.cancel()
        await asyncio.gather(*self.loop_tasks, *self.tasks, return_exceptions=True)
        self.loop_tasks, self.tasks = [], set()

    def enqueue(self, kind: str, ident, priority: int = 1) -> None:
        if self.queue is None:
            return  # worker disabled (tests drive it manually / WORKER_ENABLED=0)
        self.queue.put_nowait((priority, next(self.seq), kind, ident))

    def enqueue_later(self, delay: float, kind: str, ident, priority: int = 1) -> None:
        if self.queue is None or not self.running:
            return
        try:
            asyncio.get_running_loop().call_later(delay, self.enqueue, kind, ident, priority)
        except RuntimeError:  # called from a worker thread
            pass

    def depth(self) -> int:
        return self.queue.qsize() if self.queue else 0

    def healthy(self) -> bool:
        """Running, and neither the dispatcher nor the janitor loop has died."""
        return self.running and bool(self.loop_tasks) and not any(t.done() for t in self.loop_tasks)

    HEAL_WINDOW_S, HEAL_LIMIT = 600, 3

    def heal(self) -> bool:
        """Restart a dead dispatcher/janitor loop in place, so the owner never has to press Restart.
        Queued work stays in the queue; job state changes are conditional, so nothing runs twice.
        If loops keep dying (HEAL_LIMIT times in HEAL_WINDOW_S) in production, exit with an error so the
        platform's on-failure restart brings up a fresh process, which re-queues interrupted work (resume)."""
        if not self.running or self.queue is None or not self.loop_tasks:
            return False
        dead = [i for i, t in enumerate(self.loop_tasks) if t.done()]
        if not dead:
            return True
        loops = [self._dispatch, self._janitor]
        for i in dead:
            t = self.loop_tasks[i]
            err = None if t.cancelled() else t.exception()
            log.error("worker loop %s died (%r); restarting it", loops[i].__name__, err)
            self.loop_tasks[i] = asyncio.create_task(loops[i]())
        t_now = now()
        self.heals = [x for x in getattr(self, "heals", []) if t_now - x < self.HEAL_WINDOW_S] + [t_now]
        if len(self.heals) >= self.HEAL_LIMIT and not config.get().dev:
            log.critical("worker loops died %d times in %d s: exiting so the platform restarts a fresh process",
                         len(self.heals), self.HEAL_WINDOW_S)
            asyncio.get_running_loop().call_later(5, _hard_exit)  # a few seconds for the owner alert to go out
            return False
        return True

    def resume(self) -> None:
        """Re-queue work interrupted by a restart. Work that was mid-run when the process died MAX_ATTEMPTS times
        is failed and refunded instead: if it is what kills the process (out of memory), re-queueing it forever
        would crash-loop the server (and re-spend on OpenAI every time) until the platform gives up restarting."""
        for j in db.all_("SELECT id, priority, status, attempts, retry_at FROM jobs WHERE status IN "
                         "('queued','analyzing')"):
            if j["status"] == "analyzing" and j["attempts"] >= MAX_ATTEMPTS:
                give_up_job(j["id"], j["attempts"])
                continue
            if j["status"] == "queued" and j["retry_at"]:  # waiting out an OpenAI outage: keep its wait and its stage
                self.enqueue_later(max(0, j["retry_at"] - now()), "analyze", j["id"], j["priority"])
                continue
            db.run("UPDATE jobs SET status='queued', stage='queued' WHERE id=?", (j["id"],))
            self.enqueue("analyze", j["id"], j["priority"])
        for g in db.all_("SELECT g.id, g.status, g.attempts, g.retry_at, j.priority FROM generations g JOIN jobs j ON "
                         "j.id=g.job_id WHERE g.status IN ('queued','running') AND j.status='ready'"):
            if g["status"] == "running" and g["attempts"] >= MAX_ATTEMPTS:
                give_up_generation(g["id"], g["attempts"])
                continue
            if g["status"] == "queued" and g["retry_at"]:  # (as above)
                self.enqueue_later(max(0, g["retry_at"] - now()), "generate", g["id"], g["priority"])
                continue
            db.run("UPDATE generations SET status='queued' WHERE id=?", (g["id"],))
            self.enqueue("generate", g["id"], g["priority"])
        sweep_interrupted_edits(0)  # one process: at startup, every window redo still 'editing' died with the old one
        reconcile_uploads()

    async def _dispatch(self) -> None:
        while self.running:
            _, _, kind, ident = await self.queue.get()
            await self.sem.acquire()
            task = asyncio.create_task(self._run(kind, ident))
            self.tasks.add(task)
            task.add_done_callback(self.tasks.discard)

    async def _run(self, kind: str, ident) -> None:
        self.active += 1
        try:
            if kind == "analyze":
                await run_analysis(ident, self)
            else:
                await run_generation(ident)
        except asyncio.CancelledError:
            raise
        except Exception:
            log.error("worker crash on %s %s:\n%s", kind, ident, traceback.format_exc())
            ops.worker_crashed(kind, ident)
        finally:
            self.active -= 1
            self.sem.release()

    async def _janitor(self) -> None:
        while self.running:
            try:
                await asyncio.to_thread(janitor_pass)
            except Exception:
                log.error("janitor failed:\n%s", traceback.format_exc())
            await asyncio.sleep(600)


WORKER = Worker()


# ---------- pipeline ----------

def _job_cfg(job, style: str | None = None, custom: dict | None = None, gen_settings: dict | None = None) -> dict:
    settings = json.loads(job["settings_json"] or "{}")
    if gen_settings:
        for sec, vals in gen_settings.items():
            settings.setdefault(sec, {}).update(vals)
    return engine.build_cfg(settings, job["interval"], job["context"], style=style, custom=custom)


def _set(job_id: str, **fields) -> None:
    keys = ", ".join(f"{k}=?" for k in fields)
    db.run(f"UPDATE jobs SET {keys} WHERE id=?", (*fields.values(), job_id))


class PublicError(RuntimeError):
    """A failure whose message is safe (and useful) to show the user."""


def _paused_for(user_id: int) -> bool:
    """The spend breaker / kill switches also hold work that was queued before they tripped: otherwise
    everything already queued would still run (and spend) after the daily cap is hit."""
    owner = db.one("SELECT * FROM users WHERE id=?", (user_id,))
    st = guard.state()
    return st["paused_all"] or (plans.for_user(owner).id == "free" and st["paused_free"])


def _defer(kind: str, ident, priority: int, job_id: str) -> None:
    with db.tx() as c:  # paused now: no longer "waiting for OpenAI" (retry_at), even if it was before
        c.execute("UPDATE jobs SET stage='paused (high demand) - will resume automatically', retry_at=NULL WHERE id=?",
                  (job_id,))
        if kind == "generate":
            c.execute("UPDATE generations SET retry_at=NULL WHERE id=?", (ident,))
    WORKER.enqueue_later(DEFER_S, kind, ident, priority)


DEFER_S = 120
MAX_ATTEMPTS = 3          # analysis / generation runs a crash may interrupt before the work is failed + refunded
INTERRUPTED = "Interrupted by a server restart. Your minutes were refunded; please try again."

# ---------- riding out an OpenAI outage ----------
# An analysis or generation that failed only because OpenAI was unavailable (engine.outage_failure: 5xx, unreachable,
# timeouts, 429s past the client's patience; never no credit, a bad key, a bad request or a refusal) goes back in the
# queue with its minutes still held, and is tried again after 1, 2, 4, 8, then 15 minutes (OUTAGE_RETRY_FIRST_S,
# doubling, until OUTAGE_RETRY_MAX_S = 30 min of waiting in all). Only then is it failed + refunded as before, with
# one owner alert (ops.outage_gave_up). Each try still goes through the pause switches / spend cap, and an outage try
# doesn't count toward MAX_ATTEMPTS (the crash-loop guard: that counts runs a crash interrupted).
OUTAGE_STAGE = "waiting for OpenAI"  # jobs.stage meanwhile; jobs.job_view adds when the next try starts
OUTAGE_ERROR = ("OpenAI (the AI service we use) was down for over {minutes}, so this couldn't be finished. "
                "Your minutes were refunded; please try again later.")


def outage_delay(retries: int) -> int | None:
    """Seconds to wait before the next try of work an OpenAI outage has already sent back `retries` times; None once
    the waits add up to OUTAGE_RETRY_MAX_S (the last wait is cut short to land on it exactly)."""
    s = config.get()
    waited = 0
    for k in range(retries + 1):
        d = min(s.outage_retry_first_s * 2 ** min(k, 30), s.outage_retry_max_s - waited)
        if d <= 0:
            return None
        if k == retries:
            return int(d)
        waited += d
    return None


def outage_waited(retries: int) -> int:
    """Seconds of waiting behind `retries` outage retries (for the owner alert)."""
    return sum(outage_delay(k) or 0 for k in range(retries))


def _outage_error(retries: int) -> str:
    m = max(1, round(outage_waited(retries) / 60))
    return OUTAGE_ERROR.format(minutes=f"{m} minute{'s' if m != 1 else ''}")


def _wait_out_outage(kind: str, row, job, usd: float) -> bool:
    """`row` (the job for "analyze", the generation for "generate") failed because OpenAI was unavailable: put it back
    in the queue for outage_delay() seconds, its minutes still held. False once it has waited OUTAGE_RETRY_MAX_S:
    then the caller fails + refunds it as before. The run that just ended was clean, so it gives back its attempt."""
    delay = outage_delay(row["outage_retries"])
    if delay is None:
        return False
    at = now() + delay
    with db.tx() as c:
        if kind == "analyze":
            ok = c.execute("UPDATE jobs SET status='queued', stage=?, retry_at=?, outage_retries=outage_retries+1, "
                           "attempts=MAX(0, attempts-1), api_usd=api_usd+? WHERE id=? AND status IN "
                           "('queued','analyzing')", (OUTAGE_STAGE, at, usd, job["id"])).rowcount
        else:
            ok = c.execute("UPDATE generations SET status='queued', retry_at=?, outage_retries=outage_retries+1, "
                           "attempts=MAX(0, attempts-1), api_usd=api_usd+? WHERE id=? AND status='running'",
                           (at, usd, row["id"])).rowcount
            c.execute("UPDATE jobs SET api_usd=api_usd+?, stage=CASE WHEN ? THEN ? ELSE stage END WHERE id=?",
                      (usd, ok, OUTAGE_STAGE, job["id"]))
    if ok:  # (not ok: deleted / expired meanwhile, nothing left to retry or refund)
        log.warning("%s %s: OpenAI unavailable, try %d again in %d s (minutes stay held)", kind, row["id"],
                    row["outage_retries"] + 1, delay)
        WORKER.enqueue_later(delay, kind, row["id"], job["priority"])
    return True


def _analysis_complete(path: Path) -> bool:
    """moments.json exists AND is a whole analysis. The engine writes it in place (not atomically), so a crash in the
    middle of that write left a truncated file that used to count as "analysis finished": the job went ready, its
    media was purged and every generation failed on the bad JSON. A broken file is removed and re-analysed."""
    if not path.exists():
        return False
    try:
        data = json.loads(path.read_text())
        if isinstance(data, dict) and isinstance(data.get("moments"), list):
            return True
    except (OSError, ValueError):
        pass
    log.warning("discarding an incomplete %s (re-analysing)", path)
    path.unlink(missing_ok=True)
    return False


def give_up_job(job_id: str, attempts: int) -> None:
    with db.tx() as c:
        if not c.execute("UPDATE jobs SET status='failed', stage='failed', error=?, finished_at=? WHERE id=? AND "
                         "status IN ('queued','analyzing')", (INTERRUPTED, now(), job_id)).rowcount:
            return
        c.execute("UPDATE generations SET status='failed', error='analysis failed', finished_at=? "
                  "WHERE job_id=? AND status IN ('waiting','queued','running')", (now(), job_id))
        credits.release(c, job_id, None, reason="refund_failed")
        for g in c.execute("SELECT id FROM generations WHERE job_id=?", (job_id,)).fetchall():
            credits.release(c, job_id, g["id"], reason="refund_failed")
    log.error("job %s was interrupted %d times mid-analysis: failed + refunded instead of re-queued", job_id, attempts)
    alerts.raise_alert("worker_crash", f"A job kept dying with the server ({attempts} restarts): stopped",
                       f"Job {job_id} was being analysed every time the server stopped unexpectedly, {attempts} times "
                       "in a row (an out-of-memory kill or a crash in the engine is the usual cause). It was failed "
                       "and refunded so it can't crash-loop the server. Check the logs around the restarts; if it "
                       "was out of memory, give the service more RAM or lower WORKER_CONCURRENCY.")


def give_up_generation(gen_id: int, attempts: int) -> None:
    with db.tx() as c:
        g = c.execute("SELECT job_id FROM generations WHERE id=?", (gen_id,)).fetchone()
        if not g or not c.execute("UPDATE generations SET status='failed', error=?, finished_at=? WHERE id=? AND "
                                  "status IN ('queued','running')", (INTERRUPTED, now(), gen_id)).rowcount:
            return
        credits.release(c, g["job_id"], gen_id, reason="refund_failed")
    log.error("generation %s was interrupted %d times: failed + refunded instead of re-queued", gen_id, attempts)
    alerts.raise_alert("worker_crash", f"A chat generation kept dying with the server ({attempts} restarts): stopped",
                       f"Generation {gen_id} (job {g['job_id']}) was running every time the server stopped "
                       f"unexpectedly, {attempts} times in a row. It was failed and refunded so it can't crash-loop "
                       "the server; the user can start it again. Check the logs around the restarts.")


def reconcile_uploads() -> None:
    """At startup no upload is in flight, so each unstarted job's byte budget is exactly what its stored segments and
    frames weigh. An audio upload reserves its budget before reading the body; one killed mid-stream by a restart
    never gave it back (and left its .part file), so the same segment re-sent afterwards could hit "Upload budget
    exceeded"."""
    db.run("UPDATE jobs SET uploaded_bytes=(SELECT COALESCE(SUM(bytes),0) FROM audio_segments a WHERE a.job_id=jobs.id)"
           " + (SELECT COALESCE(SUM(bytes),0) FROM frames f WHERE f.job_id=jobs.id) WHERE status='created'")
    for j in db.all_("SELECT id FROM jobs WHERE status='created'"):
        for d in (audio_dir(j["id"]), frames_dir(j["id"])):
            for part in d.glob(".*.part") if d.is_dir() else []:
                part.unlink(missing_ok=True)


def sweep_interrupted_edits(older_than_s: int) -> int:
    """Chat-editor window redos (editor.py) run inside a web request, so a restart kills them where they stand: the
    generation stayed 'editing' with its minutes held, and the editor's one-redo-at-a-time check then refused every
    later redo of that user with a 429 until a redo on that same job swept it (15 minutes later). Fail + refund
    them: all of them at startup (0), the stale ones from the janitor."""
    n = 0
    for r in db.all_("SELECT id, job_id FROM generations WHERE status='editing' AND created_at<=?",
                     (now() - older_than_s,)):
        with db.tx() as c:
            if c.execute("UPDATE generations SET status='failed', error=?, finished_at=? WHERE id=? AND "
                         "status='editing'", ("Interrupted. You weren't charged for it.", now(), r["id"])).rowcount:
                credits.release(c, r["job_id"], r["id"], reason="refund_failed")
                n += 1
    return n


def transcribe_all(job, rows: list, cfg: dict) -> list[dict]:
    """Blocking (engine.call runs it in a thread): the speech of every uploaded audio segment, in segment order, each
    segment's timestamps offset by where it starts (seg * segment_s), exactly as when they were sent one by one.

    A 3-hour video has 18 segments: up to TRANSCRIBE_PARALLEL of them are sent at once, and the engine's shared
    whisper-1 limiter (slopchat/openai_api.py) caps the requests in flight across every job and backs off on 429s.
    Each request keeps the client's own retries; each finished segment is cached (transcript_<seg>.json) the moment
    it is done, so a re-run after a crash or an OpenAI outage only sends the ones still missing. The first segment
    that fails for good stops the ones not sent yet (those in flight finish and are cached) and its error is raised."""
    ws = job_dir(job["id"])
    parts: dict[int, list[dict]] = {}
    todo = []
    for r in rows:
        cache = ws / f"transcript_{r['seg']}.json"
        if cache.exists():
            parts[r["seg"]] = json.loads(cache.read_text())
        else:
            todo.append(r)

    def one(r) -> tuple[int, list[dict]]:
        part = engine.transcribe_segment(audio_dir(job["id"]) / r["filename"], r["duration_s"],
                                         r["seg"] * job["segment_s"], cfg)
        tmp = ws / f"transcript_{r['seg']}.part.json"  # written whole, then renamed: a crash never leaves half a cache
        tmp.write_text(json.dumps(part))
        tmp.replace(ws / f"transcript_{r['seg']}.json")
        return r["seg"], part

    if todo:
        workers = max(1, min(config.get().transcribe_parallel, len(todo)))
        with ThreadPoolExecutor(workers, thread_name_prefix=f"transcribe-{job['id'][:8]}") as ex:
            futures = [ex.submit(one, r) for r in todo]
            try:
                for f in as_completed(futures):
                    seg, part = f.result()
                    parts[seg] = part
                    _set(job["id"], progress=round(0.05 + 0.25 * len(parts) / max(1, len(rows)), 3))
            except BaseException:
                for f in futures:
                    f.cancel()
                raise
    return [s for r in rows for s in parts[r["seg"]]]


async def run_analysis(job_id: str, worker: Worker | None = None) -> None:
    job = db.one("SELECT * FROM jobs WHERE id=?", (job_id,))
    if not job or job["status"] not in ("queued", "analyzing"):
        return
    ws = job_dir(job_id)
    moments = ws / "moments.json"
    cfg = None
    try:
        if _analysis_complete(moments):
            pass  # analysis finished before a restart; skip straight to generation
        else:
            if _paused_for(job["user_id"]):
                _defer("analyze", job_id, job["priority"], job_id)
                return
            with db.tx() as c:  # deleted / expired in the meantime -> nothing to do
                if not c.execute("UPDATE jobs SET status='analyzing', stage='transcribing', progress=0.05, error=NULL, "
                                 "attempts=attempts+1, retry_at=NULL WHERE id=? AND status IN ('queued','analyzing')",
                                 (job_id,)).rowcount:
                    return
            cfg = _job_cfg(job)
            segs: list[dict] = []
            rows = []
            if job["has_audio"]:
                rows = db.all_("SELECT * FROM audio_segments WHERE job_id=? ORDER BY seg", (job_id,))
                segs = await engine.call(transcribe_all, job, rows, cfg)  # segments in parallel, in order
            frames = sorted((r["t"], frames_dir(job_id) / frame_name(r["t"]))
                            for r in db.all_("SELECT t FROM frames WHERE job_id=?", (job_id,)))
            frames = [(t, p) for t, p in frames if p.exists()]
            if not frames:
                raise PublicError("No frames were uploaded. Your minutes were refunded.")
            _set(job_id, stage="describing", progress=0.35)
            info = {"duration": job["measured_s"] or job["declared_s"], "width": job["width"] or 1920,
                    "height": job["height"] or 1080}
            # engine reports vision batches as they finish: map them onto 0.35-0.68 of the bar
            cfg["_progress"] = lambda stage, done, total: _set(job_id, progress=round(0.35 + 0.33 * done / max(1, total), 3))
            await asyncio.to_thread(update_peek, job_id, lambda p: {})  # a fresh look for every analysis run
            cfg["_peek"] = peek_hook(job_id)  # ...and what each batch found, as it comes back
            # the uploaded audio also gives the free loudness features (peaks, silences): (start, file, format)
            audio = [(r["seg"] * job["segment_s"], audio_dir(job_id) / r["filename"], job["audio_format"])
                     for r in rows if (audio_dir(job_id) / r["filename"]).exists()]
            result = await engine.call(engine.analyze, frames, segs, info, cfg, ws, audio)
            if isinstance(result, dict) and isinstance(result.get("story"), dict):
                await asyncio.to_thread(update_peek, job_id, lambda p: _peek_story(p, result["story"]))
    except Exception as e:
        usd = cfg["_ledger"].usd if cfg else 0.0
        engine.flush_spend(cfg)  # each call was already recorded as it happened (engine.spend_ledger)
        outage = engine.outage_failure(e, cfg)
        if outage and _wait_out_outage("analyze", job, job, usd):
            return  # OpenAI is down: tried again later, minutes still held
        log.warning("analysis failed for job %s: %s", job_id, e)
        gave_up = outage and job["outage_retries"] > 0  # waited it out in vain (OUTAGE_RETRY_MAX_S=0: as before)
        error = _outage_error(job["outage_retries"]) if gave_up else _public_error(e)
        with db.tx() as c:
            # only a job that is still ours to fail gets the refund (a deleted/expired one was settled already)
            failed = c.execute("UPDATE jobs SET status='failed', stage='failed', error=?, api_usd=api_usd+?, "
                               "finished_at=?, retry_at=NULL WHERE id=? AND status IN ('queued','analyzing')",
                               (error, usd, now(), job_id)).rowcount
            if failed:
                c.execute("UPDATE generations SET status='failed', error='analysis failed', finished_at=? "
                          "WHERE job_id=? AND status IN ('waiting','queued','running')", (now(), job_id))
                credits.release(c, job_id, None, reason="refund_failed")
                for g in c.execute("SELECT id FROM generations WHERE job_id=?", (job_id,)).fetchall():
                    credits.release(c, job_id, g["id"], reason="refund_failed")
        if failed and gave_up:  # waited the whole OUTAGE_RETRY_MAX_S: one owner alert (an hour), not one per job
            ops.outage_gave_up("video's analysis", f"job {job_id}", outage_waited(job["outage_retries"]))
        return
    usd = cfg["_ledger"].usd if cfg else 0.0
    engine.flush_spend(cfg)
    with db.tx() as c:
        ok = c.execute("UPDATE jobs SET status='ready', stage='analyzed', progress=0.7, analyzed_at=COALESCE(analyzed_at, ?), "
                       "api_usd=api_usd+? WHERE id=? AND status IN ('queued','analyzing')",
                       (now(), usd, job_id)).rowcount
    if not ok:
        return  # deleted while analysing: don't resurrect it
    try:
        await asyncio.to_thread(purge_media, job_id)
    except Exception:  # retention retries this; it must not turn a finished analysis into a refund
        log.error("purge_media failed for %s:\n%s", job_id, traceback.format_exc())
    # run this job's queued generations (the first one is created with the job)
    for g in db.all_("SELECT id FROM generations WHERE job_id=? AND status='queued' ORDER BY n", (job_id,)):
        await run_generation(g["id"])


def _public_error(e: Exception) -> str:
    """Only messages written for users get through; engine/OS errors can contain paths, URLs or key hints."""
    if isinstance(e, PublicError):
        return str(e)[:300]
    return "Something went wrong while processing this video. Your minutes were refunded; please try again."


async def run_generation(gen_id: int) -> None:
    gen = db.one("SELECT * FROM generations WHERE id=?", (gen_id,))
    if not gen or gen["status"] != "queued":  # resume() turns interrupted 'running' back into 'queued'
        return
    job = db.one("SELECT * FROM jobs WHERE id=?", (gen["job_id"],))
    if not job or job["status"] != "ready":
        return
    if _paused_for(job["user_id"]):
        _defer("generate", gen_id, job["priority"], job["id"])
        return
    with db.tx() as c:  # claim it: a generation that is already running elsewhere is left alone
        if not c.execute("UPDATE generations SET status='running', attempts=attempts+1, retry_at=NULL WHERE id=? AND "
                         "status='queued'", (gen_id,)).rowcount:
            return
    _set(job["id"], stage=f"generating #{gen['n']}", progress=0.75)
    await asyncio.to_thread(update_peek, job["id"], lambda p: {k: v for k, v in p.items() if k not in ("cast", "write")})
    cfg = None
    try:
        analysis = json.loads((job_dir(job["id"]) / "moments.json").read_text())
        custom = json.loads(gen["custom_style_json"]) if gen["custom_style_json"] else None
        cfg = _job_cfg(job, style=None if custom else gen["style"], custom=custom,
                       gen_settings=json.loads(gen["settings_json"] or "{}"))
        owner = db.one("SELECT * FROM users WHERE id=?", (job["user_id"],))
        opts = json.loads(gen["real_opts_json"]) if gen["real_opts_json"] else None
        real, comment_ids = community.select_real(job["user_id"], plans.for_user(owner), opts,
                                                  job_dir(job["id"]) / "replay.json")
        cfg["_progress"] = lambda stage, done, total: _set(job["id"], progress=round(0.75 + 0.23 * done / max(1, total), 3))
        cfg["_peek"] = peek_hook(job["id"], gen["n"])  # the cast, then each part's newest lines
        chat = await engine.call(engine.generate, analysis, cfg, real)
        community.tag_sources(chat, real)
        chat["ai_label"] = "AI SLOP LIVECHAT"
        chat["job_id"] = job["id"]
        chat["generation"] = gen["n"]
        out = chat_path(job["id"], gen["n"])
        tmp = out.with_suffix(".tmp")
        tmp.write_text(json.dumps(chat, ensure_ascii=False))
        tmp.replace(out)
        usd = cfg["_ledger"].usd
        engine.flush_spend(cfg)
        plan = chat.get("plan") if isinstance(chat.get("plan"), dict) else {}
        plan_status = str(plan.get("status") or "ok")
        with db.tx() as c:
            c.execute("UPDATE generations SET status='done', api_usd=api_usd+?, message_count=?, finished_at=?, error=NULL,"
                      " real_count=?, real_comment_ids_json=?, plan_status=? WHERE id=?",
                      (usd, len(chat.get("messages", [])), now(), len(real), json.dumps(comment_ids), plan_status,
                       gen_id))
            c.execute("UPDATE jobs SET api_usd=api_usd+?, finished_at=?, stage='done', progress=1.0 WHERE id=?",
                      (usd, now(), job["id"]))
        community.mark_comments_used(comment_ids, job["id"])
        if plan_status == "fallback":  # the chat shipped with less memory: say so, loudly (the editor's redo can retry)
            issues = "; ".join(map(str, plan.get("issues") or []))[:400]
            log.error("generation %s: chat memory plan fell back: %s", gen_id, issues)
            alerts.raise_alert("plan_fallback", f"Chat memory plan fell back on job {job['id']} #{gen['n']}",
                               f"The showrunner's planning call gave nothing usable twice and the story couldn't fill "
                               f"the gap, so this chat has no running bits / lore (it still works). Issues: {issues}\n\n"
                               "Usual causes: an OpenAI outage or rate limits, or a model change. Redoing the chat "
                               "in the editor or a new generation retries it.")
    except Exception as e:
        usd = cfg["_ledger"].usd if cfg else 0.0
        engine.flush_spend(cfg)
        outage = engine.outage_failure(e, cfg)
        if outage and _wait_out_outage("generate", gen, job, usd):
            return  # OpenAI is down: tried again later, minutes still held
        log.warning("generation %s failed: %s", gen_id, e)
        gave_up = outage and gen["outage_retries"] > 0  # (as in run_analysis)
        error = _outage_error(gen["outage_retries"]) if gave_up else _public_error(e)
        with db.tx() as c:
            c.execute("UPDATE generations SET status='failed', error=?, api_usd=api_usd+?, finished_at=?, "
                      "retry_at=NULL WHERE id=?", (error, usd, now(), gen_id))
            c.execute("UPDATE jobs SET api_usd=api_usd+?, stage='generation failed', progress=1.0 WHERE id=?",
                      (usd, job["id"]))
            credits.release(c, job["id"], gen_id, reason="refund_failed")
        if gave_up:  # one owner alert an hour, however many jobs it hits
            ops.outage_gave_up("chat generation", f"job {job['id']} #{gen['n']}", outage_waited(gen["outage_retries"]))


# ---------- retention ----------

STALE_EDIT_S = 900  # = editor.STALE_EDITING_S: no window redo runs this long


def janitor_pass() -> dict:
    s = config.get()
    t = now()
    stats = {"expired": 0, "failed_purged": 0, "purged": 0}
    # abandoned uploads: refund the reservation, drop the files
    for j in db.all_("SELECT id FROM jobs WHERE status='created' AND created_at<?", (t - s.upload_expire_hours * 3600,)):
        with db.tx() as c:
            # re-checked under the write lock: a job started a moment ago must not be expired *and* refunded
            if not c.execute("UPDATE jobs SET status='expired', stage='expired', finished_at=? "
                             "WHERE id=? AND status='created'", (t, j["id"])).rowcount:
                continue
            c.execute("UPDATE generations SET status='failed', error='upload expired' WHERE job_id=?", (j["id"],))
            credits.release(c, j["id"], None, reason="refund_expired")
        purge_all(j["id"])
        stats["expired"] += 1
    # failed jobs: hard purge after 24h
    for j in db.all_("SELECT id FROM jobs WHERE status IN ('failed','expired') AND purged_at IS NULL "
                     "AND COALESCE(finished_at, created_at)<?", (t - s.failed_purge_hours * 3600,)):
        purge_all(j["id"])
        db.run("UPDATE jobs SET purged_at=?, media_purged_at=COALESCE(media_purged_at, ?) WHERE id=?", (t, t, j["id"]))
        stats["failed_purged"] += 1
    # finished jobs: media should already be gone; analysis + chats live for RETENTION_DAYS
    for j in db.all_("SELECT id FROM jobs WHERE status='ready' AND media_purged_at IS NULL"):
        purge_media(j["id"])
    for j in db.all_("SELECT id FROM jobs WHERE status='ready' AND COALESCE(analyzed_at, created_at)<? "
                     "AND NOT EXISTS (SELECT 1 FROM generations g WHERE g.job_id=jobs.id AND g.status IN "
                     "('queued','running'))", (t - s.retention_days * 86400,)):
        purge_all(j["id"])
        db.run("UPDATE jobs SET status='purged', stage='purged', purged_at=? WHERE id=?", (t, j["id"]))
        stats["purged"] += 1
    stats["edits_swept"] = sweep_interrupted_edits(STALE_EDIT_S)
    with db.tx() as c:
        c.execute("DELETE FROM magic_tokens WHERE expires_at<?", (t - 86400,))
        c.execute("DELETE FROM sessions WHERE expires_at<?", (t,))
        community.janitor(c, t)
        integrations.janitor(c, t)
        # the per-network free-signup cap only needs a week of history; handle cooldowns expire
        c.execute("UPDATE free_claims SET ip_hash=NULL WHERE ip_hash IS NOT NULL AND created_at<?", (t - 8 * 86400,))
        c.execute("DELETE FROM released_handles WHERE released_at<?", (t - 90 * 86400,))
        c.execute("DELETE FROM stripe_events WHERE created_at<?", (t - 400 * 86400,))
        c.execute("DELETE FROM waitlist WHERE created_at<?", (t - 365 * 86400,))  # privacy.md: at most 12 months
    return stats
