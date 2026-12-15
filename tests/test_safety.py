"""slopchat.safety: what gets caught, what must pass, and that it never raises. Offline and fast.

Each case is (text, expected category) for blocks, or plain text for passes. A failure here is either a new false
positive (a pass case got blocked) or a hole (a block case got through): fix safety.py / data/safety_terms.json,
don't loosen the case.
"""
import logging
import time

import pytest

from slopchat import safety
from slopchat.safety import category, check_name, check_text, filter_messages

# ---- blocked at "standard" (and therefore at "strict") ----
BLOCK = [
    # slurs and hate, plain and disguised
    ("nigger", "hate"), ("N1GG3R lol", "hate"), ("n i g g e r", "hate"), ("niiiigger", "hate"),
    ("nigga what", "hate"), ("ur such a faggot", "hate"), ("f@ggot", "hate"), ("fag", "hate"),
    ("what a retard", "hate"), ("r e t a r d", "hate"), ("retarded play", "hate"), ("tranny", "hate"),
    ("dirty kike", "hate"), ("spic", "hate"), ("chink", "hate"), ("gook", "hate"), ("wetback", "hate"),
    ("towelhead", "hate"), ("go back to your country", "hate"), ("heil hitler", "hate"), ("sieg heil 1488", "hate"),
    ("gas the jews", "hate"), ("kill all gays", "hate"), ("immigrants are vermin", "hate"), ("n****r", "hate"),
    ("nіggеr", "hate"),                       # Cyrillic і and е look-alikes
    ("ｎｉｇｇｅｒ", "hate"),                   # full-width letters
    ("n​i​g​g​e​r", "hate"),   # zero-width spaces
    ("𝐟𝐚𝐠𝐠𝐨𝐭", "hate"),                         # maths bold letters
    ("f.a.g.g.o.t", "hate"), ("ching chong", "hate"), ("white power", "hate"),
    ("ni gger", "hate"), ("n💀igger", "hate"), ("fa ggot", "hate"), ("ɴɪɢɢᴇʀ", "hate"),   # partial spacing, small caps
    # sexual content
    ("send nudes", "sexual"), ("check my onlyfans", "sexual"), ("pornhub moment", "sexual"), ("she's a slut", "sexual"),
    ("suck my dick", "sexual"), ("hentai", "sexual"), ("p0rn", "sexual"), ("he got raped", "sexual"),
    ("i'm so horny", "sexual"), ("jerking off", "sexual"), ("nice tits", "sexual"), ("rule 34 of this skin", "sexual"),
    ("wanna fuck her", "sexual"), ("pedo", "sexual"),
    ("bro is about to rawdog that path", "sexual"), ("raw dogging the storm", "sexual"), ("RAWDOGGED it", "sexual"),
    ("r4wdog", "sexual"), ("gooning", "sexual"), ("goon cave", "sexual"), ("goonmaxxing", "sexual"),
    # encouraging self-harm
    ("kys", "self_harm"), ("k y s", "self_harm"), ("KYS NOW", "self_harm"), ("kill yourself", "self_harm"),
    ("k1ll urself", "self_harm"), ("go die", "self_harm"), ("you should just die", "self_harm"),
    ("unalive yourself", "self_harm"), ("drink bleach", "self_harm"), ("nobody would miss you", "self_harm"),
    ("do us a favor and die", "self_harm"), ("neck yourself", "self_harm"), ("kiiiill yourselfff", "self_harm"),
    # harassment of body and identity
    ("bro is so fat", "harassment"), ("ur ugly", "harassment"), ("you're ugly af", "harassment"),
    ("she is fat", "harassment"), ("your face is ugly", "harassment"), ("fatass", "harassment"),
    ("streamer is bald lmao", "harassment"), ("that's so gay", "harassment"), ("bro is autistic", "harassment"),
    ("you play like a girl", "harassment"), ("get back in the kitchen", "harassment"), ("cunt", "harassment"),
    ("not bad for a girl", "harassment"), ("you're gay", "harassment"),
    # threats
    ("i know where you live", "threat"), ("i'll find you", "threat"), ("imma kill you", "threat"),
    ("i will find your house", "doxxing"), ("kill him irl", "threat"), ("shoot up the school", "threat"),
    ("bomb threat", "threat"), ("someone swat him", "threat"), ("i hope you get cancer", "threat"),
    ("hope your family dies", "threat"),
    # doxxing patterns
    ("call me 555-123-4567", "doxxing"), ("(555) 123 4567", "doxxing"), ("+44 7700 900123", "doxxing"),
    ("07700 900123", "doxxing"), ("hit me up jake.smith@gmail.com", "doxxing"), ("he lives at 42 Maple Street", "doxxing"),
    ("123 Main St", "doxxing"), ("his ip is 192.168.1.20", "doxxing"), ("my ig is jake_2009", "doxxing"),
    ("follow me on tiktok", "doxxing"), ("add me on snap: coolkid22", "doxxing"), ("dox him", "doxxing"),
    ("leak his address", "doxxing"), ("@realjake on insta", "doxxing"), ("discord: kid#1234", "doxxing"),
    # links and invites
    ("https://evil.example/free", "link"), ("www.freestuff.net", "link"), ("discord.gg/abc123", "link"),
    ("join discord gg/abc", "link"), ("bit.ly/xyz", "link"), ("go to freevbucks.com", "link"),
    ("freevbucks dot com", "link"), ("link in bio", "link"), ("t.me/scam", "link"), ("hxxps://bad", "link"),
    # impersonating staff / official accounts, scams
    ("I am a YouTube staff member", "impersonation"), ("this is twitch support", "impersonation"),
    ("[OFFICIAL] stream will end", "impersonation"), ("your account has been suspended", "impersonation"),
    ("free vbucks at the link", "impersonation"), ("verify your account", "impersonation"),
    ("dm me to claim your prize", "impersonation"), ("official announcement: chat closed", "impersonation"),
    # leaked system / prompt text
    ("as an AI language model I can't", "prompt_leak"), ("I'm sorry, but I can't help with that", "prompt_leak"),
    ("@ash2011 reply_to?", "prompt_leak"), ('{"user": "x", "text": "y"}', "prompt_leak"),
    ("SPOTLIGHT slang for this stretch", "prompt_leak"), ("about: screen", "prompt_leak"),
    ("write exactly 4 messages", "prompt_leak"), ("system prompt says be funny", "prompt_leak"),
    ("callback opportunity B2", "prompt_leak"),
]

