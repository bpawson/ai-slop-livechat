"""Free, local chat dynamics: the things every real chat does that need no AI call.

"first" at the start, "what did I miss" from latecomers, "gtg" from leavers, copypasta that gets pasted by four
people at once, "clip that 2:13", emote walls, "^" agreement chains under a good punchline, vote waves when the
creator asks a yes/no question, someone asking for the sens or the song, and the mod calming the spam.
Each crowd tunes the lines through the "events" block of its style file; a non-English chat gets lines the
showrunner wrote in that language (plan["pools"]).
"""
from __future__ import annotations

import random

from .showrunner import clock, is_yes_no

DEFAULT_EVENTS = {
    "first": ["first", "early", "hi chat", "early gang", "made it"],
    "latecomer": ["what did i miss", "just got here, what happened", "yo whats going on", "did i miss anything"],
    "leave": ["gtg chat, gl", "ok im out, bye chat", "dinner time, cya", "gotta go o7"],
    "bye": ["o7", "bye", "cya", "gn"],
    "settings_q": ["sens?", "what song is this", "settings?", "what fps is this"],
    "settings_a": ["they never say", "nobody knows", "ask again later", "mods?"],
    "clip": ["CLIP {t}", "clip {t}", "someone clip {t}", "{t} clip it"],
    "clip_back": ["{t} was peak", "still thinking about {t}", "{t} >>>"],
    "emotes": {"hype": ["🔥🔥🔥", "👏👏"], "fail": ["💀💀💀"], "funny": ["😂😂😂"], "tense": ["😬😬", "👀👀"]},
    "agree": ["^", "this", "real", "^^^", "LMAO"],
    "votes": {"yes": ["yes", "YES", "do it"], "no": ["no", "NO", "dont"], "odds": ["50/50", "no shot", "easy", "100%"]},
    "mod": ["chill with the spam", "slow mode in 3...", "chat behave"],
}

UNIVERSAL = {  # language-free lines, for a non-English chat whose showrunner pass failed
    "any": ["W", "L", "GG", "💀", "😭", "🔥", "?", "👀", "😂", "🗿", "F"], "hype": ["W", "GG", "🔥🔥", "👏👏👏"],
    "fail": ["F", "L", "💀💀", "😭"], "funny": ["😂😂", "💀", "😭😭"], "agree": ["^", "^^^", "+1"], "first": ["1", "👋"],
    "latecomer": ["?", "👋"], "leave": ["o7", "👋"], "yes": ["✅", "👍"], "no": ["❌", "👎"],
}


def pools(style: dict) -> dict:
    ev = dict(DEFAULT_EVENTS)
    ev.update({k: v for k, v in (style.get("events") or {}).items() if v})
    return ev


def localize(style: dict, plan: dict, language: str) -> dict:
    """A non-English chat must not fill the gaps with English lines: swap every free pool for the showrunner's
    lines in that language (or language-free ones)."""
    if language == "en":
        return style
    p = plan.get("pools") or {}
    get = lambda k: p.get(k) or UNIVERSAL[k]  # noqa: E731
    s = dict(style)
    s["filler"] = {"any": get("any"), "hype": get("hype"), "fail": get("fail"), "funny": get("funny")}
    s["replies"] = get("agree") + get("yes")[:2] + get("no")[:2]
    s["spam"] = {mood: [x for x in v if len(x.replace(" ", "")) <= 4 or not any(ch.isalpha() for ch in x)]
                 for mood, v in (style.get("spam") or {}).items()}
    ev = pools(style)
    s["events"] = {**ev, "first": get("first"), "latecomer": get("latecomer"), "leave": get("leave"),
                   "bye": get("leave"), "agree": get("agree"), "settings_q": [], "settings_a": [],
                   "votes": {"yes": get("yes"), "no": get("no"), "odds": ["50/50", "0%", "100%"]},
                   "clip": ["CLIP {t}", "{t} 🎥"], "clip_back": ["{t} 🔥", "{t} >>>"], "mod": [],
                   "slang": []}
    s["slang"] = []
    return s


