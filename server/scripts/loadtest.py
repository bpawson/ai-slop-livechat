#!/usr/bin/env python3
"""Load + fault test for the AI Slop Livechat backend: the REAL server, a FAKE OpenAI, simulated browsers.

    .venv/bin/python server/scripts/loadtest.py                       # every scenario (a-k), ~40 min, $0
    .venv/bin/python server/scripts/loadtest.py --scenario baseline   # one (or a comma list) of them
    .venv/bin/python server/scripts/loadtest.py --smoke               # 2 users x 1 short job, ~10 s

Scenarios: baseline (a), ratelimit (b), outage (c), quota (d), crash (e), spendcap (f), abuse (g), disk (i),
flaky (j), api (k); the credits-ledger audit (h) runs inside every one. Owner's guide: OWNER.md section 8;
numbers and sizing: server/deploy/DEPLOY.md section 10.
    .venv/bin/python server/scripts/loadtest.py --scenario baseline --users 20 --jobs 3 --worker-concurrency 6

What it does, per scenario: starts server/scripts/fake_openai.py and the real server (uvicorn app.main:app, one worker,
APP_ENV=dev, a fresh scratch DATA_DIR, the job worker on, OPENAI_BASE_URL -> the fake, a dummy key, HOME pointed at
the scratch dir so ~/.openai-key can never be read), then drives N simulated users through the HTTP API exactly like
web/js/app.js does: dev magic-link sign-in, create a job, upload frames (40 per request, 3 requests in flight) and
audio segments, start, poll every 1.8 s, load the chat, restyle, save an editor edit, redo a 30-second window.

Measured: jobs per minute, time-to-chat p50/p95, queue wait, HTTP status / latency per route, error types, the
server process's CPU (incl. its ffmpeg children), RSS, threads and open files, the worker's queue, SQLite "database is
locked" errors and tracebacks in the server log, what the fake saw (requests, 429s, peak in-flight per model), the
owner alerts that fired, a credits-ledger audit and a disk audit.

Every scenario prints a PASS/FAIL table; the full numbers go to <out>/report.json and <out>/report.md
(default out: server/data/loadtest/<timestamp>/). Exit code 1 if any check failed. No real OpenAI call is possible:
the driver refuses to start unless OPENAI_BASE_URL is http://127.0.0.1, and the server never gets a real key.
Linux only for the CPU / RSS / file-handle numbers (it reads /proc); everything else works anywhere.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import datetime as dt
import io
import json
import math
import os
import random
import re
import signal
import socket
import sqlite3
import statistics
import subprocess
import sys
import threading
import time
import traceback
from collections import Counter, defaultdict
from pathlib import Path

import httpx

SCRIPTS = Path(__file__).resolve().parent
SERVER = SCRIPTS.parent
ROOT = SERVER.parent
VENV_PY = ROOT / ".venv" / "bin" / "python"
PY = str(VENV_PY if VENV_PY.exists() else Path(sys.executable))
AVOID_PORTS = {3000, 3001, 4173, 4174, 5173, 8000, 8765}
DUMMY_KEY = "sk-loadtest-FAKE-not-a-real-key"
ADMIN = "owner@loadtest.test"
CLK = os.sysconf("SC_CLK_TCK") if hasattr(os, "sysconf") else 100
PAGE = os.sysconf("SC_PAGE_SIZE") if hasattr(os, "sysconf") else 4096
_STARTED: list[subprocess.Popen] = []   # every process this driver started (and the only ones it ever kills)


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def free_port() -> int:
    while True:
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        if port not in AVOID_PORTS:
            return port


def pct(vals: list[float], q: float) -> float | None:
    vals = sorted(v for v in vals if v is not None)
    if not vals:
        return None
    k = (len(vals) - 1) * q
    lo, hi = math.floor(k), math.ceil(k)
    return round(vals[lo] + (vals[hi] - vals[lo]) * (k - lo), 3)


def dist(vals: list[float]) -> dict:
    vals = [v for v in vals if v is not None]
    return {"n": len(vals), "p50": pct(vals, 0.5), "p95": pct(vals, 0.95), "max": round(max(vals), 3) if vals else None}


# ---------------------------------------------------------------- processes

class Fake:
    """server/scripts/fake_openai.py in its own process (its CPU never counts as the server's)."""

    def __init__(self, workdir: Path, faults: dict):
        self.port = free_port()
        self.url = f"http://127.0.0.1:{self.port}/v1"
        self.log = open(workdir / "fake_openai.log", "w")
        self.proc = subprocess.Popen([PY, str(SCRIPTS / "fake_openai.py"), "--port", str(self.port)],
                                     stdout=self.log, stderr=subprocess.STDOUT, cwd=str(workdir))
        _STARTED.append(self.proc)
        self.http = httpx.Client(base_url=f"http://127.0.0.1:{self.port}", timeout=10)
        deadline = time.time() + 15
        while time.time() < deadline:
            try:
                if self.http.get("/_fake/health").status_code == 200:
                    break
            except httpx.HTTPError:
                time.sleep(0.1)
        else:
            raise RuntimeError("fake OpenAI didn't start")
        self.set(**faults)

    def set(self, **faults) -> dict:
        r = self.http.post("/_fake/faults", json=faults)
        r.raise_for_status()
        return r.json()

    def stats(self) -> dict:
        return self.http.get("/_fake/stats").json()

    def stop(self) -> None:
        _stop(self.proc)
        self.http.close()
        self.log.close()


def _stop(p: subprocess.Popen, grace: float = 25.0) -> None:
    if p.poll() is None:
        p.send_signal(signal.SIGTERM)
        try:
            p.wait(grace)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait(10)
    if p in _STARTED:
        _STARTED.remove(p)


class Server:
    """The real server: uvicorn app.main:app, one worker, like the production entrypoint."""

    def __init__(self, workdir: Path, fake_url: str, env_extra: dict | None = None):
        if not re.fullmatch(r"http://127\.0\.0\.1:\d+/v1", fake_url):
            raise SystemExit(f"refusing to start: OPENAI_BASE_URL must be the local fake, got {fake_url!r}")
        self.workdir = workdir
        self.data_dir = workdir / "data"
        self.home = workdir / "home"   # Path.home() for the server: ~/.openai-key can't be found from here
        self.home.mkdir(parents=True, exist_ok=True)
        self.fake_url = fake_url
        self.env_extra = dict(env_extra or {})
        self.port = free_port()
        self.base = f"http://127.0.0.1:{self.port}"
        self.log_path = workdir / "server.log"
        self.proc: subprocess.Popen | None = None
        self.starts = 0
        self._links: dict[str, str] = {}
        self._log_pos = 0
        self._lock = threading.Lock()

    def env(self) -> dict:
        env = {
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": str(self.home), "LANG": "C.UTF-8",
            "PYTHONUNBUFFERED": "1", "APP_ENV": "dev", "APP_URL": self.base, "DATA_DIR": str(self.data_dir),
            "WEB_DIR": str(self.workdir / "no-web"),        # API only: the static site isn't under test
            "OPENAI_BASE_URL": self.fake_url, "OPENAI_API_KEY": DUMMY_KEY,
            "WORKER_ENABLED": "1", "WORKER_CONCURRENCY": "4", "TRUST_PROXY_HEADERS": "xff",
            "ADMIN_EMAILS": ADMIN, "ALERTS": "on", "COOKIE_SECURE": "0", "BACKUPS": "0", "SIGNUPS": "open",
            "DAILY_SPEND_CAP_USD": "1000", "FREE_GRANTS_PER_IP_WEEK": "5",
        }
        env.update({k: str(v) for k, v in self.env_extra.items()})
        assert env["OPENAI_API_KEY"] == DUMMY_KEY and env["OPENAI_BASE_URL"].startswith("http://127.0.0.1:")
        assert not any(k in env for k in ("RESEND_API_KEY", "STRIPE_SECRET_KEY")), "no real third-party keys"
        return env

    def start(self, timeout: float = 45) -> None:
        self.starts += 1
        logf = open(self.log_path, "a")
        logf.write(f"\n===== loadtest: server start #{self.starts} at {time.strftime('%H:%M:%S')} =====\n")
        logf.flush()
        self.proc = subprocess.Popen(
            [PY, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(self.port), "--workers", "1",
             "--no-proxy-headers", "--no-server-header", "--timeout-graceful-shutdown", "20"],
            cwd=str(SERVER), env=self.env(), stdout=logf, stderr=subprocess.STDOUT)
        _STARTED.append(self.proc)
        logf.close()
        deadline = time.time() + timeout
        with httpx.Client(base_url=self.base, timeout=5) as c:
            while time.time() < deadline:
                if self.proc.poll() is not None:
                    raise RuntimeError(f"server exited at startup (see {self.log_path})")
                try:
                    r = c.get("/api/health")
                    if r.status_code == 200 and r.json().get("ok"):
                        return
                except (httpx.HTTPError, ValueError):
                    pass
                time.sleep(0.2)
        raise RuntimeError(f"server not healthy after {timeout}s (see {self.log_path})")

    @property
    def pid(self) -> int | None:
        return self.proc.pid if self.proc and self.proc.poll() is None else None

    def kill(self) -> None:
        """SIGKILL: no shutdown hooks, like an OOM kill or a pulled plug."""
        if self.proc and self.proc.poll() is None:
            self.proc.kill()
            self.proc.wait(10)
        if self.proc in _STARTED:
            _STARTED.remove(self.proc)

    def stop(self) -> None:
        if self.proc:
            _stop(self.proc)

    def restart(self, env_extra: dict | None = None) -> None:
        self.stop()
        if env_extra:
            self.env_extra.update(env_extra)
        self.start()

    def magic_link(self, email: str, timeout: float = 10) -> str:
        """The dev magic link the server logged for this email (APP_ENV=dev without RESEND_API_KEY)."""
        rx = re.compile(r"DEV magic link for (\S+): (\S+)")
        deadline = time.time() + timeout
        while time.time() < deadline:
            with self._lock:
                with open(self.log_path, "r", errors="replace") as f:
                    f.seek(self._log_pos)
                    chunk = f.read()
                    self._log_pos = f.tell()
                for m in rx.finditer(chunk):
                    self._links[m.group(1)] = m.group(2)
                link = self._links.pop(email, None)
            if link:
                return link
            time.sleep(0.05)
        raise RuntimeError(f"no magic link logged for {email}")

    def db(self) -> sqlite3.Connection:
        c = sqlite3.connect(self.data_dir / "app.db", timeout=30, isolation_level=None)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA busy_timeout=30000")
        return c


# ---------------------------------------------------------------- resource sampler

def _proc_stat(pid: int) -> tuple[float, float, int] | None:
    """(own cpu s, reaped children cpu s, ppid)"""
    try:
        f = open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split()
        return (int(f[11]) + int(f[12])) / CLK, (int(f[13]) + int(f[14])) / CLK, int(f[1])
    except (OSError, IndexError, ValueError):
        return None


def _rss_mb(pid: int) -> float:
    try:
        return int(open(f"/proc/{pid}/statm").read().split()[1]) * PAGE / 1e6
    except (OSError, IndexError, ValueError):
        return 0.0


class Sampler(threading.Thread):
    """Once a second: the server's CPU (own + ffmpeg children), RSS, threads, open fds; every 2 s /api/health."""

    def __init__(self, server: Server):
        super().__init__(daemon=True, name="sampler")
        self.server = server
        self.samples: list[dict] = []
        self.health: list[dict] = []
        self.stop_ev = threading.Event()
        self._last: tuple[float, float, int] | None = None

    def run(self) -> None:
        http = httpx.Client(base_url=self.server.base, timeout=30)
        k = 0
        while not self.stop_ev.wait(1.0):
            k += 1
            pid = self.server.pid
            if pid and Path("/proc").is_dir():
                self.samples.append(self._sample(pid))
            if k % 2 == 0:
                t0 = time.time()
                try:
                    r = http.get("/api/health")
                    w = r.json().get("worker", {})
                    self.health.append({"t": t0, "lat": time.time() - t0, "status": r.status_code,
                                        "active": w.get("active"), "queued": w.get("queued")})
                except (httpx.HTTPError, ValueError) as e:
                    self.health.append({"t": t0, "lat": time.time() - t0, "status": 0, "err": type(e).__name__})
        http.close()

    def _sample(self, pid: int) -> dict:
        now = time.time()
        st = _proc_stat(pid)
        own, reaped = (st[0], st[1]) if st else (0.0, 0.0)
        live_kids, kids_rss = 0.0, 0.0
        for d in os.listdir("/proc"):
            if d.isdigit() and int(d) != pid:
                s = _proc_stat(int(d))
                if s and s[2] == pid:
                    live_kids += s[0]
                    kids_rss += _rss_mb(int(d))
        cpu = own + reaped + live_kids
        threads = fds = 0
        try:
            threads = int(re.search(r"Threads:\s+(\d+)", open(f"/proc/{pid}/status").read()).group(1))
            fds = len(os.listdir(f"/proc/{pid}/fd"))
        except (OSError, AttributeError):
            pass
        pct_now = None
        if self._last and self._last[2] == pid and now > self._last[0]:
            pct_now = max(0.0, 100 * (cpu - self._last[1]) / (now - self._last[0]))
        self._last = (now, cpu, pid)
        return {"t": now, "pid": pid, "cpu_s": cpu, "cpu_pct": pct_now, "rss_mb": _rss_mb(pid),
                "kids_rss_mb": kids_rss, "threads": threads, "fds": fds}

    def summary(self, jobs_done: int) -> dict:
        s = self.samples
        cpu_pcts = [x["cpu_pct"] for x in s if x["cpu_pct"] is not None]
        by_pid: dict[int, list[float]] = defaultdict(list)
        for x in s:
            by_pid[x["pid"]].append(x["cpu_s"])
        cpu_total = sum(max(v) - min(v) for v in by_pid.values())  # per process life (restarts start at 0)
        rss = [x["rss_mb"] + x["kids_rss_mb"] for x in s]
        busy = [x for x in s if x["cpu_pct"] is not None and x["cpu_pct"] > 5]
        h = self.health
        return {
            "samples": len(s), "cpu_s_total": round(cpu_total, 1),
            "cpu_s_per_job": round(cpu_total / jobs_done, 2) if jobs_done else None,
            "cpu_pct_avg": round(statistics.mean(cpu_pcts), 1) if cpu_pcts else None,
            "cpu_pct_avg_busy": round(statistics.mean(x["cpu_pct"] for x in busy), 1) if busy else None,
            "cpu_pct_p95": pct(cpu_pcts, 0.95), "cpu_pct_peak": round(max(cpu_pcts), 1) if cpu_pcts else None,
            "rss_mb_start": round(rss[0], 1) if rss else None, "rss_mb_peak": round(max(rss), 1) if rss else None,
            "rss_mb_end": round(rss[-1], 1) if rss else None,
            "threads_peak": max((x["threads"] for x in s), default=None),
            "fds_peak": max((x["fds"] for x in s), default=None), "fds_end": s[-1]["fds"] if s else None,
            "worker_active_peak": max((x.get("active") or 0 for x in h), default=None),
            "queued_peak": max((x.get("queued") or 0 for x in h), default=None),
            "health_latency_s": dist([x["lat"] for x in h if x["status"]]),
            "health_failures": sum(1 for x in h if x["status"] not in (200,)),
        }


# ---------------------------------------------------------------- media

class Media:
    """Small JPEG frames (512x288, ~10-25 KB, each visibly different so none is skipped as static) and audio
    segments (mono 16 kHz Opus in WebM, a tone whose loudness changes so the free audio features have peaks)."""

    def __init__(self, workdir: Path):
        from PIL import Image, ImageDraw
        self.dir = workdir / "media"
        self.dir.mkdir(parents=True, exist_ok=True)
        rng = random.Random(7)
        self.frames: list[bytes] = []
        for k in range(48):
            im = Image.new("RGB", (512, 288), tuple(rng.randrange(256) for _ in range(3)))
            d = ImageDraw.Draw(im)
            for _ in range(6):
                x, y = rng.randrange(480), rng.randrange(260)
                d.rectangle([x, y, x + rng.randrange(40, 260), y + rng.randrange(30, 160)],
                            fill=tuple(rng.randrange(256) for _ in range(3)))
            d.text((10, 10), f"frame {k} players left {rng.randint(2, 99)}", fill=(255, 255, 255))
            buf = io.BytesIO()
            im.save(buf, "JPEG", quality=72)
            self.frames.append(buf.getvalue())
        self._audio: dict[str, bytes] = {}
        self._lock = threading.Lock()

    def frame(self, i: int) -> bytes:
        return self.frames[i % len(self.frames)]

    def audio(self, seconds: float, fmt: str = "webm") -> bytes:
        key = f"{seconds:.3f}.{fmt}"
        with self._lock:
            if key in self._audio:
                return self._audio[key]
            path = self.dir / key
            codec = {"webm": ["-c:a", "libopus", "-b:a", "32k"], "ogg": ["-c:a", "libopus", "-b:a", "32k"],
                     "wav": ["-c:a", "pcm_s16le"]}[fmt]
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
                            f"sine=frequency=330:duration={seconds}", "-af",
                            "volume='0.08+0.9*gt(mod(t,13),12)':eval=frame", "-ac", "1", "-ar", "16000", *codec,
                            str(path)], check=True)
            self._audio[key] = path.read_bytes()
            return self._audio[key]


