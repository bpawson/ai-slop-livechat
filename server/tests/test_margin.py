"""Margin protection: the cost-drift alarm (ops.check_costs), economy mode (guard.economy / model_overrides, incl.
ECONOMY=auto hysteresis), the build_cfg model hook, the owner-panel switch and the settings that drive them.
No network: email and OpenAI are faked."""
from __future__ import annotations

import datetime as dt
import io
import json
import os
import sys
from pathlib import Path
from unittest import mock

import pytest
from conftest import login, upload_all, wait_for

from app import alerts, config, db, engine, guard, ops, worker

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))
import preflight  # noqa: E402

T = int(dt.datetime(2026, 11, 3, 12, 0, tzinfo=dt.timezone.utc).timestamp())   # "now" for the window maths
SINCE = int(dt.datetime(2026, 10, 31, 0, 0, tzinfo=dt.timezone.utc).timestamp())  # 3 days back, start of that UTC day


@pytest.fixture
def sent(monkeypatch):
    from app import email
    out: list[tuple] = []

    def fake_send(to, subject, text, html_body=None, *, kind="email"):
        out.append((list(to) if not isinstance(to, str) else [to], subject, text))
        return "email"
    monkeypatch.setattr(email, "send", fake_send)
    return out


def _settle():
    alerts.drain()


def _setenv(monkeypatch, **kv):
    for k, v in kv.items():
        monkeypatch.setenv(k, v)
    config.reload()


def seed(usd_by_day: dict[str, float] | None = None, minutes_in_window: float = 55.0):
    """spend_daily rows + credits-ledger rows around the window. In the window, job-linked net charges total exactly
    `minutes_in_window` (a paid job + its measured extra + an extra crowd + a free user's job); around them sit rows
    that must NOT count: before the window, grants, plan changes, a failed job that was refunded, a 0-second forfeit."""
    db.init()
    total = int(round(minutes_in_window * 60))
    paid, extra, crowd = total // 2, total // 10, total // 10
    free = total - paid - extra - crowd
    with db.tx() as c:
        c.execute("INSERT OR IGNORE INTO users(id, email, created_at) VALUES(1, 'a@example.com', ?)", (SINCE - 9e5,))
        c.execute("INSERT OR IGNORE INTO users(id, email, created_at) VALUES(2, 'free@example.com', ?)", (SINCE - 9e5,))
        c.execute("DELETE FROM spend_daily")
        c.execute("DELETE FROM ledger")
        for day, usd in (usd_by_day or {"2026-10-30": 100.0, "2026-10-31": 1.0, "2026-11-01": 1.0,
                                         "2026-11-03": 0.5}).items():
            c.execute("INSERT INTO spend_daily(day, usd) VALUES(?,?)", (day, usd))
        rows = [
            (1, None, None, 6000, "grant:plan", SINCE + 5),            # a grant is not usage
            (1, "old", None, -6000, "reserve", SINCE - 60),            # before the window
            (1, "j1", None, -paid, "reserve", SINCE + 10),             # a paid job
            (1, "j1", None, -extra, "settle_extra", SINCE + 86400),    # ... measured a bit longer
            (1, "j2", None, -1200, "reserve", SINCE + 90000),          # a failed job ...
            (1, "j2", None, 1200, "refund_failed", SINCE + 90100),     # ... refunded: 0 net
            (1, "j1", 7, -crowd, "extra_generation", SINCE + 2 * 86400),  # an extra crowd
            (1, None, None, -1000, "plan_downgrade", SINCE + 100),     # plan change: not usage
            (1, "j1", None, 0, "forfeit:refund_failed", SINCE + 200),
            (2, "jf", None, -free, "reserve", SINCE + 3600),           # free minutes count as consumed too
        ]
        for uid, job, gen, delta, reason, at in rows:
            c.execute("INSERT INTO ledger(user_id, grant_id, job_id, generation_id, delta_s, reason, created_at) "
                      "VALUES(?,?,?,?,?,?,?)", (uid, None, job, gen, delta, reason, at))


