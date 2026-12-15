"""Build web/assets/edge-lines.json: what each crowd says along the site's section edges (web/js/edges.js).

usage: python3 tools/build_edge_lines.py          (tools/build_landing_data.py also runs it after a rebuild)

The edges between sections are chat (bubbles, a ticker, reaction pills, name chips, a question thread, a "new
messages" divider). Their text is the crowd the visitor picked in Home's hero, so every crowd needs a small set of
short, standalone lines. They come only from what the site already ships:
  web/demo/chat.<style>[.tiny|.huge].json   the five-minute sample chats (Make's demo)
  web/assets/landing/data.json, more.json   the 45 s hero windows and their rooms (Home)
  slopchat/styles/<style>.json              the crowd's own filler, spam, replies and event pools
Per crowd: lines (~20, for bubbles, ticker and divider), reacts (~10, the pills), cheer (~8, the final band's pills),
replies (~8, answering Pricing's fine print), names (~12, its most active regulars) and ask (the thread questions,
written here in the crowd's voice: they ask about the section below, which no chat line does).

Every line, reaction, question and name passes slopchat/safety.py check_text at "strict" (names also check_name);
anything that fails is dropped and counted. On top of that, for a public page: no @replies, no links, no timestamps
or quotes, no lines that only make sense next to the video (numbers, game violence), nothing over 30 characters.
The output is deterministic (tests/test_edge_lines.py rebuilds it and compares).
"""
import collections, json, math, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from slopchat import safety  # noqa: E402

OUT = ROOT / "web/assets/edge-lines.json"
# Home's crowd chips follow this order (web/index.html ORDER); the first is the default
STYLES = ["brainrot", "dynamic", "cynical", "devotional", "wholesome", "sportscaster", "backseat", "studyhall"]
N_LINES, N_REACTS, N_CHEER, N_REPLIES, N_NAMES = 20, 10, 8, 8, 12
MAX_CHARS, MAX_WORDS = 30, 6

# The thread edges ask about the section they open (web/*.html data-edge-ask). Written per crowd, short enough for
# one line on a phone.
ASK = {
    "brainrot": {"upload": "wait does my vid get uploaded 💀", "price": "ok but how much is it fr",
                 "start": "chat where do i even start 😭", "discord": "can i hook this up to discord fr"},
    "dynamic": {"upload": "wait, does my video get uploaded?", "price": "ok but how much is it?",
                "start": "where do i even start lol", "discord": "does this work with discord?"},
    "cynical": {"upload": "so where does my video go", "price": "and what does this cost me",
                "start": "where does one even start", "discord": "does it do discord. asking"},
    "devotional": {"upload": "is our sacred footage uploaded? 🙏", "price": "what offering does it ask? 🙏",
                   "start": "where does the journey begin? ✨", "discord": "may it join our discord? 🙏"},
    "wholesome": {"upload": "is my video safe? just checking 😊", "price": "how much is it? no pressure 💖",
                  "start": "where do i start? 😊", "discord": "can it come to our discord? 🥰"},
    "sportscaster": {"upload": "booth question: does the tape upload?", "price": "what's the ticket price?",
                     "start": "coach, where do we start?", "discord": "can we take this to discord?"},
    "backseat": {"upload": "does the vod upload or stay local?", "price": "price check?",
                 "start": "ok what's step one", "discord": "discord integration or no?"},
    "studyhall": {"upload": "wait, does the video upload? 📝", "price": "question: how much is it? 📝",
                  "start": "wait, where do we start? 📝", "discord": "can this hook into discord? 📝"},
}

