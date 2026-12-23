"""Every tunable knob in one place.

Precedence (lowest -> highest): DEFAULTS < style preset "defaults" < config file < --set overrides.
"""
from __future__ import annotations

import copy
import json
import os
import tomllib
from pathlib import Path

PKG = Path(__file__).resolve().parent
ROOT = PKG.parent
STYLES_DIR = PKG / "styles"
WORKSPACE = ROOT / "workspace"
KEY_FILE = Path.home() / ".openai-key"


class SlopchatError(RuntimeError):
    """A user-facing problem (bad setting, unknown style, missing key)."""

DEFAULTS: dict = {
    "analysis": {
        "interval": 4.0,          # seconds between sampled frames
        "context": "gameplay recording",  # what the video is, fed to the vision model
        "vision_model": "gpt-4.1-mini",
        "transcribe_model": "whisper-1",
        "transcribe": True,       # set false for music-only / silent videos
        "frame_width": 512,       # px; small frames = cheap vision tokens
        "batch_size": 10,         # regular frames per vision call (+ their quick looks); fewer calls, less repeated prompt
        "skip_static": 0.025,     # frames this similar to the last described one reuse it (0 = off)
        "max_skip": 3,            # ...but never skip more than this many in a row
        "workers": 8,             # parallel vision calls (a 5-min video is one round: ~9 s); on rate limits the shared
                                  # per-model limiter in openai_api.py lowers this by itself (slower, never failed)
        "adaptive": True,         # extra frames around sudden loud sounds (<= +15% images), from free audio analysis
        "story": True,            # one cheap text call per video: summary, acts, peaks, motifs, callbacks, quotes
        "story_model": "gpt-5.4-nano",  # beat gpt-4.1-mini on the fixture (livelier motifs, 2x faster); ~$0.0004/video-min
    },
    "chat": {
        "style": "brainrot",
        "model": "gpt-5.4-nano",    # the writer: beat gpt-5.4-mini in blind gpt-4.1-judged A/Bs (funnier, more
                                    # specific) at ~1/3 of the price: ~$0.005/video-min with the v2 engine
        "showrunner_model": "",   # the one planning call (lore, bits, regulars); "" = same as model (a blind
                                  # gpt-4.1 A/B found no difference between a mini and a nano showrunner)
        "temperature": 1.0,
        # The room. `audience` is the main volume knob: tiny (~8 viewers, 8 chatters, calm, talks to the streamer) |
        # small (~40) | medium (~200: 30 chatters, the classic engine) | big (~2k) | huge (~20k: fast, short, loud,
        # spam drowns everything at peaks) | or a viewer count such as "500" (interpolated). It sets the message
        # rate, the number of unique chatters, how much is free filler and how big the spam walls get.
        # crowd_size / density / filler fine-tune it as multipliers relative to medium (30 / 1.0 / 1.0).
        "audience": "medium",
        "regulars": 0.5,          # 0-1: 1 = a tight community of regulars with memory, rivalries and inside jokes;
                                  # 0 = a big-stream chat of strangers, "first time here" and one-line drive-bys
        "crowd_size": 30,         # chatters at audience=medium; other audiences scale it (tiny: x0.27, huge: x2)
        "density": 1.0,           # multiplier on AI-written messages
        "filler": 1.0,            # multiplier on free local filler messages
        # What the engine adds on top of reactions (see slopchat/showrunner.py and dynamics.py)
        "callbacks": True,        # lore ledger, running bits with setup -> payoff beats, copypasta, "2:13 flashbacks"
        "arcs": True,             # regulars with a stance, a bet that pays off, a catchphrase, a rival/bestie, turns
        "events": "all",          # chat dynamics: all | none | comma list, "-x" removes one ("all,-mod"). Known:
                                  # first latecomers leavers polls questions backseat settings clips emotes agree
                                  # threads mod copypasta
        "humor": 0.6,             # 0-1: share of lines that try to be funny, number of bits, "^" chains on punchlines
        "wordiness": 0.25,        # 0-1: line length. 0 = terse real chat (median ~20-28 chars, mostly 1-7 words);
                                  # 0.25 = default (median ~30, near-parity humour with longer lines in a blind gpt-4.1
                                  # A/B); 1 = roomy v2-style jokes (median ~40+, wittier, longer than real chat). Blends
                                  # the style's shape_mix toward longer lines and widens the word ranges (generate.py)
        "helpfulness": 0.3,       # 0-1: grounded tips, reads and answers (only from what's on screen or said)
        "language": "auto",       # auto (the analysis's language, else English) | en | es | pt | fr | de | it | nl |
                                  # pl | tr | id | tl | sv | da | no | fi | ro | cs | hu | vi (Latin-script only)
        "spam_waves": True,       # emote/W spam on big moments
        "reaction_delay": 1.4,    # median seconds from event to a chatter starting to type
        "stream_delay": 0.0,      # extra constant lag, like a real stream's latency
        "typing_cps": 7.0,        # median typing speed, characters/second
        "streamer": "",           # what chat calls the creator ("bro" if empty)
        "pronouns": "",           # e.g. "he/him"; empty = chat avoids gendered pronouns
        "extra": "",              # free-text extra instructions for the chat writer
        "chunk": 6,               # moments per generation call
        "workers": 14,            # parallel writer calls (a 5-min video is 13 chunks: one round, ~12 s); capped per
                                  # model by the process-wide AIMD limiter (openai_api.py) when OpenAI sends 429s
        "seed": 0,                # 0 = derive from the video, so reruns are stable
        "moderate": False,        # run OpenAI moderation (free) over AI messages
        "safety": "standard",     # local word/pattern filter (slopchat/safety.py): standard | strict (young audiences)
        "names": "anyone",        # anyone | creator_only: creator_only keeps other people's names (a teammate or coach
                                  # the streamer talks to) out of the chat and the stored plan; chat says "the coach"
    },
    "overlay": {
        "skin": "replay",         # look preset from slopchat/skins.json; any key below overrides it
        "layout": "auto",         # auto (portrait videos get the vertical layout) | landscape | portrait
        "side": "right",          # right | left
        "width": 0.23,            # fraction of video width
        "top": 0.29,              # fraction of video height (below a top-right minimap)
        "bottom": 0.80,           # fraction of video height (above a bottom-right HUD)
        "margin": 0.012,
        "font_scale": 1.0,
        "opacity": 0.72,          # panel background opacity (0 = no panel)
        "panel_color": "#0e0e12",
        "radius": 14,             # panel corner radius (px at 1080p)
        "header": True,           # lit header strip (the label itself is always drawn)
        "font": "noto",           # noto | inter | nunito | mono | pixel | comic
        "name_weight": 500,
        "text_weight": 400,
        "text_size": 21,          # px at 1080p, before font_scale
        "line_height": 1.38,
        "text_color": "#f1f1f1",
        "name_colors": "role",    # role (grey viewers/magenta members/blue mods) | vivid (a colour per chatter) | "#rrggbb"
        "colon": False,           # "name: message"
        "avatars": True,
        "badges": True,
        "timestamps": False,
        "bubbles": False,         # every message in its own pill
        "bubble_color": "#000000",
        "bubble_opacity": 0.45,
        "outline": 0.0,           # text outline width (px at 1080p), for panel-less looks
        "outline_color": "#000000",
        "fade_top": True,         # oldest lines fade out at the top
        "animate": True,
        "anim": "scroll",         # scroll (stack slides up) | fade (new line fades in)
        "anim_ms": 140,
        "label": "AI SLOP LIVECHAT",  # always shown; the chat is openly AI
        "label_scale": 1.0,       # the Free plan uses a bigger label
        "label_color": "#f5c400", # the label's plate (paid plans pick their own; render.label_colors keeps it readable)
        "label_ink": "#000000",   # the label's letters (at least LABEL_CONTRAST to the plate, or they're picked for you)
        "sublabel": "",           # defaults to the style's label
        "fps": 30,                # overlay frame rate (video keeps its own)
    },
    "eval": {
        "judge_model": "gpt-4.1-mini",  # `slopchat eval --judge`: blind A/B by an LLM, ~$0.01 a comparison
        "judge_windows": 6,       # time windows compared per judge run
        "judge_both_orders": True,  # judge each window in both A/B orders (cancels the judge's position bias)
    },
    "render": {
        "encoder": "auto",        # auto (GPU if it works, else CPU) | libx264 | vaapi | nvenc
        "preset": "veryfast",
        "crf": 20,
        "audio": "copy",          # copy | aac
    },
}


