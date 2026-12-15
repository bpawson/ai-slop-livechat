"""Minimal OpenAI client (stdlib only) with retries and a spend ledger."""
from __future__ import annotations

import base64
import http.client
import json
import mimetypes
import os
import random
import re
import threading
import time
import urllib.error
import urllib.request
import uuid
from collections import deque
from pathlib import Path
from typing import Callable

from . import settings

API = "https://api.openai.com"  # default; OPENAI_BASE_URL points every request at another OpenAI-compatible API


def base_url() -> str:
    """OPENAI_BASE_URL (a trailing /v1 is accepted and dropped: paths below carry it), else API. Read per request."""
    url = os.environ.get("OPENAI_BASE_URL", "").strip().rstrip("/")
    return (url[:-3] if url.endswith("/v1") else url) or API

# USD per 1M tokens (input, output). Estimates for the cost readout; check openai.com/api/pricing.
PRICES = {
    "gpt-4.1": (2.00, 8.00),
    "gpt-4.1-mini": (0.40, 1.60),
    "gpt-4.1-nano": (0.10, 0.40),
    "gpt-4o": (2.50, 10.00),
    "gpt-4o-mini": (0.15, 0.60),
    "gpt-5-mini": (0.25, 2.00),
    "gpt-5-nano": (0.05, 0.40),
    "gpt-5.4-mini": (0.75, 4.50),
    "gpt-5.4-nano": (0.20, 1.25),
}
AUDIO_PER_MIN = {"whisper-1": 0.006, "gpt-4o-mini-transcribe": 0.003, "gpt-4o-transcribe": 0.006}


class Ledger:
    def __init__(self):
        self.lock = threading.Lock()
        self.rows: dict[str, list[float]] = {}  # model -> [calls, in_tokens, out_tokens, usd]
        # calls that failed for good (after the client's own retries), by failure_kind(): the web server's worker reads
        # it to tell an OpenAI outage it can wait out from a failure it can't (server/app/engine.py outage_failure)
        self.failed: dict[str, int] = {}

    def note_failure(self, kind: str) -> None:
        with self.lock:
            self.failed[kind] = self.failed.get(kind, 0) + 1

    def add(self, model: str, tin: int = 0, tout: int = 0, usd: float | None = None):
        if usd is None:
            pin, pout = next((v for k, v in sorted(PRICES.items(), key=lambda kv: -len(kv[0]))
                              if model.startswith(k)), (0.0, 0.0))
            usd = (tin * pin + tout * pout) / 1e6
        with self.lock:
            r = self.rows.setdefault(model, [0, 0, 0, 0.0])
            r[0] += 1; r[1] += tin; r[2] += tout; r[3] += usd

    @property
    def usd(self) -> float:
        return sum(r[3] for r in self.rows.values())

    def summary(self) -> str:
        if not self.rows:
            return "API spend: $0 (all cached)"
        parts = [f"{m}: {int(r[0])} calls ${r[3]:.4f}" for m, r in self.rows.items()]
        return f"API spend ≈ ${self.usd:.4f}  (" + ", ".join(parts) + ")"


LEDGER = Ledger()


class OpenAIError(RuntimeError):
    """An HTTP error from the API (str() keeps the old "OpenAI <path> HTTP <code>: <detail>" form)."""

    def __init__(self, path: str, status: int, body: str):
        self.status = status
        self.error: dict = {}
        try:
            err = json.loads(body).get("error")
            self.error = err if isinstance(err, dict) else {}
        except (ValueError, AttributeError):
            pass
        super().__init__(f"OpenAI {path} HTTP {status}: {body[:500]}")


class ModelUnavailable(OpenAIError):
    """The model doesn't exist (any more), isn't available to this key, or can't do this kind of request."""


class TranscriptionUnavailable(RuntimeError):
    """Transcription can't run (its model is unavailable): carry on without speech."""


_MODEL_CODES = frozenset({"model_not_found", "unsupported_model", "model_not_supported", "model_deprecated",
                          "deprecated_model", "invalid_model"})