# ---------------------------------------------------------------- metrics

class Metrics:
    def __init__(self):
        self.lock = threading.Lock()
        self.requests: list[dict] = []
        self.jobs: list[dict] = []
        self.events: list[dict] = []

    def req(self, **kw) -> None:
        with self.lock:
            self.requests.append(kw)

    def job(self, rec: dict) -> None:
        with self.lock:
            self.jobs.append(rec)

    def event(self, what: str, **kw) -> None:
        with self.lock:
            self.events.append({"t": time.time(), "what": what, **kw})

    def http_summary(self) -> dict:
        by: dict[str, list[dict]] = defaultdict(list)
        for r in self.requests:
            by[f"{r['method']} {r['route']}"].append(r)
        out = {}
        for k, rs in sorted(by.items()):
            out[k] = {"n": len(rs), "status": dict(Counter(str(r["status"]) for r in rs)),
                      **{f"lat_{q}": v for q, v in dist([r["lat"] for r in rs]).items() if q != "n"}}
        return out


ROUTES = [(re.compile(p), r) for p, r in [
    (r"^/api/jobs/[^/]+/audio/\d+$", "/api/jobs/{id}/audio/{seg}"), (r"^/api/jobs/[^/]+/frames$", "/api/jobs/{id}/frames"),
    (r"^/api/jobs/[^/]+/start$", "/api/jobs/{id}/start"), (r"^/api/jobs/[^/]+/chat\.json", "/api/jobs/{id}/chat.json"),
    (r"^/api/jobs/[^/]+/generate$", "/api/jobs/{id}/generate"), (r"^/api/jobs/[^/]+/chat$", "/api/jobs/{id}/chat"),
    (r"^/api/jobs/[^/]+/regenerate-window$", "/api/jobs/{id}/regenerate-window"),
    (r"^/api/jobs/[^/?]+$", "/api/jobs/{id}"), (r"^/api/jobs(\?.*)?$", "/api/jobs")]]


def route_of(path: str) -> str:
    p = path.split("?", 1)[0] if not path.startswith("/api/jobs?") else path
    for rx, name in ROUTES:
        if rx.match(p):
            return name
    return p.split("?", 1)[0]


# ---------------------------------------------------------------- simulated browser

class Rejected(Exception):
    def __init__(self, step: str, status: int, detail: str):
        super().__init__(f"{step}: HTTP {status}: {detail}")
        self.step, self.status, self.detail = step, status, detail