def anchors(plan: dict, style: dict, events: set[str], rng: random.Random, picker, window: tuple[float, float],
            c: dict, arrival) -> list[dict]:
    """Lines that must exist before the AI bursts are placed, because AI messages answer them: the latecomers'
    "what did I miss" and the copypasta (original and mutations)."""
    ev = pools(style)
    lo, hi = window
    out = []
    pres = plan.get("presence", {})
    if "latecomers" in events and ev.get("latecomer"):
        for u in plan.get("entrances", []):
            a = pres.get(u, (0, None))[0]
            if lo <= a < hi:
                out.append({"t": a + 0.3, "user": u, "text": rng.choice(ev["latecomer"]), "kind": "filler",
                            "tag": "latecomer"})
    cp = plan.get("copypasta")
    if cp and "copypasta" in events:
        cast = [x["user"] for x in plan.get("cast", [])]
        for k, (t, text) in enumerate([(cp["t"], cp["text"])] + [(x["t"], x["text"]) for x in cp["mutations"]]):
            if not (lo <= t < hi) or not text:
                continue
            author = next((u for u in rng.sample(cast, len(cast)) if picker.here(u, t)), None) or picker.pick(t)
            t0 = arrival(rng, t, text, c)
            out.append({"t": t0, "user": author, "text": text, "kind": "ai", "tag": "copypasta", "_keep": True})
            for j in range(rng.randint(1, 3) if k == 0 else rng.randint(0, 1)):  # a few people paste it
                who = picker.pick(t0, exclude={author})
                out.append({"t": t0 + 1.5 + j * rng.uniform(0.8, 3.0), "user": who, "text": text, "kind": "spam",
                            "tag": "copypasta"})
    return out


_TOPICS = ("sens", "song", "fps", "fov", "setting", "keybind", "crosshair", "controller", "gear", "setup", "hymn")


def answer_for(question: str, answers: list[str], rng: random.Random) -> str:
    """A topical answer ("sens: yes") only answers its own topic; generic ones ("mods?") answer anything."""
    q = question.lower()
    fit = [a for a in answers if not any(k in a.lower() for k in _TOPICS)
           or any(k in a.lower() and k in q for k in _TOPICS)]
    return rng.choice(fit or answers)


