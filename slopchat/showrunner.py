"""The writers' room: one cheap planning call that gives a whole video's chat a memory.

Chunks of chat are written in parallel and can't see each other, so continuity has to be planned up front. The
showrunner reads the full video log once (two parallel calls: the story and the regulars) and returns a compact plan,
pinned to moment indices:

- lore: the moments chat will still talk about later, with the name chat gives them ("the tree double")
- bits: running jokes with beats (setup -> escalation -> payoff)
- copypasta: one this chat would invent, plus later mutations
- polls: "chat, odds they win this?" asked at one moment, resolved at a later one by what the log shows
- cast: ~8 regulars with a stance, a catchphrase, a rival or bestie, a bet that resolves, and a turn (the doubter
  who flips to a believer after a clutch)

Everything after that call is local and free: arrivals and exits, when catchphrases and callbacks happen, which
moments get a backseater, a thread or an answer to the creator's question, and the short "chat memory" each chunk
receives so it can say "told you at 1:12". The plan is plain JSON (stored in chat.json "plan"), so the chat
editor's "redo this part" reuses it and stays consistent with the rest of the video.
"""
from __future__ import annotations

import logging
import random
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor

from . import openai_api

PLAN_VERSION = 2

EVENT_TYPES = ("first", "latecomers", "leavers", "polls", "questions", "backseat", "settings", "clips", "emotes",
               "agree", "threads", "mod", "copypasta")

# Latin-script languages the overlay fonts can draw. Others fall back to English (see generate.resolve_language).
LANGUAGES = {
    "en": ("English", ""),
    "es": ("Spanish", "jajaja, xd, nooo, qué pro, god, F, gg, ni de broma, se viene"),
    "pt": ("Portuguese", "kkkkk, mano, que isso, gg, amassou, F, bora"),
    "fr": ("French", "mdr, ptdr, gg, trop fort, oh non, jpp, c'est chaud"),
    "de": ("German", "lol, krass, gg, digga, oha, ehrlich jetzt, läuft"),
    "it": ("Italian", "ahahah, gg, assurdo, nooo, che botta, top"),
    "nl": ("Dutch", "haha, gg, wauw, echt niet, kapot goed, lekker"),
    "pl": ("Polish", "xD, gg, ale akcja, nieźle, o nie, kozak"),
    "tr": ("Turkish", "sjsjsj, gg, efsane, yok artık, helal"),
    "id": ("Indonesian", "wkwkwk, gg, anjir (mild), mantap, gas"),
    "tl": ("Filipino", "hahaha, gg, grabe, lodi, petmalu"),
    "sv": ("Swedish", "haha, gg, sjukt, nej men, snyggt"),
    "da": ("Danish", "haha, gg, vildt, nej nej, flot"),
    "no": ("Norwegian", "haha, gg, sykt, neida, rått"),
    "fi": ("Finnish", "hah, gg, siistii, ei voi olla, huh"),
    "ro": ("Romanian", "haha, gg, bravo, nu se poate, tare"),
    "cs": ("Czech", "xD, gg, wow, to snad ne, borec"),
    "hu": ("Hungarian", "xd, gg, durva, ez az, nee"),
    "vi": ("Vietnamese", "hihi, gg, đỉnh, ảo thật, chịu"),
}

SHOW_HEAD = """You are the head writer of AI SLOP LIVECHAT, an openly AI-generated live chat ({label} crowd: {voice}) that will play beside a {context}. You see the whole video log in advance. Plan the chat's MEMORY so chunks written separately feel like one community that remembers. Use only what the log shows or the streamer says: never invent events, items, names or facts. Every m and resolve is a moment INDEX: the first number on a log line (0-{last}), never seconds and never m:ss ("#12" in the notes is index 12)."""

SHOW_PARTS = {
    'premise': '- premise: the single funniest TRUE read of this video, one sentence a chat would agree on (e.g. "a streamer obeying an AI coach with drill-sergeant energy"). Never guess the streamer\'s age, gender or identity.',
    'nicknames': '- nicknames: 2-3 gender-neutral nicknames chat gives the STREAMER (the person playing, not anyone they talk to), from what actually happens.',
    'lore': '- lore: {n_lore} moments chat will still bring up later, each with the short name chat gives it (2-6 words: "the tree double", "the 90 degree turn"). The funniest, the most dramatic, the most quotable words.',
    'bits': '- bits: {n_bits} running jokes. Beats pinned to moments at least ~20 s apart: a setup, 1-3 escalations, and a payoff that tops it. "do" = concretely what chat does on that beat, max 14 words ("count it: \'is that good\' #3"). Good bits: a counter chat keeps, a misheard or misspelled word becoming a meme, a recurring character, a roast of a habit, the streamer\'s own phrase turned into a chant.',
    'copypasta': '- copypasta: one short copypasta (max 30 words) this chat would invent at moment m from something absurd that happened or was said, and 1-2 later mutations (the same text twisted to fit a later moment). text "" and no mutations if nothing fits the crowd.',
    'polls': '- polls: {n_polls} times a chatter asks chat for odds or a vote on what happens next (ask = the chat line, max 12 words) at moment m; resolve = the moment the answer becomes visible in the log, or -1 if it never is; outcome = what the log shows (max 10 words, "" if -1).',
    'others': '- others: every person the streamer talks to or names who is NOT the streamer (a teammate, a coach, a friend on call): name = exactly as said, role = how chat refers to them instead, 2-3 words with no name ("the coach", "their duo", "the friend on call"). Never use these names anywhere else in the plan: use the role.',
    'cast': '- cast: {n_cast} regulars from the crowd list (mostly the first, most active names; never the same name twice). Each: stance toward the streamer (2-4 words: believer, doubter, backseater, lore keeper, hater who secretly cares...); catchphrase (2-4 words, their own, typed their way); pal = another chatter from the list (prefer the cast), as rival or bestie; ONE bet = the line they TYPE (chat voice, max 10 words: "no shot they hit a single bullet here", "top 10 easy, screenshot this") predicting what the streamer will do or what will happen, made at moment m, resolving at a later moment where the log shows the answer (or -1 if it never does), right = whether the log proves it; turn = only for 1-3 of the cast: the moment their stance flips because of what happened (a doubter becomes a believer after a clutch) and the new stance; everyone else m -1 and to "".',
}

SHOW_TAIL = """Comedy: specific beats generic; irony, understatement, deliberate misreading, overreaction; payoffs land later and bigger than the setup.
Keep it safe for young viewers: playful roasting of gameplay and decisions only; never appearance, identity or protected traits; no sexual content, slurs or self-harm; no real streamers or brands as characters.{lang}"""


def show_system(parts: list[str]) -> str:
    """The showrunner's brief, with only the parts that are switched on (chat.callbacks / chat.arcs)."""
    return SHOW_HEAD + "\n\n" + "\n".join(SHOW_PARTS[k] for k in parts) + "\n" + SHOW_TAIL


_INT = {"type": "integer"}
_STR = {"type": "string"}


def _obj(props: dict) -> dict:
    return {"type": "object", "additionalProperties": False, "required": list(props), "properties": props}


POOL_KEYS = ("any", "hype", "fail", "funny", "agree", "first", "latecomer", "leave", "yes", "no")