class User:
    """One creator in a browser tab: the calls web/js/app.js makes, in the same order and cadence."""

    POLL_S = 1.8

    def __init__(self, ctx: "Ctx", n: int, plan: str = "free", ip: str | None = None):
        self.ctx, self.n, self.plan = ctx, n, plan
        self.email = f"user{n}.{ctx.tag}@loadtest.test"
        self.ip = ip or f"10.{(n >> 8) & 255}.{n & 255}.{1 + n % 250}"
        self.http = httpx.Client(base_url=ctx.server.base, timeout=httpx.Timeout(120, connect=10),
                                 headers={"X-Forwarded-For": self.ip, "Origin": ctx.server.base,
                                          "User-Agent": "Mozilla/5.0 (loadtest)"})

    # -- plumbing --
    def call(self, method: str, path: str, ok=(200, 201, 202), step: str | None = None, **kw) -> httpx.Response:
        t0 = time.time()
        status, err = 0, None
        try:
            r = self.http.request(method, path, **kw)
            status = r.status_code
            return r
        except httpx.HTTPError as e:
            err = type(e).__name__
            raise
        finally:
            self.ctx.metrics.req(method=method, route=route_of(path), status=status if not err else err,
                                 lat=round(time.time() - t0, 4), t=t0, user=self.n)

    def ok(self, r: httpx.Response, step: str, codes=(200, 201, 202)) -> dict:
        if r.status_code not in codes:
            try:
                detail = r.json().get("detail", "")
            except ValueError:
                detail = r.text[:200]
            raise Rejected(step, r.status_code, str(detail)[:200])
        return r.json() if r.content else {}

    def tolerant(self, method: str, path: str, step: str, tries: int = 40, **kw) -> dict:
        """What the browser does for polling: keep going through blips (5xx, 429, network) a while."""
        last = None
        for _ in range(tries):
            try:
                r = self.call(method, path, **kw)
            except httpx.HTTPError as e:
                last = type(e).__name__
                time.sleep(1.0)
                continue
            if r.status_code >= 500 or r.status_code == 429:
                last = r.status_code
                time.sleep(1.0)
                continue
            return self.ok(r, step)
        raise Rejected(step, last if isinstance(last, int) else 0, f"kept failing: {last}")

    # -- flow --
    def sign_in(self) -> None:
        self.ok(self.call("POST", "/api/auth/magic-link", json={"email": self.email}), "magic-link")
        link = self.ctx.server.magic_link(self.email)
        token = link.split("token=", 1)[1]
        self.ok(self.call("POST", "/api/auth/verify", json={"token": token}), "verify")
        self.ctx.harness_grant(self.email, self.ctx.grant_minutes, self.plan)
        self.ok(self.call("GET", "/api/me"), "me")
        self.ok(self.call("GET", "/api/styles"), "styles")

    def run_job(self, duration: float, restyle: bool = True, edit: bool = True, redo: bool = True,
                deadline_s: float = 900, after_start=None) -> dict:
        rec = {"user": self.n, "plan": self.plan, "duration_s": duration, "t_create": time.time(), "outcome": None}
        try:
            self._job(rec, duration, restyle, edit, redo, deadline_s, after_start)
        except Rejected as e:
            rec.update(outcome=f"rejected:{e.step}", status=e.status, detail=e.detail)
        except Exception as e:  # noqa: BLE001 (the driver must survive anything the server does)
            rec.update(outcome="driver_error", detail=f"{type(e).__name__}: {e}"[:300])
            rec["trace"] = traceback.format_exc()[-1500:]
        rec["t_end"] = time.time()
        self.ctx.metrics.job(rec)
        return rec

    def _job(self, rec, duration, restyle, edit, redo, deadline_s, after_start) -> None:
        style = "brainrot"
        body = {"duration_s": duration, "interval": 4.0, "context": "gameplay recording",
                "settings": {"chat": {"audience": "medium"}}, "has_audio": True, "audio_format": "webm",
                "width": 1920, "height": 1080, "title": f"loadtest {self.n}", "style": style}
        r = self.call("POST", "/api/jobs", json=body)
        if r.status_code == 503 and "check that text" in r.text:  # moderation hiccup: retry once, like Make does
            time.sleep(4)
            r = self.call("POST", "/api/jobs", json=body)
        job = self.ok(r, "create", (201,))
        jid = rec["job_id"] = job["id"]
        rec["t_created"] = time.time()
        plan = job["upload"]
        ts = plan["frames"]["timestamps"]
        reqs = []
        with cf.ThreadPoolExecutor(3) as ex:  # app.js keeps up to 3 uploads in flight
            for i in range(0, len(ts), 40):
                batch = ts[i:i + 40]
                files = [("files", (f"f{k}.jpg", self.ctx.media.frame(i + k), "image/jpeg")) for k in range(len(batch))]
                reqs.append(ex.submit(self.call, "POST", plan["frames"]["post_url"], files=files,
                                      data={"timestamps": json.dumps(batch)}))
            for seg in plan["audio"]["segments"]:
                data = self.ctx.media.audio(seg["duration"])
                reqs.append(ex.submit(self.call, "PUT", plan["audio"]["put_url"].format(seg=seg["seg"]),
                                      content=data, headers={"Content-Type": "audio/webm"}))
            for f in reqs:
                self.ok(f.result(), "upload")
        rec["t_uploaded"] = time.time()
        self.ok(self.call("POST", f"/api/jobs/{jid}/start"), "start")
        rec["t_started"] = time.time()
        if after_start:
            after_start(rec)
        end = rec["t_started"] + deadline_s
        j = self._wait(jid, rec, lambda j: j["status"] in ("failed", "purged") or (
            j["status"] == "ready" and j["generations"] and j["generations"][0]["status"] in ("done", "failed")), end)
        if j is None:
            rec["outcome"] = "stuck"
            return
        if j["status"] != "ready":
            rec.update(outcome="analysis_failed", detail=j.get("error"))
            return
        g1 = j["generations"][0]
        if g1["status"] != "done":
            rec.update(outcome="generation_failed", detail=g1.get("error"))
            return
        rec["t_gen1"] = rec.get("t_gen1") or time.time()
        chat = self.ok(self.call("GET", f"/api/jobs/{jid}/chat.json?generation=1"), "chat.json")
        rec["t_chat"] = time.time()
        rec["messages"] = len(chat.get("messages", []))
        rec["plan_status"] = (chat.get("plan") or {}).get("status")
        rec["outcome"] = "chat"
        n = 1
        if restyle:
            new = "wholesome" if self.plan == "free" else "sportscaster"
            t0 = time.time()
            self.ok(self.call("POST", f"/api/jobs/{jid}/generate", json={"style": new, "settings": {}}), "restyle",
                    (202,))
            j = self._wait(jid, rec, lambda j: len(j["generations"]) >= 2 and j["generations"][1]["status"] in (
                "done", "failed"), time.time() + deadline_s)
            if j is None:
                rec["restyle"] = "stuck"
            else:
                rec["restyle"] = j["generations"][1]["status"]
                rec["restyle_s"] = round(time.time() - t0, 2)
                if rec["restyle"] == "done":
                    n = 2
                    chat = self.ok(self.call("GET", f"/api/jobs/{jid}/chat.json?generation=2"), "chat.json")
                else:
                    rec["restyle_error"] = j["generations"][1].get("error")
        if edit:
            msgs = chat["messages"]
            k = next((i for i, m in enumerate(msgs) if m.get("kind") == "ai"), None)
            if k is not None:
                msgs[k] = {**msgs[k], "text": f"edited by the load test {self.n}"}
            t0 = time.time()
            r = self.ok(self.call("POST", f"/api/jobs/{jid}/chat", json={
                "generation": n, "chat": {"crowd": chat["crowd"], "messages": msgs, "pinned": chat.get("pinned", [])},
                "auto": False}), "edit")
            rec["edit_s"] = round(time.time() - t0, 2)
            n = r["generation"]
            self.ok(self.call("GET", f"/api/jobs/{jid}/chat.json?generation={n}"), "chat.json")
        if redo:
            t0 = time.time()
            try:
                r = self.call("POST", f"/api/jobs/{jid}/regenerate-window", json={"generation": n, "t0": 10, "t1": 40})
            except httpx.HTTPError as e:  # the server died under it (crash test): the browser shows an error
                rec["redo"] = type(e).__name__
                return
            rec["redo"] = r.status_code
            rec["redo_s"] = round(time.time() - t0, 2)
            if r.status_code == 200:
                self.ok(self.call("GET", f"/api/jobs/{jid}/chat.json?generation={r.json()['generation']}"),
                        "chat.json")

    def _wait(self, jid: str, rec: dict, done, end: float) -> dict | None:
        while time.time() < end:
            time.sleep(self.POLL_S)
            try:
                j = self.tolerant("GET", f"/api/jobs/{jid}", "poll", tries=3)
            except Rejected as e:
                if e.status in (0, 429) or e.status >= 500:  # server down (crash test): keep polling
                    continue
                raise
            now = time.time()
            if j["status"] == "analyzing" and "t_analyzing" not in rec:
                rec["t_analyzing"] = now
            if j["status"] == "ready" and "t_ready" not in rec:
                rec["t_ready"] = now
                rec.setdefault("t_analyzing", now)
            if "paused" in (j.get("stage") or ""):
                rec["saw_paused"] = True
            if j.get("waiting"):  # the worker is waiting out an OpenAI outage (worker.OUTAGE_STAGE)
                rec.setdefault("outage_waits", []).append(j["waiting"].get("retry_in_s"))
                rec.setdefault("outage_message", j["waiting"].get("message"))  # the first one the user saw
            if j["generations"] and j["generations"][0]["status"] == "done" and "t_gen1" not in rec:
                rec["t_gen1"] = now
            if done(j):
                return j
        return None

    def close(self) -> None:
        self.http.close()


# ---------------------------------------------------------------- scenario context

class Ctx:
    def __init__(self, name: str, out: Path, args, faults: dict | None = None, env: dict | None = None):
        self.name, self.args = name, args
        self.tag = f"{name}{int(time.time()) % 100000}"
        self.dir = out / name
        self.dir.mkdir(parents=True, exist_ok=True)
        self.metrics = Metrics()
        self.media = Media(self.dir)
        self.grant_minutes = args.grant_minutes
        faults = {"latency_scale": args.latency_scale, **(faults or {})}
        self.fake = Fake(self.dir, faults)
        env = {"WORKER_CONCURRENCY": args.worker_concurrency, **(env or {})}
        self.server = Server(self.dir, self.fake.url, env)
        self.server.start()
        self.sampler = Sampler(self.server)
        self.sampler.start()
        self.t0 = time.time()
        self.checks: list[dict] = []
        self.notes: list[str] = []
        self.extra: dict = {}
        log(f"{name}: server :{self.server.port} (pid {self.server.pid}), fake :{self.fake.port}, data {self.server.data_dir}")

    def harness_grant(self, email: str, minutes: float, plan: str) -> None:
        """Test setup, as the owner would do by hand: give the account minutes (and a paid plan)."""
        with self.server.db() as c:
            c.execute("BEGIN IMMEDIATE")
            uid = c.execute("SELECT id FROM users WHERE email=?", (email,)).fetchone()[0]
            amount = int(round(minutes * 60))
            gid = c.execute("INSERT INTO grants(user_id, kind, amount_s, remaining_s, expires_at, source_ref, created_at)"
                            " VALUES(?, 'admin', ?, ?, NULL, ?, ?)",
                            (uid, amount, amount, f"loadtest:{email}", int(time.time()))).lastrowid
            c.execute("INSERT INTO ledger(user_id, grant_id, job_id, generation_id, delta_s, reason, created_at) "
                      "VALUES(?,?,NULL,NULL,?,?,?)", (uid, gid, amount, "grant:admin", int(time.time())))
            if plan != "free":
                c.execute("UPDATE users SET plan=?, subscription_status='active' WHERE id=?", (plan, uid))
            c.execute("COMMIT")

    def users(self, n: int, plans=("free", "creator")) -> list[User]:
        out = []
        for i in range(n):
            u = User(self, i + 1, plans[i % len(plans)])
            u.sign_in()
            out.append(u)
        return out

    def run_users(self, users: list[User], jobs: int, durations=None, parallel: int | None = None,
                  retry_on_disconnect: bool = False, **kw) -> None:
        durations = durations or (lambda r: round(r.uniform(self.args.min_video, self.args.max_video), 1))
        rng = random.Random(42)

        def one(u: User) -> None:
            for _ in range(jobs):
                rec = u.run_job(durations(rng), **kw)
                if retry_on_disconnect and rec.get("outcome") == "driver_error":
                    # what app.js does when a request dies mid-upload: delete the unstarted job (refund), and the
                    # user presses "try again"
                    if rec.get("job_id"):
                        try:
                            u.tolerant("DELETE", f"/api/jobs/{rec['job_id']}", "delete", tries=20)
                        except Rejected:
                            pass
                    rec["retried"] = True
                    u.run_job(durations(rng), **kw)
        with cf.ThreadPoolExecutor(min(len(users), parallel or self.args.parallel)) as ex:
            list(ex.map(one, users))

    def check(self, name: str, ok: bool, detail: str = "") -> None:
        self.checks.append({"name": name, "ok": bool(ok), "detail": detail})
        log(f"  {'PASS' if ok else 'FAIL'}  {name}  {detail}")

    def finish(self) -> dict:
        self.sampler.stop_ev.set()
        self.sampler.join(5)
        fake = self.fake.stats()
        jobs = self.metrics.jobs
        done = [j for j in jobs if j.get("outcome") == "chat"]
        report = {
            "scenario": self.name, "wall_s": round(time.time() - self.t0, 1),
            "params": {"worker_concurrency": self.server.env_extra.get("WORKER_CONCURRENCY"),
                       "latency_scale": fake["faults"]["latency_scale"], "env": self.server.env_extra,
                       "faults": fake["faults"]},
            "jobs": job_summary(jobs), "http": self.metrics.http_summary(),
            "server": self.sampler.summary(len(done)), "log": scan_log(self.server.log_path),
            "fake": {k: fake[k] for k in ("requests", "by_model", "status", "faults_hit", "peak_inflight", "tokens",
                                          "audio_s", "invalid")},
            "alerts": alerts_fired(self.server), "notes": self.notes, **self.extra,
        }
        report["fake"]["inflight_timeline"] = fake["timeline"][::4]
        try:
            sp = spend(self.server)
            sp["openai_billed_usd"] = billed_usd(fake)  # vs spend_daily: what the spend cap didn't see
            if sp["openai_billed_usd"]:
                sp["recorded_pct"] = round(100 * sp["spend_daily_usd"] / sp["openai_billed_usd"], 1)
            report["audit"] = {"ledger": ledger_audit(self.server), "disk": disk_audit(self.server),
                               "stuck": stuck_work(self.server), "spend": sp}
        except sqlite3.Error as e:
            report["audit"] = {"error": str(e)}
        report["checks"] = self.checks
        report["pass"] = all(c["ok"] for c in self.checks)
        return report

    def close(self) -> None:
        try:
            self.sampler.stop_ev.set()
            self.server.stop()
        finally:
            self.fake.stop()
        if not self.args.keep_data:  # the audits are done: keep the database, logs and report, drop the bulk
            import shutil
            for d in (self.dir / "media", self.server.data_dir / "jobs"):
                shutil.rmtree(d, ignore_errors=True)


