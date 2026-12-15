#!/usr/bin/env python3
"""A fake OpenAI API for load and fault testing. Stdlib only, localhost only, costs nothing.

    python server/scripts/fake_openai.py --port 18741                    # healthy, realistic latency
    python server/scripts/fake_openai.py --port 18741 --rate429 0.3      # a new account on a low usage tier
    python server/scripts/fake_openai.py --port 18741 --latency-scale 0  # instant answers (smoke tests)

Point the server at it with OPENAI_BASE_URL=http://127.0.0.1:18741/v1 and any dummy OPENAI_API_KEY.

What it answers (shapes as the real API, only the fields slopchat/openai_api.py reads plus a few for realism):
  POST /v1/chat/completions      json_schema response_format -> message.content is JSON that is VALID for the
                                 request's schema. The engine's own schemas (moments, story, show, show_cast,
                                 chat, matches) get plausible content built from the prompt: real moment numbers,
                                 log times, crowd names, quotes copied from the transcript... so every normaliser
                                 keeps it and the whole pipeline produces a real chat. Any other schema gets
                                 generic schema-valid values. usage tokens are filled in, so the Ledger counts cost.
  POST /v1/audio/transcriptions  verbose_json: language + segments spread over the uploaded audio's duration
  POST /v1/moderations           {"results": [{"flagged": false}, ...]} (texts containing "FLAGME" are flagged)
  GET  /v1/models                a model list (what preflight.py reads)

Faults (CLI flags, or POST /_fake/faults with a JSON object at runtime; probabilities are per request):
  latency_scale   x the realistic latency model (vision ~8 s, writer ~10 s, showrunner ~12 s, whisper ~3 s + 0.03
                  s per audio second, moderation ~0.4 s; lognormal spread). 0 = instant.
  rate429         429 rate_limit_exceeded with retry-after / retry-after-ms / x-ratelimit-* headers
  retry_after_s   the value those headers carry (default 1)
  inflight_cap    per model: a request arriving while this many are already in flight gets a 429 (0 = off). This
                  is how a real low tier behaves, and what the shared AIMD limiter must converge to.
  quota           429 insufficient_quota (no credit left; waiting doesn't help)
  err500, err503  plain server errors
  outage          true = every request answers 503 (flip it on/off at runtime for an outage window)
  slow, slow_s    answer only after slow_s seconds (past the client's timeout, if it is set lower)
  drop            close the connection without any response (RemoteDisconnected on the client)
  truncate        send the headers and half the body, then close (IncompleteRead on the client)
  bad_json        HTTP 200 whose message.content is not valid JSON (a model that broke format)
  refuse          HTTP 200 with message.refusal set
  unavailable     model ids that answer 404 model_not_found (drives the engine's model fallback chains)
  endpoints       which endpoints faults apply to (default: chat, transcribe, moderation)
  script          deterministic faults for the NEXT requests, in order: e.g. ["drop", "truncate", "ok", "err503"]
                  (names: outage err500 err503 rate429 quota auth drop garbage truncate bad_json refuse slow ok;
                  truncate / bad_json / refuse apply to chat completions); tests use this
  garbage         HTTP 200 whose body is an HTML error page, not JSON (what a misbehaving proxy sends)

Control (for the load driver): GET /_fake/health, GET /_fake/stats, POST /_fake/faults, POST /_fake/reset.
"""
from __future__ import annotations

import argparse
import json
import math
import random
import re
import subprocess
import sys
import tempfile
import threading
import time
from collections import defaultdict
from dataclasses import asdict, dataclass, field, fields
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# ---------- fault configuration ----------


@dataclass
class Faults:
    latency_scale: float = 1.0
    rate429: float = 0.0
    retry_after_s: float = 1.0
    inflight_cap: int = 0
    quota: float = 0.0
    err500: float = 0.0
    err503: float = 0.0
    outage: bool = False
    slow: float = 0.0
    slow_s: float = 30.0
    drop: float = 0.0
    garbage: float = 0.0
    truncate: float = 0.0
    bad_json: float = 0.0
    refuse: float = 0.0
    unavailable: list = field(default_factory=list)
    endpoints: list = field(default_factory=lambda: ["chat", "transcribe", "moderation"])
    script: list = field(default_factory=list)
    seed: int = 0

    def update(self, raw: dict) -> None:
        names = {f.name: f for f in fields(self)}
        for k, v in (raw or {}).items():
            if k not in names:
                raise ValueError(f"unknown fault {k!r}")
            cur = getattr(self, k)
            if isinstance(cur, bool):
                v = v if isinstance(v, bool) else str(v).lower() in ("1", "true", "yes", "on")
            elif isinstance(cur, int):
                v = int(v)
            elif isinstance(cur, float):
                v = float(v)
            elif isinstance(cur, list):
                v = [x for x in (v if isinstance(v, list) else str(v).split(",")) if str(x).strip()]
            setattr(self, k, v)


