"""Engine tests that never touch the network."""
import json
import random

import pytest

from slopchat import analyze, community, generate, settings


def test_sample_times_mid_window():
    assert analyze.sample_times(20, 4) == [2.0, 6.0, 10.0, 14.0, 18.0]
    assert analyze.sample_times(3, 4)[0] == 2.0


def test_settings_precedence_and_types():
    cfg = settings.load(sets=["chat.density=1.5", "overlay.animate=false", "chat.style=cynical"])
    assert cfg["chat"]["density"] == 1.5 and cfg["overlay"]["animate"] is False
    assert cfg["_style"]["name"] == "cynical"
    with pytest.raises(settings.SlopchatError):
        settings.parse_sets(["chat.nope=1"])


@pytest.mark.parametrize("name", [p.stem for p in settings.STYLES_DIR.glob("*.json")])
def test_styles_are_complete(name):
    s = settings.load_style(name)
    for key in ("label", "voice", "usernames", "personas", "filler", "burst", "filler_rate", "accent", "tagline"):
        assert key in s, f"{name} missing {key}"
    assert "any" in s["filler"]
    crowd = generate.build_crowd(s, 30, random.Random(1))
    assert len({u["name"] for u in crowd}) == 30


def test_arrival_lags_and_short_messages_are_faster():
    c = settings.DEFAULTS["chat"]
    rng = random.Random(0)
    short = [generate.arrival(rng, 10, "W", c) - 10 for _ in range(500)]
    long = [generate.arrival(rng, 10, "x" * 60, c) - 10 for _ in range(500)]
    assert min(short) > 0 and sum(short) / 500 < sum(long) / 500


def _fake_analysis(n=15, interval=4.0):
    moods = ["chill", "tense", "hype", "fail"]
    return {"duration": n * interval, "interval": interval, "transcript": [], "moments": [
        {"t": (i + 0.5) * interval, "event": f"event {i}", "hype": (i * 3) % 11, "mood": moods[i % 4],
         "hooks": [], "static": False, "speech": "", "speech_end": None} for i in range(n)]}


def test_generate_offline(monkeypatch):
    cfg = settings.load(sets=["chat.style=brainrot"])

    def fake_bursts(moments, crowd, cfg, plan=None, seed=0):
        return {i: [{"user": crowd[i % len(crowd)]["name"], "text": f"msg {i}", "about": "screen"}] for i in range(len(moments))}

    monkeypatch.setattr(generate, "write_bursts", fake_bursts)
    monkeypatch.setattr(generate, "plan_bits", lambda moments, cfg, **kw: {"bits": [], "nicknames": []})
    real = [{"name": "real_one", "text": "hello from the drop page", "t": 59.9}]
    monkeypatch.setattr(community, "match", lambda c, m, cfg: c)
    chat = generate.generate(_fake_analysis(), cfg, real)
    ts = [m["t"] for m in chat["messages"]]
    assert ts == sorted(ts) and all(0 <= t < chat["duration"] for t in ts)
    kinds = {m["kind"] for m in chat["messages"]}
    assert {"ai", "filler", "real"} <= kinds
    assert any(u["role"] == "real" for u in chat["crowd"])
    # a real viewer's message is kept even when its time is at the very end of the video
    assert [m for m in chat["messages"] if m["kind"] == "real"][0]["user"] == "real_one"
    # nobody sends twice inside a second
    last = {}
    for m in chat["messages"]:
        assert m["t"] - last.get(m["user"], -9) >= 0.999
        last[m["user"]] = m["t"]


def test_youtube_replay_parse():
    line = {"replayChatItemAction": {"videoOffsetTimeMsec": "12500", "actions": [{"addChatItemAction": {"item": {
        "liveChatTextMessageRenderer": {"authorName": {"simpleText": "Some Viewer"},
                                        "message": {"runs": [{"text": "W premiere "}, {"emoji": {"emojiId": "🔥"}}]}}}}}]}}
    got = community.parse_youtube_replay(json.dumps(line) + "\n")
    assert got == [{"name": "Some_Viewer", "text": "W premiere 🔥", "t": 12.5}]


def test_clean_text_strips_markup_and_unsupported():
    assert generate.clean_text("hi\n\nthere ඞ  ok") == "hi there ok"


@pytest.mark.parametrize("raw,want", [
    ("bro is not him lol", "bro is NOT HIM lol"),
    ("HES HIM", "bro is HIM"),
    ("he's cooked", "they're cooked"),
    ("HE'S GOATED", "THEY'RE GOATED"),
    ("the shell is hot", "the shell is hot"),
    ("this is his best game", "this is their best game"),
])
def test_neutralize_pronouns(raw, want):
    assert generate.neutralize(raw) == want


def test_generation_survives_one_bad_chunk(monkeypatch):
    from slopchat import openai_api
    cfg = settings.load(sets=["chat.chunk=3"], cwd_config=False)
    calls = {"n": 0}

    def flaky(model, system, content, name, schema, temperature=None, ledger=None):
        calls["n"] += 1
        if calls["n"] == 2:
            raise RuntimeError("model refused")
        return {"bursts": []}

    monkeypatch.setattr(openai_api, "chat_json", flaky)
    chat = generate.generate(_fake_analysis(n=15), cfg)  # 5 chunks, 1 fails -> still a chat
    assert chat["messages"]

    monkeypatch.setattr(openai_api, "chat_json", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("down")))
    with pytest.raises(RuntimeError):
        generate.generate(_fake_analysis(n=15), cfg)


