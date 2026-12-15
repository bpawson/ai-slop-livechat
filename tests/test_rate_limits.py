"""Rate limits on a new OpenAI account: 429s go through one AIMD limiter per model, shared by the whole process.
urllib.request.urlopen is replaced by a fake API with a concurrency capacity: no network, no key."""
import io
import json
import re
import threading
import time
import urllib.error

import pytest

from slopchat import generate, openai_api, settings

SCHEMA = {"type": "object", "additionalProperties": False, "required": ["ok"], "properties": {"ok": {"type": "boolean"}}}


class FakeAPI:
    """Chat completions with a capacity: more than `capacity` requests in flight to a model -> 429 (with the given
    headers), like a low usage tier. `throttle_first` 429s every request until that many have been refused.
    Writer requests ("moment N at" in the prompt) get a valid chat burst back."""

    def __init__(self, capacity=1000, headers=None, throttle_first=0, error=None, hold=0.004):
        self.capacity, self.headers, self.throttle_first, self.hold = capacity, headers or {}, throttle_first, hold
        self.error = error or {"message": "Rate limit reached for requests", "type": "requests",
                               "code": "rate_limit_exceeded", "param": None}
        self.lock = threading.Lock()
        self.in_flight: dict[str, int] = {}
        self.peak: dict[str, int] = {}
        self.ok = self.refused = 0

    def __call__(self, req, timeout=None):
        body = json.loads(req.data)
        model = body["model"]
        with self.lock:
            busy = self.in_flight.get(model, 0)
            refuse = self.refused < self.throttle_first or busy >= self.capacity
            if refuse:
                self.refused += 1
            else:
                self.in_flight[model] = busy + 1
                self.peak[model] = max(self.peak.get(model, 0), busy + 1)
        if refuse:
            raise urllib.error.HTTPError(req.full_url, 429, "Too Many Requests", self.headers,
                                         io.BytesIO(json.dumps({"error": self.error}).encode()))
        try:
            threading.Event().wait(self.hold)  # the request takes a moment, so requests really overlap
            content = body["messages"][-1]["content"]
            ids = [int(x) for x in re.findall(r"moment (\d+) at", content)] if isinstance(content, str) else []
            if ids:
                out = {"bursts": [{"moment": i, "messages": [
                    {"user": "", "text": f"reacting to moment {i}", "about": "screen", "reply_to": "", "tag": ""}]}
                    for i in ids]}
            elif body["response_format"]["json_schema"]["name"].startswith("show"):
                out = {}
            else:
                out = {"ok": True}
            with self.lock:
                self.ok += 1
            return _Resp(json.dumps({"choices": [{"message": {"content": json.dumps(out)}}],
                                     "usage": {"prompt_tokens": 10, "completion_tokens": 2}}).encode())
        finally:
            with self.lock:
                self.in_flight[model] -= 1


class _Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


@pytest.fixture
def api(monkeypatch):
    openai_api.reset_fallbacks()
    openai_api.reset_limiters()
    monkeypatch.setattr(settings, "api_key", lambda: "sk-test-not-real")
    monkeypatch.setattr(openai_api, "MIN_COOLDOWN_S", 0.0)
    monkeypatch.setattr(openai_api.time, "sleep", lambda s: None)  # the 5xx retry path; holds use a real wait below

    def install(fake):
        monkeypatch.setattr(openai_api.urllib.request, "urlopen", fake)
        return fake
    yield install
    openai_api.reset_limiters()
    openai_api.reset_fallbacks()


# ---------- the API's own hints ----------

@pytest.mark.parametrize("headers,want", [
    ({"retry-after": "2"}, 2.0), ({"retry-after-ms": "350"}, 0.35), ({"retry-after": "1.5"}, 1.5),
    ({"x-ratelimit-reset-requests": "6m0s", "x-ratelimit-remaining-requests": "0",
      "x-ratelimit-reset-tokens": "1.2s", "x-ratelimit-remaining-tokens": "500"}, 360.0),   # the one that ran out
    ({"x-ratelimit-reset-requests": "20ms", "x-ratelimit-reset-tokens": "1s"}, 0.02),      # else the sooner one
    ({"x-ratelimit-reset-tokens": "1m30.5s", "x-ratelimit-remaining-tokens": "0"}, 90.5),
    ({}, None), (None, None), ({"retry-after": "soon"}, None),
])
def test_retry_after_headers(headers, want):
    got = openai_api.retry_after(headers)
    assert got == pytest.approx(want) if want is not None else got is None


