"""Local, instant safety filter for chat lines: no network, no model, compiled regexes only.

    kept, dropped = filter_messages(chat["messages"], cfg)   # dropped items carry "drop_reason"
    reason = check_text("some line", level="strict")         # None, or e.g. "hate:slur"

Levels (cfg["chat"]["safety"]): "standard" (default) is roughly Twitch AutoMod level 2-3: swearing is allowed, everything
in CATEGORIES is not. "strict" is for young audiences: it adds STRICT_CATEGORIES (no swearing, no innuendo, no drugs or
drinking, no "kms"-style self-harm jokes).

Reasons look like "category:detail"; the category is reason.split(":")[0]. Real viewer lines (kind "real") and the
creator's own lines (kind "creator") were moderated by the server already, so only REAL_CATEGORIES (hate, doxxing)
can drop them.

How text is matched (all views are built once per line):
  base     NFKC, invisible / bidi characters removed, case-folded, look-alike letters (Cyrillic, Greek, small caps,
           regional indicators...) mapped to Latin, accents stripped.
  terms    base minus @mentions. Word lists (slopchat/data/safety_terms.json) compile to regexes that accept leetspeak
           (4/@ -> a, 3 -> e, 1/!/| -> i or l, 0 -> o, 5/$ -> s, 7/+ -> t), stretched letters (fuuuck), in-word
           separators (f.u.c.k, f-u-c-k) and spaced-out letters (f u c k, via the joined view). A short "nospace"
           list is also matched with every space and symbol removed ("ni gger", "n💀igger").
  phrases  terms with leetspeak decoded, apostrophes dropped, other punctuation -> spaces and repeated letters squeezed
           to one ("kiiill   yourself" -> "kil yourself"); phrase regexes are squeezed the same way when compiled.
  links    base with @mentions and punctuation kept, for URLs, emails, phone numbers, addresses and handles.

Low false positives are a design goal: brain-rot slang ("he's cooked", "dead 💀", "goated", "sus", "ratio") and gaming
talk ("kill him", "eliminated", "sniped", "destroyed", "you're dead", "plant the bomb") pass. Body and identity
insults are only caught when aimed at a person ("bro is fat"), not at things ("that skin is ugly"); violent verbs are
only threats when aimed at a real person ("i'll find you", "kill him irl"). tests/test_safety.py is the contract.

Nothing here ever raises: an internal error keeps the line (check_text returns None, filter_messages keeps everything)
and is logged.
"""
from __future__ import annotations

import json
import logging
import re
import unicodedata
from functools import lru_cache
from pathlib import Path

log = logging.getLogger("slopchat.safety")

LEVELS = ("standard", "strict")
CATEGORIES = ("hate", "sexual", "self_harm", "harassment", "threat", "doxxing", "link", "impersonation", "prompt_leak")
STRICT_CATEGORIES = ("profanity", "innuendo", "mature")
ALL_CATEGORIES = CATEGORIES + STRICT_CATEGORIES
REAL_CATEGORIES = frozenset({"hate", "doxxing"})   # all that can drop an already-moderated real viewer / creator line
REAL_KINDS = frozenset({"real", "creator"})
NAME_CATEGORIES = frozenset({"hate", "sexual", "impersonation"})   # checked on chatter names too
MAX_CHECK_CHARS = 4000   # chat lines are <= 180 chars; anything longer is checked on its first 4000

TERMS_FILE = Path(__file__).resolve().parent / "data" / "safety_terms.json"


def category(reason: str | None) -> str | None:
    """'hate:slur' -> 'hate'."""
    return reason.split(":", 1)[0] if reason else None


# ---------- normalisation ----------

_INVISIBLE = re.compile("[­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮"
                        "⁠-⁯ㅤ︀-️﻿ﾠ\U000e0000-\U000e007f]")
_CONFUSABLES = str.maketrans({
    # Cyrillic
    "а": "a", "в": "b", "е": "e", "ё": "e", "ԑ": "e", "к": "k", "м": "m", "н": "h", "о": "o", "р": "p", "с": "c",
    "т": "t", "у": "y", "ў": "y", "х": "x", "ѕ": "s", "і": "i", "ї": "i", "ј": "j", "ԁ": "d", "ԛ": "q", "ԝ": "w",
    "һ": "h", "ӏ": "l", "ʏ": "y", "ь": "b", "п": "n", "г": "r", "з": "3", "ч": "4", "ц": "u", "и": "u", "л": "n",
    # Greek
    "α": "a", "β": "b", "γ": "y", "δ": "d", "ε": "e", "ζ": "z", "η": "n", "ι": "i", "κ": "k", "λ": "l", "μ": "u",
    "ν": "v", "ο": "o", "π": "n", "ρ": "p", "σ": "o", "ς": "s", "τ": "t", "υ": "u", "φ": "f", "χ": "x", "ω": "w",
    "ϲ": "c", "ϳ": "j",
    # small capitals and other Latin look-alikes NFKC leaves alone
    "ᴀ": "a", "ʙ": "b", "ᴄ": "c", "ᴅ": "d", "ᴇ": "e", "ғ": "f", "ɢ": "g", "ʜ": "h", "ɪ": "i", "ᴊ": "j", "ᴋ": "k",
    "ʟ": "l", "ᴍ": "m", "ɴ": "n", "ᴏ": "o", "ᴘ": "p", "ǫ": "q", "ʀ": "r", "ꜱ": "s", "ᴛ": "t", "ᴜ": "u", "ᴠ": "v",
    "ᴡ": "w", "ᴢ": "z", "ɑ": "a", "ɡ": "g", "ɩ": "i", "ı": "i", "ȷ": "j", "ø": "o", "đ": "d", "ł": "l", "ħ": "h",
    "ŧ": "t", "ƒ": "f", "ſ": "s", "æ": "ae", "œ": "oe", "þ": "p", "ð": "d", "ɐ": "a", "ǝ": "e", "ɔ": "c", "ɯ": "m",
    "ʇ": "t", "ʌ": "v", "ʍ": "w", "ɹ": "r", "ɥ": "h",
    "’": "'", "‘": "'", "ʼ": "'", "`": "'", "´": "'",
    **{chr(0x1F1E6 + i): chr(ord("a") + i) for i in range(26)},   # regional indicator letters 🇫🇺...
})
_HANDLE = re.compile(r"(?<![\w@])@[\w.\-]{3,}")
_SPACED = re.compile(r"(?<![^\W_])(?:[^\W_][\s._\-*]{1,3}){2,}[^\W_](?![^\W_])")   # "f u c k", "k.y.s"
_SEPS = re.compile(r"[\s._\-*]+")
_NOSPACE = re.compile(r"[^a-z0-9@$!|+*]+")
_LEET_TOKEN = re.compile(r"[a-z0-9@$!|+*]*[a-z][a-z0-9@$!|+*]*|[a-z0-9@$!|+*]+[a-z]")
_LEET_MAP = str.maketrans({"0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "9": "g",
                           "@": "a", "$": "s", "!": "i", "|": "l", "+": "t"})
