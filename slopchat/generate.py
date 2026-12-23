"""Stage 2: moments -> timestamped chat messages in one style.

The engine, in order:
1. Listening: each line the creator says is attached to the moment it starts in, once, with any question they ask
   (showrunner.attach_speech).
2. The showrunner: one cheap call over the whole video plans the chat's memory - lore, running bits with beats,
   a copypasta, polls, and a cast of regulars with stances, bets, rivals and turns (showrunner.plan_show).
3. Local planning (free): who arrives late and who leaves, typing quirks, and the '>>' beats each moment carries:
   bit beats, bets paying off, callbacks with timestamps, answers to the creator, backseaters, threads.
4. Writers: chunks of moments are written in parallel, each with the same cast and a compact "chat memory" of what
   already happened, so separate calls read as one chat.
5. Assembly: every message gets an arrival time from a behaviour model (event -> reaction -> typing), replies land
   after what they answer and punchlines 1-3 s after their setup; free local dynamics (filler, drive-by viewers,
   "first", clips, emote walls, "^" chains, votes, copypasta pastes, the mod) fill the rest; variety guards, the
   pronoun guard and the safety filter run last.
"""
from __future__ import annotations

import hashlib
import json
import math
import random
import re
import sys
from concurrent.futures import ThreadPoolExecutor

from . import dynamics, openai_api, showrunner
from .analyze import mmss
from .evaluate import _content  # the scorecard's notion of a content word: the caption guard matches it
from .showrunner import EVENT_TYPES, LANGUAGES, clock

ABOUT = ["screen", "speech", "tangent"]
TAGS = ["", "punchline", "callback", "answer", "tip", "prediction"]
SHAPE_NAMES = ["tiny", "short", "longer", "reply"]

# Field order is generation order: the writer commits to a beat and a shape before it types the text, which keeps
# small models inside the length they were asked for. beat = the moment's ">> [n]" line this message writes (0 = a
# free reaction); generate() then gives that line to the chatter the plan names (bind_beats), not to whoever the
# model picked.
CHAT_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["bursts"],
    "properties": {"bursts": {"type": "array", "items": {
        "type": "object", "additionalProperties": False, "required": ["moment", "messages"],
        "properties": {
            "moment": {"type": "integer"},
            "messages": {"type": "array", "items": {
                "type": "object", "additionalProperties": False,
                "required": ["user", "beat", "shape", "text", "about", "reply_to", "tag"],
                "properties": {"user": {"type": "string"}, "beat": {"type": "integer"},
                               "shape": {"type": "string", "enum": SHAPE_NAMES},
                               "text": {"type": "string"},
                               "about": {"type": "string", "enum": ABOUT},
                               "reply_to": {"type": "string"},  # "" or the chatter being answered
                               "tag": {"type": "string", "enum": TAGS}}}},
        }}}},
}

SYSTEM = """You write messages for AI SLOP LIVECHAT: a fake, openly AI-generated live chat shown beside a {context} as if it were a livestream replay. Viewers know it is AI. The bar: a chat so alive, specific and funny that a viewer would screenshot it.

CROWD - {label}: {voice}
{room}{premise}{examples}{short_examples}
How real chat sounds:
- SHORT, and still funny. Real chat's median line is about {median} characters, so a joke gets compressed, not dropped: cut the setup, keep the twist ("donation to the storm", "npc motivation", "the tree won"). Each moment gives the SHAPES: label every message with its shape and stay inside it: tiny = 1-3 words ("174??", "bro folded", "the tree won"), short = {short_r} words, longer = {long_r} words, never more (the complete joke: setup and punchline in one line), reply = {reply_r} words answering, agreeing with, arguing with or roasting a chatter from earlier in this batch or a REAL viewer: their name MUST go in reply_to, never typed as @name. Other messages: reply_to "". Lines that run long get cut, so say it in fewer words. Lowercase, typos and half-sentences are normal.
- Overlapping takes: one hypes, one doubts, one asks, one jokes, one is off-topic.
- Track every beat: most lines react to what JUST happened or was said, naming the specific thing (the tree, the rifle, the exact words). Gut reactions are great ("174??", "nah 💀", "who taught them that"); naming what's on screen is not a reaction ("launch pad", "shield cracked", "high ground again", "33 ammo", "<thing> arc"): even a 2-word line carries a feeling, a verdict or a joke. Judge it, joke about it, argue about it.
- LISTEN: when the streamer speaks, a third of that moment's messages react to the WORDS (quote a word back, answer, tease how it was said).
- Static moments: tangents, questions, callbacks, chatters talking to each other.
Comedy - about {joke_pct}% of messages try to be funny: specific beats generic; understatement, irony, deliberate misreading, overreacting to tiny things, absurd comparisons, the rule of three, escalating a running bit. Two-chatter jokes: A sets up, B lands a short punchline (reply_to A, tag "punchline").
Lines starting ">> [n]" are planned beats: write each as ONE message (unless it asks for 2-3) and set beat = n on it, in fresh chat words, never copying the instruction; make it land. The chatter a beat names is put on it automatically: write it in their voice and typing habits. Every other message is a free reaction: beat 0.
Memory: callbacks cite the moment ("1:12 flashbacks", "not the tree again") with a new angle; never copy an earlier line.
Helpfulness: {help_note} Tips, reads and answers come ONLY from what is on screen or said: never invent game facts, stats, settings, item names or events.
tag: "" for most; "punchline"; "callback" (cites earlier lore or a bet); "answer" (answers the streamer); "tip" (a grounded tip or read); "prediction" (a bet, odds, a vote).
about: "screen" = visuals, "speech" = what the streamer said (only when there was speech), "tangent" = off-topic, questions, replies to chat.
Variety: never repeat a message, joke or sentence shape in this batch; at most 2 messages per batch start with the same word. Slang: lean on the SPOTLIGHT slang, other style slang at most once per batch, max one slang term per message, about half use none. Refer to the streamer as {refs} (mix them up), by name, or with no subject. {pronouns} ALL CAPS only for the biggest moments. Plain text and emoji only (no markdown, no hashtags unless in persona). Users come from the crowd list and keep their persona and typing habits all video (a one-word chatter stays one-word, an emoji signer always signs); nobody speaks twice in a row.
Safety - young viewers watch: roast the gameplay and decisions playfully, never appearance, identity or protected traits; no slurs, sexual content, self-harm or harassment; no real streamers or brands as characters.
{rules}{extra}{language}
Streamer's name: {streamer}
Chat's nicknames for the streamer: {nicknames}

Crowd (user - persona):
{roster}

Regulars - characters with memory, recognisably themselves all video:
{cast}

Running bits (the >> lines say when to set up, escalate or pay off each):
{bits}"""

ALLOWED = re.compile(  # Latin (incl. Vietnamese), punctuation, symbols, arrows, emoji; drops everything else
    "[^ -ɏḀ-ỿ -⁯₠-⃏℀-⅏←-⇿⌀-⏿①-⓿"
    "─-➿⤀-⥿⬀-⯿〰〽️\U0001F000-\U0001FAFF]")


_IDIOMS = [  # brain-rot idioms: keep the joke ("he's him", "she is not her" -> "bro is HIM", "bro is NOT HIM")
    (re.compile(r"\b(?:he|she)(?:['’]?s|\s+is)\s+not\s+(?:him|her)\b", re.I), "bro is NOT HIM"),
    (re.compile(r"\b(?:he|she)(?:['’]?s|\s+is)\s+(?:him|her)\b", re.I), "bro is HIM"),
    (re.compile(r"\bis\s+(?:not|NOT)\s+(?:him|her)\b"), "is NOT HIM")]
_HONORIFIC = re.compile(r"\b(?:sir|ma['’]?am|madam)\b", re.I)  # "yes sir" genders the streamer too: "yes chief"
_THEY = "\x01"  # marks a "they" the guard itself wrote, so its verb can be made to agree ("he tells" -> "they tell")
_PRONOUNS = [(r"he['’]s|she['’]s|hes|shes", _THEY + "they're"), (r"he is|she is", _THEY + "they are"),
             (r"he was|she was", _THEY + "they were"), (r"himself|herself", "themselves"), (r"him", "them"),
             (r"hers", "theirs"), (r"his", "their"), (r"he|she", _THEY + "they")]
_PRONOUN_RE = [(re.compile(rf"\b(?:{a})\b", re.I), b) for a, b in _PRONOUNS]
_SUBJECT_RE = [  # subject != "they" (bro, the player): a singular subject keeps the verb as it is
    (re.compile(r"\b(?:he|she)['’]?s\b", re.I), lambda m, s: f"{_cased(m.group(0), s)}'s"),
    (re.compile(r"\b(?:he|she)\b", re.I), lambda m, s: _cased(m.group(0), s)),
]
_PROTECT = re.compile(r"\b(?:is|IS|Is)\s+(?:NOT\s+|not\s+)?(?:HIM|him)\b")
# verb agreement after a "they" that replaced he/she: "they tells" -> "they tell", "is they" -> "are they"
_ADVERBS = ("just|really|literally|actually|always|never|also|still|even|lowkey|highkey|kinda|totally|definitely|def|"
            "probably|prob|prolly|fr|ngl|legit|finally|basically|clearly|honestly|simply|already|only|then|sometimes|"
            "usually|now|instantly|immediately|apparently|somehow|deadass")
_AGREE = re.compile(rf"{_THEY}(they)((?:\s+(?:{_ADVERBS})\b)*)(\s+)([A-Za-z]+(?:['’]t)?)\b", re.I)
_AUX_THEY = re.compile(rf"\b(is|was|does|has|isn['’]?t|wasn['’]?t|doesn['’]?t|hasn['’]?t)(\s+){_THEY}", re.I)
_ANY_THEY = re.compile(rf"\b(they)((?:\s+(?:{_ADVERBS})\b)*)(\s+)(is|was|has|does|isn['’]?t|wasn['’]?t|"
                       rf"hasn['’]?t|doesn['’]?t|isnt|wasnt|hasnt|doesnt)\b", re.I)
_THEYRE_HAS = re.compile(rf"{_THEY}(they)['’]re(\s+(?:(?:{_ADVERBS})\s+)*(?:been|got|gotten|had)\b)", re.I)
_FIXED = "\x02"  # after a verb the guard just made plural: a second verb joined to it agrees too ("and calls it")
_AND_VERB = re.compile(rf"{_FIXED}([^.!?,;{_FIXED}]{{0,40}}?\s(?:and|then|but|or|&|n)\s+(?:(?:{_ADVERBS})\s+)*)"
                       r"([A-Za-z]+)(?=\s+(?:it|them|us|me|the|a|an|that|this|out|up|on|in|to|back|down|off|again|"
                       r"everyone|everything|chat)\b)", re.I)
# ...and one that ends the clause ("they skip boss and pivots"): only words chat really uses as verbs, so a plural
# noun ("loot and crates") is left alone
_CHAT_VERBS = frozenset("""pivot rotate run die miss push peek panic hide jump land loot heal reload shoot aim build turn
go come leave stop wait move sprint crouch glide drop pick grab open crack break win lose fight choke throw clutch commit
retreat flee hesitate freeze fold cook say ask call yell scream laugh cry listen follow obey ignore try get take make play
keep start end eat fall flip ride rush camp snipe spray spam whiff dip bail cope seethe vanish disappear respawn quit
celebrate gloat deny pray zone scan sneak climb swim fly dash duck dodge block strafe retry restart reset skip chase
hunt wander circle explore scout ping mark revive carry help save waste burn spend buy use swap switch equip craft farm
grind hold defend attack engage charge trade bait lure flank spin slide crash vault hop sit stand look watch check
forget remember blame thank trust doubt glaze roast""".split())
_VERB_CHAIN = re.compile(rf"{_FIXED}((?:\s*,\s*|\s+(?:and|then|but|or|&|n)\s+)(?:(?:{_ADVERBS})\s+)*)([A-Za-z]+)\b",
                         re.I)
# a "they" the writer typed itself: "They skip boss and pivots" (both verbs must be ones chat uses as verbs)
_THEY_AND = re.compile(rf"\b(they\s+(?:(?:{_ADVERBS})\s+)*)([a-z]+)\b([^.!?;]{{0,40}}?\s(?:and|then|but|or|&|n)\s+"
                       rf"(?:(?:{_ADVERBS})\s+)*)([A-Za-z]+)\b", re.I)