def job_summary(jobs: list[dict]) -> dict:
    out = Counter(j.get("outcome") for j in jobs)
    done = [j for j in jobs if j.get("outcome") == "chat"]
    span = (max(j["t_chat"] for j in done) - min(j["t_started"] for j in done)) if done else 0
    started = [j for j in jobs if "t_started" in j]
    return {
        "total": len(jobs), "outcomes": dict(out), "chats": len(done),
        "jobs_per_min": round(60 * len(done) / span, 2) if span > 0 else None,
        "video_min_per_min": round(sum(j["duration_s"] for j in done) / span, 2) if span > 0 else None,
        "upload_s": dist([j["t_uploaded"] - j["t_created"] for j in jobs if "t_uploaded" in j]),
        "queue_wait_s": dist([j["t_analyzing"] - j["t_started"] for j in started if "t_analyzing" in j]),
        "analysis_s": dist([j["t_ready"] - j["t_analyzing"] for j in started if "t_ready" in j]),
        "first_chat_gen_s": dist([j["t_gen1"] - j["t_ready"] for j in done if "t_ready" in j]),
        "time_to_chat_s": dist([j["t_chat"] - j["t_started"] for j in done]),
        "create_to_chat_s": dist([j["t_chat"] - j["t_create"] for j in done]),
        "restyle_s": dist([j["restyle_s"] for j in jobs if j.get("restyle") == "done"]),
        "restyle": dict(Counter(j.get("restyle") for j in done)),
        "edit_s": dist([j.get("edit_s") for j in done if j.get("edit_s")]),
        "redo": dict(Counter(str(j.get("redo")) for j in done)),
        "redo_s": dist([j.get("redo_s") for j in done if j.get("redo") == 200]),
        "messages": dist([j.get("messages") for j in done]),
        "plan_status": dict(Counter(j.get("plan_status") for j in done)),
        "errors": dict(Counter(f"{j['outcome']}: {str(j.get('detail'))[:90]}" for j in jobs if j.get("outcome") != "chat")),
    }


LOG_PATTERNS = {"database is locked": r"database is locked", "traceback": r"Traceback \(most recent call last\)",
                "unhandled_error": r"unhandled error on", "worker_crash": r"worker crash on",
                "analysis_failed": r"analysis failed for job", "generation_failed": r"generation \d+ failed",
                "moderation_unavailable": r"moderation unavailable", "alert": r"ALERT \w+:",
                "http_500": r'" 500 ', "error_lines": r" ERROR "}


def scan_log(path: Path) -> dict:
    try:
        text = path.read_text(errors="replace")
    except OSError:
        return {}
    out = {k: len(re.findall(p, text)) for k, p in LOG_PATTERNS.items()}
    out["first_traceback"] = None
    i = text.find("Traceback (most recent call last)")
    if i >= 0:
        out["first_traceback"] = text[max(0, i - 300): i + 2500]
    return out


def alerts_fired(server: Server) -> list[dict]:
    try:
        with server.db() as c:
            return [dict(r) for r in c.execute("SELECT kind, subject, delivery, repeats, created_at FROM alert_log "
                                               "ORDER BY id")]
    except sqlite3.Error:
        return []


def spend(server: Server) -> dict:
    with server.db() as c:
        day = c.execute("SELECT COALESCE(SUM(usd),0) FROM spend_daily").fetchone()[0]
        jobs = c.execute("SELECT COALESCE(SUM(api_usd),0) FROM jobs").fetchone()[0]
    return {"spend_daily_usd": round(day, 5), "jobs_api_usd": round(jobs, 5)}


def billed_usd(fake_stats: dict) -> float | None:
    """What OpenAI would bill for everything the fake answered (the engine's own price table)."""
    if "tokens_by_model" not in fake_stats:
        return None
    sys.path.insert(0, str(ROOT))
    from slopchat import openai_api as oa
    usd = 0.0
    for model, (tin, tout) in fake_stats["tokens_by_model"].items():
        pin, pout = next((v for k, v in sorted(oa.PRICES.items(), key=lambda kv: -len(kv[0])) if model.startswith(k)),
                         (0.0, 0.0))
        usd += (tin * pin + tout * pout) / 1e6
    for model, secs in fake_stats.get("audio_by_model", {}).items():
        usd += oa.AUDIO_PER_MIN.get(model, 0.006) * secs / 60
    return round(usd, 5)


def stuck_work(server: Server) -> list[dict]:
    with server.db() as c:
        rows = [dict(r) for r in c.execute("SELECT id, status, stage FROM jobs WHERE status IN ('queued','analyzing')")]
        rows += [dict(r) for r in c.execute("SELECT job_id AS id, 'generation ' || n || ': ' || status AS status, '' "
                                            "AS stage FROM generations WHERE status IN ('queued','running','editing')")]
    return rows


def ledger_audit(server: Server) -> dict:
    """(h) Every credit movement nets out: nothing created or lost, nothing left held that shouldn't be."""
    problems: list[str] = []
    with server.db() as c:
        grants = c.execute("SELECT * FROM grants").fetchall()
        for g in grants:
            held = c.execute("SELECT COALESCE(SUM(amount_s),0) FROM holds WHERE grant_id=?", (g["id"],)).fetchone()[0]
            logged = c.execute("SELECT COALESCE(SUM(delta_s),0) FROM ledger WHERE grant_id=?", (g["id"],)).fetchone()[0]
            if g["remaining_s"] < 0:
                problems.append(f"grant {g['id']}: negative remaining {g['remaining_s']}")
            if g["remaining_s"] > g["amount_s"]:
                problems.append(f"grant {g['id']}: remaining {g['remaining_s']} > amount {g['amount_s']}")
            if g["revoked_at"] is None and g["amount_s"] - g["remaining_s"] != held:
                problems.append(f"grant {g['id']}: taken {g['amount_s'] - g['remaining_s']} != held {held}")
            if logged != g["remaining_s"]:
                problems.append(f"grant {g['id']}: ledger sum {logged} != remaining {g['remaining_s']}")
        jobs = c.execute("SELECT * FROM jobs").fetchall()
        n_ok = 0
        for j in jobs:
            job_hold = c.execute("SELECT COALESCE(SUM(amount_s),0) FROM holds WHERE job_id=? AND generation_id IS NULL",
                                 (j["id"],)).fetchone()[0]
            if j["status"] in ("failed", "expired") or (j["status"] == "purged" and j["started_at"] is None):
                any_hold = c.execute("SELECT COALESCE(SUM(amount_s),0) FROM holds WHERE job_id=?",
                                     (j["id"],)).fetchone()[0]
                if any_hold:
                    problems.append(f"job {j['id']} ({j['status']}): {any_hold} s still held (no refund)")
            elif j["status"] in ("ready", "purged") and j["measured_s"] is not None:
                want = max(1, math.ceil(j["measured_s"]))
                if job_hold != want:
                    problems.append(f"job {j['id']}: charged {job_hold} s, measured {j['measured_s']} -> {want} s")
                else:
                    n_ok += 1
            elif j["status"] == "created":
                want = max(1, math.ceil(j["declared_s"]))
                if job_hold != want:
                    problems.append(f"job {j['id']} (created): reserved {job_hold} != declared {want}")
            # the ledger's job rows (charges and refunds) must equal what is held now
            net = -c.execute("SELECT COALESCE(SUM(delta_s),0) FROM ledger WHERE job_id=?", (j["id"],)).fetchone()[0]
            held_all = c.execute("SELECT COALESCE(SUM(amount_s),0) FROM holds WHERE job_id=?", (j["id"],)).fetchone()[0]
            if net != held_all:
                problems.append(f"job {j['id']}: ledger net {net} != held {held_all}")
            reserves = c.execute("SELECT COUNT(*) FROM ledger WHERE job_id=? AND generation_id IS NULL AND reason='reserve'",
                                 (j["id"],)).fetchone()[0]
            if reserves > len({g["grant_id"] for g in c.execute("SELECT grant_id FROM ledger WHERE job_id=? AND "
                                                                "reason='reserve'", (j["id"],))}):
                problems.append(f"job {j['id']}: reserved more than once")
        for g in c.execute("SELECT * FROM generations WHERE charged_s>0").fetchall():
            h = c.execute("SELECT COALESCE(SUM(amount_s),0) FROM holds WHERE generation_id=?", (g["id"],)).fetchone()[0]
            if g["status"] == "failed" and h:
                problems.append(f"generation {g['id']} failed but {h} s still held")
            if g["status"] == "done" and h != g["charged_s"]:
                problems.append(f"generation {g['id']} done: held {h} != charged {g['charged_s']}")
        orphans = c.execute("SELECT COUNT(*) FROM holds h LEFT JOIN jobs j ON j.id=h.job_id WHERE j.id IS NULL"
                            ).fetchone()[0]
        orphans += c.execute("SELECT COUNT(*) FROM holds h LEFT JOIN generations g ON g.id=h.generation_id WHERE "
                             "h.generation_id IS NOT NULL AND g.id IS NULL").fetchone()[0]
        if orphans:
            problems.append(f"{orphans} orphan holds")
        users = c.execute("SELECT user_id, SUM(remaining_s) s FROM grants WHERE revoked_at IS NULL GROUP BY user_id "
                          "HAVING s<0").fetchall()
        problems += [f"user {u['user_id']}: negative balance" for u in users]
        refunds = c.execute("SELECT reason, COUNT(*) n, SUM(delta_s) s FROM ledger WHERE reason LIKE 'refund%' OR "
                            "reason LIKE 'settle%' OR reason LIKE 'forfeit%' GROUP BY reason").fetchall()
    return {"ok": not problems, "problems": problems[:40], "jobs_charged_exactly": n_ok, "grants": len(grants),
            "jobs": len(jobs), "refunds": {r["reason"]: {"n": r["n"], "s": r["s"]} for r in refunds}}