# Model fallback chains per role (openai_api.chat_json picks the role: "vision" when the request carries images).
# The configured model is tried first, then these in order, whenever OpenAI answers that a model doesn't exist,
# was deprecated / shut down, isn't available to this project, or doesn't support the request (images, structured
# outputs). Every entry supports structured outputs (json_schema); every vision entry accepts image input.
MODEL_FALLBACKS: dict[str, list[str]] = {
    "chat": ["gpt-5.4-mini", "gpt-5-mini", "gpt-4.1-mini"],
    "vision": ["gpt-4.1-mini", "gpt-5.4-mini", "gpt-4o-mini"],
}
# Transcription has no fallback: whisper-1 is the only model that returns segment timestamps (verbose_json), which
# the timeline needs. If it's unavailable, analysis continues without speech (openai_api.TranscriptionUnavailable).

# Vertical / Shorts: chat sits lower-left like TikTok LIVE comments, clear of the right-side buttons.
# Applied to any overlay key the user left at its landscape default.
PORTRAIT_OVERLAY = {"side": "left", "width": 0.72, "top": 0.48, "bottom": 0.78, "margin": 0.03,
                    "font_scale": 1.6}  # Shorts are watched on phones: bigger text

SKINS = json.loads((PKG / "skins.json").read_text())