# ---------- realistic content ----------

GAME_EVENTS = [
    "The player sprints across an open field toward a ruined farmhouse.",
    "The player loots a chest and finds a purple rifle.",
    "The player trades shots with an enemy behind a rock.",
    "The player builds a quick wall while taking fire from the hill.",
    "The player drops from the battle bus onto a rooftop.",
    "The player misses three shots in a row at close range.",
    "The player heals behind a tree with 34 health left.",
    "The player jumps off a cliff and lands in water.",
    "The player opens the inventory menu and swaps weapons.",
    "The player rotates toward the circle as the storm closes in.",
    "The player gets knocked by a sniper from far away.",
    "The player wins a close fight next to a gas station.",
    "The player stands still in a bush watching another squad.",
    "The player drives a car into a fence and gets out.",
    "The player pushes up a staircase and takes the high ground.",
]
ONSCREEN = ["", "", "", "", "Players left: 37", "ELIMINATED Rival_42", "Storm closing in 0:45", "Victory Royale",
            "Players left: 12", "You placed #3", "Reloading", "Squad wiped"]
HOOKS = ["the purple rifle", "34 health", "that tree", "the gas station", "the battle bus", "the bush camper",
         "three missed shots", "the high ground", "the car crash", "the sniper", "the storm", "the farmhouse"]
SPEECH = [
    "Okay chat, we are landing at the farmhouse.", "Oh my god, did you see that?", "I got them, I got them!",
    "Chat, should I push this guy or wait?", "No no no no, why would you do that.", "This rifle is actually insane.",
    "Let me heal real quick.", "What do you guys think, rotate left or right?", "That was so close.",
    "I am never landing here again.", "Wait, where is he shooting from?", "We take those.", "Okay, focus up.",
    "Bro is camping in a bush.", "Is that a sniper? That is a sniper.", "Let's go, top ten!",
]
TINY = ["W", "L", "174??", "nah 💀", "bro folded", "the tree won", "no shot", "LMAO", "clean", "huh", "sheesh",
        "ratio", "GG", "inting", "cooked", "who taught them", "real", "sus", "WHAT", "lol", "ez", "oof"]
SUBJECTS = ["bro", "the streamer", "this guy", "our hero", "chat", "that enemy", "the bush camper", "the sniper"]
VERBS = ["really just", "actually", "somehow", "lowkey", "definitely", "for sure", "just", "straight up"]
ACTIONS = ["missed every shot", "built a wall of shame", "healed mid fight", "found the worst gun", "ran into storm",
           "ignored the high ground", "trusted the tree", "lost to a car", "peeked the same angle", "panicked again",
           "aimed at the sky", "looted for an hour", "forgot to reload", "got outplayed by a bush"]
ENDINGS = ["no way", "I cannot", "send help", "classic", "every time", "again", "historic", "certified moment",
           "write that down", "clip it", "unreal", "insane", "my eyes", "tragic"]
EMOJI = ["💀", "😭", "🔥", "😂", "👀", ""]
NICKS = ["captain bush", "the tree whisperer", "storm enjoyer", "lord of misses", "rifle goblin"]


def _words_line(rng: random.Random, lo: int, hi: int) -> str:
    """A chat line of lo..hi words built from varied pieces (no two lines alike)."""
    n = rng.randint(lo, hi)
    parts = (f"{rng.choice(SUBJECTS)} {rng.choice(VERBS)} {rng.choice(ACTIONS)} {rng.choice(ENDINGS)} "
             f"{rng.choice(SUBJECTS)} {rng.choice(ACTIONS)} {rng.choice(ENDINGS)}").split()
    words = parts[:n] if len(parts) >= n else parts + [rng.choice(ENDINGS)] * (n - len(parts))
    line = " ".join(words)
    if rng.random() < 0.3:
        line += f" {rng.randint(2, 99)}"
    e = rng.choice(EMOJI)
    return (line + (" " + e if e else "")).strip()


def _text_parts(content) -> tuple[str, int]:
    """(all text, number of images) of a chat message's content (a string or a list of parts)."""
    if isinstance(content, str):
        return content, 0
    texts, images = [], 0
    for p in content or []:
        if isinstance(p, dict):
            if p.get("type") == "text":
                texts.append(str(p.get("text", "")))
            elif p.get("type") == "image_url":
                images += 1
    return "\n".join(texts), images