# words that make a line sound like its crowd without the video (on top of each style's own "slang")
VOICE = {
    "brainrot": ["bro", "chat", "cooked", "cooking", "aura", "npc", "slop", "lil", "blud", "fr", "ate", "W", "L"],
    "dynamic": ["gg", "clutch", "insane", "called", "believed", "ez", "pog", "lol", "lmao", "chat", "W", "L"],
    "cynical": ["content", "sure", "riveting", "peak", "okay", "ok", "noted", "classic", "expected", "thrilling"],
    "devotional": ["glory", "blessed", "destiny", "foretold", "foresaw", "prophecy", "amen", "faith", "chosen", "legend"],
    "wholesome": ["cozy", "comfy", "proud", "hugs", "yay", "sweet", "lovely", "friend", "gooo"],
    "sportscaster": ["mvp", "crowd", "highlight", "replay", "odds", "rookie", "booth", "cook", "blink", "ding", "called"],
    "backseat": ["hold", "send", "rotate", "reset", "zone", "hesitation", "tempo", "angle", "trade", "read", "call"],
    "studyhall": ["test", "quiz", "notes", "noted", "class", "lesson", "chapter", "study", "called"],
}
# pools that are answers to something on screen (votes, a mod, a settings question): not standalone
NOT_STANDALONE = ("votes", "mod", "settings_a")

# lines that only read right next to the video, or that a public page shouldn't wear out of context
GAME = re.compile(r"\b(shields?|loot\w*|storm|reload\w*|shotguns?|rifles?|boss|elim\w*|xp|zone|dmg|damage|sprite|truck|"
                  r"umbrella|palm|roof|ferris|canyon|chests?|zipline|medkit|snipers?|ammo|heal\w*|build|hills?|hilltop|water|"
                  r"house|rails?|carnival|glid\w*|spray|crouch|enemy|target|ads|wheel|marker|rotation|town|corridor|bus|"
                  r"assists?|crack\w*|power|rocks?|rescue|search\w*|scan\w*|sneak\w*|chase|land(ing|ed)?|fall|freefall|"
                  r"high ?ground\w*|squad|headshots?|banner|confetti|ocean|sightlines?|streak|pull|beam|throw\w*|doors?|"
                  r"sentry|caps|thirded|w-key|tempo|double|triple|fight|push\w*|next|forward|left|right|top|board|"
                  r"rotat\w*|scout\w*|stealth|boarding|whiff|fortnite|que|ya|del|meta)\b", re.I)
GAME_SOFT = re.compile(r"\b(peek|angle|rotate|reset|trade|minimap|loadout|skin)\b", re.I)  # the backseat crowd's own talk
HARM = re.compile(r"\b(kill\w*|die[ds]?|dead|death|murder\w*|shoot\w*|shots?|guns?|blood\w*|suicid\w*|weapon\w*|bomb\w*)\b", re.I)
NAME_NUMBERS = re.compile(r"420|69|1488|88$")  # meme numbers a young audience's page can do without
QUOTES = re.compile(r"[\"“”«»]|‘.*’")
BIT = re.compile(r"steph|coach|lesson|sacred text|scripture|obe[dy]|drill|do not stop|go after|fights?\b|the drop", re.I)  # the sample video's own bits


def norm(t: str) -> str:
    return re.sub(r"\s+", " ", t).strip()


def key(t: str) -> str:
    """Near-duplicates collapse: case, punctuation, emoji and repeats don't make a new line."""
    return re.sub(r"(.)\1+", r"\1", re.sub(r"[^a-z0-9 ]", "", t.lower())).strip()


def is_emote(t: str) -> bool:
    return not re.search(r"[A-Za-z0-9]", t)


dropped = collections.Counter()


def safe(t: str) -> bool:
    reason = safety.check_text(t, level="strict")
    if reason:
        dropped[reason.split(":")[0]] += 1
    return reason is None


