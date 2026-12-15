"""Shared fixtures. No real OpenAI or Stripe calls: the engine's network functions are replaced."""
from __future__ import annotations

import io
import json
import re
import subprocess
import sys
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

SERVER = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SERVER))

WEBHOOK_SECRET = "whsec_test_secret"


class FakeOpenAI:
    """Stands in for slopchat.openai_api network calls; counts calls and can be told to fail."""

    def __init__(self):
        self.calls = {"transcribe": 0, "chat_json": 0, "moderate": 0}
        self.fail_vision = False
        self.fail_chat = False
        self.flag_words: set[str] = set()
        self.mod_results: dict[str, dict] = {}  # text fragment -> the full moderation result for texts containing it

    def transcribe(self, audio, model, seconds, ledger=None):
        self.calls["transcribe"] += 1
        assert Path(audio).suffix in (".webm", ".ogg", ".wav", ".mp3", ".m4a")
        if ledger is not None:
            ledger.add(model, usd=0.006 * seconds / 60)
        return {"segments": [{"start": 1.0, "end": 3.0, "text": "let's go chat", "no_speech_prob": 0.01,
                              "avg_logprob": -0.2}]}

    def chat_json(self, model, system, content, schema_name, schema, temperature=None, ledger=None):
        self.calls["chat_json"] += 1
        if ledger is not None:
            ledger.add(model, 1000, 200)
        if schema_name == "moments":
            if self.fail_vision:
                raise RuntimeError("OpenAI /v1/chat/completions HTTP 500: boom")
            n = sum(1 for p in content if isinstance(p, dict) and p.get("type") == "image_url")
            return {"moments": [{"t": 0, "event": f"player does thing {i}", "hype": 8 if i % 3 == 0 else 3,
                                 "mood": "hype", "hooks": ["jump"]} for i in range(n)]}
        if schema_name == "matches":  # community.match: place every comment at moment 0
            self.calls.setdefault("matches", 0)
            self.calls["matches"] += 1
            n = len([ln for ln in content.split("Comments:\n", 1)[1].splitlines() if ln.strip()])
            return {"matches": [{"comment": j, "moment": 0} for j in range(n)]}
        if self.fail_chat:
            raise RuntimeError("OpenAI /v1/chat/completions HTTP 500: boom")
        ids = [int(x) for x in re.findall(r"moment (\d+) at", content)]
        return {"bursts": [{"moment": i, "messages": [
            {"user": "someone", "text": f"W play {i}", "about": "screen"},
            {"user": "other", "text": "lol what", "about": "tangent"}]} for i in ids]}

    def moderate(self, texts, budget_s=None):  # budget_s: request handlers' time budget (engine.moderate)
        self.calls["moderate"] += 1
        return [any(w in t.lower() for w in self.flag_words) for t in texts]

    def moderation_results(self, texts, budget_s=None):  # OpenAI's shape (openai_api.moderation_results)
        self.calls["moderate"] += 1
        out = []
        for t in texts:
            hit = next((r for k, r in self.mod_results.items() if k in t.lower()), None)
            flagged = any(w in t.lower() for w in self.flag_words)
            out.append(hit or {"flagged": flagged, "categories": {"harassment": flagged, "violence": False},
                               "category_scores": {"harassment": 0.9 if flagged else 0.01, "violence": 0.01}})
        return out


@pytest.fixture(autouse=True)
def _fresh_moderation_memory():
    """engine.moderate remembers passed texts for a day; every test starts with that memory empty."""
    from app import engine
    engine._PASSED.clear()
    yield
    engine._PASSED.clear()