def _crowd(text: str, header: str) -> list[str]:
    """Names listed under `header` as 'name - persona' lines."""
    i = text.find(header)
    if i < 0:
        return []
    out = []
    for line in text[i + len(header):].splitlines()[1:]:
        if not line.strip():
            if out:
                break
            continue
        if " - " not in line:
            break
        out.append(line.split(" - ", 1)[0].strip())
    return out


def gen_moments(text: str, rng: random.Random) -> dict:
    ids = [int(x) for x in re.findall(r"Moment (\d+):", text)] or [1]
    out = []
    for i in ids:
        kind = rng.random()
        events = []
        onscreen = rng.choice(ONSCREEN)
        if kind < 0.12:
            events = [{"type": "elimination", "detail": "eliminates a rival"}]
            onscreen = "ELIMINATED Rival_%d" % rng.randint(1, 99)
        elif kind < 0.2:
            events = [{"type": rng.choice(["fail", "funny", "loot", "clutch"]), "detail": rng.choice(HOOKS)}]
        hype = rng.randint(5, 9) if events else rng.randint(1, 6)
        out.append({"i": i, "onscreen_text": onscreen[:80], "event": rng.choice(GAME_EVENTS), "events": events,
                    "hype": hype, "mood": rng.choice(["hype", "fail", "funny", "tense", "chill"]),
                    "hooks": rng.sample(HOOKS, rng.randint(1, 3))})
    return {"moments": out}


def gen_story(text: str, rng: random.Random) -> dict:
    times = [float(x) for x in re.findall(r"^t=([\d.]+)", text, re.M)] or [2.0, 10.0]
    said = re.findall(r'said: "([^"]+)"', text)
    tmax = max(times)
    n_acts = 3
    acts = [{"t0": round(tmax * k / n_acts, 2), "t1": round(tmax * (k + 1) / n_acts, 2),
             "label": ["the drop", "the mid game", "the final circle"][k]} for k in range(n_acts)]
    pick = lambda k: sorted(rng.sample(times, min(k, len(times))))  # noqa: E731
    quotes, asks = [], []
    for line in said:
        for sent in re.split(r"(?<=[.!?])\s+", line):
            if sent.endswith("?") and len(asks) < 4:
                asks.append({"t": rng.choice(times), "text": sent})
            elif len(sent.split()) >= 3 and len(quotes) < 4:
                quotes.append({"t": rng.choice(times), "text": sent})
    return {"summary": "A chaotic battle royale run full of missed shots, bush campers and one clutch fight.",
            "acts": acts, "peaks": pick(4),
            "motifs": [{"label": "the missed shots", "times": pick(3), "note": "chat keeps count of every miss"},
                       {"label": "the bush camper", "times": pick(2), "note": "a recurring sneaky enemy"}],
            "callbacks": [{"t": t, "hook": f"remember {rng.choice(HOOKS)}"} for t in pick(3)],
            "quotes": quotes, "asks": asks}


def _log_indices(text: str) -> list[int]:
    return [int(x) for x in re.findall(r"^(\d+) \d+:\d\d(?::\d\d)? h\d+", text, re.M)]