def disk_audit(server: Server) -> dict:
    """(i) Media purged after analysis; nothing left behind for jobs that are gone; no temp files."""
    problems: list[str] = []
    jobs_dir = server.data_dir / "jobs"
    total = sum(p.stat().st_size for p in server.data_dir.rglob("*") if p.is_file())
    with server.db() as c:
        rows = {r["id"]: r for r in c.execute("SELECT id, status, media_purged_at, purged_at FROM jobs")}
        gens = defaultdict(list)
        for g in c.execute("SELECT job_id, n, status FROM generations"):
            gens[g["job_id"]].append(g)
    leftovers = []
    for d in sorted(jobs_dir.iterdir()) if jobs_dir.exists() else []:
        j = rows.get(d.name)
        if j is None:
            problems.append(f"{d.name}: directory without a job")
            continue
        names = {p.name for p in d.iterdir()}
        if j["status"] in ("purged", "expired") or j["purged_at"]:
            problems.append(f"{d.name} ({j['status']}): directory still on disk")
        if j["status"] == "ready":
            if names & {"frames", "audio"}:
                problems.append(f"{d.name}: media not purged after analysis ({sorted(names & {'frames', 'audio'})})")
            if any(n.startswith("transcript_") for n in names):
                problems.append(f"{d.name}: transcription cache not purged")
            if "moments.json" not in names:
                problems.append(f"{d.name}: ready but moments.json missing")
            for g in gens[d.name]:
                if g["status"] == "done" and f"chat_{g['n']}.json" not in names:
                    problems.append(f"{d.name}: generation {g['n']} done but its chat file is missing")
        leftovers += [str(p.relative_to(jobs_dir)) for p in d.rglob("*") if p.name.endswith((".part", ".tmp"))]
    if leftovers:
        problems.append(f"temp files left: {leftovers[:5]}")
    return {"ok": not problems, "problems": problems[:40], "data_dir_mb": round(total / 1e6, 2),
            "job_dirs": len(list(jobs_dir.iterdir())) if jobs_dir.exists() else 0, "temp_files": len(leftovers)}


def admin(ctx: Ctx) -> httpx.Client:
    """A signed-in owner session (ADMIN_EMAILS)."""
    c = httpx.Client(base_url=ctx.server.base, timeout=60, headers={"X-Forwarded-For": "10.250.0.1",
                                                                     "Origin": ctx.server.base})
    c.post("/api/auth/magic-link", json={"email": ADMIN}).raise_for_status()
    token = ctx.server.magic_link(ADMIN).split("token=", 1)[1]
    c.post("/api/auth/verify", json={"token": token}).raise_for_status()
    return c


def wait_until(pred, timeout: float, every: float = 0.5) -> bool:
    end = time.time() + timeout
    while time.time() < end:
        try:
            if pred():
                return True
        except sqlite3.Error:
            pass
        time.sleep(every)
    return False


def common_checks(ctx: Ctx, report_jobs: list[dict], expect_all_chat: bool = True) -> None:
    log_ = scan_log(ctx.server.log_path)
    ctx.check("no 'database is locked'", log_.get("database is locked", 0) == 0, f"{log_.get('database is locked')}")
    ctx.check("no unhandled 5xx (500) answers", not any(
        str(r["status"]) == "500" for r in ctx.metrics.requests), f"log: {log_.get('unhandled_error')} unhandled")
    ctx.check("no worker crash", log_.get("worker_crash", 0) == 0, f"{log_.get('worker_crash')}")
    stuck = stuck_work(ctx.server)
    ctx.check("no stuck jobs / generations", not stuck, json.dumps(stuck)[:200])
    la = ledger_audit(ctx.server)
    ctx.check("credits ledger nets out", la["ok"], "; ".join(la["problems"][:3]) or f"{la['jobs_charged_exactly']} jobs exact")
    if expect_all_chat:
        bad = [j for j in report_jobs if j.get("outcome") != "chat" and not j.get("retried")]
        ctx.check("every job produced a chat", not bad, "; ".join(f"{j['outcome']} {j.get('detail', '')}"[:80]
                                                                  for j in bad[:3]))
    fk = ctx.fake.stats()
    ctx.check("fake answered only schema-valid JSON", not fk["invalid"], json.dumps(fk["invalid"][:2])[:200])


# ---------------------------------------------------------------- scenarios

def sc_smoke(out: Path, args) -> dict:
    ctx = Ctx("smoke", out, args, faults={"latency_scale": 0})
    try:
        users = ctx.users(2)
        ctx.run_users(users, 1, durations=lambda r: 30.0)
        common_checks(ctx, ctx.metrics.jobs)
        da = disk_audit(ctx.server)
        ctx.check("media purged after analysis", da["ok"], "; ".join(da["problems"][:3]))
        return ctx.finish()
    finally:
        ctx.close()


def sc_baseline(out: Path, args) -> dict:
    """(a) 10 users x 2 jobs of 2-5 min, no faults."""
    ctx = Ctx("baseline", out, args)
    try:
        users = ctx.users(args.users, plans=tuple(args.plans.split(",")))
        ctx.run_users(users, args.jobs)
        common_checks(ctx, ctx.metrics.jobs)
        da = disk_audit(ctx.server)
        ctx.check("media purged after analysis, chats kept", da["ok"], "; ".join(da["problems"][:3]))
        bad_plans = [j for j in ctx.metrics.jobs if j.get("outcome") == "chat" and j.get("plan_status") not in
                     ("ok", "repaired")]
        ctx.check("chat memory plan ok (no fallback)", not bad_plans, f"{len(bad_plans)} fell back")
        return ctx.finish()
    finally:
        ctx.close()


def sc_ratelimit(out: Path, args) -> dict:
    """(b) A new account on a low tier: 30% of requests answer 429 with retry-after. Jobs get slower, never fail;
    one AIMD limiter per model is shared by every job in the process."""
    ctx = Ctx("ratelimit", out, args, faults={"rate429": 0.3, "retry_after_s": 1.0})
    try:
        users = ctx.users(min(args.users, 6))
        ctx.run_users(users, 1, redo=True)
        fk = ctx.fake.stats()
        common_checks(ctx, ctx.metrics.jobs)
        n429 = sum(v for k, v in fk["status"].items() if k.endswith(" 429"))
        n200 = sum(v for k, v in fk["status"].items() if k.endswith(" 200"))
        ctx.check("429s were really injected", n429 > 20, f"{n429} x 429 vs {n200} x 200")
        ctx.check("no retry storm (429s <= 1.5 x successes)", n429 <= 1.5 * max(1, n200),
                  f"{n429 / max(1, n200):.2f} per success")
        # concurrency per model seen by the fake: with a per-job limiter it would grow with the number of jobs
        ctx.extra["peak_inflight_ratelimited"] = fk["peak_inflight"]
        # phase 2: a hard per-model concurrency cap (what a real low tier does): AIMD must converge under it
        ctx.fake.set(rate429=0.0, inflight_cap=3)
        before = ctx.fake.stats()
        t_mark = len(ctx.metrics.jobs)
        users2 = [User(ctx, 100 + i, "creator") for i in range(4)]
        for u in users2:
            u.sign_in()
        ctx.run_users(users2, 1, durations=lambda r: 180.0, redo=False)
        after = ctx.fake.stats()
        capped = after["faults_hit"].get("rate429_cap", 0) - before["faults_hit"].get("rate429_cap", 0)
        ok200 = sum(v for k, v in after["status"].items() if k.endswith(" 200")) - \
            sum(v for k, v in before["status"].items() if k.endswith(" 200"))
        phase2 = ctx.metrics.jobs[t_mark:]
        ctx.check("cap=3 per model: every job still produced a chat", all(j.get("outcome") == "chat" for j in phase2),
                  f"{Counter(j.get('outcome') for j in phase2)}")
        ctx.check("cap=3 per model: AIMD converged (429s <= 0.5 x successes)", capped <= 0.5 * max(1, ok200),
                  f"{capped} x 429 for {ok200} successes")
        ctx.extra["phase2_cap3"] = {"429": capped, "200": ok200, "jobs": job_summary(phase2)}
        return ctx.finish()
    finally:
        ctx.close()


def sc_outage(out: Path, args) -> dict:
    """(c) OpenAI answers 503 to everything for OUTAGE_S (5 min) mid-run. The worker waits it out (worker.OUTAGE_STAGE:
    the work goes back in the queue with its minutes held and is retried after 1, 2, 4... min), so every job that was
    running still produces its chat; the site stays fast and says what is happening. Then phase 2: an outage longer
    than the retry budget (shortened to 10 s of waiting) fails those jobs cleanly, refunded, with ONE owner alert."""
    ctx = Ctx("outage", out, args)
    try:
        users = ctx.users(min(args.users, 6))
        state = {"on": None, "off": None}

        def waiting_snapshot() -> dict:
            """What the database says about work waiting for OpenAI right now (and its minutes)."""
            c = ctx.server.db()
            jobs = [r[0] for r in c.execute("SELECT id FROM jobs WHERE status='queued' AND retry_at IS NOT NULL")]
            gens = c.execute("SELECT COUNT(*) FROM generations WHERE status='queued' AND retry_at IS NOT NULL"
                             ).fetchone()[0]
            held = c.execute(f"SELECT COALESCE(SUM(amount_s),0) FROM holds WHERE job_id IN ({','.join('?' * len(jobs))})"
                             f" AND generation_id IS NULL", jobs).fetchone()[0] if jobs else 0
            refunds = c.execute("SELECT COUNT(*) FROM ledger WHERE reason='refund_failed'").fetchone()[0]
            c.close()
            return {"jobs_waiting": len(jobs), "generations_waiting": gens, "held_s": held, "refunds": refunds}

        def outage_driver():
            # start the outage once some jobs are mid-analysis
            wait_until(lambda: ctx.server.db().execute("SELECT COUNT(*) FROM jobs WHERE status='analyzing'").fetchone()[0]
                       >= 2, 300)
            ctx.fake.set(outage=True)
            state["on"] = time.time()
            log(f"  outage ON for {args.outage_s:.0f} s")
            # a user who tries to start a NEW job during the outage (what does the site do?)
            late = User(ctx, 200, "creator")
            late.sign_in()
            t0 = time.time()
            r = late.call("POST", "/api/jobs", json={"duration_s": 60, "interval": 4.0, "has_audio": True,
                                                     "audio_format": "webm", "style": "brainrot"})
            ctx.extra["create_during_outage"] = {"status": r.status_code, "s": round(time.time() - t0, 1),
                                                 "detail": r.json().get("detail") if r.content else None}
            # meanwhile: is the rest of the API still answering? (polls, /api/me) -> health latency in sampler.
            # Late in the outage, the running work should be waiting for OpenAI with its minutes held.
            time.sleep(max(0.0, 0.8 * args.outage_s - (time.time() - state["on"])))
            ctx.extra["waiting_during_outage"] = waiting_snapshot()
            log(f"  during the outage: {ctx.extra['waiting_during_outage']}")
            time.sleep(max(0.0, args.outage_s - (time.time() - state["on"])))
            ctx.fake.set(outage=False)
            state["off"] = time.time()
            log("  outage OFF")
        th = threading.Thread(target=outage_driver, daemon=True)
        th.start()
        ctx.run_users(users, 1, durations=lambda r: round(r.uniform(150, 240), 1), deadline_s=args.outage_s + 1200)
        th.join(args.outage_s + 120)
        first = list(ctx.metrics.jobs)
        outcomes = Counter(j.get("outcome") for j in first)
        waited = [j for j in first if j.get("outage_waits")]
        ctx.extra["outage"] = {"on": state["on"], "off": state["off"], "first_wave": dict(outcomes),
                               "jobs_that_showed_waiting": len(waited),
                               "message_seen": next((j["outage_message"] for j in waited), None),
                               "time_to_chat_s": dist([j["t_chat"] - j["t_started"] for j in first if "t_chat" in j])}
        ctx.check("outage happened while jobs were running", state["on"] is not None, f"first wave {dict(outcomes)}")
        ctx.check("every job running in the 5-minute outage rode it out and produced a chat",
                  bool(first) and all(j.get("outcome") == "chat" for j in first), f"{dict(outcomes)}")
        ctx.check("the user saw a plain 'OpenAI is having trouble, we'll retry' status", bool(waited),
                  f"{len(waited)} of {len(first)} jobs; {ctx.extra['outage']['message_seen']}")
        snap = ctx.extra.get("waiting_during_outage", {})
        ctx.check("during the outage the work waited with its minutes held (no refunds)",
                  snap.get("jobs_waiting", 0) + snap.get("generations_waiting", 0) > 0 and snap.get("refunds") == 0
                  and (snap.get("held_s", 0) > 0 or not snap.get("jobs_waiting")), json.dumps(snap))
        cdo = ctx.extra.get("create_during_outage", {})
        ctx.check("creating a job during the outage answers quickly (<= 15 s) with a clear error",
                  cdo.get("status") in (201, 503) and cdo.get("s", 999) <= 15, json.dumps(cdo)[:200])
        h = [x for x in ctx.sampler.health if state["on"] and state["on"] <= x["t"] <= (state["off"] or time.time())]
        p95 = pct([x["lat"] for x in h if x["status"]], 0.95)
        ctx.check("the API stays responsive during the outage (health p95 <= 2 s)", p95 is not None and p95 <= 2,
                  f"p95 {p95} s over {len(h)} probes")
        ctx.check("no 'OpenAI down too long' alert for an outage that was ridden out",
                  not any(a["kind"] == "openai_outage" for a in alerts_fired(ctx.server)), "")

        # phase 2: OpenAI stays down past the retry budget (10 s of waiting here instead of 30 min)
        ctx.server.restart({"OUTAGE_RETRY_FIRST_S": 2, "OUTAGE_RETRY_MAX_S": 10})
        long_users = [User(ctx, 300 + i, "creator") for i in range(3)]
        for u in long_users:
            u.sign_in()
        started = threading.Barrier(len(long_users), action=lambda: ctx.fake.set(outage=True), timeout=300)
        t_mark = len(ctx.metrics.jobs)
        log("  phase 2: an outage longer than the retry budget")
        ctx.run_users(long_users, 1, durations=lambda r: 120.0, redo=False, deadline_s=900,
                      after_start=lambda rec: started.wait())
        ctx.fake.set(outage=False)
        long = ctx.metrics.jobs[t_mark:]
        n_alerts = sum(1 for a in alerts_fired(ctx.server) if a["kind"] == "openai_outage")
        ctx.extra["long_outage"] = {"outcomes": dict(Counter(j.get("outcome") for j in long)),
                                    "errors": sorted({str(j.get("detail"))[:120] for j in long}),
                                    "openai_outage_alerts": n_alerts}
        ctx.check("past the retry budget: jobs fail cleanly with an 'OpenAI was down' message",
                  bool(long) and all(j.get("outcome") == "analysis_failed" and "OpenAI" in str(j.get("detail"))
                                     for j in long), json.dumps(ctx.extra["long_outage"])[:200])
        ctx.check("past the retry budget: ONE owner alert, not one per job", n_alerts == 1, f"{n_alerts} alert(s)")
        common_checks(ctx, ctx.metrics.jobs, expect_all_chat=False)  # incl. the ledger: every failed job refunded
        return ctx.finish()
    finally:
        ctx.close()


