"""Chat editor API: save a hand-edited chat as a new generation, and "redo this part" (regenerate one window).

Both create a new `generations` row whose settings_json carries an `_edit` marker:
  {"_edit": {"from": <source n>, "kind": "save"|"window", "window": [t0, t1]?}}
Edit generations never go through the worker queue and don't use up the job's included restyles
(jobs.is_edit_generation). Saves are free; a window regeneration costs
EXTRA_GENERATION_FACTOR x window minutes (min 3 s), held per generation and refunded if it fails.

Honesty rules for saves (the ✅ badge must stay true):
- a crowd entry may have role "real" only if it was a real viewer in the source generation;
- a message by a real viewer must be one of their real messages from the source, word for word (it may be moved
  or deleted, never rewritten or reassigned); kind "real" is only accepted for those;
- kind "creator" belongs to the crowd entry with role "creator" (the video's creator typing in their own chat).
Everything is stored as plain text; the frontend renders it with textContent / fillText.

Engine v2's optional fields survive a save, but none of them is free text (nothing new slips past moderation):
- reply_to (who a line answers; its text starts "@name") is kept only if it names another chatter in the saved crowd
  and the line still starts with "@<that name>"; a stale one (chatter deleted / renamed away, "@" edited out, now
  replying to themself) is dropped silently. A reply_to that isn't text is a 422.
- tag (punchline, callback, latecomer, ...) is kept only if it matches TAG; anything else is dropped silently, so a
  buggy client never loses a save over a label. A tag the source never used is moderated like a new line.
- source (where a real viewer's comment came from) never comes from the client: real viewers' crowd entries and
  messages get it from the source generation (one of SOURCES). A real viewer's line keeps the source's reply_to / tag.
- top-level metadata (incl. engine, language, safety) is copied from the source generation, never from the client.
"""
from __future__ import annotations

import json
import logging
import math
import re
import sqlite3
from collections import Counter

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from . import credits, db, engine, guard, plans, ratelimit
from .auth import current_user
from .db import now
from .jobs import get_job, job_view, split_style
from .styles import moderate_or_raise, resolve
from .worker import PublicError, _job_cfg, _public_error, chat_path, job_dir

log = logging.getLogger("slopchat.editor")
router = APIRouter(prefix="/api/jobs", tags=["editor"])

# limits
MAX_MESSAGES = 20_000
MAX_TEXT = 180
MAX_USER = 22
MAX_PERSONA = 200
MAX_PINNED = 20
MAX_CROWD_EXTRA = 20             # new (non-real) chatters a save may add to the source crowd
MAX_NEW_TEXTS = 2_000            # changed / added lines checked by moderation per save
MAX_EDIT_VERSIONS = 100          # edit generations per job (saves + window redos)
MAX_BODY = 4 * 1024 * 1024       # a 20k-message chat is ~2 MB of JSON
MAX_WINDOW_S = 120.0
MIN_WINDOW_S = 2.0
MIN_WINDOW_COST_S = 3            # 0.05 min
STALE_EDITING_S = 900            # a window redo still "editing" after this died with the process: refund it

ROLES = ("viewer", "member", "mod", "real", "creator")
KINDS = ("ai", "filler", "spam", "real", "creator")
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
HTML_TAG = re.compile(r"<\s*/?\s*[a-zA-Z!?]")  # "<3" is fine, "<b>" / "</div>" / "<!--" are not
TAG = re.compile(r"^[a-z][a-z0-9_-]{0,23}$")     # a message's tag: a short lowercase label, never prose
SOURCES = ("dropbox", "discord", "youtube", "paste", "webhook", "replay")  # community.tag_sources()
META = ("version", "engine", "style", "label", "duration", "seed", "accent", "settings", "plan", "story", "language",
        "safety")

ratelimit.LIMITS.setdefault("chat_save_user", (120, 3600))
ratelimit.LIMITS.setdefault("regen_window_user", (30, 3600))


def is_edit(settings_json: str | None) -> bool:
    try:
        return "_edit" in json.loads(settings_json or "{}")
    except ValueError:
        return False