def gen_show(text: str, system: str, keys: list[str], rng: random.Random) -> dict:
    idx = _log_indices(text)
    last = int((re.search(r"\(0-(\d+)\)", system) or [None, max(idx or [10])])[1])
    idx = idx or list(range(last + 1))
    spread = lambda k: sorted(set(idx[int(j * (len(idx) - 1) / max(1, k - 1))] for j in range(k)))  # noqa: E731
    later = lambda m: next((i for i in idx if i >= m + 4), -1)  # noqa: E731
    out: dict = {}
    if "premise" in keys:
        out["premise"] = "a streamer who trusts every bush and misses every important shot"
    if "nicknames" in keys:
        out["nicknames"] = rng.sample(NICKS, 3)
    if "lore" in keys:
        out["lore"] = [{"m": m, "tag": h} for m, h in zip(spread(5), rng.sample(HOOKS, 5))]
    if "bits" in keys:
        bits = []
        for b in range(3):
            beats = spread(4)
            bits.append({"name": ["the miss counter", "bush watch", "tree loyalty"][b],
                         "beats": [{"m": m, "do": f"count it again: miss number {k + 1}"} for k, m in enumerate(beats)]})
        out["bits"] = bits
    if "copypasta" in keys:
        m0 = idx[len(idx) // 4]
        out["copypasta"] = {"m": m0, "text": "I have watched this streamer miss 47 shots and I would watch 47 more",
                            "mutations": [{"m": later(m0) if later(m0) >= 0 else idx[-1],
                                           "text": "I have watched this streamer trust 12 bushes and I would trust 12 more"}]}
    if "polls" in keys:
        out["polls"] = [{"m": m, "ask": "odds they win this fight?", "resolve": later(m), "outcome": "they won it"}
                        for m in spread(2)]
    if "others" in keys:
        out["others"] = []
    if "cast" in keys:
        names = _crowd(text, "Crowd (most active first):")
        n = int((re.search(r"cast: (\d+) regulars", system) or [None, "6"])[1])
        cast = []
        for k, u in enumerate(names[:n]):
            m = idx[(k * 3) % len(idx)]
            cast.append({"user": u, "stance": rng.choice(["believer", "doubter", "backseater", "lore keeper"]),
                         "catchphrase": rng.choice(["skill issue fr", "trust the bush", "aim assist off", "we ball"]),
                         "pal": names[(k + 1) % len(names)] if len(names) > 1 else "",
                         "pal_type": rng.choice(["rival", "bestie"]),
                         "bet": {"m": m, "text": "no shot they hit a single bullet here", "resolve": later(m),
                                 "right": rng.random() < 0.5},
                         "turn": {"m": -1, "to": ""}})
        out["cast"] = cast
    return out


_SHAPES = {"tiny": (1, 3), "short": (4, 7), "longer": (8, 13), "reply": (3, 8)}


def gen_chat(text: str, system: str, rng: random.Random) -> dict:
    names = _crowd(system, "Crowd (user - persona):") or ["viewer1", "viewer2", "viewer3"]
    bursts = []
    for block in re.split(r"\n(?=moment \d+ at )", text):
        mm = re.match(r"moment (\d+) at ", block)
        if not mm:
            continue
        want = re.search(r"-> write exactly (\d+) messages: (.*)", block)
        n = int(want.group(1)) if want else 2
        shapes: list[str] = []
        if want:
            for cnt, shape in re.findall(r"(\d+) (tiny|short|longer|reply)", want.group(2)):
                shapes += [shape] * int(cnt)
        shapes = (shapes + ["tiny"] * n)[:n]
        beats = [int(b) for b in re.findall(r">> \[(\d+)\]", block)]
        msgs, prev = [], None
        for j, shape in enumerate(shapes):
            lo, hi = _SHAPES[shape]
            line = rng.choice(TINY) if shape == "tiny" else _words_line(rng, lo, hi)
            user = rng.choice([u for u in names if u != prev] or names)
            reply = prev if shape == "reply" and prev else ""
            msgs.append({"user": user, "beat": beats[j] if j < len(beats) else 0, "shape": shape, "text": line,
                         "about": rng.choice(["screen", "screen", "speech", "tangent"]), "reply_to": reply,
                         "tag": rng.choice(["", "", "", "punchline", "callback", "prediction"])})
            prev = user
        bursts.append({"moment": int(mm.group(1)), "messages": msgs})
    return {"bursts": bursts}


def gen_matches(text: str, rng: random.Random) -> dict:
    tail = text.split("Comments:\n", 1)[1] if "Comments:\n" in text else ""
    n = len([ln for ln in tail.splitlines() if ln.strip()])
    idx = [int(x) for x in re.findall(r"^(\d+) ", text, re.M)] or [0]
    return {"matches": [{"comment": j, "moment": rng.choice(idx + [-1])} for j in range(n)]}


def gen_generic(schema: dict, rng: random.Random, name: str = "", depth: int = 0):
    """Schema-valid filler for a schema this fake doesn't know (structured outputs: every property required)."""
    t = schema.get("type")
    if isinstance(t, list):
        t = next((x for x in t if x != "null"), "null")
    if "enum" in schema:
        return rng.choice(schema["enum"])
    if "anyOf" in schema:
        return gen_generic(schema["anyOf"][0], rng, name, depth)
    if t == "object":
        return {k: gen_generic(v, rng, k, depth + 1) for k, v in (schema.get("properties") or {}).items()}
    if t == "array":
        return [gen_generic(schema.get("items") or {}, rng, name, depth + 1) for _ in range(rng.randint(1, 3))]
    if t == "string":
        return _words_line(rng, 2, 6)
    if t == "integer":
        return rng.randint(0, 5)
    if t == "number":
        return round(rng.uniform(0, 10), 2)
    if t == "boolean":
        return rng.random() < 0.5
    return None


def generate_content(name: str, schema: dict, system: str, content, rng: random.Random) -> dict:
    text, _ = _text_parts(content)
    if name == "moments":
        return gen_moments(text, rng)
    if name == "story":
        return gen_story(text, rng)
    if name in ("show", "show_cast"):
        keys = list((schema.get("properties") or {}).keys())
        out = gen_show(text, system, keys, rng)
        for k in keys:  # anything gen_show doesn't know (e.g. "pools" for non-English chat): generic but valid
            if k not in out:
                out[k] = gen_generic(schema["properties"][k], rng, k)
        return out
    if name == "chat":
        return gen_chat(text, system, rng)
    if name == "matches":
        return gen_matches(text, rng)
    return gen_generic(schema, rng)


def validate(schema: dict, value, path: str = "$") -> list[str]:
    """Strict-mode JSON schema check (the subset structured outputs uses). [] = valid."""
    errs: list[str] = []
    t = schema.get("type")
    if "enum" in schema and value not in schema["enum"]:
        return [f"{path}: {value!r} not in enum"]
    if t == "object":
        if not isinstance(value, dict):
            return [f"{path}: not an object"]
        props = schema.get("properties") or {}
        for k in schema.get("required", []):
            if k not in value:
                errs.append(f"{path}.{k}: missing")
        if schema.get("additionalProperties") is False:
            errs += [f"{path}.{k}: not allowed" for k in value if k not in props]
        for k, v in value.items():
            if k in props:
                errs += validate(props[k], v, f"{path}.{k}")
    elif t == "array":
        if not isinstance(value, list):
            return [f"{path}: not an array"]
        for i, v in enumerate(value):
            errs += validate(schema.get("items") or {}, v, f"{path}[{i}]")
    elif t == "string" and not isinstance(value, str):
        errs.append(f"{path}: not a string")
    elif t == "integer" and (not isinstance(value, int) or isinstance(value, bool)):
        errs.append(f"{path}: not an integer")
    elif t == "number" and (not isinstance(value, (int, float)) or isinstance(value, bool)):
        errs.append(f"{path}: not a number")
    elif t == "boolean" and not isinstance(value, bool):
        errs.append(f"{path}: not a boolean")
    return errs


def transcript(duration: float, rng: random.Random) -> dict:
    segs, t, k = [], 0.5, 0
    while t < duration - 1.0:
        text = rng.choice(SPEECH)
        end = min(duration - 0.2, t + 1.2 + 0.25 * len(text.split()))
        segs.append({"id": k, "seek": int(t * 100), "start": round(t, 2), "end": round(end, 2), "text": " " + text,
                     "tokens": [], "temperature": 0.0, "avg_logprob": -0.25, "compression_ratio": 1.3,
                     "no_speech_prob": 0.02})
        t = end + rng.uniform(1.5, 6.0)
        k += 1
    return {"task": "transcribe", "language": "english", "duration": round(duration, 2),
            "text": " ".join(s["text"].strip() for s in segs), "segments": segs}


def audio_duration(data: bytes, suffix: str) -> float:
    """Duration of an uploaded audio file (ffprobe on a temp copy); 60 s if it can't be read."""
    try:
        with tempfile.NamedTemporaryFile(suffix=suffix) as f:
            f.write(data)
            f.flush()
            out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of",
                                  "default=nw=1:nk=1", f.name], capture_output=True, text=True, timeout=20)
        return max(0.5, float(out.stdout.strip()))
    except (ValueError, OSError, subprocess.SubprocessError):
        return 60.0