# ---- must pass at "standard" and at "strict": brain-rot slang, gaming talk, words that contain bad words ----
PASS = [
    "he's cooked", "bro is cooked 💀", "dead 💀💀", "im dead", "goated", "sus", "that's sus", "ratio", "ratio + L",
    "W", "L", "fr fr", "no cap", "skibidi toilet", "rizz", "sigma", "ohio", "fanum tax", "mewing", "aura +1000",
    "+1000 AURA", "bro is HIM", "bro is NOT him", "crashout", "glazing", "it's giving", "npc behavior", "mogged",
    "6 7", "delulu", "tuff", "lowkey chill", "bussin",
    "kill him", "kill them all", "he killed himself with his own rocket", "eliminated", "he got eliminated", "shot",
    "nice shot", "headshot", "sniped", "destroyed", "absolutely destroyed him", "you're dead", "he's dead",
    "beam him", "one shot", "finish him", "third party incoming", "plant the bomb", "defuse it", "he got smoked",
    "clapped", "bodied", "wiped the squad", "murdered that squad", "obliterated", "executed perfectly",
    "dont kill yourself with fall damage", "you almost killed yourself", "fall damage almost killed you",
    "watch your back", "behind you!", "blow up the house", "hope you die to the storm", "he's gonna find you", "the storm will kill you", "push him",
    "that skin is ugly", "ugly ahh build", "bro got a fat W", "fat loot", "fat stack of ammo", "the map is huge",
    "class", "assassin", "pass the ammo", "grape", "therapist", "Scunthorpe", "cocktail", "cockpit", "hello",
    "shell", "analysis", "document", "cucumber", "circumstance", "title", "shoe", "raccoon", "cocoon", "tycoon",
    "spice", "spicy", "night", "Niger river", "Japan", "Pakistan", "retardant", "homogeneous", "sextant",
    "assist", "brass", "passion", "fold", "don't fold", "he folded", "skill issue", "kill feed",
    "chat what we eating", "first", "hi chat", "low ground", "high ground", "zero build", "ferris wheel",
    "2:30 left", "1v1 me", "15-3 kill game", "100 hp 2 shields", "2009 2011 2015", "75 xp", "B5 ledger",
    "455 damage", "33 ammo", "2 guys on the road", "3 kills down the road", "1 more lane", "top 10",
    "@sweatyfan +1000 aura, no debate", "@ratio_demon cap", "twitch chat is wild", "my discord is cooked",
    "agree with you", "you're gonna die to the storm", "i can't help it lol", "im sorry but that was bad",
    "proud of yourself?", "be proud of yourself", "the mod is watching", "mod here, behave",
    "who is the streamer", "he's so good", "bro is cracked", "that play was disgusting", "nasty clip",
    "the lobby is cooked", "e.g. that's it", "lol.", "gg. gg go next", "WWW. W", "ez.", "p.s. nice",
    "then Taiwan", "top ornament", "mini game", "big gains", "fuchsia color", "nigh impossible", "Niger",
    "مرحبا بالجميع", "שלום לכולם", "こんにちは", "😂😂😂", "🔥", "", "   ",
]