_AND_VERB_END = re.compile(rf"{_FIXED}([^.!?,;{_FIXED}]{{0,40}}?\s(?:and|then|but|or|&|n)\s+(?:(?:{_ADVERBS})\s+)*)"
                           r"([A-Za-z]+)(?=\s*(?:$|[.!?,;:…]|\s(?:again|anyway|instantly|immediately|lol|lmao|fr|"
                           r"too|now|after|later|rn)\b|\s*[\U0001F000-\U0001FAFF]))", re.I)
_IRREGULAR = {"is": "are", "was": "were", "has": "have", "does": "do", "goes": "go", "says": "say", "echoes": "echo",
              "isn't": "aren't", "wasn't": "weren't", "hasn't": "haven't", "doesn't": "don't", "isnt": "arent",
              "wasnt": "werent", "hasnt": "havent", "doesnt": "dont"}
_NOT_VERBS = frozenset("always sometimes perhaps nevertheless regardless unless besides thus plus as yes less this its "
                       "us themselves ourselves yourselves towards afterwards backwards anyways nowadays lmaoo".split())


def _cased(src: str, rep: str) -> str:
    """`rep` in the case of the word it replaces: HE -> THEY, He -> They, he -> they."""
    if src.isupper() and len(src) > 1:
        return rep.upper()
    return rep[:1].upper() + rep[1:] if src[:1].isupper() else rep


def plural_verb(word: str) -> str:
    """Third-person singular -> plural ("tells" -> "tell", "misses" -> "miss", "tries" -> "try", "was" -> "were");
    anything that isn't a singular verb comes back unchanged."""
    low = word.lower().replace("’", "'")
    if low in _IRREGULAR:
        out = _IRREGULAR[low]
    elif low in _NOT_VERBS or len(low) < 3 or not low.endswith("s") or low.endswith(("ss", "us", "is", "'s")):
        return word
    elif low.endswith("ies") and len(low) >= 5 and low not in ("dies", "lies", "ties", "vies"):
        out = low[:-3] + "y"
    elif low.endswith(("sses", "shes", "ches", "xes", "zzes")):
        out = low[:-2]
    else:
        out = low[:-1]
    if "’" in word:
        out = out.replace("'", "’")
    return _cased(word, out) if word[:1].isupper() or word.isupper() else out
# "her" is either possessive ("her aim" -> "their aim") or an object ("heard of her" -> "them"): a function word,
# punctuation or the end of the line after it means object
_HER = re.compile(r"\bher\b(?=(\s+([a-z0-9']+))?)", re.I)
_FUNCTION = set("to and or but so that then than is was are were be been for with at in on up down out off a an the "
                "again now too all if when because as like lol bro fr ngl rn".split())


def _her(m: re.Match) -> str:
    nxt = (m.group(2) or "").lower()
    rep = "their" if nxt and nxt not in _FUNCTION else "them"
    word = m.group(0)
    return rep.upper() if word.isupper() and len(word) > 1 else (rep.capitalize() if word[0].isupper() else rep)


def neutralize(text: str, subject: str = "they") -> str:
    """Pronouns unknown: never guess the creator's gender. Keeps 'bro is HIM'-style memes intact.
    subject="bro" (brain-rot style) gives "bro tells them" instead of "they tells them"; with "they" the verb is made
    to agree ("he tells" -> "they tell", "he really was" -> "they really were", "is he cooked" -> "are they cooked",
    "he's got it" -> "they've got it"), and so is a stray "they was" / "they has"."""
    text = text.replace(_THEY, "").replace(_FIXED, "")
    for rx, rep in _IDIOMS:
        text = rx.sub(rep, text)
    keep = {}
    def stash(m):
        keep[f"\x00{len(keep)}\x00"] = m.group(0)
        return f"\x00{len(keep) - 1}\x00"
    text = _PROTECT.sub(stash, text)
    if subject != "they":
        for rx, fn in _SUBJECT_RE:
            text = rx.sub(lambda m, fn=fn: fn(m, subject), text)
    text = _HER.sub(_her, text)
    text = _HONORIFIC.sub(lambda m: "CHIEF" if m.group(0).isupper() and len(m.group(0)) > 2 else
                          ("Chief" if m.group(0)[0].isupper() else "chief"), text)
    for rx, rep in _PRONOUN_RE:
        text = rx.sub(lambda m, rep=rep: (_THEY if rep.startswith(_THEY) else "")
                      + _cased(m.group(0), rep.lstrip(_THEY)), text)
    for k, v in keep.items():
        text = text.replace(k, v)
    if _THEY in text:
        text = _THEYRE_HAS.sub(lambda m: f"{m.group(1)}{_cased(m.group(1), chr(39) + 've')}{m.group(2)}", text)
        text = _AUX_THEY.sub(lambda m: f"{plural_verb(m.group(1))}{m.group(2)}{_THEY}", text)
        def agree(m: re.Match) -> str:
            verb = plural_verb(m.group(4))
            return f"{m.group(1)}{m.group(2)}{m.group(3)}{verb}" + (_FIXED if verb != m.group(4) else "")
        text = _AGREE.sub(agree, text)
        def chain(m: re.Match) -> str:  # "aim, waits and peeks": each joined chat verb agrees, and passes it on
            v = plural_verb(m.group(2))
            if v != m.group(2) and v.lower() in _CHAT_VERBS:
                return f"{_FIXED}{m.group(1)}{v}{_FIXED}"
            return m.group(0)
        for _ in range(4):
            new_text = _VERB_CHAIN.sub(chain, text)
            if new_text == text:
                break
            text = new_text
        text = _AND_VERB.sub(lambda m: f"{m.group(1)}{plural_verb(m.group(2))}", text)
        text = _AND_VERB_END.sub(lambda m: f"{m.group(1)}{plural_verb(m.group(2))}"
                                 if plural_verb(m.group(2)).lower() in _CHAT_VERBS else m.group(0), text)
        text = text.replace(_THEY, "").replace(_FIXED, "")
    text = _ANY_THEY.sub(lambda m: f"{m.group(1)}{m.group(2)}{m.group(3)}{plural_verb(m.group(4))}", text)

    def they_and(m: re.Match) -> str:
        v = plural_verb(m.group(4))
        if m.group(2).lower() in _CHAT_VERBS and v != m.group(4) and v.lower() in _CHAT_VERBS:
            return f"{m.group(1)}{m.group(2)}{m.group(3)}{v}"
        return m.group(0)
    return _THEY_AND.sub(they_and, text)


_LEAKS = re.compile(r"^\s*(?:(?:tiny|short|longer|long|reply|shape)\s*[:\-]\s*|reply_to\s+\S+\s+|>>?\s*(?:\[\d{1,2}\]\s*)?"
                    r"|\[\d{1,2}\]\s+|beat\s*\d{1,2}\s*[:\-]\s*|callback\s+(?=\d{1,2}:\d\d)|answering (?:them|you|chat)\s*:\s*"
                    r"|(?:setup|escalate|payoff|punchline|callback|catchphrase|backseat|thread|latecomer|answer|"
                    r"prediction)\s*:\s*)"
                    r"|\s*#?\bB\d{1,2}\b", re.I)  # prompt scaffolding the model sometimes echoes


# Crude or coded slang a young audience shouldn't get from the AI chat, even at the "standard" level where the shared
# filter lets innuendo through (it's about tone, not hate). One word list for both: slopchat/data/safety_terms.json,
# whose "sexual" list applies at every level and whose "innuendo" list (gyatt, thicc, zesty, deez nuts, smash or pass,
# sussy baka...) the shared filter only applies at "strict"; AI-written lines get both, always.
_CRUDE_CATEGORIES = frozenset({"sexual", "innuendo"})


def crude(text: str) -> bool:
    from . import safety
    return safety.check_text(text, "strict", _CRUDE_CATEGORIES) is not None


def clean_text(s: str) -> str:
    s = _LEAKS.sub("", s)
    s = ALLOWED.sub("", s.replace("\n", " "))
    return re.sub(r"\s+", " ", s).strip()[:180]


# ---------- chat.names = creator_only: nobody but the creator is named ----------

def name_scrubber(others: list[dict]):
    """text -> text with every listed person's name replaced by their role ("Stephanie's call" -> "the coach's
    call"; capitalised at the start of a sentence, upper-cased in an ALL CAPS line). Identity when nobody is listed."""
    roles = {str(x["name"]).lower(): str(x["role"]) for x in others or [] if x.get("name") and x.get("role")}
    if not roles:
        return lambda text: text
    rx = re.compile(r"(?<![\w@])(" + "|".join(re.escape(n) for n in sorted(roles, key=len, reverse=True))
                    + r")(['’]s)?(?![\w])", re.I)

    def sub(m: re.Match) -> str:
        rep = roles[m.group(1).lower()] + (m.group(2) or "")
        if m.group(1).isupper() and len(m.group(1)) > 1:
            return rep.upper()
        before = m.string[:m.start()].rstrip()
        return rep[:1].upper() + rep[1:] if not before or before[-1] in ".!?" else rep

    def scrub(text):
        return rx.sub(sub, text) if isinstance(text, str) and text else text
    return scrub


def scrub_names(moments: list[dict], plan: dict, scrub) -> None:
    """Every text the writer sees (what's on screen, what was said, the hooks) and the plan stored in chat.json."""
    for m in moments:
        for k in ("event", "_said", "speech", "quote", "onscreen_text", "_asks", "asks_chat"):
            if isinstance(m.get(k), str):
                m[k] = scrub(m[k])
        if isinstance(m.get("hooks"), list):
            m["hooks"] = [scrub(h) for h in m["hooks"]]
    plan["premise"] = scrub(plan.get("premise", ""))
    plan["nicknames"] = [x for x in plan.get("nicknames", []) if scrub(x) == x]
    for x in plan.get("lore", []):
        x["tag"] = scrub(x["tag"])
    for b in plan.get("bits", []):
        b["bit"] = scrub(b["bit"])
        for bt in b.get("beats", []):
            bt["do"] = scrub(bt["do"])
    cp = plan.get("copypasta")
    if cp:
        cp["text"] = scrub(cp["text"])
        for mu in cp.get("mutations", []):
            mu["text"] = scrub(mu["text"])
    for q in plan.get("polls", []):
        q["ask"], q["outcome"] = scrub(q["ask"]), scrub(q.get("outcome", ""))
    for x in plan.get("cast", []):
        x["catchphrase"] = scrub(x.get("catchphrase", ""))
        if x.get("bet"):
            x["bet"]["text"] = scrub(x["bet"]["text"])
        if x.get("turn"):
            x["turn"]["to"] = scrub(x["turn"]["to"])


# ---------- the two crowd axes: how many people are watching, and how many of them are regulars ----------

# Each audience preset scales the whole chat. "medium" is the engine as it always was (30 chatters, density 1,
# filler 1), so `crowd_size`, `density` and `filler` keep working as fine-tune multipliers relative to it.
AUDIENCE = {
    #          viewers  chatters  AI lines  free filler  spam waves  longer lines  replies  drive-by share
    "tiny":   {"viewers": 8, "crowd": 8, "ai": 0.34, "filler": 0.25, "spam": 0.1, "long": 1.3, "reply": 1.6, "drive": 0.1},
    "small":  {"viewers": 40, "crowd": 15, "ai": 0.62, "filler": 0.5, "spam": 0.4, "long": 1.15, "reply": 1.3, "drive": 0.3},
    "medium": {"viewers": 200, "crowd": 30, "ai": 1.0, "filler": 1.0, "spam": 1.0, "long": 1.0, "reply": 1.0, "drive": 0.5},
    "big":    {"viewers": 2000, "crowd": 45, "ai": 0.95, "filler": 1.25, "spam": 1.4, "long": 0.7, "reply": 0.8, "drive": 0.75},
    "huge":   {"viewers": 20000, "crowd": 60, "ai": 1.0, "filler": 2.4, "spam": 2.6, "long": 0.4, "reply": 0.6, "drive": 0.9},
}