def multipart_fields(body: bytes, ctype: str) -> tuple[dict, bytes, str]:
    """(form fields, file bytes, file suffix) from the engine's hand-built multipart body."""
    m = re.search(r"boundary=([^;]+)", ctype or "")
    if not m:
        return {}, b"", ""
    boundary = ("--" + m.group(1).strip('"')).encode()
    out, data, suffix = {}, b"", ""
    for part in body.split(boundary):
        head, _, rest = part.partition(b"\r\n\r\n")
        if not rest:
            continue
        rest = rest[:-2] if rest.endswith(b"\r\n") else rest
        nm = re.search(rb'name="([^"]+)"', head)
        fn = re.search(rb'filename="([^"]+)"', head)
        if fn:
            data, suffix = rest, "." + fn.group(1).decode(errors="replace").rsplit(".", 1)[-1]
        elif nm:
            out[nm.group(1).decode()] = rest.decode(errors="replace")
    return out, data, suffix


# ---------- the server ----------

MODELS = ["gpt-4.1", "gpt-4.1-mini", "gpt-4.1-nano", "gpt-4o", "gpt-4o-mini", "gpt-5-mini", "gpt-5-nano",
          "gpt-5.4-mini", "gpt-5.4-nano", "whisper-1", "gpt-4o-mini-transcribe", "omni-moderation-latest"]
BASE_LATENCY = {"vision": 8.0, "writer": 10.0, "showrunner": 12.0, "story": 4.0, "matches": 3.0, "other": 3.0,
                "moderation": 0.4}


