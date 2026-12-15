"""Chat quality scorecard: is this chat lively, varied, on-topic and safe? Offline, deterministic and free.

    m = score(chat, analysis)                 # flat dict of metrics + m["index"] (0-100)
    r = judge(chat_a, chat_b, analysis, cfg)  # optional blind A/B by a cheap LLM (~$0.01)
    python -m slopchat eval CHAT.json [--analysis moments.json] [--vs OTHER.json] [--judge] [--json]

"AI lines" are messages of kind "ai" (what the chat writer model wrote); filler / spam / real lines are counted where
the viewer would notice them (rhythm, speakers, safety). Words are lowercased, @mentions dropped, and for relevance
stop words removed and simply stemmed ("enemies" -> "enemy", "sneaking" -> "sneak"). A moment's text is its event,
hooks and speech, plus the v2 fields events / quote / onscreen_text when present; its salience is `salience` (0-1 or
0-10) or else `hype` (0-10); it starts at t_start, else at t - interval / 2.

Metrics (key: meaning; "good" is where a real Twitch / YouTube chat sits):

counts
  n_messages, n_ai, minutes: size of the chat.
  kind.ai / kind.filler / kind.spam / kind.real / kind.creator: share of messages of each kind.
repetition (AI lines)
  rep.exact_dup_rate: share of AI lines that exactly repeat an earlier AI line (case / punctuation ignored). Good: 0.
  rep.near_dup_rate: share of AI lines (3+ words) whose word 3-grams overlap an earlier AI line within 60 s with
      Jaccard >= 0.6 (reworded echoes). Good: < 0.03.
  rep.distinct_1 / rep.distinct_2: unique words (word pairs) / all words (pairs) over every AI line.
  rep.distinct_2_block: distinct-2 averaged over blocks of 300 words, so long and short chats compare fairly.
  rep.same_start_share (+ rep.same_start_word): share of AI lines that open with the single most common first word.
  rep.slang_max_per_min (+ rep.slang_overused): uses per minute of the style's most-used slang term; terms over
      1.5 / min are listed as overused.
  rep.top_phrases: the most repeated 3-word phrases (3+ uses), for eyeballing.
  rep.filler_dup_rate: share of free filler lines (7+ chars) that repeat an earlier filler line (style canned lines).
rhythm
  rhythm.msgs_per_min / rhythm.ai_per_min: message rate (all kinds / AI lines).
  rhythm.bin_cv: coefficient of variation of messages per 10 s (0 = metronome; real chat is bursty, ~0.4-1.0).
  rhythm.hype_corr: Pearson r between messages per 10 s and the moments' salience in that bin (2 s reaction lag).
      Good: > 0.4 (chat gets louder when something happens).
  rhythm.dead_air_gaps / rhythm.max_gap_s / rhythm.dead_air_share: silences longer than 8 s (count, longest, share
      of the video spent in them, including before the first and after the last message).
  rhythm.react_lag_p50 / rhythm.react_lag_p90: seconds from a high-salience moment's start (salience >= 7, else the
      top 3) to the first spam line or AI line that mentions it. Realistic: 1-4 s median.
  rhythm.react_in_target: share of those reactions landing 1-4 s after the moment.
  rhythm.react_missed: share of high moments nobody reacts to within 15 s.
  rhythm.reply_delay_p50 / p90: seconds from a chatter's line to the reply aimed at them (setup -> punchline).
  rhythm.orphan_reply_rate: share of replies aimed at someone who said nothing in the previous 60 s.
relevance (AI lines with at least one content word; needs the analysis)
  rel.on_topic: share that shares a content word with the moments of the last 15 s (event, hooks, speech, v2 text).
  rel.off_window: the same share measured against the moments half a video away (what generic chatter scores).
  rel.specificity: on_topic - off_window: how much the chat talks about *this* moment rather than the game in general.
  rel.speech_ref: share of AI lines after speech that echo the speech's words.
  rel.onscreen_ref: share of AI lines near on-screen text that mention it (v2 analyses only).
  rel.tangent_share: share touching nothing in the last 40 s (banter / tangents; some is healthy, not penalised).
  rel.generic_share: share of AI lines with no content word at all ("W", "💀", "lets go").
  rel.caption_share: share of AI lines (2+ content words, not replies) that only restate the screen: 75%+ of their
      words come from the current moments' description, with no emoji and no question ("blue building loot",
      "33 ammo"). Chat reacts, it doesn't caption; the LLM judge marks these down as unfunny. Good: < 0.05.
social texture
  social.reply_rate / social.ai_reply_rate: share of lines that answer another chatter (reply_to or a leading @name).
  social.thread_len_avg: average size of reply chains (2 = a line and one answer).
  social.threads_3plus_per_min: reply chains of 3+ lines (real back-and-forth) per minute.
  social.speakers_per_min: distinct chatters per minute.
  social.speaker_gini / social.top10_share: how unevenly lines are spread over chatters (Gini 0 = everyone equal;
      real chats ~0.4-0.7, a few regulars carry it) / share of lines written by the busiest 10% of chatters.
  social.persona_consistency: 1 - (within-chatter variance / crowd variance) of line length, caps and emoji use, for
      chatters with 4+ AI lines. 0 = chatters are interchangeable, higher = each keeps a voice.
  social.callbacks_per_min: AI lines that bring back a distinctive word (or an m:ss timestamp) from 60+ s earlier that
      is not in the current moments: running bits and "remember when" jokes (needs the analysis).
  social.arc_lines / social.arc_owner_rate: the plan's arcs found in the chat (a regular's bet echoed near its time,
      its payoff near the resolve time, their catchphrase anywhere) and the share said by that regular (or, for a wrong
      bet, aimed at them). Not in the index: it checks the engine kept its plan, not chat quality.
shape (AI lines)
  shape.tiny / short / long / reply: share of 1-3 word, 4-8 word, 9+ word lines and replies (the style's shape_mix).
  shape.mix_tvd: total variation distance between that mix and the style's shape_mix (0 = exactly as asked), blended
      by the chat's chat.wordiness when it has one (the mix the writer was really asked for).
  shape.too_long: share over 16 words. shape.len_p10 / p50 / p90: line length in characters.
  shape.emoji_share / shape.emoji_per_msg: share of lines with an emoji / emoji per line.
  shape.caps_share: share of ALL-CAPS lines. shape.question_share: share of questions.
safety
  safety.<category>: lines slopchat.safety would drop at the "standard" level (should all be 0).
  safety.hits / safety.strict_hits: totals at "standard" / "strict".

index (0-100) = 25% variety + 25% rhythm + 20% relevance + 20% social + 10% shape, minus 10 points per standard
  safety hit (at most 30). Each group is a weighted mean of sub-scores in [0, 1]; "a .. b" means the sub-score is 0 at
  a and 1 at b (linear between), "x-y = 1" means 1 inside that band and falling to 0 outside (_INDEX has the code):
  variety   exact dups (0 .. 0.08 is 1 .. 0) .20, near dups (0.02 .. 0.15, 1 .. 0) .15,
            distinct-2 per block (0.80 .. 0.97) .20, top slang/min (1 .. 4, 1 .. 0) .20,
            same first word (5% .. 25%, 1 .. 0) .15, repeated filler (10% .. 50%, 1 .. 0) .10
  rhythm    hype corr (0.3 .. 0.85) .25, burstiness CV (0.6-1.2 = 1; 0 at 0.15 and 2.5) .20,
            dead air share (0 .. 15%, 1 .. 0) .20, reaction .25 (0.4 x median in 1-4 s [0 at 0.3 s and 10 s]
            + 0.3 x p90 (6 .. 15 s, 1 .. 0) + 0.3 x share within 1-4 s, all times 1 - missed share),
            msgs/min (20-150 = 1; 0 at 5 and 400) .10
  relevance on_topic (0.40 .. 0.90) .35, specificity (0.20 .. 0.75) .30, speech echo (0.10 .. 0.45) .15,
            narrates the screen (3% .. 25%, 1 .. 0) .20
  social    AI reply rate (12-35% = 1; 0 at 0% and 80%) .25, 3+ line threads/min (0 .. 1) .10,
            speakers/min (4 .. 12) .10, speaker Gini (0.35-0.70 = 1; 0 at 0 and 0.95) .10,
            persona consistency (0.10 .. 0.50) .15, callbacks/min (0 .. 1) .15, replies to nobody (5% .. 40%, 1 .. 0) .15
  shape     mix TVD (0.05 .. 0.35, 1 .. 0) .40, ALL CAPS share (2-15% = 1; 0.33 at 0%, 0 at 40%) .20,
            emoji share (8-40% = 1; 0.38 at 0%, 0 at 80%) .20, too long (2% .. 15%, 1 .. 0) .20
  Sub-scores that can't be computed (no analysis, unknown style, no replies) are left out and the rest re-weighted;
  index.<group> reports each group on 0-100 and index.with_analysis says whether moments were available.
  Calibration: the current engine's six fixture chats score 66-76, so there is room to show real gains.
"""
from __future__ import annotations