def test_cooldown_honours_the_hint_with_jitter_and_a_cap(monkeypatch):
    monkeypatch.setattr(openai_api, "MIN_COOLDOWN_S", 0.25)
    for _ in range(50):
        c = openai_api._cooldown({"retry-after": "3"}, 1)
        assert 3.0 <= c <= 3.0 * 1.25 + 0.25
        assert openai_api._cooldown({"retry-after": "3600"}, 1) <= openai_api.MAX_COOLDOWN_S * 1.25 + 0.25
        assert 0.25 <= openai_api._cooldown({}, 1) <= 1.25 * 1.25 + 0.25          # no hint: 1, 2, 4... s
        assert 8.0 <= openai_api._cooldown({}, 4) <= 8.0 * 1.25 + 0.25


# ---------- the limiter ----------

def test_aimd_halves_once_per_burst_and_recovers_slowly():
    lim = openai_api.AIMDLimiter("m", ceiling=16)
    slots = [lim.acquire()[0] for _ in range(16)]
    assert lim.in_flight == 16
    lim.release(slots[0], "throttled", 0.0)
    assert lim.limit == 8                            # multiplicative decrease
    for s in slots[1:6]:                             # the rest of the same burst doesn't cut it again
        lim.release(s, "throttled", 0.0)
    assert lim.limit == 8 and lim.cuts == 1
    for s in slots[6:]:
        lim.release(s, "error")
    started, _ = lim.acquire()
    lim.release(started, "throttled", 0.0)           # sent after the cut and still refused: cut again
    assert lim.limit == 4 and lim.low == 4
    for _ in range(4):                               # additive increase: ~+1 per round of `limit` successes
        s, _ = lim.acquire()
        lim.release(s, "ok")
    assert 4.9 < lim.limit < 5.1
    for _ in range(500):
        s, _ = lim.acquire()
        lim.release(s, "ok")
    assert lim.limit == 16                           # never above the ceiling
    assert lim.stats()["throttled"] == 7 and lim.stats()["in_flight"] == 0


def test_aimd_pause_blocks_new_requests_until_retry_after():
    lim = openai_api.AIMDLimiter("m", ceiling=4)
    s, _ = lim.acquire()
    lim.release(s, "throttled", 0.15)
    t0 = time.monotonic()
    _, paused = lim.acquire()
    assert time.monotonic() - t0 >= 0.14 and paused >= 0.14