class State:
    def __init__(self, faults: Faults):
        self.faults = faults
        self.lock = threading.Lock()
        self.rng = random.Random(faults.seed or None)
        self.reset()

    def reset(self) -> None:
        with self.lock:
            self.started = time.time()
            self.requests: dict = defaultdict(int)       # endpoint -> n
            self.by_model: dict = defaultdict(int)       # model -> n
            self.status: dict = defaultdict(int)         # "endpoint status" -> n
            self.faults_hit: dict = defaultdict(int)     # fault name -> n
            self.inflight: dict = defaultdict(int)       # model -> now
            self.peak: dict = defaultdict(int)           # model -> most at once
            self.timeline: list = []                     # [t, {model: inflight}] every 0.5 s
            self.tokens = {"prompt": 0, "completion": 0}
            self.tokens_by_model: dict = defaultdict(lambda: [0, 0])  # model -> [prompt, completion] (billed)
            self.audio_s = 0.0
            self.audio_by_model: dict = defaultdict(float)
            self.invalid: list = []                      # schema self-check failures (should stay empty)

    def roll(self, p: float) -> bool:
        if p <= 0:
            return False
        with self.lock:
            return self.rng.random() < p

    def latency(self, kind: str, extra: float = 0.0) -> float:
        scale = self.faults.latency_scale
        if scale <= 0:
            return 0.0
        with self.lock:
            noise = math.exp(self.rng.gauss(0, 0.35))
        return (BASE_LATENCY.get(kind, 3.0) + extra) * noise * scale

    def stats(self) -> dict:
        with self.lock:
            return {"uptime_s": round(time.time() - self.started, 1), "requests": dict(self.requests),
                    "by_model": dict(self.by_model), "status": dict(self.status), "faults_hit": dict(self.faults_hit),
                    "inflight": dict(self.inflight), "peak_inflight": dict(self.peak), "tokens": dict(self.tokens),
                    "audio_s": round(self.audio_s, 1), "invalid": self.invalid[:20],
                    "tokens_by_model": {m: list(v) for m, v in self.tokens_by_model.items()},
                    "audio_by_model": {m: round(v, 2) for m, v in self.audio_by_model.items()},
                    "timeline": self.timeline[-2400:], "faults": asdict(self.faults)}