def sc_quota(out: Path, args) -> dict:
    """(d) The OpenAI account runs out of credit (429 insufficient_quota) after jobs were started."""
    ctx = Ctx("quota", out, args)
    try:
        users = ctx.users(4)
        flipped = threading.Event()

        def flip(rec):  # the first job to start flips the account to "no credit"
            if not flipped.is_set():
                flipped.set()
                ctx.fake.set(quota=1.0)
        before = ctx.fake.stats()
        ctx.run_users(users, 1, durations=lambda r: 120.0, after_start=flip, deadline_s=300)
        after = ctx.fake.stats()
        quota_hits = after["faults_hit"].get("insufficient_quota", 0)
        jobs = ctx.metrics.jobs
        ctx.check("jobs fail (not hang) once the quota is gone",
                  all(j.get("outcome") in ("analysis_failed", "generation_failed", "chat") for j in jobs),
                  f"{dict(Counter(j.get('outcome') for j in jobs))}")
        failed = [j for j in jobs if j.get("outcome") != "chat"]
        ctx.check("at least one job hit the empty quota", bool(failed), f"{len(failed)} failed")
        calls_per_job = quota_hits / max(1, len(failed))
        ctx.check("no retry storm on insufficient_quota (<= 12 calls per failed job)", calls_per_job <= 12,
                  f"{quota_hits} quota answers for {len(failed)} failed jobs")
        # new job while the quota is empty
        u = users[0]
        t0 = time.time()
        r = u.call("POST", "/api/jobs", json={"duration_s": 60, "interval": 4.0, "has_audio": True,
                                              "audio_format": "webm", "style": "brainrot"})
        ctx.extra["create_without_quota"] = {"status": r.status_code, "s": round(time.time() - t0, 1),
                                             "detail": r.json().get("detail") if r.content else None}
        ctx.check("creating a job with no quota answers fast with a clear error", r.status_code in (201, 503, 402)
                  and time.time() - t0 < 10, json.dumps(ctx.extra["create_without_quota"])[:200])
        time.sleep(2)
        kinds = {a["kind"] for a in alerts_fired(ctx.server)}
        ctx.check("owner alerted that OpenAI is out of credit", "openai_quota" in kinds, f"alerts: {sorted(kinds)}")
        ctx.extra["quota_calls"] = {"before": before["faults_hit"], "after": after["faults_hit"]}
        common_checks(ctx, jobs, expect_all_chat=False)
        return ctx.finish()
    finally:
        ctx.close()


def sc_crash(out: Path, args) -> dict:
    """(e) kill -9 the server mid-analysis and again mid-generation; restart; work must resume, nothing double
    charged, nothing stuck."""
    ctx = Ctx("crash", out, args, faults={"latency_scale": max(0.5, args.latency_scale)})
    try:
        users = ctx.users(min(args.users, 6))
        kills: list[dict] = []

        def killer():
            def count(sql: str) -> int:
                with ctx.server.db() as c:
                    return c.execute(sql).fetchone()[0]
            if wait_until(lambda: count("SELECT COUNT(*) FROM jobs WHERE status='analyzing' AND progress>0.3") >= 1,
                          300, 0.2):
                n = count("SELECT COUNT(*) FROM jobs WHERE status='analyzing'")
                ctx.server.kill()
                kills.append({"when": "mid-analysis", "analyzing": n, "t": time.time()})
                log(f"  killed the server mid-analysis ({n} analysing)")
                time.sleep(2)
                ctx.server.start()
            if wait_until(lambda: count("SELECT COUNT(*) FROM generations WHERE status='running'") >= 1, 300, 0.2):
                time.sleep(0.5)
                n = count("SELECT COUNT(*) FROM generations WHERE status='running'")
                ctx.server.kill()
                kills.append({"when": "mid-generation", "running": n, "t": time.time()})
                log(f"  killed the server mid-generation ({n} running)")
                time.sleep(2)
                ctx.server.start()
            # the chat editor's "redo this part" runs inside a request: kill it mid-redo too
            if wait_until(lambda: count("SELECT COUNT(*) FROM generations WHERE status='editing'") >= 1, 400, 0.1):
                n = count("SELECT COUNT(*) FROM generations WHERE status='editing'")
                ctx.server.kill()
                kills.append({"when": "mid-redo", "editing": n, "t": time.time()})
                log(f"  killed the server mid-redo ({n} editing)")
                time.sleep(2)
                ctx.server.start()
        th = threading.Thread(target=killer, daemon=True)
        th.start()
        ctx.run_users(users, 1, durations=lambda r: round(r.uniform(150, 240), 1), redo=True, deadline_s=900,
                      retry_on_disconnect=True)
        th.join(30)
        ctx.extra["kills"] = kills
        ctx.check("killed mid-analysis, mid-generation and mid-redo", len(kills) == 3, json.dumps(kills))
        # after the crash, every user can still redo a part (on a job other than the one that was interrupted)
        redo = []
        for u in users:
            mine = [j for j in ctx.metrics.jobs if j["user"] == u.n and j.get("outcome") == "chat"]
            if not mine:
                continue
            jid = mine[-1]["job_id"]
            g = u.tolerant("GET", f"/api/jobs/{jid}", "poll")["generations"]
            n = max(x["n"] for x in g if x["status"] == "done")
            r = u.call("POST", f"/api/jobs/{jid}/regenerate-window", json={"generation": n, "t0": 50, "t1": 70})
            redo.append(r.status_code)
        ctx.check("after the restart every user can still redo a part", all(x == 200 for x in redo), f"{redo}")
        with ctx.server.db() as c:
            settles = c.execute("SELECT job_id, COUNT(*) n FROM ledger WHERE reason IN ('settle_refund','settle_extra') "
                                "GROUP BY job_id HAVING n>1").fetchall()
        ctx.check("no double settle per job", not settles, f"{[dict(r) for r in settles][:3]}")
        common_checks(ctx, ctx.metrics.jobs)
        da = disk_audit(ctx.server)
        ctx.check("disk clean after crashes", da["ok"], "; ".join(da["problems"][:3]))
        return ctx.finish()
    finally:
        ctx.close()


def sc_spendcap(out: Path, args) -> dict:
    """(f) DAILY_SPEND_CAP_USD set low: free work pauses first, then everything; alerts fire; work resumes."""
    cap = args.spend_cap
    ctx = Ctx("spendcap", out, args, env={"DAILY_SPEND_CAP_USD": cap, "FREE_PAUSE_FRACTION": 0.5})
    try:
        users = ctx.users(6)
        ctx.run_users(users, 2, durations=lambda r: round(r.uniform(150, 240), 1), deadline_s=240, redo=False)
        jobs = ctx.metrics.jobs
        sp = spend(ctx.server)
        kinds = [a["kind"] for a in alerts_fired(ctx.server)]
        ctx.check("spend went past the cap", sp["spend_daily_usd"] >= cap, f"${sp['spend_daily_usd']:.3f} / cap ${cap}")
        free_rej = [j for j in jobs if j["plan"] == "free" and j.get("status") == 503]
        paid_rej = [j for j in jobs if j["plan"] != "free" and j.get("status") == 503]
        ctx.check("free users were paused (503) first", bool(free_rej), f"{len(free_rej)} free, {len(paid_rej)} paid")
        ctx.check("then everything paused", bool(paid_rej) or any(j.get("saw_paused") for j in jobs),
                  f"{len(paid_rej)} paid rejected; paused stages seen: {sum(1 for j in jobs if j.get('saw_paused'))}")
        ctx.check("alert: free paused", "spend_free_paused" in kinds, f"{kinds}")
        ctx.check("alert: all paused", "spend_all_paused" in kinds, f"{kinds}")
        # held work must be waiting, not failed; lift the cap (owner raises it + redeploys) -> it resumes
        with ctx.server.db() as c:
            waiting = c.execute("SELECT COUNT(*) FROM jobs WHERE status IN ('queued','analyzing')").fetchone()[0] + \
                c.execute("SELECT COUNT(*) FROM generations WHERE status IN ('queued','running')").fetchone()[0]
            failed_by_cap = c.execute("SELECT COUNT(*) FROM jobs WHERE status='failed'").fetchone()[0]
        ctx.check("paused work waits instead of failing", failed_by_cap == 0, f"{failed_by_cap} failed, {waiting} waiting")
        ctx.extra["waiting_at_cap"] = waiting
        ctx.server.restart({"DAILY_SPEND_CAP_USD": 1000})
        ok = wait_until(lambda: not stuck_work(ctx.server), 300, 1.0)
        ctx.check("after raising the cap, paused work finishes by itself", ok, f"{len(stuck_work(ctx.server))} left")
        common_checks(ctx, jobs, expect_all_chat=False)
        return ctx.finish()
    finally:
        ctx.close()


