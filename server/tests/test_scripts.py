"""The owner's scripts: preflight (config checklist), smoke_live (post-deploy check) and restore_backup.
No network: provider APIs are answered by httpx.MockTransport, the site by the in-process app."""
from __future__ import annotations

import io
import sys
from pathlib import Path

import httpx
import pytest
from conftest import login
from fastapi.testclient import TestClient

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import preflight  # noqa: E402
import restore_backup  # noqa: E402
import smoke_live  # noqa: E402

SECRETS = {
    "APP_SECRET": "9f2c4e6a8b0d1f3e5a7c9e1b3d5f7a9c0e2b4d6f8a1c3e5b7d9f0a2c4e6b8d0f",
    "OPENAI_API_KEY": "sk-proj-TESTONLYxxxxxxxxxxxxxxxx",
    "RESEND_API_KEY": "re_TESTONLY_abcdef123456",
    "STRIPE_SECRET_KEY": "sk_live_TESTONLY123",
    "STRIPE_WEBHOOK_SECRET": "whsec_TESTONLY123",
    "YOUTUBE_API_KEY": "AIzaTESTONLY123",
    "DISCORD_CLIENT_SECRET": "TESTONLYclientsecret1234567890ab",
    "BACKUP_S3_SECRET_ACCESS_KEY": "r2secretTESTONLY",
}


def good_env(tmp_path) -> dict:
    return {
        "APP_ENV": "production", "APP_URL": "https://aisloplivechat.com", "DATA_DIR": str(tmp_path / "data"),
        "EMAIL_FROM": "AI Slop Livechat <login@aisloplivechat.com>", "ADMIN_EMAILS": "owner@example.com",
        "DISCORD_APP_ID": "123456789012345678", "DISCORD_PUBLIC_KEY": "ab" * 32,
        "SIGNUPS": "closed", "RAILWAY_ENVIRONMENT": "production",
        "BACKUP_S3_ENDPOINT": "https://acct.r2.cloudflarestorage.com", "BACKUP_S3_BUCKET": "b",
        "BACKUP_S3_ACCESS_KEY_ID": "id", "LEGAL_NAME": "Jane Citizen", "LEGAL_COUNTRY": "AU", "LEGAL_STATE": "VIC",
        **SECRETS,
    }


def providers(resend_status="verified", missing_models=(), price_live=True, calls=None):
    def handler(req: httpx.Request) -> httpx.Response:
        if calls is not None:
            calls.append(req.url.host)
        host = req.url.host
        if host == "api.resend.com":
            return httpx.Response(200, json={"data": [{"name": "aisloplivechat.com", "status": resend_status}]})
        if host == "api.openai.com":
            ids = ["gpt-5.4-mini", "gpt-5-mini", "gpt-4.1-mini", "gpt-4o-mini", "whisper-1", "omni-moderation-latest"]
            return httpx.Response(200, json={"data": [{"id": i} for i in ids if i not in missing_models]})
        if host == "api.stripe.com":  # GET /v1/prices?lookup_keys[]=slopchat_pack_<minutes>: that pack's price
            from app import plans
            pack = next(p for p in plans.PACKS if p.lookup_key == req.url.params["lookup_keys[]"])
            return httpx.Response(200, json={"data": [{"id": f"price_{pack.id}", "active": True, "currency": "usd",
                                                       "unit_amount": pack.price_usd * 100, "recurring": None,
                                                       "livemode": price_live}]})
        if host == "www.googleapis.com":
            return httpx.Response(200, json={"items": []})
        return httpx.Response(404)
    return httpx.Client(transport=httpx.MockTransport(handler))


def statuses(checks):
    return {c.name: c.status for c in checks}


def test_preflight_all_green_and_never_prints_secrets(tmp_path):
    checks = preflight.Preflight(good_env(tmp_path), providers()).run()
    fails = [c for c in checks if c.status == preflight.FAIL]
    assert not fails, fails
    st = statuses(checks)
    assert st["Resend"] == st["OpenAI chat writer model"] == st["Stripe Pack ($10)"] == preflight.OK
    assert st["Client IP (rate limits)"] == preflight.OK and st["YouTube key"] == preflight.OK
    out = io.StringIO()
    assert preflight.report(checks, out) == 0
    text = out.getvalue()
    assert "Ready to launch" in text
    for v in SECRETS.values():
        assert v not in text


