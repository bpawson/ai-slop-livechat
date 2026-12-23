"""Real viewer messages: drop-page comments, teaser replies, and YouTube Premiere chat replays.

Untimed comments are matched to the moment they fit best (one cheap text-only call); timed ones (Premiere chat)
keep their own timestamps. Either way they land in the chat as kind "real" and get a ✓ badge.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from . import openai_api
from .analyze import mmss
from .generate import clean_text

MATCH_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["matches"],
    "properties": {"matches": {"type": "array", "items": {
        "type": "object", "additionalProperties": False, "required": ["comment", "moment"],
        "properties": {"comment": {"type": "integer"}, "moment": {"type": "integer"}}}}},
}

MATCH_SYSTEM = """Viewers left comments before seeing a video (on a teaser post or a comment page). Place each comment at the moment of the video where it would make the most sense as a live-chat message: a prediction that comes true, a reaction to a thing that happens, a question answered by a moment. Generic comments (greetings, "first", hype for the video, unrelated) get moment -1. Return every comment exactly once."""


def clean_name(s: str) -> str:
    """A display name safe to show in the overlay (<=22 chars, no spaces)."""
    s = re.sub(r"[^\w.\- ]", "", s or "").strip().replace(" ", "_")
    return s[:22] or "viewer"


def load(path: Path) -> list[dict]:
    """Accepts: our JSON list [{name, text, t?}], a yt-dlp *.live_chat.json replay, or 'name: text' lines."""
    raw = Path(path).read_text(encoding="utf-8")
    if path.name.endswith(".live_chat.json") or '"replayChatItemAction"' in raw[:5000]:
        return parse_youtube_replay(raw)
    try:
        data = json.loads(raw)
        items = data.get("comments", data) if isinstance(data, dict) else data
        return [{"name": clean_name(c.get("name", "")), "text": clean_text(c.get("text", "")),
                 **({"t": float(c["t"])} if c.get("t") is not None else {})}
                for c in items if clean_text(c.get("text", ""))]
    except json.JSONDecodeError:
        out = []
        for line in raw.splitlines():
            name, _, text = line.partition(":")
            if text.strip():
                out.append({"name": clean_name(name), "text": clean_text(text)})
        return out


def parse_youtube_replay(raw: str, offset: float = 0.0) -> list[dict]:
    """yt-dlp `--write-subs --sub-langs live_chat` output (one JSON action per line)."""
    out = []
    for line in raw.splitlines():
        try:
            d = json.loads(line)
        except json.JSONDecodeError:
            continue
        act = d.get("replayChatItemAction", {})
        t = int(act.get("videoOffsetTimeMsec", -1)) / 1000 + offset
        for a in act.get("actions", []):
            item = a.get("addChatItemAction", {}).get("item", {})
            r = item.get("liveChatTextMessageRenderer") or item.get("liveChatPaidMessageRenderer")
            if not r:
                continue
            parts = []
            for run in r.get("message", {}).get("runs", []):
                if "text" in run:
                    parts.append(run["text"])
                elif not run.get("emoji", {}).get("isCustomEmoji"):  # standard emoji: the id is the emoji
                    parts.append(run.get("emoji", {}).get("emojiId", ""))
            text = "".join(parts)
            text = clean_text(text)
            if text:
                out.append({"name": clean_name(r.get("authorName", {}).get("simpleText", "")), "text": text,
                            "t": max(0.0, t)})
    return out


def match(comments: list[dict], moments: list[dict], cfg: dict) -> list[dict]:
    """Give every untimed comment a moment index (or -1 = generic). Timed comments pass through."""
    todo = [c for c in comments if "t" not in c]
    if not todo:
        return comments
    listing = "\n".join(f"{i} [{mmss(m['t'])}] {m['event']}" + (f' | said: "{m["speech"][:80]}"' if m.get("speech") else "")
                        for i, m in enumerate(moments) if not m.get("static"))
    for start in range(0, len(todo), 60):
        batch = todo[start:start + 60]
        body = (f"Video moments:\n{listing}\n\nComments:\n"
                + "\n".join(f"{j}: {c['text']}" for j, c in enumerate(batch)))
        got = openai_api.chat_json(cfg["chat"]["model"], MATCH_SYSTEM, body, "matches", MATCH_SCHEMA, 0.2,
                                   ledger=cfg.get("_ledger"))["matches"]
        for mt in got:
            if 0 <= mt["comment"] < len(batch):
                batch[mt["comment"]]["moment"] = mt["moment"] if 0 <= mt["moment"] < len(moments) else -1
    return comments


def place(comments: list[dict], moments: list[dict], interval: float, rng) -> None:
    """Resolve each comment to an anchor time (stored as c['anchor']); timed comments are exact."""
    calm = [m for m in moments if m["hype"] <= 3] or moments
    for c in comments:
        if "t" in c:
            c["anchor"], c["exact"] = c["t"], True
        elif c.get("moment", -1) >= 0:
            c["anchor"] = moments[c["moment"]]["t"] - rng.random() * interval * 0.5
        else:  # generic ("first!", greetings, hype): mostly the opening, sometimes a quiet stretch
            c["anchor"] = rng.uniform(1, min(40, moments[-1]["t"])) if rng.random() < 0.75 else rng.choice(calm)["t"]


_name = clean_name  # backwards-compatible alias