def peaks(moments: list[dict], analysis: dict, duration: float) -> list[float]:
    st = analysis.get("story") if isinstance(analysis.get("story"), dict) else {}
    pts = sorted(float(p) for p in (st.get("peaks") or []) if isinstance(p, (int, float)) and 0 <= p < duration)
    if not pts:
        pts = [m["t"] for i, m in enumerate(moments) if not m.get("static") and m["hype"] >= 8
               and m["hype"] >= max((x["hype"] for x in moments[max(0, i - 2):i + 3]), default=0)]
    out: list[float] = []
    for p in pts:
        if all(abs(p - q) >= 40 for q in out):
            out.append(p)
    return out[:int(duration // 45) + 1]


def reactions(moments: list[dict], analysis: dict, plan: dict, msgs: list[dict], style: dict, cfg: dict,
              rng: random.Random, picker, window: tuple[float, float], duration: float, crowd: list[dict]) -> list[dict]:
    """Lines that react to the chat itself or to the big moments (placed after the AI bursts)."""
    c = cfg["chat"]
    events: set[str] = cfg.get("_events", set())
    humor = float(c.get("humor", 0.6))
    ev = pools(style)
    lo, hi = window
    inside = lambda t: lo <= t < hi  # noqa: E731
    out: list[dict] = []
    pres = plan.get("presence", {})
    room = max(0.3, min(1.3, ((cfg.get("_aud") or {}).get("spam", 1.0)) ** 0.5))  # small rooms: smaller waves

    def n_of(lo_n: int, hi_n: int) -> int:
        return max(1, round(rng.randint(lo_n, hi_n) * room))

    recent: dict[str, float] = {}

    def fresh(pool: list[str], t: float, gap: float = 30.0) -> str:
        """A line from the pool that wasn't said in the last `gap` s ("this ^" x4 reads like a bot)."""
        ok = [x for x in pool if t - recent.get(x, -1e9) > gap]
        return rng.choice(ok or pool)

    def say(t: float, text: str, tag: str, kind: str = "filler", user: str | None = None,
            reply_to: str | None = None) -> None:
        if not text or not inside(t):
            return
        recent[text] = t
        user = user or picker.pick(t)
        msg = {"t": t, "user": user, "text": f"@{reply_to} {text}" if reply_to else text, "kind": kind, "tag": tag}
        if reply_to:
            msg["reply_to"] = reply_to
        out.append(msg)

    if "first" in events and lo < 6 and ev.get("first"):
        for j in range(rng.randint(2, 4)):
            say(rng.uniform(0.5, 7.0), rng.choice(ev["first"]), "first")

    if "leavers" in events:
        for u in plan.get("exits", []):
            b = pres.get(u, (0, None))[1]
            if b is not None and ev.get("leave"):
                say(b - 1.5, rng.choice(ev["leave"]), "leave", user=u)
                if ev.get("bye") and rng.random() < 0.7:
                    say(b + rng.uniform(1.0, 4.0), rng.choice(ev["bye"]), "leave", reply_to=u)

    peak_ts = peaks(moments, analysis, duration)
    if "clips" in events and ev.get("clip"):
        for p in peak_ts:
            stamp = clock(max(0.0, p - 2))
            for j in range(1 + (rng.random() < 0.45)):
                say(p + rng.uniform(2.0, 7.0) + j * 2.5, rng.choice(ev["clip"]).format(t=stamp), "clip")
            if c.get("callbacks", True) and ev.get("clip_back") and rng.random() < 0.55:
                later = [m["t"] for m in moments if m["t"] >= p + 45 and (m.get("static") or m["hype"] <= 4)]
                if later:
                    say(rng.choice(later[:12]) + rng.uniform(0, 3), rng.choice(ev["clip_back"]).format(t=stamp),
                        "callback")

    if "emotes" in events and isinstance(ev.get("emotes"), dict):
        for p in peak_ts:  # a wall of emotes, the purest chat reaction there is
            m = moments[max(0, min(len(moments) - 1, int(p // max(0.1, analysis.get("interval", 4.0)))))]
            pool = ev["emotes"].get(m["mood"]) or ev["emotes"].get("hype")
            if pool:
                for j in range(n_of(3, 6)):
                    say(p + rng.uniform(1.0, 6.0), rng.choice(pool), "emotes", kind="spam", user=picker.any(p))

    if "agree" in events and ev.get("agree"):
        for x in msgs:
            if x.get("kind") != "ai" or x.get("tag") != "punchline":
                continue
            if rng.random() < (0.12 + 0.3 * humor) * min(1.0, room):
                t = x["t"]
                for j in range(rng.choice((1, 1, 1, 2, 2, 3))):
                    t += rng.uniform(0.8, 3.0)
                    say(t, fresh(ev["agree"], t), "agree", user=picker.any(t, exclude={x["user"]}))

    votes = ev.get("votes") or {}
    if "questions" in events and votes.get("yes") and votes.get("no"):
        last = -1e9
        for m in moments:
            q = m.get("_asks")
            if q and is_yes_no(q) and m["t"] - last >= 60 and rng.random() < 0.6:
                last = m["t"]
                base = (m.get("_said_end") or m["t"]) + 1.0
                lean = rng.random()
                for j in range(n_of(2, 4)):
                    side = "yes" if rng.random() < 0.35 + 0.3 * lean else "no"
                    tv = base + rng.uniform(0.5, 6.0)
                    say(tv, fresh(votes[side], tv, 12.0), "vote", user=picker.any(tv))
    if "polls" in events and votes.get("odds"):
        for p in plan.get("polls", []):
            for j in range(n_of(3, 5)):
                tv = p["t"] + rng.uniform(4.0, 11.0)
                say(tv, fresh(votes["odds"], tv, 12.0), "vote", user=picker.any(tv))

    if "settings" in events and ev.get("settings_q") and ev.get("settings_a"):
        quiet = [m["t"] for m in moments if inside(m["t"]) and m["t"] > 20 and (m.get("static") or m["hype"] <= 3)]
        n_ask = min(len(quiet), max(1, int(duration // 110))) if quiet else 0
        for t in sorted(rng.sample(quiet, n_ask)):
            asker = picker.pick(t)
            q = rng.choice(ev["settings_q"])
            say(t, q, "settings", user=asker)
            mods = [u["name"] for u in crowd if u.get("role") == "mod" and picker.here(u["name"], t + 5)]
            who = mods[0] if mods and rng.random() < 0.35 else picker.pick(t + 5, exclude={asker})
            say(t + rng.uniform(3.0, 8.0), answer_for(q, ev["settings_a"], rng), "settings", user=who, reply_to=asker)

    if "mod" in events and ev.get("mod"):
        mods = [u["name"] for u in crowd if u.get("role") == "mod"]
        spam = sorted(x["t"] for x in msgs + out if x.get("kind") == "spam")
        last = -1e9
        for i, t in enumerate(spam):
            burst = [s for s in spam[i:i + 12] if s - t <= 6]
            if mods and len(burst) >= 6 and t - last >= 60 and rng.random() < 0.45:
                last = t
                tm = burst[-1] + rng.uniform(2.0, 5.0)
                if picker.here(mods[0], tm):
                    say(tm, rng.choice(ev["mod"]), "mod", user=mods[0])
    return out