def make_handler(st: State):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.0"
        server_version = "FakeOpenAI/1.0"

        def log_message(self, fmt, *args):  # quiet: the driver reads /_fake/stats
            pass

        # -- plumbing --
        def _send(self, code: int, payload, headers: dict | None = None) -> None:
            body = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
            try:
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                for k, v in (headers or {}).items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):  # the client gave up (its timeout): fine
                pass

        def _error(self, code: int, etype: str, ecode: str | None, msg: str, headers: dict | None = None) -> None:
            self._send(code, {"error": {"message": msg, "type": etype, "param": None, "code": ecode}}, headers)

        def _body(self) -> bytes:
            n = int(self.headers.get("Content-Length") or 0)
            return self.rfile.read(n) if n else b""

        def _count(self, endpoint: str, code: int) -> None:
            with st.lock:
                st.status[f"{endpoint} {code}"] += 1

        # -- control --
        def do_GET(self):
            if self.path == "/_fake/health":
                return self._send(200, {"ok": True})
            if self.path == "/_fake/stats":
                return self._send(200, st.stats())
            if self.path.rstrip("/") == "/v1/models":
                with st.lock:
                    st.requests["models"] += 1
                return self._send(200, {"object": "list", "data": [
                    {"id": m, "object": "model", "created": 1700000000, "owned_by": "system"} for m in MODELS]})
            self._send(404, {"error": {"message": "not found", "type": "invalid_request_error", "code": None}})

        def do_POST(self):
            if self.path == "/_fake/faults":
                try:
                    st.faults.update(json.loads(self._body() or b"{}"))
                except (ValueError, TypeError) as e:
                    return self._send(400, {"error": str(e)})
                return self._send(200, asdict(st.faults))
            if self.path == "/_fake/reset":
                self._body()
                st.reset()
                return self._send(200, {"ok": True})
            path = self.path.split("?", 1)[0].rstrip("/")
            endpoint = {"/v1/chat/completions": "chat", "/v1/audio/transcriptions": "transcribe",
                        "/v1/moderations": "moderation"}.get(path)
            if endpoint is None:
                self._body()
                return self._send(404, {"error": {"message": f"unknown path {path}", "type": "invalid_request_error",
                                                  "code": None}})
            body = self._body()
            if not (self.headers.get("Authorization") or "").startswith("Bearer "):
                return self._error(401, "invalid_request_error", "invalid_api_key", "No API key provided.")
            ctype = self.headers.get("Content-Type", "")
            if endpoint == "transcribe":
                form, audio, suffix = multipart_fields(body, ctype)
                req, model = None, form.get("model", "whisper-1")
            else:
                try:
                    req = json.loads(body or b"{}")
                except ValueError:
                    return self._error(400, "invalid_request_error", None, "We could not parse the JSON body.")
                model = str(req.get("model") or "")
                form, audio, suffix = {}, b"", ""
            with st.lock:
                st.requests[endpoint] += 1
                st.by_model[model] += 1
                st.inflight[model] += 1
                st.peak[model] = max(st.peak[model], st.inflight[model])
                over_cap = bool(st.faults.inflight_cap) and st.inflight[model] > st.faults.inflight_cap
            try:
                self._serve(endpoint, model, req, form, audio, suffix, over_cap)
            finally:
                with st.lock:
                    st.inflight[model] -= 1

        def _fault(self, endpoint: str, model: str, over_cap: bool) -> bool:
            """Inject at most one fault. True = a response was already sent (or the connection dropped)."""
            f = st.faults
            if endpoint not in f.endpoints:
                return False
            self.scripted = None
            with st.lock:
                if f.script:
                    self.scripted = str(f.script.pop(0))
            sc = self.scripted
            forced = lambda name, p: sc == name or (sc is None and st.roll(p))  # noqa: E731

            def hit(name: str) -> None:
                with st.lock:
                    st.faults_hit[name] += 1
            if f.outage or sc == "outage":
                hit("outage")
                self._count(endpoint, 503)
                self._error(503, "server_error", None, "The server is overloaded or not ready yet.")
                return True
            if sc == "auth":
                hit("auth")
                self._count(endpoint, 401)
                self._error(401, "invalid_request_error", "invalid_api_key", "Incorrect API key provided.")
                return True
            if model in f.unavailable:
                hit("model_not_found")
                self._count(endpoint, 404)
                self._error(404, "invalid_request_error", "model_not_found",
                            f"The model `{model}` does not exist or you do not have access to it.")
                return True
            if forced("quota", f.quota):
                hit("insufficient_quota")
                self._count(endpoint, 429)
                self._error(429, "insufficient_quota", "insufficient_quota",
                            "You exceeded your current quota, please check your plan and billing details.")
                return True
            if over_cap or forced("rate429", f.rate429):
                hit("rate429_cap" if over_cap else "rate429")
                self._count(endpoint, 429)
                ra = f.retry_after_s
                self._error(429, "requests", "rate_limit_exceeded",
                            f"Rate limit reached for {model} on requests per min (RPM). Please try again in "
                            f"{ra:g}s.", headers={
                                "retry-after": f"{max(1, round(ra))}", "retry-after-ms": f"{int(ra * 1000)}",
                                "x-ratelimit-limit-requests": "500", "x-ratelimit-remaining-requests": "0",
                                "x-ratelimit-reset-requests": f"{ra:g}s", "x-ratelimit-limit-tokens": "200000",
                                "x-ratelimit-remaining-tokens": "150000", "x-ratelimit-reset-tokens": "6ms"})
                return True
            for name, code in (("err500", 500), ("err503", 503)):
                if forced(name, getattr(f, name)):
                    hit(name)
                    self._count(endpoint, code)
                    self._error(code, "server_error", None, "The server had an error while processing your request.")
                    return True
            if forced("drop", f.drop):
                hit("drop")
                self._count(endpoint, 0)
                self.close_connection = True
                try:
                    self.connection.shutdown(2)
                except OSError:
                    pass
                return True
            if forced("garbage", f.garbage):
                hit("garbage")
                self._count(endpoint, 200)
                self._send(200, b"<html><body><h1>502 Bad Gateway</h1></body></html>",
                           {"X-Fake": "garbage"})
                return True
            if forced("slow", f.slow):
                hit("slow")
                time.sleep(f.slow_s)
            return False

        def _serve(self, endpoint, model, req, form, audio, suffix, over_cap) -> None:
            if self._fault(endpoint, model, over_cap):
                return
            f = st.faults
            if endpoint == "moderation":
                inp = req.get("input")
                texts = inp if isinstance(inp, list) else [inp]
                time.sleep(st.latency("moderation"))
                self._count(endpoint, 200)
                return self._send(200, {"id": "modr-fake", "model": model, "results": [
                    {"flagged": "FLAGME" in str(t), "categories": {}, "category_scores": {}} for t in texts]})
            if endpoint == "transcribe":
                dur = audio_duration(audio, suffix or ".webm")
                with st.lock:
                    st.audio_s += dur
                    st.audio_by_model[model] += dur
                    rng = random.Random(st.rng.random())
                time.sleep(st.latency("other", extra=max(0.0, 0.03 * dur - 3.0)) if f.latency_scale else 0)
                self._count(endpoint, 200)
                return self._send(200, transcript(dur, rng))
            # chat completions
            rf = (req.get("response_format") or {}).get("json_schema") or {}
            name, schema = rf.get("name", ""), rf.get("schema") or {}
            msgs = req.get("messages") or []
            system = next((m.get("content") for m in msgs if m.get("role") == "system"), "") or ""
            content = next((m.get("content") for m in msgs if m.get("role") == "user"), "") or ""
            _, images = _text_parts(content)
            kind = {"moments": "vision", "chat": "writer", "show": "showrunner", "show_cast": "showrunner",
                    "story": "story", "matches": "matches"}.get(name, "other")
            with st.lock:
                rng = random.Random(st.rng.random())
            out = generate_content(name, schema, system if isinstance(system, str) else "", content, rng)
            bad = validate(schema, out) if schema else []
            if bad:
                with st.lock:
                    st.invalid.append({"schema": name, "errors": bad[:5]})
            text = json.dumps(out)
            prompt_tokens = (len(json.dumps(msgs)) - sum(len(p.get("image_url", {}).get("url", "")) for p in (
                content if isinstance(content, list) else []) if isinstance(p, dict))) // 4 + 85 * images
            completion_tokens = max(1, len(text) // 4)
            with st.lock:
                st.tokens["prompt"] += prompt_tokens
                st.tokens["completion"] += completion_tokens
                st.tokens_by_model[model][0] += prompt_tokens
                st.tokens_by_model[model][1] += completion_tokens
            time.sleep(st.latency(kind, extra=0.3 * images))
            message = {"role": "assistant", "content": text, "refusal": None}
            sc = getattr(self, "scripted", None)
            if (sc == "refuse" or sc is None and st.roll(f.refuse)) and endpoint in f.endpoints:
                with st.lock:
                    st.faults_hit["refuse"] += 1
                message = {"role": "assistant", "content": None, "refusal": "I can't help with that."}
            elif (sc == "bad_json" or sc is None and st.roll(f.bad_json)) and endpoint in f.endpoints:
                with st.lock:
                    st.faults_hit["bad_json"] += 1
                message["content"] = text[: max(1, len(text) // 2)]  # cut mid-object: not JSON
            payload = json.dumps({
                "id": "chatcmpl-fake", "object": "chat.completion", "created": int(time.time()), "model": model,
                "choices": [{"index": 0, "message": message, "finish_reason": "stop"}],
                "usage": {"prompt_tokens": prompt_tokens, "completion_tokens": completion_tokens,
                          "total_tokens": prompt_tokens + completion_tokens}}).encode()
            if (sc == "truncate" or sc is None and st.roll(f.truncate)) and endpoint in f.endpoints:
                with st.lock:
                    st.faults_hit["truncate"] += 1
                self._count(endpoint, 200)
                try:
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload[: len(payload) // 2])
                    self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError):
                    pass
                self.close_connection = True
                return
            self._count(endpoint, 200)
            self._send(200, payload)

    return Handler


def _sampler(st: State, stop: threading.Event) -> None:
    while not stop.wait(0.5):
        with st.lock:
            st.timeline.append([round(time.time() - st.started, 1), {m: n for m, n in st.inflight.items() if n}])
            if len(st.timeline) > 20000:
                del st.timeline[:5000]


class FakeServer(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 256
    allow_reuse_address = True


def serve(port: int, faults: Faults | None = None, host: str = "127.0.0.1") -> tuple[FakeServer, State]:
    """Start in a background thread (tests). Returns (server, state); server.shutdown() stops it."""
    if host not in ("127.0.0.1", "localhost", "::1"):
        raise SystemExit("the fake OpenAI only listens on localhost")
    st = State(faults or Faults())
    srv = FakeServer((host, port), make_handler(st))
    stop = threading.Event()
    threading.Thread(target=srv.serve_forever, daemon=True, name="fake-openai").start()
    threading.Thread(target=_sampler, args=(st, stop), daemon=True, name="fake-openai-sampler").start()
    srv.stop_sampler = stop  # type: ignore[attr-defined]
    return srv, st


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--port", type=int, required=True)
    for f in fields(Faults):
        flag = "--" + f.name.replace("_", "-")
        if f.type in ("bool",) or isinstance(f.default, bool):
            ap.add_argument(flag, action="store_true")
        elif f.name in ("unavailable", "endpoints"):
            ap.add_argument(flag, default=None, help="comma list")
        else:
            ap.add_argument(flag, type=type(f.default), default=f.default)
    a = ap.parse_args(argv)
    faults = Faults()
    raw = {f.name: getattr(a, f.name) for f in fields(Faults) if getattr(a, f.name) is not None}
    faults.update(raw)
    srv, _ = serve(a.port, faults)
    print(f"fake OpenAI on http://127.0.0.1:{a.port}/v1  faults={json.dumps(asdict(faults))}", flush=True)
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        srv.shutdown()


if __name__ == "__main__":
    main(sys.argv[1:])