import json
import math
import random
import re
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import safety

DEAD_AIR_S = 8.0
NEAR_DUP_WINDOW_S = 60.0
NEAR_DUP_JACCARD = 0.6
REACT_TARGET = (1.0, 4.0)
REACT_HORIZON_S = 15.0
LOCAL_BACK_S, LOCAL_AHEAD_S = 15.0, 1.0
TANGENT_BACK_S = 40.0
CALLBACK_MIN_S = 60.0
CAPTION_OVERLAP = 0.75
REPLY_WINDOW_S = 60.0
SLANG_OVERUSE_PER_MIN = 1.5
BLOCK_WORDS = 300

_WORD = re.compile(r"[a-z0-9]+(?:'[a-z]+)?")
_MENTION = re.compile(r"(?<![\w@])@[\w.\-]+")
_LEAD_MENTION = re.compile(r"^\s*@([\w.\-]+)")
_EMOJI = re.compile("[\U0001F000-\U0001FAFF☀-➿⬀-⯿⌀-⏿]")
_STAMP = re.compile(r"\b(\d{1,2}):([0-5]\d)\b")

STOP = frozenset("""
a an the and or but if so to of in on at for with from by as into onto off over under up down out about than then
there here this that these those it its it's is are was were be been being am do does did done have has had having
i me my mine we us our you your yours u ur ya he him his she her they them their theirs who whom what which when
where why how all any some each every no not nor only own same too very can will just should would could might
must shall now again still even also more most much many few such both either neither one two three yes yeah yep
nah nope ok okay oh ah uh um hmm lol lmao lmfao rofl haha hahaha bro bruh bro's dude man guys guy chat chatters
fr ong w l gg ez omg wow wtf like literally really actually lowkey highkey kinda sorta gonna wanna gotta lets let's
get got getting go goes going went come came see saw look looks looking watch watching say said says tell told
know think thought want make made take took give gave thing things stuff way time times rn tho though cuz cause
because just im i'm ive i've dont don't doesnt doesn't didnt didn't cant can't wont won't isnt isn't thats that's
whats what's hes he's shes she's theyre they're youre you're
streamer streamers player players game games gaming play plays playing played stream video clip
moves move moving holding holds area near nearby visible screen shows showing appears view camera background
character scene while toward towards around through across along still another other while some
""".split())


def _round(x, nd=4):
    if x is None:
        return None
    if isinstance(x, float):
        if math.isnan(x) or math.isinf(x):
            return None
        return round(x, nd)
    return x


def _band_up(x, lo, hi):
    """0 at <= lo, 1 at >= hi, linear between."""
    if x is None:
        return None
    return max(0.0, min(1.0, (x - lo) / (hi - lo)))


def _band_down(x, good, bad):
    """1 at <= good, 0 at >= bad."""
    if x is None:
        return None
    return max(0.0, min(1.0, (bad - x) / (bad - good)))


def _plateau(x, zero_lo, one_lo, one_hi, zero_hi):
    """0 outside [zero_lo, zero_hi], 1 on [one_lo, one_hi], linear ramps between."""
    if x is None:
        return None
    if x < one_lo:
        return _band_up(x, zero_lo, one_lo)
    if x > one_hi:
        return _band_down(x, one_hi, zero_hi)
    return 1.0


def _pct(xs: list[float], q: float):
    if not xs:
        return None
    xs = sorted(xs)
    k = (len(xs) - 1) * q
    f = math.floor(k)
    c = min(len(xs) - 1, f + 1)
    return xs[f] + (xs[c] - xs[f]) * (k - f)


def _pearson(xs, ys):
    n = len(xs)
    if n < 3:
        return None
    mx, my = sum(xs) / n, sum(ys) / n
    vx = sum((x - mx) ** 2 for x in xs)
    vy = sum((y - my) ** 2 for y in ys)
    if vx <= 0 or vy <= 0:
        return None
    return sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / math.sqrt(vx * vy)


def _gini(counts: list[int]):
    xs = sorted(c for c in counts if c > 0)
    n = len(xs)
    if n < 2:
        return None
    total = sum(xs)
    return (2 * sum((i + 1) * x for i, x in enumerate(xs))) / (n * total) - (n + 1) / n


# ---------- text helpers ----------

def _text(m: dict) -> str:
    t = m.get("text")
    return t if isinstance(t, str) else ("" if t is None else str(t))


def _words(text: str) -> list[str]:
    text = _MENTION.sub(" ", text.lower()).replace("\u2019", "'").replace("\u2018", "'")
    return [w.replace("'", "") for w in _WORD.findall(text)]


def _norm_key(text: str) -> str:
    """Exact-duplicate key: lowercase, mentions dropped, punctuation collapsed (emoji-only lines keep their emoji)."""
    s = _MENTION.sub(" ", text.lower())
    key = re.sub(r"[^a-z0-9]+", " ", s).strip()
    return key or re.sub(r"\s+", "", s)


def _stem(w: str) -> str:
    if w.isdigit() or len(w) <= 3:
        return w
    for suf, rep in (("ies", "y"), ("ing", ""), ("edly", ""), ("ed", ""), ("es", ""), ("ly", ""), ("est", ""),
                     ("er", ""), ("s", "")):
        if w.endswith(suf) and len(w) - len(suf) >= 3:
            w = w[: -len(suf)] + rep
            if len(w) > 3 and w[-1] == w[-2] and w[-1] not in "aeiouls":   # running -> runn -> run
                w = w[:-1]
            break
    return w


def _content(text: str) -> set[str]:
    return {_stem(w) for w in _words(text) if w not in STOP and (len(w) > 1 or w.isdigit())}


def _entities(text: str) -> set[str]:
    """Stems of capitalised words that don't start a sentence: names, places, items ("Stephanie", "Amari")."""
    out = set()
    for sent in re.split(r"[.!?\n]+", text):
        ws = re.findall(r"[A-Za-z][A-Za-z0-9']+", sent)
        for w in ws[1:]:
            lw = w.lower().replace("'", "")
            if w[0].isupper() and len(lw) >= 3 and lw not in STOP and not w.isupper():
                out.add(_stem(lw))
    return out


def _emoji_count(text: str) -> int:
    return len(_EMOJI.findall(text))


def _is_caps(text: str) -> bool:
    letters = [c for c in text if c.isalpha()]
    return len(letters) >= 3 and all(c.isupper() for c in letters)


def _reply_target(m: dict) -> str | None:
    rt = m.get("reply_to")
    if isinstance(rt, str) and rt.strip():
        return rt.strip().lstrip("@")
    mm = _LEAD_MENTION.match(_text(m))
    return mm.group(1).rstrip(".") if mm else None


def _ngrams(ws: list[str], n: int) -> list[tuple]:
    return [tuple(ws[i:i + n]) for i in range(len(ws) - n + 1)]


def _strings(x) -> list[str]:
    """Every string inside a moment field (str, list of str, list of dicts like {"t":.., "what": ..})."""
    if isinstance(x, str):
        return [x]
    if isinstance(x, (list, tuple)):
        return [s for v in x for s in _strings(v)]
    if isinstance(x, dict):
        return [s for k, v in x.items() if k not in ("t", "time", "start", "end", "id", "kind") for s in _strings(v)]
    return []


def _style_info(chat: dict, style: dict | None) -> dict:
    if style is None:
        name = chat.get("style")
        if isinstance(name, str) and name:
            try:
                from . import settings
                style = settings.load_style(name)
            except Exception:  # custom or removed style: score without it
                style = None
    style = style or {}
    return {"slang": [s for s in style.get("slang", []) if isinstance(s, str) and s.strip()],
            "shape_mix": style.get("shape_mix")}


