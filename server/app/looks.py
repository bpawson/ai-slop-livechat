"""Your saved chat looks (Make, step 3: Your looks), kept on the account so they follow you to every device.

A look is a name and the look settings it keeps. Signed out, the site keeps them in the browser instead; after
sign-in it offers those to the account once (POST /api/looks/import), so the same look is never kept twice.

Only the known look settings are kept, cleaned exactly like a watch page's (watch.clean_overlay: known keys,
clamped numbers, #rrggbb colours); the AI label's text and size are never a look's, and the label's own colours
only for an account whose plan may restyle the label (plan.label_restyle). Account deletion deletes them
(account.delete_account) and the data download includes them (account.build_export).
"""
from __future__ import annotations

import json
import re
import sqlite3

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from . import db, engine, plans, ratelimit
from .auth import current_user
from .watch import LABEL_COLOR_KEYS, clean_overlay

router = APIRouter(prefix="/api/looks", tags=["looks"])

ratelimit.LIMITS.update({"looks_write_user": (60, 3600)})  # save, delete, import

MAX_LOOKS = 12  # = MAX_LOOKS in site/src/tool/look-mine.js
NAME_MAX = 30
_SPACE = re.compile(r"\s+")


def clean_name(raw) -> str:
    name = engine.clean_text(_SPACE.sub(" ", raw if isinstance(raw, str) else ""), NAME_MAX).strip()
    if not name:
        raise HTTPException(422, "Give the look a name.")
    return name


def clean_look(raw, plan: plans.Plan) -> dict:
    """The look settings an account may keep: known keys only; the label's colours only when the plan allows."""
    o = clean_overlay(raw if raw is not None else {})
    if not plan.label_restyle:
        for k in LABEL_COLOR_KEYS:
            o.pop(k, None)
    return o


def _clock(at, t: int) -> int:
    """A saved time the browser sends (unix seconds): never in the future, never before 0."""
    return t if not isinstance(at, int) or isinstance(at, bool) else max(0, min(t, at))


def _rows(c: sqlite3.Connection, uid: int) -> list[sqlite3.Row]:
    return c.execute("SELECT * FROM looks WHERE user_id=? ORDER BY saved_at DESC, id DESC", (uid,)).fetchall()


def _out(rows: list[sqlite3.Row], plan: plans.Plan) -> list[dict]:
    out = []
    for r in rows:
        try:
            o = json.loads(r["overlay_json"])
        except ValueError:
            o = {}
        if not plan.label_restyle:  # kept, but only drawn while the plan allows it (the plan may have lapsed)
            o = {k: v for k, v in o.items() if k not in LABEL_COLOR_KEYS}
        out.append({"name": r["name"], "o": o, "at": r["saved_at"]})
    return out


def listing(user: sqlite3.Row) -> dict:
    with db.read() as c:
        rows = _rows(c, user["id"])
    return {"looks": _out(rows, plans.for_user(user)), "max": MAX_LOOKS}


def export_rows(c: sqlite3.Connection, uid: int) -> list[dict]:
    """For the data download: every look as kept."""
    return [{"name": r["name"], "look": json.loads(r["overlay_json"] or "{}"), "saved_at": r["saved_at"]}
            for r in _rows(c, uid)]


@router.get("")
def list_looks(user: sqlite3.Row = Depends(current_user)):
    return listing(user)


class LookIn(BaseModel):
    o: dict
    at: int | None = None


@router.put("/{name:path}")
def save_look(name: str, body: LookIn, user: sqlite3.Row = Depends(current_user)):
    """Saves a look by name: a name already there (case aside) is replaced; the newest first, and with
    MAX_LOOKS already kept the oldest makes room (as in the browser). -> the list, and which one made room."""
    ratelimit.hit("looks_write_user", str(user["id"]))
    plan, uid, t = plans.for_user(user), user["id"], db.now()
    n = clean_name(name)
    o = json.dumps(clean_look(body.o, plan), sort_keys=True)
    dropped = None
    with db.tx() as c:
        had = c.execute("SELECT id FROM looks WHERE user_id=? AND name_key=?", (uid, n.lower())).fetchone()
        if had:
            c.execute("UPDATE looks SET name=?, overlay_json=?, saved_at=? WHERE id=?", (n, o, _clock(body.at, t), had["id"]))
        else:
            c.execute("INSERT INTO looks(user_id, name, name_key, overlay_json, saved_at) VALUES(?,?,?,?,?)",
                      (uid, n, n.lower(), o, _clock(body.at, t)))
            for r in _rows(c, uid)[MAX_LOOKS:]:
                dropped = r["name"]
                c.execute("DELETE FROM looks WHERE id=?", (r["id"],))
        rows = _rows(c, uid)
    return {"looks": _out(rows, plan), "max": MAX_LOOKS, "saved": n, "replaced": bool(had), "dropped": dropped}


@router.delete("/{name:path}")
def delete_look(name: str, user: sqlite3.Row = Depends(current_user)):
    ratelimit.hit("looks_write_user", str(user["id"]))
    key = _SPACE.sub(" ", name).strip().lower()
    with db.tx() as c:
        if not c.execute("DELETE FROM looks WHERE user_id=? AND name_key=?", (user["id"], key)).rowcount:
            raise HTTPException(404, "That look isn't on your account.")
        rows = _rows(c, user["id"])
    return {"looks": _out(rows, plans.for_user(user)), "max": MAX_LOOKS}


class ImportIn(BaseModel):
    looks: list[dict] = Field(max_length=MAX_LOOKS)


def _free_name(name: str, taken: set[str]) -> str:
    """name, or "name 2", "name 3"... when the account already has a different look by that name."""
    if name.lower() not in taken:
        return name
    for i in range(2, MAX_LOOKS + 2):
        cand = f"{name[:NAME_MAX - len(str(i)) - 1].rstrip()} {i}"
        if cand.lower() not in taken:
            return cand
    raise HTTPException(409, "Too many looks with that name.")


@router.post("/import")
def import_looks(body: ImportIn, user: sqlite3.Row = Depends(current_user)):
    """The browser's looks, offered once after sign-in. A look the account already has (the same settings) is
    skipped; a different look under a name that's taken gets a number after its name; none is ever pushed out,
    so once the account holds MAX_LOOKS the rest stay in the browser. -> the list, and what happened to each
    (results[i]: "added", "same" or "no_room", in the order sent)."""
    ratelimit.hit("looks_write_user", str(user["id"]))
    plan, uid, t = plans.for_user(user), user["id"], db.now()
    added, results = [], []
    with db.tx() as c:
        rows = _rows(c, uid)
        have = {r["overlay_json"] for r in rows}
        taken = {r["name_key"] for r in rows}
        for raw in body.looks:
            if not isinstance(raw, dict):
                raise HTTPException(422, "Each look needs a name and its settings.")
            n, o = clean_name(raw.get("name")), json.dumps(clean_look(raw.get("o"), plan), sort_keys=True)
            if o in have or len(taken) >= MAX_LOOKS:
                results.append("same" if o in have else "no_room")
                continue
            n = _free_name(n, taken)
            c.execute("INSERT INTO looks(user_id, name, name_key, overlay_json, saved_at) VALUES(?,?,?,?,?)",
                      (uid, n, n.lower(), o, _clock(raw.get("at"), t)))
            have.add(o)
            taken.add(n.lower())
            added.append(n)
            results.append("added")
        rows = _rows(c, uid)
    return {"looks": _out(rows, plan), "max": MAX_LOOKS, "added": added, "results": results}