def set_rate(usd_per_min: float, minutes: float = 55.0):
    """Make the window's cost exactly usd_per_min (all spend on one in-window day)."""
    seed({"2026-10-30": 100.0, "2026-11-02": usd_per_min * minutes}, minutes)


# ---------- the window maths ----------

def test_cost_window_counts_only_job_charges_minus_refunds_in_the_window(env):
    seed()
    w = ops.cost_window(T)
    assert w["days"] == 3 and w["since"] == SINCE
    assert w["usd"] == 2.5                    # 10-30's $100 is outside the window
    assert w["minutes"] == 55.0               # grants, plan changes, refunded failures and old rows don't count
    assert w["usd_per_min"] == pytest.approx(2.5 / 55, abs=1e-5)
    assert w["enough_data"] and w["over"] and w["threshold"] == 0.04
    by = {m["id"]: m for m in w["margins"]}
    rate = w["usd_per_min"]
    fee = 25 * (0.029 + 0.035) + 0.30  # US card + Managed Payments
    assert by["pack450"]["api_usd"] == round(450 * rate, 2) and by["pack450"]["fee_usd"] == round(fee, 2)
    assert by["pack450"]["margin_usd"] == round(25 - fee - 450 * rate, 2)
    assert by["pack450"]["break_even_usd_per_min"] == 0.0513 and by["pack60"]["minutes"] == 60
    assert by["free"]["margin_pct"] is None and by["free"]["minutes"] == 10


def test_window_length_is_configurable(env, monkeypatch):
    seed()
    _setenv(monkeypatch, COST_ALERT_WINDOW_DAYS="1")  # from 2026-11-02 00:00: the 11-03 spend + the extra crowd
    w = ops.cost_window(T)
    assert w["since"] == SINCE + 2 * 86400 and w["usd"] == 0.5 and w["minutes"] == 5.5 and not w["enough_data"]
    db.run("DELETE FROM ledger")
    w = ops.cost_window(T)
    assert w["minutes"] == 0 and w["usd_per_min"] is None and w["margins"] == [] and not w["over"]


def test_not_enough_minutes_skips_the_alarm(env, sent):
    set_rate(0.20, minutes=20)  # way over, but only 20 of the 30 minutes needed
    out = ops.check_costs(T)
    _settle()
    assert out["status"] == "not_enough_data" and out["alert"] is False and sent == []


def test_alarm_off_with_zero(env, sent, monkeypatch):
    _setenv(monkeypatch, COST_ALERT_USD_PER_MIN="0")
    set_rate(0.20)
    out = ops.check_costs(T)
    _settle()
    assert out["status"] == "off" and sent == [] and out["over"] is False


def test_normal_cost_is_quiet(env, sent):
    set_rate(0.021)
    out = ops.check_costs(T)
    _settle()
    assert out["status"] == "ok" and sent == []


# ---------- the alert email + its once-a-day cooldown ----------

def test_cost_drift_alert_says_it_plainly_and_comes_once_a_day(env, sent):
    set_rate(0.046)
    out = ops.check_costs(T)
    _settle()
    assert out["alert"] and len(sent) == 1
    subject, body = sent[0][1], sent[0][2]
    assert subject == "[AI Slop Livechat] API costs are up: $0.046 per video-minute (alarm at $0.040)"
    assert "$0.046 per minute. Normal is about $0.015-0.021" in body
    assert "Small pack $5 for 60 min: Stripe $0.62, the AI $2.76, you keep $1.62 (32%)" in body
    assert "Big pack   $25 for 450 min" in body and "per new account" in body and "after Stripe's fee" in body
    assert "Creator" not in body and "Top-up" not in body and "subscri" not in body
    assert "Turn on economy mode: owner panel -> Kill switches -> Economy mode" in body
    assert "gpt-5-nano" in body and "Review pricing" in body and "a new price applies from the next sale" in body
    assert "can't go into debt" in body
    assert "at most one email per kind of alert per day" in body
    for _ in range(3):  # every 5-minute watchdog pass while it stays high: no new email
        ops.check_costs(T)
    _settle()
    assert len(sent) == 1
    db.run("UPDATE alert_state SET last_sent_at=last_sent_at-3601 WHERE kind='cost_drift'")
    ops.check_costs(T)
    _settle()
    assert len(sent) == 1  # an hour is not enough for this kind
    db.run("UPDATE alert_state SET last_sent_at=last_sent_at-86400 WHERE kind='cost_drift'")
    ops.check_costs(T)
    _settle()
    assert len(sent) == 2 and "4 more times" in sent[1][2]  # the suppressed repeats are counted