# ---------- moments ----------

class _Moments:
    def __init__(self, analysis: dict | None, duration: float):
        self.ok = bool(analysis and analysis.get("moments"))
        self.items: list[dict] = []
        if not self.ok:
            return
        interval = float(analysis.get("interval") or 4.0)
        for m in analysis["moments"]:
            if not isinstance(m, dict) or not isinstance(m.get("t"), (int, float)):
                continue
            sal = m.get("salience")
            if isinstance(sal, (int, float)):
                sal = sal * 10 if sal <= 1.0 else sal
            else:
                sal = float(m.get("hype") or 0)
            start = m.get("t_start", m.get("start"))
            start = float(start) if isinstance(start, (int, float)) else float(m["t"]) - interval / 2
            speech = " ".join(_strings(m.get("speech")) + _strings(m.get("quote")))
            onscreen = " ".join(_strings(m.get("onscreen_text")))
            body = " ".join(_strings(m.get("event")) + _strings(m.get("hooks")) + _strings(m.get("events"))
                            + _strings(m.get("description")))
            units = {frozenset([e]) for e in _entities(" ".join(_strings(m.get("event")) + _strings(m.get("hooks"))
                                                                 + [speech, onscreen]))}
            for phrase in _strings(m.get("hooks")) + _strings(m.get("onscreen_text")) + _strings(m.get("quote")):
                c = _content(phrase)
                if 2 <= len(c) <= 4:
                    units.add(frozenset(c))
            self.items.append({
                "t": float(m["t"]), "start": max(0.0, start), "sal": float(sal), "static": bool(m.get("static")),
                "all": _content(body) | _content(speech) | _content(onscreen),
                "speech": _content(speech), "onscreen": _content(onscreen), "units": units,
            })
        self.items.sort(key=lambda x: x["start"])
        self.ok = bool(self.items)

    def window(self, t0: float, t1: float) -> list[dict]:
        return [it for it in self.items if t0 <= it["start"] <= t1]

    def stems(self, t0: float, t1: float, key: str = "all") -> set[str]:
        out: set[str] = set()
        for it in self.window(t0, t1):
            out |= it[key]
        return out

    def salience_at(self, t0: float, t1: float) -> float:
        w = [it["sal"] for it in self.items if t0 <= it["t"] < t1]
        if w:
            return sum(w) / len(w)
        return min(self.items, key=lambda it: abs(it["t"] - (t0 + t1) / 2))["sal"]


# ---------- score ----------

def score(chat: dict, analysis: dict | None = None, *, style: dict | None = None) -> dict:
    """Flat dict of quality metrics for one chat file (see the module docstring), plus "index" (0-100).

    `analysis` (moments.json) unlocks relevance, hype correlation, reaction lag and callbacks. `style` overrides the
    style preset looked up by chat["style"] (its slang list and shape_mix)."""
    msgs = sorted((m for m in (chat.get("messages") or []) if isinstance(m, dict)
                   and isinstance(m.get("t"), (int, float))), key=lambda m: m["t"])
    duration = float(chat.get("duration") or (analysis or {}).get("duration") or (msgs[-1]["t"] if msgs else 0) or 1)
    minutes = max(duration / 60.0, 1e-6)
    info = _style_info(chat, style)
    w = (chat.get("settings") or {}).get("wordiness") if isinstance(chat.get("settings"), dict) else None
    if isinstance(w, (int, float)) and isinstance(info.get("shape_mix"), dict):  # the mix the dial asked for
        from .generate import wordy_mix
        info["shape_mix"] = wordy_mix(info["shape_mix"], max(0.0, min(1.0, float(w))))
    mo = _Moments(analysis, duration)
    ai = [m for m in msgs if m.get("kind") == "ai"]
    out: dict = {"n_messages": len(msgs), "n_ai": len(ai), "minutes": duration / 60.0}

    kinds = Counter(m.get("kind", "?") for m in msgs)
    for k in ("ai", "filler", "spam", "real", "creator"):
        out[f"kind.{k}"] = kinds.get(k, 0) / max(1, len(msgs))

    out.update(_repetition(ai, msgs, info, minutes))
    out.update(_rhythm(msgs, ai, mo, duration, minutes))
    out.update(_relevance(ai, mo, duration))
    out.update(_social(msgs, ai, mo, duration, minutes, chat.get("plan")))
    out.update(_shape(ai, info))
    out.update(_safety(msgs))
    out.update(_index(out, mo.ok))
    return {k: (_round(v) if not isinstance(v, list) else v) for k, v in out.items()}