def audience(c: dict) -> dict:
    """chat.audience (a preset name or a viewer count) -> the volume knobs, with crowd_size / density / filler
    applied on top as multipliers (crowd_size is relative to medium's 30)."""
    raw = str(c.get("audience", "medium")).strip().lower()
    if raw in AUDIENCE:
        a = dict(AUDIENCE[raw], name=raw)
    else:
        try:
            v = max(1.0, float(raw))
        except ValueError:
            print(f"warning: unknown chat.audience {raw!r}, using medium", file=sys.stderr)
            v = AUDIENCE["medium"]["viewers"]
        pts = sorted(AUDIENCE.items(), key=lambda kv: kv[1]["viewers"])
        lo = max((p for p in pts if p[1]["viewers"] <= v), key=lambda p: p[1]["viewers"], default=pts[0])
        hi = min((p for p in pts if p[1]["viewers"] >= v), key=lambda p: p[1]["viewers"], default=pts[-1])
        if lo[0] == hi[0]:
            a = dict(lo[1])
        else:  # log-interpolate between the two nearest presets
            f = (math.log(v) - math.log(lo[1]["viewers"])) / (math.log(hi[1]["viewers"]) - math.log(lo[1]["viewers"]))
            a = {k: lo[1][k] + (hi[1][k] - lo[1][k]) * f for k in lo[1]}
        a["name"] = lo[0] if v < (lo[1]["viewers"] * hi[1]["viewers"]) ** 0.5 else hi[0]
        a["viewers"] = v
    a["crowd"] = max(5, round(a["crowd"] * c.get("crowd_size", 30) / 30))
    a["density"] = a["ai"] * c.get("density", 1.0)
    a["filler_x"] = a["filler"] * c.get("filler", 1.0)
    return a


def regulars(c: dict) -> float:
    try:
        return max(0.0, min(1.0, float(c.get("regulars", 0.5))))
    except (TypeError, ValueError):
        return 0.5


def room_note(aud: dict, reg: float, streamer: str) -> str:
    """Two lines telling the writer what kind of room this is."""
    v = int(aud["viewers"])
    if aud["name"] in ("tiny", "small"):
        size = (f"Room: a small stream (~{v} viewers). Chat talks TO the streamer"
                + (f" by name ({streamer})" if streamer else "") + ", answers them, notices every chatter; no spam walls.")
    elif aud["name"] in ("big", "huge"):
        size = (f"Room: a packed stream (~{v:,} viewers). Fast, short and loud; a thoughtful line is rare and gets "
                "buried; few people read each other.")
    else:
        size = f"Room: a mid-size stream (~{v} viewers)."
    if reg >= 0.66:
        com = ("Community: tight. Regulars know each other by name, call each other out, keep inside jokes and "
               "rivalries going; most replies are between regulars.")
    elif reg <= 0.33:
        com = ("Community: strangers. Most chatters say one thing and vanish; some are 'first time here'; regulars "
               "are a small island in the noise.")
    else:
        com = "Community: a core of regulars who know each other, plus drive-by viewers."
    return f"{size}\n{com}\n"


def resolve_language(c: dict, analysis: dict) -> str:
    """chat.language: auto (the analysis's language, else English) or a code. Only Latin-script languages the
    overlay fonts can draw are supported; anything else falls back to English."""
    raw = str(c.get("language") or "auto").strip().lower()
    if raw == "auto":
        raw = str(analysis.get("language") or "en").strip().lower()
    code = raw.split("-")[0].split("_")[0]
    if code not in LANGUAGES:
        if c.get("language", "auto") != "auto" or code not in ("", "en"):
            print(f"warning: chat language {raw!r} isn't supported yet; writing English", file=sys.stderr)
        return "en"
    return code


def parse_events(c: dict, style: dict) -> set[str]:
    """chat.events: 'all', 'none', or a comma list ('all,-mod' / 'clips,agree'). A crowd can switch some off by
    default (style events.disable)."""
    raw = str(c.get("events", "all")).strip().lower()
    out: set[str] = set()
    for tok in [x.strip() for x in raw.split(",") if x.strip()]:
        if tok == "all":
            out |= set(EVENT_TYPES) - set((style.get("events") or {}).get("disable", []))
        elif tok == "none":
            out.clear()
        elif tok.startswith("-"):
            out.discard(tok[1:])
        elif tok in EVENT_TYPES:
            out.add(tok)
        else:
            print(f"warning: unknown chat event {tok!r} (known: {', '.join(EVENT_TYPES)})", file=sys.stderr)
    return out


# ---------- crowd ----------

GENERIC_FIRST = ("jake mia noah lily ethan ava liam zoe mason ella leo ruby kai nova jay sam alex max finn ivy cole "
                 "maya luca nina omar sara theo jade ben tess ari remy dani rio jules kit sky quinn ash rowan").split()
GENERIC_WORD = ["plays", "gaming", "yt", "irl", "fn", "lol", "zz", "x", "tv", "official", "vibes", "2k", "hd"]
GENERIC_PATTERNS = ["{f}{n}", "{f}_{w}", "x{F}x", "{f}.{w}", "{F}TTV", "{f}{w}{n}", "its{F}", "{F}_{n}", "real{F}"]


def _handle(rng: random.Random, pats: list[str], **kw) -> str:
    n = rng.choice([rng.randint(1, 99), rng.randint(100, 9999), 67, 420, 69420, 1337, 2012, 2015, 2009, 2011])
    return rng.choice(pats).format(n=n, **kw)


LOOKALIKE_TRIES = 400  # then a look-alike handle (playoffdesk next to playoff_desk7) is allowed; a duplicate never


def make_handles(style: dict, n: int, rng: random.Random, taken: set[str] | None = None,
                 themed_share: float = 0.7, taken_names: set[str] | None = None) -> list[str]:
    """~70% themed handles from the style, ~30% everyday ones (real chats are full of jake2009s).

    `taken`: letters-only keys already in use (look-alikes are avoided while that's cheap); `taken_names`: lowercase
    names already in use, which are never repeated. A style's letters-only space is small (wholesome: ~1,000), and a
    long video's drive-by viewers used to exhaust it: every later name then cost 40,000 tries (minutes of CPU over a
    3-hour video) and could come out identical to an existing chatter's, which the chat editor refuses to save."""
    parts = style["usernames"]
    names: list[str] = []
    seen: set[str] = set(taken or ())
    exact: set[str] = set(taken_names or ())
    used: dict[str, int] = {}
    themed = round(n * themed_share)
    tries = 0
    while len(names) < n:
        tries += 1
        if len(names) < themed:
            a, b = rng.choice(parts["a"]), rng.choice(parts["b"])
            words = (f"a:{a}", f"b:{b}")
            name = _handle(rng, parts["patterns"], a=a, b=b, A=a.capitalize(), B=b.capitalize())
        else:
            f, w = rng.choice(GENERIC_FIRST), rng.choice(GENERIC_WORD)
            words = (f"f:{f}",)
            name = _handle(rng, GENERIC_PATTERNS, f=f, F=f.capitalize(), w=w)
        # no playoffdesk next to playoff_desk: every word appears in at most two handles
        if tries < 20000 and any(used.get(x, 0) >= 2 for x in words):
            continue
        key = re.sub(r"[^a-z]", "", name.lower())
        if (key in seen and tries < LOOKALIKE_TRIES * max(1, n)) or len(name) > 22:
            continue
        if name.lower() in exact:  # the space is used up: a number makes it a new person, never a duplicate
            if tries < 2 * LOOKALIKE_TRIES * max(1, n):
                continue
            base = name.rstrip("0123456789_")[:16] or "viewer"
            name = next((f"{base}{k}" for k in (rng.randint(10, 99999) for _ in range(1000))
                         if f"{base}{k}".lower() not in exact), f"{base}{len(exact)}")
        names.append(name)
        seen.add(key)
        exact.add(name.lower())
        for x in words:
            used[x] = used.get(x, 0) + 1
    return names


def build_crowd(style: dict, n: int, rng: random.Random) -> list[dict]:
    names = make_handles(style, n, rng)
    personas = list(style["personas"])
    rng.shuffle(personas)
    mod_persona = next((p for p in personas if re.search(r"\bmod\b", p, re.I)), None)
    if mod_persona and n >= 8:  # the moderator plays the crowd's mod persona; nobody else does
        personas.remove(mod_persona)
    crowd = []
    for i, name in enumerate(names):
        role = "mod" if i == 0 and n >= 8 else ("member" if rng.random() < 0.15 else "viewer")
        persona = mod_persona if role == "mod" and mod_persona else personas[i % len(personas)]
        crowd.append({"name": name, "role": role, "persona": persona,
                      "avatar": rng.choice(AVATAR_COLORS),
                      # a few chatters carry the chat, most rarely speak (Zipf-ish)
                      "weight": round(1 / (1 + i) ** 0.75, 4)})
    rng.shuffle(crowd)
    return crowd


AVATAR_COLORS = ["#e91e63", "#9c27b0", "#673ab7", "#3f51b5", "#2196f3", "#03a9f4", "#009688", "#4caf50",
                 "#8bc34a", "#ff9800", "#ff5722", "#795548", "#607d8b", "#f44336", "#00bcd4", "#cddc39"]


def tune_weights(crowd: list[dict], plan: dict, reg: float) -> None:
    """Regulars carry the AI depth: the cast talks more as `regulars` rises; at low values the rest of the crowd
    flattens out (many voices, nobody dominant)."""
    cast = {x["user"] for x in plan.get("cast", [])}
    others = [u for u in crowd if u.get("weight", 0) > 0 and u["name"] not in cast]
    top = max((u["weight"] for u in crowd if u.get("weight", 0) > 0), default=1.0)
    for u in others:
        u["weight"] = round(u["weight"] ** (0.45 + 0.55 * reg), 4)
    for u in crowd:
        if u["name"] in cast:
            u["weight"] = round(max(u.get("weight", 0.3), top * (0.3 + 0.7 * reg)), 4)


class Picker:
    """Weighted user choice that avoids the same voice twice in a row and respects who is in chat right now."""

    def __init__(self, crowd: list[dict], rng: random.Random, presence: dict | None = None, drive=None):
        # snapshot: real viewers, the creator and drive-bys (weight 0) are never picked
        self.crowd = [u for u in crowd if u.get("role") not in ("real", "creator") and u.get("weight", 0.3) > 0] \
            or [u for u in crowd if u.get("role") not in ("real", "creator")] or list(crowd)
        self.rng, self.recent = rng, []
        self.presence = presence or {}
        self.drive = drive

    def here(self, user: str, t: float) -> bool:
        return showrunner.present(self.presence, user, t)

    def pick(self, t: float | None = None, exclude=()) -> str:
        pool = [u for u in self.crowd if (t is None or self.here(u["name"], t)) and u["name"] not in exclude] \
            or [u for u in self.crowd if u["name"] not in exclude] or self.crowd
        weights = [max(1e-4, u.get("weight", 0.3)) for u in pool]
        for _ in range(6):
            u = self.rng.choices(pool, weights)[0]["name"]
            if u not in self.recent:
                break
        self.recent = (self.recent + [u])[-2:]
        return u

    def any(self, t: float, exclude=()) -> str:
        """Low-stakes lines (filler, votes, emotes, "^") can come from a drive-by viewer."""
        if self.drive is not None:
            who = self.drive.maybe(t)
            if who and who not in exclude:
                return who
        return self.pick(t, exclude)


def is_drive_by(u: dict) -> bool:
    """A one-off viewer DriveBys made up (persona "drive-by viewer", weight 0): not one of the room's chatters."""
    return bool(u.get("drive_by")) or (u.get("persona") == "drive-by viewer" and not u.get("weight"))


class DriveBys:
    """One-off viewers who say a line or two and vanish: free, local, and what makes a big chat feel big."""

    def __init__(self, style: dict, rng: random.Random, crowd: list[dict], share: float, grow: bool = True):
        self.style, self.rng, self.crowd, self.share, self.grow = style, rng, crowd, share, grow
        self.taken = {re.sub(r"[^a-z]", "", u["name"].lower()) for u in crowd}
        self.taken_names = {u["name"].lower() for u in crowd}  # exact names: never handed out twice
        self.pool = [u["name"] for u in crowd if u.get("persona") == "drive-by viewer"]  # editor redo: reuse them
        self.lines: dict[str, list[float]] = {}
        self.fresh: list[str] = []  # names created but not yet used

    def maybe(self, t: float) -> str | None:
        if self.share <= 0 or self.rng.random() >= self.share:
            return None
        around = [u for u, ts in self.lines.items() if len(ts) < 2 and 0 < t - ts[-1] < 25]
        if around and self.rng.random() < 0.25:
            u = self.rng.choice(around)
        elif self.grow:
            u = make_handles(self.style, 1, self.rng, self.taken, themed_share=float(self.rng.random() < 0.55),
                             taken_names=self.taken_names)[0]
            self.taken.add(re.sub(r"[^a-z]", "", u.lower()))
            self.taken_names.add(u.lower())
            self.crowd.append({"name": u, "role": "viewer", "persona": "drive-by viewer",
                               "avatar": self.rng.choice(AVATAR_COLORS), "weight": 0})
            self.fresh.append(u)
        elif self.pool:
            u = self.rng.choice(self.pool)
        else:
            return None
        self.lines.setdefault(u, []).append(t)
        return u

    def is_new(self, u: str) -> bool:
        return u in self.fresh and len(self.lines.get(u, [])) == 1