def test_never_more_in_flight_than_the_limit():
    lim = openai_api.AIMDLimiter("m", ceiling=3)
    seen, lock = [], threading.Lock()
    live = [0]

    def work():
        s, _ = lim.acquire()
        with lock:
            live[0] += 1
            seen.append(live[0])
        time.sleep(0.005)
        with lock:
            live[0] -= 1
        lim.release(s, "ok")
    ts = [threading.Thread(target=work) for _ in range(30)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert max(seen) <= 3 and lim.peak <= 3


# ---------- through the client ----------

def test_429_waits_then_succeeds_and_records_the_backoff(api):
    fake = api(FakeAPI(throttle_first=3, headers={"retry-after-ms": "5"}))
    t0 = time.monotonic()
    assert openai_api.chat_json("gpt-5.4-nano", "s", "u", "x", SCHEMA) == {"ok": True}
    assert time.monotonic() - t0 >= 3 * 0.005                          # waited out each Retry-After
    st = openai_api.limiter("gpt-5.4-nano").stats()
    assert fake.refused == 3 and st["throttled"] == 3 and st["lowest"] < openai_api.MAX_CONCURRENCY


def test_quota_exhausted_fails_at_once(api):
    fake = api(FakeAPI(throttle_first=99, error={"message": "You exceeded your current quota, please check your plan "
                                                            "and billing details.", "type": "insufficient_quota",
                                                 "code": "insufficient_quota", "param": None}))
    with pytest.raises(openai_api.QuotaExceeded) as e:
        openai_api.chat_json("gpt-5.4-nano", "s", "u", "x", SCHEMA)
    assert fake.refused == 1 and "insufficient_quota" in str(e.value)  # no retry storm on an empty account
    assert isinstance(e.value, RuntimeError)                          # callers' existing except clauses still apply


def test_gives_up_after_the_patience_budget(api, monkeypatch):
    monkeypatch.setattr(openai_api, "RATE_LIMIT_PATIENCE_S", 0.05)
    fake = api(FakeAPI(throttle_first=10 ** 6, headers={"retry-after-ms": "20"}))
    t0 = time.monotonic()
    with pytest.raises(openai_api.RateLimited):
        openai_api.chat_json("gpt-5.4-nano", "s", "u", "x", SCHEMA)
    assert time.monotonic() - t0 < 2 and fake.refused >= 2


def test_other_retries_are_unchanged(api, monkeypatch):
    calls = {"n": 0}
    sleeps = []
    monkeypatch.setattr(openai_api.time, "sleep", sleeps.append)

    def flaky(req, timeout=None):
        calls["n"] += 1
        if calls["n"] <= 2:
            raise urllib.error.HTTPError(req.full_url, 503, "busy", {}, io.BytesIO(b"{}"))
        return _Resp(json.dumps({"choices": [{"message": {"content": json.dumps({"ok": True})}}],
                                 "usage": {}}).encode())
    monkeypatch.setattr(openai_api.urllib.request, "urlopen", flaky)
    assert openai_api.chat_json("gpt-5.4-nano", "s", "u", "x", SCHEMA) == {"ok": True}
    assert calls["n"] == 3 and len(sleeps) == 2 and sleeps[0] >= 1.5   # the old exponential backoff, 5xx only


def _analysis(n=60, interval=4.0):
    return {"duration": n * interval, "interval": interval, "context": "test gameplay", "transcript": [],
            "moments": [{"t": (i + 0.5) * interval, "event": f"player does thing {i}", "hype": (i * 3) % 11,
                         "mood": "hype", "hooks": [], "static": False, "speech": "", "speech_end": None}
                        for i in range(n)]}


def test_a_whole_job_on_a_low_tier_gets_slower_not_failed(api, capsys):
    fake = api(FakeAPI(capacity=2, headers={"retry-after-ms": "3"}))
    cfg = settings.load(sets=["chat.chunk=3", "chat.workers=14"], cwd_config=False)
    chat = generate.generate(_analysis(), cfg)                   # 20 writer chunks at once against room for 2
    assert sum(m["kind"] == "ai" for m in chat["messages"]) >= 40
    assert fake.refused > 0 and fake.peak["gpt-5.4-nano"] <= 2   # throttled, and never over capacity
    assert "failed" not in capsys.readouterr().err               # no chunk was lost
    st = openai_api.limiter("gpt-5.4-nano").stats()
    assert st["cuts"] >= 1 and st["lowest"] <= 4


def test_concurrent_jobs_share_one_limiter(api):
    fake = api(FakeAPI(capacity=3, headers={"retry-after-ms": "3"}))
    cfg = settings.load(sets=["chat.chunk=3"], cwd_config=False)
    out, errors = [], []

    def job():
        try:
            out.append(generate.generate(_analysis(n=45), cfg))
        except Exception as e:  # pragma: no cover - the assertion below reports it
            errors.append(e)
    ts = [threading.Thread(target=job) for _ in range(3)]       # three jobs side by side, like the server worker
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert not errors and len(out) == 3 and all(c["messages"] for c in out)
    assert [x["key"] for x in openai_api.limiter_stats()] == ["gpt-5.4-nano"]  # one limiter for the model
    assert fake.peak["gpt-5.4-nano"] <= 3


# ---------- transport errors and time budgets (found by server/scripts/loadtest.py) ----------

def test_transport_errors_are_retried_like_5xx(api, monkeypatch):
    """A dropped connection, a truncated body, a reset and a 200 that isn't JSON used to escape every caller's
    except clause (none is a RuntimeError), so one flaky response failed a whole analysis or generation."""
    import http.client
    errors = [http.client.RemoteDisconnected("Remote end closed connection without response"),
              http.client.IncompleteRead(b"{", 10), ConnectionResetError(104, "Connection reset by peer"), "html"]
    calls = {"n": 0}

    def flaky(req, timeout=None):
        calls["n"] += 1
        if errors:
            e = errors.pop(0)
            if e == "html":
                return _Resp(b"<html><h1>502 Bad Gateway</h1></html>")
            raise e
        return _Resp(json.dumps({"choices": [{"message": {"content": json.dumps({"ok": True})}}],
                                 "usage": {}}).encode())
    monkeypatch.setattr(openai_api.urllib.request, "urlopen", flaky)
    assert openai_api.chat_json("gpt-5.4-nano", "s", "u", "x", SCHEMA) == {"ok": True}
    assert calls["n"] == 5


def test_transport_errors_that_persist_end_as_runtime_error(api, monkeypatch):
    import http.client

    def dead(req, timeout=None):
        raise http.client.RemoteDisconnected("Remote end closed connection without response")
    monkeypatch.setattr(openai_api.urllib.request, "urlopen", dead)
    with pytest.raises(RuntimeError, match="unreachable"):
        openai_api.chat_json("gpt-5.4-nano", "s", "u", "x", SCHEMA)


def test_acquire_gives_up_at_its_deadline():
    lim = openai_api.AIMDLimiter("m", ceiling=1)
    s, _ = lim.acquire()
    t0 = time.monotonic()
    assert lim.acquire(deadline=time.monotonic() + 0.05) is None   # the only slot is taken
    assert time.monotonic() - t0 < 1
    lim.release(s, "ok")
    assert lim.acquire(deadline=time.monotonic() + 0.05) is not None
    lim2 = openai_api.AIMDLimiter("m2", ceiling=4)
    s, _ = lim2.acquire()
    lim2.release(s, "throttled", 30.0)                              # paused for 30 s by a 429
    assert lim2.acquire(deadline=time.monotonic() + 0.05) is None


def test_budget_caps_5xx_backoff(api, monkeypatch):
    sleeps = []
    monkeypatch.setattr(openai_api.time, "sleep", sleeps.append)

    def down(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 503, "busy", {}, io.BytesIO(b"{}"))
    monkeypatch.setattr(openai_api.urllib.request, "urlopen", down)
    with pytest.raises(openai_api.OpenAIError):
        openai_api.moderate(["hi"], budget_s=2.0)
    assert sum(sleeps) < 2.0                                       # never sleeps past its budget
    sleeps.clear()
    with pytest.raises(openai_api.OpenAIError):
        openai_api.moderate(["hi"])                                # no budget: the full patient policy
    assert len(sleeps) == 5


def test_timeout_per_attempt_is_bounded_by_the_budget(api, monkeypatch):
    seen = []

    def hang(req, timeout=None):
        seen.append(timeout)
        raise TimeoutError("timed out")
    monkeypatch.setattr(openai_api.urllib.request, "urlopen", hang)
    with pytest.raises(RuntimeError):
        openai_api.moderate(["hi"], budget_s=3.0)
    assert seen and max(seen) <= 3.0
    seen.clear()
    with pytest.raises(RuntimeError):
        openai_api.chat_json("gpt-5.4-nano", "s", "u", "x", SCHEMA)
    assert seen[0] == openai_api.REQUEST_TIMEOUT_S


def test_quota_and_revoked_key_reach_the_error_listeners(api, monkeypatch):
    events = []
    monkeypatch.setattr(openai_api, "_error_listeners", [events.append])
    api(FakeAPI(throttle_first=1, error={"message": "You exceeded your current quota", "type": "insufficient_quota",
                                         "code": "insufficient_quota", "param": None}))
    with pytest.raises(openai_api.QuotaExceeded):
        openai_api.chat_json("gpt-5.4-nano", "s", "u", "x", SCHEMA)

    def revoked(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 401, "no", {}, io.BytesIO(json.dumps(
            {"error": {"message": "Incorrect API key provided", "code": "invalid_api_key"}}).encode()))
    monkeypatch.setattr(openai_api.urllib.request, "urlopen", revoked)
    with pytest.raises(openai_api.OpenAIError):
        openai_api.chat_json("gpt-5.4-nano", "s", "u", "x", SCHEMA)
    assert [e["kind"] for e in events] == ["quota", "auth"] and events[0]["model"] == "gpt-5.4-nano"


# ---------- why a call failed: the run's ledger keeps it (the web server's worker waits out outages) ----------

def test_failure_kinds():
    p = "/v1/chat/completions"
    E = openai_api.OpenAIError
    cases = [(E(p, 503, "{}"), "unavailable"), (E(p, 502, "{}"), "unavailable"), (E(p, 408, "{}"), "unavailable"),
             (openai_api.RateLimited(p, 429, "{}"), "unavailable"), (openai_api.Unreachable("x unreachable"), "unavailable"),
             (openai_api.QuotaExceeded(p, 429, "{}"), "quota"), (E(p, 401, "{}"), "auth"), (E(p, 403, "{}"), "auth"),
             (openai_api.ModelUnavailable(p, 404, "{}"), "model"), (E(p, 400, "{}"), "rejected"),
             (openai_api.Refused("model refused: no"), "refused"), (ValueError("not json"), "bad_output"),
             (KeyError("choices"), "bad_output"), (RuntimeError("anything else"), "other")]
    for e, kind in cases:
        assert openai_api.failure_kind(e) == kind, e
    # still RuntimeErrors, with the old messages: every engine stage's `except RuntimeError` keeps working
    assert issubclass(openai_api.Unreachable, RuntimeError) and issubclass(openai_api.Refused, RuntimeError)


def _http(code, error=None):
    def fail(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, code, "x", {}, io.BytesIO(json.dumps({"error": error or {}}).encode()))
    return fail


def test_chat_json_and_transcribe_put_why_they_failed_on_the_ledger(api, monkeypatch, tmp_path):
    led = openai_api.Ledger()
    monkeypatch.setattr(openai_api.urllib.request, "urlopen", _http(503))
    with pytest.raises(openai_api.OpenAIError):
        openai_api.chat_json("gpt-5.4-nano", "s", "u", "x", SCHEMA, ledger=led)
    monkeypatch.setattr(openai_api.urllib.request, "urlopen", _http(400, {"message": "bad request"}))
    with pytest.raises(openai_api.OpenAIError):
        openai_api.chat_json("gpt-5.4-nano", "s", "u", "x", SCHEMA, ledger=led)

    def refusal(req, timeout=None):
        return _Resp(json.dumps({"choices": [{"message": {"content": None, "refusal": "no"}}], "usage": {}}).encode())
    monkeypatch.setattr(openai_api.urllib.request, "urlopen", refusal)
    with pytest.raises(openai_api.Refused):
        openai_api.chat_json("gpt-5.4-nano", "s", "u", "x", SCHEMA, ledger=led)
    audio = tmp_path / "a.webm"
    audio.write_bytes(b"\x1a\x45\xdf\xa3 not really audio")

    def dead(req, timeout=None):
        raise ConnectionResetError("reset by peer")
    monkeypatch.setattr(openai_api.urllib.request, "urlopen", dead)
    with pytest.raises(openai_api.Unreachable, match="unreachable"):
        openai_api.transcribe(audio, "whisper-1", 6.0, led)
    monkeypatch.setattr(openai_api.urllib.request, "urlopen", _http(404, {"code": "model_not_found",
                                                                         "message": "The model does not exist"}))
    with pytest.raises(openai_api.TranscriptionUnavailable):  # handled by the caller (no speech): not a failure
        openai_api.transcribe(audio, "whisper-1", 6.0, led)
    assert led.failed == {"unavailable": 2, "rejected": 1, "refused": 1}
    monkeypatch.setattr(openai_api.urllib.request, "urlopen", _http(503))
    with pytest.raises(openai_api.OpenAIError):  # without a run's ledger nothing is recorded (not the module's)
        openai_api.chat_json("gpt-5.4-nano", "s", "u", "x", SCHEMA)
    assert not openai_api.LEDGER.failed


# ---------- the owner panel's numbers: the last hour per model ----------

def test_limiter_stats_count_the_last_hours_429s_and_pause_time(monkeypatch):
    clock = [1000.0]
    monkeypatch.setattr(openai_api, "_clock", lambda: clock[0])
    lim = openai_api.AIMDLimiter("m", ceiling=8)
    slots = [lim.acquire()[0] for _ in range(5)]
    lim.release(slots[0], "throttled", 10.0)       # paused 1000 -> 1010
    clock[0] = 1004.0
    lim.release(slots[1], "throttled", 10.0)       # pause pushed to 1014: only the 4 new seconds count
    st = lim.stats()
    assert (st["throttled_1h"], st["paused_1h_s"], st["peak_1h"], st["limit"]) == (2, 4.0, 5, 4)
    clock[0] = 1030.0
    for s in slots[2:]:
        lim.release(s, "ok")
    st = lim.stats()
    assert st["paused_1h_s"] == 14.0 and st["paused_for_s"] == 0 and st["in_flight"] == 0
    clock[0] = 1000.0 + openai_api.STATS_WINDOW_S + 120  # an hour later: the window has moved past all of it
    st = lim.stats()
    assert (st["throttled_1h"], st["paused_1h_s"], st["peak_1h"]) == (0, 0.0, 0)
    assert st["throttled"] == 2 and st["peak"] == 5  # the all-time counters stay