def show_schema(pools: bool = False, keys: list[str] | None = None) -> dict:
    """The plan's JSON schema; `keys` limits it to one of the parallel calls."""
    props = {
        "premise": _STR,
        "nicknames": {"type": "array", "items": _STR},
        "lore": {"type": "array", "items": _obj({"m": _INT, "tag": _STR})},
        "bits": {"type": "array", "items": _obj({"name": _STR, "beats": {"type": "array", "items": _obj(
            {"m": _INT, "do": _STR})}})},
        "copypasta": _obj({"m": _INT, "text": _STR, "mutations": {"type": "array", "items": _obj(
            {"m": _INT, "text": _STR})}}),
        "polls": {"type": "array", "items": _obj({"m": _INT, "ask": _STR, "resolve": _INT, "outcome": _STR})},
        "others": {"type": "array", "items": _obj({"name": _STR, "role": _STR})},
        "cast": {"type": "array", "items": _obj({
            "user": _STR, "stance": _STR, "catchphrase": _STR, "pal": _STR,
            "pal_type": {"type": "string", "enum": ["rival", "bestie"]},
            "bet": _obj({"m": _INT, "text": _STR, "resolve": _INT, "right": {"type": "boolean"}}),
            "turn": _obj({"m": _INT, "to": _STR})})},
    }
    if keys is not None:
        props = {k: v for k, v in props.items() if k in keys}
    if pools:  # non-English chat: the free local lines (filler, votes, greetings) must be in that language too
        props["pools"] = _obj({k: {"type": "array", "items": _STR} for k in POOL_KEYS})
    return _obj(props)


def clock(t: float) -> str:
    """Chat-style timestamp: 0:18, 2:13, 1:02:13."""
    return _clock(t)


def _clock(t: float) -> str:
    t = max(0, int(t))
    h, m, s = t // 3600, t % 3600 // 60, t % 60
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def _words(s: str, n: int) -> str:
    w = s.split()
    return " ".join(w[:n])


# ---------- listening: what the creator says, once per line, and what they ask ----------

_QWORDS = re.compile(r"^(?:should|do|does|did|is|was|are|were|can|could|would|will|what|where|which|who|how|why|"
                     r"chat|y'?all|guys|any(?:one|body))\b", re.I)
_TO_CHAT = re.compile(r"\b(?:chat|y'?all|you guys|guys|everyone|anyone|viewers|comments?)\b", re.I)
_YESNO = re.compile(r"^(?:chat,?\s*)?(?:should|do|does|did|is|was|are|were|can|could|would|will)\b", re.I)


def questions(text: str) -> list[str]:
    """Questions in a stretch of speech: sentences ending in '?' or opening like one."""
    out = []
    for s in re.split(r"(?<=[.?!])\s+", text or ""):
        s = s.strip()
        if len(s) < 6:
            continue
        if s.endswith("?") or (_QWORDS.match(s) and len(s.split()) <= 14 and not s.endswith(".")):
            out.append(s)
    return out


def attach_speech(analysis: dict, moments: list[dict]) -> None:
    """m['_said'] = speech that STARTS in this moment's window (so each line is reacted to once, not repeated over
    the 2-3 moments a segment overlaps), m['_said_end'] = when it ends, m['_asks'] = a question the creator asked,
    m['_asks_chat'] = whether it was aimed at chat."""
    iv = analysis.get("interval", 4.0)
    segs = [s for s in analysis.get("transcript") or [] if isinstance(s, dict) and s.get("text")]
    prev = ""
    for m in moments:
        if segs:
            lo, hi = m["t"] - iv / 2, m["t"] + iv / 2
            new = [s for s in segs if lo <= s.get("start", -1) < hi]
            said = " ".join(s["text"].strip() for s in new)
            end = max((s.get("end", m["t"]) for s in new), default=None)
        else:  # no transcript: drop what the previous moment already carried
            sp = (m.get("speech") or "").strip()
            said = sp[len(prev):].strip() if prev and sp.startswith(prev) else ("" if sp == prev else sp)
            prev = sp
            end = m.get("speech_end")
        m["_said"], m["_said_end"] = said, end
        ask = m.get("asks_chat")
        if isinstance(ask, str) and ask.strip():
            m["_asks"], m["_asks_chat"] = ask.strip()[:160], True
        else:
            qs = questions(said)
            if qs:
                q = next((q for q in qs if _TO_CHAT.search(q)), qs[-1])
                m["_asks"], m["_asks_chat"] = q[:160], bool(_TO_CHAT.search(q))


_NOT_NAMES = frozenset("i i'm im okay ok oh yes no now then so and but the a what where why how who is was it "
                       "that this there here hey god chat guys bro man dude coach".split())


def addressed_names(moments: list[dict]) -> set[str]:
    """Names the streamer says to someone ("I got them, Stephanie"): people they talk to, never the streamer's
    own nickname."""
    out: set[str] = set()
    for m in moments:
        for name in re.findall(r"(?:,|\b(?:thanks|hey|okay|ok))\s+([A-Z][a-z]{2,})\b", m.get("_said") or m.get("speech") or ""):
            if name.lower() not in _NOT_NAMES:
                out.add(name.lower())
    return out


def is_yes_no(q: str) -> bool:
    return bool(_YESNO.match(q.strip()))


# ---------- the planning call ----------

def _event_tags(m: dict) -> str:
    ev = m.get("events")
    if not isinstance(ev, list):
        return ""
    return ",".join(str(e.get("type"))[:12] for e in ev[:3] if isinstance(e, dict) and e.get("type"))


def video_log(moments: list[dict], max_lines: int = 220) -> str:
    rows = []
    for i, m in enumerate(moments):
        said = m.get("_said", "")
        if m.get("static") and not said:
            continue
        tags = _event_tags(m)
        line = (f"{i} {clock(m['t'])} h{m['hype']} {m['mood']}" + (f" [{tags}]" if tags else "")
                + (": (same scene)" if m.get("static") else f": {m['event'][:110]}"))
        if said:
            line += f' | says "{said[:130]}"'
        if isinstance(m.get("onscreen_text"), str) and m["onscreen_text"].strip():
            line += f' | text "{m["onscreen_text"][:40]}"'
        score = m["hype"] + float(m.get("salience") or 0) + (3 if said else 0) + (2 if tags else 0)
        rows.append((score, i, line))
    if len(rows) > max_lines:  # long videos: keep the lines that matter most, in order
        rows = sorted(sorted(rows, key=lambda r: -r[0])[:max_lines], key=lambda r: r[1])
    return "\n".join(r[2] for r in rows)