# ---------- typing quirks: the same person types the same way all video ----------
# A quirk is one string per chatter, kept in plan["quirks"] (so the editor's redo types the same way). Old plans hold
# one quirk ("lower", "sig:💀"); new ones combine up to four habits with "|": casing (lower / caps), punctuation
# (nopunct), emoji (sig:X = signs every line with X / noemoji = never uses emoji) and length (terse = 1-4 words /
# wordy = full sentences). The writer is told each chatter's habits, and apply_quirk + fit_length enforce them, so a
# chatter keeps one recognisable voice all video (evaluate.py's persona consistency).

QUIRKS = ("lower", "nopunct", "sig", "caps")
QUIRK_NOTE = {"lower": "types all lowercase", "nopunct": "never uses punctuation", "caps": "CAPS LOCK on short lines",
              "sig": "ends every line with {e}", "noemoji": "never uses emoji", "terse": "only ever types 1-4 words",
              "wordy": "writes full sentences (6-12 words)"}
SIG_EMOJI = ["💀", "🗿", "😭", "🔥", "😹", "🙏", "✨", "👀", "🫠", "💖", "📣", "🤝", "🥀", "😎", "☕", "📝"]
TERSE_WORDS, WORDY_WORDS = 4, 12


def style_emoji(style: dict) -> list[str]:
    """The crowd's own emoji (a devotional chatter signs with 🙏, not ☕)."""
    found: list[str] = []
    for pool in list((style.get("events") or {}).get("emotes", {}).values()) + list((style.get("spam") or {}).values()):
        for line in pool:
            for e in _EMOJI.findall(line):
                if e not in found:
                    found.append(e)
    found += [e for e in _EMOJI.findall(style.get("voice", "")) if e not in found]
    return found[:12] or SIG_EMOJI


def assign_quirks(crowd: list[dict], plan: dict, rng: random.Random, style: dict | None = None) -> dict:
    """Typing habits for the regulars and the chatters who talk most: a main habit weighted by the crowd (a deadpan
    crowd never gets caps lock), plus an emoji habit and a length habit, so every one of them is recognisable."""
    cast = {x["user"] for x in plan.get("cast", [])}
    sig = style_emoji(style) if style else SIG_EMOJI
    w = (style or {}).get("quirks") or {}
    weights = [max(0.0, float(w.get(k, d))) for k, d in zip(QUIRKS, (0.35, 0.25, 0.3, 0.1))]
    p_terse, p_wordy = float(w.get("terse", 0.3)), float(w.get("wordy", 0.15))
    p_noemoji = float(w.get("noemoji", 0.3))
    talkers = sorted((u for u in crowd if u.get("role") not in ("real", "creator") and u.get("weight", 0.3) > 0),
                     key=lambda u: (u["name"] not in cast, -u.get("weight", 0)))
    top = {u["name"] for u in talkers[:18]}  # the chatters the writer sees by name
    out = {}
    for u in talkers:
        if not (u["name"] in cast or u["name"] in top or rng.random() < 0.4):
            continue
        q = rng.choices(QUIRKS, weights)[0] if sum(weights) > 0 else "lower"
        parts = [f"sig:{rng.choice(sig)}" if q == "sig" else q]
        if q != "sig" and rng.random() < p_noemoji:
            parts.append("noemoji")
        r = rng.random()
        if q != "caps" and r < p_terse:
            parts.append("terse")
        elif r < p_terse + p_wordy and q != "caps":
            parts.append("wordy")
        out[u["name"]] = "|".join(parts)
    return out


_EMOJI = re.compile("[\U0001F000-\U0001FAFF☀-➿]")
_EMOJI_RUN = re.compile("\\s*[\U0001F000-\U0001FAFF☀-➿\uFE0F\u200D]+")


def quirk_parts(quirk: str | None) -> list[str]:
    return [q for q in (quirk or "").split("|") if q]


def apply_quirk(text: str, quirk: str | None, rng: random.Random) -> str:
    if not quirk or not text:
        return text
    for q in quirk_parts(quirk):
        if q == "lower":
            text = text.lower()
        elif q == "nopunct":
            text = re.sub(r"[.,!;:]+(?=\s|$)", "", text).replace("'", "").replace("’", "").strip() or text
        elif q == "caps":
            text = text.upper() if len(text) <= 30 else text
        elif q == "noemoji":
            text = re.sub(r"\s{2,}", " ", _EMOJI_RUN.sub("", text)).strip() or text
        elif q.startswith("sig:") and not _EMOJI.search(text) and rng.random() < (0.9 if "|" in quirk else 0.5):
            text = f"{text} {q[4:]}"
    return text


def quirk_note(quirk: str | None) -> str:
    notes = []
    for q in quirk_parts(quirk):
        if q.startswith("sig:"):
            notes.append(QUIRK_NOTE["sig"].format(e=q[4:]))
        elif QUIRK_NOTE.get(q):
            notes.append(QUIRK_NOTE[q])
    return ", ".join(notes)


def length_habit(quirk: str | None) -> str | None:
    parts = quirk_parts(quirk)
    return "terse" if "terse" in parts else ("wordy" if "wordy" in parts else None)


# ---------- line length: the shape the writer was asked for is the shape that ships ----------

SHAPE_CAP = {"tiny": 4, "short": 8, "longer": 15, "long": 15, "reply": 10}  # words, without the @name (wordiness 0)
_CUT = re.compile("(?<=[.?!…])\\s+|(?<=[\U0001F000-\U0001FAFF☀-➿])\\s+(?=\\S)|\\s+[—–-]\\s+|—|;\\s+|\\s+\\|\\s+")


def n_words(text: str) -> int:
    return len(re.findall(r"[^\W_]+(?:['’][^\W_]+)?", re.sub(r"^@\S+\s+", "", text)))


def shorten(text: str, cap: int) -> str | None:
    """`text` cut at a sentence / emoji / dash boundary to at most `cap` words (the first beats, which carry the
    reaction), or None when no such cut exists. Never cuts mid-clause."""
    if n_words(text) <= cap:
        return text
    parts = [x for x in _CUT.split(text) if x and x.strip()]
    if len(parts) < 2:
        parts = [x for x in re.split(r"(?<=,)\s+", text) if x.strip()]
        if len(parts) < 2 or n_words(parts[0]) < 3:
            return None
    def greedy(seq: list[str]) -> list[str]:
        got: list[str] = []
        for part in seq:
            if n_words(" ".join(got + [part])) > cap:
                break
            got.append(part)
        return got
    head, tail_parts = greedy(parts), greedy(parts[::-1])[::-1]
    # chat lines are setup -> twist: keep the end (the punchline) when it can stand alone, else the start
    out = tail_parts if n_words(" ".join(tail_parts)) >= 2 else head
    if not out or n_words(" ".join(out)) < 1:
        return None
    cut = " ".join(out).strip().rstrip(",;:—–-").strip()
    tail = _EMOJI_RUN.search(text.rstrip()[-6:]) if _EMOJI.search(text.rstrip()[-3:] or " ") else None
    if cut and tail and not _EMOJI.search(cut):  # the reaction emoji at the end carries the tone: keep it
        cut = f"{cut} {tail.group(0).strip()}"
    return cut or None


# ---------- planned beats belong to the chatter the plan names ----------

def _beat_no(b: dict, n: int) -> int:
    try:
        k = int(b.get("beat") or 0)
    except (TypeError, ValueError):
        return 0
    return k if 1 <= k <= n else 0


def _overlap(a: str, b: str) -> int:
    wa = {w for w in re.findall(r"[a-z0-9']+", a.lower()) if w not in _STOP and len(w) > 2}
    return len(wa & {w for w in re.findall(r"[a-z0-9']+", b.lower()) if w not in _STOP and len(w) > 2})


def bind_beats(msgs: list[dict], metas: list[dict]) -> dict[int, dict]:
    """Which writer messages carry which planned beat, and who must say them: {message index: {"user": forced
    chatter or None, "reply_to": forced target or None, "avoid": a chatter who must NOT say it}}.

    A beat line is found by its `beat` number; failing that (small models forget it), for a beat that belongs to a
    regular: the line the writer already gave that regular, else the line that quotes their catchphrase or echoes
    their bet. Then: bets, payoffs, turns, catchphrases and backseats go to their owner; a wrong bet's roast goes to
    someone else (aimed at the owner) and its cope to the owner; a rivalry thread alternates owner / pal; answers to a
    latecomer come from anyone but the latecomer, aimed at them."""
    out: dict[int, dict] = {}
    by_beat: dict[int, list[int]] = {}
    for j, b in enumerate(msgs):
        k = _beat_no(b, len(metas))
        if k:
            by_beat.setdefault(k, []).append(j)
    tagged = {j for js in by_beat.values() for j in js}
    for k, meta in enumerate(metas, 1):
        owner, kind = meta.get("owner"), meta.get("kind", "")
        js = list(by_beat.get(k, []))
        if not js and owner:  # the writer forgot the number: find the line by who or what it says
            free = [j for j in range(len(msgs)) if j not in tagged and j not in out]
            text = lambda j: str(msgs[j].get("text", ""))  # noqa: E731
            guess = next((j for j in free if str(msgs[j].get("user", "")).strip().lstrip("@").lower()
                          == owner.lower()), None)
            if guess is None and meta.get("phrase"):
                guess = next((j for j in free if meta["phrase"].lower() in text(j).lower()), None)
            if guess is None and meta.get("text"):
                best = max(free, key=lambda j: _overlap(meta["text"], text(j)), default=None)
                guess = best if best is not None and _overlap(meta["text"], text(best)) >= 2 else None
            if guess is None and kind in ("bet", "payoff", "roast"):
                want = "prediction" if kind == "bet" else "callback"
                guess = next((j for j in free if msgs[j].get("tag") == want), None)
            js = [guess] if guess is not None else []
            tagged |= set(js)
        if not js:
            continue
        if kind == "thread" and owner and meta.get("pal"):
            for n, j in enumerate(js[:3]):
                who, other = (owner, meta["pal"]) if n % 2 == 0 else (meta["pal"], owner)
                out[j] = {"user": who, "reply_to": other if n else None, "kind": kind, "owner": owner}
        elif kind == "roast" and owner:
            for n, j in enumerate(js):
                cope = n == len(js) - 1 and len(js) > 1
                out[j] = ({"user": owner, "reply_to": None} if cope else {"user": None, "reply_to": owner,
                                                                          "avoid": owner}) | {"kind": kind, "owner": owner}
        elif kind == "answer_to" and meta.get("target"):
            for j in js:
                out[j] = {"user": None, "reply_to": meta["target"], "avoid": meta["target"], "kind": kind}
        elif owner:
            out[js[0]] = {"user": owner, "reply_to": None, "kind": kind, "owner": owner}
    return out


def fit_length(text: str, shape: str | None, habit: str | None, keep: bool = False,
               caps: dict | None = None) -> str | None:
    """The line in the shape it was written for (and the chatter's length habit): cut at a natural boundary when it
    runs long. None = drop it (it can't be cut and runs well over). `keep` (planned beats, punchlines) never drops,
    it only cuts when it runs past 14 words."""
    caps = caps or SHAPE_CAP
    cap = caps.get(shape or "", caps["longer"])
    if habit == "terse":
        cap = min(cap, TERSE_WORDS + 1)
    elif habit == "wordy":
        cap = max(cap, WORDY_WORDS + 1)
    n = n_words(text)
    if n <= cap:
        return text
    cut = shorten(text, cap)
    if cut and n_words(cut) >= min(2, cap):
        return cut
    if n <= cap + 2 or (keep and n <= 14):
        return text
    if keep:
        return shorten(text, 14) or text
    return None


# ---------- timing ----------

def arrival(rng: random.Random, anchor: float, text: str, c: dict, hype: float | None = None) -> float:
    """When a message lands: event seen -> react -> type it out -> send. On a big moment (`hype` 7+) chat is already
    leaning in and reacts faster (x0.6-0.75); a lull reacts at the normal pace."""
    react = c["reaction_delay"] * rng.lognormvariate(0, 0.5)
    if hype is not None:
        react *= max(0.6, min(1.0, 1.1 - 0.05 * float(hype)))
    cps = c["typing_cps"] * rng.lognormvariate(0, 0.35)
    typing = len(text) / cps * (0.5 if len(text) <= 5 else 1.0)  # "W" / "💀" are thumb-spam fast
    return anchor + c["stream_delay"] + react + typing