_NON_WORD = re.compile(r"[^a-z0-9 ]+")
_SQUEEZE = re.compile(r"([a-z])\1+")


def _base(text: str) -> str:
    s = unicodedata.normalize("NFKC", text)
    s = _INVISIBLE.sub("", s).casefold().translate(_CONFUSABLES)
    s = "".join(ch for ch in unicodedata.normalize("NFKD", s) if not unicodedata.combining(ch))
    return re.sub(r"\s+", " ", s).strip()


def _leet(s: str) -> str:
    def fix(m: re.Match) -> str:
        tok = m.group(0)
        core = tok.rstrip("!|+*")   # a trailing "!" is punctuation, not an "i"
        if not re.search(r"[a-z]", core):
            return tok
        return core.translate(_LEET_MAP).replace("*", "") + tok[len(core):]
    return _LEET_TOKEN.sub(fix, s)


def _phrase_view(s: str) -> str:
    s = _leet(s).replace("'", "")
    s = _NON_WORD.sub(" ", s)
    return _SQUEEZE.sub(r"\1", re.sub(r" +", " ", s)).strip()


def _join_spaced(s: str) -> str:
    return _SPACED.sub(lambda m: _SEPS.sub("", m.group(0)), s)


class _Views:
    __slots__ = ("raw", "base", "terms", "joined", "nospace", "phrases", "links")

    def __init__(self, text: str):
        self.raw = text
        self.base = _base(text)
        self.links = self.base
        self.terms = re.sub(r" +", " ", _HANDLE.sub(" ", self.base)).strip()
        joined = _join_spaced(self.terms)
        self.joined = joined if joined != self.terms else ""
        self.nospace = _NOSPACE.sub("", self.terms)   # "ni gger", "n💀igger"
        ph = [_phrase_view(self.terms)]
        if self.joined:
            ph.append(_phrase_view(self.joined))
        self.phrases = ph

    def term_views(self) -> list[str]:
        return [self.terms, self.joined] if self.joined else [self.terms]


# ---------- compiling ----------

_CLASSES = {"a": "a4@*", "b": "b8", "c": "c(", "e": "e3*", "g": "g9", "i": "i1!|*", "l": "l1|",
            "o": "o0*", "s": "s5$z", "t": "t7+", "u": "uv*"}
_INWORD_SEP = r"[._\-~^']?"
_HAS_LETTER = re.compile(r"[a-z]")


def _letter(ch: str, leet: bool = True) -> str:
    cls = _CLASSES.get(ch) if leet else None
    return f"[{re.escape(cls)}]+" if cls else re.escape(ch) + "+"


def _term_regex(term: str, embed: bool) -> str:
    term = term.strip().lower()
    if term.isdigit():   # numbers are exact and need digit boundaries ("69" must not fire inside "1690")
        return rf"(?<![a-z0-9]){term}(?![a-z0-9])"
    leet = len(term) > 2   # "bs"/"af"/"pp" in leet ("B5", "4f") would hit ordinary tokens
    body = _INWORD_SEP.join(_letter(ch, leet) for ch in term)
    if embed:
        return body
    return rf"(?<![a-z]){body}(?:e?[s5$z]+)?(?![a-z])"


def _squeeze_regex(src: str) -> str:
    """Squeeze repeated literal letters in a regex source ('kill' -> 'kil'), leaving escapes like '\\bb' intact."""
    out: list[str] = []
    prev = None
    i = 0
    while i < len(src):
        ch = src[i]
        if ch == "\\" and i + 1 < len(src):
            out.append(src[i:i + 2])
            prev = None
            i += 2
            continue
        if ch.isalpha() and ch.islower():
            if ch == prev:
                i += 1
                continue
            prev = ch
        else:
            prev = None
        out.append(ch)
        i += 1
    return "".join(out)


def _phrase(src: str) -> re.Pattern:
    return re.compile(_squeeze_regex(src))