def story_notes(analysis: dict) -> str:
    st = analysis.get("story")
    if not isinstance(st, dict):
        return ""
    iv = float(analysis.get("interval") or 4.0)
    n = len(analysis.get("moments") or [])

    def clock(t) -> str:  # "2:26 #36": the model answers with the index, not the time
        k = max(0, min(n - 1, int(float(t) // iv))) if n else None
        return _clock(t) + (f" #{k}" if k is not None else "")
    out = []
    if st.get("summary"):
        out.append(f"Summary: {str(st['summary'])[:400]}")
    acts = [a for a in st.get("acts") or [] if isinstance(a, dict)]
    if acts:
        out.append("Acts: " + "; ".join(f"{clock(a.get('t0', 0))}-{clock(a.get('t1', 0))} {str(a.get('label', ''))[:40]}"
                                        for a in acts[:8]))
    peaks = [p for p in st.get("peaks") or [] if isinstance(p, (int, float))]
    if peaks:
        out.append("Peaks: " + ", ".join(clock(p) for p in peaks[:10]))
    for mo in [m for m in st.get("motifs") or [] if isinstance(m, dict)][:6]:
        times = ", ".join(clock(t) for t in (mo.get("times") or [])[:6] if isinstance(t, (int, float)))
        out.append(f"Motif: {str(mo.get('label', ''))[:40]} at {times}: {str(mo.get('note', ''))[:80]}")
    cbs = [c for c in st.get("callbacks") or [] if isinstance(c, dict)]
    if cbs:
        out.append("Callback-worthy: " + "; ".join(f"{clock(c.get('t', 0))} {str(c.get('hook', ''))[:50]}"
                                                   for c in cbs[:8]))
    return "\n".join(out)


def sizes(minutes: float, humor: float, regulars: float = 0.5, chatters: int = 30) -> dict:
    """How much to plan: scales with video length, the humor knob and how much of the chat is regulars."""
    m = max(1.0, minutes)
    cast = round((3 + 9 * regulars) * (1 if m < 20 else 1.25))
    return {"n_lore": int(min(16, 4 + m * 0.4)), "n_bits": int(max(1, min(10, round((1.5 + 2.5 * humor) * (1 + m / 20))))),
            "n_polls": int(min(5, 1 + m // 4)), "n_cast": int(max(2, min(cast, 12, chatters - 1)))}


# ---------- moment references: indices, or the seconds a model sometimes writes instead ----------

def _refs(part: dict) -> list[tuple[dict, str]]:
    """Every (dict, key) in a raw plan part that holds a moment reference."""
    out = []
    for x in part.get("lore") or []:
        if isinstance(x, dict):
            out.append((x, "m"))
    for b in part.get("bits") or []:
        for bt in (b.get("beats") or []) if isinstance(b, dict) else []:
            if isinstance(bt, dict):
                out.append((bt, "m"))
    cp = part.get("copypasta")
    if isinstance(cp, dict):
        out.append((cp, "m"))
        out += [(x, "m") for x in cp.get("mutations") or [] if isinstance(x, dict)]
    for q in part.get("polls") or []:
        if isinstance(q, dict):
            out += [(q, "m"), (q, "resolve")]
    for x in part.get("cast") or []:
        if isinstance(x, dict):
            out += [(v, k) for v, k in ((x.get("bet"), "m"), (x.get("bet"), "resolve"), (x.get("turn"), "m"))
                    if isinstance(v, dict)]
    return out


def fix_indices(part: dict, moments: list[dict]) -> int:
    """Models given m:ss times next to indices sometimes answer in SECONDS (m=146 in a 75-moment log). When most
    references are past the last index, read them all as seconds and snap each to its moment; otherwise only the
    out-of-range ones are (an off-by-one at the end is clamped). Returns how many references were rewritten."""
    n = len(moments)
    if not n:
        return 0
    times = [float(m["t"]) for m in moments]
    refs = [(d, k) for d, k in _refs(part) if isinstance(d.get(k), (int, float)) and not isinstance(d.get(k), bool)
            and d[k] >= 0]
    vals = [d[k] for d, k in refs]
    if not vals:
        return 0
    seconds = sum(v > n - 1 for v in vals) > 0.25 * len(vals)

    def snap(v: float) -> int:
        return min(range(n), key=lambda i: abs(times[i] - v))
    fixed = 0
    for d, k in refs:
        v = d[k]
        if seconds or v > n + 1:
            new = snap(float(v)) if v <= times[-1] + 10 else -1
        elif v > n - 1 or v != int(v):
            new = min(n - 1, int(v))
        else:
            continue
        if new != v:
            d[k] = new
            fixed += 1
    return fixed


def _story_repair(plan: dict, moments: list[dict], analysis: dict, sz: dict, neutral: bool, language: str) -> list[str]:
    """Free local repair from the analysis's story when the planning call left lore or bits empty: callbacks and
    peaks become lore, motifs (2+ sightings 12+ s apart) become running bits. Returns what it filled in."""
    st = analysis.get("story") if isinstance(analysis.get("story"), dict) else {}
    iv = float(analysis.get("interval") or 4.0)
    n = len(moments)
    at = lambda t: max(0, min(n - 1, int(float(t) // iv)))  # noqa: E731
    from .generate import clean_text, neutralize
    txt = lambda s_, w: (lambda o: neutralize(o) if neutral and language == "en" else o)(  # noqa: E731
        _words(clean_text(str(s_ or "")), w))
    done = []
    if sz.get("n_lore") and not plan["lore"]:
        seen: set[int] = set()
        for c in st.get("callbacks") or []:
            if isinstance(c, dict) and isinstance(c.get("t"), (int, float)) and c.get("hook"):
                i = at(c["t"])
                if i not in seen and txt(c["hook"], 6):
                    seen.add(i)
                    plan["lore"].append({"m": i, "t": round(moments[i]["t"], 2), "tag": txt(c["hook"], 6)})
        plan["lore"] = sorted(plan["lore"], key=lambda x: x["m"])[:sz["n_lore"] + 2]
        if plan["lore"]:
            done.append(f"lore x{len(plan['lore'])} from the story")
    if sz.get("n_bits") and not plan["bits"]:
        for mo in st.get("motifs") or []:
            if not isinstance(mo, dict) or not txt(mo.get("label"), 6):
                continue
            beats, last = [], -1e9
            for t in sorted(x for x in mo.get("times") or [] if isinstance(x, (int, float))):
                i = at(t)
                if moments[i]["t"] - last >= 12:
                    stage = "start it" if not beats else "bring it back, bigger"
                    beats.append({"m": i, "t": round(moments[i]["t"], 2),
                                  "do": txt(f"{stage}: {mo.get('note') or mo['label']}", 16)})
                    last = moments[i]["t"]
            if len(beats) >= 2:
                beats = beats[:5]
                beats[-1]["do"] = txt(f"pay it off: {mo.get('note') or mo['label']}", 16)
                plan["bits"].append({"bit": txt(mo["label"], 7), "start": beats[0]["m"],
                                     "callbacks": [x["m"] for x in beats[1:]], "beats": beats})
        plan["bits"] = plan["bits"][:max(1, sz["n_bits"])]
        if plan["bits"]:
            done.append(f"bits x{len(plan['bits'])} from the story's motifs")
    return done


logger = logging.getLogger("slopchat.showrunner")
INDEX_HINT = ("\n\nIMPORTANT: your last answer used moment numbers that are not in the log. Every m and resolve is "
              "the INDEX at the start of a log line (0-{last}). Do not use seconds.")


def plan_show(moments: list[dict], cfg: dict, crowd: list[dict], analysis: dict | None = None,
              language: str = "en") -> dict:
    """The planning pass for the whole video: two calls in parallel (the story: premise, lore, bits, copypasta,
    polls; and the regulars). Never raises: a failed call just means a chat with less memory."""
    c, style = cfg["chat"], cfg["_style"]
    analysis = analysis or {}
    empty = empty_plan(language)
    log = video_log(moments)
    if not log:
        return empty
    duration = analysis.get("duration") or (moments[-1]["t"] if moments else 60)
    try:
        reg = max(0.0, min(1.0, float(c.get("regulars", 0.5))))
    except (TypeError, ValueError):
        reg = 0.5
    people = [u for u in crowd if u.get("role") not in ("real", "creator")]
    sz = sizes(duration / 60, float(c.get("humor", 0.6)), reg, len(people) or 30)
    callbacks, arcs = bool(c.get("callbacks", True)), bool(c.get("arcs", True))
    if not callbacks:
        sz.update(n_lore=0, n_bits=0)
    if not arcs:
        sz["n_cast"] = 0
    lang = pools_note = ""
    if language != "en":
        name = LANGUAGES.get(language, (language, ""))[0]
        lang = f"\nWrite every text field in {name}, the way {name}-speaking live chat types."
        pools_note = (f" pools = short free chat lines in {name} (1-4 words each, about 8 per list): any (generic), "
                      "hype, fail, funny, agree ('^'-style agreement), first (stream start), latecomer ('what did I "
                      "miss'), leave (saying bye), yes / no (votes). Gender-neutral, PG.")
    roster = sorted((u for u in crowd if u.get("role") not in ("real", "creator")), key=lambda u: -u.get("weight", 0))
    roster = roster[:20]  # the cast comes from the chatters who talk most
    parts = [f"Video length {clock(duration)}."]
    notes = story_notes(analysis)
    if notes:
        parts.append(notes)
    if c.get("extra"):
        parts.append(f"Creator's extra instructions: {c['extra']}")
    parts.append("Crowd (most active first):\n" + "\n".join(f"{u['name']} - {u.get('persona', '')}" for u in roster))
    parts.append("Video log (index time hype mood: what happens | what the streamer says):\n" + log)
    content = "\n\n".join(parts)
    # two calls in parallel (the story, the regulars): half the wait of one long plan, and the input is cheap
    private = str(c.get("names", "anyone")).strip().lower() == "creator_only"
    calls = [("show", ["premise", "nicknames"] + (["lore", "bits", "copypasta"] if callbacks else []) + ["polls"]
              + (["others"] if private else []), language != "en")]
    if arcs and sz["n_cast"]:
        calls.append(("show_cast", ["cast"], False))
    model = c.get("showrunner_model") or c["model"]
    neutral = not c.get("pronouns")

    def problems(name: str, part: dict) -> list[str]:
        """What this part would be missing after normalisation ([] = usable)."""
        try:
            got = normalize_plan(part, moments, roster, sz, language, neutral=neutral)
        except (ValueError, KeyError, TypeError, AttributeError) as e:
            return [f"unusable ({str(e)[:60]})"]
        out = []
        if name == "show":
            if not got["premise"]:
                out.append("no premise")
            if sz["n_lore"] and not got["lore"]:
                out.append("no lore")
            if sz["n_bits"] and not got["bits"]:
                out.append("no running bits")
        elif name == "show_cast" and len(got["cast"]) < min(2, sz["n_cast"]):
            out.append("no regulars")
        return out

    def run(call):
        """One planning call, made robust: transport errors are retried by the client; an exception or an answer
        that normalises to nothing is retried once after a short backoff with an explicit index reminder. Returns
        (part, problems still left, notes)."""
        name, keys, pools = call
        system = show_system(keys).format(label=style["label"], voice=style["voice"], last=max(0, len(moments) - 1),
                                          context=cfg["analysis"]["context"], lang=lang + (pools_note if pools else ""),
                                          **sz)
        best, left, notes = {}, None, []
        for attempt in range(2):
            hint = INDEX_HINT.format(last=max(0, len(moments) - 1)) if attempt else ""
            try:
                part = openai_api.chat_json(model, system + hint, content, name, show_schema(pools, keys),
                                            0.9 if not attempt else 0.6, ledger=cfg.get("_ledger"))
            except (RuntimeError, ValueError, KeyError, TypeError) as e:
                notes.append(f"{name} try {attempt + 1}: {str(e)[:120]}")
                time.sleep(1.5 * (attempt + 1))
                continue
            part = {k: part[k] for k in keys + (["pools"] if pools else []) if isinstance(part, dict) and k in part}
            fixed = fix_indices(part, moments)
            if fixed:
                notes.append(f"{name}: {fixed} moment refs read as seconds")
            bad = problems(name, part)
            if left is None or len(bad) < len(left):
                best, left = part, bad
            if not bad:
                break
            notes.append(f"{name} try {attempt + 1}: {', '.join(bad)}")
        return best, (["no answer"] if left is None else left), notes
    with ThreadPoolExecutor(len(calls)) as ex:
        got = list(ex.map(run, calls))
    raw: dict = {}
    issues: list[str] = []
    notes: list[str] = []
    for (name, keys, pools), (part, left, note) in zip(calls, got):
        raw.update(part)
        issues += [f"{name}: {x}" for x in left]
        notes += note
    try:
        plan = normalize_plan(raw, moments, roster, sz, language, neutral=neutral)
    except (ValueError, KeyError, TypeError, AttributeError) as e:
        plan, issues = empty_plan(language), issues + [f"plan unusable: {str(e)[:100]}"]
    repaired = _story_repair(plan, moments, analysis, sz, neutral, language) if issues else []
    left = [x for x in issues if not (("no lore" in x and plan["lore"]) or ("no running bits" in x and plan["bits"]))]
    plan["status"] = "fallback" if left else ("repaired" if issues else "ok")
    if issues or notes:
        plan["issues"] = (issues + notes + repaired)[:8]
    if left:  # never silent: the chat still works, with less memory, and the job record says so
        msg = f"showrunner plan FALLBACK ({'; '.join(left)[:200]})"
        logger.error(msg)
        print(f"ERROR: {msg}", file=sys.stderr)
    elif repaired:
        print(f"warning: showrunner plan repaired: {'; '.join(issues)[:150]} -> {'; '.join(repaired)}", file=sys.stderr)
    if private:
        plan["others"] = clean_others(raw.get("others"), moments)
    return plan


def clean_others(raw, moments: list[dict]) -> list[dict]:
    """[{name, role}] for chat.names=creator_only: the showrunner's list plus anyone the streamer addresses by name
    ("I got them, Stephanie"). A role never contains a name; without one it is "their teammate"."""
    from .generate import clean_text
    out: dict[str, dict] = {}
    for x in raw if isinstance(raw, list) else []:
        if not isinstance(x, dict):
            continue
        name = clean_text(str(x.get("name") or "")).strip(" .,!?")
        if not (2 <= len(name) <= 30) or len(name.split()) > 3 or name.lower() in _NOT_NAMES:
            continue
        role = _words(clean_text(str(x.get("role") or "")), 4).strip(" .,!?") or "their teammate"
        if name.lower() in role.lower():
            role = "their teammate"
        out[name.lower()] = {"name": name, "role": role}
    for n in addressed_names(moments):
        out.setdefault(n, {"name": n.capitalize(), "role": "their teammate"})
    return list(out.values())


def empty_plan(language: str = "en") -> dict:
    return {"version": PLAN_VERSION, "language": language, "premise": "", "nicknames": [], "bits": [], "lore": [],
            "copypasta": None, "polls": [], "cast": [], "presence": {}}


def normalize_plan(raw: dict, moments: list[dict], roster: list[dict], sz: dict, language: str = "en",
                   neutral: bool = True) -> dict:
    """Model output -> a plan the engine can trust: valid indices, known chatters, short strings, times attached,
    and (pronouns unknown, English) no gendered words for the streamer anywhere a writer could copy them from."""
    from .generate import clean_text, neutralize  # late import: generate imports this module
    n = len(moments)
    T = lambda i: round(moments[i]["t"], 2)  # noqa: E731
    ok = lambda i: isinstance(i, int) and not isinstance(i, bool) and 0 <= i < n  # noqa: E731

    def txt(s, w: int) -> str:
        out = _words(clean_text(str(s or "")), w)
        return neutralize(out) if neutral and language == "en" else out
    plan = empty_plan(language)
    plan["premise"] = txt(raw.get("premise"), 30)
    others = addressed_names(moments)  # "I got them, Stephanie" -> Stephanie is someone else, not the streamer
    plan["nicknames"] = [x for x in (txt(s, 5) for s in raw.get("nicknames", [])[:3])
                         if x and x.lower() not in others]

    seen = set()
    for item in sorted((x for x in raw.get("lore", []) if isinstance(x, dict) and ok(x.get("m"))),
                       key=lambda x: x["m"]):
        tag = txt(item.get("tag"), 7)
        if tag and item["m"] not in seen:
            seen.add(item["m"])
            plan["lore"].append({"m": item["m"], "t": T(item["m"]), "tag": tag})
    plan["lore"] = plan["lore"][:max(0, sz["n_lore"] + 2)]

    for b in raw.get("bits", [])[:max(0, sz["n_bits"] + 1)]:
        if not isinstance(b, dict):
            continue
        # the writer lists beats setup -> escalation -> payoff: keep that order and the longest run of them that
        # also moves forward in time (12+ s apart), so a payoff can never land before its setup
        cand = [(bt["m"], txt(bt.get("do"), 16)) for bt in b.get("beats", [])
                if isinstance(bt, dict) and ok(bt.get("m")) and txt(bt.get("do"), 16)]
        beats = [{"m": m, "t": T(m), "do": do} for m, do in _rising(cand, lambda m: T(m), 12)]
        name = txt(b.get("name"), 7)
        if name and len(beats) >= 2:
            beats = beats[:5]
            plan["bits"].append({"bit": name, "start": beats[0]["m"], "callbacks": [x["m"] for x in beats[1:]],
                                 "beats": beats})

    cp = raw.get("copypasta")
    if isinstance(cp, dict) and ok(cp.get("m")) and clean_text(str(cp.get("text") or "")):
        muts = [{"m": x["m"], "t": T(x["m"]), "text": txt(x.get("text"), 34)}
                for x in cp.get("mutations", [])[:2] if isinstance(x, dict) and ok(x.get("m")) and x["m"] > cp["m"]
                and txt(x.get("text"), 34)]
        plan["copypasta"] = {"m": cp["m"], "t": T(cp["m"]), "text": txt(cp["text"], 34), "mutations": muts}
    if sz["n_bits"] == 0:  # callbacks off
        plan["copypasta"] = None

    for p in raw.get("polls", [])[:sz["n_polls"]]:
        if not (isinstance(p, dict) and ok(p.get("m")) and txt(p.get("ask"), 14)):
            continue
        r = p.get("resolve")
        r = r if ok(r) and r > p["m"] else -1
        plan["polls"].append({"m": p["m"], "t": T(p["m"]), "ask": txt(p["ask"], 14), "resolve": r,
                              "resolve_t": T(r) if r >= 0 else None, "outcome": txt(p.get("outcome"), 12) if r >= 0 else ""})

    names = {u["name"].lower(): u["name"] for u in roster}
    used: set[str] = set()
    for x in raw.get("cast", []):
        if not isinstance(x, dict) or len(plan["cast"]) >= sz["n_cast"]:
            continue
        user = names.get(str(x.get("user", "")).strip().lstrip("@").lower())
        if not user or user in used:
            continue
        used.add(user)
        bet = x.get("bet") if isinstance(x.get("bet"), dict) else {}
        b = None
        if ok(bet.get("m")) and txt(bet.get("text"), 12):
            r = bet.get("resolve")
            r = r if ok(r) and r > bet["m"] else -1
            b = {"m": bet["m"], "t": T(bet["m"]), "text": txt(bet["text"], 12), "resolve": r,
                 "resolve_t": T(r) if r >= 0 else None, "right": bool(bet.get("right")) if r >= 0 else None}
        turn = x.get("turn") if isinstance(x.get("turn"), dict) else {}
        tn = ({"m": turn["m"], "t": T(turn["m"]), "to": txt(turn.get("to"), 5)}
              if ok(turn.get("m")) and txt(turn.get("to"), 5) else None)
        plan["cast"].append({"user": user, "stance": txt(x.get("stance"), 5) or "regular",
                             "catchphrase": txt(x.get("catchphrase"), 5),
                             "pal": names.get(str(x.get("pal", "")).strip().lstrip("@").lower(), ""),
                             "pal_type": "bestie" if x.get("pal_type") == "bestie" else "rival",
                             "bet": b, "turn": tn})
    for x in plan["cast"]:
        if x["pal"] == x["user"]:
            x["pal"] = ""
    # a turn is an arc's payoff: at most two, not in the first fifth of the video, 30 s apart
    duration = moments[-1]["t"] if moments else 0
    turns: list[float] = []
    for x in sorted(plan["cast"], key=lambda x: (x["turn"] or {}).get("t", 1e9)):
        tn = x.get("turn")
        if tn and (len(turns) >= 2 or tn["t"] < max(30.0, 0.2 * duration)
                   or any(abs(tn["t"] - u) < 30 for u in turns)):
            x["turn"] = None
        elif tn:
            turns.append(tn["t"])

    pools = raw.get("pools")
    if language != "en" and isinstance(pools, dict):
        plan["pools"] = {k: [y for y in (txt(s, 6) for s in pools.get(k, [])[:12]) if y] for k in POOL_KEYS}
    return plan


# ---------- how each bet turned out (stored in the plan, so a player can show it without guessing) ----------

OUTCOMES = ("paid_off", "busted", "never_settled")


def bet_outcome(bet: dict) -> str:
    """paid_off / busted when the video settles the bet (resolve_t set), never_settled when it never does."""
    if bet.get("resolve_t") is None or bet.get("right") is None:
        return "never_settled"
    return "paid_off" if bet["right"] else "busted"


def settle_bets(plan: dict, msgs: list[dict], window: tuple[float, float] | None = None) -> None:
    """Write into every cast bet its outcome and when its lines really landed in the finished chat: said_t (the
    bettor's own bet line), settled_t (the payoff gloat or the roast) and, for a turn, turn.said_t. The writer
    tags those lines (generate: x["_beat"]); a line the guards later dropped, or that moved to someone else, leaves
    the time None. For a redo of one window only its lines are known: times outside it are kept as they were."""
    said: dict[str, float] = {}
    settled: dict[str, float] = {}
    turned: dict[str, float] = {}
    for x in sorted(msgs, key=lambda x: x["t"]):
        b = x.get("_beat")
        if not b:
            continue
        kind, owner = b
        if kind == "bet" and x["user"] == owner:
            said.setdefault(owner, round(x["t"], 2))
        elif kind in ("payoff", "roast"):
            settled.setdefault(owner, round(x["t"], 2))
        elif kind == "turn" and x["user"] == owner:
            turned.setdefault(owner, round(x["t"], 2))

    def keep(old, new):
        if window is None or new is not None:
            return new
        return None if isinstance(old, (int, float)) and window[0] <= old < window[1] else old
    for x in plan.get("cast") or []:
        u = x["user"]
        if isinstance(x.get("bet"), dict):
            b = dict(x["bet"])
            b["said_t"] = keep(b.get("said_t"), said.get(u))
            b["settled_t"] = keep(b.get("settled_t"), settled.get(u))
            b["outcome"] = bet_outcome(b)
            x["bet"] = b
        if isinstance(x.get("turn"), dict):
            x["turn"] = {**x["turn"], "said_t": keep(x["turn"].get("said_t"), turned.get(u))}


def carry_settled(old: dict, new: dict | None) -> dict:
    """A cast entry of the stored plan, with the landing times a redo of one window worked out (settle_bets)."""
    if not new:
        return old
    out = dict(old)
    if isinstance(old.get("bet"), dict) and isinstance(new.get("bet"), dict) and new["bet"].get("text") == old["bet"].get("text"):
        out["bet"] = {**old["bet"], **{k: new["bet"][k] for k in ("said_t", "settled_t", "outcome") if k in new["bet"]}}
    if isinstance(old.get("turn"), dict) and isinstance(new.get("turn"), dict) and "said_t" in new["turn"]:
        out["turn"] = {**old["turn"], "said_t": new["turn"]["said_t"]}
    return out


def _rising(items: list[tuple], t, gap: float) -> list[tuple]:
    """The longest subsequence (in list order) whose times t(item[0]) rise by at least `gap`; earliest on ties."""
    best: list[list[tuple]] = []
    for k, it in enumerate(items):
        prev = max((seq for seq in best[:k] if t(seq[-1][0]) + gap <= t(it[0])), key=len, default=[])
        best.append(prev + [it])
    return max(best, key=len, default=[])


def upgrade_plan(plan: dict | None, moments: list[dict], language: str = "en") -> dict:
    """Any stored plan -> the current shape. A plan from the first engine ({bits: [{bit, start, callbacks}],
    nicknames}) keeps its nicknames and its bits, turned into beats ("start it" / "call back to it")."""
    plan = dict(plan or {})
    if plan.get("version") == PLAN_VERSION:
        base = empty_plan(plan.get("language", language))
        base.update(plan)
        return base
    from .generate import clean_text
    out = empty_plan(language)
    out["nicknames"] = [clean_text(str(x)) for x in plan.get("nicknames", [])[:3] if clean_text(str(x))]
    n = len(moments)
    for b in plan.get("bits", []):
        if not isinstance(b, dict) or not clean_text(str(b.get("bit", ""))):
            continue
        idx = sorted({i for i in [b.get("start"), *(b.get("callbacks") or [])]
                      if isinstance(i, int) and not isinstance(i, bool) and 0 <= i < n})
        beats = [{"m": i, "t": round(moments[i]["t"], 2),
                  "do": "start this running bit" if j == 0 else "call back to this bit with a new angle"}
                 for j, i in enumerate(idx)]
        if beats:
            out["bits"].append({"bit": clean_text(str(b["bit"])), "start": idx[0], "callbacks": idx[1:],
                                "beats": beats})
    return out


# ---------- arrivals and exits ----------

def assign_presence(plan: dict, crowd: list[dict], duration: float, rng: random.Random, events: set[str]) -> None:
    """plan['presence'] = {user: [arrive_t, leave_t|None]}: a real chat's population changes. One or two regulars
    make an entrance late (plan['entrances']: their first line is "what did I miss"), one says bye and leaves early
    (plan['exits']), and a third of the quiet chatters drift in over time. Kept as is when the plan has it already
    (the editor's redo reuses the stored plan)."""
    if "presence" in plan and "entrances" in plan:
        return
    pres: dict[str, list] = {}
    entrances: list[str] = []
    exits: list[str] = []
    cast = {x["user"]: x for x in plan.get("cast", [])}
    mods = {u["name"] for u in crowd if u.get("role") == "mod"}

    def first_beat(user: str) -> float:
        x = cast.get(user) or {}
        ts = [v["t"] for v in (x.get("bet"), x.get("turn")) if v]
        return min(ts, default=duration)

    def last_beat(user: str) -> float:
        x = cast.get(user) or {}
        ts = [x["bet"]["resolve_t"] or x["bet"]["t"]] if x.get("bet") else []
        ts += [x["turn"]["t"]] if x.get("turn") else []
        return max(ts, default=0.0)

    if duration >= 90 and "latecomers" in events:
        n_late = 1 if duration < 240 else 2
        cands = [u for u in cast if u not in mods and first_beat(u) > duration * 0.3]
        if not cands:  # no free regular: a quiet chatter makes the entrance instead
            cands = [u["name"] for u in crowd if u["name"] not in cast and u["name"] not in mods
                     and u.get("role") not in ("real", "creator")]
        rng.shuffle(cands)
        for u in cands[:n_late]:
            lo, hi = duration * 0.22, min(duration * 0.55, first_beat(u) - 8)
            if hi > lo:
                pres[u] = [round(rng.uniform(lo, hi), 2), None]
                entrances.append(u)
    if duration >= 120 and "leavers" in events:
        cands = [u for u in cast if u not in pres and u not in mods and last_beat(u) < duration * 0.72]
        if cands:
            u = rng.choice(cands)
            lo = max(duration * 0.72, last_beat(u) + 10)
            if lo < duration * 0.93:
                pres[u] = [0.0, round(rng.uniform(lo, duration * 0.93), 2)]
                exits.append(u)
    quiet = [u["name"] for u in sorted(crowd, key=lambda u: u.get("weight", 0))
             if u["name"] not in cast and u["name"] not in mods and u["name"] not in pres
             and u.get("role") not in ("real", "creator")]
    for u in quiet[:len(quiet) // 3]:  # quiet chatters drift in: the chat grows a little over the video
        pres[u] = [round(rng.uniform(0, duration * 0.6), 2), None]
    plan["presence"], plan["entrances"], plan["exits"] = pres, entrances, exits


def present(pres: dict, user: str, t: float) -> bool:
    a, b = pres.get(user, (0.0, None))
    return a <= t and (b is None or t < b)


# ---------- per-chunk memory ----------

def memory(plan: dict, t: float, events: set[str], scheduled: dict | None = None) -> list[str]:
    """The compact state a chunk starting at `t` needs: what chat already lived through. ~60-150 tokens.
    `scheduled` (from directives) limits bets and bits to the ones chat was really told to voice: a bet nobody typed
    is never "remembered" (that is how bets used to turn up after their own outcome)."""
    out = []
    lore = [x for x in plan.get("lore", []) if x["t"] < t - 2][-8:]
    if lore:
        out.append("lore so far: " + " · ".join(f"{clock(x['t'])} {x['tag']}" for x in lore))
    bets = []
    said = set(scheduled["bets"]) if scheduled is not None else None
    for x in plan.get("cast", []):
        b = x.get("bet")
        if said is not None and x["user"] not in said:
            continue
        if b and b["t"] < t - 2:
            if b["resolve_t"] is not None and b["resolve_t"] < t - 2:
                bets.append(f"{x['user']} {clock(b['t'])} \"{b['text']}\" -> "
                            f"{'came true' if b['right'] else 'was wrong'} at {clock(b['resolve_t'])}")
            else:
                bets.append(f"{x['user']} {clock(b['t'])} \"{b['text']}\" (open)")
    polls_said = set(scheduled["polls"]) if scheduled is not None else None
    for p in plan.get("polls", []):
        if polls_said is not None and p["m"] not in polls_said:
            continue
        if p["t"] < t - 2:
            done = p["resolve_t"] is not None and p["resolve_t"] < t - 2
            bets.append(f"poll {clock(p['t'])} \"{p['ask']}\"" + (f" -> {p['outcome']}" if done else " (open)"))
    if bets:
        out.append("bets: " + " · ".join(bets[-6:]))
    turns = [f"{x['user']} {x['stance']} -> {x['turn']['to']} since {clock(x['turn']['t'])}"
             for x in plan.get("cast", []) if x.get("turn") and x["turn"]["t"] < t - 2]
    if turns:
        out.append("changed sides: " + " · ".join(turns))
    bits = []
    for k, b in enumerate(plan.get("bits", [])):
        when = (scheduled or {}).get("bits", {}).get(str(k)) if scheduled is not None else None
        past = [x for x in b["beats"] if x["t"] < t - 2 and (when is None or x["m"] in when)]
        if scheduled is not None and when is None:
            past = []
        if past:
            bits.append(f"B{k} {b['bit']} (last {clock(past[-1]['t'])}: {_words(past[-1]['do'], 8)})")
    if bits:
        out.append("bits running: " + " · ".join(bits))
    cp = plan.get("copypasta")
    if cp and cp["t"] < t - 2:
        out.append(f"copypasta from {clock(cp['t'])}: \"{_words(cp['text'], 12)}...\"")
    pres = plan.get("presence", {})
    later = [u for u in plan.get("entrances", []) if pres.get(u, (0, None))[0] > t + 4]
    gone = [u for u in plan.get("exits", []) if (pres.get(u, (0, None))[1] or 1e12) <= t]
    joined = [f"{u} ({clock(pres[u][0])})" for u in plan.get("entrances", []) if t - 2 >= pres.get(u, (0, None))[0] > 0]
    if joined:
        out.append("joined late: " + ", ".join(joined))
    if later:
        out.append("not here yet: " + ", ".join(later))
    if gone:
        out.append("left the stream (never write for them): " + ", ".join(gone))
    return out


# ---------- directives: the planned beats each moment carries into its chunk ----------

def _stance_mood(stance: str) -> tuple[str, ...]:
    s = stance.lower()
    if any(w in s for w in ("doubt", "hater", "skeptic", "critic", "cynic", "pessim", "hate")):
        return ("fail", "tense")
    if any(w in s for w in ("believ", "fan", "hype", "glaz", "devot", "stan", "loyal", "support")):
        return ("hype", "funny")
    return ()


BET_LEAD_S = 20.0  # a bet is typed at least this long before the moment that settles it

_BACKSEATER = re.compile(r"backseat|coach|tip|strateg|analyst|nerd|tactic|igl|shotcall|pro\b|expert|teacher", re.I)


def directives(moments: list[dict], plan: dict, style: dict, cfg: dict, rng: random.Random,
               window: tuple[float, float] | None = None, budget: int | None = None) -> None:
    """Attach m['_dirs'] (short '>>' lines for the writer) to every moment, and m['_beats'] beside them: who each
    line belongs to ({"kind", "owner", "pal", "target", "phrase", "text"}), so generate() puts a regular's bet, payoff,
    turn and catchphrase under that regular deterministically instead of trusting the writer's choice of user.

    Memory works when it is sparse: a few beats that land beat a checklist. So every candidate beat gets a priority
    (a bet paying off > a bit's setup and payoff > the creator asking chat > a lore callback > an escalation > a
    catchphrase > a rivalry thread > a backseater), and only the best `budget` survive (~15% of the AI lines), at
    most two per moment."""
    c = cfg["chat"]
    events: set[str] = cfg.get("_events", set(EVENT_TYPES))
    humor, helpful = float(c.get("humor", 0.6)), float(c.get("helpfulness", 0.3))
    flav = style.get("events", {})
    n = len(moments)
    cands: list[tuple[float, int, str, dict]] = []  # (priority, moment, text, owner meta); lower = more important
    lo, hi = window or (-1e9, 1e9)
    inwin = lambda i: lo - 2 <= moments[i]["t"] < hi + 2  # noqa: E731
    pres = plan.get("presence", {})

    def add(i: int, prio: float, line: str, kind: str = "", owner: str | None = None, **meta) -> None:
        if 0 <= i < n:
            cands.append((prio + rng.random() * 0.01, i, line,  # tiny jitter: stable but no fixed favourites
                          {"kind": kind, "owner": owner, **{k: v for k, v in meta.items() if v}}))

    for k, b in enumerate(plan.get("bits", [])):
        for j, bt in enumerate(b["beats"]):
            stage = "setup" if j == 0 else ("payoff" if j == len(b["beats"]) - 1 else "escalate")
            add(bt["m"], 1 if stage != "escalate" else 4,
                f"B{k} \"{b['bit']}\" {stage}, in chat's own words: {bt['do']}", "bit", bit=str(k), stage=stage)
    def bet_moment(u: str, bet: dict) -> int | None:
        """Where the bet is typed: its own moment if the bettor is in chat and it comes BET_LEAD_S+ before the
        moment that settles it, else the latest moment that does (within 2 minutes of it), else nowhere."""
        r = bet["resolve"]
        if r < 0:
            return bet["m"] if present(pres, u, moments[bet["m"]]["t"]) else None
        tr = moments[r]["t"]
        ok_ = lambda i: present(pres, u, moments[i]["t"]) and tr - moments[i]["t"] >= BET_LEAD_S  # noqa: E731
        if 0 <= bet["m"] < r and ok_(bet["m"]):
            return bet["m"]
        alts = [i for i in range(r) if ok_(i) and tr - moments[i]["t"] <= 120]
        return max(alts, key=lambda i: (not moments[i].get("static"), i), default=None)

    bettors = [x for x in plan.get("cast", []) if x.get("bet")]
    bettors.sort(key=lambda x: (x["bet"]["resolve"] < 0, rng.random()))  # bets that pay off first
    for x in bettors[:max(2, len(plan.get("cast", [])) // 2)]:
        u, bet = x["user"], dict(x["bet"])
        m0 = bet_moment(u, bet)
        if m0 is None:  # can't be said in time: no bet, and no payoff for a bet nobody heard
            continue
        if m0 != bet["m"]:
            bet["m"], bet["t"] = m0, round(moments[m0]["t"], 2)
            x["bet"] = {**x["bet"], "m": m0, "t": bet["t"]}  # the plan (and chat memory) say when it really is
        if bet["resolve"] >= 0:
            add(bet["m"], 0, f"{u} bets, typed their way: \"{bet['text']}\" (tag prediction)", "bet", u,
                text=bet["text"])
            if bet["right"]:
                add(bet["resolve"], 0, f"{u}'s bet from {clock(bet['t'])} (\"{bet['text']}\") came true: {u} gloats, "
                    f"'called it' / 'told you at {clock(bet['t'])}' (tag callback)", "payoff", u, text=bet["text"])
            else:
                add(bet["resolve"], 0, f"{u}'s bet from {clock(bet['t'])} (\"{bet['text']}\") was wrong: someone "
                    f"roasts {u} (reply_to {u}), then {u} copes (2 messages, tag callback)", "roast", u,
                    text=bet["text"])
        else:
            add(bet["m"], 3, f"{u} bets, typed their way: \"{bet['text']}\" (tag prediction)", "bet", u,
                text=bet["text"])
    for x in plan.get("cast", []):
        if x.get("turn"):
            add(x["turn"]["m"], 0, f"{x['user']} flips from {x['stance']} to {x['turn']['to']} because of this, "
                "and says so", "turn", x["user"], text=x["turn"]["to"])
    for p in plan.get("polls", []) if "polls" in events else []:
        add(p["m"], 1, f"a chatter asks chat: \"{p['ask']}\" -> 1-2 others give odds or votes (tag prediction)", "poll")
        if p["resolve"] >= 0:
            add(p["resolve"], 2, f"the poll from {clock(p['t'])} (\"{p['ask']}\") resolves: {p['outcome']} -> "
                "chat reacts to who called it (tag callback)")
    cp = plan.get("copypasta")
    if cp and "copypasta" in events:
        add(cp["m"], 1, f"a copypasta just got posted (\"{_words(cp['text'], 10)}...\"): one chatter reacts to it, "
            "don't repeat it")
    for u in plan.get("entrances", []) if n else []:
        a = pres.get(u, (0, None))[0]
        if a > 0:
            i = next((j for j in range(n) if moments[j]["t"] >= a), n - 1)  # the opener lands just before this
            add(i, 0, f"{u} just joined and asked what they missed (already posted: don't write it) -> 1-2 OTHER "
                f"chatters answer {u} (reply_to {u}) with a funny, biased one-line recap of the lore", "answer_to",
                target=u)

    # the creator asked something: chat answers (questions to chat matter most; others are a joke opportunity)
    last_q = -1e9
    for i, m in enumerate(moments):
        q = m.get("_asks")
        if not q or "questions" not in events:
            continue
        to_chat = bool(m.get("_asks_chat"))
        if m["t"] - last_q >= (8 if to_chat else 20) and (to_chat or is_yes_no(q)):
            last_q = m["t"]
            who = "" if to_chat else " (asked someone else; chat answers anyway)"
            add(i, 2 if to_chat else 4, f"streamer asked \"{_words(q, 18)}\"{who} -> 1-2 chatters answer it, "
                "ideally with a joke or a disagreement (tag answer)")

    for x in plan.get("lore", []):
        later = [i for i in range(n) if moments[i]["t"] >= x["t"] + 25]
        if later:
            quiet = [i for i in later if moments[i].get("static") or moments[i]["hype"] <= 4] or later
            for i in rng.sample(quiet, min(1 + (rng.random() < humor * 0.3), len(quiet))):
                add(i, 3, f"callback: someone brings back {clock(x['t'])} \"{x['tag']}\" (cite the time or the "
                    "name, new angle, tag callback)")
    for x in plan.get("cast", []):
        if x.get("catchphrase"):
            moods = _stance_mood(x["stance"])
            cand = [i for i in range(n) if not moments[i].get("static") and present(pres, x["user"], moments[i]["t"])
                    and (not moods or moments[i]["mood"] in moods)]
            picks: list[int] = []
            for i in sorted(rng.sample(cand, min(len(cand), 6))):
                if all(abs(moments[i]["t"] - moments[j]["t"]) >= 70 for j in picks):
                    picks.append(i)
            for k, i in enumerate(picks[:2]):
                add(i, 5 + k, f"{x['user']} drops their catchphrase \"{x['catchphrase']}\"", "catchphrase", x["user"],
                    phrase=x["catchphrase"])
        if x.get("pal") and "threads" in events:
            mid = [i for i in range(n) if 3 <= moments[i]["hype"] <= 7
                   and present(pres, x["user"], moments[i]["t"]) and present(pres, x["pal"], moments[i]["t"])]
            if mid:
                kind = "bestie" if x["pal_type"] == "bestie" else "rival"
                add(rng.choice(mid), 6, f"{x['user']} and their {kind} {x['pal']} go back and forth, 2-3 messages "
                    "(reply_to each other)", "thread", x["user"], pal=x["pal"])
    gap_bs = max(30.0, 90 - 60 * helpful)
    last_bs, last_th = -1e9, -1e9
    bs_flavor = flav.get("backseat") or "backseats the streamer"
    tip = helpful >= 0.5
    backseaters = [x["user"] for x in plan.get("cast", []) if _BACKSEATER.search(x.get("stance") or "")]
    for i, m in enumerate(moments):
        if m.get("static"):
            continue
        if ("backseat" in events and m["t"] - last_bs >= gap_bs and (m["mood"] == "tense" or 4 <= m["hype"] <= 7)
                and rng.random() < 0.6):
            last_bs = m["t"]
            who = next((u for u in backseaters if present(pres, u, m["t"])), None)  # the cast's backseater, in voice
            one = f"{who}" if who else "one chatter"
            add(i, 2.5 if tip else 6, (f"tip: {one} {bs_flavor}: a genuinely useful read of what's on screen or "
                                       "said, nothing invented (tag tip)") if tip else f"backseat: {one} {bs_flavor}",
                "backseat", who)
        elif "threads" in events and m.get("hooks") and m["t"] - last_th >= 70 and rng.random() < 0.5:
            last_th = m["t"]
            add(i, 7, f"thread: two chatters disagree about {_words(str(m['hooks'][0]), 6)} "
                "(3 messages, alternating reply_to)")

    if budget is None:
        budget = max(6, round(n * 0.45))
    per: list[list[tuple[str, dict]]] = [[] for _ in range(n)]
    used = 0
    for prio, i, text, meta in sorted(cands, key=lambda c: (c[0], c[1])):
        if used >= budget:
            break
        if len(per[i]) < 2:
            per[i].append((text, meta))
            used += 1
    # a payoff needs its bet, a bit needs its setup: drop what lost its first half to the budget or the 2-a-moment cap
    chosen = [(i, b) for i in range(n) for _, b in per[i]]
    bets = {b["owner"] for _, b in chosen if b.get("kind") == "bet"}
    setups = {b["bit"] for _, b in chosen if b.get("kind") == "bit" and b.get("stage") == "setup"}
    for i in range(n):
        per[i] = [(t, b) for t, b in per[i]
                  if not (b.get("kind") in ("payoff", "roast") and b.get("owner") not in bets)
                  and not (b.get("kind") == "bit" and b.get("bit") not in setups)]
    for x in plan.get("cast", []):  # the plan lists the bets chat really makes, nothing it never says
        if x.get("bet") and x["user"] not in bets:
            x["bet"] = None
    sched = {"bets": sorted(bets), "bits": {}, "polls": []}
    for i in range(n):
        for _, b in per[i]:
            if b.get("kind") == "bit":
                sched["bits"].setdefault(str(b["bit"]), []).append(i)
            elif b.get("kind") == "poll":
                sched["polls"].append(i)
    cfg["_scheduled"] = sched  # write_bursts' chat memory only remembers what chat was really told to do
    for i, m in enumerate(moments):
        mine = per[i] if inwin(i) else []
        m["_dirs"], m["_beats"] = [t for t, _ in mine], [b for _, b in mine]
