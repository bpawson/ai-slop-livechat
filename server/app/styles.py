"""Preset styles (from the engine) and user custom styles, gated by plan, moderated."""
from __future__ import annotations

import json
import logging
import re
import sqlite3

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from . import db, engine, plans, ratelimit
from .auth import current_user, optional_user
from .db import now

log = logging.getLogger("slopchat.styles")
router = APIRouter(prefix="/api/styles", tags=["styles"])

HEX = re.compile(r"^#[0-9a-fA-F]{6}$")


def moderate_or_raise(texts: list[str]) -> None:
    """OpenAI moderation (free). Fails closed: if moderation is unreachable, refuse the text."""
    texts = [t for t in texts if t and t.strip()]
    if not texts:
        return
    try:
        flagged = engine.moderate(texts)
    except Exception as e:  # network / key problems
        log.error("moderation unavailable: %s", type(e).__name__)
        raise HTTPException(503, "Couldn't check that text right now, try again shortly.")
    if any(flagged):
        raise HTTPException(422, "That text breaks the content rules (no hate, sexual content or harassment).")


def style_dict(row: sqlite3.Row) -> dict:
    return {"id": row["id"], "name": row["name"], "base": row["base"], "label": row["label"], "voice": row["voice"],
            "rules": json.loads(row["rules_json"]), "filler": json.loads(row["filler_json"]),
            "accent": row["accent"], "created_at": row["created_at"], "updated_at": row["updated_at"]}


def get_custom(user_id: int, style_id: int) -> sqlite3.Row:
    row = db.one("SELECT * FROM custom_styles WHERE id=? AND user_id=? AND deleted_at IS NULL", (style_id, user_id))
    if not row:
        raise HTTPException(404, "Custom style not found.")
    return row


def resolve(user: sqlite3.Row, style: str | None, custom_style_id: int | None) -> tuple[str, int | None, dict | None]:
    """Validate a style choice against the user's plan -> (style name, custom id, custom style dict)."""
    plan = plans.for_user(user)
    if custom_style_id is not None:
        if plan.custom_styles == 0:
            raise HTTPException(403, "Your own crowds need a pack of minutes.")
        row = get_custom(user["id"], custom_style_id)
        st = engine.custom_style(row["base"], row["label"], row["voice"], json.loads(row["rules_json"]),
                                 json.loads(row["filler_json"]), row["id"], row["accent"])
        return st["name"], row["id"], st
    name = style or "brainrot"
    if name not in engine.preset_names():
        raise HTTPException(422, f"Unknown style {name!r}.")
    if not plan.allows_preset(name):
        raise HTTPException(403, f"The {name} crowd needs a pack of minutes.")
    return name, None, None


@router.get("")
def list_styles(user: sqlite3.Row | None = Depends(optional_user)):
    plan = plans.for_user(user)
    presets = [{**p, "allowed": plan.allows_preset(p["name"])} for p in engine.presets()]
    custom = []
    if user is not None:
        custom = [style_dict(r) for r in db.all_(
            "SELECT * FROM custom_styles WHERE user_id=? AND deleted_at IS NULL ORDER BY id", (user["id"],))]
    return {"presets": presets, "custom": custom,
            "custom_limit": plan.custom_styles if plan.custom_styles is not None else "unlimited",
            "can_create_custom": plan.custom_styles is None or len(custom) < plan.custom_styles}


class CustomStyleIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    base: str = "dynamic"
    label: str = Field(min_length=1, max_length=40)
    voice: str = Field(min_length=10, max_length=800)
    rules: list[str] = Field(default_factory=list, max_length=8)
    filler: list[str] = Field(default_factory=list, max_length=40)
    accent: str | None = None


def _clean(body: CustomStyleIn) -> dict:
    if body.base not in engine.preset_names():
        raise HTTPException(422, f"Unknown base style {body.base!r}.")
    if body.accent and not HEX.fullmatch(body.accent):
        raise HTTPException(422, "accent must look like #a3ff12")
    rules = [engine.clean_text(r, 200) for r in body.rules if r.strip()]
    filler = [engine.clean_text(f, 40) for f in body.filler if f.strip()]
    data = {"name": engine.clean_text(body.name, 40), "base": body.base, "label": engine.clean_text(body.label, 40),
            "voice": engine.clean_text(body.voice, 800), "rules": rules, "filler": filler, "accent": body.accent}
    moderate_or_raise([data["name"], data["label"], data["voice"], *rules, " | ".join(filler)])
    return data


@router.post("/custom", status_code=201)
def create_custom(body: CustomStyleIn, user: sqlite3.Row = Depends(current_user)):
    plan = plans.for_user(user)
    if plan.custom_styles == 0:
        raise HTTPException(403, "Your own crowds need a pack of minutes.")
    ratelimit.hit("style_write_user", str(user["id"]))
    if not plan.allows_preset(body.base):
        raise HTTPException(403, "That crowd needs a pack of minutes.")
    data = _clean(body)
    with db.tx() as c:
        n = c.execute("SELECT COUNT(*) FROM custom_styles WHERE user_id=? AND deleted_at IS NULL",
                      (user["id"],)).fetchone()[0]
        if plan.custom_styles is not None and n >= plan.custom_styles:
            raise HTTPException(403, f"You can keep {plan.custom_styles} of your own crowds. Delete one to make another.")
        sid = c.execute(
            "INSERT INTO custom_styles(user_id, name, base, label, voice, rules_json, filler_json, accent, created_at,"
            " updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (user["id"], data["name"], data["base"], data["label"], data["voice"], json.dumps(data["rules"]),
             json.dumps(data["filler"]), data["accent"], now(), now())).lastrowid
        row = c.execute("SELECT * FROM custom_styles WHERE id=?", (sid,)).fetchone()
    return style_dict(row)


@router.get("/custom/{style_id}")
def read_custom(style_id: int, user: sqlite3.Row = Depends(current_user)):
    return style_dict(get_custom(user["id"], style_id))


@router.put("/custom/{style_id}")
def update_custom(style_id: int, body: CustomStyleIn, user: sqlite3.Row = Depends(current_user)):
    get_custom(user["id"], style_id)
    if plans.for_user(user).custom_styles == 0:
        raise HTTPException(403, "Your own crowds need a pack of minutes.")
    ratelimit.hit("style_write_user", str(user["id"]))
    data = _clean(body)
    with db.tx() as c:
        c.execute("UPDATE custom_styles SET name=?, base=?, label=?, voice=?, rules_json=?, filler_json=?, accent=?,"
                  " updated_at=? WHERE id=? AND user_id=?",
                  (data["name"], data["base"], data["label"], data["voice"], json.dumps(data["rules"]),
                   json.dumps(data["filler"]), data["accent"], now(), style_id, user["id"]))
    return style_dict(get_custom(user["id"], style_id))


@router.delete("/custom/{style_id}")
def delete_custom(style_id: int, user: sqlite3.Row = Depends(current_user)):
    get_custom(user["id"], style_id)
    db.run("UPDATE custom_styles SET deleted_at=? WHERE id=? AND user_id=?", (now(), style_id, user["id"]))
    return {"ok": True}