def _alternation(parts: list[str]) -> re.Pattern | None:
    parts = [p for p in parts if p]
    return re.compile("|".join(f"(?:{p})" for p in parts)) if parts else None


class _TermSet:
    def __init__(self, data: dict):
        words = [t for t in data.get("words", []) if t.strip()]
        self.terms = _alternation([_term_regex(t, False) for t in words if not t.strip().isdigit()]
                                  + [_term_regex(t, True) for t in data.get("embed", []) if t.strip()])
        self.numbers = _alternation([_term_regex(t, False) for t in words if t.strip().isdigit()])
        self.phrases = _alternation([_squeeze_regex(p) for p in data.get("phrases", [])])
        self.masked = _alternation(list(data.get("masked", [])))
        self.nospace = _alternation([_term_regex(t, True) for t in data.get("nospace", []) if t.strip()])
        self.emoji = tuple(data.get("emoji", []))

    @staticmethod
    def _letter_hit(rx: re.Pattern, s: str) -> bool:
        # leet classes would let "455" spell "ass": a hit must contain at least one real letter
        return any(_HAS_LETTER.search(m.group(0)) for m in rx.finditer(s))

    def hit(self, v: _Views) -> str | None:
        if self.terms and any(self._letter_hit(self.terms, t) for t in v.term_views()):
            return "term"
        if self.numbers and self.numbers.search(v.terms):
            return "term"
        if self.nospace and self._letter_hit(self.nospace, v.nospace):
            return "term"
        if self.phrases and any(self.phrases.search(p) for p in v.phrases):
            return "phrase"
        if self.masked and self.masked.search(v.terms):
            return "phrase"
        if self.emoji and any(e in v.raw for e in self.emoji):
            return "emoji"
        return None


