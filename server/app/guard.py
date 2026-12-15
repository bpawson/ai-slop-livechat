"""Cost controls: kill switches, the global daily OpenAI spend circuit breaker, and economy mode (cheaper models)."""
from __future__ import annotations

import datetime as dt
import json

from fastapi import HTTPException

from . import config, db


def today() -> str:
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")


def spent_today() -> float:
    row = db.one("SELECT usd FROM spend_daily WHERE day=?", (today(),))
    return float(row["usd"]) if row else 0.0


def add_spend(usd: float) -> None:
    if usd <= 0:
        return
    with db.tx() as c:
        after = c.execute("INSERT INTO spend_daily(day, usd) VALUES(?, ?) ON CONFLICT(day) DO UPDATE SET "
                          "usd=usd+excluded.usd RETURNING usd", (today(), float(usd))).fetchone()[0]
    from . import ops  # late: ops -> alerts -> email
    ops.spend_crossed(after - float(usd), after)  # owner alert when this spend tripped the breaker


def state() -> dict:
    s = config.get()
    spent = spent_today()
    cap = s.daily_spend_cap_usd
    pause_all = s.pause_all or db.flag("pause_all") == "1" or (cap > 0 and spent >= cap)
    pause_free = pause_all or s.pause_free or db.flag("pause_free") == "1" or (
        cap > 0 and spent >= cap * s.free_pause_fraction)
    return {"paused_all": pause_all, "paused_free": pause_free, "spent_today_usd": round(spent, 4),
            "daily_cap_usd": cap, "economy": economy()}


# ---------- economy mode (margin protection) ----------
# One switch that makes generation markedly cheaper: the chat writer drops to ECONOMY_CHAT_MODEL (and vision to
# ECONOMY_VISION_MODEL, if set). It is ON when any of these holds:
#   - ECONOMY=on (Railway variable: forces it, like PAUSE_ALL)
#   - the owner panel switch (db flag "economy" = "1"; works in every mode)
#   - ECONOMY=auto and ops.check_costs() saw the API cost per video-minute above COST_ALERT_USD_PER_MIN
#     (db flag "economy_auto"; ops clears it again once the cost falls below 80% of that: hysteresis)

AUTO_FLAG = "economy_auto"
AUTO_OFF_FRACTION = 0.8  # auto economy switches off again below this share of the alarm threshold


def auto_state() -> dict | None:
    """What ops.check_costs recorded when it switched economy on automatically, or None."""
    raw = db.flag(AUTO_FLAG)
    if not raw:
        return None
    try:
        d = json.loads(raw)
        return d if isinstance(d, dict) else {}
    except ValueError:
        return {}


def set_auto(info: dict | None) -> None:
    db.set_flag(AUTO_FLAG, json.dumps(info) if info is not None else None)


def economy() -> dict:
    """{on, reason, mode, switch, auto, chat_model, vision_model}. `reason` says, in plain words, why it is on."""
    s = config.get()
    switch = db.flag("economy") == "1"
    auto = auto_state() if s.economy == "auto" else None
    reason = None
    if s.economy == "on":
        reason = "ECONOMY=on is set in the server's variables"
    elif switch:
        reason = "switched on in the owner panel"
    elif auto is not None:
        rate, thr = auto.get("usd_per_min"), auto.get("threshold")
        reason = ("automatic: API cost reached "
                  + (f"${rate:.3f}" if isinstance(rate, (int, float)) else "the alarm level") + " per video-minute"
                  + (f" (alarm at ${thr:.3f}, ECONOMY=auto)" if isinstance(thr, (int, float)) else " (ECONOMY=auto)"))
    return {"on": reason is not None, "reason": reason, "mode": s.economy, "switch": switch,
            "auto": auto is not None, "auto_since": (auto or {}).get("since"),
            "chat_model": s.economy_chat_model, "vision_model": s.economy_vision_model or None}


def model_overrides() -> dict:
    """{section: {key: model}} laid over the engine's model defaults for every job and generation
    (applied in engine.build_cfg). Server-level CHAT_MODEL / VISION_MODEL first, then economy mode on top."""
    s = config.get()
    out: dict[str, dict[str, str]] = {}
    if s.chat_model:
        out.setdefault("chat", {})["model"] = s.chat_model
    if s.vision_model:  # the story summary is the other analysis call: it must reach the same provider
        out.setdefault("analysis", {}).update(vision_model=s.vision_model, story_model=s.vision_model)
    if economy()["on"]:
        out.setdefault("chat", {})["model"] = s.economy_chat_model
        if s.economy_vision_model:
            out.setdefault("analysis", {})["vision_model"] = s.economy_vision_model
    return out


def check(plan_id: str) -> None:
    """Raise 503 if new paid work for this plan is currently paused."""
    st = state()
    if st["paused_all"]:
        raise HTTPException(503, "Generation is paused right now (high demand). Please try again later.",
                            headers={"Retry-After": "3600"})
    if plan_id == "free" and st["paused_free"]:
        raise HTTPException(503, "Free generations are paused right now (high demand). Bought minutes still work.",
                            headers={"Retry-After": "3600"})
