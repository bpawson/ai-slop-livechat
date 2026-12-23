"""Chat engine v2 (memory, arcs, events, audience, regulars, language) with a fake model. No network."""
import json
import random
import re

import pytest

from slopchat import dynamics, generate, openai_api, settings, showrunner


def analysis(n=45, interval=4.0, transcript=None, **extra):
    moods = ["chill", "tense", "hype", "fail", "funny"]
    a = {"duration": n * interval, "interval": interval, "context": "test gameplay",
         "transcript": transcript if transcript is not None else [
             {"start": 9.0, "end": 11.0, "text": "should I go left, chat?"},
             {"start": 30.5, "end": 32.0, "text": "I got them, Stephanie."}],
         "moments": [{"t": (i + 0.5) * interval, "event": f"player does thing {i}", "hype": (i * 3) % 11,
                      "mood": moods[i % 5], "hooks": [f"hook {i}", "33 ammo"], "static": False,
                      "speech": "", "speech_end": None} for i in range(n)]}
    a.update(extra)
    return a


class FakeModel:
    """Answers the showrunner with a fixed plan and every writer chunk with setup/punchline pairs."""

    def __init__(self, plan=None):
        self.calls = []
        self.plan = plan

    def __call__(self, model, system, content, name, schema, temperature=None, ledger=None):
        self.calls.append({"model": model, "name": name, "system": system, "content": content, "schema": schema})
        if name.startswith("show"):
            names = re.findall(r"^(\S+) - ", content, re.M)
            return self.plan(names) if self.plan else default_plan(names)
        ids = [int(x) for x in re.findall(r"moment (\d+) at", content)]
        users = re.findall(r"^(\S+) - ", system, re.M)
        out = []
        for i in ids:
            a, b = users[i % len(users)], users[(i + 5) % len(users)]
            out.append({"moment": i, "messages": [
                {"user": a, "text": f"he set it up number {i}", "about": "screen", "reply_to": "", "tag": ""},
                {"user": b, "text": f"zinger {i}", "about": "screen", "reply_to": "", "tag": "punchline"},
                {"user": users[(i + 9) % len(users)], "text": f"take {i} on hook", "about": "speech",
                 "reply_to": a, "tag": "answer"}]})
        return {"bursts": out}


def default_plan(names):
    return {
        "premise": "a streamer who obeys his coach", "nicknames": ["the intern", "Stephanie"],
        "lore": [{"m": 4, "tag": "the tree double"}, {"m": 99, "tag": "out of range"}],
        "bits": [{"name": "the counter", "beats": [{"m": 3, "do": "start counting"}, {"m": 12, "do": "count 2"},
                                                   {"m": 25, "do": "count 3, chant it"}]},
                 {"name": "too close", "beats": [{"m": 5, "do": "x"}, {"m": 6, "do": "y"}]}],
        "copypasta": {"m": 8, "text": "forward always forward no hesitation", "mutations": [
            {"m": 30, "text": "left always left no hesitation"}, {"m": 2, "text": "before the original"}]},
        "polls": [{"m": 10, "ask": "odds they win the fight?", "resolve": 14, "outcome": "they win it"},
                  {"m": 20, "ask": "bad poll", "resolve": 5, "outcome": "x"}],
        "cast": [{"user": names[0], "stance": "doubter", "catchphrase": "respectfully no", "pal": names[1],
                  "pal_type": "rival", "bet": {"m": 6, "text": "no shot he hits this", "resolve": 16, "right": False},
                  "turn": {"m": 22, "to": "believer"}},
                 {"user": names[1], "stance": "believer", "catchphrase": "trust it", "pal": names[0],
                  "pal_type": "rival", "bet": {"m": 9, "text": "top 10 easy", "resolve": -1, "right": True},
                  "turn": {"m": 2, "to": "doubter"}},
                 {"user": names[0], "stance": "dupe", "catchphrase": "", "pal": "", "pal_type": "bestie",
                  "bet": {"m": 1, "text": "x", "resolve": -1, "right": False}, "turn": {"m": -1, "to": ""}},
                 {"user": "not_in_crowd", "stance": "ghost", "catchphrase": "boo", "pal": "", "pal_type": "rival",
                  "bet": {"m": 1, "text": "x", "resolve": -1, "right": False}, "turn": {"m": -1, "to": ""}}]}


def cfg_for(*sets):
    return settings.load(sets=list(sets), cwd_config=False)


# ---------- listening ----------

def test_speech_attaches_once_and_finds_questions():
    a = analysis()
    ms = [dict(m) for m in a["moments"]]
    showrunner.attach_speech(a, ms)
    said = [(i, m["_said"]) for i, m in enumerate(ms) if m["_said"]]
    assert said == [(2, "should I go left, chat?"), (7, "I got them, Stephanie.")]  # once each, where it starts
    assert ms[2]["_asks"] == "should I go left, chat?" and ms[2]["_asks_chat"] is True
    assert "_asks" not in ms[7]
    assert showrunner.is_yes_no("should I go left, chat?")
    # v2 analyses: asks_chat wins over detection
    ms[5]["asks_chat"] = "which skin is better?"
    showrunner.attach_speech(a, ms)
    assert ms[5]["_asks"] == "which skin is better?" and ms[5]["_asks_chat"]


def test_speech_without_transcript_drops_repeats():
    a = analysis(transcript=[])
    ms = [dict(m) for m in a["moments"]]
    ms[3]["speech"], ms[4]["speech"], ms[5]["speech"] = "go go", "go go", "go go now left"
    showrunner.attach_speech(a, ms)
    assert (ms[3]["_said"], ms[4]["_said"], ms[5]["_said"]) == ("go go", "", "now left")


# ---------- the plan ----------

def test_normalize_plan_trusts_nothing():
    a = analysis()
    ms = [dict(m) for m in a["moments"]]
    showrunner.attach_speech(a, ms)
    crowd = generate.build_crowd(settings.load_style("brainrot"), 30, random.Random(1))
    names = [u["name"] for u in crowd]
    sz = {**showrunner.sizes(3, 0.6, 0.5, 30), "n_polls": 2}
    plan = showrunner.normalize_plan(default_plan(names), ms, crowd, sz)
    assert plan["premise"] == "a streamer who obeys their coach"              # pronouns neutralized
    assert plan["nicknames"] == ["the intern"]                                 # "Stephanie" is someone they talk to
    assert [x["tag"] for x in plan["lore"]] == ["the tree double"]             # bad index dropped
    assert [b["bit"] for b in plan["bits"]] == ["the counter"]                 # beats < 12 s apart don't make a bit
    assert plan["bits"][0]["start"] == 3 and plan["bits"][0]["callbacks"] == [12, 25]
    assert [x["text"] for x in plan["copypasta"]["mutations"]] == ["left always left no hesitation"]
    assert [p["resolve"] for p in plan["polls"]] == [14, -1]                   # can't resolve before it's asked
    assert [x["user"] for x in plan["cast"]] == names[:2]                      # no dupes, no strangers
    assert plan["cast"][0]["bet"]["text"] == "no shot they hit this"              # ...and the verb agrees
    assert plan["cast"][0]["turn"]["t"] == ms[22]["t"]
    assert plan["cast"][1]["turn"] is None                                     # too early to flip
    assert plan["cast"][1]["bet"]["right"] is None                             # unresolved bets have no verdict


def test_legacy_plan_upgrades_to_beats():
    ms = analysis()["moments"]
    plan = showrunner.upgrade_plan({"bits": [{"bit": "zero build sermon", "start": 3, "callbacks": [10, 99]}],
                                    "nicknames": ["the goat"]}, ms)
    assert plan["version"] == showrunner.PLAN_VERSION and plan["nicknames"] == ["the goat"]
    assert [b["m"] for b in plan["bits"][0]["beats"]] == [3, 10]