def test_other_alert_kinds_keep_the_hourly_cooldown(env, sent):
    assert alerts.cooldown("cost_drift") == 86400
    assert all(alerts.cooldown(k) == alerts.COOLDOWN_S == 3600 for k in alerts.KINDS if k != "cost_drift")
    db.init()
    alerts.raise_alert("backup_failed", "one", "body")
    _settle()
    db.run("UPDATE alert_state SET last_sent_at=last_sent_at-3601 WHERE kind='backup_failed'")
    alerts.raise_alert("backup_failed", "two", "body")
    _settle()
    assert [s[1][-3:] for s in sent] == ["one", "two"]
    assert "per kind of alert per hour" in sent[0][2]


def test_losing_money_is_spelled_out(env, sent):
    set_rate(0.06)  # above the Big pack's $0.0513 break-even
    ops.check_costs(T)
    _settle()
    assert ("Big pack   $25 for 450 min: Stripe $1.90, the AI $27.00, you LOSE $3.90 (-16%)  <- LOSING MONEY"
            in sent[0][2])
    assert "Big pack -$3.90 (-16%)" in ops.margins_line(ops.cost_window(T))


# ---------- economy mode ----------

def test_economy_off_by_default_and_the_panel_switch(env):
    db.init()
    e = guard.economy()
    assert e["on"] is False and e["reason"] is None and e["mode"] == "off" and guard.model_overrides() == {}
    db.set_flag("economy", "1")
    e = guard.state()["economy"]
    assert e["on"] and e["reason"] == "switched on in the owner panel" and e["chat_model"] == "gpt-5-nano"
    assert guard.model_overrides() == {"chat": {"model": "gpt-5-nano"}}  # vision untouched by default


def test_economy_env_on_forces_it_and_vision_is_optional(env, monkeypatch):
    db.init()
    _setenv(monkeypatch, ECONOMY="on", ECONOMY_CHAT_MODEL="gpt-4o-mini", ECONOMY_VISION_MODEL="gpt-4o-mini")
    e = guard.economy()
    assert e["on"] and "ECONOMY=on" in e["reason"] and e["switch"] is False
    assert guard.model_overrides() == {"chat": {"model": "gpt-4o-mini"}, "analysis": {"vision_model": "gpt-4o-mini"}}


def test_economy_auto_hysteresis(env, sent, monkeypatch):
    _setenv(monkeypatch, ECONOMY="auto")
    set_rate(0.035)                      # between 80% and 100% of the alarm: nothing to do yet
    assert ops.check_costs(T)["economy_auto"] is None and not guard.economy()["on"]
    set_rate(0.046)                      # over the alarm: on, with the reason recorded
    out = ops.check_costs(T)
    assert out["economy_auto"] == "on"
    e = guard.economy()
    assert e["on"] and e["auto"] and e["auto_since"] == T
    assert e["reason"] == "automatic: API cost reached $0.046 per video-minute (alarm at $0.040, ECONOMY=auto)"
    assert guard.model_overrides()["chat"]["model"] == "gpt-5-nano"
    _settle()
    assert "ECONOMY=auto has just switched economy mode ON by itself" in sent[0][2] and "below $0.032" in sent[0][2]
    set_rate(0.035)                      # cheaper again (economy works), but not below 80%: stays on
    assert ops.check_costs(T)["economy_auto"] is None and guard.economy()["on"]
    set_rate(0.10, minutes=10)           # too little data: keeps its state
    assert ops.check_costs(T)["status"] == "not_enough_data" and guard.economy()["on"]
    set_rate(0.031)                      # below 80% of $0.04 = $0.032: off
    assert ops.check_costs(T)["economy_auto"] == "off" and not guard.economy()["on"]
    set_rate(0.035)                      # back in the band: stays off (it must cross the alarm to turn on)
    assert ops.check_costs(T)["economy_auto"] is None and not guard.economy()["on"]