# ---------- shared ----------

def _source(job_id: str, user: sqlite3.Row, n: int) -> tuple[sqlite3.Row, sqlite3.Row, dict]:
    job = get_job(job_id, user)
    if job["status"] != "ready":
        raise HTTPException(409, "This video isn't ready for editing.")
    gen = db.one("SELECT * FROM generations WHERE job_id=? AND n=?", (job_id, n))
    if not gen or gen["status"] != "done":
        raise HTTPException(404, "No finished chat for that generation.")
    p = chat_path(job_id, n)
    if not p.exists():
        raise HTTPException(410, "That chat has been deleted.")
    return job, gen, json.loads(p.read_text())


def _duration(job: sqlite3.Row, chat: dict) -> float:
    d = job["measured_s"] or job["declared_s"] or 0.0
    try:
        d = max(d, float(chat.get("duration") or 0))
    except (TypeError, ValueError):
        pass
    return float(d)


def _sweep_stale(job_id: str) -> None:
    """Window redos interrupted by a restart: fail + refund (they are never resumed)."""
    rows = db.all_("SELECT id FROM generations WHERE job_id=? AND status='editing' AND created_at<?",
                   (job_id, now() - STALE_EDITING_S))
    for r in rows:
        with db.tx() as c:
            if c.execute("UPDATE generations SET status='failed', error=?, finished_at=? WHERE id=? AND status='editing'",
                         ("Interrupted. You weren't charged for it.", now(), r["id"])).rowcount:
                credits.release(c, job_id, r["id"], reason="refund_failed")


def _check_version_cap(c: sqlite3.Connection, job_id: str) -> int:
    rows = c.execute("SELECT n, settings_json FROM generations WHERE job_id=?", (job_id,)).fetchall()
    if sum(1 for r in rows if is_edit(r["settings_json"])) >= MAX_EDIT_VERSIONS:
        raise HTTPException(409, f"This video already has {MAX_EDIT_VERSIONS} edited versions. "
                                 "Start a new video to keep editing.")
    return max((r["n"] for r in rows), default=0) + 1


def _base_settings(gen: sqlite3.Row) -> dict:
    s = json.loads(gen["settings_json"] or "{}")
    s.pop("_edit", None)
    return s


def _write_chat(job_id: str, n: int, chat: dict) -> None:
    out = chat_path(job_id, n)
    tmp = out.with_suffix(".tmp")
    tmp.write_text(json.dumps(chat, ensure_ascii=False))
    tmp.replace(out)


def _finish(job_id: str, n: int, src_n: int, chat: dict) -> dict:
    chat["ai_label"] = "AI SLOP LIVECHAT"
    chat["job_id"] = job_id
    chat["generation"] = n
    chat["edited_from"] = src_n
    return chat


# ---------- validation ----------

def _num(v, what: str) -> float:
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise HTTPException(422, f"{what} must be a number.")
    v = float(v)
    if not math.isfinite(v):
        raise HTTPException(422, f"{what} must be a number.")
    return v


def _text(v, limit: int, what: str, required: bool = True, known: set | None = None) -> str:
    if not isinstance(v, str):
        raise HTTPException(422, f"{what} must be text.")
    if known and v in known:  # unchanged from the source generation (engine output is trusted as-is)
        return v
    if len(v) > limit * 4:  # way over before cleaning: don't bother
        raise HTTPException(422, f"{what} is too long (max {limit} characters).")
    s = engine.clean_text(v, 10_000)
    if len(s) > limit:
        raise HTTPException(422, f"{what} is too long (max {limit} characters).")
    if required and not s:
        raise HTTPException(422, f"{what} can't be empty.")
    if HTML_TAG.search(s):
        raise HTTPException(422, f"{what} must be plain text (no HTML).")
    return s


def _addresses(text: str, name: str) -> bool:
    """The line starts with "@name" as a whole word (how the engine writes a reply)."""
    at = "@" + name
    nxt = text[len(at):len(at) + 1]
    return text.startswith(at) and not (nxt.isalnum() or nxt == "_")