def sc_abuse(out: Path, args) -> dict:
    """(g) Hostile and broken clients: everything must be a 4xx, never a 5xx or a crash."""
    ctx = Ctx("abuse", out, args, faults={"latency_scale": 0})
    results: list[dict] = []
    try:
        u = ctx.users(1, plans=("creator",))[0]
        anon = httpx.Client(base_url=ctx.server.base, timeout=60, headers={"X-Forwarded-For": "10.99.0.1"})

        def expect(name: str, r: httpx.Response, want: tuple) -> None:
            results.append({"case": name, "status": r.status_code, "ok": r.status_code in want})
            ctx.metrics.req(method="ABUSE", route=name, status=r.status_code, lat=0, t=time.time(), user=0)

        job = u.ok(u.call("POST", "/api/jobs", json={"duration_s": 60, "interval": 4.0, "has_audio": True,
                                                     "audio_format": "webm", "style": "brainrot"}), "create", (201,))
        jid, plan = job["id"], job["upload"]
        ts = plan["frames"]["timestamps"]
        jpg = ctx.media.frame(0)
        from PIL import Image
        buf = io.BytesIO()
        Image.new("RGB", (64, 64)).save(buf, "PNG")
        png = buf.getvalue()
        big = io.BytesIO()
        Image.effect_noise((1280, 1280), 128).convert("RGB").save(big, "JPEG", quality=100)
        # a decompression bomb: a valid JPEG header claiming 30000 x 30000 px
        bomb = bytearray(jpg)
        k = bomb.find(b"\xff\xc0")
        bomb[k + 5:k + 9] = (30000).to_bytes(2, "big") + (30000).to_bytes(2, "big")
        post = lambda files, stamps, **kw: u.call("POST", f"/api/jobs/{jid}/frames", files=files,  # noqa: E731
                                                  data={"timestamps": json.dumps(stamps)}, **kw)
        expect("frame: PNG instead of JPEG", post([("files", ("a.jpg", png, "image/jpeg"))], [ts[0]]), (422,))
        expect("frame: text instead of JPEG", post([("files", ("a.jpg", b"hello" * 100, "image/jpeg"))], [ts[0]]), (422,))
        expect("frame: > 400 KB", post([("files", ("a.jpg", big.getvalue() + b"\0" * 400_000, "image/jpeg"))], [ts[0]]),
               (413, 422))
        expect("frame: decompression bomb header", post([("files", ("a.jpg", bytes(bomb), "image/jpeg"))], [ts[0]]),
               (422,))
        expect("frame: timestamp not in plan", post([("files", ("a.jpg", jpg, "image/jpeg"))], [123.456]), (422,))
        expect("frame: files/timestamps mismatch", post([("files", ("a.jpg", jpg, "image/jpeg"))] * 2, [ts[0]]), (422,))
        expect("frame: 250 files in one request", post([("files", (f"{i}.jpg", jpg, "image/jpeg")) for i in range(250)],
                                                       ts * 20), (400, 413, 422))
        expect("frame: body > 10 MB", u.call("POST", f"/api/jobs/{jid}/frames", content=b"x" * (11 * 1024 * 1024),
                                             headers={"Content-Type": "multipart/form-data; boundary=x"}), (413,))
        expect("frame: garbage multipart", u.call("POST", f"/api/jobs/{jid}/frames", content=b"--x\r\nzzz",
                                                  headers={"Content-Type": "multipart/form-data; boundary=x"}),
               (400, 422))
        expect("audio: PNG as webm", u.call("PUT", f"/api/jobs/{jid}/audio/0", content=png,
                                            headers={"Content-Type": "audio/webm"}), (422,))
        wav = ctx.media.audio(60.0, "wav")
        expect("audio: WAV declared as webm", u.call("PUT", f"/api/jobs/{jid}/audio/0", content=wav,
                                                     headers={"Content-Type": "audio/webm"}), (422,))
        expect("audio: much longer than declared", u.call("PUT", f"/api/jobs/{jid}/audio/0",
                                                          content=ctx.media.audio(200.0),
                                                          headers={"Content-Type": "audio/webm"}), (413, 422))
        expect("audio: empty", u.call("PUT", f"/api/jobs/{jid}/audio/0", content=b"",
                                      headers={"Content-Type": "audio/webm"}), (400, 411))
        expect("audio: segment out of range", u.call("PUT", f"/api/jobs/{jid}/audio/7", content=b"x",
                                                     headers={"Content-Type": "audio/webm"}), (404,))
        expect("audio: Content-Length > 10 MB", u.call("PUT", f"/api/jobs/{jid}/audio/0", content=b"\0" * (11 << 20),
                                                       headers={"Content-Type": "audio/webm"}), (413,))

        def chunked():
            yield b"\0" * 1000
        expect("audio: chunked, no Content-Length", u.call("PUT", f"/api/jobs/{jid}/audio/0", content=chunked(),
                                                           headers={"Content-Type": "audio/webm"}), (411,))
        expect("start: before uploading", u.call("POST", f"/api/jobs/{jid}/start"), (409,))
        expect("generate: before analysis", u.call("POST", f"/api/jobs/{jid}/generate", json={}), (409,))
        expect("job: unknown id", u.call("GET", "/api/jobs/..%2F..%2Fetc"), (404,))
        expect("job: someone else's", anon.get(f"/api/jobs/{jid}"), (401,))
        expect("create: not signed in", anon.post("/api/jobs", json={"duration_s": 60}), (401,))
        expect("create: negative duration", u.call("POST", "/api/jobs", json={"duration_s": -5}), (422,))
        expect("create: 10 hours", u.call("POST", "/api/jobs", json={"duration_s": 36000}), (403,))
        expect("create: interval 0.1", u.call("POST", "/api/jobs", json={"duration_s": 60, "interval": 0.1}), (422,))
        expect("create: unknown setting", u.call("POST", "/api/jobs", json={"duration_s": 60, "settings": {
            "chat": {"model": "gpt-4o"}}}), (422,))
        expect("create: bad JSON", u.call("POST", "/api/jobs", content=b"{nope",
                                          headers={"Content-Type": "application/json"}), (422,))
        expect("create: 2 MB JSON", u.call("POST", "/api/jobs", content=b'{"x":"' + b"a" * (2 << 20) + b'"}',
                                           headers={"Content-Type": "application/json"}), (413,))
        expect("create: cross-site", u.call("POST", "/api/jobs", json={"duration_s": 60},
                                            headers={"Origin": "https://evil.example", "Sec-Fetch-Site": "cross-site"}),
               (403,))
        expect("edit: not a chat", u.call("POST", f"/api/jobs/{jid}/chat", json={"generation": 1, "chat": []}),
               (404, 409, 422))
        # rapid job creation from one address / one account: concurrency limit and rate limits, not 5xx
        statuses = Counter()
        for _ in range(25):
            r = u.call("POST", "/api/jobs", json={"duration_s": 30, "interval": 4.0, "style": "brainrot"})
            statuses[r.status_code] += 1
        results.append({"case": "rapid create x25", "status": dict(statuses),
                        "ok": set(statuses) <= {201, 429} and statuses[429] > 0})
        statuses = Counter()
        for i in range(12):
            statuses[anon.post("/api/auth/magic-link", json={"email": f"spam{i}@loadtest.test"}).status_code] += 1
        results.append({"case": "magic-link spam x12 (one IP)", "status": dict(statuses),
                        "ok": set(statuses) <= {200, 429} and statuses[429] > 0})
        statuses = Counter()
        for _ in range(25):
            statuses[anon.post("/api/auth/verify", json={"token": "x" * 40}).status_code] += 1
        results.append({"case": "verify spam x25", "status": dict(statuses),
                        "ok": set(statuses) <= {400, 429} and statuses[429] > 0})
        # many parallel uploads into one job (budget race): must stay within the byte budget
        with cf.ThreadPoolExecutor(8) as ex:
            rs = list(ex.map(lambda k: u.call("PUT", f"/api/jobs/{jid}/audio/0", content=ctx.media.audio(60.0),
                                              headers={"Content-Type": "audio/webm"}), range(8)))
        results.append({"case": "8 parallel uploads of one segment", "status": dict(Counter(r.status_code for r in rs)),
                        "ok": all(r.status_code in (200, 409, 413) for r in rs)})
        with ctx.server.db() as c:
            j = c.execute("SELECT uploaded_bytes, max_total_bytes FROM jobs WHERE id=?", (jid,)).fetchone()
        results.append({"case": "upload budget never exceeded", "status": f"{j['uploaded_bytes']}/{j['max_total_bytes']}",
                        "ok": j["uploaded_bytes"] <= j["max_total_bytes"]})
        r = u.call("DELETE", f"/api/jobs/{jid}")
        results.append({"case": "delete the abused job (refund)", "status": r.status_code, "ok": r.status_code == 200})
        healthy = httpx.get(ctx.server.base + "/api/health", timeout=10).status_code == 200
        ctx.extra["abuse"] = results
        for x in results:
            ctx.check(f"abuse: {x['case']}", x["ok"], f"-> {x['status']}")
        ctx.check("server healthy afterwards", healthy and ctx.server.pid is not None)
        lg = scan_log(ctx.server.log_path)
        ctx.check("no tracebacks in the server log", lg.get("traceback", 0) == 0, (lg.get("first_traceback") or "")[:300])
        la = ledger_audit(ctx.server)
        ctx.check("credits ledger nets out", la["ok"], "; ".join(la["problems"][:3]))
        anon.close()
        return ctx.finish()
    finally:
        ctx.close()


def sc_disk(out: Path, args) -> dict:
    """(i) Media purged after analysis; abandoned uploads expire (refunded); failed and old jobs are purged."""
    ctx = Ctx("disk", out, args, faults={"latency_scale": 0})
    try:
        users = ctx.users(3, plans=("creator",))
        ctx.run_users(users[:2], 1, durations=lambda r: 60.0, redo=False)
        da = disk_audit(ctx.server)
        ctx.check("ready jobs keep only moments.json + chats", da["ok"], "; ".join(da["problems"][:3]))
        # an abandoned upload (some frames, never started) and a failed job
        u = users[2]
        j = u.ok(u.call("POST", "/api/jobs", json={"duration_s": 60, "interval": 4.0, "style": "brainrot"}), "create",
                 (201,))
        ts = j["upload"]["frames"]["timestamps"]
        u.ok(u.call("POST", f"/api/jobs/{j['id']}/frames", files=[("files", ("a.jpg", ctx.media.frame(1), "image/jpeg"))],
                    data={"timestamps": json.dumps(ts[:1])}), "upload")
        rec = u.run_job(60.0, restyle=False, edit=False, redo=False, deadline_s=240,
                        after_start=lambda rec: ctx.fake.set(quota=1.0))  # fails at once, after the upload
        ctx.fake.set(quota=0.0)
        ctx.check("a job failed (for the purge test)", rec.get("outcome") == "analysis_failed", f"{rec.get('outcome')}")
        size_before = disk_audit(ctx.server)["data_dir_mb"]
        # retention: restart with every window at 0 so the janitor (first pass at startup) has work to do now
        ctx.server.restart({"RETENTION_DAYS": 0, "FAILED_PURGE_HOURS": 0, "UPLOAD_EXPIRE_HOURS": 0})
        time.sleep(3)
        with ctx.server.db() as c:
            st = {r["status"]: r["n"] for r in c.execute("SELECT status, COUNT(*) n FROM jobs GROUP BY status")}
        da = disk_audit(ctx.server)
        jobs_dir = ctx.server.data_dir / "jobs"
        left = [p.name for p in jobs_dir.iterdir()] if jobs_dir.exists() else []
        ctx.check("retention purged every job directory", not left, f"{left[:5]} statuses {st}")
        ctx.check("abandoned upload expired", st.get("expired", 0) >= 1, f"{st}")
        la = ledger_audit(ctx.server)
        ctx.check("abandoned upload refunded (ledger nets out)", la["ok"], "; ".join(la["problems"][:3]))
        ctx.extra["disk"] = {"mb_before_retention": size_before, "mb_after": da["data_dir_mb"], "statuses": st}
        return ctx.finish()
    finally:
        ctx.close()