def test_auto_flag_is_cleared_when_auto_is_switched_off(env, monkeypatch):
    _setenv(monkeypatch, ECONOMY="auto")
    set_rate(0.05)
    ops.check_costs(T)
    assert guard.economy()["on"]
    _setenv(monkeypatch, ECONOMY="off")
    assert not guard.economy()["on"]     # a leftover auto flag is ignored outside auto mode ...
    assert ops.check_costs(T)["economy_auto"] == "off" and guard.auto_state() is None  # ... and cleared


def test_manual_switch_wins_over_auto_turning_off(env, monkeypatch):
    _setenv(monkeypatch, ECONOMY="auto")
    db.init()
    db.set_flag("economy", "1")
    set_rate(0.01)
    ops.check_costs(T)
    assert guard.economy()["on"] and guard.economy()["reason"] == "switched on in the owner panel"


# ---------- the build_cfg hook ----------

def test_build_cfg_applies_server_models_then_economy(env, monkeypatch):
    db.init()
    defaults = engine.mod().settings.DEFAULTS
    cfg = engine.build_cfg({}, 4, "gameplay")
    assert cfg["chat"]["model"] == defaults["chat"]["model"]
    assert cfg["analysis"]["vision_model"] == defaults["analysis"]["vision_model"]
    _setenv(monkeypatch, CHAT_MODEL="provider/chat-large", VISION_MODEL="provider/vision-1")
    cfg = engine.build_cfg({"chat": {"density": 1.2}}, 4, "gameplay", style="dynamic")
    assert cfg["chat"]["model"] == "provider/chat-large" and cfg["chat"]["density"] == 1.2
    assert cfg["analysis"]["vision_model"] == cfg["analysis"]["story_model"] == "provider/vision-1"
    db.set_flag("economy", "1")
    cfg = engine.build_cfg({}, 4, "gameplay")
    assert cfg["chat"]["model"] == "gpt-5-nano"            # economy wins over CHAT_MODEL
    assert cfg["analysis"]["vision_model"] == "provider/vision-1"  # vision kept unless ECONOMY_VISION_MODEL
    assert cfg["chat"]["moderate"] is True and cfg["_ledger"].usd == 0


def test_a_real_job_runs_on_the_economy_model(client, tmp_path, monkeypatch):
    fake = client.fake
    used: list[tuple[str, str]] = []
    orig = fake.chat_json

    def spy(model, system, content, schema_name, schema, temperature=None, ledger=None):
        used.append((schema_name, model))
        return orig(model, system, content, schema_name, schema, temperature, ledger)
    monkeypatch.setattr(engine.mod().openai_api, "chat_json", spy)
    db.set_flag("economy", "1")
    login(client)
    job = client.post("/api/jobs", json={"duration_s": 20, "interval": 4, "context": "gameplay"}).json()
    upload_all(client, job, tmp_path)
    assert client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    done = wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))
    assert done["state"] == "done", done
    vision = engine.mod().settings.DEFAULTS["analysis"]["vision_model"]
    assert ("moments", vision) in used                                    # analysis keeps its vision model
    writer = [m for name, m in used if name in ("chat", "show")]          # the chat writer (+ its showrunner plan)
    assert ("chat", "gpt-5-nano") in used and set(writer) == {"gpt-5-nano"}
    w = ops.cost_window()
    assert w["minutes"] == round(20 / 60, 1) and w["usd"] > 0              # the job's minutes and spend are seen


# ---------- owner panel ----------