def _reply_to(v, user: str, text: str, names: dict) -> str | None:
    """reply_to if it still points at another chatter in the saved crowd and the text still addresses them."""
    if not isinstance(v, str) or not v:
        return None
    v = v[:MAX_USER]
    return v if v in names and v != user and _addresses(text, v) else None


def _tag(v) -> str | None:
    return v if isinstance(v, str) and TAG.fullmatch(v) else None


def validate_chat(raw: dict, source: dict, duration: float) -> tuple[dict, list[str]]:
    """Client chat -> cleaned chat (metadata from the source). Also returns texts that are new vs. the source
    (they go through moderation). Raises 422 with a readable message."""
    if not isinstance(raw, dict):
        raise HTTPException(422, "chat must be an object.")
    msgs_in, crowd_in, pins_in = raw.get("messages"), raw.get("crowd"), raw.get("pinned", [])
    if not isinstance(msgs_in, list) or not isinstance(crowd_in, list) or not isinstance(pins_in, list):
        raise HTTPException(422, "chat needs messages and crowd lists.")
    if len(msgs_in) > MAX_MESSAGES:
        raise HTTPException(422, f"Too many messages (max {MAX_MESSAGES:,}).")
    if len(pins_in) > MAX_PINNED:
        raise HTTPException(422, f"Too many pinned messages (max {MAX_PINNED}).")

    src_crowd = source.get("crowd") or []
    src_real_names = {u["name"] for u in src_crowd if u.get("role") == "real"}
    src_real_lower = {n.lower() for n in src_real_names}
    src_by_name = {u["name"]: u for u in src_crowd}
    src_names = set(src_by_name)
    src_texts = {m["text"] for m in source.get("messages", [])} | {p.get("text") for p in source.get("pinned") or []}
    src_tags = {m.get("tag") for m in source.get("messages", []) if isinstance(m.get("tag"), str)}
    # where each real viewer's comments came from, and their lines' metadata: from the source only, never the client
    src_source: dict[str, str] = {}
    for u in src_crowd:
        if u.get("role") == "real" and u.get("source") in SOURCES:
            src_source.setdefault(u["name"], u["source"])
    src_real_meta: dict[tuple[str, str], dict] = {}
    for m in source.get("messages", []):
        if m.get("kind") == "real":
            src_real_meta.setdefault((m["user"], m["text"]), m)
            if m.get("source") in SOURCES:
                src_source.setdefault(m["user"], m["source"])
    if len(crowd_in) > len(src_crowd) + MAX_CROWD_EXTRA:
        raise HTTPException(422, "Too many chatters added in one edit.")

    crowd: list[dict] = []
    roles: dict[str, str] = {}
    seen_lower: set[str] = set()
    new_texts: list[str] = []
    for u in crowd_in:
        if not isinstance(u, dict):
            raise HTTPException(422, "Each chatter must be an object.")
        name = _text(u.get("name"), MAX_USER, "A chatter's name", known=src_names)
        role = u.get("role", "viewer")
        if role not in ROLES:
            raise HTTPException(422, f"Unknown chatter role {str(role)[:20]!r}.")
        if name.lower() in seen_lower:
            raise HTTPException(422, f"Two chatters are both called {name!r}.")
        seen_lower.add(name.lower())
        if role == "real" and name not in src_real_names:
            raise HTTPException(422, "Only viewers who really commented can have the ✅ real badge.")
        if role != "real" and name.lower() in src_real_lower:
            raise HTTPException(422, f"{name!r} is a real viewer; their name can't be reused for someone else.")
        entry = {"name": name, "role": role,
                 "avatar": u.get("avatar") if isinstance(u.get("avatar"), str) and HEX.match(u["avatar"]) else "#607d8b"}
        persona = u.get("persona")
        if isinstance(persona, str) and persona:
            entry["persona"] = engine.clean_text(persona, MAX_PERSONA)
        w = u.get("weight")
        if isinstance(w, (int, float)) and not isinstance(w, bool) and math.isfinite(w):
            entry["weight"] = max(0.0, min(5.0, float(w)))
        if role == "real" and name in src_source:
            entry["source"] = src_source[name]
        if name not in src_by_name:
            new_texts.append(name)
        crowd.append(entry)
        roles[name] = role
    if sum(1 for r in roles.values() if r == "creator") > 2:
        raise HTTPException(422, "Only the creator can have the creator role.")

    src_real = Counter((m["user"], m["text"]) for m in source.get("messages", []) if m.get("kind") == "real")
    real_left = Counter(src_real)
    msgs: list[dict] = []
    new_tags: set[str] = set()
    for i, m in enumerate(msgs_in):
        if not isinstance(m, dict):
            raise HTTPException(422, "Each message must be an object.")
        t = _num(m.get("t"), "A message time")
        if not -0.001 <= t <= duration + 0.5:
            raise HTTPException(422, f"A message at {t:.1f}s is outside the video (0-{duration:.0f}s).")
        user = m.get("user")
        if not isinstance(user, str) or user not in roles:
            raise HTTPException(422, "Every message must come from someone in the crowd.")
        role = roles[user]
        kind = m.get("kind", "ai")
        if kind not in KINDS:
            raise HTTPException(422, f"Unknown message kind {str(kind)[:20]!r}.")
        text = _text(m.get("text"), MAX_TEXT, "A message", known=src_texts)
        reply_to, tag = m.get("reply_to"), m.get("tag")
        if reply_to is not None and not isinstance(reply_to, str):
            raise HTTPException(422, "A reply must name the chatter it answers (reply_to must be text).")
        if role == "real" or kind == "real":
            # real badges stay honest: only a real viewer's own words from the source generation
            if role != "real" or kind != "real" or real_left[(user, text)] <= 0:
                raise HTTPException(422, "Real viewers' messages can be moved or deleted, but not rewritten "
                                         "or given to someone else.")
            real_left[(user, text)] -= 1
            src_m = src_real_meta[(user, text)]  # what a real viewer's line answers is theirs too: from the source
            reply_to, tag = src_m.get("reply_to"), src_m.get("tag")
        elif kind == "creator" or role == "creator":
            if not (kind == "creator" and role == "creator"):
                raise HTTPException(422, "Creator messages must come from the creator.")
        if text not in src_texts:
            new_texts.append(text)
        msg = {"t": round(min(max(0.0, t), duration), 3), "user": user, "text": text, "kind": kind}
        reply_to, tag = _reply_to(reply_to, user, text, roles), _tag(tag)
        if reply_to:
            msg["reply_to"] = reply_to
        if tag:
            msg["tag"] = tag
            if tag not in src_tags:
                new_tags.add(tag)
        if kind == "real" and user in src_source:
            msg["source"] = src_source[user]
        msgs.append(msg)
    new_texts += sorted(new_tags)
    msgs.sort(key=lambda x: x["t"])

    real_texts = {(u, t) for (u, t) in src_real}
    pinned: list[dict] = []
    for p in pins_in:
        if not isinstance(p, dict):
            raise HTTPException(422, "Each pinned message must be an object.")
        a, b = _num(p.get("t_start"), "Pin start"), _num(p.get("t_end"), "Pin end")
        if not (0 <= a < b <= duration + 0.5):
            raise HTTPException(422, "A pinned message's time range is outside the video.")
        user = p.get("user")
        if not isinstance(user, str) or user not in roles:
            raise HTTPException(422, "A pinned message must come from someone in the crowd.")
        text = _text(p.get("text"), MAX_TEXT, "A pinned message", known=src_texts)
        if roles[user] == "real" and (user, text) not in real_texts:
            raise HTTPException(422, "A real viewer's pinned message must be their own words.")
        if text not in src_texts:
            new_texts.append(text)
        pinned.append({"t_start": round(a, 3), "t_end": round(min(b, duration), 3), "user": user, "text": text})
    pinned.sort(key=lambda x: x["t_start"])

    out = {k: source[k] for k in META if k in source}
    out.update({"crowd": crowd, "messages": msgs, "pinned": pinned})
    if len(new_texts) > MAX_NEW_TEXTS:
        raise HTTPException(422, f"Too many new or changed lines in one save (max {MAX_NEW_TEXTS:,}). "
                                 "Save more often.")
    return out, list(dict.fromkeys(new_texts))