# ---------- AI bursts ----------

SHAPES = ["tiny", "short", "long", "reply"]


def moment_mix(mix: dict, hype: float) -> dict:
    """The style's shape mix bent by the moment: a peak is a wall of tiny gut reactions ("W", "174??"), which also
    land sooner (less to type); a lull has room for the odd longer thought."""
    f = max(-1.0, min(1.0, (float(hype) - 5) / 5))
    out = dict(mix)
    out["tiny"] = mix.get("tiny", 0) * (1 + (0.35 if f > 0 else 0.25) * f)
    out["long"] = mix.get("long", 0) * (1 - (0.35 if f > 0 else 0.3) * f)
    total = sum(out.values()) or 1.0
    return {k: v / total for k, v in out.items()}


def shape_plan(n: int, mix: dict, rng: random.Random, carry: dict | None = None) -> dict[str, int]:
    """Split n messages into shapes by the style's mix (largest remainder, then a random tie-break). With `carry`
    (error diffusion over the whole video: what earlier moments were short of), small bursts no longer round a
    "longer" line into every 3-message moment; the video as a whole gets the mix that was asked for."""
    want = {k: n * mix.get(k, 0) + (carry or {}).get(k, 0.0) for k in SHAPES}
    got = {k: max(0, int(v)) for k, v in want.items()}
    while sum(got.values()) > n:  # a carried surplus can't take more than the burst has
        k = max((k for k in SHAPES if got[k]), key=lambda k: got[k] - want[k])
        got[k] -= 1
    order = sorted(SHAPES, key=lambda k: (want[k] - got[k], rng.random()), reverse=True)
    for k in order[: n - sum(got.values())]:
        got[k] += 1
    if carry is not None:
        for k in SHAPES:
            carry[k] = want[k] - got[k]
    return got


# ---------- wordiness: one dial from terse real chat (0) to roomier, wittier lines (1) ----------
# The style's shape_mix is the terse end; wordiness w blends it toward a roomy mix (few tiny lines, a third longer
# jokes) and widens the word ranges. 0 = real-chat lengths (median ~20-28 chars; the gpt-4.1 judge found it ~1 point
# less funny than the old long lines), 0.25 = the default (median ~30-32 chars, near parity with the long lines in a
# blind A/B), 1 = v2-like (median ~40+, wittier but longer than any real chat).
ROOMY_MIX = {"tiny": 0.10, "short": 0.45, "long": 0.30}


def wordiness(c: dict) -> float:
    try:
        return max(0.0, min(1.0, float(c.get("wordiness", 0.25))))
    except (TypeError, ValueError):
        return 0.25


def shape_ranges(w: float) -> dict[str, tuple[int, int]]:
    """Words per shape at wordiness w (0: short 4-7, longer 8-14, reply 3-8; 1: short 4-9, longer 9-18, reply 4-12)."""
    return {"tiny": (1, 3), "short": (4, 7 + int(2 * w + 1e-9)), "long": (8 + int(w + 1e-9), 14 + int(4 * w + 1e-9)),
            "reply": (3 + int(w + 1e-9), 8 + int(4 * w + 1e-9))}


def shape_caps(w: float) -> dict[str, int]:
    """What fit_length lets through before it cuts (a word or two of slack over the asked range)."""
    r = shape_ranges(w)
    return {"tiny": 4, "short": r["short"][1] + 1, "longer": r["long"][1] + 1, "long": r["long"][1] + 1,
            "reply": r["reply"][1] + 2}


def wordy_mix(mix: dict, w: float) -> dict:
    """The style's (terse) shape mix blended toward ROOMY_MIX; the reply share is the style's own."""
    out = {k: (1 - w) * mix.get(k, 0) + w * ROOMY_MIX.get(k, mix.get(k, 0)) for k in SHAPES}
    total = sum(out.values()) or 1.0
    return {k: v / total for k, v in out.items()}


def shape_ask(w: float) -> dict[str, str]:
    r = shape_ranges(w)
    return {"tiny": "tiny (1-3 words)", "short": f"short ({r['short'][0]}-{r['short'][1]} words)",
            "long": f"longer ({r['long'][0]}-{r['long'][1]} words, never more)",
            "reply": f"reply ({r['reply'][0]}-{r['reply'][1]} words)"}


SHAPE_ASK = shape_ask(0.0)


def burst_size(m: dict, style: dict, density: float) -> int:
    b = style["burst"]
    # x(0.62 + 0.09 * hype): ~1 on an average moment, lulls quieter and peaks louder - real chat is bursty
    n = (b["base"] + b["per_hype"] * m["hype"]) * density * (0.62 + 0.09 * m["hype"])
    if m.get("static"):
        n /= 3
    return max(0, min(b.get("max", 16), round(n)))


def plan_bits(moments: list[dict], cfg: dict) -> dict:
    """Showrunner pass: one cheap call over the whole video so parallel chunks share memory (see showrunner.py).
    generate() passes the crowd, the analysis and the language in its private run config."""
    return showrunner.plan_show(moments, cfg, cfg.get("_crowd") or [], cfg.get("_analysis"),
                                cfg.get("_language", "en"))


def write_bursts(moments: list[dict], crowd: list[dict], cfg: dict, plan: dict | None = None,
                 seed: int = 0) -> dict[int, list[dict]]:
    c, style = cfg["chat"], cfg["_style"]
    plan = plan or showrunner.empty_plan()
    aud, reg = cfg.get("_aud") or audience(c), regulars(c)
    language = cfg.get("_language", "en")
    events = cfg.get("_events", set(EVENT_TYPES))
    quirks = plan.get("quirks", {})
    humor, helpful = float(c.get("humor", 0.6)), float(c.get("helpfulness", 0.3))
    rules = "".join(f"- {r}\n" for r in style.get("rules", []))
    if str(c.get("names", "anyone")).strip().lower() == "creator_only":
        rules += ("- Never name anyone but the streamer: the people the streamer talks to are 'the coach', 'their "
                  "teammate' and so on, as the log calls them.\n")
    cast = {x["user"]: x for x in plan.get("cast", [])}
    people = sorted((u for u in crowd if u.get("role") not in ("real", "creator") and u.get("weight", 0.3) > 0),
                    key=lambda u: (u["name"] not in cast, -u.get("weight", 0)))
    shown, rest = people[:18], people[18:]

    def line(u: dict) -> str:
        q = quirk_note(quirks.get(u["name"]))
        return (f"{u['name']} - {u.get('persona', '')}" + (f"; {q}" if q else "")
                + (" (moderator)" if u.get("role") == "mod" else ""))
    roster = "\n".join(line(u) for u in shown) + (f"\n(+{len(rest)} quieter chatters)" if rest else "")
    cast_lines = []
    for x in cast.values():
        bits = [x["stance"]]
        if x.get("catchphrase"):
            bits.append(f"catchphrase \"{x['catchphrase']}\" (only when a >> line says so)")
        if x.get("pal"):
            bits.append(f"{x['pal_type']} of {x['pal']}")
        cast_lines.append(f"- {x['user']}: " + "; ".join(bits))
    pron = (f"The streamer's pronouns are {c['pronouns']}." if c["pronouns"] else
            "The streamer's pronouns are unknown: never use he/she/him/her (or any gendered word) for the streamer.")
    refs = ", ".join(f'"{r}"' for r in style.get("refs", ["the streamer", "bro"]))
    lang = ""
    if language != "en":
        name, slang = LANGUAGES[language]
        lang = (f"LANGUAGE: write every message in {name}, the way {name}-speaking live chat really types"
                + (f" (e.g. {slang})" if slang else "") + "; adapt the crowd's slang into "
                f"{name} chat slang; keep usernames as they are; never gender the streamer.\n")
    help_note = (f"about {round(4 + 30 * helpful)}% of messages give a genuinely useful read, tip or answer." if helpful >= 0.15
                 else "chat isn't here to help; the odd tip is a joke.")
    # stable across chunks (style, crowd, cast, bits): OpenAI caches this prefix, so later calls pay less for it
    system = SYSTEM.format(
        context=cfg["analysis"]["context"], label=style["label"], voice=style["voice"],
        room=room_note(aud, reg, c.get("streamer", "")) + (f"How this crowd does things: {style['events']['flavor']}\n"
                                                            if (style.get("events") or {}).get("flavor") else ""),
        premise=f"The joke of this video: {plan['premise']}\n" if plan.get("premise") else "",
        examples=("Longer lines at this crowd's best (the bar to beat; never reuse them): "
                  + " | ".join(style["examples"][:8]) + "\n") if style.get("examples") else "",
        short_examples=("Most lines are this short, and the best still land a joke (the shape, not the words; never copy them): "
                        + " | ".join(style["short_examples"][:10]) + "\n") if style.get("short_examples") else "",
        joke_pct=round(25 + 50 * humor), help_note=help_note, refs=refs, pronouns=pron, rules=rules,
        median=round(20 + 20 * wordiness(c)),
        **{f"{k}_r": f"{a}-{b}" for k, (a, b) in shape_ranges(wordiness(c)).items() if k != "tiny"},
        extra=f"Creator's extra instructions: {c['extra']}\n" if c["extra"] else "", language=lang,
        streamer=c["streamer"] or "unknown", nicknames=", ".join(plan.get("nicknames", [])) or "none yet",
        roster=roster, cast="\n".join(cast_lines) or "- none",
        bits="\n".join(f"- B{k}: {b['bit']}" for k, b in enumerate(plan.get("bits", []))) or "- none")
    slang = list(style.get("slang", []))
    wordy = wordiness(c)
    mix = wordy_mix(dict(style.get("shape_mix", {"tiny": 0.4, "short": 0.35, "long": 0.15, "reply": 0.1})), wordy)
    asks = shape_ask(wordy)
    mix["long"] = mix.get("long", 0) * aud.get("long", 1.0)
    mix["reply"] = mix.get("reply", 0) * aud.get("reply", 1.0) * (0.7 + 0.6 * reg)
    total = sum(mix.values()) or 1.0
    mix = {k: v / total for k, v in mix.items()}
    idx = list(range(len(moments)))
    chunks = [idx[i:i + c["chunk"]] for i in range(0, len(idx), c["chunk"])]
    pres = plan.get("presence", {})
    # every moment's size and shapes, planned in video order before the chunks go out in parallel
    want_all: dict[int, int] = {}
    shapes_all: dict[int, dict[str, int]] = {}
    carry: dict[str, float] = {}
    srng = random.Random(f"{seed}-shapes")
    for i, m in enumerate(moments):
        n = max(burst_size(m, style, aud["density"]), len(m.get("_dirs") or []))  # every planned beat gets a line
        want_all[i] = n
        if not n:
            continue
        sp = shape_plan(n, moment_mix(mix, m["hype"]), srng, carry)
        if not sp["reply"] and n >= 3 and srng.random() < mix["reply"] * n:
            big = max(("tiny", "short"), key=lambda k: sp[k])  # small bursts still talk to each other
            if sp[big]:
                sp[big] -= 1
                sp["reply"] += 1
                carry[big] = carry.get(big, 0.0) + 1
                carry["reply"] = carry.get("reply", 0.0) - 1
        shapes_all[i] = sp

    def run(chunk: list[int]) -> dict[int, list[dict]]:
        wants = {i: want_all[i] for i in chunk}
        if not any(wants.values()):
            return {}
        r = random.Random(f"{seed}-{chunk[0]}")  # per-chunk variety, stable across reruns
        t0 = moments[chunk[0]]["t"]
        spotlight = r.sample(slang, min(5, len(slang))) if slang else []
        here = [u for u in people if showrunner.present(pres, u["name"], t0 + 2)] or people
        regs = [u["name"] for u in here if u["name"] in cast]
        k_regs = min(len(regs), round(2 + 6 * reg))
        others = [u["name"] for u in here if u["name"] not in cast]
        ow = [u.get("weight", 0.3) for u in here if u["name"] not in cast]
        active = r.sample(regs, k_regs) + (list(dict.fromkeys(r.choices(others, ow, k=24)))[:max(3, 11 - k_regs)]
                                           if others else [])
        lines = [f"SPOTLIGHT slang for this stretch: {', '.join(spotlight) or 'none'}",
                 f"Most active chatters this stretch (others chime in rarely): {', '.join(active)}"]
        mem = showrunner.memory(plan, t0, events, cfg.get("_scheduled"))
        if mem:
            lines.append(f"\nCHAT MEMORY at {clock(t0)} (reference it; never repeat old lines):")
            lines += [f"- {x}" for x in mem]
        if chunk[0] > 0:
            p = moments[chunk[0] - 1]
            lines.append(f"\nJust before (context only): [{mmss(p['t'])}] {p['event'][:120]}")
        lines.append("\nWrite messages for these moments:")
        for i in chunk:
            m = moments[i]
            lines.append(f"\nmoment {i} at {mmss(m['t'])} | hype {m['hype']} | mood {m['mood']}"
                         + (" | static: nothing new on screen" if m.get("static") else ""))
            lines.append(f"  on screen: {m['event']}")
            hooks = [str(h) for h in m.get("hooks") or [] if not _HUD.search(str(h).lower())]  # "33 ammo" invites
            # reading the HUD back; "1v1" or "chapter 2" is fine
            if hooks:
                lines.append(f"  hooks: {'; '.join(hooks)}")
            if isinstance(m.get("onscreen_text"), str) and m["onscreen_text"].strip():
                lines.append(f"  text on screen: {m['onscreen_text'][:80]}")
            said = m.get("_said") if "_said" in m else m.get("speech")
            if said:
                lines.append(f'  streamer said: "{said}"')
            if isinstance(m.get("quote"), str) and m["quote"].strip():
                lines.append(f'  quotable: "{m["quote"][:100]}"')
            for k, d in enumerate(m.get("_dirs") or [], 1):
                lines.append(f"  >> [{k}] {d}")
            if m.get("real"):
                lines.append("  REAL viewers are also chatting here (do not copy them; others may reply or agree): "
                             + " | ".join(f"{x['name']}: {x['text']}" for x in m["real"]))
            sp = shapes_all.get(i) or {"tiny": wants[i], "short": 0, "long": 0, "reply": 0}
            m["_replies_wanted"] = sp["reply"]
            ask = ", ".join(f"{v} {asks[k]}" for k, v in sp.items() if v)
            lines.append(f"  -> write exactly {wants[i]} messages: {ask}")
        try:
            got = openai_api.chat_json(c["model"], system, "\n".join(lines), "chat", CHAT_SCHEMA, c["temperature"],
                                       ledger=cfg.get("_ledger"))
            return {b["moment"]: b["messages"] for b in got["bursts"] if b["moment"] in wants}
        except (RuntimeError, ValueError, KeyError, TypeError) as e:  # one bad chunk shouldn't sink the video
            failures.append(str(e)[:200])
            return {}

    out: dict[int, list[dict]] = {}
    failures: list[str] = []
    progress = cfg.get("_progress") or (lambda *_: None)
    peek = cfg.get("_peek")  # optional: the newest lines of each part, for a live progress view
    private = str(c.get("names", "anyone")).strip().lower() == "creator_only"  # raw lines aren't name-scrubbed yet
    with ThreadPoolExecutor(max(1, c["workers"])) as ex:
        for k, part in enumerate(ex.map(run, chunks), 1):
            out.update(part)
            progress("generate", k, len(chunks))
            if peek:
                lines = [] if private else [
                    {"user": str(b.get("user") or ""), "text": clean_text(str(b.get("text") or ""))}
                    for i in sorted(part) for b in part[i] if isinstance(b, dict)]
                lines = [x for x in lines if x["user"] and x["text"] and not crude(x["text"])][-4:]
                try:
                    peek("write", {"done": k, "total": len(chunks), "lines": lines})
                except Exception as e:  # noqa: BLE001 (a live view never costs the chat)
                    print(f"warning: peek callback failed: {str(e)[:120]}", file=sys.stderr)
    if failures and len(failures) / max(1, len(chunks)) > 0.25:  # tolerate a few gaps, never a dead run
        raise RuntimeError(f"chat generation failed for {len(failures)}/{len(chunks)} chunks: {failures[0]}")
    if failures:  # a few gaps: filler and spam still cover them
        print(f"warning: {len(failures)} chat chunk(s) failed and were skipped: {failures[0]}", file=sys.stderr)
    return out