@pytest.fixture
def fake_openai(monkeypatch):
    from app import engine
    e = engine.mod()
    fake = FakeOpenAI()
    monkeypatch.setattr(e.openai_api, "transcribe", fake.transcribe)
    monkeypatch.setattr(e.openai_api, "chat_json", fake.chat_json)
    monkeypatch.setattr(e.openai_api, "moderate", fake.moderate)
    monkeypatch.setattr(e.openai_api, "moderation_results", fake.moderation_results)

    def no_network(*a, **k):
        raise AssertionError("real OpenAI call attempted in tests")
    monkeypatch.setattr(e.openai_api, "_post", no_network)
    e.openai_api.reset_fallbacks()
    yield fake
    e.openai_api.reset_fallbacks()


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("APP_ENV", "dev")
    monkeypatch.setenv("APP_URL", "http://testserver")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("WEB_DIR", str(tmp_path / "no-web"))
    monkeypatch.setenv("COOKIE_SECURE", "0")
    monkeypatch.setenv("ADMIN_EMAILS", "owner@example.com")
    monkeypatch.setenv("STRIPE_SECRET_KEY", "sk_test_dummy")
    monkeypatch.setenv("STRIPE_WEBHOOK_SECRET", WEBHOOK_SECRET)
    monkeypatch.setenv("STRIPE_PRICE_CREATOR", "price_creator")
    monkeypatch.setenv("STRIPE_PRICE_PRO", "price_pro")
    monkeypatch.setenv("COMMENT_MIN_WAIT_S", "0")
    monkeypatch.setenv("COMMENT_POW_BITS", "8")
    monkeypatch.setenv("FREE_GRANTS_PER_IP_WEEK", "0")  # every test user signs up from the same address
    for k in ("PAUSE_FREE", "PAUSE_ALL", "DAILY_SPEND_CAP_USD", "RESEND_API_KEY", "TRUST_PROXY", "APP_SECRET",
              # hosting / soft launch / alerts / backups (a developer's shell or a Railway shell must not leak in)
              "TRUST_PROXY_HEADERS", "TRUSTED_PROXIES", "RAILWAY_ENVIRONMENT", "RAILWAY_ENVIRONMENT_NAME",
              "RAILWAY_PROJECT_ID", "RAILWAY_SERVICE_ID", "EMAIL_FROM", "SIGNUPS", "INVITE_EMAILS", "ALERTS", "ALERT_EMAILS",
              "ALERT_FAILED_JOBS_PER_HOUR", "ALERT_5XX_PER_10MIN", "WEEKLY_SUMMARY", "BACKUPS", "BACKUP_DIR",
              "BACKUP_HOUR_UTC", "BACKUP_KEEP_DAILY", "BACKUP_KEEP_WEEKLY", "BACKUP_S3_ENDPOINT", "BACKUP_S3_BUCKET",
              "BACKUP_S3_ACCESS_KEY_ID", "BACKUP_S3_SECRET_ACCESS_KEY", "BACKUP_S3_REGION", "BACKUP_S3_PREFIX",
              # margin protection (cost alarm, economy mode, provider hedge)
              "COST_ALERT_USD_PER_MIN", "COST_ALERT_MIN_MINUTES", "COST_ALERT_WINDOW_DAYS", "ECONOMY",
              "ECONOMY_CHAT_MODEL", "ECONOMY_VISION_MODEL", "CHAT_MODEL", "VISION_MODEL", "OPENAI_BASE_URL",
              # riding out OpenAI outages / parallel transcription (worker.outage_delay, worker.transcribe_all)
              "OUTAGE_RETRY_FIRST_S", "OUTAGE_RETRY_MAX_S", "TRANSCRIBE_PARALLEL",
              # the owner's optional details for the legal pages (the required ones are set below)
              "LEGAL_BUSINESS_NUMBER", "LEGAL_ADDRESS", "STRIPE_MANAGED_PAYMENTS"):
        monkeypatch.delenv(k, raising=False)
    # the owner's required details (config.Settings.missing_for_launch): tests run as a finished launch unless they
    # say otherwise
    monkeypatch.setenv("LEGAL_NAME", "Test Owner")
    monkeypatch.setenv("LEGAL_COUNTRY", "AU")
    monkeypatch.setenv("LEGAL_STATE", "NSW")
    from app import alerts, config, ops, ratelimit
    config.reload()
    ratelimit.reset()
    ops.reset()
    yield tmp_path
    alerts.drain()  # an alert still queued must not be processed against the next test's database
    config.reload()


@pytest.fixture
def client(env, fake_openai, monkeypatch):
    from app import auth, main
    links: list[str] = []
    monkeypatch.setattr(auth, "send_magic_link", lambda to, link: links.append(link))
    app = main.create_app()
    with TestClient(app, base_url="http://testserver") as c:
        c.links = links
        c.fake = fake_openai
        yield c


def login(client, email="user@example.com") -> dict:
    client.cookies.clear()
    r = client.post("/api/auth/magic-link", json={"email": email})
    assert r.status_code == 200, r.text
    token = client.links[-1].split("token=")[1]
    r = client.post("/api/auth/verify", json={"token": token})
    assert r.status_code == 200, r.text
    return client.get("/api/me").json()


def set_plan(email: str, plan: str, status: str = "active"):
    from app import db
    db.run("UPDATE users SET plan=?, subscription_status=? WHERE email=?", (plan, status, email))


def give_minutes(email: str, minutes: float, kind: str = "admin", ref: str | None = None):
    from app import credits, db
    with db.tx() as c:
        uid = c.execute("SELECT id FROM users WHERE email=?", (email,)).fetchone()[0]
        credits.grant(c, uid, kind, credits.seconds(minutes), None, ref)


# ---------- media helpers ----------

def make_audio(path: Path, seconds: float, fmt: str = "webm") -> bytes:
    codec = {"webm": ["-c:a", "libopus", "-b:a", "32k"], "ogg": ["-c:a", "libopus", "-b:a", "32k"],
             "wav": ["-c:a", "pcm_s16le"], "mp3": ["-c:a", "libmp3lame", "-b:a", "32k"]}[fmt]
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"sine=frequency=440:duration={seconds}",
                    "-ac", "1", "-ar", "16000", *codec, str(path)], check=True)
    return path.read_bytes()


def make_jpeg(seed: int, size=(512, 288)) -> bytes:
    from PIL import Image
    im = Image.new("RGB", size, ((seed * 53) % 256, (seed * 97) % 256, (seed * 31) % 256))
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=70)
    return buf.getvalue()


def upload_all(client, job: dict, tmp: Path, fmt: str = "webm") -> None:
    plan = job["upload"]
    for seg in plan["audio"]["segments"]:
        data = make_audio(tmp / f"seg{seg['seg']}.{fmt}", seg["duration"], fmt)
        r = client.put(plan["audio"]["put_url"].format(seg=seg["seg"]), content=data,
                       headers={"Content-Type": f"audio/{fmt}"})
        assert r.status_code == 200, r.text
    ts = plan["frames"]["timestamps"]
    files = [("files", (f"f{i}.jpg", make_jpeg(i), "image/jpeg")) for i in range(len(ts))]
    r = client.post(plan["frames"]["post_url"], files=files, data={"timestamps": json.dumps(ts)})
    assert r.status_code == 200, r.text


def wait_for(client, job_id: str, pred, timeout: float = 20.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        j = client.get(f"/api/jobs/{job_id}").json()
        if pred(j):
            return j
        time.sleep(0.05)
    raise AssertionError(f"timed out; last state {j}")