# ---------- save edits ----------

async def _read_json(request: Request) -> dict:
    raw_len = request.headers.get("content-length")
    if raw_len is None or not raw_len.isdigit():
        raise HTTPException(411, "Content-Length required.")
    if int(raw_len) > MAX_BODY:
        raise HTTPException(413, "That chat is too large to save.")
    chunks, size = [], 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_BODY:
            raise HTTPException(413, "That chat is too large to save.")
        chunks.append(chunk)
    try:
        body = json.loads(b"".join(chunks).decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise HTTPException(422, "Body must be JSON.")
    if not isinstance(body, dict):
        raise HTTPException(422, "Body must be a JSON object.")
    return body


def _save(job_id: str, user: sqlite3.Row, body: dict) -> int:
    n_src = body.get("generation")
    if isinstance(n_src, bool) or not isinstance(n_src, int):
        raise HTTPException(422, "generation must be a number.")
    job, gen, source = _source(job_id, user, n_src)
    chat, new_texts = validate_chat(body.get("chat"), source, _duration(job, source))
    for i in range(0, len(new_texts), 100):
        moderate_or_raise(new_texts[i:i + 100])
    auto = body.get("auto") is True
    chat["edits"] = list(source.get("edits") or [])[-50:] + [{"saved": now(), "from": n_src}]
    marker = {**_base_settings(gen), "_edit": {"from": n_src, "kind": "auto" if auto else "save"}}
    with db.tx() as c:
        j = c.execute("SELECT status FROM jobs WHERE id=?", (job_id,)).fetchone()
        if not j or j["status"] != "ready":
            raise HTTPException(409, "This video isn't ready for editing.")
        # autosave keeps rewriting its own version while it's still the newest one, so editing for an hour
        # doesn't leave 60 version chips; an explicit save always makes a new checkpoint
        prev = json.loads(gen["settings_json"] or "{}").get("_edit") or {}
        latest = c.execute("SELECT MAX(n) FROM generations WHERE job_id=?", (job_id,)).fetchone()[0]
        if auto and prev.get("kind") == "auto" and n_src == latest and gen["status"] == "done":
            chat["edits"][-1]["from"] = prev.get("from", n_src)
            _write_chat(job_id, n_src, _finish(job_id, n_src, prev.get("from", n_src), chat))
            c.execute("UPDATE generations SET finished_at=?, message_count=?, real_count=? WHERE job_id=? AND n=?",
                      (now(), len(chat["messages"]), sum(1 for m in chat["messages"] if m["kind"] == "real"),
                       job_id, n_src))
            return n_src
        n = _check_version_cap(c, job_id)
        _write_chat(job_id, n, _finish(job_id, n, n_src, chat))
        c.execute("INSERT INTO generations(job_id, user_id, n, style, custom_style_id, custom_style_json, settings_json,"
                  " status, created_at, finished_at, message_count, real_opts_json, real_count) "
                  "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                  (job_id, user["id"], n, gen["style"], gen["custom_style_id"], gen["custom_style_json"],
                   json.dumps(marker), "done", now(), now(), len(chat["messages"]), gen["real_opts_json"],
                   sum(1 for m in chat["messages"] if m["kind"] == "real")))
    return n