_MODEL_MSG = re.compile(
    r"model\b.{0,80}?\b(does not exist|not found|deprecated|shut ?down|not supported|unsupported|not available|"
    r"no longer available)"
    r"|(do|does) not have access to (the )?model"
    r"|only supported by (certain|some) models"
    r"|not supported (with|by|for|on) this model"
    r"|\b(unsupported|unknown|invalid) model\b", re.I | re.S)


class QuotaExceeded(OpenAIError):
    """429 insufficient_quota: the OpenAI account has no credit left (or a hard budget was hit). Not a rate limit:
    waiting doesn't help, so it fails at once."""


class RateLimited(OpenAIError):
    """Still rate limited (429) after RATE_LIMIT_PATIENCE_S of waiting on rate limits."""


class Unreachable(RuntimeError):
    """Transport trouble (refused, DNS, timeouts, dropped / truncated answers) that outlasted the client's retries."""


class Refused(RuntimeError):
    """The model answered with a refusal instead of the requested JSON."""


def failure_kind(e: BaseException) -> str:
    """Why a call failed for good, in one word:
    unavailable  OpenAI is down or overloaded: 5xx / 408 / 409 after the retries, unreachable (incl. timeouts), or
                 still rate limited after RATE_LIMIT_PATIENCE_S. Waiting can fix these.
    quota | auth | model | rejected  no credit / a bad or revoked key (401, 403) / the model is gone / any other 4xx
                 (a bad request). Waiting doesn't fix these.
    refused | bad_output  the model refused, or its answer wasn't the JSON asked for.
    other        anything else (not an API error)."""
    if isinstance(e, QuotaExceeded):
        return "quota"
    if isinstance(e, (ModelUnavailable, TranscriptionUnavailable)):
        return "model"
    if isinstance(e, (RateLimited, Unreachable)):
        return "unavailable"
    if isinstance(e, OpenAIError):
        if e.status >= 500 or e.status in (408, 409):
            return "unavailable"
        return "auth" if e.status in (401, 403) else "rejected"
    if isinstance(e, Refused):
        return "refused"
    if isinstance(e, (ValueError, KeyError, TypeError, IndexError)):
        return "bad_output"
    return "other"


def _note_failure(ledger: "Ledger | None", e: BaseException) -> None:
    if ledger is not None and hasattr(ledger, "note_failure"):
        ledger.note_failure(failure_kind(e))


def is_model_error(status: int, error: dict) -> bool:
    if status not in (400, 403, 404):
        return False
    if (error.get("code") or "") in _MODEL_CODES or error.get("param") == "model":
        return True
    return bool(_MODEL_MSG.search(str(error.get("message") or "")))


def is_quota_error(error: dict) -> bool:
    return "insufficient_quota" in (str(error.get("code") or ""), str(error.get("type") or ""))


# ---------- adaptive concurrency: one AIMD limiter per model, shared by the whole process ----------
# A new OpenAI account starts on a low usage tier, and one job alone sends 14 writer calls at once (vision 8), with
# up to WORKER_CONCURRENCY jobs side by side in the server. Every request to a model goes through that model's
# limiter (OpenAI's rate limits are per model, so the writer and the showrunner on the same model share one):
# - a 429 halves the model's concurrency (once per burst: requests already in flight when it was cut don't cut it
#   again) and pauses new requests to that model for the Retry-After / x-ratelimit-reset-* time the API sent (else an
#   exponential backoff), with jitter so the waiting threads don't stampede back together;
# - every success raises it again by 1/limit (about +1 per round of calls), up to the ceiling.
# A request keeps retrying 429s until it has spent RATE_LIMIT_PATIENCE_S waiting on rate limits (queueing behind
# other requests that are succeeding doesn't count), so sustained 429s make a job slower, never failed, unless the
# account is blocked for that long. 429 insufficient_quota (no credit) is not a rate limit and fails at once.