def sc_flaky(out: Path, args) -> dict:
    """(j) A flaky network and a retired model: dropped connections, truncated bodies, HTML error pages, 5xx,
    broken JSON from the model, answers slower than the socket timeout, and the writer model gone (404
    model_not_found -> fallback chain). Jobs must still produce chats; the owner hears about the fallback once."""
    faults = {"drop": 0.03, "truncate": 0.03, "garbage": 0.02, "err500": 0.03, "err503": 0.03, "bad_json": 0.02,
              "slow": 0.02, "slow_s": 25.0, "unavailable": ["gpt-5.4-nano"], "seed": 11}
    # the socket timeout must stay well above a normal answer's latency (writer ~10 s at scale 1): 20 s here so the
    # 25 s "slow" answers time out and get retried within a few minutes (production default: OPENAI_TIMEOUT_S=300)
    ctx = Ctx("flaky", out, args, faults=faults, env={"OPENAI_TIMEOUT_S": 20})
    try:
        users = ctx.users(min(args.users, 6))
        ctx.run_users(users, 1, durations=lambda r: round(r.uniform(120, 240), 1))
        fk = ctx.fake.stats()
        hits = fk["faults_hit"]
        ctx.check("faults were really injected", sum(hits.values()) > 30, json.dumps(hits))
        ctx.check("writer fell back to another model", fk["by_model"].get("gpt-5.4-mini", 0) > 0,
                  f"gpt-5.4-mini calls: {fk['by_model'].get('gpt-5.4-mini', 0)}")
        kinds = [a["kind"] for a in alerts_fired(ctx.server)]
        ctx.check("owner alerted about the model fallback (once)", kinds.count("model_fallback") == 1, f"{kinds}")
        common_checks(ctx, ctx.metrics.jobs)
        return ctx.finish()
    finally:
        ctx.close()


def sc_api(out: Path, args) -> dict:
    """(k) The request-rate ceiling of the one server process: 8 clients with no think time doing what open tabs do
    (poll the job, load the chat, the account), while 2 jobs are analysed and generated in the background."""
    ctx = Ctx("api", out, args, faults={"latency_scale": 0})
    try:
        users = ctx.users(4, plans=("creator",))
        ctx.run_users(users, 1, durations=lambda r: 60.0, restyle=False, edit=False, redo=False)
        jobs = {j["user"]: j["job_id"] for j in ctx.metrics.jobs if j.get("outcome") == "chat"}
        stop = time.time() + args.api_s
        counts: Counter = Counter()
        lats: list[float] = []
        lock = threading.Lock()

        def background():  # two more jobs keep the worker (and SQLite writers) busy during the storm
            for u in users[:2]:
                u.run_job(120.0, restyle=True, edit=True, redo=True)
        bg = threading.Thread(target=background, daemon=True)
        bg.start()

        def client(k: int) -> None:
            u = users[k % len(users)]
            jid = jobs.get(u.n)
            c = httpx.Client(base_url=ctx.server.base, timeout=30, cookies=u.http.cookies,
                             headers={"X-Forwarded-For": u.ip})
            paths = [f"/api/jobs/{jid}"] * 6 + [f"/api/jobs/{jid}/chat.json", "/api/me", "/api/jobs?limit=20"]
            i = 0
            while time.time() < stop:
                p = paths[i % len(paths)]
                i += 1
                t0 = time.time()
                try:
                    st = c.get(p).status_code
                except httpx.HTTPError as e:
                    st = type(e).__name__
                with lock:
                    counts[st] += 1
                    lats.append(time.time() - t0)
            c.close()
        t0 = time.time()
        with cf.ThreadPoolExecutor(8) as ex:
            list(ex.map(client, range(8)))
        span = time.time() - t0
        bg.join(120)
        total = sum(counts.values())
        ctx.extra["api"] = {"requests": total, "req_per_s": round(total / span, 1), "status": dict(counts),
                            "latency_s": dist(lats), "p99_s": pct(lats, 0.99), "clients": 8, "seconds": round(span, 1)}
        ctx.check("8 busy clients: no errors", set(counts) <= {200}, json.dumps(dict(counts)))
        ctx.check("8 busy clients: p95 latency <= 250 ms", (pct(lats, 0.95) or 9) <= 0.25,
                  f"{ctx.extra['api']['req_per_s']} req/s, p95 {pct(lats, 0.95)} s, p99 {pct(lats, 0.99)} s")
        common_checks(ctx, ctx.metrics.jobs)
        return ctx.finish()
    finally:
        ctx.close()


SCENARIOS = {"baseline": sc_baseline, "ratelimit": sc_ratelimit, "outage": sc_outage, "quota": sc_quota,
             "crash": sc_crash, "spendcap": sc_spendcap, "abuse": sc_abuse, "disk": sc_disk, "flaky": sc_flaky,
             "api": sc_api}
LETTERS = {"baseline": "a", "ratelimit": "b", "outage": "c", "quota": "d", "crash": "e", "spendcap": "f",
           "abuse": "g", "disk": "i", "flaky": "j", "api": "k"}


# ---------------------------------------------------------------- report

def md_report(reports: list[dict], args) -> str:
    lines = [f"# Load test report ({dt.datetime.now().strftime('%Y-%m-%d %H:%M')})", "",
             f"Machine: {os.cpu_count()} CPUs. Fake OpenAI latency scale {args.latency_scale} "
             "(1.0 = realistic: vision ~8 s, writer ~10 s, showrunner ~12 s per call). "
             f"WORKER_CONCURRENCY={args.worker_concurrency}.", "",
             "| scenario | pass | jobs (outcomes) | jobs/min | time-to-chat p50 / p95 | queue wait p95 | CPU-s per job "
             "| CPU avg / peak % | RSS peak MB | fds peak |", "|---|---|---|---|---|---|---|---|---|---|"]
    for r in reports:
        j, s = r["jobs"], r["server"]
        ttc = j["time_to_chat_s"]
        lines.append(f"| {LETTERS.get(r['scenario'], '')} {r['scenario']} | {'PASS' if r['pass'] else 'FAIL'} | "
                     f"{j['total']} ({', '.join(f'{k}: {v}' for k, v in j['outcomes'].items())}) | {j['jobs_per_min']} | "
                     f"{ttc['p50']} / {ttc['p95']} s | {j['queue_wait_s']['p95']} s | {s['cpu_s_per_job']} | "
                     f"{s['cpu_pct_avg']} / {s['cpu_pct_peak']} | {s['rss_mb_peak']} | {s['fds_peak']} |")
    for r in reports:
        lines += ["", f"## {LETTERS.get(r['scenario'], '')} {r['scenario']} ({r['wall_s']} s)", "",
                  "| check | result | detail |", "|---|---|---|"]
        lines += [f"| {c['name']} | {'PASS' if c['ok'] else 'FAIL'} | {str(c['detail'])[:160].replace('|', '/')} |"
                  for c in r["checks"]]
        lines += ["", "```", json.dumps({k: r[k] for k in ("jobs", "server", "alerts") if k in r}, indent=1)[:4000],
                  "```"]
    return "\n".join(lines) + "\n"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Load + fault test (real server, fake OpenAI).")
    ap.add_argument("--scenario", default="all", help=f"all or a comma list of: {', '.join(SCENARIOS)}")
    ap.add_argument("--smoke", action="store_true", help="2 users x 1 short job, instant fake (~15 s)")
    ap.add_argument("--users", type=int, default=10)
    ap.add_argument("--jobs", type=int, default=2, help="jobs per user (baseline)")
    ap.add_argument("--min-video", type=float, default=120.0, help="seconds")
    ap.add_argument("--max-video", type=float, default=300.0, help="seconds")
    ap.add_argument("--latency-scale", type=float, default=0.5, help="x realistic OpenAI latency (0 = instant)")
    ap.add_argument("--worker-concurrency", type=int, default=4)
    ap.add_argument("--parallel", type=int, default=8, help="most simulated users active at once (<= 8)")
    ap.add_argument("--outage-s", type=float, default=300.0)
    ap.add_argument("--spend-cap", type=float, default=0.25, help="DAILY_SPEND_CAP_USD for the spend-cap scenario")
    ap.add_argument("--api-s", type=float, default=30.0, help="seconds of the API request-rate scenario")
    ap.add_argument("--plans", default="free,creator", help="baseline users' plans, round robin (free,creator,pro)")
    ap.add_argument("--grant-minutes", type=float, default=120.0, help="minutes each simulated user is given")
    ap.add_argument("--keep-data", action="store_true", help="keep each scenario's media + job files after the audits")
    ap.add_argument("--out", type=Path, default=None)
    args = ap.parse_args(argv)
    args.parallel = max(1, min(8, args.parallel))
    out = args.out or SERVER / "data" / "loadtest" / dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    out.mkdir(parents=True, exist_ok=True)
    names = ["smoke"] if args.smoke else (list(SCENARIOS) if args.scenario == "all" else
                                          [s.strip() for s in args.scenario.split(",") if s.strip()])
    reports = []
    try:
        for name in names:
            fn = sc_smoke if name == "smoke" else SCENARIOS.get(name)
            if fn is None:
                raise SystemExit(f"unknown scenario {name!r}")
            log(f"=== {name} ===")
            t0 = time.time()
            try:
                rep = fn(out, args)
            except Exception as e:  # a broken scenario must not hide the others' results
                traceback.print_exc()
                rep = {"scenario": name, "pass": False, "error": f"{type(e).__name__}: {e}", "checks": [],
                       "jobs": job_summary([]), "wall_s": round(time.time() - t0, 1),
                       "server": dict.fromkeys(("cpu_s_per_job", "cpu_pct_avg", "cpu_pct_peak", "rss_mb_peak",
                                                "fds_peak"))}
            reports.append(rep)
            (out / "report.json").write_text(json.dumps(reports, indent=1, default=str))
            log(f"=== {name}: {'PASS' if rep['pass'] else 'FAIL'} ({time.time() - t0:.0f} s) ===")
    finally:
        for p in list(_STARTED):  # never leave a server or fake behind
            _stop(p, 5)
    (out / "report.md").write_text(md_report(reports, args))
    print()
    for r in reports:
        print(f"{'PASS' if r['pass'] else 'FAIL'}  {r['scenario']}" + (f"  ({r['error']})" if r.get("error") else ""))
    print(f"\nreport: {out / 'report.md'}")
    return 0 if all(r["pass"] for r in reports) else 1


if __name__ == "__main__":
    sys.exit(main())