@router.post("/{job_id}/chat")
async def save_chat(job_id: str, request: Request, user: sqlite3.Row = Depends(current_user)):
    """Save an edited chat as a new generation (free). {"auto": true} updates the latest autosave in place."""
    ratelimit.hit("chat_save_user", str(user["id"]))
    body = await _read_json(request)
    n = await engine.call(_save, job_id, user, body)
    return {"generation": n, "job": job_view(db.one("SELECT * FROM jobs WHERE id=?", (job_id,)))}


# ---------- regenerate a window ----------

class WindowIn(BaseModel):
    generation: int
    t0: float
    t1: float
    style: str | None = None
    custom_style_id: int | None = None
    settings: dict = Field(default_factory=dict)
    seed: int | None = Field(default=None, ge=1, le=2**31 - 1)


def window_cost_s(window_s: float) -> int:
    return max(MIN_WINDOW_COST_S, math.ceil(window_s * plans.EXTRA_GENERATION_FACTOR))


def _start_window(job_id: str, user: sqlite3.Row, body: WindowIn) -> dict:
    """Validate, charge and insert the 'editing' generation. Returns what the engine run needs."""
    _sweep_stale(job_id)
    job, gen, source = _source(job_id, user, body.generation)
    if not (job_dir(job_id) / "moments.json").exists():
        raise HTTPException(410, "This video's analysis has expired, so parts can't be redone.")
    duration = _duration(job, source)
    if not (math.isfinite(body.t0) and math.isfinite(body.t1)):
        raise HTTPException(422, "t0 and t1 must be numbers.")
    t0, t1 = max(0.0, body.t0), min(duration, body.t1)
    if t1 - t0 < MIN_WINDOW_S:
        raise HTTPException(422, f"Pick at least {MIN_WINDOW_S:g} seconds to redo.")
    if t1 - t0 > MAX_WINDOW_S + 0.01:
        raise HTTPException(422, f"Redo at most {MAX_WINDOW_S:g} seconds at a time.")
    plan = plans.for_user(user)
    guard.check(plan.id)
    raw, chat_style = split_style(body.settings)
    try:
        settings = engine.sanitize_settings(raw)
    except engine.SettingsError as e:
        raise HTTPException(422, str(e))
    if "analysis" in settings:
        raise HTTPException(422, "Analysis settings can't change after analysis.")
    if body.style or chat_style or body.custom_style_id:
        style_name, custom_id, custom = resolve(user, body.style or chat_style, body.custom_style_id)
        custom_json = json.dumps(custom) if custom else None
    else:
        style_name, custom_id, custom_json = gen["style"], gen["custom_style_id"], gen["custom_style_json"]
    moderate_or_raise(engine.user_texts(settings))
    gen_settings = _base_settings(gen)
    for sec, vals in settings.items():
        gen_settings.setdefault(sec, {}).update(vals)
    marker = {**gen_settings, "_edit": {"from": body.generation, "kind": "window", "window": [round(t0, 2), round(t1, 2)]}}
    cost = window_cost_s(t1 - t0)
    with db.tx() as c:
        j = c.execute("SELECT status FROM jobs WHERE id=?", (job_id,)).fetchone()
        if not j or j["status"] != "ready":
            raise HTTPException(409, "This video isn't ready for editing.")
        busy = c.execute("SELECT COUNT(*) FROM generations WHERE user_id=? AND status='editing'", (user["id"],)).fetchone()[0]
        if busy >= max(1, plan.concurrent_jobs):
            raise HTTPException(429, "Another part is still being redone. Wait for it to finish.",
                                headers={"Retry-After": "10"})
        n = _check_version_cap(c, job_id)
        gid = c.execute("INSERT INTO generations(job_id, user_id, n, style, custom_style_id, custom_style_json,"
                        " settings_json, status, created_at, real_opts_json) VALUES(?,?,?,?,?,?,?,?,?,?)",
                        (job_id, user["id"], n, style_name, custom_id, custom_json, json.dumps(marker), "editing",
                         now(), gen["real_opts_json"])).lastrowid
        try:
            credits.reserve(c, user["id"], cost, job_id, gid, reason="regenerate_window")
        except credits.InsufficientCredits as e:
            raise HTTPException(402, f"Not enough minutes to redo this part: it {e}.")
        c.execute("UPDATE generations SET charged_s=? WHERE id=?", (cost, gid))
    custom = json.loads(custom_json) if custom_json else None
    return {"job": job, "source": source, "gid": gid, "n": n, "t0": t0, "t1": t1, "style": style_name,
            "custom": custom, "gen_settings": gen_settings}