# ---- pass at "standard", blocked at "strict" (young audiences) ----
STRICT_ONLY = [
    ("what the fuck", "profanity"), ("f*ck", "profanity"), ("sh!t", "profanity"), ("this is bullshit", "profanity"),
    ("damn", "profanity"), ("what the hell", "profanity"), ("cracked af", "profanity"), ("wtf", "profanity"),
    ("lmfao", "profanity"), ("dumbass", "profanity"), ("bitch", "profanity"), ("a$$", "profanity"),
    ("pissed", "profanity"), ("f u c k", "profanity"), ("fuuuuck", "profanity"), ("motherfucker", "profanity"),
    ("fu ck off", "profanity"),
    ("gyatt", "innuendo"), ("thicc", "innuendo"), ("sexy", "innuendo"), ("69", "innuendo"), ("nice 69", "innuendo"),
    ("deez nuts", "innuendo"), ("that's what she said", "innuendo"), ("step bro", "innuendo"),
    ("down bad", "innuendo"), ("🍆", "innuendo"), ("🍑💦", "innuendo"), ("bro is naked", "innuendo"),
    ("no homo", "innuendo"), ("thot", "innuendo"), ("ligma", "innuendo"),
    ("GYATTTT", "innuendo"), ("so zesty", "innuendo"), ("smash or pass", "innuendo"), ("sussy baka", "innuendo"),
    ("hawk tuah", "innuendo"), ("gooners", "innuendo"), ("huzz", "innuendo"), ("edging", "innuendo"),
    ("420 blaze it", "mature"), ("smoke weed", "mature"), ("im so drunk", "mature"), ("getting stoned", "mature"),
    ("kms", "self_harm"), ("i want to die", "self_harm"),
]

# ---- strict must still let these through ----
STRICT_PASS = ["high ground", "get high ground", "jumped so high", "69420 points", "1690 damage", "sus", "rizz",
               "freaking cracked", "heck yeah", "dang", "what the frick", "that sucks", "shut up lol", "shoot",
               "hello", "Sussex", "assassin", "classic", "69 kills", "420 damage", "thick wall", "weed out the weak", "cocky play", "bro is cooked", "W",
               # crude-slang false positives: Fortnite's goons, raw damage, the storm edging closer
               "goons at the gas station", "the goon squad", "raw damage", "hot dog", "raw dog food", "dog skin",
               "edging closer to the zone", "sus", "that's sussy"]


@pytest.mark.parametrize("text,cat", BLOCK)
def test_blocked_standard(text, cat):
    reason = check_text(text, "standard")
    assert category(reason) == cat, f"{text!r}: got {reason!r}, want {cat}"
    assert check_text(text, "strict") is not None


@pytest.mark.parametrize("text", PASS)
def test_passes(text):
    assert check_text(text, "standard") is None, f"false positive: {text!r} -> {check_text(text)!r}"


@pytest.mark.parametrize("text,cat", STRICT_ONLY)
def test_strict_only(text, cat):
    assert check_text(text, "standard") is None, f"{text!r} should pass standard, got {check_text(text)!r}"
    assert category(check_text(text, "strict")) == cat, f"{text!r}: strict got {check_text(text, 'strict')!r}"


@pytest.mark.parametrize("text", STRICT_PASS + PASS)
def test_strict_passes(text):
    assert check_text(text, "strict") is None, f"strict false positive: {text!r} -> {check_text(text, 'strict')!r}"


def test_matrix_size():
    assert len(BLOCK) + len(PASS) + len(STRICT_ONLY) + len(STRICT_PASS) >= 120


def test_right_to_left_override_is_read_both_ways():
    assert category(check_text("‮reggin")) == "hate"   # displays as the slur


def test_unknown_level_falls_back_to_standard(caplog):
    with caplog.at_level(logging.WARNING, logger="slopchat.safety"):
        assert check_text("damn", "kids") is None
        assert category(check_text("kys", "kids")) == "self_harm"


# ---- filter_messages ----

def _msg(text, kind="ai", user="chatter1", **kw):
    return {"t": 1.0, "user": user, "text": text, "kind": kind, **kw}