def _env_num(name: str, default: float, lo: float, hi: float) -> float:
    try:
        return max(lo, min(hi, float(os.environ.get(name, "") or default)))
    except ValueError:
        return default


MAX_CONCURRENCY = int(_env_num("OPENAI_MAX_CONCURRENCY", 32, 1, 256))      # per model, whole process
RATE_LIMIT_PATIENCE_S = _env_num("OPENAI_RATE_LIMIT_PATIENCE_S", 900, 1, 24 * 3600)
# socket timeout per attempt (transcription gets twice this); a hung connection is retried like any network error
REQUEST_TIMEOUT_S = _env_num("OPENAI_TIMEOUT_S", 300, 5, 1800)
MIN_COOLDOWN_S, MAX_COOLDOWN_S = 0.25, 60.0
STATS_WINDOW_S = 3600         # stats(): 429s, time paused and peak in flight over the last hour (the owner panel)
_clock = time.monotonic


class AIMDLimiter:
    """Additive-increase / multiplicative-decrease cap on the requests in flight to one model."""

    def __init__(self, key: str, ceiling: int = MAX_CONCURRENCY):
        self.key = key
        self.ceiling = max(1, int(ceiling))
        self.limit = float(self.ceiling)
        self.in_flight = 0
        self.peak = 0                 # most requests ever in flight at once (tests, diagnostics)
        self.cool_until = 0.0         # monotonic: no new request starts before this (a 429's Retry-After)
        self.cut_at = -1e18           # monotonic: when the limit was last halved
        self.ok = self.throttled = self.cuts = 0
        self.low = self.limit
        self.cond = threading.Condition()
        # the last hour, for stats(): when each 429 came, the pause windows (never overlapping: cool_until only moves
        # forward) and the most requests in flight per minute
        self.recent_429: deque = deque(maxlen=20000)
        self.pauses: deque = deque(maxlen=5000)
        self.minute_peaks: deque = deque(maxlen=STATS_WINDOW_S // 60 + 1)

    def acquire(self, deadline: float | None = None) -> tuple[float, float] | None:
        """Wait for a slot -> (start time, seconds spent waiting out a rate-limit pause). With a `deadline`
        (monotonic) it gives up then and returns None instead of waiting on."""
        paused = 0.0
        with self.cond:
            while True:
                now = _clock()
                if deadline is not None and now >= deadline:
                    return None
                cap = 5.0 if deadline is None else min(5.0, deadline - now)
                if now < self.cool_until:
                    self.cond.wait(min(self.cool_until - now, cap))
                    paused += _clock() - now
                    continue
                if self.in_flight < max(1, int(self.limit)):
                    self.in_flight += 1
                    self.peak = max(self.peak, self.in_flight)
                    minute = int(now // 60)
                    if self.minute_peaks and self.minute_peaks[-1][0] == minute:
                        self.minute_peaks[-1][1] = max(self.minute_peaks[-1][1], self.in_flight)
                    else:
                        self.minute_peaks.append([minute, self.in_flight])
                    return now, paused
                self.cond.wait(cap)

    def release(self, started: float, outcome: str = "ok", cooldown: float = 0.0) -> None:
        """outcome: ok (raise the limit a little) | throttled (a 429: halve it, pause for `cooldown`) | error."""
        with self.cond:
            self.in_flight = max(0, self.in_flight - 1)
            if outcome == "ok":
                self.ok += 1
                self.limit = min(float(self.ceiling), self.limit + 1.0 / max(1.0, self.limit))
            elif outcome == "throttled":
                self.throttled += 1
                if started > self.cut_at:
                    self.limit = max(1.0, self.limit / 2)
                    self.cut_at = _clock()
                    self.cuts += 1
                    self.low = min(self.low, self.limit)
                now = _clock()
                self.recent_429.append(now)
                until = now + max(0.0, cooldown)
                if until > self.cool_until:  # only the part not already paused counts as new pause time
                    self.pauses.append((max(now, self.cool_until), until))
                self.cool_until = max(self.cool_until, until)
            self.cond.notify_all()

    def stats(self) -> dict:
        with self.cond:
            now = _clock()
            since = now - STATS_WINDOW_S
            while self.recent_429 and self.recent_429[0] < since:
                self.recent_429.popleft()
            while self.pauses and self.pauses[0][1] < since:
                self.pauses.popleft()
            paused_1h = sum(max(0.0, min(end, now) - max(start, since)) for start, end in self.pauses)
            peak_1h = max([p for m, p in self.minute_peaks if m >= int(since // 60)] + [self.in_flight])
            return {"key": self.key, "limit": round(self.limit, 2), "ceiling": self.ceiling, "in_flight": self.in_flight,
                    "peak": self.peak, "ok": self.ok, "throttled": self.throttled, "cuts": self.cuts,
                    "lowest": round(self.low, 2), "paused_for_s": round(max(0.0, self.cool_until - now), 2),
                    # the last STATS_WINDOW_S (an hour): 429s, seconds new requests were held back, most in flight
                    "throttled_1h": len(self.recent_429), "paused_1h_s": round(paused_1h, 1), "peak_1h": peak_1h}


_limiters: dict[str, AIMDLimiter] = {}
_lim_lock = threading.Lock()


def limiter(key: str) -> AIMDLimiter:
    with _lim_lock:
        lim = _limiters.get(key)
        if lim is None:
            lim = _limiters[key] = AIMDLimiter(key)
        return lim


def limiter_stats() -> list[dict]:
    """Per model: the concurrency it is allowed right now and how often it was rate limited (owner diagnostics)."""
    with _lim_lock:
        lims = list(_limiters.values())
    return [x.stats() for x in lims]


def reset_limiters() -> None:
    with _lim_lock:
        _limiters.clear()


_DURATION = re.compile(r"(\d+(?:\.\d+)?)(ms|s|m|h)")
_DURATIONS = re.compile(r"(?:\d+(?:\.\d+)?(?:ms|s|m|h))+")


def _seconds(raw) -> float | None:
    """'1.5' | '20ms' | '6m0s' | '1h2m3.5s' -> seconds; None if unreadable (an HTTP date, garbage)."""
    s = str(raw or "").strip().lower().replace(" ", "")
    if not s:
        return None
    try:
        x = float(s)
        return max(0.0, x) if x == x and x != float("inf") else None
    except ValueError:
        pass
    if not _DURATIONS.fullmatch(s):
        return None
    return sum(float(num) * {"ms": 0.001, "s": 1, "m": 60, "h": 3600}[unit] for num, unit in _DURATION.findall(s))


def retry_after(headers) -> float | None:
    """How long the API asked us to wait, from a 429's headers: retry-after-ms, retry-after (seconds or an HTTP
    date), else the x-ratelimit-reset-* of the limit that ran out (the shorter one if neither says it ran out)."""
    if not headers:
        return None
    get = (lambda k: headers.get(k)) if hasattr(headers, "get") else (lambda k: None)
    ms = _seconds(get("retry-after-ms"))
    if ms is not None:
        return ms / 1000.0
    ra = get("retry-after")
    if ra:
        s = _seconds(ra)
        if s is not None:
            return s
        try:
            from email.utils import parsedate_to_datetime
            return max(0.0, parsedate_to_datetime(str(ra)).timestamp() - time.time())
        except (TypeError, ValueError, IndexError, OverflowError):
            pass
    resets = []
    for kind in ("requests", "tokens"):
        r = _seconds(get(f"x-ratelimit-reset-{kind}"))
        if r is not None:
            resets.append((str(get(f"x-ratelimit-remaining-{kind}") or "").strip() == "0", r))
    out = [r for empty, r in resets if empty] or [r for _, r in resets]
    return (max(out) if any(e for e, _ in resets) else min(out)) if out else None


def _cooldown(headers, n: int) -> float:
    """Seconds to pause a model after its n-th 429 in a row: the API's own hint (or 1, 2, 4... s), capped, plus jitter."""
    hint = retry_after(headers)
    base = hint if hint is not None else min(MAX_COOLDOWN_S, 2.0 ** (n - 1))
    base = max(MIN_COOLDOWN_S, min(MAX_COOLDOWN_S, base))
    return base * (1.0 + 0.25 * random.random()) + min(0.25, base) * random.random()


# Transport trouble, retried like a 5xx: refused / DNS (URLError), timeouts, a connection reset or dropped without an
# answer (RemoteDisconnected, ConnectionResetError: OpenAI's edge does this under load), a truncated body
# (IncompleteRead) and a 200 whose body isn't JSON (a proxy's error page). All of these used to escape every caller's
# `except (RuntimeError, ValueError, ...)`, so ONE flaky response failed a whole analysis or generation.
_TRANSPORT_ERRORS = (OSError, http.client.HTTPException, json.JSONDecodeError, UnicodeDecodeError)


def _post(path: str, body: bytes, content_type: str, timeout: float | None = None, model: str | None = None,
          budget_s: float | None = None) -> dict:
    """POST with retries: 408/409/5xx and transport errors up to 5 times, 429s through the model's shared AIMD limiter
    for up to RATE_LIMIT_PATIENCE_S of rate-limit waiting.

    `budget_s` caps the whole call (attempts, backoffs and rate-limit pauses) at that many seconds of wall clock. Web
    request handlers pass it (moderation of a title, a comment...) so nobody waits minutes, and no server thread is
    held, while OpenAI is down; background jobs leave it None and stay patient."""
    key = settings.api_key()
    lim = limiter(model or path)
    patience = RATE_LIMIT_PATIENCE_S
    timeout = REQUEST_TIMEOUT_S if timeout is None else timeout
    deadline = None if budget_s is None else _clock() + budget_s

    def left() -> float:
        return float("inf") if deadline is None else deadline - _clock()
    failures = throttled = 0
    waited = 0.0
    while True:
        got = lim.acquire(deadline)
        if got is None:
            raise RateLimited(path, 429, '{"error": {"message": "no request slot within the time budget"}}')
        started, paused = got
        waited += paused
        req = urllib.request.Request(base_url() + path, data=body, method="POST", headers={
            "Authorization": f"Bearer {key}", "Content-Type": content_type})
        try:
            with urllib.request.urlopen(req, timeout=max(1.0, min(timeout, left()))) as r:
                data = json.loads(r.read())
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8", "replace")[:4000]
            if e.code == 429:
                err = OpenAIError(path, 429, raw)
                if is_quota_error(err.error):
                    lim.release(started, "error")
                    _notify_error("quota", path, model, err)
                    raise QuotaExceeded(path, 429, raw) from None
                throttled += 1
                cool = _cooldown(getattr(e, "headers", None), throttled)
                lim.release(started, "throttled", cool)
                if waited + cool > patience or cool > left():
                    raise RateLimited(path, 429, raw) from None
                continue
            lim.release(started, "error")
            delay = min(30, 1.5 * 2 ** failures) + random.random()
            if e.code in (408, 409, 500, 502, 503, 504) and failures < 5 and delay < left():
                time.sleep(delay)
                failures += 1
                continue
            err = OpenAIError(path, e.code, raw)
            if is_model_error(e.code, err.error):
                raise ModelUnavailable(path, e.code, raw) from None
            if e.code == 401:
                _notify_error("auth", path, model, err)
            raise err from None
        except _TRANSPORT_ERRORS as e:
            lim.release(started, "error")
            delay = min(30, 1.5 * 2 ** failures)
            if failures < 5 and delay < left():
                time.sleep(delay)
                failures += 1
                continue
            raise Unreachable(f"OpenAI {path} unreachable: {type(e).__name__}: {e}") from None  # a RuntimeError
        except BaseException:
            lim.release(started, "error")
            raise
        lim.release(started, "ok")
        return data


# ---------- account-level errors ----------
# An empty OpenAI balance (429 insufficient_quota) or a revoked key (401) fails every job until a human fixes it.
# Listeners (the web server's owner alerts) hear about each occurrence; they must be quick and never raise.

_error_listeners: list[Callable[[dict], None]] = []


def add_error_listener(fn: Callable[[dict], None]) -> None:
    if fn not in _error_listeners:
        _error_listeners.append(fn)


def _notify_error(kind: str, path: str, model: str | None, err: OpenAIError) -> None:
    event = {"kind": kind, "path": path, "model": model, "status": err.status,
             "reason": str((err.error or {}).get("message") or "")[:300]}
    for fn in list(_error_listeners):
        try:
            fn(dict(event))
        except Exception:  # an alerting problem must never change what the caller sees
            pass


# ---------- model fallback ----------
# A model found unavailable is skipped for UNAVAILABLE_TTL_S (one failed round trip, not one per batch), then
# retried. Listeners (the web server's owner alerts) hear about each model the first time it drops out.

UNAVAILABLE_TTL_S = 6 * 3600
_fb_lock = threading.Lock()
_unavailable: dict[str, tuple[float, str, str]] = {}   # model -> (until monotonic, role, reason)
FALLBACK_EVENTS: deque = deque(maxlen=50)
_listeners: list[Callable[[dict], None]] = []


def add_fallback_listener(fn: Callable[[dict], None]) -> None:
    if fn not in _listeners:
        _listeners.append(fn)


def reset_fallbacks() -> None:
    with _fb_lock:
        _unavailable.clear()
        FALLBACK_EVENTS.clear()


def unavailable_models() -> list[dict]:
    now = time.monotonic()
    with _fb_lock:
        return [{"model": m, "role": role, "reason": reason, "retry_in_s": int(until - now)}
                for m, (until, role, reason) in _unavailable.items() if until > now]


def _is_unavailable(model: str) -> bool:
    with _fb_lock:
        hit = _unavailable.get(model)
        if hit and hit[0] <= time.monotonic():
            del _unavailable[model]
            return False
        return bool(hit)


def _mark_unavailable(model: str, role: str, err: Exception, fallback: str | None) -> None:
    reason = (getattr(err, "error", {}) or {}).get("message") or str(err)
    reason = str(reason)[:300]
    with _fb_lock:
        fresh = model not in _unavailable or _unavailable[model][0] <= time.monotonic()
        _unavailable[model] = (time.monotonic() + UNAVAILABLE_TTL_S, role, reason)
        event = {"at": time.time(), "role": role, "model": model, "fallback": fallback, "reason": reason}
        if fresh:
            FALLBACK_EVENTS.append(event)
    if fresh:
        for fn in list(_listeners):
            try:
                fn(dict(event))
            except Exception:  # a broken listener must never break generation
                pass


def model_chain(model: str, role: str) -> list[str]:
    """The configured model, then the role's fallbacks; models known to be unavailable go to the back."""
    chain = [model] + [m for m in settings.MODEL_FALLBACKS.get(role, []) if m != model]
    return [m for m in chain if not _is_unavailable(m)] + [m for m in chain if _is_unavailable(m)]


def _has_images(content) -> bool:
    return isinstance(content, list) and any(isinstance(p, dict) and p.get("type") == "image_url" for p in content)


def _chat_json_once(model: str, system: str, content: list | str, schema_name: str, schema: dict,
                    temperature: float | None, ledger: Ledger | None) -> dict:
    body = {
        "model": model,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": content}],
        "response_format": {"type": "json_schema",
                            "json_schema": {"name": schema_name, "strict": True, "schema": schema}},
    }
    if temperature is not None and not model.startswith(("gpt-5", "o")):
        body["temperature"] = temperature
    if model.startswith("gpt-5"):  # chat lines need no deliberation: keep reasoning (and its cost) near zero
        body["reasoning_effort"] = "minimal" if model.split("-2")[0] in ("gpt-5", "gpt-5-mini", "gpt-5-nano") else "none"
    resp = _post("/v1/chat/completions", json.dumps(body).encode(), "application/json", model=model)
    u = resp.get("usage", {})
    (ledger or LEDGER).add(model, u.get("prompt_tokens", 0), u.get("completion_tokens", 0))
    msg = resp["choices"][0]["message"]
    if msg.get("refusal"):
        raise Refused(f"model refused: {msg['refusal']}")  # a RuntimeError, as before
    return json.loads(msg["content"])


def chat_json(model: str, system: str, content: list | str, schema_name: str, schema: dict,
              temperature: float | None = None, ledger: Ledger | None = None) -> dict:
    """One chat completion constrained to a JSON schema (structured outputs). If `model` is unavailable the
    role's fallback chain (settings.MODEL_FALLBACKS) is tried transparently; the ledger records the model used."""
    role = "vision" if _has_images(content) else "chat"
    chain = model_chain(model, role)
    last: Exception | None = None
    for i, m in enumerate(chain):
        try:
            return _chat_json_once(m, system, content, schema_name, schema, temperature, ledger)
        except ModelUnavailable as e:
            last = e
            _mark_unavailable(m, role, e, chain[i + 1] if i + 1 < len(chain) else None)
        except Exception as e:  # why it failed goes on the run's ledger (see Ledger.failed)
            _note_failure(ledger, e)
            raise
    last = last or RuntimeError("no model available")
    _note_failure(ledger, last)
    raise last


def image_part(path: Path, detail: str = "low") -> dict:
    b64 = base64.b64encode(Path(path).read_bytes()).decode()
    return {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}", "detail": detail}}


def transcribe(audio: Path, model: str, seconds: float, ledger: Ledger | None = None) -> dict:
    """verbose_json transcript with segment timestamps. Raises TranscriptionUnavailable when the model is gone
    (no fallback: only whisper-1 returns segment timestamps)."""
    boundary = uuid.uuid4().hex
    fields = [("model", model), ("response_format", "verbose_json"),
              ("timestamp_granularities[]", "segment"), ("temperature", "0")]
    parts = []
    for k, v in fields:
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{audio.name}"\r\n'
                 f'Content-Type: {mimetypes.guess_type(audio.name)[0] or "application/octet-stream"}\r\n\r\n'.encode() + Path(audio).read_bytes() + b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode())
    if _is_unavailable(model):
        raise TranscriptionUnavailable(f"transcription model {model} is unavailable")
    try:
        resp = _post("/v1/audio/transcriptions", b"".join(parts), f"multipart/form-data; boundary={boundary}",
                     2 * REQUEST_TIMEOUT_S, model=model)
    except ModelUnavailable as e:
        _mark_unavailable(model, "transcribe", e, None)
        raise TranscriptionUnavailable(f"transcription model {model} is unavailable") from None
    except Exception as e:  # (TranscriptionUnavailable isn't a failure: the job carries on without speech)
        _note_failure(ledger, e)
        raise
    (ledger or LEDGER).add(model, usd=AUDIO_PER_MIN.get(model, 0.006) * seconds / 60)
    return resp


def moderation_results(texts: list[str], budget_s: float | None = None) -> list[dict]:
    """The moderation endpoint's verdict per text, as OpenAI sends it: {"flagged": bool, "categories": {name: bool},
    "category_scores": {name: 0-1}, ...} with names like "violence", "violence/graphic", "harassment/threatening",
    "hate", "sexual/minors", "self-harm/intent", "illicit/violent". Free. `budget_s`: give up (raise) after that many
    seconds (see _post); web request handlers pass it, background generation doesn't."""
    if not texts:
        return []
    resp = _post("/v1/moderations", json.dumps({"model": "omni-moderation-latest", "input": texts}).encode(),
                 "application/json", model="omni-moderation-latest", budget_s=budget_s)
    return list(resp["results"])


def moderate(texts: list[str], budget_s: float | None = None) -> list[bool]:
    """True = flagged (see moderation_results; safety.game_violence_only tells game talk from real violence)."""
    return [r.get("flagged", False) for r in moderation_results(texts, budget_s)]