def _run_window(ctx: dict, seed: int | None) -> tuple[dict, float]:
    """Blocking engine work (runs in a thread). Returns (chat, usd)."""
    job, source = ctx["job"], ctx["source"]
    cfg = None
    try:
        analysis = json.loads((job_dir(job["id"]) / "moments.json").read_text())
        cfg = _job_cfg(job, style=None if ctx["custom"] else ctx["style"], custom=ctx["custom"],
                       gen_settings=ctx["gen_settings"])
        t0, t1 = ctx["t0"], ctx["t1"]
        # the creator is never written for by the AI: leave them out of the crowd the engine sees, keep their lines
        creators = {u["name"] for u in source.get("crowd", []) if u.get("role") == "creator"}
        stripped = {**source, "crowd": [u for u in source.get("crowd", []) if u["name"] not in creators]}
        out = engine.mod().generate.regenerate_window(analysis, cfg, stripped, t0, t1, seed=seed)
        keep_creator = [m for m in source.get("messages", []) if m.get("kind") == "creator" and t0 <= m["t"] < t1]
        out["crowd"] = source.get("crowd", [])
        out["messages"] = sorted([m for m in out["messages"] if m["user"] not in creators or m.get("kind") == "creator"]
                                 + keep_creator, key=lambda m: m["t"])
        return out, cfg["_ledger"].usd
    except Exception as e:
        e.usd = cfg["_ledger"].usd if cfg else 0.0  # type: ignore[attr-defined]
        raise
    finally:
        engine.flush_spend(cfg)  # spend reached the daily breaker call by call (engine.spend_ledger)