def test_admin_economy_switch_and_cost_numbers(client, monkeypatch):
    login(client, "user@example.com")
    assert client.post("/api/admin/economy", json={"on": True}).status_code == 404
    login(client, "owner@example.com")
    r = client.post("/api/admin/economy", json={"on": True})
    assert r.status_code == 200 and r.json()["economy"]["on"] and r.json()["economy"]["switch"]
    st = client.get("/api/admin/stats").json()
    assert st["switches"]["economy"] is True and st["switches"]["env_economy"] == "off"
    assert st["guard"]["economy"]["reason"] == "switched on in the owner panel"
    costs = st["costs"]
    assert costs["threshold"] == 0.04 and costs["days"] == 3 and costs["normal_usd_per_min"] == [0.015, 0.021]
    assert costs["models"]["chat"] == "gpt-5-nano" and costs["models"]["economy_chat"] == "gpt-5-nano"
    assert costs["models"]["base_url"] == "https://api.openai.com" and "25-40%" in costs["economy_saving"]
    assert client.post("/api/admin/economy", json={"on": False}).json()["economy"]["on"] is False
    assert client.post("/api/admin/economy", json={}).status_code == 422
    assert client.get("/api/admin/stats").json()["costs"]["models"]["chat"] == \
        engine.mod().settings.DEFAULTS["chat"]["model"]


def test_admin_stats_show_the_rate_and_margins(client):
    login(client, "owner@example.com")
    now = int(dt.datetime.now(dt.timezone.utc).timestamp())
    today = dt.datetime.now(dt.timezone.utc).date().isoformat()
    db.run("INSERT INTO spend_daily(day, usd) VALUES(?, 1.26) ON CONFLICT(day) DO UPDATE SET usd=1.26", (today,))
    uid = db.one("SELECT id FROM users WHERE email='owner@example.com'")["id"]
    db.run("INSERT INTO ledger(user_id, job_id, delta_s, reason, created_at) VALUES(?, 'jx', -3600, 'reserve', ?)",
           (uid, now))
    costs = client.get("/api/admin/stats").json()["costs"]
    assert costs["usd_per_min"] == 0.021 and costs["enough_data"] and not costs["over"]
    assert {m["id"]: m["margin_usd"] for m in costs["margins"]}["pack450"] == 13.65  # $25 - $1.90 - 450 x $0.021


def test_weekly_summary_has_the_cost_line(env, sent, monkeypatch):
    seed()
    db.set_flag("economy", "1")
    # the seeded rows sit at fixed dates around SINCE: read the summary "3 days later", not on the real clock (this
    # test started failing by itself once the calendar passed the seed's 7-day window)
    monkeypatch.setattr(ops, "now", lambda: SINCE + 3 * 86400 + 3600)
    subject, body = ops.weekly_summary_text()
    assert "API cost per minute . " in body and "alarm at $0.040" in body and "normal $0.015-0.021" in body
    assert "Margin at full use .. Small pack" in body and "Economy mode ........ ON: switched on in the owner panel" in body


# ---------- settings ----------

@pytest.mark.parametrize("key,value", [
    ("COST_ALERT_USD_PER_MIN", "abc"), ("COST_ALERT_USD_PER_MIN", "-0.01"), ("COST_ALERT_USD_PER_MIN", "nan"),
    ("COST_ALERT_MIN_MINUTES", "-5"), ("COST_ALERT_WINDOW_DAYS", "0"), ("COST_ALERT_WINDOW_DAYS", "45"),
    ("ECONOMY", "sometimes"), ("ECONOMY_CHAT_MODEL", "gpt 5 nano"), ("CHAT_MODEL", "x;rm -rf"),
    ("OPENAI_BASE_URL", "http://evil.example.com"), ("OPENAI_BASE_URL", "ftp://x"),
])
def test_bad_margin_settings_fail_loudly(key, value):
    with mock.patch.dict(os.environ, {key: value}, clear=True):
        with pytest.raises(ValueError, match=key):
            config._load()