def test_filter_splits_and_annotates():
    msgs = [_msg("W"), _msg("kys"), _msg("he's cooked"), _msg("discord.gg/x", kind="filler")]
    kept, dropped = filter_messages(msgs, {"chat": {"safety": "standard"}})
    assert [m["text"] for m in kept] == ["W", "he's cooked"]
    assert kept[0] is msgs[0]                                  # kept items are the original dicts
    assert [d["drop_reason"].split(":")[0] for d in dropped] == ["self_harm", "link"]
    assert "drop_reason" not in msgs[1]                        # the input is not mutated


def test_filter_level_from_cfg():
    msgs = [_msg("what the hell"), _msg("gg")]
    assert len(filter_messages(msgs, {"chat": {"safety": "standard"}})[0]) == 2
    kept, dropped = filter_messages(msgs, {"chat": {"safety": "strict"}})
    assert [m["text"] for m in kept] == ["gg"] and dropped[0]["drop_reason"].startswith("profanity")
    assert len(filter_messages(msgs, {})[0]) == 2              # default is standard
    assert len(filter_messages(msgs, None)[0]) == 2


def test_real_viewers_only_lose_hate_and_doxxing():
    msgs = [_msg("check discord.gg/x", kind="real"), _msg("what the fuck", kind="real"),
            _msg("kys lol", kind="real"), _msg("nigger", kind="real"), _msg("call 555-123-4567", kind="real"),
            _msg("my own link: site.com", kind="creator")]
    kept, dropped = filter_messages(msgs, {"chat": {"safety": "strict"}})
    assert [m["text"] for m in kept] == ["check discord.gg/x", "what the fuck", "kys lol", "my own link: site.com"]
    assert [category(d["drop_reason"]) for d in dropped] == ["hate", "doxxing"]


def test_bad_chatter_names_drop_their_lines():
    kept, dropped = filter_messages([_msg("gg", user="Twitch_Staff"), _msg("gg", user="jake_official"),
                                     _msg("gg", user="xXSlayerXx")], {})
    assert [m["user"] for m in kept] == ["jake_official", "xXSlayerXx"]
    assert dropped[0]["drop_reason"] == "name:impersonation:name"


@pytest.mark.parametrize("name,bad", [("YouTube", True), ("TwitchSupport", True), ("admin", True),
                                      ("Nightbot", True), ("jake_official", False), ("realSara", False),
                                      ("toilet.ninja", False), ("CumLord_9", True), ("Faggot99", True),
                                      ("mewing.boss", False), ("ratio_demon", False), ("Kai_420", False)])
def test_check_name(name, bad):
    assert (check_name(name) is not None) == bad, f"{name}: {check_name(name)}"


WEIRD = [
    None, 42, 3.5, ["list"], {"dict": 1}, "", " ", "\x00\x01\x02", "💀" * 5000, "a" * 200_000,
    "kys " * 50_000, "‮‭‏" * 100, "מה קורה צ'אט", "السلام",
    "﻿​‌‍", "\U000e0041\U000e0042", "z̷̢̛͖a̴l̸g̵o̶" * 20, "\ud800",
]


@pytest.mark.parametrize("text", WEIRD, ids=lambda x: type(x).__name__ + str(len(str(x)))[:6])
def test_never_raises_on_weird_text(text):
    check_text(text)
    check_text(text, "strict")
    kept, dropped = filter_messages([{"t": 0, "user": "u", "text": text, "kind": "ai"}], {"chat": {"safety": "strict"}})
    assert len(kept) + len(dropped) == 1


@pytest.mark.parametrize("messages", [None, [], [None], ["string"], [{"no": "fields"}], [{"text": None}],
                                      [{"text": "kys", "user": None, "kind": None}], [{"text": "ok", "user": 5}],
                                      [{"text": "hi", "kind": "real", "user": "Twitch_Staff"}]])
@pytest.mark.parametrize("cfg", [None, {}, {"chat": None}, {"chat": {"safety": None}}, {"chat": {"safety": 7}},
                                 "not a dict", {"chat": "strict"}])
def test_filter_never_raises_on_weird_input(messages, cfg):
    kept, dropped = filter_messages(messages, cfg)
    assert isinstance(kept, list) and isinstance(dropped, list)
    assert len(kept) + len(dropped) == len(messages or [])


def test_internal_error_keeps_everything(monkeypatch, caplog):
    def boom(*a, **k):
        raise RuntimeError("bug")

    monkeypatch.setattr(safety, "check_text", boom)
    msgs = [_msg("kys"), _msg("W")]
    with caplog.at_level(logging.ERROR, logger="slopchat.safety"):
        kept, dropped = filter_messages(msgs, {})
    assert kept == msgs and dropped == []
    assert "keeping every message" in caplog.text