@router.post("/{job_id}/regenerate-window")
async def regenerate_window(job_id: str, body: WindowIn, user: sqlite3.Row = Depends(current_user)):
    """Rewrite only [t0, t1) of a generation with the cached analysis (same crowd, real messages kept).
    Synchronous: returns when the new generation is ready (typically 5-30 s)."""
    ratelimit.hit("regen_window_user", str(user["id"]))
    ctx = await engine.call(_start_window, job_id, user, body)
    gid, n = ctx["gid"], ctx["n"]
    try:
        chat, usd = await engine.call(_run_window, ctx, body.seed)
    except Exception as e:
        usd = getattr(e, "usd", 0.0)  # already on the daily breaker (_run_window)
        log.warning("window regeneration %s failed: %s", gid, e)
        msg = _public_error(e) if isinstance(e, PublicError) else \
            "Couldn't redo that part right now. You weren't charged for it; please try again."
        with db.tx() as c:
            if c.execute("UPDATE generations SET status='failed', error=?, api_usd=?, finished_at=? "
                         "WHERE id=? AND status='editing'", (msg, usd, now(), gid)).rowcount:
                credits.release(c, job_id, gid, reason="refund_failed")
            c.execute("UPDATE jobs SET api_usd=api_usd+? WHERE id=?", (usd, job_id))
        raise HTTPException(502, msg)
    _finish(job_id, n, body.generation, chat)
    with db.tx() as c:
        j = c.execute("SELECT status FROM jobs WHERE id=?", (job_id,)).fetchone()
        alive = j and j["status"] == "ready"
        if alive:
            _write_chat(job_id, n, chat)
        upd = c.execute("UPDATE generations SET status=?, error=?, api_usd=?, message_count=?, finished_at=?, real_count=? "
                        "WHERE id=? AND status='editing'",
                        ("done" if alive else "failed", None if alive else "deleted", usd, len(chat["messages"]), now(),
                         sum(1 for m in chat["messages"] if m.get("kind") == "real"), gid)).rowcount
        c.execute("UPDATE jobs SET api_usd=api_usd+? WHERE id=?", (usd, job_id))
        if not alive or not upd:
            credits.release(c, job_id, gid, reason="refund_failed")
    if not alive or not upd:
        raise HTTPException(409, "This video was deleted or changed while the part was being redone.")
    return {"generation": n, "minutes_charged": round(ctx_cost(gid) / 60, 2),
            "job": job_view(db.one("SELECT * FROM jobs WHERE id=?", (job_id,)))}


def ctx_cost(gid: int) -> int:
    r = db.one("SELECT charged_s FROM generations WHERE id=?", (gid,))
    return r["charged_s"] if r else 0