# ---------- variety guards ----------

_STOP = set("a an the is it its it's i im i'm u you ur your we they them this that what so to of in on at for and or but "
            "be was are am do does did have has had not no yes yo bro lol lmao just like get go he she his her".split())


_HUD = re.compile(r"\b\d[\d,.]*\s*(?:k\b)?\s*(?:xp|ammo|bullets?|dmg|damage|hp|health|shield|players?|left|alive|"
                  r"seconds?|secs?|s\b|meters?|m\b|kills?|elims?|mats|materials|wood|points?)\b"
                  r"|\b(?:xp|ammo|hp)\s*\d")


def cap_repeats(msgs: list[dict], style: dict, window: float = 75.0, limit: int = 2, max_drop: float = 0.15) -> list[dict]:
    """Drop AI lines that (a) reuse a content phrase or slang term already used `limit` times in the last `window`
    seconds, (b) push one slang term past ~1.5 uses per minute of video, or (c) repeat a 3-word phrase more than
    ~0.6x per minute anywhere in the video, (d) run far longer than chat ever does, (e) end a short line on a word
    already used that way too often ("hill arc", "gas station arc"), or (f) read the HUD back ("33 ammo") more than
    ~0.7x per minute. Parallel chunks can't see each
    other, so this is where cross-chunk repetition dies. Never drops more than `max_drop` of the AI lines. Planned
    repeats (a copypasta, a catchphrase: `_keep`) are exempt."""
    slang = [s.lower() for s in style.get("slang", []) if len(s) > 1]
    ai_total = sum(1 for x in msgs if x["kind"] == "ai")
    minutes = max(1.0, (max((x["t"] for x in msgs), default=60) / 60))
    slang_cap, tri_cap = max(2, round(1.5 * minutes)), max(2, round(0.6 * minutes))
    caps = {"end:": max(3, round(0.8 * minutes)), "hud:": max(3, round(1.2 * minutes))}
    budget = int(ai_total * max_drop)
    recent: list[tuple[float, set[str]]] = []
    totals: dict[str, int] = {}
    out = []
    for x in sorted(msgs, key=lambda x: x["t"]):
        if x["kind"] != "ai" or x.get("_keep"):
            out.append(x)
            continue
        low = re.sub(r"^@\S+\s+", "", x["text"].lower())
        ws = [w for w in re.findall(r"[a-z0-9']+", low)]
        keys = {f"{a} {b}" for a, b in zip(ws, ws[1:]) if a not in _STOP or b not in _STOP}
        keys |= {f"slang:{s}" for s in slang if re.search(rf"(?<![a-z0-9]){re.escape(s)}(?![a-z0-9])", low)}
        tris = {f"tri:{a} {b} {c}" for a, b, c in zip(ws, ws[1:], ws[2:]) if {a, b, c} - _STOP}
        if len(ws) >= 2:
            keys.add(f"start:{ws[0]}")  # "bro ..." x6 in a minute
        if 2 <= len(ws) <= 4 and ws[-1] not in _STOP and len(ws[-1]) >= 3:  # "hill arc", "gas station arc"...
            tris.add(f"end:{ws[-1]}")
        if len(ws) <= 7 and _HUD.search(low):  # "33 ammo", "37 left is nasty": reading the HUD back
            tris.add("hud:")
        recent = [(t, k) for t, k in recent if x["t"] - t < window]
        counts: dict[str, int] = {}
        for _, ks in recent:
            for k in ks:
                counts[k] = counts.get(k, 0) + 1
        over = (any(counts.get(k, 0) >= (limit + 2 if k.startswith("start:") else limit) for k in keys)
                or any(totals.get(k, 0) >= slang_cap for k in keys if k.startswith("slang:"))
                or any(totals.get(k, 0) >= caps.get(k[:4], tri_cap) for k in tris)
                or len(x["text"]) > 120 or len(ws) > 18)
        if budget > 0 and over:
            budget -= 1
            continue
        recent.append((x["t"], keys))
        for k in keys | tris:
            totals[k] = totals.get(k, 0) + 1
        out.append(x)
    return out


def cap_catchphrases(msgs: list[dict], plan: dict) -> list[dict]:
    """A catchphrase is funny three times, not nine: its owner gets 3 uses, everyone else 1 between them (chat
    adopting a regular's catchphrase is a real community moment; chat parroting it all video is not)."""
    phrases = {x["catchphrase"].lower(): x["user"] for x in plan.get("cast", []) if len(x.get("catchphrase", "")) >= 4}
    if not phrases:
        return msgs
    own: dict[str, int] = {}
    other: dict[str, int] = {}
    out = []
    for x in sorted(msgs, key=lambda x: x["t"]):
        hit = next((p for p in phrases if x["kind"] == "ai" and p in x["text"].lower()), None)
        if hit:
            counter, cap = (own, 3) if x["user"] == phrases[hit] else (other, 1)
            if counter.get(hit, 0) >= cap:
                continue
            counter[hit] = counter.get(hit, 0) + 1
            x["_keep"] = True  # planned repetition: cap_repeats leaves it alone
        out.append(x)
    return out


def fix_orphans(msgs: list[dict], window: float = 60.0) -> list[dict]:
    """A reply whose target said nothing in the last minute (its setup was dropped by a guard or the safety filter)
    becomes a plain line: "@name" pointing at nobody reads like a bug. A planned roast of an old bet (`_aimed`) keeps
    its @owner as long as the owner said anything before it."""
    last: dict[str, float] = {}
    for x in sorted(msgs, key=lambda x: x["t"]):
        to = x.get("reply_to")
        if to and x.get("_aimed") and to in last:
            pass
        elif to and x["kind"] == "ai" and x["t"] - last.get(to, -1e9) > window:
            x.pop("reply_to", None)
            x["text"] = re.sub(rf"^@{re.escape(to)}\s+", "", x["text"])
            if x.get("tag") == "punchline":
                x.pop("tag")
        last[x["user"]] = x["t"]
    return msgs


def _safety(msgs: list[dict], cfg: dict) -> tuple[list[dict], list[dict]]:
    """slopchat.safety (owned by the safety module) when installed; a no-op until then. Never raises."""
    try:
        from . import safety
    except ImportError:
        return msgs, []
    try:
        kept, dropped = safety.filter_messages(msgs, cfg)
        return list(kept), list(dropped)
    except Exception as e:  # the contract says it never raises; a broken filter must still not sink the chat
        print(f"warning: safety filter failed: {str(e)[:150]}", file=sys.stderr)
        return msgs, []


# ---------- assembly ----------

def chat_story(analysis: dict) -> dict | None:
    """What the player needs from the analysis to show the chat's plan on its timeline and pick where to start: the
    story's acts, and per moment its time, salience (the engine's chat-worthiness, 0-10) and hype, plus the creator's
    quotable line and the on-screen text where they matter. Compact (~2-4 KB for 5 minutes); a v1 analysis (no
    story, no salience) still gets its moments, with hype standing in for salience."""
    ms = [m for m in analysis.get("moments") or [] if isinstance(m, dict) and isinstance(m.get("t"), (int, float))]
    if not ms:
        return None
    rows = []
    for m in ms:
        hype = int(m.get("hype") or 0)
        sal = int(m["salience"]) if isinstance(m.get("salience"), (int, float)) else hype
        row = {"t": round(float(m["t"]), 2), "s": sal, "h": hype}
        if isinstance(m.get("quote"), str) and m["quote"].strip():
            row["q"] = m["quote"].strip()[:160]
        if sal >= 6 and isinstance(m.get("onscreen_text"), str) and m["onscreen_text"].strip():
            row["x"] = m["onscreen_text"].strip()[:60]
        rows.append(row)
    st = analysis.get("story") if isinstance(analysis.get("story"), dict) else {}
    acts = [{"t0": round(float(a["t0"]), 2), "t1": round(float(a["t1"]), 2), "label": str(a.get("label") or "")[:60]}
            for a in st.get("acts") or [] if isinstance(a, dict) and isinstance(a.get("t0"), (int, float))
            and isinstance(a.get("t1"), (int, float))]
    return {"acts": acts, "moments": rows}