SKIN_KEYS = sorted({k for s in SKINS.values() for k in s["values"]})


def apply_skin(ov: dict, name: str) -> dict:
    """Choosing a skin writes its values into the overlay; after that every value is yours to change."""
    if name not in SKINS:
        raise SlopchatError(f"no skin {name!r}. Available: {', '.join(SKINS)}")
    reset = {k: DEFAULTS["overlay"][k] for k in SKIN_KEYS}  # forget the previous skin's look
    return {**ov, **reset, **SKINS[name]["values"], "skin": name}


def resolve_overlay(ov: dict, W: int, H: int) -> dict:
    """Portrait videos get the vertical layout for any placement key still at its landscape default."""
    layout = ov.get("layout", "auto")
    if layout == "portrait" or (layout == "auto" and H > W):
        base = DEFAULTS["overlay"]
        return {**ov, **{k: v for k, v in PORTRAIT_OVERLAY.items() if ov.get(k) == base[k]}}
    return ov


def _deep_merge(base: dict, extra: dict) -> dict:
    for k, v in extra.items():
        if isinstance(v, dict) and isinstance(base.get(k), dict):
            _deep_merge(base[k], v)
        else:
            base[k] = v
    return base


def _coerce(raw: str, like):
    if isinstance(like, bool):
        return raw.strip().lower() in ("1", "true", "yes", "on")
    if isinstance(like, int):
        return int(float(raw))
    if isinstance(like, float):
        return float(raw)
    return raw


def parse_sets(sets: list[str]) -> dict:
    """['chat.density=1.5', 'overlay.side=left'] -> nested dict, typed like DEFAULTS."""
    out: dict = {}
    for item in sets or []:
        if "=" not in item:
            raise SlopchatError(f"--set expects section.key=value, got {item!r}")
        key, raw = item.split("=", 1)
        parts = key.strip().split(".")
        if len(parts) != 2 or parts[0] not in DEFAULTS or parts[1] not in DEFAULTS[parts[0]]:
            raise SlopchatError(f"unknown setting {key!r}; see `slopchat settings`")
        out.setdefault(parts[0], {})[parts[1]] = _coerce(raw, DEFAULTS[parts[0]][parts[1]])
    return out


def load_style(name_or_path: str) -> dict:
    p = Path(name_or_path)
    if not p.suffix:
        p = STYLES_DIR / f"{name_or_path}.json"
    if not p.exists():
        names = ", ".join(sorted(s.stem for s in STYLES_DIR.glob("*.json")))
        raise SlopchatError(f"no style {name_or_path!r}. Available: {names}")
    style = json.loads(p.read_text())
    style.setdefault("name", p.stem)
    return style


def list_styles() -> list[dict]:
    return [load_style(str(p)) for p in sorted(STYLES_DIR.glob("*.json"))]


def load(config: str | None = None, sets: list[str] | None = None, overrides: dict | None = None,
         cwd_config: bool = True) -> dict:
    """Resolve the full settings dict. `overrides` is a nested dict (used by the web backend, with
    cwd_config=False so a stray ./slopchat.toml can never change server behaviour)."""
    user: dict = {}
    cfg_path = Path(config) if config else (Path.cwd() / "slopchat.toml" if cwd_config else None)
    if cfg_path and cfg_path.exists():
        user = tomllib.loads(cfg_path.read_text())
    elif config:
        raise SlopchatError(f"config file not found: {config}")
    layers = [user, overrides or {}, parse_sets(sets or [])]
    style_name = DEFAULTS["chat"]["style"]
    for layer in layers:
        style_name = layer.get("chat", {}).get("style", style_name)
    style = load_style(style_name)
    s = _deep_merge(copy.deepcopy(DEFAULTS), copy.deepcopy(style.get("defaults", {})))
    skin = s["overlay"]["skin"]
    for layer in layers:
        skin = layer.get("overlay", {}).get("skin", skin)
    s["overlay"] = apply_skin(s["overlay"], skin)  # skin first, so anything the user sets wins
    for layer in layers:
        _deep_merge(s, layer)
    s["chat"]["style"] = style_name
    s["_style"] = style
    return s


def api_key() -> str:
    """OPENAI_API_KEY from the environment, else ~/.openai-key. Never printed."""
    key = os.environ.get("OPENAI_API_KEY", "").strip()
    if key:
        return key
    try:
        raw = KEY_FILE.read_text()
    except OSError:
        raw = ""
    for line in raw.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if "=" in line:
            line = line.split("=", 1)[1].strip().strip("'\"")
        if line:
            return line
    raise SlopchatError("No OpenAI key found: set OPENAI_API_KEY or put the key in ~/.openai-key")