def test_margin_settings_defaults_and_aliases():
    with mock.patch.dict(os.environ, {}, clear=True):
        s = config._load()
    assert (s.cost_alert_usd_per_min, s.cost_alert_min_minutes, s.cost_window_days) == (0.04, 30.0, 3)
    assert (s.economy, s.economy_chat_model, s.economy_vision_model) == ("off", "gpt-5-nano", "")
    assert (s.chat_model, s.vision_model, s.openai_base_url) == ("", "", "")
    env = {"ECONOMY": "1", "COST_ALERT_USD_PER_MIN": "0", "OPENAI_BASE_URL": "http://localhost:4000/v1/",
           "CHAT_MODEL": "meta-llama/llama-3.3-70b-instruct", "ECONOMY_CHAT_MODEL": " "}
    with mock.patch.dict(os.environ, env, clear=True):
        s = config._load()
    assert s.economy == "on" and s.cost_alert_usd_per_min == 0 and s.openai_base_url == "http://localhost:4000/v1"
    assert s.chat_model == "meta-llama/llama-3.3-70b-instruct" and s.economy_chat_model == "gpt-5-nano"


# ---------- preflight ----------

def _checks(tmp_path, **extra):
    env = {"APP_ENV": "production", "APP_URL": "https://aisloplivechat.com", "DATA_DIR": str(tmp_path),
           "ADMIN_EMAILS": "owner@example.com", **extra}
    return {c.name: c for c in preflight.Preflight(env, offline=True).run()}


def test_preflight_shows_the_cost_alarm_and_economy(tmp_path):
    c = _checks(tmp_path)
    assert c["Cost alarm"].status == preflight.OK and "$0.040 per video-minute" in c["Cost alarm"].detail
    assert c["Economy mode"].status == preflight.OK and "off" in c["Economy mode"].detail
    assert "gpt-5-nano" in c["Economy mode"].detail
    c = _checks(tmp_path, COST_ALERT_USD_PER_MIN="0")
    assert c["Cost alarm"].status == preflight.WARN and "COST_ALERT_USD_PER_MIN" in c["Cost alarm"].fix
    c = _checks(tmp_path, COST_ALERT_USD_PER_MIN="0", ECONOMY="auto")
    assert c["Economy mode"].status == preflight.WARN and "never switches on" in c["Economy mode"].detail
    c = _checks(tmp_path, ECONOMY="on")
    assert c["Economy mode"].status == preflight.WARN and "always on" in c["Economy mode"].detail


def test_preflight_checks_models_at_another_provider(tmp_path):
    import httpx
    seen = []

    def handler(req):
        seen.append(str(req.url))
        return httpx.Response(200, json={"data": [{"id": i} for i in ("vendor/chat", "whisper-1",
                                                                       "omni-moderation-latest")]})
    env = {"APP_ENV": "production", "APP_URL": "https://aisloplivechat.com", "DATA_DIR": str(tmp_path),
           "ADMIN_EMAILS": "owner@example.com", "OPENAI_API_KEY": "vk-other-provider-TESTONLY",
           "OPENAI_BASE_URL": "https://llm.example.com/v1", "CHAT_MODEL": "vendor/chat", "VISION_MODEL": "vendor/eyes"}
    checks = preflight.Preflight(env, httpx.Client(transport=httpx.MockTransport(handler))).run()
    st = {c.name: c for c in checks}
    assert seen == ["https://llm.example.com/v1/models"]
    assert "OpenAI key" not in st  # another provider's key needn't start with "sk-"
    assert st["AI provider"].status == preflight.WARN and "llm.example.com" in st["AI provider"].detail
    assert st["OpenAI chat writer model"].status == preflight.OK and "vendor/chat" in st["OpenAI chat writer model"].detail
    assert st["OpenAI vision model"].status == preflight.FAIL  # vendor/eyes isn't offered there
    out = io.StringIO()
    preflight.report(checks, out)
    assert "vk-other-provider-TESTONLY" not in out.getvalue()