def generate(analysis: dict, cfg: dict, real: list[dict] | None = None, *, crowd: list[dict] | None = None,
             plan: dict | None = None, window: tuple[float, float] | None = None, seed: int | None = None) -> dict:
    """`real`: viewer comments [{name, text, t?}] to weave in (see community.py).
    `crowd`/`plan`/`window`/`seed` are for regenerate_window: same chatters and memory, only the [t0, t1) slice."""
    c, style = cfg["chat"], cfg["_style"]
    moments, interval, duration = [dict(m) for m in analysis["moments"]], analysis["interval"], analysis["duration"]
    seed = seed or c["seed"] or int(hashlib.sha1(
        f"{duration}{moments[0]['event'] if moments else ''}{style['name']}".encode()).hexdigest()[:8], 16)
    rng = random.Random(seed)
    t_lo, t_hi = window or (0.0, duration)
    aud, reg = audience(c), regulars(c)
    language = resolve_language(c, analysis)
    events = parse_events(c, style)
    fresh_crowd = not crowd
    crowd = ([{**u, "weight": u.get("weight", 0.3)} for u in crowd] if crowd
             else build_crowd(style, aud["crowd"], rng))
    names = {u["name"].lower(): u["name"] for u in crowd}
    msgs: list[dict] = []

    # 0. Real viewer messages: pin them to moments first so the AI crowd can react to them
    if real:
        from . import community
        real = [dict(x) for x in real]
        community.match(real, moments, cfg)
        community.place(real, moments, interval, rng)
        for x in real:
            i = max(0, min(len(moments) - 1, int(x["anchor"] // interval)))
            moments[i].setdefault("real", []).append(x)
            t = x["anchor"] if x.get("exact") else arrival(rng, x["anchor"], x["text"], c)
            msgs.append({"t": t, "user": x["name"], "text": x["text"], "kind": "real"})
            if x["name"].lower() not in names:
                names[x["name"].lower()] = x["name"]
                crowd.append({"name": x["name"], "role": "real", "persona": "real viewer",
                              "avatar": rng.choice(AVATAR_COLORS), "weight": 0})
    real_names = {x["name"] for x in real or []}
    protected = real_names | {u["name"] for u in crowd if u.get("role") in ("real", "creator")}

    # 1. Memory: listen to the speech, plan the show, decide who is here when, and pin the beats to moments
    showrunner.attach_speech(analysis, moments)
    run_cfg = {**cfg, "_events": events, "_aud": aud, "_language": language}  # never mutate the caller's cfg
    if plan is not None:
        plan = showrunner.upgrade_plan(plan, moments, language)
    else:
        plan = plan_bits(moments, {**run_cfg, "_crowd": crowd, "_analysis": analysis})
        plan = showrunner.upgrade_plan(plan, moments, language)
    private = str(c.get("names", "anyone")).strip().lower() == "creator_only"
    scrub = name_scrubber((plan.get("others") or showrunner.clean_others([], moments)) if private else [])
    if private:  # what the writer sees and the plan chat.json stores: roles, not names
        plan.setdefault("others", showrunner.clean_others([], moments))
        scrub_names(moments, plan, scrub)
    if not c.get("arcs", True):
        plan["cast"] = []
    if not c.get("callbacks", True):
        plan.update(lore=[], bits=[], copypasta=None)
    style = dynamics.localize(style, plan, language)
    run_cfg["_style"] = style
    prng = random.Random(f"{seed}-plan")
    if fresh_crowd:
        tune_weights(crowd, plan, reg)
    showrunner.assign_presence(plan, crowd, duration, prng, events)
    if "quirks" not in plan:
        plan["quirks"] = assign_quirks(crowd, plan, prng, style)
    quirks = plan["quirks"]
    drive = DriveBys(style, random.Random(f"{seed}-drive"), crowd, aud["drive"] * (1 - reg) ** 0.8,
                     grow=window is None)
    picker = Picker(crowd, rng, plan["presence"], drive)
    # memory is sparse on purpose: planned beats are ~10-20% of the AI lines (more with humor and regulars)
    ai_lines = sum(burst_size(m, style, aud["density"]) for m in moments)
    share = 0.08 + 0.12 * (float(c.get("humor", 0.6)) + reg) / 2
    showrunner.directives(moments, plan, style, run_cfg, random.Random(f"{seed}-beats"), window,
                          budget=max(4, round(ai_lines * share)))
    if window is not None:
        run_cfg.pop("_peek", None)  # a redo of one part has no live view
    elif run_cfg.get("_peek"):  # the cast and the running bits, before a single line is written
        try:
            run_cfg["_peek"]("cast", {"plan": plan, "crowd": crowd})
        except Exception as e:  # noqa: BLE001
            print(f"warning: peek callback failed: {str(e)[:120]}", file=sys.stderr)
    english = language == "en"
    subject = style.get("neutral_subject", "they")

    def voice(text: str) -> str:
        text = scrub(clean_text(text))
        if english and not c["pronouns"]:
            text = neutralize(text, subject)
        return text

    times: dict[str, list[float]] = {}

    def record(x: dict) -> None:
        msgs.append(x)
        times.setdefault(x["user"], []).append(x["t"])

    for x in msgs:
        times.setdefault(x["user"], []).append(x["t"])
    for x in dynamics.anchors(plan, style, events, rng, picker, (t_lo, t_hi), c, arrival):
        x["text"] = voice(x["text"])
        if x["text"] and not crude(x["text"]):
            record(x)

    def last_before(user: str, t: float) -> float | None:
        return max((s for s in times.get(user, []) if s <= t), default=None)

    # 2. AI-written reactions, pinned to the moment (or to the exact end of the speech they react to)
    src = [m for m in moments if t_lo - interval / 2 <= m["t"] < t_hi + interval / 2] if window else moments
    bursts = write_bursts(src, crowd, run_cfg, plan, seed)
    cast_names = {x["user"] for x in plan.get("cast", [])}
    last_ai: dict[str, float] = {}
    shaping = {"cut": 0, "dropped": 0, "moved": 0, "bound": 0, "captions": 0}
    caps = shape_caps(wordiness(c))
    drop_budget = int(0.12 * sum(len(b) for b in bursts.values()))  # length drops never thin the chat much
    caption_budget = int(0.08 * sum(len(b) for b in bursts.values()))
    scene: dict[int, set[str]] = {}

    copied = {re.sub(r"[^a-z0-9]+", " ", x.lower()).strip()
              for x in list(style.get("examples") or []) + list(style.get("short_examples") or [])} - {""}

    def is_caption(text: str, i: int) -> bool:
        """A short line that only names what's on screen or repeats what was said ("launch pad", "high ground
        again", "storm timer"): no feeling, no verdict, no joke. Excited ALL CAPS / "!" on a big moment is a reaction."""
        if n_words(text) > 6 or _EMOJI.search(text) or text.rstrip().endswith("?"):
            return False
        if src[i]["hype"] >= 7 and ("!" in text or text.isupper()):
            return False
        words = _content(text)
        if len(words) < 2:
            return False
        if i not in scene:
            near = src[max(0, i - 3):i + 1]
            scene[i] = _content(" ".join(" ".join([str(m.get("event") or ""), " ".join(map(str, m.get("hooks") or [])),
                                                    str(m.get("onscreen_text") or ""), str(m.get("_said") or "")])
                                         for m in near))
        return len(words & scene[i]) / len(words) >= 0.75

    phrases = {re.sub(r"[^a-z0-9]+", " ", x["catchphrase"].lower()).strip(): x["user"]
               for x in plan.get("cast", []) if len(x.get("catchphrase") or "") >= 4}
    phrases.pop("", None)

    def phrase_owner(text: str) -> str | None:
        low = re.sub(r"[^a-z0-9]+", " ", text.lower())
        return next((u for p, u in phrases.items() if f" {p} " in f" {low} "), None)

    def fits(user: str, text: str, shape: str | None) -> bool:
        """Would `user` type a line this long? (a terse chatter never types a sentence)"""
        return length_habit(quirks.get(user)) != "terse" or n_words(text) <= TERSE_WORDS + 1

    bet_t = {x["user"]: x["bet"]["t"] for x in plan.get("cast", []) if x.get("bet")}
    voiced: set[str] = {u for u, bt in bet_t.items() if window and bt < t_lo}  # said before a redo's window
    for i, burst in sorted(bursts.items()):
        if not 0 <= i < len(src):
            continue
        m = src[i]
        burst = [b for b in burst if isinstance(b, dict)]
        bound = bind_beats(burst, m.get("_beats") or [])
        named = ({u for u in cast_names if any(u in d for d in m.get("_dirs") or [])}
                 | {v["user"] for v in bound.values() if v.get("user")})
        prev_user = None
        burst_out: list[dict] = []
        for j, b in enumerate(burst):
            text = voice(str(b.get("text", "")))
            if not text or crude(text) or re.sub(r"[^a-z0-9]+", " ", text.lower()).strip() in copied:
                continue  # (a style example copied word for word would turn up in every video)
            about = b.get("about", "screen")
            tag = b.get("tag", "") if b.get("tag", "") in TAGS else ""
            said_end = m.get("_said_end") if m.get("_said") else None
            if (about == "speech" or tag == "answer") and (said_end or m.get("speech_end")) is not None:
                anchor = said_end if said_end is not None else m["speech_end"]
            elif about == "tangent":
                anchor = m["t"] - interval / 2 + rng.random() * interval
            else:  # the event became visible somewhere in the half-window before the sample
                anchor = m["t"] - rng.random() * interval * 0.5
            bind = bound.get(j) or {}
            if bind.get("kind") in ("payoff", "roast") and bind.get("owner") not in voiced:
                continue  # a payoff for a bet nobody heard would be the bet's first mention, after its outcome
            avoid = {bind["avoid"]} if bind.get("avoid") else set()
            forced = bind.get("user")
            if forced and forced not in protected and forced in names.values() and picker.here(forced, anchor + 1):
                user = forced  # a planned beat belongs to the regular the plan names, whoever the writer picked
                shaping["bound"] += 1
            else:
                forced = None
                user = names.get(str(b.get("user", "")).strip().lstrip("@").lower())
                if not user or user in protected or user in avoid or not picker.here(user, anchor + 1):
                    user = picker.pick(anchor, exclude=avoid)  # never a real viewer's mouth, or a gone viewer's
            target = names.get(str(b.get("reply_to", "")).strip().lstrip("@").lower())
            if bind.get("reply_to") and bind["reply_to"] in names.values():
                target = bind["reply_to"]
            owner = None if forced else phrase_owner(text)
            if owner and owner != user and owner != target and owner not in protected and picker.here(owner, anchor + 1):
                user = forced = owner  # a catchphrase belongs to its regular (quoting it AT them is chat adopting it)
                named.add(owner)
                shaping["bound"] += 1
            if not target and tag == "punchline" and prev_user:  # a punchline answers its setup: the line before
                target = prev_user
            if target and (target == user or not picker.here(target, anchor) and target not in real_names):
                target = None
            if text.startswith("@"):  # the model typed the @name itself
                first, _, rest = text.partition(" ")
                typed = names.get(first[1:].lower().rstrip(",:"))
                if typed and rest:
                    target, text = target or typed, rest
            if target and text.lower().startswith(target.lower()):
                text = text[len(target):].lstrip(" ,:-") or text
            # the shape the writer was asked for is the shape that ships (and a terse chatter stays terse)
            shape = b.get("shape") if b.get("shape") in SHAPE_NAMES else None
            if target and shape in (None, "short"):
                shape = "reply"
            keep = bool(bind) or tag in ("punchline", "callback", "prediction", "answer")
            habit = None if bind else length_habit(quirks.get(user))  # a planned beat (a bet!) is never trimmed to
            fitted = fit_length(text, shape, habit, keep, caps)             # a one-worder's habit; cuts keep the punchline
            if fitted is None and not forced and not fits(user, text, shape):
                alt = next((a for a in (picker.pick(anchor, exclude=avoid | {target}) for _ in range(6))
                            if fits(a, text, shape)), None)
                if alt:  # a sentence from a one-word chatter: someone wordier says it
                    user, shaping["moved"] = alt, shaping["moved"] + 1
                    fitted = fit_length(text, shape, length_habit(quirks.get(user)), keep, caps)
            if fitted is None:
                if drop_budget > 0:
                    drop_budget -= 1
                    shaping["dropped"] += 1
                    continue
                fitted = shorten(text, caps["longer"]) or text
            elif fitted != text:
                shaping["cut"] += 1
            text = fitted
            if not bind and not target and tag in ("", "tip") and caption_budget > 0 and is_caption(text, i):
                caption_budget -= 1  # filler and the rest of the burst cover the gap
                shaping["captions"] += 1
                continue
            t_arr = arrival(rng, anchor, text, c, m["hype"])
            if target:
                tt = last_before(target, t_arr + 6)
                if tt is None:  # answering someone who hasn't said anything: just say it
                    target = target if target in real_names else None
                elif tt >= t_arr - 45:  # a reply lands after what it answers
                    if tag == "punchline":  # comedic timing: the punchline lands 1-3 s after its setup
                        t_arr = max(anchor + 0.5, tt + rng.uniform(1.0, 3.0))  # never before its own moment
                    else:
                        t_arr = max(t_arr, tt + rng.uniform(1.5, 4.0) + min(3.0, len(text) / c["typing_cps"] * 0.5))
            if t_arr - last_ai.get(user, -1e9) < 4.0:  # real people don't post every second
                if user in named:
                    t_arr = last_ai[user] + 4.0 + rng.random()
                else:
                    for _ in range(6):
                        alt = picker.pick(anchor, exclude=({target} if target else set()) | avoid)
                        if t_arr - last_ai.get(alt, -1e9) >= 4.0 and fits(alt, text, shape):
                            user = alt
                            break
            text = apply_quirk(text, quirks.get(user), rng)  # the typing habits of whoever finally says it
            last_ai[user] = t_arr
            prev_user = user
            x = {"t": t_arr, "user": user, "text": f"@{target} {text}" if target else text, "kind": "ai"}
            if target:
                x["reply_to"] = target
                if bind.get("reply_to") == target:
                    x["_aimed"] = True  # a roast of an old bet: aimed at its owner even if they've been quiet
            if tag:
                x["tag"] = tag
            kind = bind.get("kind")
            if bind.get("owner") and (kind in ("payoff", "roast") or (kind in ("bet", "turn") and bind["owner"] == user)):
                x["_beat"] = (kind, bind["owner"])  # showrunner.settle_bets: when the plan really lands in chat
            record(x)
            burst_out.append(x)
            if bind.get("kind") == "bet" and bind.get("owner") == user:
                voiced.add(user)
        # the writer was asked for replies but answered nobody (small models skip reply_to): the short lines after
        # someone else's line become answers to it, which is how a live chat reads anyway
        missing = m.get("_replies_wanted", 0) - sum(1 for x in burst_out if x.get("reply_to"))
        for k in range(1, len(burst_out)):
            if missing <= 0:
                break
            x, prev = burst_out[k], burst_out[k - 1]
            if (x.get("reply_to") or x["user"] in named or prev["user"] == x["user"] or len(x["text"]) > 70
                    or prev["user"] in protected and prev["user"] not in real_names):
                continue
            x["reply_to"], x["text"] = prev["user"], f"@{prev['user']} {x['text']}"
            x["t"] = max(x["t"], prev["t"] + rng.uniform(1.5, 4.0))
            missing -= 1

    def moment_at(t: float) -> dict:
        return moments[max(0, min(len(moments) - 1, int(t // interval)))]

    # 3. Free filler: a Poisson stream whose rate follows the hype curve (thinning), partly from drive-by viewers
    fill = style["filler"]
    ev = dynamics.pools(style)
    filler_used: dict[str, float] = {}
    rate_max = style["filler_rate"] * aud["filler_x"] * (0.75 if events else 1.0) * 1.5  # events bring their own
    # lines; x1.5 keeps the old average volume under the steeper hype curve below
    t = t_lo
    while rate_max > 0:
        t += rng.expovariate(rate_max)
        if t >= t_hi:
            break
        m = moment_at(t)
        if rng.random() > 0.12 + 0.88 * (m["hype"] / 10) ** 1.6:  # real chat is bursty: quiet lulls, loud peaks
            continue
        pool = fill.get(m["mood"]) if rng.random() < 0.55 else None
        for _ in range(6):  # a filler line ("chat what we eating") can't come back within 150 s, "W" within 20 s
            text = rng.choice(pool or fill["any"])
            if t - filler_used.get(text, -1e9) > (20 if len(text) <= 4 else 150):
                break
        else:
            continue
        who = picker.any(t)
        tag = None
        fresh_lines = [x for x in ev.get("newcomer") or [] if t - filler_used.get(x, -1e9) > 150]
        if drive.is_new(who) and fresh_lines and rng.random() < 0.3:
            text, tag = rng.choice(fresh_lines), "newcomer"  # "first time here" from someone who never returns
        filler_used[text] = t
        x = {"t": t, "user": who, "text": text, "kind": "filler"}
        if tag:
            x["tag"] = tag
        record(x)

    # 4. Quick @replies: most real replies are tiny reactions aimed at someone a few seconds earlier (free)
    pool = style.get("replies") or ["real", "fr", "true", "lol", "nah", "facts", "+1"]
    ai_sorted = sorted((x for x in msgs if x["kind"] == "ai"), key=lambda x: x["t"])
    for x in ai_sorted:
        if rng.random() < 0.07 * aud["filler_x"] * aud["reply"]:
            who = picker.pick(x["t"])
            if who != x["user"]:
                record({"t": x["t"] + 1.2 + rng.random() * 4, "user": who, "text": f"@{x['user']} {rng.choice(pool)}",
                        "kind": "filler", "reply_to": x["user"]})

    # 5. Spam waves on big moments (everyone types the same thing at once; bigger rooms drown everything out)
    if c["spam_waves"]:
        for m in src:
            pool = style.get("spam", {}).get(m["mood"])
            if m.get("static") or m["hype"] < 7 or not pool:
                continue
            text = rng.choice(pool)
            anchor = m["t"] - rng.random() * interval * 0.5
            for _ in range(round(rng.randint(3, 3 + 2 * (m["hype"] - 6)) * c["density"] * aud["spam"])):
                variant = text if rng.random() < 0.7 else rng.choice(pool)
                record({"t": arrival(rng, anchor, variant, c), "user": picker.any(anchor),
                        "text": variant, "kind": "spam"})

    # 6. Chat dynamics: first, leavers, clips, emote walls, "^" chains, votes, settings asks, the mod
    for x in dynamics.reactions(moments, analysis, plan, msgs, style, run_cfg, rng, picker, (t_lo, t_hi),
                                duration, crowd):
        if x["kind"] == "ai":
            x["text"] = voice(x["text"])
        if x["text"]:
            record(x)

    # drop exact repeats of an AI line (models echo themselves across chunks, and short lines collide): a line of 2+
    # words never comes back, a one-word reaction not within 120 s, a catchphrase not within 90 s (its cap is below)
    seen: dict[str, float] = {}
    deduped = []
    for x in sorted(msgs, key=lambda x: x["t"]):
        key = re.sub(r"[^a-z0-9]+", " ", re.sub(r"(?<![\w@])@\S+", " ", x["text"].lower())).strip() or x["text"].strip()
        gap = 90 if phrase_owner(x["text"]) else (1e12 if len(key.split()) >= 2 else 120)
        if x["kind"] == "ai" and not x.get("_keep") and key in seen and x["t"] - seen[key] < gap:
            continue
        if x["kind"] == "ai":
            seen[key] = x["t"]
        deduped.append(x)
    msgs = cap_repeats(cap_catchphrases(deduped, plan), style)

    if c["moderate"]:
        from . import safety
        ai = [x for x in msgs if x["kind"] == "ai"]
        results: list[dict] = []
        for i in range(0, len(ai), 100):
            results += openai_api.moderation_results([x["text"] for x in ai[i:i + 100]])  # free endpoint
        # game talk ("that headshot was insane") is flagged as violence-only; keep it unless the crowd is strict
        strict = c.get("safety", "standard") == "strict"
        bad = {id(x) for x, r in zip(ai, results)
               if r.get("flagged") and (strict or not safety.game_violence_only(x["text"], r))}
        msgs = [x for x in msgs if id(x) not in bad]

    for x in msgs:  # real viewers' messages are never dropped, only pulled inside the video
        if x["kind"] == "real":
            x["t"] = min(max(0.2, x["t"]), duration - 1.5)
    msgs = [x for x in msgs if t_lo <= x["t"] < min(t_hi, duration)]
    msgs.sort(key=lambda x: x["t"])
    for x in msgs:  # safety net: nobody talks before arriving or after leaving
        if x["kind"] in ("ai", "filler", "spam") and x["user"] in plan["presence"] and not picker.here(x["user"], x["t"]):
            if x.get("tag") not in ("latecomer", "leave"):
                x["user"] = picker.pick(x["t"], exclude={x.get("reply_to")})
    # nobody sends twice inside a second, and two messages never land on the same instant
    last_by_user: dict[str, float] = {}
    prev = -1.0
    for x in msgs:
        x["t"] = max(x["t"], last_by_user.get(x["user"], -9) + 1.0, prev + 0.06)
        last_by_user[x["user"]] = prev = x["t"]
        x["t"] = round(x["t"], 3)
    msgs = [x for x in msgs if x["t"] < duration or x["kind"] == "real"]
    for x in msgs:
        x["t"] = min(x["t"], round(duration - 0.05, 3))

    msgs, dropped = _safety(msgs, cfg)
    msgs = fix_orphans(msgs)
    if isinstance(cfg.get("_stats"), dict):  # a caller that asks gets the shaping numbers (eval runs, tests)
        cfg["_stats"].update(shaping)
    showrunner.settle_bets(plan, msgs, window)  # each bet's outcome and the times its lines really landed
    msgs = [{k: v for k, v in x.items() if not k.startswith("_")} for x in msgs]  # internal markers stay internal
    msgs.sort(key=lambda x: x["t"])
    out = {"version": 1, "engine": 2, "style": style["name"], "label": style["label"], "duration": duration,
           "seed": seed, "accent": style.get("accent"), "settings": {k: v for k, v in c.items()}, "plan": plan,
           "story": chat_story(analysis),
           # drive_by: a one-line viewer (not one of the room's chatters); regular: one of the plan's cast
           "crowd": [{**{k: u[k] for k in ("name", "role", "avatar", "persona", "weight") if k in u},
                      **({"drive_by": True} if is_drive_by(u) else {}),
                      **({"regular": True} if u["name"] in cast_names else {})} for u in crowd],
           "messages": msgs}
    if language != "en":
        out["language"] = language
    if dropped:
        out["safety"] = {"dropped": len(dropped)}
    return out


def regenerate_window(analysis: dict, cfg: dict, chat: dict, t0: float, t1: float, seed: int | None = None) -> dict:
    """Rewrite only [t0, t1) of an existing chat (the chat editor's "redo this part"): same crowd, same memory
    (lore, bits, regulars, who is here when), fresh lines. Real viewers' messages in the window are always kept.
    The new lines pass the safety filter inside generate(); lines outside the window are left exactly as they are."""
    crowd = [u for u in chat["crowd"] if u.get("role") != "real"]
    plan = dict(chat.get("plan") or {})
    part = generate(analysis, cfg, None, crowd=crowd, plan=plan, window=(t0, t1),
                    seed=seed or random.randrange(1, 2 ** 31))
    keep = [m for m in chat["messages"] if not (t0 <= m["t"] < t1) or m["kind"] == "real"]
    out = {**chat, "messages": sorted(keep + part["messages"], key=lambda m: m["t"]),
           "edits": (chat.get("edits") or []) + [{"regenerated": [round(t0, 2), round(t1, 2)]}]}
    if chat.get("plan"):  # the bets' landing times as they are after this redo (lines outside it keep theirs)
        redone = {x["user"]: x for x in part["plan"].get("cast") or []}
        out["plan"] = {**chat["plan"], "cast": [showrunner.carry_settled(x, redone.get(x["user"]))
                                                for x in chat["plan"].get("cast") or []]}
    if not chat.get("story") and part.get("story"):
        out["story"] = part["story"]
    return out


def stats(chat: dict) -> str:
    kinds: dict[str, int] = {}
    for m in chat["messages"]:
        kinds[m["kind"]] = kinds.get(m["kind"], 0) + 1
    rate = len(chat["messages"]) / max(1, chat["duration"])
    speakers = len({m["user"] for m in chat["messages"]})
    return (f"{len(chat['messages'])} messages ({', '.join(f'{v} {k}' for k, v in kinds.items())}), "
            f"{rate:.2f}/s ≈ {rate * 60:.0f}/min, {speakers} chatters spoke of {len(chat['crowd'])}")


def format_sample(chat: dict, start: float, dur: float) -> str:
    roles = {u["name"]: u["role"] for u in chat["crowd"]}
    out = []
    for m in chat["messages"]:
        if start <= m["t"] < start + dur:
            badge = {"mod": " 🔧", "member": " ★", "real": " ✅"}.get(roles.get(m["user"], ""), "")
            out.append(f"[{mmss(m['t'])}.{int(m['t'] % 1 * 10)}] {m['user']}{badge}: {m['text']}")
    return "\n".join(out)


def save(chat: dict, path) -> None:
    path.write_text(json.dumps(chat, indent=1, ensure_ascii=False))