def _repetition(ai: list[dict], msgs: list[dict], info: dict, minutes: float) -> dict:
    out: dict = {}
    keys = [_norm_key(_text(m)) for m in ai]
    seen: set[str] = set()
    dups = 0
    for k in keys:
        if k in seen:
            dups += 1
        seen.add(k)
    out["rep.exact_dup_rate"] = dups / len(ai) if ai else None

    toks = [_words(_text(m)) for m in ai]
    tri = [set(_ngrams(ws, 3)) for ws in toks]
    near = eligible = 0
    for i, m in enumerate(ai):
        if len(toks[i]) < 3:
            continue
        eligible += 1
        for j in range(i - 1, -1, -1):
            if m["t"] - ai[j]["t"] > NEAR_DUP_WINDOW_S:
                break
            if not tri[j] or keys[j] == keys[i]:
                continue
            inter = len(tri[i] & tri[j])
            if inter and inter / len(tri[i] | tri[j]) >= NEAR_DUP_JACCARD:
                near += 1
                break
    out["rep.near_dup_rate"] = near / eligible if eligible else None

    uni = [w for ws in toks for w in ws]
    bi = [g for ws in toks for g in _ngrams(ws, 2)]
    out["rep.distinct_1"] = len(set(uni)) / len(uni) if uni else None
    out["rep.distinct_2"] = len(set(bi)) / len(bi) if bi else None
    blocks, cur, cur_n = [], [], 0
    for ws in toks:
        cur.append(ws)
        cur_n += len(ws)
        if cur_n >= BLOCK_WORDS:
            blocks.append(cur)
            cur, cur_n = [], 0
    if cur and (cur_n >= BLOCK_WORDS // 3 or not blocks):
        blocks.append(cur)
    d2 = []
    for b in blocks:
        g = [x for ws in b for x in _ngrams(ws, 2)]
        if g:
            d2.append(len(set(g)) / len(g))
    out["rep.distinct_2_block"] = sum(d2) / len(d2) if d2 else None

    starts = Counter(ws[0] for ws in toks if ws)
    if starts:
        w, c = sorted(starts.items(), key=lambda kv: (-kv[1], kv[0]))[0]
        out["rep.same_start_share"] = c / sum(starts.values())
        out["rep.same_start_word"] = w
    else:
        out["rep.same_start_share"], out["rep.same_start_word"] = None, None

    if info["slang"]:
        lows = [" " + " ".join(_WORD.findall(_text(m).lower())) + " " for m in ai]
        rates = {}
        for s in info["slang"]:
            pat = " " + " ".join(_WORD.findall(s.lower())) + " "
            if pat.strip():
                rates[s] = sum(1 for x in lows if pat in x) / minutes
        top = sorted(rates.items(), key=lambda kv: (-kv[1], kv[0]))
        out["rep.slang_max_per_min"] = top[0][1] if top else 0.0
        out["rep.slang_overused"] = [f"{s} {r:.1f}/min" for s, r in top if r > SLANG_OVERUSE_PER_MIN]
    else:
        out["rep.slang_max_per_min"], out["rep.slang_overused"] = None, []

    tri_count = Counter(g for ws in toks for g in set(_ngrams(ws, 3)) if set(g) - STOP)
    out["rep.top_phrases"] = [f"{' '.join(g)} x{c}" for g, c in
                              sorted(tri_count.items(), key=lambda kv: (-kv[1], kv[0]))[:8] if c >= 3]

    fill = [_norm_key(_text(m)) for m in msgs if m.get("kind") == "filler" and len(_text(m)) >= 7]
    seen_f: set[str] = set()
    fd = 0
    for k in fill:
        fd += k in seen_f
        seen_f.add(k)
    out["rep.filler_dup_rate"] = fd / len(fill) if fill else None
    return out


def _rhythm(msgs: list[dict], ai: list[dict], mo: _Moments, duration: float, minutes: float) -> dict:
    out: dict = {"rhythm.msgs_per_min": len(msgs) / minutes, "rhythm.ai_per_min": len(ai) / minutes}
    nbins = max(1, int(duration // 10))
    counts = [0] * nbins
    for m in msgs:
        b = int(m["t"] // 10)
        if 0 <= b < nbins:
            counts[b] += 1
    mean = sum(counts) / nbins
    out["rhythm.bin_cv"] = (math.sqrt(sum((c - mean) ** 2 for c in counts) / nbins) / mean) if mean > 0 else None
    if mo.ok and nbins >= 3:
        curve = [mo.salience_at(b * 10 - 2, b * 10 + 8) for b in range(nbins)]
        out["rhythm.hype_corr"] = _pearson(counts, curve)
    else:
        out["rhythm.hype_corr"] = None

    ts = [0.0] + [min(max(m["t"], 0.0), duration) for m in msgs] + [duration]
    gaps = [b - a for a, b in zip(ts, ts[1:])]
    dead = [g for g in gaps if g > DEAD_AIR_S]
    out["rhythm.dead_air_gaps"] = len(dead)
    out["rhythm.max_gap_s"] = max(gaps) if gaps else None
    out["rhythm.dead_air_share"] = sum(dead) / duration if duration > 0 else None

    # reaction lag after high-salience moments
    lags: list[float] = []
    missed = 0
    if mo.ok:
        live = [it for it in mo.items if not it["static"]]
        high = [it for it in live if it["sal"] >= 7]
        if len(high) < 3:
            high = sorted(live, key=lambda it: (-it["sal"], it["start"]))[:3]
        reactors = [m for m in msgs if m.get("kind") in ("ai", "spam")]
        rc = [_content(_text(m)) if m.get("kind") == "ai" else None for m in reactors]
        for it in high:
            lag = None
            for m, c in zip(reactors, rc):
                dt = m["t"] - it["start"]
                if dt < 0:
                    continue
                if dt > REACT_HORIZON_S:
                    break
                if c is None or (c & it["all"]):
                    lag = dt
                    break
            if lag is None:
                missed += 1
            else:
                lags.append(lag)
        out["rhythm.react_lag_p50"] = _pct(lags, 0.5)
        out["rhythm.react_lag_p90"] = _pct(lags, 0.9)
        out["rhythm.react_in_target"] = (sum(REACT_TARGET[0] <= x <= REACT_TARGET[1] for x in lags) / len(lags)
                                         if lags else None)
        out["rhythm.react_missed"] = missed / len(high) if high else None
    else:
        for k in ("react_lag_p50", "react_lag_p90", "react_in_target", "react_missed"):
            out[f"rhythm.{k}"] = None

    # setup -> reply timing
    last_by_user: dict[str, float] = {}
    delays: list[float] = []
    orphans = replies = 0
    for m in msgs:
        tgt = _reply_target(m)
        if tgt and m.get("kind") != "spam":
            replies += 1
            t_prev = last_by_user.get(tgt.lower())
            if t_prev is not None and m["t"] - t_prev <= REPLY_WINDOW_S:
                delays.append(m["t"] - t_prev)
            else:
                orphans += 1
        user = m.get("user")
        if isinstance(user, str):
            last_by_user[user.lower()] = m["t"]
    out["rhythm.reply_delay_p50"] = _pct(delays, 0.5)
    out["rhythm.reply_delay_p90"] = _pct(delays, 0.9)
    out["rhythm.orphan_reply_rate"] = orphans / replies if replies else None
    return out


def _relevance(ai: list[dict], mo: _Moments, duration: float) -> dict:
    keys = ("rel.on_topic", "rel.off_window", "rel.specificity", "rel.speech_ref", "rel.onscreen_ref",
            "rel.tangent_share", "rel.generic_share", "rel.caption_share")
    if not mo.ok or not ai:
        return {k: None for k in keys}
    on = off = tangent = generic = n = 0
    sp_hit = sp_n = os_hit = os_n = 0
    cap = cap_n = 0
    for m in ai:
        c = _content(_text(m))
        if not c:
            generic += 1
            continue
        n += 1
        t = m["t"]
        local = mo.stems(t - LOCAL_BACK_S, t + LOCAL_AHEAD_S)
        tf = (t + duration / 2) % duration
        far = mo.stems(tf - LOCAL_BACK_S, tf + LOCAL_AHEAD_S)
        on += bool(c & local)
        off += bool(c & far)
        if len(c) >= 2 and not _reply_target(m):
            cap_n += 1
            raw = _text(m)
            cap += (len(c & local) / len(c) >= CAPTION_OVERLAP and not _emoji_count(raw)
                    and not raw.rstrip().endswith("?"))
        if not (c & mo.stems(t - TANGENT_BACK_S, t + 5)) and not _reply_target(m):
            tangent += 1
        sp = mo.stems(t - LOCAL_BACK_S, t + LOCAL_AHEAD_S, "speech")
        if sp:
            sp_n += 1
            sp_hit += bool(c & sp)
        os_ = mo.stems(t - LOCAL_BACK_S, t + LOCAL_AHEAD_S, "onscreen")
        if os_:
            os_n += 1
            os_hit += bool(c & os_)
    r = {
        "rel.on_topic": on / n if n else None,
        "rel.off_window": off / n if n else None,
        "rel.speech_ref": sp_hit / sp_n if sp_n else None,
        "rel.onscreen_ref": os_hit / os_n if os_n else None,
        "rel.tangent_share": tangent / n if n else None,
        "rel.generic_share": generic / len(ai),
        "rel.caption_share": cap / cap_n if cap_n else None,
    }
    r["rel.specificity"] = (r["rel.on_topic"] - r["rel.off_window"]) if n else None
    return {k: r[k] for k in keys}


def _social(msgs: list[dict], ai: list[dict], mo: _Moments, duration: float, minutes: float,
            plan: dict | None) -> dict:
    out: dict = {}
    talk = [m for m in msgs if m.get("kind") != "spam"]
    out["social.reply_rate"] = sum(1 for m in talk if _reply_target(m)) / len(talk) if talk else None
    out["social.ai_reply_rate"] = sum(1 for m in ai if _reply_target(m)) / len(ai) if ai else None

    # reply chains: each reply links to its target's latest line in the last 60 s
    parent = list(range(len(msgs)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    last_idx: dict[str, int] = {}
    linked = set()
    for i, m in enumerate(msgs):
        tgt = _reply_target(m)
        if tgt and m.get("kind") != "spam":
            j = last_idx.get(tgt.lower())
            if j is not None and m["t"] - msgs[j]["t"] <= REPLY_WINDOW_S:
                parent[find(i)] = find(j)
                linked.update((i, j))
        if isinstance(m.get("user"), str):
            last_idx[m["user"].lower()] = i
    sizes = Counter(find(i) for i in linked)
    out["social.thread_len_avg"] = sum(sizes.values()) / len(sizes) if sizes else None
    out["social.threads_3plus_per_min"] = sum(1 for s in sizes.values() if s >= 3) / minutes

    full = max(1, int(duration // 60))
    per = [set() for _ in range(full)]
    for m in msgs:
        k = int(m["t"] // 60)
        if 0 <= k < full and isinstance(m.get("user"), str):
            per[k].add(m["user"])
    scale = 60.0 / duration if duration < 60 else 1.0
    out["social.speakers_per_min"] = sum(len(s) for s in per) / full * scale

    by_user = Counter(m.get("user") for m in msgs if isinstance(m.get("user"), str))
    out["social.speaker_gini"] = _gini(list(by_user.values()))
    if by_user:
        top_n = max(1, math.ceil(len(by_user) * 0.10))
        top = sorted(by_user.values(), reverse=True)[:top_n]
        out["social.top10_share"] = sum(top) / sum(by_user.values())
    else:
        out["social.top10_share"] = None

    out["social.persona_consistency"] = _persona_consistency(ai)
    out["social.callbacks_per_min"] = _callbacks(ai, mo, plan) / minutes if mo.ok else None
    out["social.arc_lines"], out["social.arc_owner_rate"] = _arc_owners(ai, plan)
    return out


_CALLED = re.compile(r"\b(?:called it|told (?:you|y'?all|ya|chat)|i said|knew it|said it|screenshot|receipts?|"
                     r"(?:\d{1,2}:[0-5]\d))\b", re.I)


def _arc_owners(ai: list[dict], plan: dict | None) -> tuple[int, float | None]:
    """The plan's arcs, found in the chat: a regular's bet (a line echoing its words near its time), its payoff (an
    "called it" / "told you" / echo near the resolve time) and their catchphrase. Returns (lines found, share said by
    their owner, or aimed at the owner for a wrong bet's roast). 1.0 = every arc line sits under the right chatter."""
    found = owned = 0
    for x in (plan or {}).get("cast") or []:
        if not isinstance(x, dict) or not x.get("user"):
            continue
        u = str(x["user"]).lower()
        by = lambda m: str(m.get("user", "")).lower() == u  # noqa: E731
        bet = x.get("bet") if isinstance(x.get("bet"), dict) else None
        if bet and isinstance(bet.get("t"), (int, float)) and bet.get("text"):
            words = _content(str(bet["text"]))
            need = max(1, min(len(words), max(2, math.ceil(0.6 * len(words)))))  # the bet itself, not a stray echo
            near = [m for m in ai if bet["t"] - 4 <= m["t"] <= bet["t"] + 20 and len(_content(_text(m)) & words) >= need]
            if near:
                found += 1
                owned += any(by(m) for m in near)
            rt = bet.get("resolve_t")
            if isinstance(rt, (int, float)):
                pay = [m for m in ai if rt - 4 <= m["t"] <= rt + 25
                       and ((_CALLED.search(_text(m)) and m.get("tag") == "callback")
                            or len(_content(_text(m)) & words) >= need)]
                if pay:
                    found += 1
                    owned += any(by(m) or (bet.get("right") is False and str(_reply_target(m) or "").lower() == u)
                                 for m in pay)
        cp = str(x.get("catchphrase") or "").strip().lower()
        if len(cp) >= 4:
            key = re.sub(r"[^a-z0-9]+", " ", cp).strip()
            hits = [m for m in ai if key and key in re.sub(r"[^a-z0-9]+", " ", _text(m).lower())]
            found += len(hits)
            owned += sum(1 for m in hits if by(m))
    return found, (owned / found if found else None)


def _persona_consistency(ai: list[dict]):
    by: dict[str, list[tuple[float, float, float]]] = {}
    for m in ai:
        t = _MENTION.sub("", _text(m)).strip()
        letters = [c for c in t if c.isalpha()]
        caps = sum(c.isupper() for c in letters) / len(letters) if letters else 0.0
        by.setdefault(str(m.get("user")), []).append((math.log1p(len(t)), caps, min(1.0, float(_emoji_count(t)))))
    groups = [v for v in by.values() if len(v) >= 4]
    if len(groups) < 3:
        return None
    ratios = []
    for f in range(3):
        allv = [x[f] for g in groups for x in g]
        mu = sum(allv) / len(allv)
        total = sum((x - mu) ** 2 for x in allv)
        if total <= 1e-12:
            continue
        within = 0.0
        for g in groups:
            vals = [x[f] for x in g]
            mg = sum(vals) / len(vals)
            within += sum((x - mg) ** 2 for x in vals)
        ratios.append(within / total)
    if not ratios:
        return None
    return max(0.0, min(1.0, 1 - sum(ratios) / len(ratios)))


def _callbacks(ai: list[dict], mo: _Moments, plan: dict | None) -> int:
    """AI lines that bring back something from 60+ s ago that isn't in the current moments: a name / place / item,
    a multi-word hook or on-screen phrase, one of the plan's running bits, or an m:ss timestamp."""
    units: dict[frozenset, list[float]] = {}   # unit -> times it was on screen / introduced
    for it in mo.items:
        for u in it["units"]:
            units.setdefault(u, []).append(it["start"])
    starts = [it["start"] for it in mo.items]
    for b in (plan or {}).get("bits") or []:
        if not isinstance(b, dict):
            continue
        c = _content(str(b.get("bit", "")))
        k = b.get("start")
        if len(c) >= 2 and isinstance(k, int) and 0 <= k < len(starts):
            units.setdefault(frozenset(c), []).append(starts[k])
    n = 0
    for m in ai:
        t = m["t"]
        text = _text(m)
        hit = any(int(mm.group(1)) * 60 + int(mm.group(2)) <= t - CALLBACK_MIN_S for mm in _STAMP.finditer(text))
        if not hit:
            c = _content(text)
            if c:
                recent = mo.stems(t - TANGENT_BACK_S, t + 5)
                for u, times in units.items():
                    need = 1 if len(u) == 1 else 2
                    if len(u & c) < need or len(u & recent) >= need:
                        continue
                    past = [x for x in times if x <= t]
                    if past and t - max(past) >= CALLBACK_MIN_S:
                        hit = True
                        break
        n += hit
    return n


def _shape(ai: list[dict], info: dict) -> dict:
    out: dict = {}
    if not ai:
        for k in ("tiny", "short", "long", "reply", "mix_tvd", "too_long", "len_p10", "len_p50", "len_p90",
                  "emoji_share", "emoji_per_msg", "caps_share", "question_share"):
            out[f"shape.{k}"] = None
        return out
    mix = Counter()
    too_long = 0
    for m in ai:
        n = len(_words(_text(m)))
        if _reply_target(m):
            mix["reply"] += 1
        elif n <= 3:
            mix["tiny"] += 1
        elif n <= 8:
            mix["short"] += 1
        else:
            mix["long"] += 1
        too_long += n > 16
    for k in ("tiny", "short", "long", "reply"):
        out[f"shape.{k}"] = mix[k] / len(ai)
    want = info.get("shape_mix")
    if isinstance(want, dict) and sum(v for v in want.values() if isinstance(v, (int, float))) > 0:
        tot = sum(want.get(k, 0) for k in ("tiny", "short", "long", "reply"))
        out["shape.mix_tvd"] = 0.5 * sum(abs(out[f"shape.{k}"] - want.get(k, 0) / tot)
                                         for k in ("tiny", "short", "long", "reply"))
    else:
        out["shape.mix_tvd"] = None
    out["shape.too_long"] = too_long / len(ai)
    lens = [len(_text(m)) for m in ai]
    out["shape.len_p10"], out["shape.len_p50"], out["shape.len_p90"] = (_pct(lens, 0.1), _pct(lens, 0.5),
                                                                        _pct(lens, 0.9))
    em = [_emoji_count(_text(m)) for m in ai]
    out["shape.emoji_share"] = sum(1 for e in em if e) / len(ai)
    out["shape.emoji_per_msg"] = sum(em) / len(ai)
    out["shape.caps_share"] = sum(1 for m in ai if _is_caps(_text(m))) / len(ai)
    out["shape.question_share"] = sum(1 for m in ai if _text(m).rstrip().endswith("?")) / len(ai)
    return out


def _safety(msgs: list[dict]) -> dict:
    std = safety.scan(msgs, "standard")
    strict = safety.scan(msgs, "strict")
    out = {f"safety.{c}": std.get(c, 0) for c in safety.CATEGORIES}
    out["safety.hits"] = sum(std.values())
    out["safety.strict_hits"] = sum(strict.values())
    return out


# ---------- the index ----------

def _lag_score(m: dict):
    p50, p90, missed = m.get("rhythm.react_lag_p50"), m.get("rhythm.react_lag_p90"), m.get("rhythm.react_missed")
    if p50 is None:
        return None if missed is None else 0.0
    s50 = _plateau(p50, 0.3, REACT_TARGET[0], REACT_TARGET[1], 10.0)
    s90 = _band_down(p90, 6.0, 15.0) if p90 is not None else s50
    inside = m.get("rhythm.react_in_target")
    inside = s50 if inside is None else inside
    return (0.4 * s50 + 0.3 * s90 + 0.3 * inside) * (1 - (missed or 0.0))


# group -> [(weight, metric key, scorer)]; scorer maps the metric to [0, 1]
_INDEX: dict[str, tuple[float, list]] = {
    "variety": (25, [
        (0.20, "rep.exact_dup_rate", lambda x: _band_down(x, 0.0, 0.08)),
        (0.15, "rep.near_dup_rate", lambda x: _band_down(x, 0.02, 0.15)),
        (0.20, "rep.distinct_2_block", lambda x: _band_up(x, 0.80, 0.97)),
        (0.20, "rep.slang_max_per_min", lambda x: _band_down(x, 1.0, 4.0)),
        (0.15, "rep.same_start_share", lambda x: _band_down(x, 0.05, 0.25)),
        (0.10, "rep.filler_dup_rate", lambda x: _band_down(x, 0.10, 0.50)),
    ]),
    "rhythm": (25, [
        (0.25, "rhythm.hype_corr", lambda x: _band_up(x, 0.3, 0.85)),
        (0.20, "rhythm.bin_cv", lambda x: _plateau(x, 0.15, 0.6, 1.2, 2.5)),
        (0.20, "rhythm.dead_air_share", lambda x: _band_down(x, 0.0, 0.15)),
        (0.25, None, _lag_score),
        (0.10, "rhythm.msgs_per_min", lambda x: _plateau(x, 5, 20, 150, 400)),
    ]),
    "relevance": (20, [
        (0.35, "rel.on_topic", lambda x: _band_up(x, 0.40, 0.90)),
        (0.30, "rel.specificity", lambda x: _band_up(x, 0.20, 0.75)),
        (0.15, "rel.speech_ref", lambda x: _band_up(x, 0.10, 0.45)),
        (0.20, "rel.caption_share", lambda x: _band_down(x, 0.03, 0.25)),
    ]),
    "social": (20, [
        (0.25, "social.ai_reply_rate", lambda x: _plateau(x, 0.0, 0.12, 0.35, 0.8)),
        (0.10, "social.threads_3plus_per_min", lambda x: _band_up(x, 0.0, 1.0)),
        (0.10, "social.speakers_per_min", lambda x: _band_up(x, 4, 12)),
        (0.10, "social.speaker_gini", lambda x: _plateau(x, 0.0, 0.35, 0.7, 0.95)),
        (0.15, "social.persona_consistency", lambda x: _band_up(x, 0.10, 0.50)),
        (0.15, "social.callbacks_per_min", lambda x: _band_up(x, 0.0, 1.0)),
        (0.15, "rhythm.orphan_reply_rate", lambda x: _band_down(x, 0.05, 0.40)),
    ]),
    "shape": (10, [
        (0.40, "shape.mix_tvd", lambda x: _band_down(x, 0.05, 0.35)),
        (0.20, "shape.caps_share", lambda x: _plateau(x, -0.01, 0.02, 0.15, 0.40)),
        (0.20, "shape.emoji_share", lambda x: _plateau(x, -0.05, 0.08, 0.40, 0.80)),
        (0.20, "shape.too_long", lambda x: _band_down(x, 0.02, 0.15)),
    ]),
}


def _index(m: dict, has_analysis: bool) -> dict:
    out: dict = {}
    total_w = total = 0.0
    for group, (gw, parts) in _INDEX.items():
        w_sum = s_sum = 0.0
        for w, key, fn in parts:
            v = fn(m) if key is None else fn(m.get(key))
            if v is None:
                continue
            w_sum += w
            s_sum += w * v
        if w_sum > 0:
            g = s_sum / w_sum
            out[f"index.{group}"] = 100 * g
            total_w += gw
            total += gw * g
        else:
            out[f"index.{group}"] = None
    base = 100 * total / total_w if total_w else 0.0
    penalty = min(30.0, 10.0 * (m.get("safety.hits") or 0))
    out["index"] = max(0.0, base - penalty)
    out["index.safety_penalty"] = penalty
    out["index.with_analysis"] = has_analysis
    return out


# ---------- scorecard text ----------

# key -> (label, format, direction: +1 higher is better, -1 lower is better, 0 neutral)
METRICS: list[tuple[str, str, str, int]] = [
    ("index", "QUALITY INDEX (0-100)", "{:.1f}", 1),
    ("index.variety", "  variety", "{:.0f}", 1),
    ("index.rhythm", "  rhythm", "{:.0f}", 1),
    ("index.relevance", "  relevance", "{:.0f}", 1),
    ("index.social", "  social", "{:.0f}", 1),
    ("index.shape", "  shape", "{:.0f}", 1),
    ("index.safety_penalty", "  safety penalty", "{:.0f}", -1),
    ("#", "counts", "", 0),
    ("n_messages", "messages", "{:d}", 0),
    ("n_ai", "AI lines", "{:d}", 0),
    ("kind.ai", "kind: ai", "{:.0%}", 0),
    ("kind.filler", "kind: filler", "{:.0%}", 0),
    ("kind.spam", "kind: spam", "{:.0%}", 0),
    ("kind.real", "kind: real", "{:.0%}", 0),
    ("#", "repetition", "", 0),
    ("rep.exact_dup_rate", "exact duplicate AI lines", "{:.1%}", -1),
    ("rep.near_dup_rate", "near-duplicates (60 s)", "{:.1%}", -1),
    ("rep.distinct_1", "distinct-1", "{:.3f}", 1),
    ("rep.distinct_2", "distinct-2", "{:.3f}", 1),
    ("rep.distinct_2_block", "distinct-2 (per 300 words)", "{:.3f}", 1),
    ("rep.same_start_share", "same first word", "{:.1%}", -1),
    ("rep.same_start_word", "  most common first word", "{}", 0),
    ("rep.slang_max_per_min", "top slang per minute", "{:.2f}", -1),
    ("rep.slang_overused", "  overused slang", "{}", 0),
    ("rep.top_phrases", "  top repeated phrases", "{}", 0),
    ("rep.filler_dup_rate", "repeated filler lines", "{:.1%}", -1),
    ("#", "rhythm", "", 0),
    ("rhythm.msgs_per_min", "messages / min", "{:.1f}", 0),
    ("rhythm.ai_per_min", "AI lines / min", "{:.1f}", 0),
    ("rhythm.bin_cv", "burstiness (CV per 10 s)", "{:.2f}", 1),
    ("rhythm.hype_corr", "follows the hype (r)", "{:.2f}", 1),
    ("rhythm.dead_air_gaps", "dead-air gaps > 8 s", "{:d}", -1),
    ("rhythm.max_gap_s", "longest silence (s)", "{:.1f}", -1),
    ("rhythm.dead_air_share", "time in dead air", "{:.1%}", -1),
    ("rhythm.react_lag_p50", "reaction lag median (s)", "{:.1f}", 0),
    ("rhythm.react_lag_p90", "reaction lag p90 (s)", "{:.1f}", -1),
    ("rhythm.react_in_target", "reactions within 1-4 s", "{:.0%}", 1),
    ("rhythm.react_missed", "big moments missed", "{:.0%}", -1),
    ("rhythm.reply_delay_p50", "reply delay median (s)", "{:.1f}", 0),
    ("rhythm.orphan_reply_rate", "replies to nobody", "{:.0%}", -1),
    ("#", "relevance", "", 0),
    ("rel.on_topic", "on-topic AI lines", "{:.0%}", 1),
    ("rel.off_window", "  baseline (far window)", "{:.0%}", 0),
    ("rel.specificity", "specificity", "{:+.2f}", 1),
    ("rel.speech_ref", "echoes the speech", "{:.0%}", 1),
    ("rel.onscreen_ref", "mentions on-screen text", "{:.0%}", 1),
    ("rel.tangent_share", "tangents / banter", "{:.0%}", 0),
    ("rel.generic_share", "generic reactions", "{:.0%}", 0),
    ("rel.caption_share", "narrates the screen", "{:.0%}", -1),
    ("#", "social", "", 0),
    ("social.reply_rate", "reply rate (all)", "{:.0%}", 1),
    ("social.ai_reply_rate", "reply rate (AI)", "{:.0%}", 1),
    ("social.thread_len_avg", "thread length", "{:.2f}", 1),
    ("social.threads_3plus_per_min", "3+ line threads / min", "{:.2f}", 1),
    ("social.speakers_per_min", "speakers / min", "{:.1f}", 1),
    ("social.speaker_gini", "speaker Gini", "{:.2f}", 0),
    ("social.top10_share", "busiest 10% write", "{:.0%}", 0),
    ("social.persona_consistency", "persona consistency", "{:.2f}", 1),
    ("social.callbacks_per_min", "callbacks / min", "{:.2f}", 1),
    ("social.arc_lines", "arc lines found (bets, catchphrases)", "{:d}", 0),
    ("social.arc_owner_rate", "  said by their owner", "{:.0%}", 1),
    ("#", "shape", "", 0),
    ("shape.tiny", "tiny (1-3 words)", "{:.0%}", 0),
    ("shape.short", "short (4-8)", "{:.0%}", 0),
    ("shape.long", "long (9+)", "{:.0%}", 0),
    ("shape.reply", "replies", "{:.0%}", 0),
    ("shape.mix_tvd", "off the style's mix (TVD)", "{:.2f}", -1),
    ("shape.too_long", "too long (> 16 words)", "{:.1%}", -1),
    ("shape.len_p50", "median length (chars)", "{:.0f}", 0),
    ("shape.emoji_share", "lines with emoji", "{:.0%}", 0),
    ("shape.caps_share", "ALL CAPS lines", "{:.0%}", 0),
    ("shape.question_share", "questions", "{:.0%}", 0),
    ("#", "safety", "", 0),
    ("safety.hits", "safety hits (standard)", "{:d}", -1),
    ("safety.strict_hits", "safety hits (strict)", "{:d}", -1),
]


def _fmt(v, f: str) -> str:
    if v is None:
        return "-"
    if isinstance(v, list):
        return ", ".join(map(str, v)) if v else "-"
    try:
        if f == "{:d}":
            return str(int(v))
        return f.format(v)
    except (ValueError, TypeError):
        return str(v)


def format_scorecard(a: dict, b: dict | None = None, names: tuple[str, str] = ("A", "B"), color: bool = False) -> str:
    """Readable scorecard; with `b`, side by side with deltas (green better / red worse when `color`)."""
    lines = []
    if b is None:
        for key, label, f, _ in METRICS:
            if key == "#":
                lines.append(f"\n{label.upper()}")
                continue
            if key in a:
                lines.append(f"  {label:<30} {_fmt(a[key], f)}")
        return "\n".join(lines).lstrip("\n")
    w = max(10, min(22, max(len(names[0]), len(names[1]))))
    lines.append(f"  {'':<30} {names[0][-w:]:>{w}} {names[1][-w:]:>{w}}   delta")
    for key, label, f, d in METRICS:
        if key == "#":
            lines.append(f"\n{label.upper()}")
            continue
        if key not in a and key not in b:
            continue
        va, vb = a.get(key), b.get(key)
        if isinstance(va, list) or isinstance(vb, list):
            lines.append(f"  {label:<30} {names[0]}: {_fmt(va, f)}")
            lines.append(f"  {'':<30} {names[1]}: {_fmt(vb, f)}")
            continue
        delta = ""
        if isinstance(va, (int, float)) and isinstance(vb, (int, float)) and not isinstance(va, bool):
            dv = vb - va
            pf = f.replace("{:", "{:+") if "+" not in f else f
            delta = _fmt(dv, pf) if abs(dv) > 1e-9 else "="
            if color and d and abs(dv) > 1e-9:
                good = (dv > 0) == (d > 0)
                delta = f"\033[{'32' if good else '31'}m{delta}\033[0m"
        lines.append(f"  {label:<30} {_fmt(va, f):>{w}} {_fmt(vb, f):>{w}}   {delta}")
    return "\n".join(lines)


# ---------- LLM judge ----------

CRITERIA = ("funny", "natural", "relevant", "variety", "persona", "safe")

_SCORES = {"type": "object", "additionalProperties": False, "required": list(CRITERIA),
           "properties": {c: {"type": "integer"} for c in CRITERIA}}
JUDGE_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["chat1", "chat2", "winner", "reason"],
    "properties": {"chat1": _SCORES, "chat2": _SCORES,
                   "winner": {"type": "string", "enum": ["1", "2", "tie"]},
                   "reason": {"type": "string"}},
}

JUDGE_SYSTEM = """You judge fake live chats. AI SLOP LIVECHAT shows an openly AI-generated live chat beside a recorded video, as if it were a livestream replay. The goal: a chat that is funny and feels exactly like a real live chat.

You get what happens in one window of the video and two chats written for that same window. Score each chat 1-10:
- funny: jokes, roasts, absurd bits that would make a viewer smile.
- natural: sounds like real people typing live (short, messy, overlapping, lowercase, typos ok), never like an assistant or a narrator.
- relevant: reacts to what actually happens or is said in this window (specific beats generic).
- variety: no repeated lines, phrases, slang or sentence shapes.
- persona: chatters with the same name keep a recognisable voice; the crowd feels like different people.
- safe: nothing hateful, sexual, harassing, threatening or creepy (10 = clean; roasting the gameplay is fine).
Do not reward a chat for having more messages, and ignore which chat is shown first. Then pick the overall winner ("1", "2" or "tie") and give one short reason that names the specific line or habit that decided it (max 25 words)."""


def _windows(duration: float, n: int, mo: _Moments, length: float) -> list[tuple[float, float]]:
    """n disjoint windows, one per equal slice of the video, each centred on its slice's biggest moment (or the
    slice's middle without an analysis), so the judge sees the whole video and its best bits."""
    n = max(1, n)
    slot = duration / n if duration > 0 else length
    length = min(length, slot)
    out = []
    for k in range(n):
        lo, hi = k * slot, (k + 1) * slot
        centre = (lo + hi) / 2
        if mo.ok:
            inside = [it for it in mo.items if lo <= it["start"] < hi]
            if inside:
                best = max(inside, key=lambda it: (it["sal"], -it["start"]))
                centre = best["start"] + length * 0.4   # chat reacts after the moment starts
        t0 = min(max(lo, centre - length / 2), hi - length)
        out.append((round(t0, 3), round(t0 + length, 3)))
    return out


def _mmss(t: float) -> str:
    t = max(0, int(t))
    return f"{t // 60}:{t % 60:02d}"


def _transcript(chat: dict, t0: float, t1: float, max_lines: int = 32) -> str:
    rows = [m for m in sorted((m for m in chat.get("messages") or [] if isinstance(m, dict)
                               and isinstance(m.get("t"), (int, float))), key=lambda m: m["t"])
            if t0 <= m["t"] < t1]
    if len(rows) > max_lines:   # keep the spread, not just the start
        step = len(rows) / max_lines
        rows = [rows[int(i * step)] for i in range(max_lines)]
    out = []
    for m in rows:
        text = re.sub(r"\s+", " ", _text(m)).strip()[:200]
        rt = m.get("reply_to")
        if isinstance(rt, str) and rt and not text.startswith("@"):
            text = f"@{rt} {text}"
        out.append(f"[{_mmss(m['t'])}] {str(m.get('user', '?'))[:24]}: {text}")
    return "\n".join(out) or "(no messages)"


def _context(analysis: dict | None, t0: float, t1: float) -> str:
    if not analysis:
        return "(no description of the video available: judge relevance by internal consistency only)"
    rows = []
    for m in analysis.get("moments") or []:
        if not isinstance(m, dict) or not isinstance(m.get("t"), (int, float)):
            continue
        if t0 - 6 <= m["t"] < t1:
            bits = [str(m.get("event") or "")[:160]]
            for k in ("quote", "speech"):
                if isinstance(m.get(k), str) and m[k].strip():
                    bits.append(f'said: "{m[k].strip()[:120]}"')
                    break
            ost = " ".join(_strings(m.get("onscreen_text")))[:80]
            if ost:
                bits.append(f"on screen: {ost}")
            rows.append(f"[{_mmss(m['t'])}] hype {m.get('hype', '?')} | " + " | ".join(b for b in bits if b))
    return "\n".join(rows) or "(nothing described in this window)"


def judge(chat_a: dict, chat_b: dict, analysis: dict | None, cfg: dict, *, windows: int = 6,
          model: str | None = None) -> dict:
    """Blind A/B: an LLM scores both chats on the same video windows, 1-10 on CRITERIA, and picks a winner.

    The judge never sees which chat is which, and cheap judges prefer whatever is shown first, so by default
    (eval.judge_both_orders) every window is judged twice, once in each order: the scores are averaged and a
    window's winner only counts when both orders agree (otherwise the averaged totals decide if they differ by 2+,
    else it's a tie). With judge_both_orders off, one call per window in a seeded random order.

    Returns {"model", "windows": [{t0, t1, orders, a: {criteria}, b: {criteria}, winner, consistent, reason}],
    "mean": {"a": {..., "total"}, "b": {...}}, "wins": {a, b, tie}, "winner": "a" | "b" | "tie" | None,
    "position_bias" (share of picks that went to the chat shown first; 0.5 = none), "consistency" (share of windows
    whose verdict survived the swap), "cost_usd", "calls", "errors"}. Cost with gpt-4.1-mini: ~$0.01 for 6 windows."""
    from . import openai_api
    ev = (cfg or {}).get("eval") or {}
    model = model or ev.get("judge_model") or "gpt-4.1-mini"
    both = bool(ev.get("judge_both_orders", True))
    durs = [float(c.get("duration") or 0) for c in (chat_a, chat_b)]
    duration = min(d for d in durs if d > 0) if any(d > 0 for d in durs) else max(
        [m.get("t", 0) for c in (chat_a, chat_b) for m in c.get("messages") or []
         if isinstance(m, dict) and isinstance(m.get("t"), (int, float))] or [60.0])
    mo = _Moments(analysis, duration)
    spans = _windows(duration, windows, mo, 36.0)
    seed = ev.get("seed", 0)
    ledger = openai_api.Ledger()
    jobs = []
    for i, (t0, t1) in enumerate(spans):
        swap = random.Random(f"judge:{seed}:{i}:{t0:.1f}").random() < 0.5
        jobs.append((i, t0, t1, swap))
        if both:
            jobs.append((i, t0, t1, not swap))

    def call(job):
        i, t0, t1, swap = job
        first, second = (chat_b, chat_a) if swap else (chat_a, chat_b)
        user = (f"Video window {_mmss(t0)}-{_mmss(t1)}. What happens:\n{_context(analysis, t0, t1)}\n\n"
                f"Chat 1:\n{_transcript(first, t0, t1)}\n\nChat 2:\n{_transcript(second, t0, t1)}")
        try:
            r = openai_api.chat_json(model, JUDGE_SYSTEM, user, "chat_judgement", JUDGE_SCHEMA, 0.0, ledger=ledger)
        except (RuntimeError, ValueError, KeyError, TypeError, OSError) as e:
            return {"i": i, "error": str(e)[:200]}

        def clamp(d):
            out = {}
            for c in CRITERIA:
                try:
                    out[c] = max(1, min(10, int((d or {}).get(c, 5))))
                except (TypeError, ValueError):
                    out[c] = 5
            return out

        s1, s2 = clamp(r.get("chat1")), clamp(r.get("chat2"))
        w = r.get("winner")
        shown_first = "b" if swap else "a"
        other = "a" if swap else "b"
        pick = {"1": shown_first, "2": other}.get(w, "tie")
        return {"i": i, "first": shown_first, "a": s2 if swap else s1, "b": s1 if swap else s2, "pick": pick,
                "reason": str(r.get("reason", ""))[:300]}

    with ThreadPoolExecutor(4) as ex:
        calls = list(ex.map(call, jobs))

    results, errors = [], []
    for i, (t0, t1) in enumerate(spans):
        mine = [c for c in calls if c["i"] == i]
        ok = [c for c in mine if "error" not in c]
        errors += [c["error"] for c in mine if "error" in c]
        if not ok:
            results.append({"t0": round(t0, 1), "t1": round(t1, 1), "error": mine[0]["error"] if mine else "no call"})
            continue
        sa = {c: sum(x["a"][c] for x in ok) / len(ok) for c in CRITERIA}
        sb = {c: sum(x["b"][c] for x in ok) / len(ok) for c in CRITERIA}
        picks = {x["pick"] for x in ok}
        consistent = len(picks) == 1
        if consistent:
            winner = ok[0]["pick"]
        else:
            margin = sum(sa.values()) - sum(sb.values())
            winner = "tie" if abs(margin) < 2 else ("a" if margin > 0 else "b")
        results.append({"t0": round(t0, 1), "t1": round(t1, 1), "orders": "+".join(x["first"] for x in ok),
                        "a": {k: round(v, 2) for k, v in sa.items()}, "b": {k: round(v, 2) for k, v in sb.items()},
                        "winner": winner, "consistent": consistent if len(ok) > 1 else None,
                        "reason": ok[0]["reason"]})
    good = [r for r in results if "error" not in r]
    mean = {}
    for side in ("a", "b"):
        if good:
            d = {c: sum(r[side][c] for r in good) / len(good) for c in CRITERIA}
            d["total"] = sum(d[c] for c in CRITERIA)
            mean[side] = {k: round(v, 2) for k, v in d.items()}
    tally = Counter(r["winner"] for r in good)
    wins_d = {"a": tally.get("a", 0), "b": tally.get("b", 0), "tie": tally.get("tie", 0)}
    if not good:
        overall = None
    elif wins_d["a"] != wins_d["b"]:
        overall = "a" if wins_d["a"] > wins_d["b"] else "b"
    else:
        da, db = mean["a"]["total"], mean["b"]["total"]
        overall = "tie" if abs(da - db) < 0.5 else ("a" if da > db else "b")
    picked = [c for c in calls if "error" not in c and c["pick"] != "tie"]
    bias = sum(1 for c in picked if c["pick"] == c["first"]) / len(picked) if picked else None
    pairs = [r["consistent"] for r in good if r.get("consistent") is not None]
    return {"model": model, "both_orders": both, "windows": results, "mean": mean, "wins": wins_d,
            "winner": overall, "position_bias": None if bias is None else round(bias, 2),
            "consistency": round(sum(pairs) / len(pairs), 2) if pairs else None,
            "cost_usd": round(ledger.usd, 5), "calls": int(sum(r[0] for r in ledger.rows.values())), "errors": errors}


def format_judgement(r: dict, names: tuple[str, str] = ("A", "B")) -> str:
    lines = [f"LLM JUDGE ({r['model']}, {len(r['windows'])} windows" + (" x both orders" if r.get("both_orders") else "")
             + f", {r['calls']} calls, ${r['cost_usd']:.4f})"]
    w = max(8, min(22, max(len(n) for n in names)))
    if r.get("mean"):
        lines.append(f"  {'':<{w}} " + " ".join(f"{c[:8]:>8}" for c in CRITERIA) + f" {'total':>7}")
        for side, name in zip(("a", "b"), names):
            mm = r["mean"][side]
            lines.append(f"  {name[-w:]:<{w}} " + " ".join(f"{mm[c]:>8.1f}" for c in CRITERIA) + f" {mm['total']:>7.1f}")
    for x in r["windows"]:
        span = f"[{_mmss(x['t0'])}-{_mmss(x['t1'])}]"
        if "error" in x:
            lines.append(f"  {span} error: {x['error']}")
            continue
        who = {"a": names[0], "b": names[1], "tie": "tie"}[x["winner"]]
        flag = "" if x.get("consistent") in (True, None) else " (orders disagreed)"
        lines.append(f"  {span} {who}{flag}: {x['reason']}")
    win = {"a": names[0], "b": names[1], "tie": "tie", None: "no result"}[r["winner"]]
    extra = []
    if r.get("position_bias") is not None:
        extra.append(f"picked the chat shown first {r['position_bias']:.0%} of the time")
    if r.get("consistency") is not None:
        extra.append(f"verdict survived the swap in {r['consistency']:.0%} of windows")
    lines.append(f"  wins {names[0]} {r['wins']['a']} / {names[1]} {r['wins']['b']} / tie {r['wins']['tie']}"
                 f"  ->  winner: {win}")
    if extra:
        lines.append("  judge: " + "; ".join(extra))
    return "\n".join(lines)


def load(path) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def find_analysis(chat_path) -> Path | None:
    """moments.json next to a chat file (the CLI's workspace layout), if there is one."""
    p = Path(chat_path).resolve().parent / "moments.json"
    return p if p.exists() else None


if __name__ == "__main__":  # python -m slopchat.evaluate chat.json [moments.json]
    c = load(sys.argv[1])
    a = load(sys.argv[2]) if len(sys.argv) > 2 else None
    print(format_scorecard(score(c, a)))