def test_directives_are_sparse_and_prioritised():
    a = analysis()
    ms = [dict(m) for m in a["moments"]]
    showrunner.attach_speech(a, ms)
    crowd = generate.build_crowd(settings.load_style("brainrot"), 30, random.Random(1))
    plan = showrunner.normalize_plan(default_plan([u["name"] for u in crowd]), ms, crowd,
                                     showrunner.sizes(3, 0.6, 0.5, 30))
    cfg = cfg_for()
    cfg["_events"] = set(showrunner.EVENT_TYPES)
    showrunner.assign_presence(plan, crowd, a["duration"], random.Random(2), cfg["_events"])
    showrunner.directives(ms, plan, settings.load_style("brainrot"), cfg, random.Random(3), budget=8)
    dirs = [d for m in ms for d in m["_dirs"]]
    assert len(dirs) == 8 and all(len(m["_dirs"]) <= 2 for m in ms)
    doubter = plan["cast"][0]["user"]
    assert any(d.startswith(f"{doubter} bets") for d in ms[6]["_dirs"])       # a bet that pays off is kept...
    assert any(d.startswith(f"{doubter}'s bet") and "was wrong" in d for d in ms[16]["_dirs"])  # ...and pays off
    assert any("flips from doubter to believer" in d for d in ms[22]["_dirs"])
    # a window only gets its own beats
    showrunner.directives(ms, plan, settings.load_style("brainrot"), cfg, random.Random(3), window=(40, 70), budget=30)
    assert all(not m["_dirs"] for m in ms if not 38 <= m["t"] < 72)


def test_memory_only_knows_the_past():
    ms = analysis()["moments"]
    plan = showrunner.empty_plan()
    plan["lore"] = [{"m": 4, "t": 18.0, "tag": "the tree double"}, {"m": 30, "t": 122.0, "tag": "later"}]
    plan["cast"] = [{"user": "a", "stance": "doubter", "catchphrase": "", "pal": "", "pal_type": "rival",
                     "bet": {"m": 6, "t": 26.0, "text": "no shot", "resolve": 16, "resolve_t": 66.0, "right": False},
                     "turn": None}]
    plan["presence"], plan["entrances"], plan["exits"] = {"late": [50.0, None], "gone": [0.0, 60.0]}, ["late"], ["gone"]
    early = " ".join(showrunner.memory(plan, 40.0, set()))
    assert "tree double" in early and "later" not in early and '"no shot" (open)' in early and "not here yet: late" in early
    late = " ".join(showrunner.memory(plan, 100.0, set()))
    assert "was wrong at 1:06" in late and "joined late: late (0:50)" in late and "gone" in late


# ---------- the two crowd axes ----------

def test_audience_presets_numbers_and_old_knobs():
    med = generate.audience({"audience": "medium", "crowd_size": 30, "density": 1.0, "filler": 1.0})
    assert (med["crowd"], med["density"], med["filler_x"]) == (30, 1.0, 1.0)  # the classic engine
    tiny = generate.audience({"audience": "tiny", "crowd_size": 30, "density": 1.0, "filler": 1.0})
    huge = generate.audience({"audience": "huge", "crowd_size": 30, "density": 1.0, "filler": 1.0})
    assert tiny["crowd"] == 8 and huge["crowd"] == 60 and tiny["filler_x"] < 1 < huge["filler_x"]
    old = generate.audience({"audience": "medium", "crowd_size": 45, "density": 1.5, "filler": 2.0})
    assert (old["crowd"], old["density"], old["filler_x"]) == (45, 1.5, 2.0)  # old configs keep their meaning
    mid = generate.audience({"audience": "500", "crowd_size": 30})
    assert 30 < mid["crowd"] < 45 and mid["name"] == "medium"
    assert generate.audience({"audience": "stadium"})["crowd"] == 30          # unknown -> medium, with a warning


def test_tiny_tight_vs_huge_strangers(monkeypatch):
    fake = FakeModel()
    monkeypatch.setattr(openai_api, "chat_json", fake)
    a = analysis(n=60)
    tight = generate.generate(a, cfg_for("chat.audience=tiny", "chat.regulars=1"))
    loud = generate.generate(a, cfg_for("chat.audience=huge", "chat.regulars=0"))
    speakers = lambda c: {m["user"] for m in c["messages"]}  # noqa: E731
    assert len(speakers(tight)) <= 8 < 40 < len(speakers(loud))
    assert len(loud["messages"]) > 2 * len(tight["messages"])
    drive = {u["name"] for u in loud["crowd"] if u.get("persona") == "drive-by viewer"}
    assert drive and all(sum(m["user"] == u for m in loud["messages"]) <= 2 for u in drive)  # say a line, vanish
    assert not any(m["user"] in drive for m in loud["messages"] if m["kind"] == "ai")  # AI depth goes to regulars
    assert any("small stream" in c["system"] for c in fake.calls if c["name"] == "chat")


# ---------- the whole engine ----------