def test_preflight_names_what_only_the_owner_can_supply_in_plain_words(tmp_path):
    """The image sets APP_ENV and DATA_DIR, EMAIL_FROM follows APP_URL and APP_SECRET has a default on the volume:
    none of those is "missing". The owner's details for the legal pages are."""
    env = {k: v for k, v in good_env(tmp_path).items()
           if k not in ("APP_ENV", "DATA_DIR", "EMAIL_FROM", "APP_SECRET", "LEGAL_NAME", "LEGAL_STATE")}
    checks = preflight.Preflight(env, providers()).run()
    missing = next(c for c in checks if c.name == "Still missing")
    assert missing.status == preflight.FAIL
    assert "LEGAL_NAME (your own name or trading name" in missing.detail and "LEGAL_STATE (" in missing.detail
    for fine in ("APP_ENV", "DATA_DIR", "EMAIL_FROM", "APP_SECRET"):
        assert fine not in missing.detail
    st = statuses(checks)
    assert st["Resend"] == preflight.OK  # login@aisloplivechat.com, from APP_URL, is the verified domain
    out = io.StringIO()
    preflight.report(checks, out)
    assert "Still to do: add LEGAL_NAME, LEGAL_STATE." in out.getvalue()
    ok = statuses(preflight.Preflight(env | {"LEGAL_NAME": "Jane Citizen", "LEGAL_STATE": "VIC"}, providers()).run())
    assert ok["Required variables"] == ok["Legal pages"] == preflight.OK


def test_preflight_says_who_the_legal_pages_name_and_who_sells(tmp_path):
    checks = preflight.Preflight(good_env(tmp_path) | {"LEGAL_BUSINESS_NUMBER": "51 824 753 556"}, providers()).run()
    legal = next(c for c in checks if c.name == "Legal pages")
    assert legal.status == preflight.OK
    assert "Jane Citizen, ABN 51 824 753 556, Victoria, Australia; Stripe's Link sells" in legal.detail
    assert "support@aisloplivechat.com" in legal.detail
    nz = good_env(tmp_path) | {"LEGAL_COUNTRY": "NZ"}
    del nz["LEGAL_STATE"]
    st = statuses(preflight.Preflight(nz, providers()).run())
    assert st["Legal pages"] == preflight.OK and "Stripe Managed Payments" not in st  # NZ defaults to selling himself
    st = statuses(preflight.Preflight(nz | {"STRIPE_MANAGED_PAYMENTS": "1"}, providers()).run())
    assert st["Stripe Managed Payments"] == preflight.WARN
    bad = statuses(preflight.Preflight(good_env(tmp_path) | {"LEGAL_BUSINESS_NUMBER": "51 824 753 557"}, providers()).run())
    assert bad["App settings"] == preflight.FAIL  # a typo in the ABN stops the server, so preflight says so first


def test_preflight_explains_problems(tmp_path):
    env = good_env(tmp_path) | {"APP_SECRET": "short", "APP_URL": "http://aisloplivechat.com",
                                "TRUST_PROXY_HEADERS": "xff", "BACKUP_S3_BUCKET": "", "SIGNUPS": "invite"}
    del env["LEGAL_NAME"]
    checks = preflight.Preflight(env, providers(resend_status="pending", missing_models=("gpt-5.4-mini",),
                                                price_live=False)).run()
    st = statuses(checks)
    assert st["Still missing"] == preflight.FAIL
    assert st["APP_SECRET strength"] == preflight.FAIL and st["APP_URL"] == preflight.FAIL
    assert st["Client IP (rate limits)"] == preflight.FAIL  # Railway + xff = everyone shares one IP
    assert st["Off-site backups"] == preflight.FAIL
    assert st["OpenAI chat writer model"] == preflight.WARN  # falls back to gpt-5-mini
    assert st["Stripe Small pack ($5)"] == preflight.FAIL  # live key, test-mode price
    assert st["Sign-ups"] == preflight.WARN                  # invite mode without invites
    fixes = " ".join(c.fix for c in checks)
    assert "secrets.token_hex(32)" in fixes and "stripe_setup.py" in fixes
    assert preflight.report(checks, io.StringIO()) == 1