def ok_line(t: str, pool: set, style: str) -> bool:
    """Short, standalone, public: the shape every edge line has to have (safety is checked separately)."""
    if not (2 <= len(t) <= MAX_CHARS) or len(t.split()) > MAX_WORDS:
        return False
    if "@" in t or "{" in t or "=" in t or re.search(r"https?:|www\.|\.(com|tv|gg)\b", t, re.I) or re.search(r"\d:\d", t) or QUOTES.search(t):
        return False
    if HARM.search(t):
        return False
    if re.search(r"\d", t) and t not in pool:  # "+1000 aura" is the crowd's own; "174??" needs the video
        return False
    return not (style != "backseat" and GAME.search(t))


def build() -> dict:
    data = json.loads((ROOT / "web/assets/landing/data.json").read_text(encoding="utf-8"))
    more = json.loads((ROOT / "web/assets/landing/more.json").read_text(encoding="utf-8"))
    out = {"v": 1, "order": STYLES, "crowds": {}}
    dropped.clear()
    for s in STYLES:
        st = json.loads((ROOT / f"slopchat/styles/{s}.json").read_text(encoding="utf-8"))
        chats = [json.loads(p.read_text(encoding="utf-8")) for p in sorted((ROOT / "web/demo").glob(f"chat.{s}*.json")) if p.name.count(".") <= 3]
        chats += [data["styles"][s]["hero"]] + [r for r in more["rooms"].get(s, {}).values()]
        msgs = [m for c in chats for m in c.get("messages", []) if m.get("kind") != "real"]
        # the crowd's own pools: filler by mood, short examples, events (who arrives, leaves, agrees, votes, mods)
        ev = st.get("events", {})
        pool_lines = [x for v in st.get("filler", {}).values() for x in v] + st.get("short_examples", [])
        for k in ("first", "latecomer", "leave", "bye", "newcomer", "agree", "settings_q"):
            pool_lines += [x for x in ev.get(k, []) if isinstance(x, str)]
        pool = {norm(x) for x in pool_lines}
        # answers to something on screen (a poll, a mod, a settings question): the engine uses them as filler too
        answers = set()
        for k in NOT_STANDALONE:
            v = ev.get(k) or []
            answers |= {norm(x) for x in (v if isinstance(v, list) else [y for w in v.values() for y in w]) if isinstance(x, str)}
        # a line naming one of the chatters ("insane timing blaze") is a reply, not a line of its own
        who = {w for m in msgs for w in re.findall(r"[a-z]{4,}", re.sub(r"(?<=[a-z])(?=[A-Z])", " ", m["user"]).lower())}
        voice = [w.lower() for w in st.get("slang", []) + VOICE[s]]
        speaks = lambda t: any(re.search(rf"(?<![\w-]){re.escape(w)}(?![\w-])", t.lower()) for w in voice)  # noqa: E731

        # ---- lines: what the crowd says, scored for "reads on its own, sounds like this crowd". The engine's own lines
        # (kind "ai") lead; the crowd's pools fill in. An engine line has to speak the crowd's voice or recur. ----
        freq = collections.Counter(norm(m["text"]) for m in msgs if m.get("kind") in ("ai", "filler"))
        wrote = {norm(m["text"]) for m in msgs if m.get("kind") == "ai"}
        scored = []
        for t in sorted(set(freq) | pool):
            n, ai = freq[t], t in wrote and t not in pool
            if is_emote(t) or t in answers or not ok_line(t, pool, s) or BIT.search(t) or (ai and not (speaks(t) or n >= 3)):
                continue
            if ai and set(re.findall(r"[a-z]+", t.lower())) & (who - set(voice)):
                continue
            words = len(t.split())
            score = math.log1p(n) + (1.2 if ai else 0.6) + (0.8 if speaks(t) else 0) + (0.6 if 2 <= words <= 5 else -0.4)
            score -= 0.6 if s == "backseat" and GAME.search(t) else 0
            score -= 0.4 if GAME_SOFT.search(t) and s != "backseat" else 0
            score -= 0.5 if t.isupper() and s not in ("brainrot", "sportscaster") else 0
            scored.append((-round(score, 4), t, ai))
        lines, seen, firsts, n_ai, n_pool = [], set(), collections.Counter(), 0, 0
        for _, t, ai in sorted(scored):
            k = key(t)
            first = k.split(" ")[0] if k else t
            if not k or any(set(k.split()) <= set(x.split()) or set(x.split()) <= set(k.split()) for x in seen) or firsts[first] >= 2 or (n_ai if ai else n_pool) >= N_LINES * 3 // 5 or not safe(t):
                continue
            seen.add(k); firsts[first] += 1; lines.append(t)
            n_ai, n_pool = n_ai + ai, n_pool + (not ai)
            if len(lines) == N_LINES:
                break
        lines.sort(key=lambda t: (key(t)[::-1], t))  # a fixed shuffle, so neighbours on an edge aren't all the same kind

        # ---- reacts: the pills (spam waves, emote filler, one-word calls) ----
        spam = [norm(x) for v in st.get("spam", {}).values() for x in v]
        emotes = [norm(x) for v in ev.get("emotes", {}).values() for x in v]
        short = [norm(x) for x in pool_lines if len(norm(x)) <= 12 and len(norm(x).split()) <= 2]
        rfreq = collections.Counter(norm(m["text"]) for m in msgs if m.get("kind") == "spam")
        cand = sorted({*spam, *emotes, *short}, key=lambda t: (-(rfreq[t] + (2 if t in spam else 0) + (1 if t in emotes else 0)), t))
        reacts, rseen, n_emote = [], set(), 0
        for t in cand:
            k = key(t) or t
            if k in rseen or len(t) > 18 or HARM.search(t) or (is_emote(t) and n_emote >= N_REACTS // 2) or not safe(t):
                continue
            rseen.add(k); reacts.append(t); n_emote += is_emote(t)
            if len(reacts) == N_REACTS:
                break

        # ---- cheer: the last band's pills (the crowd at its loudest) ----
        hype = [norm(x) for x in st.get("spam", {}).get("hype", []) + st.get("filler", {}).get("hype", []) + ev.get("emotes", {}).get("hype", [])]
        cheer, cseen = [], set()
        for t in hype:
            if t in cseen or len(t) > 18 or HARM.search(t) or not safe(t):
                continue
            cseen.add(t); cheer.append(t)
            if len(cheer) == N_CHEER:
                break

        # ---- replies: chat answering Pricing's fine print ----
        replies = [norm(x) for x in st.get("replies", []) + ev.get("agree", [])]
        replies = list(dict.fromkeys(t for t in replies if len(t) <= 22 and not HARM.search(t) and safe(t)))[:N_REPLIES]

        # ---- names: the crowd's most active regulars ----
        talk = collections.Counter(m["user"] for m in msgs if m.get("kind") == "ai")
        names = []
        for u, _ in sorted(talk.items(), key=lambda kv: (-kv[1], kv[0].lower())):
            if NAME_NUMBERS.search(u) or len(u) > 18 or safety.check_name(u) or not safe(u):
                dropped["name"] += 1
                continue
            names.append(u)
            if len(names) == N_NAMES:
                break

        ask = {k: v for k, v in ASK[s].items() if safe(v)}
        out["crowds"][s] = {"label": st["label"], "lines": lines, "reacts": reacts, "cheer": cheer, "replies": replies,
                            "names": names, "ask": ask}
    return out


def main():
    out = build()
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    size = OUT.stat().st_size
    for s, c in out["crowds"].items():
        print(f"{s:13} {len(c['lines'])} lines, {len(c['reacts'])} reacts, {len(c['cheer'])} cheer, {len(c['replies'])} replies, "
              f"{len(c['names'])} names, {len(c['ask'])} asks")
    print(OUT, f"{size / 1024:.1f} KB", "dropped:", dict(dropped) or "nothing")
    if size > 25 * 1024:
        sys.exit("edge-lines.json is over 25 KB: trim N_LINES / N_NAMES")


if __name__ == "__main__":
    main()