def test_generate_v2_end_to_end(monkeypatch):
    fake = FakeModel()
    monkeypatch.setattr(openai_api, "chat_json", fake)
    a = analysis()
    chat = generate.generate(a, cfg_for("chat.style=brainrot", "chat.showrunner_model=gpt-5.4-mini"))
    msgs = chat["messages"]
    shows = [c for c in fake.calls if c["name"].startswith("show")]
    assert {c["name"] for c in shows} == {"show", "show_cast"} and {c["model"] for c in shows} == {"gpt-5.4-mini"}
    assert "- cast:" in next(c for c in shows if c["name"] == "show_cast")["system"]
    assert all(c["model"] == settings.DEFAULTS["chat"]["model"] for c in fake.calls if c["name"] == "chat")
    fake.calls.clear()
    generate.generate(a, cfg_for("chat.style=brainrot"))
    assert {c["model"] for c in fake.calls} == {settings.DEFAULTS["chat"]["model"]}  # else it follows the writer
    writer = next(c for c in fake.calls if c["name"] == "chat")
    assert "The joke of this video: a streamer who obeys their coach" in writer["system"]
    assert "Regulars - characters with memory" in writer["system"] and "hooks: hook" in writer["content"]
    assert "33 ammo" not in writer["content"]                                    # numeric hooks invite HUD-reading
    assert ">> " in "".join(c["content"] for c in fake.calls[1:])
    assert chat["engine"] == 2 and chat["plan"]["version"] == showrunner.PLAN_VERSION
    assert all(not k.startswith("_") for m in msgs for k in m)                   # internal markers stripped
    assert all(re.search(r"\bhe\b", m["text"]) is None for m in msgs)            # pronoun guard still on
    # punchlines answer their setup, 1-3 s later; answers land after what they answer
    by = {}
    for m in msgs:
        by.setdefault(m["user"], []).append(m["t"])
    punch = [m for m in msgs if m.get("tag") == "punchline" and m.get("reply_to")]
    assert punch
    gaps = []
    for m in punch:
        before = [t for t in by[m["reply_to"]] if t <= m["t"]]
        assert before
        gaps.append(m["t"] - max(before))
    gaps.sort()
    # 1-3 s, give or take the anti-flood spacing (a setup a guard dropped leaves an older target line)
    assert 1.0 <= gaps[len(gaps) // 2] <= 3.2 and sum(g <= 5 for g in gaps) >= 0.8 * len(gaps)
    for m in msgs:
        if m.get("reply_to"):
            assert m["text"].startswith(f"@{m['reply_to']} ")
    # the copypasta is posted, then pasted again by others
    cp = [m for m in msgs if m.get("tag") == "copypasta"]
    assert cp and cp[0]["kind"] == "ai" and any(m["kind"] == "spam" for m in cp)
    # nobody talks before arriving or after leaving
    pres = chat["plan"]["presence"]
    for m in msgs:
        if m["user"] in pres:
            t0, t1 = pres[m["user"]]
            assert m["t"] >= t0 - 0.01 and (t1 is None or m["t"] < t1 + 1.5), (m, pres[m["user"]])
    for u in chat["plan"]["entrances"]:
        first = min((m for m in msgs if m["user"] == u), key=lambda m: m["t"])
        assert first.get("tag") == "latecomer"
    tags = {m.get("tag") for m in msgs}
    assert {"first", "latecomer", "punchline", "copypasta", "vote"} <= tags
    assert json.loads(json.dumps(chat)) == chat                                  # chat.json stays plain JSON


def test_switches_turn_features_off(monkeypatch):
    fake = FakeModel()
    monkeypatch.setattr(openai_api, "chat_json", fake)
    chat = generate.generate(analysis(), cfg_for("chat.callbacks=false", "chat.arcs=false", "chat.events=none"))
    assert not chat["plan"]["cast"] and not chat["plan"]["bits"] and not chat["plan"]["lore"]
    assert not chat["plan"]["copypasta"]
    assert not {m.get("tag") for m in chat["messages"]} & {"first", "vote", "copypasta", "latecomer", "clip"}
    assert [c["name"] for c in fake.calls if c["name"].startswith("show")] == ["show"]  # no cast call
    assert "- bits:" not in fake.calls[0]["system"] and "- polls:" in fake.calls[0]["system"]


def test_events_setting_parsing():
    style = {"events": {"disable": ["mod"]}}
    assert generate.parse_events({"events": "all"}, style) == set(showrunner.EVENT_TYPES) - {"mod"}
    assert generate.parse_events({"events": "none"}, {}) == set()
    assert generate.parse_events({"events": "all,-clips"}, {}) == set(showrunner.EVENT_TYPES) - {"clips"}
    assert generate.parse_events({"events": "clips, agree, teleport"}, {}) == {"clips", "agree"}


def test_language_spanish_uses_its_own_lines(monkeypatch):
    def plan(names):
        p = default_plan(names)
        p["pools"] = {k: [f"es-{k}-{i}" for i in range(3)] for k in showrunner.POOL_KEYS}
        return p
    fake = FakeModel(plan)
    monkeypatch.setattr(openai_api, "chat_json", fake)
    chat = generate.generate(analysis(language="es"), cfg_for())
    assert chat["language"] == "es"
    show = next(c for c in fake.calls if c["name"] == "show")
    cast = next(c for c in fake.calls if c["name"] == "show_cast")
    assert "pools" in show["schema"]["properties"] and "Spanish" in show["system"] and "Spanish" in cast["system"]
    assert "pools" not in cast["schema"]["properties"]
    assert "LANGUAGE: write every message in Spanish" in next(c for c in fake.calls if c["name"] == "chat")["system"]
    free = [m["text"] for m in chat["messages"] if m["kind"] == "filler" and not m["text"].startswith("@")]
    english = set(settings.load_style("brainrot")["filler"]["any"]) - set(dynamics.UNIVERSAL["any"])
    assert free and not set(free) & english                                    # no English filler in a Spanish chat
    assert any(m["text"].startswith("he set it up") for m in chat["messages"])  # English pronoun regex not applied
    assert generate.resolve_language({"language": "auto"}, {}) == "en"
    assert generate.resolve_language({"language": "ja"}, {}) == "en"           # fonts can't draw it yet
    assert generate.resolve_language({"language": "pt-BR"}, {}) == "pt"


def test_safety_filter_runs_last(monkeypatch):
    monkeypatch.setattr(openai_api, "chat_json", FakeModel())
    from slopchat import safety
    seen = {}

    def fake_filter(messages, cfg):
        seen["n"] = len(messages)
        return [m for m in messages if "zinger" not in m["text"]], [m for m in messages if "zinger" in m["text"]]
    monkeypatch.setattr(safety, "filter_messages", fake_filter)
    chat = generate.generate(analysis(), cfg_for())
    assert seen["n"] > len(chat["messages"]) and not any("zinger" in m["text"] for m in chat["messages"])
    assert chat["safety"]["dropped"] > 0


def test_regenerate_window_keeps_memory(monkeypatch):
    fake = FakeModel()
    monkeypatch.setattr(openai_api, "chat_json", fake)
    a = analysis()
    cfg = cfg_for()
    chat = generate.generate(a, cfg)
    n_show = sum(c["name"].startswith("show") for c in fake.calls)
    n_before = len(fake.calls)
    new = generate.regenerate_window(a, cfg, chat, 60.0, 100.0, seed=9)
    assert sum(c["name"].startswith("show") for c in fake.calls) == n_show       # the stored plan is reused
    assert new["plan"] == chat["plan"]
    crowd = {u["name"] for u in chat["crowd"]}
    assert {m["user"] for m in new["messages"]} <= crowd                         # no new names: the editor can save it
    outside = lambda c: [m for m in c["messages"] if not 60 <= m["t"] < 100]  # noqa: E731
    assert outside(new) == outside(chat)
    window_prompts = [c["content"] for c in fake.calls[n_before:] if c["name"] == "chat"]
    assert window_prompts and all("moment " in w for w in window_prompts)
    assert any("CHAT MEMORY" in w for w in window_prompts)                       # the redo remembers the lore


# ---------- guards ----------

def test_cap_repeats_new_guards():
    msgs = [{"t": i * 3.0, "user": f"u{i}", "text": f"{w} arc", "kind": "ai"}
            for i, w in enumerate(["hill", "gas", "rope", "tree", "boat", "ramp", "roof", "dock"])]
    msgs += [{"t": 30 + i * 3.0, "user": f"h{i}", "text": f"{20 + i} ammo left", "kind": "ai"} for i in range(8)]
    msgs += [{"t": 60 + i * 3.0, "user": f"k{i}", "text": "respectfully no", "kind": "ai", "_keep": True}
             for i in range(4)]
    msgs += [{"t": 100 + i, "user": f"z{i}", "text": f"fresh unique thought {i} here", "kind": "ai"} for i in range(60)]
    out = generate.cap_repeats(msgs, {"slang": []})
    texts = [m["text"] for m in out]
    assert sum(t.endswith(" arc") for t in texts) < 8
    assert sum("ammo" in t for t in texts) < 8
    assert texts.count("respectfully no") == 4                                    # planned repeats survive


def test_catchphrases_are_rationed():
    plan = {"cast": [{"user": "a", "catchphrase": "respectfully no"}]}
    msgs = [{"t": i * 10.0, "user": "a" if i < 5 else "b", "text": "respectfully no lol", "kind": "ai"} for i in range(8)]
    out = generate.cap_catchphrases(msgs, plan)
    assert [m["user"] for m in out] == ["a", "a", "a", "b"] and all(m["_keep"] for m in out)


def test_crude_slang_never_reaches_chat():
    assert generate.crude("bro is about to rawdog that path") and generate.crude("GYATT") and generate.crude("so zesty")
    assert generate.crude("raw dogging the storm") and generate.crude("deez nuts") and generate.crude("sussy baka")
    assert not generate.crude("that rifle just applied for unemployment") and not generate.crude("goofy aim")
    assert not generate.crude("the goons at the gas station") and not generate.crude("edging closer to zone")
    # one word list: the engine guard is the safety module's sexual + innuendo lists, at every level
    from slopchat import safety
    assert not hasattr(generate, "_CRUDE")
    for line in ("rawdog", "gyatt", "smash or pass"):
        assert generate.crude(line) and safety.check_text(line, "strict") is not None


def test_crude_lines_are_dropped_at_standard(monkeypatch):
    def writer(model, system, content, name, schema, temperature=None, ledger=None):
        if name.startswith("show"):
            return {}
        ids = [int(x) for x in re.findall(r"moment (\d+) at", content)]
        return {"bursts": [{"moment": i, "messages": [
            {"user": "", "text": "gyatt that was clean", "about": "screen", "reply_to": "", "tag": ""},
            {"user": "", "text": f"clean line {i}", "about": "screen", "reply_to": "", "tag": ""}]} for i in ids]}
    monkeypatch.setattr(openai_api, "chat_json", writer)
    chat = generate.generate(analysis(n=12), cfg_for("chat.safety=standard"))
    texts = [m["text"] for m in chat["messages"] if m["kind"] == "ai"]
    assert texts and not any("gyatt" in t for t in texts)


@pytest.mark.parametrize("raw,want", [
    ("never heard of her", "never heard of them"), ("get her approval? yes", "get their approval? yes"),
    ("HER AIM IS CRAZY", "THEIR AIM IS CRAZY"), ("tell her to heal", "tell them to heal"), ("Her rifle", "Their rifle"),
    ("bro is not her", "bro is NOT HIM"), ("yes ma'am", "yes chief"), ("YES SIR", "YES CHIEF"),
    ("the sirens are loud", "the sirens are loud"),
])
def test_neutralize_her(raw, want):
    assert generate.neutralize(raw) == want


def test_quirks_follow_the_crowd():
    rng = random.Random(4)
    crowd = [{"name": f"c{i}", "role": "viewer", "weight": 0.5} for i in range(200)]
    q = generate.assign_quirks(crowd, {"cast": []}, rng, settings.load_style("cynical"))
    assert q and "caps" not in q.values()                                         # deadpan chat never shouts
    assert generate.apply_quirk("Nice SHOT", "lower", rng) == "nice shot"
    assert generate.apply_quirk("ok, fine.", "nopunct", rng) == "ok fine"
    assert generate.apply_quirk("w", "caps", rng) == "W"
    sig = generate.style_emoji(settings.load_style("devotional"))
    assert "🙏" in sig and "☕" not in sig


def test_settings_answers_stay_on_topic():
    rng = random.Random(1)
    answers = ["sens: yes", "the song is silence", "mods?"]
    assert all(dynamics.answer_for("what song is this", answers, rng) != "sens: yes" for _ in range(50))
    assert {dynamics.answer_for("sens??", answers, rng) for _ in range(80)} == {"sens: yes", "mods?"}


@pytest.mark.parametrize("name", [p.stem for p in settings.STYLES_DIR.glob("*.json")])
def test_every_crowd_has_v2_blocks(name):
    s = settings.load_style(name)
    ev = s.get("events") or {}
    for key in ("flavor", "first", "latecomer", "leave", "newcomer", "clip", "agree", "votes", "mod", "backseat"):
        assert ev.get(key), f"{name} events.{key}"
    assert all("{t}" in x for x in ev["clip"])
    assert s.get("examples") and all(len(x) < 90 for x in s["examples"])
    assert s.get("short_examples") and all(generate.n_words(x) <= 5 for x in s["short_examples"])  # the real shape
    chat = s.get("defaults", {}).get("chat", {})
    assert chat.get("audience") in generate.AUDIENCE and 0 <= chat.get("regulars", -1) <= 1
    for line in [*s["examples"], *s["short_examples"], *ev["first"], *ev["latecomer"], *ev["leave"], *ev["newcomer"],
                 *ev["agree"], *ev["mod"]]:
        assert not re.search(r"\b(he|she|him|her|his)\b", line, re.I), (name, line)
        assert not generate.crude(line)


# ---------- v2b: planned beats belong to their chatter, lines keep their shape, chatters keep their habits ----------

class MisassigningModel(FakeModel):
    """Writes every planned beat under the WRONG chatter, and forgets the beat number on every other one (the
    catchphrase / bet words are still in the line, the way nano writes them)."""

    def __call__(self, model, system, content, name, schema, temperature=None, ledger=None):
        self.calls.append({"model": model, "name": name, "system": system, "content": content, "schema": schema})
        if name.startswith("show"):
            names = re.findall(r"^(\S+) - ", content, re.M)
            return self.plan(names) if self.plan else default_plan(names)
        users = re.findall(r"^(\S+) - ", system, re.M)
        out = []
        for blk in re.split(r"\nmoment ", content)[1:]:
            i = int(blk.split()[0])
            msgs = []
            for k, line in enumerate(re.findall(r"  >> \[\d+\] ([^\n]*)", blk), 1):
                named = next((u for u in users if line.startswith(u)), None)
                wrong = next(u for u in users if u != named)
                said = re.search(r'"([^"]+)"', line)
                text = said.group(1) if said else f"planned beat {i}"
                msgs.append({"user": wrong, "beat": k if k % 2 else 0, "shape": "short", "text": text,
                             "about": "screen", "reply_to": "", "tag": ""})
            msgs.append({"user": users[i % len(users)], "beat": 0, "shape": "tiny", "text": f"free {i}",
                         "about": "screen", "reply_to": "", "tag": ""})
            out.append({"moment": i, "messages": msgs})
        return {"bursts": out}


def test_planned_beats_land_under_the_planned_chatter(monkeypatch):
    fake = MisassigningModel()
    monkeypatch.setattr(openai_api, "chat_json", fake)
    cfg = cfg_for("chat.style=brainrot", "chat.regulars=1", "chat.humor=1")
    cfg["_stats"] = {}
    chat = generate.generate(analysis(n=60), cfg)
    cast = {x["user"]: x for x in chat["plan"]["cast"]}
    ai = [m for m in chat["messages"] if m["kind"] == "ai"]
    checked = 0
    for u, x in cast.items():
        cp = x["catchphrase"].lower()
        for m in ai:
            if cp and cp in m["text"].lower() and m.get("reply_to") != u:
                assert m["user"] == u, (u, m)                      # a catchphrase is always its owner's
                checked += 1
        b = x.get("bet")
        if b:
            for m in ai:
                if b["text"].lower() in m["text"].lower() and abs(m["t"] - b["t"]) < 15:
                    assert m["user"] == u, (u, m)                  # the bet is typed by the bettor
                    checked += 1
    assert checked >= 3 and cfg["_stats"]["bound"] >= 3


def test_bind_beats_roles():
    metas = [{"kind": "roast", "owner": "bob"}, {"kind": "thread", "owner": "amy", "pal": "cat"},
             {"kind": "answer_to", "owner": None, "target": "late"}, {"kind": "catchphrase", "owner": "dee",
                                                                       "phrase": "respectfully no"},
             {"kind": "bet", "owner": "eve", "text": "top 10 easy screenshot this"}]
    msgs = [{"user": "x", "beat": 1, "text": "where is the top 10 now"}, {"user": "bob", "beat": 1, "text": "ok fair"},
            {"user": "y", "beat": 2, "text": "a"}, {"user": "z", "beat": 2, "text": "b"}, {"user": "q", "beat": 2, "text": "c"},
            {"user": "late", "beat": 3, "text": "you missed the tree"},
            {"user": "w", "beat": 0, "text": "respectfully no, that was bad"},       # number forgotten: found by phrase
            {"user": "v", "beat": 0, "text": "top 10 easy, screenshot it"}]          # ...and by the bet's words
    b = generate.bind_beats(msgs, metas)
    assert {k: b[0][k] for k in ("user", "reply_to", "avoid")} == {"user": None, "reply_to": "bob", "avoid": "bob"}
    assert b[1]["user"] == "bob" and b[0]["kind"] == b[1]["kind"] == "roast"                      # roast, then cope
    assert [b[j]["user"] for j in (2, 3, 4)] == ["amy", "cat", "amy"] and b[3]["reply_to"] == "amy"
    assert b[5]["avoid"] == "late" and b[5]["reply_to"] == "late"
    assert b[6]["user"] == "dee" and b[7]["user"] == "eve"
    assert generate.bind_beats([{"user": "a", "beat": 9, "text": "x"}], metas[:1]) == {}         # bad numbers ignored


def test_length_guard_keeps_the_punchline():
    assert generate.shorten("full health, shield 50, 47 seconds. commit or crumble", 5) == "commit or crumble"
    assert generate.shorten("75? 800? bro is him 😭 they're looting like a speedrun chest arc #4", 8) == \
        "they're looting like a speedrun chest arc #4"
    assert generate.shorten("one long clause with no place to cut it at all whatsoever", 5) is None
    assert generate.fit_length("nah 💀", "tiny", None) == "nah 💀"
    assert generate.fit_length("this is a sentence of nine words right here ok", "tiny", None) is None
    planned = "this is a planned beat of quite a lot of words that must survive"
    assert generate.fit_length(planned, "short", None, keep=True) == planned                # beats are never dropped
    assert generate.fit_length("five words is fine here", "longer", "terse") == "five words is fine here"
    assert generate.fit_length("wordy chatters get room for a full sentence here", "short", "wordy")
    assert generate.n_words("@someone_2009 hi there") == 2                                 # the @name isn't a word


def test_shape_plans_match_the_mix_over_a_video():
    mix = {"tiny": 0.45, "short": 0.30, "long": 0.13, "reply": 0.12}
    rng = random.Random(1)
    old = [generate.shape_plan(3, mix, rng) for _ in range(100)]
    carry: dict = {}
    new = [generate.shape_plan(3, mix, rng, carry) for _ in range(100)]
    share = lambda plans: sum(p["long"] for p in plans) / (3 * len(plans))  # noqa: E731
    assert share(old) > 0.3 and abs(share(new) - 0.13) < 0.02    # rounding no longer puts a long line everywhere
    assert all(sum(p.values()) == 3 for p in new)
    peak, lull = generate.moment_mix(mix, 10), generate.moment_mix(mix, 0)
    assert peak["tiny"] > mix["tiny"] > lull["tiny"] and peak["long"] < mix["long"] < lull["long"]
    assert abs(sum(peak.values()) - 1) < 1e-9


def test_quirk_profiles_are_strong_and_old_plans_still_work():
    rng = random.Random(3)
    crowd = [{"name": f"c{i}", "role": "viewer", "weight": 1 / (1 + i)} for i in range(40)]
    q = generate.assign_quirks(crowd, {"cast": []}, rng, settings.load_style("brainrot"))
    assert all(f"c{i}" in q for i in range(18))                          # everyone the writer sees by name
    assert any("|" in v for v in q.values()) and any("terse" in v for v in q.values())
    assert generate.apply_quirk("nice SHOT 🔥 lol", "lower|noemoji", rng) == "nice shot lol"
    assert generate.apply_quirk("💀", "noemoji", rng) == "💀"                # never empties a line
    assert generate.quirk_note("lower|sig:💀|terse") == "types all lowercase, ends every line with 💀, only ever types 1-4 words"
    assert generate.apply_quirk("Nice SHOT", "lower", rng) == "nice shot"    # a stored v2 plan's single quirk
    assert generate.length_habit("caps") is None and generate.length_habit("lower|terse") == "terse"


def test_caption_lines_are_dropped(monkeypatch):
    def writer(model, system, content, name, schema, temperature=None, ledger=None):
        if name.startswith("show"):
            return {}
        ids = [int(x) for x in re.findall(r"moment (\d+) at", content)]
        return {"bursts": [{"moment": i, "messages": [
            {"user": "", "beat": 0, "shape": "tiny", "text": f"shiny thing {i}", "about": "screen", "reply_to": "", "tag": ""},
            {"user": "", "beat": 0, "shape": "short", "text": f"bro said trust me 💀 {i}", "about": "screen",
             "reply_to": "", "tag": ""}]} for i in ids]}
    monkeypatch.setattr(openai_api, "chat_json", writer)
    a = analysis(n=30)
    for m in a["moments"]:
        m["hooks"] = ["shiny thing"]
    cfg = cfg_for()
    cfg["_stats"] = {}
    chat = generate.generate(a, cfg)
    texts = [m["text"] for m in chat["messages"] if m["kind"] == "ai"]
    assert cfg["_stats"]["captions"] > 0 and sum(t.startswith("shiny thing") for t in texts) < 30
    assert sum("trust me" in t for t in texts) >= 20                       # reactions stay (the repeat guard trims a few)


def test_wholesome_peaks_get_bigger_bursts():
    st = settings.load_style("wholesome")
    old = {**st, "burst": {"base": 1.0, "per_hype": 0.45, "max": 10}}      # v2's flat curve
    ratio = lambda s: generate.burst_size({"hype": 9}, s, 1.0) / generate.burst_size({"hype": 2}, s, 1.0)  # noqa: E731
    assert ratio(st) >= 4.5 > ratio(old) and generate.burst_size({"hype": 10}, st, 1.0) >= 10  # peaks stand out
    assert {"hype", "fail", "funny", "tense"} <= set(st["spam"])             # every big moment gets a wave, warmly



# ---------- wordiness and names ----------

def test_wordiness_dial():
    assert generate.shape_ranges(0) == {"tiny": (1, 3), "short": (4, 7), "long": (8, 14), "reply": (3, 8)}
    assert generate.shape_ranges(1) == {"tiny": (1, 3), "short": (4, 9), "long": (9, 18), "reply": (4, 12)}
    assert generate.shape_caps(0) == generate.SHAPE_CAP and generate.shape_caps(1)["longer"] == 19
    mix = settings.load_style("brainrot")["shape_mix"]
    terse, default, roomy = (generate.wordy_mix(mix, w) for w in (0, 0.25, 1))
    assert terse == pytest.approx(mix) and roomy["tiny"] < default["tiny"] < terse["tiny"]
    assert roomy["long"] > default["long"] > terse["long"] and abs(sum(default.values()) - 1) < 1e-9
    assert generate.wordiness({}) == 0.25 and generate.wordiness({"wordiness": 7}) == 1.0
    assert generate.wordiness({"wordiness": "x"}) == 0.25
    # per-crowd defaults: deadpan needs a setup, callouts are short
    assert settings.load(sets=["chat.style=cynical"], cwd_config=False)["chat"]["wordiness"] == 0.35
    assert settings.load(sets=["chat.style=backseat"], cwd_config=False)["chat"]["wordiness"] == 0.2
    assert settings.load(sets=["chat.style=brainrot", "chat.wordiness=0.9"], cwd_config=False)["chat"]["wordiness"] == 0.9


def test_wordiness_reaches_the_writer(monkeypatch):
    def run(w):
        fake = FakeModel()
        monkeypatch.setattr(openai_api, "chat_json", fake)
        generate.generate(analysis(), cfg_for(f"chat.wordiness={w}"))
        chunk = next(c for c in fake.calls if c["name"] == "chat")
        return chunk["system"], "".join(c["content"] for c in fake.calls if c["name"] == "chat")
    s0, c0 = run(0)
    s1, c1 = run(1)
    assert "median line is about 20 characters" in s0 and "longer = 8-14 words" in s0
    assert "median line is about 40 characters" in s1 and "longer = 9-18 words" in s1
    assert "longer (9-18 words" in c1 and c1.count("tiny (") < c0.count("tiny (")   # fewer tiny lines asked for


def test_eval_mix_follows_the_dial():
    from slopchat import evaluate
    msgs = [{"t": i * 2.0, "user": f"u{i}", "text": "one two three four five six seven eight nine ten", "kind": "ai"}
            for i in range(40)]
    plain = evaluate.score({"duration": 90, "style": "brainrot", "messages": msgs})
    roomy = evaluate.score({"duration": 90, "style": "brainrot", "messages": msgs, "settings": {"wordiness": 1}})
    assert roomy["shape.mix_tvd"] < plain["shape.mix_tvd"]   # long lines are what a roomy chat asked for


def _named_plan(names):
    p = default_plan(names)
    p["others"] = [{"name": "Stephanie", "role": "the coach"}]
    p["bits"][0]["beats"][0]["do"] = "count how often Stephanie says forward"
    return p


class NamingModel(FakeModel):
    def __call__(self, model, system, content, name, schema, temperature=None, ledger=None):
        out = super().__call__(model, system, content, name, schema, temperature, ledger)
        if name == "chat":
            for b in out["bursts"]:
                b["messages"].append({"user": "", "beat": 0, "shape": "short", "text": f"STEPHANIE said go {b['moment']}",
                                      "about": "speech", "reply_to": "", "tag": ""})
                b["messages"].append({"user": "", "beat": 0, "shape": "short", "about": "speech", "reply_to": "",
                                      "text": f"stephanie's plan again {b['moment']}", "tag": ""})
        return out


def test_names_creator_only_keeps_other_people_out(monkeypatch):
    a = analysis(transcript=[{"start": 9.0, "end": 11.0, "text": "should I go left, Stephanie?"},
                             {"start": 30.5, "end": 32.0, "text": "I got them, Stephanie."}])
    fake = NamingModel(_named_plan)
    monkeypatch.setattr(openai_api, "chat_json", fake)
    chat = generate.generate(a, cfg_for("chat.names=creator_only"))
    show = next(c for c in fake.calls if c["name"] == "show")
    assert "others" in show["schema"]["properties"] and "- others:" in show["system"]
    writer = [c for c in fake.calls if c["name"] == "chat"]
    assert writer and not any("stephanie" in (c["content"] + c["system"]).lower().replace("never name", "") for c in writer)
    assert "Never name anyone but the streamer" in writer[0]["system"]
    ai = [m["text"] for m in chat["messages"] if m["kind"] == "ai"]
    assert ai and not any("stephanie" in t.lower() for t in ai)
    assert any(t.startswith("THE COACH said go") for t in ai) and any("the coach's plan" in t for t in ai)
    assert "stephanie" not in json.dumps(chat["plan"]).lower().replace('"name": "stephanie"', "")
    # default: anyone may be named, and the showrunner isn't asked for roles
    fake = NamingModel(_named_plan)
    monkeypatch.setattr(openai_api, "chat_json", fake)
    chat = generate.generate(a, cfg_for())
    assert "others" not in next(c for c in fake.calls if c["name"] == "show")["schema"]["properties"]
    assert any("stephanie" in m["text"].lower() for m in chat["messages"] if m["kind"] == "ai")


def test_name_scrubber_edges():
    scrub = generate.name_scrubber([{"name": "Stephanie", "role": "the coach"}, {"name": "Matt", "role": "their duo"}])
    assert scrub("Stephanie, I got them") == "The coach, I got them"
    assert scrub("ok matt is cooking. Matt's aim tho") == "ok their duo is cooking. Their duo's aim tho"
    assert scrub("stephanies and mattress") == "stephanies and mattress"          # whole names only
    assert scrub("@Stephanie_fan hi") == "@Stephanie_fan hi"                      # usernames are left alone
    assert generate.name_scrubber([])("Stephanie") == "Stephanie"
    assert showrunner.clean_others([{"name": "Chat", "role": "x"}, {"name": "Bob", "role": "Bob the builder"}], []) == \
        [{"name": "Bob", "role": "their teammate"}]                               # no names in roles, no "chat"


# ---------- the plan never comes back silently empty; bets and bits keep their order ----------

def _story_analysis(n=75):
    a = analysis(n=n)
    a["story"] = {"summary": "x", "peaks": [18.0, 146.0],
                  "motifs": [{"label": "the coach obeyed", "times": [10.0, 90.0, 210.0], "note": "chat counts every order"}],
                  "callbacks": [{"t": 18.0, "hook": "the tree double"}, {"t": 146.0, "hook": "the 1200 xp shield"}]}
    return a


def test_fix_indices_reads_seconds_and_keeps_indices():
    ms = analysis(n=75)["moments"]                                 # t = 2, 6, 10 ... 298
    part = {"lore": [{"m": 146, "tag": "a"}, {"m": 18, "tag": "b"}],
            "bits": [{"name": "x", "beats": [{"m": 130, "do": "a"}, {"m": 266, "do": "b"}]}],
            "polls": [{"m": 102, "ask": "q", "resolve": 174, "outcome": "o"}]}
    assert showrunner.fix_indices(part, ms) == 6                   # most refs are past index 74: all are seconds
    assert [x["m"] for x in part["lore"]] == [36, 4] and [b["m"] for b in part["bits"][0]["beats"]] == [32, 66]
    assert (part["polls"][0]["m"], part["polls"][0]["resolve"]) == (25, 43)
    keep = {"lore": [{"m": 3, "tag": "a"}, {"m": 40, "tag": "b"}, {"m": 75, "tag": "c"}, {"m": 74, "tag": "d"}]}
    assert showrunner.fix_indices(keep, ms) == 1 and [x["m"] for x in keep["lore"]] == [3, 40, 74, 74]  # off-by-one


class PlanModel(FakeModel):
    """The showrunner answers with `show` replies in turn (an Exception raises); the rest is FakeModel."""

    def __init__(self, shows):
        super().__init__()
        self.shows = list(shows)

    def __call__(self, model, system, content, name, schema, temperature=None, ledger=None):
        if name == "show":
            self.calls.append({"name": name, "system": system})
            r = self.shows.pop(0) if self.shows else {}
            if isinstance(r, Exception):
                raise r
            return r
        return super().__call__(model, system, content, name, schema, temperature, ledger)


def test_plan_in_seconds_is_recovered(monkeypatch):
    seconds = {"premise": "p", "nicknames": [], "lore": [{"m": 18, "tag": "a"}, {"m": 146, "tag": "b"}],
               "bits": [{"name": "bit", "beats": [{"m": 50, "do": "setup"}, {"m": 130, "do": "again"},
                                                  {"m": 250, "do": "payoff"}]}],
               "copypasta": {"m": 98, "text": "copy", "mutations": []}, "polls": []}
    fake = PlanModel([seconds])
    monkeypatch.setattr(openai_api, "chat_json", fake)
    chat = generate.generate(_story_analysis(), cfg_for())
    plan = chat["plan"]
    assert plan["status"] == "ok" and len(plan["bits"]) == 1 and len(plan["lore"]) == 2
    assert [b["t"] for b in plan["bits"][0]["beats"]] == [50.0, 130.0, 250.0]
    assert sum(c["name"] == "show" for c in fake.calls) == 1        # no retry needed
    assert "INDEX" in next(c for c in fake.calls if c["name"] == "show")["system"]


def test_plan_retries_then_repairs_then_falls_back_loudly(monkeypatch, capsys):
    monkeypatch.setattr(showrunner.time, "sleep", lambda s: None)
    empty = {"premise": "p", "nicknames": [], "lore": [{"m": 900, "tag": "x"}], "bits": [], "polls": []}
    fake = PlanModel([empty, empty])
    monkeypatch.setattr(openai_api, "chat_json", fake)
    plan = generate.generate(_story_analysis(), cfg_for())["plan"]
    assert sum(c["name"] == "show" for c in fake.calls) == 2         # one retry, with the index reminder
    assert "IMPORTANT" in [c for c in fake.calls if c["name"] == "show"][1]["system"]
    assert plan["status"] == "repaired" and plan["bits"] and plan["lore"]   # rebuilt from the story for free
    assert plan["bits"][0]["bit"] == "the coach obeyed" and len(plan["bits"][0]["beats"]) == 3
    # no story to repair from, and the call keeps failing: a fallback, said out loud and recorded in the plan
    fake = PlanModel([RuntimeError("OpenAI timeout"), RuntimeError("OpenAI timeout")])
    monkeypatch.setattr(openai_api, "chat_json", fake)
    plan = generate.generate(analysis(), cfg_for())["plan"]
    assert plan["status"] == "fallback" and any("timeout" in x for x in plan["issues"])
    assert "ERROR: showrunner plan FALLBACK" in capsys.readouterr().err
    # a healthy plan says so
    monkeypatch.setattr(openai_api, "chat_json", FakeModel())
    assert generate.generate(analysis(), cfg_for())["plan"]["status"] == "ok"


def test_bit_beats_keep_setup_before_payoff():
    a = analysis()
    ms = [dict(m) for m in a["moments"]]
    showrunner.attach_speech(a, ms)
    crowd = generate.build_crowd(settings.load_style("brainrot"), 30, random.Random(1))
    raw = {"bits": [{"name": "numbered", "beats": [{"m": 30, "do": "#1 setup"}, {"m": 40, "do": "#2 escalate"},
                                                   {"m": 10, "do": "#3 payoff"}]}]}
    plan = showrunner.normalize_plan(raw, ms, crowd, showrunner.sizes(3, 0.6, 0.5, 30))
    beats = plan["bits"][0]["beats"]
    assert [b["do"] for b in beats] == ["#1 setup", "#2 escalate"]          # the beat that would run first is dropped
    assert all(x["t"] < y["t"] for x, y in zip(beats, beats[1:]))


def _bet_plan(ms, crowd, bet_m, resolve):
    names = [u["name"] for u in crowd]
    p = showrunner.normalize_plan({"cast": [{"user": names[0], "stance": "doubter", "catchphrase": "", "pal": "",
                                             "pal_type": "rival", "bet": {"m": bet_m, "text": "no shot", "resolve": resolve,
                                                                          "right": False}, "turn": {"m": -1, "to": ""}}]},
                                  ms, crowd, showrunner.sizes(3, 0.6, 0.5, 30))
    p["presence"], p["entrances"], p["exits"] = {}, [], []
    return p, names[0]


def test_bets_are_voiced_well_before_they_settle():
    a = analysis()
    ms = [dict(m) for m in a["moments"]]
    crowd = generate.build_crowd(settings.load_style("brainrot"), 30, random.Random(1))
    cfg = cfg_for()
    style = settings.load_style("brainrot")
    # 1) placed 1 moment (4 s) before it settles: moved 20+ s earlier, the plan says so, the payoff follows it
    plan, u = _bet_plan(ms, crowd, 20, 21)
    showrunner.directives(ms, plan, style, cfg, random.Random(3), budget=40)
    bet_i = next(i for i, m in enumerate(ms) for d in m["_dirs"] if d.startswith(f"{u} bets"))
    pay_i = next(i for i, m in enumerate(ms) for d in m["_dirs"] if d.startswith(f"{u}'s bet"))
    assert ms[pay_i]["t"] - ms[bet_i]["t"] >= showrunner.BET_LEAD_S and plan["cast"][0]["bet"]["m"] == bet_i
    # 2) the bettor only arrives after the outcome: no bet, no payoff, and chat memory never mentions it
    plan, u = _bet_plan(ms, crowd, 5, 12)
    plan["presence"] = {u: [ms[30]["t"], None]}
    showrunner.directives(ms, plan, style, cfg, random.Random(3), budget=40)
    assert not any(u in d for m in ms for d in m["_dirs"])
    assert u not in " ".join(showrunner.memory(plan, ms[40]["t"], set(), cfg["_scheduled"]))
    assert plan["cast"][0]["bet"] is None                                  # ...and the plan no longer lists it
    # 3) a payoff the budget kept without its bet is dropped
    plan, u = _bet_plan(ms, crowd, 5, 30)
    ms[5]["_x"] = 1
    showrunner.directives(ms, plan, style, cfg, random.Random(3), budget=1)   # room for one beat only
    kinds = [b["kind"] for m in ms for b in m["_beats"]]
    assert kinds.count("payoff") + kinds.count("roast") <= kinds.count("bet")


def test_payoff_lines_need_a_voiced_bet(monkeypatch):
    class NoBetLine(FakeModel):  # writes every beat except the bet itself
        def __call__(self, model, system, content, name, schema, temperature=None, ledger=None):
            out = super().__call__(model, system, content, name, schema, temperature, ledger)
            if name == "chat":
                for blk, b in zip(re.split(r"\nmoment ", content)[1:], out["bursts"]):
                    for k, line in enumerate(re.findall(r"  >> \[\d+\] ([^\n]*)", blk), 1):
                        if " bets, typed their way" not in line:
                            b["messages"].append({"user": "", "beat": k, "shape": "short", "text": f"beat {line[:30]}",
                                                  "about": "screen", "reply_to": "", "tag": "callback"})
            return out
    monkeypatch.setattr(openai_api, "chat_json", NoBetLine())
    chat = generate.generate(analysis(n=60), cfg_for("chat.humor=1", "chat.regulars=1"))
    assert not any("'s bet from" in m["text"] for m in chat["messages"])


@pytest.mark.parametrize("raw,want", [
    ("he skips boss and pivots", "they skip boss and pivot"), ("They skip boss and pivots", "They skip boss and pivot"),
    ("He aims, waits and peeks", "They aim, wait and peek"), ("he misses and dies 💀", "they miss and die 💀"),
    ("they hold the hill and waits", "they hold the hill and wait"),
    ("he picks up loot and crates", "they pick up loot and crates"),           # a plural noun stays
])
def test_coordinated_verbs_agree(raw, want):
    assert generate.neutralize(raw) == want


@pytest.mark.parametrize("raw", ["he skips boss and pivots", "He aims, waits and peeks", "he misses and dies"])
def test_bro_keeps_singular_verbs(raw):
    out = generate.neutralize(raw, "bro")
    assert out.lower().startswith("bro") and out.split()[-1].rstrip("💀 ").endswith("s")


def test_crowd_marks_drive_bys_and_regulars(monkeypatch):
    monkeypatch.setattr(openai_api, "chat_json", FakeModel())
    chat = generate.generate(analysis(n=60), cfg_for("chat.audience=huge", "chat.regulars=0.3"))
    crowd = chat["crowd"]
    room = [u for u in crowd if not u.get("drive_by") and u["role"] != "real"]
    assert any(u.get("drive_by") for u in crowd) and len(room) == generate.audience(chat["settings"])["crowd"]
    assert {u["name"] for u in crowd if u.get("regular")} == {x["user"] for x in chat["plan"]["cast"]}
    assert all(u.get("weight") == 0 for u in crowd if u.get("drive_by"))


def test_planned_beats_skip_the_terse_cut(monkeypatch):
    class Wordy(MisassigningModel):  # the bet comes back as a full sentence
        def __call__(self, model, system, content, name, schema, temperature=None, ledger=None):
            out = super().__call__(model, system, content, name, schema, temperature, ledger)
            for b in out.get("bursts", []):
                for msg in b["messages"]:
                    if msg["text"] == "no shot they hit this":
                        msg["text"] = "no shot they hit this, screenshot it, i will be right again"
            return out
    monkeypatch.setattr(openai_api, "chat_json", Wordy())
    a, cfg = analysis(n=60), cfg_for("chat.regulars=1", "chat.humor=1")
    first = generate.generate(a, cfg)
    bettor = next((x["user"] for x in first["plan"]["cast"] if x.get("bet") and x["bet"]["text"] == "no shot they hit this"),
                  None)
    assert bettor
    plan = json.loads(json.dumps(first["plan"]))
    plan["quirks"][bettor] = "terse"                                     # a one-word chatter...
    chat = generate.generate(a, cfg, crowd=first["crowd"], plan=plan, seed=first["seed"])
    line = [m for m in chat["messages"] if m["user"] == bettor and "screenshot" in m["text"]]
    assert line and generate.n_words(line[0]["text"]) > generate.TERSE_WORDS + 1   # ...still says the whole bet


def test_ai_moderation_keeps_game_talk_unless_strict(monkeypatch):
    """OpenAI moderation flags gaming lines as violence-only; the engine keeps those (unless the crowd is strict) and
    still drops anything flagged for anything else."""
    monkeypatch.setattr(openai_api, "chat_json", FakeModel())
    game = {"flagged": True, "categories": {"violence": True}, "category_scores": {"violence": 0.4}}
    threat = {"flagged": True, "categories": {"violence": True, "harassment/threatening": True},
              "category_scores": {"violence": 0.9, "harassment/threatening": 0.8}}
    calls = {"n": 0}

    def fake_results(texts, budget_s=None):  # alternate: game talk, real threat, game talk, ...
        out = []
        for _ in texts:
            out.append(game if calls["n"] % 2 == 0 else threat)
            calls["n"] += 1
        return out
    monkeypatch.setattr(openai_api, "moderation_results", fake_results)
    ai_count = lambda chat: sum(1 for m in chat["messages"] if m["kind"] == "ai")
    base = ai_count(generate.generate(analysis(), cfg_for()))
    calls["n"] = 0
    std = ai_count(generate.generate(analysis(), cfg_for("chat.moderate=true")))
    calls["n"] = 0
    strict = ai_count(generate.generate(analysis(), cfg_for("chat.moderate=true", "chat.safety=strict")))
    assert 0 < std < base          # the "threat" half went, the game-talk half stayed
    assert strict < std            # strict drops every flagged line


# ---------- what Make shows: the bets' outcomes, the story, the live peek ----------

class BeatWriter(FakeModel):
    """Writes every planned >> beat as its own line with its number, as a good writer does."""

    def __call__(self, model, system, content, name, schema, temperature=None, ledger=None):
        out = super().__call__(model, system, content, name, schema, temperature, ledger)
        if name == "chat":
            for blk, b in zip(re.split(r"\nmoment ", content)[1:], out["bursts"]):
                i = int(blk.split(" ", 1)[0])
                for k, line in enumerate(re.findall(r"  >> \[\d+\] ([^\n]*)", blk), 1):
                    said = re.search(r'"([^"]+)"', line)  # a bet line types the bet; every line is its own words
                    b["messages"].append({"user": "", "beat": k, "shape": "short",
                                          "text": f"{said.group(1) if said and ' bets,' in line else 'yo'} q{i}x{k}",
                                          "about": "screen", "reply_to": "",
                                          "tag": "prediction" if " bets," in line else "callback"})
        return out


def test_bets_store_their_outcome_and_when_they_land(monkeypatch):
    monkeypatch.setattr(openai_api, "chat_json", BeatWriter())
    chat = generate.generate(analysis(n=60), cfg_for("chat.humor=1", "chat.regulars=1"))
    bets = {x["user"]: x["bet"] for x in chat["plan"]["cast"] if x.get("bet")}
    assert bets
    lines = {(m["user"], round(m["t"], 2)) for m in chat["messages"]}
    for u, b in bets.items():
        assert b["outcome"] in showrunner.OUTCOMES and b["outcome"] == showrunner.bet_outcome(b)
        assert b["said_t"] is None or (u, b["said_t"]) in lines                 # the bettor's own line, when it lands
        if b["settled_t"] is not None:
            assert b["said_t"] is not None and b["settled_t"] > b["said_t"]     # a payoff never comes before its bet
    doubter = chat["plan"]["cast"][0]
    assert doubter["bet"]["outcome"] == "busted" and doubter["bet"]["said_t"] is not None
    assert doubter["bet"]["settled_t"] is not None                              # the roast landed
    believer = chat["plan"]["cast"][1]
    assert believer["bet"] is None or believer["bet"]["outcome"] == "never_settled"
    assert all(not k.startswith("_") for m in chat["messages"] for k in m)


def test_settle_bets_outcomes_and_redo_windows():
    bet = lambda **kw: {"m": 2, "t": 10.0, "text": "x", "resolve": 9, "resolve_t": 50.0, "right": True, **kw}  # noqa: E731
    plan = {"cast": [{"user": "a", "bet": bet(), "turn": {"m": 8, "t": 44.0, "to": "believer"}},
                     {"user": "b", "bet": bet(resolve=-1, resolve_t=None, right=None), "turn": None},
                     {"user": "c", "bet": bet(right=False), "turn": None}, {"user": "d", "bet": None, "turn": None}]}
    msgs = [{"t": 11.2, "user": "a", "text": "called", "_beat": ("bet", "a")},
            {"t": 11.9, "user": "z", "text": "not mine", "_beat": ("bet", "c")},     # moved to someone else: not c's
            {"t": 44.5, "user": "a", "text": "ok im in", "_beat": ("turn", "a")},
            {"t": 51.0, "user": "z", "text": "@c L", "_beat": ("roast", "c")},
            {"t": 52.0, "user": "a", "text": "told u", "_beat": ("payoff", "a")}]
    showrunner.settle_bets(plan, msgs)
    a, b, c, d = plan["cast"]
    assert (a["bet"]["outcome"], a["bet"]["said_t"], a["bet"]["settled_t"], a["turn"]["said_t"]) == ("paid_off", 11.2, 52.0, 44.5)
    assert (b["bet"]["outcome"], b["bet"]["said_t"]) == ("never_settled", None)
    assert (c["bet"]["outcome"], c["bet"]["said_t"], c["bet"]["settled_t"]) == ("busted", None, 51.0)
    assert d["bet"] is None
    # a redo of 40-60 s: times outside it stay; times inside it are what the redo wrote (or gone)
    showrunner.settle_bets(plan, [{"t": 55.0, "user": "y", "text": "lol", "_beat": ("payoff", "a")}], window=(40.0, 60.0))
    assert (a["bet"]["said_t"], a["bet"]["settled_t"], a["turn"]["said_t"]) == (11.2, 55.0, None)
    assert c["bet"]["settled_t"] is None and c["bet"]["outcome"] == "busted"
    # an old plan (no stored outcome) is still read the same way
    assert showrunner.bet_outcome({"resolve_t": 30.0, "right": False}) == "busted"
    assert showrunner.bet_outcome({"resolve_t": None, "right": None}) == "never_settled"


def test_redo_window_carries_the_bets_landing_times(monkeypatch):
    monkeypatch.setattr(openai_api, "chat_json", BeatWriter())
    a, cfg = analysis(n=60), cfg_for("chat.humor=1", "chat.regulars=1")
    chat = generate.generate(a, cfg)
    said = {x["user"]: x["bet"]["said_t"] for x in chat["plan"]["cast"] if x.get("bet")}
    late = generate.regenerate_window(a, cfg, json.loads(json.dumps(chat)), 200.0, 230.0, seed=5)
    for x in late["plan"]["cast"]:
        if x.get("bet") and said.get(x["user"]) is not None and not 200 <= said[x["user"]] < 230:
            assert x["bet"]["said_t"] == said[x["user"]] and x["bet"]["outcome"]


def test_chat_carries_the_story_and_salience(monkeypatch):
    monkeypatch.setattr(openai_api, "chat_json", FakeModel())
    a = analysis(n=75, story={"summary": "x", "acts": [{"t0": 0.0, "t1": 120.0, "label": "warm up"},
                                                        {"t0": 120.0, "t1": 300.0, "label": "the big fight"}]})
    a["moments"][10].update(salience=9, quote="Okay, I got them, Stephanie.", onscreen_text="DOUBLE ELIMINATION")
    a["moments"][11].update(salience=3, onscreen_text="33 AMMO")
    st = generate.generate(a, cfg_for())["story"]
    assert [x["label"] for x in st["acts"]] == ["warm up", "the big fight"] and len(st["moments"]) == 75
    assert st["moments"][10] == {"t": 42.0, "s": 9, "h": 8, "q": "Okay, I got them, Stephanie.", "x": "DOUBLE ELIMINATION"}
    assert "x" not in st["moments"][11]                                           # dull HUD text stays out
    assert len(json.dumps(st)) < 4500                                             # ~5 minutes of video
    old = generate.generate(analysis(n=20), cfg_for())["story"]                   # a v1 analysis: no acts, hype = salience
    assert old["acts"] == [] and all(m["s"] == m["h"] for m in old["moments"])
    assert generate.chat_story({"moments": []}) is None


def test_peek_hears_the_cast_then_each_part(monkeypatch):
    monkeypatch.setattr(openai_api, "chat_json", FakeModel())
    seen = []
    cfg = cfg_for("chat.chunk=10")
    cfg["_peek"] = lambda kind, data: seen.append((kind, json.loads(json.dumps(data, default=str))))
    a = analysis(n=40)
    chat = generate.generate(a, cfg)
    kinds = [k for k, _ in seen]
    assert kinds[0] == "cast" and set(kinds[1:]) == {"write"} and len(kinds) == 5
    cast = seen[0][1]
    assert [x["user"] for x in cast["plan"]["cast"]] == [x["user"] for x in chat["plan"]["cast"]]
    assert {u["name"] for u in cast["crowd"]} >= {x["user"] for x in chat["plan"]["cast"]}
    writes = [d for k, d in seen if k == "write"]
    assert [d["done"] for d in writes] == [1, 2, 3, 4] and all(d["total"] == 4 for d in writes)
    assert all(0 < len(d["lines"]) <= 4 and all(x["user"] and x["text"] for x in d["lines"]) for d in writes)
    seen.clear()
    generate.regenerate_window(a, cfg, chat, 40.0, 80.0, seed=3)                  # a redo has no live view
    assert seen == []
    private = cfg_for("chat.chunk=10", "chat.names=creator_only")
    private["_peek"] = lambda kind, data: seen.append((kind, data))
    generate.generate(a, private)
    assert all(not d["lines"] for k, d in seen if k == "write")                  # raw lines aren't name-scrubbed yet
