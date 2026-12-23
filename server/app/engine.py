"""Thin, testable boundary around the slopchat engine (../slopchat, owned separately - never edited here).

Everything blocking runs through `call()` in a worker thread. The engine raises SystemExit for config
errors (missing key, unknown style); that must never reach the event loop, so it becomes RuntimeError.
"""
from __future__ import annotations

import asyncio
import copy
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Callable

from . import config, guard

_engine = None


def mod():
    """Import the engine package lazily (adds ENGINE_ROOT to sys.path)."""
    global _engine
    if _engine is None:
        root = str(config.get().engine_root)
        if root not in sys.path:
            sys.path.insert(0, root)
        import slopchat.analyze
        import slopchat.community
        import slopchat.generate
        import slopchat.openai_api
        import slopchat.settings
        import slopchat.showrunner
        _engine = slopchat
        from . import ops  # model fallbacks / transcription outages -> owner alert (once per model per 6 h)
        slopchat.openai_api.add_fallback_listener(ops.on_model_fallback)
        # empty OpenAI balance (insufficient_quota) / revoked key (401) -> owner alert (once an hour per kind)
        if hasattr(slopchat.openai_api, "add_error_listener"):
            slopchat.openai_api.add_error_listener(ops.on_openai_error)
    return _engine


def _safe(fn: Callable, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except SystemExit as e:  # engine uses SystemExit for user-facing config errors
        raise RuntimeError(str(e) or "engine exited") from None


async def call(fn: Callable, *args, **kwargs):
    return await asyncio.to_thread(_safe, fn, *args, **kwargs)


# ---------- styles ----------

def preset_names() -> list[str]:
    return sorted(p.stem for p in (Path(mod().settings.STYLES_DIR)).glob("*.json"))


# The room settings a crowd starts from (its style file's "defaults" block); Make shows them as starting values.
ROOM_KEYS = ("audience", "regulars", "humor", "helpfulness", "wordiness")  # wordiness: Make's "Line length" slider


def room_defaults(style: dict) -> dict:
    """The crowd's starting room: engine defaults overlaid with the style's own chat defaults (ROOM_KEYS only)."""
    base = mod().settings.DEFAULTS["chat"]
    own = (style.get("defaults") or {}).get("chat") or {}
    return {k: own.get(k, base[k]) for k in ROOM_KEYS}


def presets() -> list[dict]:
    out = []
    for s in mod().settings.list_styles():
        out.append({"name": s["name"], "label": s.get("label", s["name"]), "tagline": s.get("tagline", ""),
                    "accent": s.get("accent"), "defaults": room_defaults(s)})
    return out


def load_preset(name: str) -> dict:
    return _safe(mod().settings.load_style, name)


def custom_style(base: str, label: str, voice: str, rules: list[str], filler: list[str], style_id: int,
                 accent: str | None = None) -> dict:
    """A preset copied and re-voiced with the user's text."""
    st = copy.deepcopy(load_preset(base))
    st["label"] = label
    st["voice"] = voice
    st["rules"] = list(rules)
    if filler:
        st.setdefault("filler", {}).setdefault("any", [])
        st["filler"]["any"] = list(st["filler"]["any"]) + list(filler)
    if accent:
        st["accent"] = accent
    st["name"] = f"custom:{style_id}"
    st["tagline"] = ""
    return st


# ---------- user settings whitelist ----------

_CTRL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")
# Invisible / direction-changing characters used for spoofing ("evil\u202egnp.exe", zero-width impersonation).
# ZWJ (U+200D) and variation selectors stay: emoji sequences need them.
_SPOOF = re.compile("[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b\u200c\u200e\u200f"
                    "\u202a-\u202e\u2060-\u2064\u2066-\u206f\u3164\ufeff\uffa0\U000e0000-\U000e007f]")

# key -> (type, min, max)  (for str: max length)
ALLOWED_SETTINGS: dict[str, dict[str, tuple]] = {
    "chat": {
        "density": (float, 0.2, 3.0),
        "filler": (float, 0.0, 3.0),
        "crowd_size": (int, 5, 60),
        "reaction_delay": (float, 0.0, 10.0),
        "typing_cps": (float, 2.0, 20.0),
        "stream_delay": (float, 0.0, 10.0),
        "streamer": (str, 0, 40),
        "pronouns": (str, 0, 20),
        "extra": (str, 0, 300),
        "spam_waves": (bool, None, None),
        "seed": (int, 0, 2**31 - 1),
        # chat engine v2 (slopchat/showrunner.py, dynamics.py); string ones are checked against CHOICES below
        "audience": (str, 0, 12),       # tiny | small | medium | big | huge | a viewer count
        "regulars": (float, 0.0, 1.0),
        "humor": (float, 0.0, 1.0),
        "helpfulness": (float, 0.0, 1.0),
        "callbacks": (bool, None, None),
        "arcs": (bool, None, None),
        "events": (str, 0, 200),        # all | none | comma list of event names, "-name" removes one
        "language": (str, 0, 8),        # auto | a language code (unsupported ones fall back to English)
        "safety": (str, 0, 10),         # standard | strict
        "wordiness": (float, 0.0, 1.0), # line length: 0 terse real chat .. 1 roomy jokes (crowds default 0.2-0.35)
        "names": (str, 0, 14),          # anyone | creator_only (other people's names kept out of the chat)
    },
    "analysis": {
        "context": (str, 0, 120),
        "interval": (float, 3.0, 10.0),
    },
}


CHOICES: dict[tuple[str, str], re.Pattern] = {
    ("chat", "audience"): re.compile(r"(tiny|small|medium|big|huge|[1-9][0-9]{0,6})"),
    ("chat", "language"): re.compile(r"auto|[a-z]{2}(-[a-z]{2})?"),
    ("chat", "safety"): re.compile(r"standard|strict"),
    ("chat", "events"): re.compile(r"[a-z, \-]*"),
    ("chat", "names"): re.compile(r"anyone|creator_only"),
}


class SettingsError(ValueError):
    pass


def _check_choice(section: str, key: str, v: str) -> str:
    rx = CHOICES.get((section, key))
    if rx is None:
        return v
    v = v.strip().lower()
    if not rx.fullmatch(v):
        raise ValueError
    if key == "events":  # every name must be one the engine knows
        known = set(mod().showrunner.EVENT_TYPES) | {"all", "none"}
        if any(tok.strip().lstrip("-") not in known for tok in v.split(",") if tok.strip()):
            raise ValueError
    return v


def clean_text(s: str, limit: int) -> str:
    return _SPOOF.sub("", _CTRL.sub("", str(s))).strip()[:limit]


def sanitize_settings(raw: dict | None) -> dict:
    """User overrides -> safe nested dict. Unknown keys are rejected; numbers are clamped."""
    out: dict = {}
    for section, values in (raw or {}).items():
        if section not in ALLOWED_SETTINGS or not isinstance(values, dict):
            raise SettingsError(f"unknown settings section {section!r}")
        for key, val in values.items():
            if key not in ALLOWED_SETTINGS[section]:
                raise SettingsError(f"setting {section}.{key} can't be changed")
            typ, lo, hi = ALLOWED_SETTINGS[section][key]
            try:
                if typ is bool:
                    v: Any = val if isinstance(val, bool) else str(val).lower() in ("1", "true", "yes", "on")
                elif typ is str:
                    v = _check_choice(section, key, clean_text(val, hi))
                else:
                    v = typ(val)
                    if v != v:  # NaN
                        raise ValueError
                    v = max(lo, min(hi, v))
            except (TypeError, ValueError):
                raise SettingsError(f"setting {section}.{key} has an invalid value") from None
            out.setdefault(section, {})[key] = v
    return out


def user_texts(settings: dict) -> list[str]:
    """Free text that reaches the model and must pass moderation."""
    chat = settings.get("chat", {})
    return [t for t in (chat.get("extra"), chat.get("streamer"), chat.get("pronouns"),
                        settings.get("analysis", {}).get("context")) if t]


def build_cfg(settings: dict, interval: float, context: str, style: str | None = None,
              custom: dict | None = None) -> dict:
    """Engine cfg for one run. `custom` is a ready style dict from custom_style()."""
    e = mod()
    overrides = copy.deepcopy(settings)
    overrides.setdefault("analysis", {}).update({"interval": float(interval), "context": context})
    base = style if not custom else None
    if base:
        overrides.setdefault("chat", {})["style"] = base
    cfg = _safe(e.settings.load, None, None, overrides, cwd_config=False)
    if custom:
        cfg["_style"] = custom
        cfg["chat"]["style"] = custom["name"]
    # margin protection: server-level CHAT_MODEL / VISION_MODEL and economy mode pick the models (guard.py).
    # Applied here so analysis, generations and editor restyles all get it; users can't set models themselves.
    for section, values in guard.model_overrides().items():
        cfg[section].update(values)
    cfg["chat"]["moderate"] = True
    cfg["_ledger"] = spend_ledger()
    return cfg


# ---------- spend: every OpenAI call reaches the daily breaker as it happens ----------
# The worker used to add a run's whole Ledger to spend_daily (guard.add_spend) only when the stage ended, so the cost
# of work interrupted by a crash or a kill was never counted (the load test's crash scenario: 64% of what OpenAI
# would bill reached spend_daily) and DAILY_SPEND_CAP_USD could be passed unnoticed in a crash loop. Now each call
# is recorded at once; flush_spend() at the end of a stage adds anything that wasn't (normally nothing).

_ledger_cls = None


def spend_ledger():
    global _ledger_cls
    if _ledger_cls is None:
        import threading

        class SpendLedger(mod().openai_api.Ledger):
            def __init__(self):
                super().__init__()
                self.recorded = 0.0
                self._spend_lock = threading.Lock()

            def add(self, model, tin=0, tout=0, usd=None):
                with self._spend_lock:
                    before = self.usd
                    super().add(model, tin, tout, usd)
                    delta = self.usd - before
                    self.recorded += delta
                if delta > 0:
                    try:
                        guard.add_spend(delta)
                    except Exception:  # never fail an OpenAI call over bookkeeping: flush_spend() retries it
                        with self._spend_lock:
                            self.recorded -= delta
        _ledger_cls = SpendLedger
    return _ledger_cls()


def flush_spend(cfg: dict | None) -> None:
    """Put whatever this run's Ledger hasn't recorded yet on the daily spend breaker (see spend_ledger)."""
    led = (cfg or {}).get("_ledger")
    if led is None:
        return
    delta = led.usd - getattr(led, "recorded", 0.0)
    if delta > 1e-12:
        led.recorded = getattr(led, "recorded", 0.0) + delta
        guard.add_spend(delta)


# ---------- an OpenAI outage the worker can wait out ----------
# Failure kinds (slopchat.openai_api.failure_kind) that waiting can't fix: no credit, a bad or revoked key, a model
# that is gone, a request OpenAI rejects. One of these anywhere in the run means "fail now", even mid-outage.
HARD_FAILURES = ("quota", "auth", "model", "rejected")


def outage_failure(exc: BaseException, cfg: dict | None) -> bool:
    """True when a stage failed only because OpenAI was unavailable (5xx, unreachable, timeouts, or still rate limited
    after the client's patience), so the worker re-queues it for later instead of failing it (worker.OUTAGE_STAGE).

    The error itself says so when it comes straight from the client (a transcription, the chat's moderation). The
    engine's stages tolerate a few failed vision batches / chat chunks and then raise one plain RuntimeError ("vision
    failed for 5/8 batches: ..."), so for that the run's ledger decides: it records why each of its calls failed for
    good (openai_api.Ledger.failed). Outage failures must be there, at least as many as the other soft ones (refusals,
    broken JSON), and no hard one."""
    oa = mod().openai_api
    if not hasattr(oa, "failure_kind"):
        return False
    failed = dict(getattr((cfg or {}).get("_ledger"), "failed", None) or {})
    if any(failed.get(k) for k in HARD_FAILURES):
        return False
    kind = oa.failure_kind(exc)
    if kind == "unavailable":
        return True
    if kind != "other" or type(exc) is not RuntimeError:  # PublicError, a bug's KeyError, a refusal...: not an outage
        return False
    down = failed.get("unavailable", 0)
    return down > 0 and down >= sum(n for k, n in failed.items() if k != "unavailable")


# ---------- engine stages (blocking; run via call()) ----------

def transcribe_segment(path: Path, seconds: float, offset: float, cfg: dict) -> list[dict]:
    """Segments for one audio upload. If transcription is unavailable (its model was retired or isn't available to
    this key) the job carries on without speech: chat still reacts to the visuals (the owner gets an alert)."""
    e = mod()
    try:
        resp = e.openai_api.transcribe(path, cfg["analysis"]["transcribe_model"], seconds, cfg["_ledger"])
    except e.openai_api.TranscriptionUnavailable:
        return []
    return e.analyze.clean_segments(resp, offset=offset)


def analyze(frames: list[tuple[float, Path]], segs: list[dict], info: dict, cfg: dict, ws: Path,
            audio: list[tuple[float, Path, str | None]] | None = None) -> dict:
    """`frames` are the regular samples plus any extra quick looks; `audio` the uploaded segments as
    (start_s, path, format) for the free loudness features (decoded with the declared format's demuxer only)."""
    sources = [(start, path, DEMUXER.get(fmt or "")) for start, path, fmt in audio or []]
    return mod().analyze.analyze_assets(frames, segs, info, cfg, ws, audio=sources or None)


def max_extra_frames(n_regular: int) -> int:
    """Extra (adaptive) frames a job may upload on top of its regular ones."""
    return mod().analyze.max_extra_frames(n_regular)


def generate(analysis: dict, cfg: dict, real: list[dict] | None = None) -> dict:
    return mod().generate.generate(analysis, cfg, real=real or None)


def parse_replay(raw: str, offset: float) -> list[dict]:
    """yt-dlp *.live_chat.json (YouTube Premiere / live replay) -> [{name, text, t}]."""
    return mod().community.parse_youtube_replay(raw, offset)


def viewer_name(raw: str) -> str:
    return mod().community.clean_name(raw)


# Moderation inside a web request (a job's context, a restyle's extra text, an editor save, a comment, an import)
# gives up after this many seconds, retries and rate-limit pauses included. Without it a request waited out the
# background-job retry policy: ~50 s of 5xx backoff, up to 15 min of 429 patience, 300 s per hung connection,
# holding one of the server's request threads all along (an OpenAI outage could starve every other endpoint).
# The caller answers 503 "try again shortly" (styles.moderate_or_raise). The worker's moderation of finished chats
# (slopchat/generate.py) calls the engine directly and stays patient.
REQUEST_MODERATION_BUDGET_S = 10.0


# A creator's own short texts (the video's context, their name, pronouns, extra instructions) repeat on almost every
# job. A text that passed moderation passes again, so remember passes (never flags) for a day: most job creations then
# make no moderation call at all, and a moderation hiccup can't refuse a creator's 20th "Fortnite duos" job.
_PASSED: dict[str, float] = {}
_PASSED_TTL_S, _PASSED_MAX = 86400.0, 4096


def moderate(texts: list[str]) -> list[bool]:
    import time
    t_now = time.time()
    keys = [" ".join(t.split()).lower() for t in texts]
    todo = [i for i, k in enumerate(keys) if t_now - _PASSED.get(k, -1e18) > _PASSED_TTL_S]
    out = [False] * len(texts)
    if todo:
        got = mod().openai_api.moderate([texts[i] for i in todo], budget_s=REQUEST_MODERATION_BUDGET_S)
        for i, flagged in zip(todo, got):
            out[i] = flagged
            if not flagged:
                if len(_PASSED) >= _PASSED_MAX:
                    _PASSED.clear()  # crude, bounded: a cleared cache only costs a few extra free calls
                _PASSED[keys[i]] = t_now
    return out


def moderation_results(texts: list[str]) -> list[dict]:
    return mod().openai_api.moderation_results(texts, budget_s=REQUEST_MODERATION_BUDGET_S)


# Viewer comments (drop box, Discord, YouTube, paste, webhook) all wait for the creator's approval, so game talk that
# trips OpenAI's violence category on its own ("more canyon fights please") goes to that queue with this note instead
# of being refused (slopchat/safety.py game_violence_only). Hate, harassment, sexual, self-harm, graphic or threatening
# violence and anything aimed at the real world stay refused.
GAME_TALK_NOTE = "flagged: violence (gaming?)"


def moderate_comments(texts: list[str]) -> list[str]:
    """Per text: "ok", "game" (queue it with GAME_TALK_NOTE) or "flagged" (refuse it). Raises when moderation is
    unreachable or answers for the wrong number of texts (callers fail closed: 503, nothing stored)."""
    results = moderation_results(texts)
    if len(results) != len(texts):
        raise RuntimeError("moderation answered for the wrong number of texts")
    mod()  # puts the engine on sys.path
    from slopchat import safety
    return ["ok" if not r.get("flagged") else "game" if safety.game_violence_only(t, r) else "flagged"
            for t, r in zip(texts, results)]


def sample_times(duration: float, interval: float) -> list[float]:
    return mod().analyze.sample_times(duration, interval)


# ---------- media probing (server-side metering) ----------

# Declared upload format -> the only demuxer ffmpeg may use for it. Forcing the demuxer stops content-type
# confusion (an HLS playlist / concat script / image uploaded "as audio" can't make ffmpeg open other files
# or URLs), and -protocol_whitelist file keeps it to the one local file.
DEMUXER = {"webm": "matroska", "ogg": "ogg", "wav": "wav", "mp3": "mp3", "m4a": "mov"}


def _ff_input(path: Path, fmt: str | None) -> list[str]:
    args = ["-protocol_whitelist", "file"]
    if fmt:
        args += ["-f", DEMUXER[fmt]]
    return args + ["-i", f"file:{path}"]


def probe_audio(path: Path, fmt: str | None = None, max_s: float | None = None) -> dict:
    """{'duration': seconds, 'format': name}. Raises ValueError if it isn't exactly one decodable audio stream.

    The duration is what gets billed, so it is measured by decoding and counting samples - never taken from
    the container header (a WebM/MP4/WAV header can claim 1 s for an hour of audio, and packet timestamps can
    be forged too). `max_s` stops decoding early: a result >= max_s means "at least that long".
    """
    try:
        out = subprocess.run(["ffprobe", "-v", "error", *_ff_input(path, fmt), "-print_format", "json",
                              "-show_format", "-show_streams"], capture_output=True, text=True, timeout=60)
    except subprocess.TimeoutExpired:
        raise ValueError("audio probe timed out") from None
    if out.returncode != 0:
        raise ValueError("not a readable audio file" + (f" in {fmt} format" if fmt else ""))
    try:
        d = json.loads(out.stdout or "{}")
    except ValueError:
        raise ValueError("not a readable audio file") from None
    streams = d.get("streams", [])
    if len(streams) != 1 or streams[0].get("codec_type") != "audio":
        raise ValueError("file must contain exactly one audio stream")
    duration = _decode_duration(path, fmt, max_s)
    if duration <= 0:
        raise ValueError("couldn't decode any audio")
    return {"duration": duration, "format": d.get("format", {}).get("format_name", "")}


_OUT_TIME = re.compile(r"^out_time_us=(\d+)$", re.M)


def _decode_duration(path: Path, fmt: str | None = None, max_s: float | None = None) -> float:
    """Seconds of audio actually decodable: timestamps are rewritten from the sample count (asetpts=N/SR/TB)."""
    cmd = ["ffmpeg", "-nostdin", "-nostats", "-v", "error", *_ff_input(path, fmt), "-map", "0:a:0", "-vn",
           "-af", "asetpts=N/SR/TB"]
    if max_s:
        cmd += ["-t", f"{max_s:.3f}"]
    cmd += ["-f", "null", "-progress", "pipe:1", "-"]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    except subprocess.TimeoutExpired:
        return 0.0
    if out.returncode != 0:
        return 0.0
    hits = _OUT_TIME.findall(out.stdout)
    return int(hits[-1]) / 1e6 if hits else 0.0