def test_preflight_unverified_domain_and_bad_values(tmp_path):
    env = good_env(tmp_path) | {"SIGNUPS": "maybe"}
    checks = preflight.Preflight(env, providers(resend_status="not_started")).run()
    st = statuses(checks)
    assert st["Resend sending domain"] == preflight.FAIL and st["App settings"] == preflight.FAIL


def test_preflight_offline_makes_no_calls(tmp_path):
    calls = []
    checks = preflight.Preflight(good_env(tmp_path), providers(calls=calls), offline=True).run()
    assert calls == [] and not [c for c in checks if c.status == preflight.FAIL]


def test_preflight_env_file(tmp_path):
    f = tmp_path / "prod.env"
    f.write_text("# comment\nexport APP_ENV=production\nEMAIL_FROM='AI Slop Livechat <login@aisloplivechat.com>'\n"
                 "EMPTY=\n")
    env = preflight.parse_env_file(f)
    assert env == {"APP_ENV": "production", "EMAIL_FROM": "AI Slop Livechat <login@aisloplivechat.com>", "EMPTY": ""}


# ---------- smoke_live ----------

SITE = {"index.html": "<html>home</html>", "pricing.html": "<html>p</html>", "login.html": "<html>l</html>",
        "start/index.html": "<html>s</html>", "help/index.html": "<html>h</html>",
        "legal/privacy.html": "<html>pp</html>", "legal/terms.html": "<html>t</html>", "robots.txt": "User-agent: *",
        "404.html": "<html>Page not found</html>"}


@pytest.fixture
def site(env, fake_openai, monkeypatch):
    web = env / "web"
    for rel, body in SITE.items():
        (web / rel).parent.mkdir(parents=True, exist_ok=True)
        (web / rel).write_text(body)
    monkeypatch.setenv("WEB_DIR", str(web))
    from app import auth, config, main
    config.reload()
    links: list[str] = []
    monkeypatch.setattr(auth, "send_magic_link", lambda to, link: links.append(link))
    with TestClient(main.create_app(), base_url="http://testserver") as c:
        c.links = links
        yield c


def test_smoke_against_a_running_app(site):
    out = io.StringIO()
    code = smoke_live.Smoke("http://testserver", site, out).run(email="owner@example.com")
    text = out.getvalue()
    assert code == 0, text
    assert "8 static pages  all 200" in text and "unknown page is a 404" in text
    assert site.links  # the magic link was really requested


def test_smoke_flags_a_broken_site(site, monkeypatch):
    from app import worker
    monkeypatch.setattr(worker.WORKER, "healthy", lambda: False)
    out = io.StringIO()
    assert smoke_live.Smoke("http://testserver", site, out).run() == 1
    assert "failing: worker" in out.getvalue()


def test_smoke_synthetic_ai_job(site):
    login(site, "owner@example.com")
    session = site.cookies.get("slop_session")
    site.cookies.clear()  # the script sends the session itself
    out = io.StringIO()
    s = smoke_live.Smoke("http://testserver", site, out)
    s.ai_job(session, timeout_s=30)
    assert s.results[-1][0] == smoke_live.OK, out.getvalue()
    assert "messages" in s.results[-1][2]
    from app import db
    assert db.one("SELECT status, stage FROM jobs")["stage"] == "deleted"  # cleaned up after itself


# ---------- restore_backup ----------

def test_restore_latest_brings_data_back_and_keeps_a_safety_copy(env, capsys):
    from app import backup, config, db
    db.init()
    db.run("INSERT INTO users(email, created_at) VALUES('kept@example.com', 1)")
    backup.run()
    db.run("DELETE FROM users")
    db.run("INSERT INTO users(email, created_at) VALUES('after@example.com', 2)")
    safety = restore_backup.restore(restore_backup.find("latest"), yes=True)
    assert [r["email"] for r in db.all_("SELECT email FROM users")] == ["kept@example.com"]
    assert safety and safety.exists()
    # the safety copy can itself be restored (undo)
    restore_backup.restore(restore_backup.find(safety.name), yes=True)
    assert [r["email"] for r in db.all_("SELECT email FROM users")] == ["after@example.com"]
    assert "integrity ok" in capsys.readouterr().out
    assert not list(config.get().data_dir.glob(".restore-*"))