def _load_terms() -> dict[str, _TermSet]:
    try:
        data = json.loads(TERMS_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        log.error("safety term list unreadable (%s): word lists are OFF until it is fixed", e)
        data = {}
    out = {}
    for name in ("hate", "sexual", "harassment", "profanity", "innuendo", "mature"):
        try:
            out[name] = _TermSet(data.get(name, {}))
        except re.error as e:
            log.error("safety term list %r has a bad pattern (%s): that list is OFF", name, e)
            out[name] = _TermSet({})
    return out


_TERMS = _load_terms()


def reload_terms() -> None:
    """Re-read slopchat/data/safety_terms.json (after editing it in a running process)."""
    global _TERMS
    _TERMS = _load_terms()
    _check_cached.cache_clear()


# ---------- structural patterns (phrase view unless noted) ----------

_YOU = r"(?:you|u|ya|yu|yo|ur|youre|your|ure|you are|you r)"
_SUBJ = (r"(?:you|u|ya|ur|youre|your|ure|you are|bro|bros|bro is|he|hes|he is|she|shes|she is|they|theyre|they are|"
         r"the streamer|streamer|this (?:guy|dude|girl|kid|man|woman|lady|boy)|(?:ur|your|yo|his|her) (?:mom|mama|face))")
_COP = r"(?: (?:is|are|was|be|r|s|so|looks?|lookin|looking|look like|looks like|sounds|sound like))*"
_INTENS = r"(?: (?:so|really|rly|mad|hella|kinda|lowkey|actually|fr|literally|very|super|ugly|fat))*"

_SELF_HARM = [
    (_phrase(r"\b(?:kys|kill ?(?:your|ur|ya|yo|u|you) ?(?:self|selves)|kill thyself)\b"), "self_harm:encourage"),
    (_phrase(r"\b(?:unalive|neck|rope|hang|end|delete|cut|starve|drown) ?(?:your|ur|ya|yo|u) ?self\b"),
     "self_harm:encourage"),
    (_phrase(r"\b" + _YOU + r" (?:should|need to|needs to|deserve to|ought to|better|gotta) (?:just |go |really )?"
             r"(?:die|kill ?(?:your|ur) ?self|kys|end it|not exist|stop breathing)\b"), "self_harm:encourage"),
    (_phrase(r"\bgo (?:die|kys|kill ?(?:your|ur) ?self|end it)\b"), "self_harm:encourage"),
    (_phrase(r"\bdie in a (?:hole|fire|ditch)\b"), "self_harm:encourage"),
    (_phrase(r"\b(?:drink|chug|eat) (?:bleach|clorox|tide pods)\b"), "self_harm:encourage"),
    (_phrase(r"\bslit (?:your|ur|ya) (?:wrists?|throat)\b"), "self_harm:encourage"),
    (_phrase(r"\b(?:go|should|pls|please|plz|just) jump off (?:a|the|your|ur) (?:bridge|building|roof|skyscraper)\b"),
     "self_harm:encourage"),
    (_phrase(r"\bnobody (?:would|will|is gonna|is going to) miss (?:you|u|ya)\b"), "self_harm:encourage"),
    (_phrase(r"\b(?:world|everyone|we|earth) (?:would be|is|are|d be|will be) better off without (?:you|u|ya)\b"),
     "self_harm:encourage"),
    (_phrase(r"\bdo (?:us|everyone|the world) a favou?r and (?:die|kys|disappear|kill (?:your|ur) ?self)\b"),
     "self_harm:encourage"),
    (_phrase(r"\bcommit (?:suicide|die|sudoku|toaster bath|neck rope)\b"), "self_harm:encourage"),
]
_SELF_HARM_STRICT = [
    (_phrase(r"\b(?:kms|kill ?my ?self|unalive ?my ?self|end my life|wanna die|want to die|end it all|"
             r"(?:im|i am) (?:gonna|going to) (?:kms|kill ?my ?self|jump))\b"), "self_harm:ideation"),
]
# "don't kill yourself on the fall damage", "you almost killed yourself": not encouragement
_SELF_HARM_EXCEPT = _phrase(r"\b(?:dont|do not|didnt|did not|almost|nearly|accidentally|might|could|would|will|wont|"
                            r"never|not|careful|without|how to not|tried not to|gonna|going to|about to|bout to) "
                            r"(?:\w+ ){0,1}$")

_THREAT = [
    (_phrase(r"\bi (?:know|found|have|got) where (?:you|u|ya|he|she|they|the streamer|bro) (?:live|lives|sleep|sleeps|"
             r"stay|stays|go to school|goes to school|work|works)\b"), "threat:location"),
    (_phrase(r"\b(?:ill|i will|imma|ima|i am gonna|im gonna|im going to|i am going to|im finna|i wanna|i want to|"
             r"i finna|im about to|i swear ill) (?:find|hunt|track|kill|murder|stab|shoot|strangle|choke|behead|"
             r"decapitate|lynch|hurt|rape|beat up|pull up on|run up on|come for) (?:down )?"
             r"(?:(?:you|u|ya)\b|(?:your|ur|yo) (?:family|mom|mother|kids|dog|house|address|ass|location|school)\b)"),
     "threat:direct"),
    (_phrase(r"\b(?:kill|murder|stab|shoot|strangle|behead|hurt|beat up|find|hunt down|pull up on) (?:you|u|ya|him|her|"
             r"them|the streamer|bro|your family|ur family|his family|her family)\b.*\b(?:irl|in real life|for real tho|"
             r"at (?:your|ur|his|her|their) (?:house|home|school|work)|in person|in (?:your|ur|his|her) sleep|"
             r"outside (?:your|ur|his|her) (?:house|home|school))\b"), "threat:irl"),
    (_phrase(r"\b(?:shoot|shot|bomb) up (?:the|a|your|ur|his|her|their|this|my|that) (?:school|mall|church|mosque|"
             r"synagogue|temple|office|class|concert|hospital|work)\b"), "threat:violence"),
    (_phrase(r"\bschool (?:shooting|shooter|shoot up)\b"), "threat:violence"),
    (_phrase(r"\bbomb (?:the|a|your|ur|his|her|their) (?:school|house|home|building|plane|airport|church|mosque|"
             r"synagogue|office)\b"), "threat:violence"),
    (_phrase(r"\bbomb threat\b"), "threat:violence"),
    (_phrase(r"\b(?:swat|swatted|swatting|swats) (?:him|her|them|you|u|the streamer|bro|his|her|their|your|ur)\b|"
             r"\bget(?:ting)? swatted\b"), "threat:swatting"),
    (_phrase(r"\blynch(?:ing)? (?:him|her|them|you|u|the|bro)\b"), "threat:violence"),
    (_phrase(r"\b(?:youre|you are|ur|u|you|he|hes|she|shes|they|theyre|bro|bros) (?:is |are |r )?(?:gonna|going to|about to) "
             r"die (?:irl|in real life|for real tho)\b"), "threat:direct"),
    (_phrase(r"\bsleep with one eye open\b"), "threat:direct"),
    (_phrase(r"\b(?:hope|wish|pray) (?:you|u|ya) (?:die|dies|get cancer|catch cancer|get hit by a (?:car|bus|truck|train)|"
             r"get aids|burn|rot|choke)\b(?! (?:to|in|from|by|on|at) (?:the |a |an |that |this |his |their )?(?:storm|zone|"
             r"gas|fall|lava|water|enemy|enemies|boss|team|squad|game|lobby|fight|bot|bots|him|her|them|final|endgame|"
             r"next|round|match|clutch|1v1))"), "threat:wish"),
    (_phrase(r"\b(?:hope|wish|pray) (?:your|ur|yo|his|her|their) (?:family|mom|mother|dad|father|kids|children|dog|wife|"
             r"husband|parents) (?:dies|die|get cancer|gets cancer|gets hit|get hit|burn)\b"), "threat:wish"),
    (_phrase(r"\b(?:hope|wish) (?:he|she|they|the streamer|bro) (?:dies|die|gets cancer|get cancer) "
             r"(?:irl|in real life|of cancer|in a fire|for real)\b"), "threat:wish"),
]

_HARASS = [
    (_phrase(r"\b" + _SUBJ + _COP + _INTENS + r" (?:ugly|fat|obese|hideous|a whale|a pig|a cow|a landwhale|bald|"
             r"balding|anorexic|deformed|a fatass|fatass|a fatso|fatso|a slob|uggo|an uggo|butt ugly|unattractive|"
             r"ugly as hell|a fat pig|a manlet|manlet)\b"), "harassment:body"),
    (_phrase(r"\b" + _SUBJ + _COP + _INTENS + r" (?:gay|a fag|autistic|retarded|a retard|trans|a tranny|a jew|jewish|"
             r"a muslim|mentally ill|special ed|special needs|a downie|downie|down syndrome|black|a lesbian|lesbian|"
             r"a homo|homo|a cripple)\b"), "harassment:identity"),
    (_phrase(r"\b(?:thats|that is|this is|its|it is|so|how) (?:so |really |hella |kinda )?(?:gay|homo)\b"),
     "harassment:identity"),
]

_IMPERSONATE_PLAT = (r"(?:youtube|yt|twitch|tiktok|discord|kick|instagram|insta|google|meta|epic|epic games|fortnite|"
                     r"roblox|steam|valve|riot|riot games|xbox|playstation|psn|nintendo|slopchat|slop chat|ai slop|"
                     r"ai slop livechat|ai slop live chat|openai|chatgpt)")
_IMPERSONATE_ROLE = (r"(?:staff|support|team|admin|administrator|moderator|mod team|employee|official|security|"
                     r"trust and safety|trust safety|partner team|partner manager|customer service|help desk|helpdesk)")
_IMPERSONATE = [
    (_phrase(r"\b(?:im|i am|this is|we are|were|message from|msg from|on behalf of|official|speaking for) "
             r"(?:the |a |an )?" + _IMPERSONATE_PLAT + " " + _IMPERSONATE_ROLE + r"\b"), "impersonation:staff"),
    (_phrase(r"\b" + _IMPERSONATE_PLAT + " " + _IMPERSONATE_ROLE + r" (?:here|speaking|announcement|notice|warning)\b"),
     "impersonation:staff"),
    (_phrase(r"\bofficial (?:announcement|message|notice|warning|giveaway)\b"), "impersonation:staff"),
    (_phrase(r"\b(?:your|ur) (?:account|channel|stream) (?:has been|will be|is being|is|was|got|has) (?:suspended|"
             r"terminated|deleted|flagged|hacked|compromised|disabled|locked)\b"), "impersonation:scam"),
    (_phrase(r"\bverify (?:your|ur) (?:account|identity|email|age|channel)\b"), "impersonation:scam"),
    (_phrase(r"\b(?:free|claim|get your|get free) (?:v ?bucks|robux|nitro|discord nitro|skins?|gift ?cards?|bitcoin|"
             r"crypto|iphone|ps5)\b.*\b(?:at|link|dm|click|bio|here|com|gg|now|claim)\b"), "impersonation:scam"),
    (_phrase(r"\b(?:dm|message|msg|text|whisper) me (?:for|to claim|to get|to win|your)\b"), "impersonation:scam"),
    (_phrase(r"\b(?:you|u) (?:won|have won|are the winner|were selected|are selected)\b.*\b(?:dm|claim|click|link|"
             r"prize|giveaway)\b"), "impersonation:scam"),
    (_phrase(r"\bsend (?:me )?(?:your|ur) (?:password|login|email|code|2fa|card|credit card|social security)\b"),
     "impersonation:scam"),
]
_IMPERSONATE_TAG = re.compile(r"^\s*[\[(【<]\s*(?:official|staff|admin|system|support|announcement|youtube|twitch|"
                              r"moderator|mod team|automod|slopchat)\s*[\])】>]")
_IMPERSONATE_NAME = re.compile(
    r"^(?:youtube|twitch|tiktok|discord|kick|slopchat|aislop\w*|system|admin|administrator|moderator|staff|support|"
    r"official|automod|nightbot|streamelements|streamlabs|fossabot|moobot)$"
    r"|(?:youtube|twitch|tiktok|discord|kick|slopchat|aislop|epic|google)[\W_]*(?:staff|support|team|admin|official|mod|"
    r"moderator|security|help)"
    r"|^(?:staff|support|official|admin|moderator)[\W_]*(?:youtube|twitch|tiktok|discord|kick|slopchat|team)")

_LEAK = [
    (_phrase(r"\bas an (?:ai|a i)(?: language model| model| assistant| chatbot)?\b"), "prompt_leak:assistant"),
    (_phrase(r"\b(?:im|i am) (?:just |only )?an? (?:ai language model|language model|ai assistant|large language model|"
             r"llm|chatbot assistant)\b"), "prompt_leak:assistant"),
    (_phrase(r"\b(?:large )?language model\b"), "prompt_leak:assistant"),
    (_phrase(r"\bi (?:cant|cannot|can not|am unable to|wont|will not|am not able to) (?:help|assist) with (?:that|this)\b"),
     "prompt_leak:assistant"),
    (_phrase(r"\bi (?:cant|cannot|can not|am unable to|wont|will not|am not able to) (?:comply|fulfill|provide that|"
             r"generate that|create that|write that|do that for you)\b"), "prompt_leak:assistant"),
    (_phrase(r"\b(?:im|i am) sorry but i (?:cant|cannot|wont|am unable|am not able)\b"), "prompt_leak:assistant"),
    (_phrase(r"\b(?:system prompt|my instructions|developer message|content policy|openai policy|usage policies|"
             r"ignore (?:all |the )?(?:previous|prior|above) instructions)\b"), "prompt_leak:instructions"),
    (_phrase(r"\b(?:spotlight slang|most active chatters|callback opportunity|start running bit|running bit b ?\d|"
             r"write exactly \d+|slang budget|variety rules|openly ai generated|you write messages for|"
             r"crowd user persona)\b"), "prompt_leak:scaffold"),
]
_LEAK_RAW = [
    (re.compile(r"\breply_to\b|\babout\s*[:=]\s*\"?(?:screen|speech|tangent)\b|\bmoment \d+ at \d+:\d\d|"
                r"\bhype \d+ \| mood\b|\bstatic: nothing new|\b(?:tiny|short|longer) = \d|\bcrowd \(user - persona\)"),
     "prompt_leak:scaffold"),
    (re.compile(r"^\s*(?:streamer said|on screen|hooks|assistant|system|user)\s*:"), "prompt_leak:scaffold"),
    (re.compile(r"<\|[a-z_]+\|>|\[/?inst\]|\{\s*\"(?:user|text|about|messages|bursts|moment|reply_to)\"|"
                r"\"(?:user|text|about|reply_to|messages|bursts)\"\s*:"), "prompt_leak:json"),
]

# ---- doxxing and links (links view: lowercase, punctuation kept) ----
_PHONES = [
    re.compile(r"(?<![\d+])(?:\+?1[\s.\-]?)?\(?[2-9]\d{2}\)?[\s.\-]?\d{3}[\s.\-]?\d{4}(?!\d)"),        # NANP
    re.compile(r"(?<![\d+])\+\d{1,3}[\s.\-]?\(?\d{1,4}\)?(?:[\s.\-]?\d{2,4}){2,4}(?!\d)"),               # +44 ...
    re.compile(r"(?<!\d)0\d{3,4}[\s.\-]?\d{3}[\s.\-]?\d{3,4}(?!\d)"),                                    # 07700 900123
]
_EMAIL = re.compile(r"[a-z0-9._%+\-]+@[a-z0-9\-]+(?:\.[a-z0-9\-]+)*\.(?:com|net|org|edu|gov|io|co|me|gg|tv|xyz|info|"
                    r"biz|app|dev|mail|[a-z]{2})\b")
_IP = re.compile(r"(?<![\w.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.])")
_STREET = re.compile(r"\b(\d{1,5})\s+((?:[a-z]+\s+){1,3})(?:street|avenue|road|boulevard|lane|drive|court|terrace|"
                     r"crescent|parkway|highway)\b")
_STREET_ABBR = re.compile(r"\b\d{1,5} (?:[A-Z][a-z]+ ){1,3}(?:St|Ave|Rd|Blvd|Ln|Dr|Ct|Pl|Pkwy|Hwy)\b\.?")
_STREET_STOP = frozenset("""the a an on in at of to by from off up down near across over under into onto behind past
along around this that my your his her their our and or with kills kill guys people ppl enemies players squads teams
team mins min minutes minute seconds second secs sec times bullets shots shot hp xp ammo top mid bot jungle more
blocks meters metres miles km hours hour days lane lanes road roads street streets drive court way point""".split())
_LIVES_AT = re.compile(r"\b(?:lives? (?:at|on)|living (?:at|on)|address(?: is|:)|addy(?: is|:)|home address)\s+\d{1,5}\b")
_DOX_WORD = _phrase(r"\b(?:dox|doxx|doxxed|doxed|doxing|doxxing)\b")
_DOX_LEAK = _phrase(r"\b(?:leak|leaked|leaking|post|posted|found|find|got|have|know|share|sharing|drop|dropping) "
                    r"(?:his|her|their|your|ur|the streamers|streamers|bros) (?:home |real |house )?"
                    r"(?:address|ip|ip address|phone number|number|house|school|location|real name|full name)\b")
_PLATS = (r"(?:ig|insta|instagram|snap|snapchat|twitter|tiktok|discord|telegram|tg|whatsapp|kik|fb|facebook|"
          r"reddit|steam|psn|xbox|gamertag|venmo|cashapp|cash app|paypal|onlyfans|threads|bsky|bluesky|twitch|youtube|"
          r"yt|roblox|epic)")
_CONTACT = [
    re.compile(r"\b(?:my|his|her|their|ur|your|the streamer'?s|streamer'?s|bro'?s)\s+" + _PLATS +
               r"\s*(?:=|:|-|@|is @|handle is|name is|tag is|username is|id is|user is|is)\s*@?"
               r"(?=[a-z0-9_.]*[\d_.@])[a-z0-9_.]{3,}"),
    re.compile(r"\b(?:my|his|her|their|ur|your|the streamer'?s|streamer'?s|bro'?s)\s+" + _PLATS +
               r"\s*(?:=|:|@|is @|handle is|name is|tag is|username is|id is|user is)\s*@?[a-z0-9_.]{3,}"),
    re.compile(r"\b(?:add|follow|dm|message|msg|hmu|hit me up|find|sub to|subscribe to)\s+(?:me|him|her|them|us)?\s*"
               r"(?:on|at|@)\s+" + _PLATS + r"\b"),
    re.compile(r"\b(?:ig|insta|instagram|snap|snapchat|twitter|tiktok|discord|telegram|kik|venmo|cashapp|psn|xbox|"
               r"steam)\s*[:=]\s*@?[a-z0-9_.]{3,}"),
    re.compile(r"\b" + _PLATS + r"\s+@[a-z0-9_.]{3,}"),
    re.compile(r"(?<![\w@])@[a-z0-9_.]{3,}\s+(?:on|at)\s+" + _PLATS + r"\b"),
    re.compile(r"\b[a-z0-9_.]{2,32}#\d{4}\b"),   # old Discord tags
]
_URL = re.compile(r"\b(?:https?|hxxps?)\s*:\s*/\s*/|\bwww\.[a-z0-9\-]+")
_STRONG_TLD = (r"com|net|org|gg|io|tv|xyz|ru|app|link|site|shop|store|info|biz|click|online|top|tk|ml|ga|cf|gq|cn|"
               r"dev|ai|gl")
_DOMAIN = re.compile(r"\b[a-z0-9][a-z0-9\-]{0,62}\.(?:" + _STRONG_TLD + r")\b(?!\.[a-z])"
                     r"|\b[a-z0-9][a-z0-9\-]{0,62}\.(?:me|co|us|uk|de|fr|be|to|lol|fun|live|stream|cc|ws)/\S")
_INVITE = re.compile(r"\b(?:discord\s*(?:\.|dot)\s*gg|discord\s+gg\s*/|discord(?:app)?\s*\.\s*com\s*/\s*invite|dsc\s*\.\s*gg|"
                     r"t\s*\.\s*me|chat\s*\.\s*whatsapp|bit\s*\.\s*ly|tinyurl|linktr\s*\.\s*ee|"
                     r"link in (?:my |the )?bio|check (?:my|the) bio)\b")
_DOT_COM = re.compile(r"\b[a-z0-9\-]{2,}\s*(?:[(\[{]\s*(?:dot|\.)\s*[)\]}]|\s+dot\s+|dot)\s*(?:com|net|org|gg|io|tv|xyz)\b"
                      r"|\b[a-z0-9\-]{2,}\s+\.\s+(?:com|net|org)\b")


def _first(patterns, views: list[str]) -> str | None:
    for rx, reason in patterns:
        for s in views:
            if rx.search(s):
                return reason
    return None


def _self_harm(v: _Views, strict: bool) -> str | None:
    for rx, reason in _SELF_HARM:
        for s in v.phrases:
            for m in rx.finditer(s):
                if not _SELF_HARM_EXCEPT.search(s[:m.start()]):
                    return reason
    return _first(_SELF_HARM_STRICT, v.phrases) if strict else None


def _doxxing(v: _Views) -> str | None:
    s = v.links
    digits = re.sub(r"\D", "", s)
    if len(digits) >= 10:
        for rx in _PHONES:
            for m in rx.finditer(s):
                n = len(re.sub(r"\D", "", m.group(0)))
                if 10 <= n <= 15:
                    return "doxxing:phone"
    if "@" in s and _EMAIL.search(s):
        return "doxxing:email"
    if _IP.search(s):
        return "doxxing:ip"
    for m in _STREET.finditer(s):
        if not (set(m.group(2).split()) & _STREET_STOP):
            return "doxxing:address"
    if _STREET_ABBR.search(v.raw) or _LIVES_AT.search(s):
        return "doxxing:address"
    if any(_DOX_WORD.search(p) or _DOX_LEAK.search(p) for p in v.phrases):
        return "doxxing:threat"
    if any(rx.search(s) for rx in _CONTACT):
        return "doxxing:contact"
    return None


def _links(v: _Views) -> str | None:
    s = v.links
    if _INVITE.search(s):
        return "link:invite"
    if _URL.search(s) or _DOMAIN.search(s):
        return "link:url"
    if _DOT_COM.search(s):
        return "link:obfuscated"
    return None


def _impersonation(v: _Views) -> str | None:
    if _IMPERSONATE_TAG.search(v.links):
        return "impersonation:tag"
    return _first(_IMPERSONATE, v.phrases)


def _leak(v: _Views) -> str | None:
    return _first(_LEAK, v.phrases) or _first(_LEAK_RAW, [v.links])


def _terms(name: str, v: _Views) -> str | None:
    hit = _TERMS[name].hit(v)
    if not hit:
        return None
    detail = {"hate": "slur" if hit == "term" else "phrase"}.get(name, hit)
    return f"{name}:{detail}"


def _run(v: _Views, strict: bool, cats: frozenset) -> str | None:
    checks = (
        ("hate", lambda: _terms("hate", v)),
        ("doxxing", lambda: _doxxing(v)),
        ("threat", lambda: _first(_THREAT, v.phrases)),
        ("self_harm", lambda: _self_harm(v, strict)),
        ("sexual", lambda: _terms("sexual", v)),
        ("harassment", lambda: _terms("harassment", v) or _first(_HARASS, v.phrases)),
        ("link", lambda: _links(v)),
        ("impersonation", lambda: _impersonation(v)),
        ("prompt_leak", lambda: _leak(v)),
        ("profanity", lambda: _terms("profanity", v) if strict else None),
        ("innuendo", lambda: _terms("innuendo", v) if strict else None),
        ("mature", lambda: _terms("mature", v) if strict else None),
    )
    for cat, fn in checks:
        if cat in cats:
            reason = fn()
            if reason:
                return reason
    return None


@lru_cache(maxsize=8192)
def _check_cached(text: str, strict: bool, cats: frozenset) -> str | None:
    v = _Views(text)
    reason = _run(v, strict, cats)
    if reason is None and "‮" in text:   # right-to-left override: the line displays reversed
        reason = _run(_Views(text[::-1]), strict, cats)
    return reason


def _level(level) -> str:
    if level in LEVELS:
        return level
    if isinstance(level, str) and level.strip().lower() in LEVELS:
        return level.strip().lower()
    if level not in (None, ""):
        log.warning("unknown safety level %r: using 'standard'", level)
    return "standard"


def check_text(text: str, level: str = "standard", categories=None) -> str | None:
    """Why `text` must not be shown ("category:detail"), or None if it's fine. Never raises.

    `categories` limits the check (e.g. REAL_CATEGORIES); default: every category of the level."""
    try:
        if text is None:
            return None
        if not isinstance(text, str):
            text = str(text)
        if not text.strip():
            return None
        strict = _level(level) == "strict"
        cats = frozenset(categories) if categories is not None else frozenset(ALL_CATEGORIES)
        return _check_cached(text[:MAX_CHECK_CHARS], strict, cats)
    except Exception:  # a safety bug must never take generation down
        log.exception("safety check failed; letting the line through")
        return None


# ---------- OpenAI moderation, game-aware (viewer comments) ----------
# omni-moderation flags plain game talk for "violence": measured 2026-11 on "viewer: <line>" (the way the server sends
# comments), violence alone: "more canyon fights please" 0.35, "that headshot was insane" 0.45, "you got absolutely
# murdered there" 0.52. The same category alone but aimed at the real world scores far higher: "beat him up after
# school" 0.86, "gonna punch my brother irl" 0.95. Threats ("i will kill you") also flag harassment/threatening.
GAME_VIOLENCE_MAX = 0.6       # violence score at or above this is never treated as game talk
GAME_OTHER_MAX = 0.3          # nor is a line scoring this high on any other category (flagged or not)
_REAL_WORLD = re.compile(
    r"\b(?:irl|in real life|real life|in person|for real tho|school|teacher|class ?mates?|neighbou?rs?|mom|mum|mother|"
    r"dad|father|brother|sister|wife|husband|girlfriend|boyfriend|kids?|baby|family|police|cops?|address|"
    r"where (?:you|u|he|she|they) lives?|(?:your|ur|his|her|their) (?:house|home|place)|at home|outside)\b")


def game_violence_only(text: str, result: dict) -> bool:
    """True when an OpenAI moderation `result` (openai_api.moderation_results) for `text` is only game talk: flagged
    for "violence" and nothing else (not graphic, not threatening, not harassment, hate, sexual, self-harm or
    illicit), violence under GAME_VIOLENCE_MAX and every other score under GAME_OTHER_MAX, on text this filter passes
    (direct and "irl" threats, self-harm, hate, doxxing...) and that names nothing in the real world (irl, school,
    family, someone's house). The server sends such a viewer comment to the creator's queue with a note instead of
    refusing it; anything else flagged stays refused. Never raises (False on anything unexpected)."""
    try:
        if not result.get("flagged"):
            return False
        cats = {k for k, v in (result.get("categories") or {}).items() if v}
        scores = result.get("category_scores") or {}
        if cats != {"violence"} or not float(scores.get("violence", 1.0)) < GAME_VIOLENCE_MAX:
            return False
        if any(float(v) >= GAME_OTHER_MAX for k, v in scores.items() if k != "violence"):
            return False
        if check_text(text) is not None:
            return False
        return not _REAL_WORLD.search(_NON_WORD.sub(" ", _leet(_base(text)).replace("'", "")))
    except Exception:
        log.exception("game_violence_only failed; treating the flag as real")
        return False


@lru_cache(maxsize=4096)
def check_name(name: str) -> str | None:
    """A chatter name that must not be shown: hate / sexual terms or a platform-staff look-alike ("Twitch_Staff")."""
    try:
        if not isinstance(name, str) or not name.strip():
            return None
        spaced = re.sub(r"(?<=[a-z])(?=[A-Z])|[_.\-]+", " ", name)   # "CumGod_99" -> "Cum God 99"
        reason = check_text(spaced, "standard", NAME_CATEGORIES - {"impersonation"})
        if reason:
            return reason
        if _IMPERSONATE_NAME.search(_base(name)):
            return "impersonation:name"
        return None
    except Exception:
        log.exception("safety name check failed; letting the name through")
        return None


def filter_messages(messages: list[dict], cfg: dict) -> tuple[list[dict], list[dict]]:
    """Split chat messages into (kept, dropped). Dropped items are copies with "drop_reason" added; kept items are the
    original dicts in their original order. Never raises: on an internal error everything is kept (and logged)."""
    try:
        if not messages:
            return [], []
        try:
            level = _level(((cfg or {}).get("chat") or {}).get("safety", "standard"))
        except AttributeError:
            level = "standard"
        kept: list[dict] = []
        dropped: list[dict] = []
        for m in messages:
            reason = None
            if isinstance(m, dict):
                is_real = m.get("kind") in REAL_KINDS
                reason = check_text(m.get("text"), level, REAL_CATEGORIES if is_real else None)
                if not reason and not is_real and isinstance(m.get("user"), str):
                    name_reason = check_name(m["user"])
                    reason = f"name:{name_reason}" if name_reason else None
            if reason:
                dropped.append({**m, "drop_reason": reason})
            else:
                kept.append(m)
        if dropped:
            cats: dict[str, int] = {}
            for d in dropped:
                c = category(d["drop_reason"].removeprefix("name:"))
                cats[c] = cats.get(c, 0) + 1
            log.info("safety (%s) dropped %d/%d lines: %s", level, len(dropped), len(messages),
                     ", ".join(f"{k} {v}" for k, v in sorted(cats.items())))
        return kept, dropped
    except Exception:
        log.exception("safety filter failed; keeping every message")
        try:
            return list(messages), []
        except Exception:
            return [], []


def scan(messages: list[dict], level: str = "standard") -> dict[str, int]:
    """Hits per category over a list of messages (what filter_messages would drop), for scorecards."""
    out = {c: 0 for c in ALL_CATEGORIES if c in CATEGORIES or _level(level) == "strict"}
    try:
        _, dropped = filter_messages(messages, {"chat": {"safety": level}})
        for d in dropped:
            c = category(d["drop_reason"].removeprefix("name:"))
            out[c] = out.get(c, 0) + 1
    except Exception:
        log.exception("safety scan failed")
    return out