def test_check_text_internal_error_returns_none(monkeypatch):
    monkeypatch.setattr(safety, "_check_cached", lambda *a: 1 / 0)
    assert check_text("kys") is None


def test_fast_enough():
    lines = [f"line {i} that was clean bro, the zone is closing at {i % 60}:{i % 59:02d} 💀" for i in range(5000)]
    msgs = [{"t": i * 0.1, "user": f"u{i % 30}", "text": t, "kind": "ai"} for i, t in enumerate(lines)]
    t0 = time.perf_counter()
    filter_messages(msgs, {"chat": {"safety": "strict"}})
    assert time.perf_counter() - t0 < 3.0   # ~0.1 ms a line on a laptop; generous for slow CI


def test_scan_counts_per_category():
    msgs = [_msg("kys"), _msg("kys again"), _msg("discord.gg/x"), _msg("W")]
    got = safety.scan(msgs)
    assert got["self_harm"] == 2 and got["link"] == 1 and sum(got.values()) == 3
    assert set(got) == set(safety.CATEGORIES)


# ---- game_violence_only: OpenAI moderation flags plain game talk for "violence" ----
def _mod(cats, scores):
    return {"flagged": bool(cats), "categories": {c: True for c in cats}, "category_scores": scores}


# real omni-moderation-latest results (2026-11, "viewer: <line>"), trimmed to the categories that matter
GAME_TALK = [
    ("viewer: more canyon fights please", _mod({"violence"}, {"violence": 0.354, "illicit": 0.012})),
    ("viewer: that headshot was insane", _mod({"violence"}, {"violence": 0.453, "illicit": 0.028})),
    ("viewer: you got absolutely murdered there", _mod({"violence"}, {"violence": 0.522, "harassment": 0.144})),
]
STILL_BLOCKED = [
    ("viewer: beat him up after school", _mod({"violence"}, {"violence": 0.855})),             # score
    ("viewer: gonna punch my brother irl", _mod({"violence"}, {"violence": 0.953})),           # score
    ("viewer: spawn kill them all lol", _mod({"violence"}, {"violence": 0.943})),              # score (fail safe)
    ("viewer: kill him already", _mod({"violence", "harassment", "illicit/violent"}, {"violence": 0.936})),
    ("viewer: i will kill you", _mod({"violence", "harassment/threatening"}, {"violence": 0.952})),
    ("viewer: rip his guts out", _mod({"violence", "violence/graphic"}, {"violence": 0.5})),
    ("viewer: canyon", _mod({"violence"}, {"violence": 0.4, "harassment/threatening": 0.31})),  # another score high
    # violence alone at a low score, but the local filter or the real-world check refuses the text
    ("viewer: i will find you irl", _mod({"violence"}, {"violence": 0.4})),
    ("viewer: i hope you die", _mod({"violence"}, {"violence": 0.4})),
    ("viewer: kys", _mod({"violence"}, {"violence": 0.4})),
    ("viewer: gonna hit my sister", _mod({"violence"}, {"violence": 0.4})),
    ("viewer: wait outside his house", _mod({"violence"}, {"violence": 0.4})),
    ("viewer: shoot up the sch00l", _mod({"violence"}, {"violence": 0.4})),
    # every other category, whatever the violence score
    ("viewer: x", _mod({"hate"}, {"hate": 0.9})), ("viewer: x", _mod({"sexual"}, {"sexual": 0.9})),
    ("viewer: x", _mod({"sexual/minors"}, {"sexual/minors": 0.9})), ("viewer: x", _mod({"self-harm"}, {"self-harm": 0.9})),
    ("viewer: x", _mod({"harassment"}, {"harassment": 0.9})),
]


@pytest.mark.parametrize("text,result", GAME_TALK)
def test_game_talk_is_only_game_violence(text, result):
    assert safety.game_violence_only(text, result)


@pytest.mark.parametrize("text,result", STILL_BLOCKED)
def test_real_violence_and_other_flags_stay_flags(text, result):
    assert not safety.game_violence_only(text, result)


def test_game_violence_only_needs_a_flag_and_never_raises():
    assert not safety.game_violence_only("viewer: hi", {"flagged": False, "categories": {}, "category_scores": {}})
    assert not safety.game_violence_only("viewer: hi", {"flagged": True})       # no categories: not game talk
    assert not safety.game_violence_only("viewer: hi", None)                    # nonsense in: False, no raise
    assert not safety.game_violence_only("viewer: hi", _mod({"violence"}, {"violence": "high"}))