def test_restore_refuses_damaged_or_foreign_files(env, tmp_path):
    from app import db
    db.init()
    bad = tmp_path / "junk.db.gz"
    import gzip
    bad.write_bytes(gzip.compress(b"not a database at all" * 100))
    with pytest.raises(Exception):
        restore_backup.restore(bad, yes=True)
    with pytest.raises(SystemExit):
        restore_backup.find("app-1999-01-01.db.gz")


# ---------- container entrypoint ----------

def _entrypoint():
    import importlib.util
    path = Path(__file__).resolve().parent.parent / "deploy" / "docker-entrypoint.py"
    spec = importlib.util.spec_from_file_location("docker_entrypoint", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_entrypoint_runs_one_uvicorn_worker_on_railways_port(monkeypatch):
    ep = _entrypoint()
    monkeypatch.setenv("PORT", "7123")
    argv = ep.server_argv()
    assert argv[:2] == ["uvicorn", "app.main:app"] and argv[argv.index("--port") + 1] == "7123"
    assert argv[argv.index("--workers") + 1] == "1" and "--no-proxy-headers" in argv


def test_entrypoint_makes_the_volume_writable(tmp_path, monkeypatch):
    import os
    ep = _entrypoint()
    data = tmp_path / "vol"
    (data / "jobs" / "j1").mkdir(parents=True)
    (data / "app.db").write_bytes(b"x")
    monkeypatch.setenv("DATA_DIR", str(data))
    ep.own_data_dir(os.getuid(), os.getgid())  # as the current user: a no-op walk that must not fail
    assert oct(data.stat().st_mode & 0o777) == "0o700"


def test_env_example_is_accepted_by_the_server_and_preflight(tmp_path):
    """Docs drift guard: every value in deploy/.env.example parses, and preflight runs on it without crashing."""
    import os
    from unittest import mock

    from app import config
    env = preflight.parse_env_file(Path(__file__).resolve().parent.parent / "deploy" / ".env.example")
    assert env["SIGNUPS"] == "invite" and env["APP_URL"] == "https://aisloplivechat.com"
    with mock.patch.dict(os.environ, env, clear=True):
        s = config._load()
    assert s.signups == "invite" and s.backups_enabled and s.weekly_summary and s.alerts_enabled
    checks = preflight.Preflight(env | {"DATA_DIR": str(tmp_path)}, offline=True).run()
    assert not [c for c in checks if "crashed" in c.detail]
    assert {c.name for c in checks if c.status == preflight.FAIL} >= {"Still missing"}  # the keys and his details to fill in


def test_preflight_scrubs_secrets_from_error_messages(tmp_path):
    env = good_env(tmp_path)

    def handler(req):
        raise httpx.ConnectError(f"could not reach {req.url}")  # the YouTube URL carries the key
    checks = preflight.Preflight(env, httpx.Client(transport=httpx.MockTransport(handler))).run()
    text = " ".join(f"{c.detail} {c.fix}" for c in checks)
    assert "crashed" in text and SECRETS["YOUTUBE_API_KEY"] not in text


def test_blank_settings_mean_default(monkeypatch):
    """Pasting a blank line from .env.example (e.g. "COOKIE_NAME=") must not wipe a default."""
    from app import config
    monkeypatch.setenv("COOKIE_NAME", "  ")
    monkeypatch.setenv("BACKUP_HOUR_UTC", "")
    assert config._str("COOKIE_NAME", "slop_session") == "slop_session"
    assert config._int("BACKUP_HOUR_UTC", 3) == 3
    monkeypatch.setenv("COOKIE_NAME", "custom")
    assert config._str("COOKIE_NAME", "slop_session") == "custom"