def test_cap_repeats_drops_overused_phrases_but_keeps_spam_and_real():
    style = {"slang": ["fr fr", "aura"]}
    msgs = [{"t": i * 2.0, "user": f"u{i}", "text": "that was insane fr fr", "kind": "ai"} for i in range(6)]
    msgs += [{"t": 1.0, "user": "x", "text": "W", "kind": "spam"}, {"t": 3.0, "user": "y", "text": "fr fr", "kind": "real"}]
    msgs += [{"t": 20.0 + i, "user": f"v{i}", "text": f"unique line number {i} here", "kind": "ai"} for i in range(30)]
    out = generate.cap_repeats(msgs, style)
    texts = [m["text"] for m in out if m["kind"] == "ai"]
    assert texts.count("that was insane fr fr") == 2          # third+ use inside the window is dropped
    assert any(m["kind"] == "spam" for m in out) and any(m["kind"] == "real" for m in out)
    assert len([m for m in out if m["kind"] == "ai"]) >= 0.85 * 36  # never drops more than 15 percent


def test_clean_text_strips_prompt_scaffolding():
    assert generate.clean_text("longer: nice knock in the water") == "nice knock in the water"
    assert generate.clean_text("stephanie the real MVP #B0 #B1") == "stephanie the real MVP"
    assert generate.clean_text("Brb in 5") == "Brb in 5"
    assert generate.neutralize("he’s cooked") == "they're cooked"


@pytest.mark.parametrize("raw,want", [
    ("he sees it too", "bro sees it too"), ("he's cooked", "bro's cooked"), ("HES HIM", "bro is HIM"),
])
def test_neutralize_with_style_subject(raw, want):
    assert generate.neutralize(raw, "bro") == want


@pytest.mark.parametrize("raw,want", [
    ("he tells them 9 left", "they tell them 9 left"), ("she misses again and calls it", "they miss again and call it"),
    ("he really was cooking", "they really were cooking"), ("they was cooking", "they were cooking"),
    ("HE TELLS EVERYONE", "THEY TELL EVERYONE"), ("he doesn't care", "they don't care"), ("he doesnt care", "they dont care"),
    ("he wasn’t ready", "they weren’t ready"), ("is he cooked?", "are they cooked?"), ("does he know", "do they know"),
    ("he's got it", "they've got it"), ("he’s been there", "they've been there"), ("he tries his best", "they try their best"),
    ("He watches the minimap", "They watch the minimap"), ("he never misses", "they never miss"),
    ("he goes left", "they go left"), ("he has no shield", "they have no shield"), ("he fixes it", "they fix it"),
    ("he dies to storm", "they die to storm"), ("he deploys rescue board", "they deploy rescue board"),
    ("he picks up loot and crates", "they pick up loot and crates"),  # a noun after "and" is left alone
    ("that win is hers", "that win is theirs"), ("they always miss", "they always miss"), ("he's cooked", "they're cooked"),
    # the protected idioms survive the agreement pass
    ("he is HIM", "bro is HIM"), ("he is him fr", "bro is HIM fr"), ("she is not her", "bro is NOT HIM"),
    ("bro is HIM", "bro is HIM"), ("HES HIM", "bro is HIM"), ("bro is not him lol", "bro is NOT HIM lol"),
])
def test_neutralize_verb_agreement(raw, want):
    assert generate.neutralize(raw) == want


@pytest.mark.parametrize("raw,want", [
    ("he tells them 9 left", "bro tells them 9 left"), ("is he cooked?", "is bro cooked?"),
    ("he wasn't ready", "bro wasn't ready"), ("HE TELLS EVERYONE", "BRO TELLS EVERYONE"), ("he is HIM", "bro is HIM"),
])
def test_neutralize_singular_subject_keeps_the_verb(raw, want):
    assert generate.neutralize(raw, "bro") == want


@pytest.mark.parametrize("raw,want", [
    ("reply_to fanum_maxxer that was actually based", "that was actually based"),
    ("reply: nah", "nah"), ("replying to the miss arc", "replying to the miss arc"), ("shorty got clapped", "shorty got clapped"),
])
def test_leak_stripping_keeps_real_words(raw, want):
    assert generate.clean_text(raw) == want


def test_regenerate_window_only_touches_the_window(monkeypatch):
    cfg = settings.load(sets=["chat.style=dynamic"], cwd_config=False)
    calls = {"n": 0}

    def fake_bursts(moments, crowd, cfg, plan=None, seed=0):
        calls["n"] += 1
        tag = f"pass{calls['n']}"
        return {i: [{"user": crowd[i % len(crowd)]["name"], "text": f"{tag} line {i}", "about": "screen", "reply_to": ""}]
                for i in range(len(moments))}

    monkeypatch.setattr(generate, "write_bursts", fake_bursts)
    monkeypatch.setattr(generate, "plan_bits", lambda moments, cfg, **kw: {"bits": [], "nicknames": ["the goat"]})
    a = _fake_analysis(n=15)
    chat = generate.generate(a, cfg, [{"name": "real_one", "text": "hi", "t": 25.0}])
    new = generate.regenerate_window(a, cfg, chat, 20.0, 40.0, seed=5)
    inside = [m for m in new["messages"] if 20 <= m["t"] < 40]
    outside_old = [m for m in chat["messages"] if not 20 <= m["t"] < 40]
    outside_new = [m for m in new["messages"] if not 20 <= m["t"] < 40]
    assert outside_old == outside_new                                     # untouched outside the window
    assert any("pass2" in m["text"] for m in inside if m["kind"] == "ai")  # rewritten inside
    assert not any("pass1" in m["text"] for m in inside if m["kind"] == "ai")
    assert any(m["kind"] == "real" and m["user"] == "real_one" for m in inside)  # real viewers survive
    crowd_old = {u["name"] for u in chat["crowd"]}
    assert {m["user"] for m in inside if m["kind"] == "ai"} <= crowd_old   # same chatters
