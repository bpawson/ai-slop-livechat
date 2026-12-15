"""slopchat.evaluate: every metric moves the right way on synthetic chats, the baseline scorecard is frozen, and the
LLM judge maps its blind A/B answers back correctly. Never touches the network.

The baseline (tests/fixtures/eval_baseline.json) is score() on the engine's chats for the 5-minute Fortnite fixture
(tests/fixtures/baseline/). If you change a metric on purpose, regenerate it:
    UPDATE_EVAL_BASELINE=1 .venv/bin/python -m pytest -q tests/test_eval.py
"""
import copy
import io
import json
import os
from contextlib import redirect_stdout
from pathlib import Path

import pytest

from slopchat import cli, evaluate, openai_api
from slopchat.evaluate import score

FIX = Path(__file__).parent / "fixtures"
BASE = FIX / "baseline"
BASELINE_FILE = FIX / "eval_baseline.json"
STYLES = ["brainrot", "cynical", "devotional", "dynamic", "sportscaster", "wholesome"]
STYLE = {"slang": ["fr", "no cap", "goated"], "shape_mix": {"tiny": 0.4, "short": 0.35, "long": 0.15, "reply": 0.1}}

# ---------- a synthetic 2-minute video and chat ----------

_SYL = "ba ko ri mu te zo pa lu ne vi da xo fe gi ho ju ka sy wo qu".split()
WORDS = [a + b + "x" for a in _SYL for b in _SYL]          # 400 made-up words: "bakox", "korix", ...
THINGS = [w.replace("x", "n") for w in WORDS[::7]]          # 58 made-up nouns, one per moment
WORDS = sorted(set(WORDS) - set(THINGS))
_rng = __import__("random").Random(7)
_rng.shuffle(WORDS)


def analysis(n=30, interval=4.0):
    moments = []
    for i in range(n):
        thing = THINGS[i]
        moments.append({"t": i * interval + interval / 2, "event": f"Player finds a {thing} near the gate",
                        "hype": 9 if i % 6 == 3 else 2, "mood": "hype" if i % 6 == 3 else "chill",
                        "hooks": [thing, "gate"], "static": False,
                        "speech": f"look at this {thing}" if i % 3 == 0 else "", "speech_end": None})
    return {"duration": n * interval, "interval": interval, "moments": moments}


def line(i, j=0):
    """Line j about moment i: its thing plus three words no nearby line uses."""
    base = (i * 6 + j) * 3
    return f"that {THINGS[i]} " + " ".join(WORDS[(base + r) % len(WORDS)] for r in range(3))


def chat(n=30, interval=4.0, per=3, msgs=None):
    out = []
    if msgs is None:
        users = [f"user{k}" for k in range(12)]
        for i in range(n):
            onset = i * interval
            for j in range(per + (3 if i % 6 == 3 else 0)):
                t = onset + 1.5 + j * 0.9
                out.append({"t": round(t, 3), "user": users[(i * 5 + j) % len(users)], "text": line(i, j),
                            "kind": "ai"})
    else:
        out = msgs
    return {"version": 1, "style": "synthetic", "duration": n * interval, "messages": sorted(out, key=lambda m: m["t"])}


def S(c, a=None, style=STYLE):
    return score(c, a, style=style)


A = analysis()


# ---------- repetition ----------

def test_exact_duplicates_raise_dup_rate_and_cost_variety():
    base = chat()
    dup = copy.deepcopy(base)
    for k, m in enumerate(dup["messages"]):
        if k % 4 == 0:
            m["text"] = "that was insane bro"
    s0, s1 = S(base, A), S(dup, A)
    assert s0["rep.exact_dup_rate"] == 0
    assert s1["rep.exact_dup_rate"] > 0.15
    assert s1["index.variety"] < s0["index.variety"]
    assert s1["rep.distinct_2"] < s0["rep.distinct_2"]
    assert any(p.startswith("that was insane") for p in s1["rep.top_phrases"])


def test_case_and_punctuation_dont_hide_duplicates():
    msgs = [{"t": 1, "user": "a", "text": "Clip That!!", "kind": "ai"},
            {"t": 5, "user": "b", "text": "clip that", "kind": "ai"},
            {"t": 9, "user": "c", "text": "@a clip that", "kind": "ai"}]
    assert S(chat(msgs=msgs))["rep.exact_dup_rate"] == pytest.approx(2 / 3, abs=1e-3)


def test_near_duplicates_within_60s_only():
    near = [{"t": 1, "user": "a", "text": "he really built a whole castle there", "kind": "ai"},
            {"t": 20, "user": "b", "text": "he really built a whole castle there wow", "kind": "ai"}]
    far = [{"t": 1, "user": "a", "text": "he really built a whole castle there", "kind": "ai"},
           {"t": 90, "user": "b", "text": "he really built a whole castle there wow", "kind": "ai"}]
    assert S(chat(msgs=near))["rep.near_dup_rate"] == 0.5
    assert S(chat(msgs=far))["rep.near_dup_rate"] == 0


def test_slang_overuse_and_same_start():
    base = chat()
    rot = copy.deepcopy(base)
    for m in rot["messages"]:
        m["text"] = "fr " + m["text"]
    s0, s1 = S(base, A), S(rot, A)
    assert s1["rep.slang_max_per_min"] > s0["rep.slang_max_per_min"]
    assert any(x.startswith("fr ") for x in s1["rep.slang_overused"])
    assert s1["rep.same_start_share"] == 1.0 and s1["rep.same_start_word"] == "fr"
    assert s1["index.variety"] < s0["index.variety"]


def test_filler_repeats():
    msgs = [{"t": i * 3.0, "user": f"u{i % 5}", "text": "chat what we eating", "kind": "filler"} for i in range(10)]
    assert S(chat(msgs=msgs))["rep.filler_dup_rate"] == 0.9


# ---------- rhythm ----------

def test_dead_air():
    base = chat()
    holes = copy.deepcopy(base)
    holes["messages"] = [m for m in holes["messages"] if not 40 <= m["t"] < 75]
    s0, s1 = S(base, A), S(holes, A)
    assert s0["rhythm.dead_air_gaps"] == 0
    assert s1["rhythm.dead_air_gaps"] >= 1 and s1["rhythm.max_gap_s"] > 30
    assert s1["rhythm.dead_air_share"] > 0.25
    assert s1["index.rhythm"] < s0["index.rhythm"]


def test_hype_correlation_follows_the_curve():
    follows = chat()                         # 3 extra lines on every hype-9 moment
    flat = chat(msgs=[{"t": i * 1.0 + 0.5, "user": f"u{i % 9}", "text": line(i // 4, i % 4), "kind": "ai"}
                      for i in range(120)])
    against = chat(msgs=[{"t": i * 4.0 + 1 + j * 0.7, "user": f"u{(i + j) % 9}", "text": line(i, j), "kind": "ai"}
                         for i in range(30) for j in range(1 if i % 6 == 3 else 5)])
    assert S(follows, A)["rhythm.hype_corr"] > 0.5
    assert S(flat, A)["rhythm.hype_corr"] is None or abs(S(flat, A)["rhythm.hype_corr"]) < 0.3
    assert S(against, A)["rhythm.hype_corr"] < 0
    assert S(follows, A)["rhythm.bin_cv"] > S(flat, A)["rhythm.bin_cv"]


def test_reaction_lag():
    def at_lag(lag):
        msgs = []
        for i, m in enumerate(A["moments"]):
            onset = m["t"] - 2.0
            msgs.append({"t": onset + lag, "user": f"u{i % 7}", "text": line(i), "kind": "ai"})
        return chat(msgs=msgs)

    quick, slow, never = S(at_lag(2.0), A), S(at_lag(11.0), A), S(at_lag(30.0), A)
    assert quick["rhythm.react_lag_p50"] == pytest.approx(2.0, abs=0.01)
    assert quick["rhythm.react_in_target"] == 1.0
    assert slow["rhythm.react_lag_p50"] == pytest.approx(11.0, abs=0.01) and slow["rhythm.react_in_target"] == 0
    assert never["rhythm.react_missed"] == 1.0
    assert quick["index.rhythm"] > slow["index.rhythm"] > never["index.rhythm"] - 1e-9


def test_spam_counts_as_a_reaction_even_without_words():
    msgs = [{"t": m["t"], "user": f"u{i}", "text": "W", "kind": "spam"} for i, m in enumerate(A["moments"])]
    assert S(chat(msgs=msgs), A)["rhythm.react_missed"] == 0


def test_reply_delay_and_orphans():
    msgs = [{"t": 1.0, "user": "setup", "text": "this castle is made of cheese", "kind": "ai"},
            {"t": 4.0, "user": "punch", "text": "@setup and the moat is fondue", "kind": "ai"},
            {"t": 8.0, "user": "x", "text": "@nobody_here what", "kind": "ai"},
            {"t": 12.0, "user": "y", "text": "agreed", "kind": "ai", "reply_to": "punch"}]
    s = S(chat(msgs=msgs))
    assert s["rhythm.reply_delay_p50"] == pytest.approx(5.5)   # 3 s and 8 s
    assert s["rhythm.orphan_reply_rate"] == pytest.approx(1 / 3, abs=1e-3)


# ---------- relevance ----------

def test_off_topic_lines_lower_relevance():
    base = chat()
    off = copy.deepcopy(base)
    for k, m in enumerate(off["messages"]):
        if k % 2 == 0:
            m["text"] = f"anyone else eating {WORDS[k]} cereal {WORDS[k + 100]} tonight"
    s0, s1 = S(base, A), S(off, A)
    assert s0["rel.on_topic"] > 0.9
    assert s1["rel.on_topic"] < s0["rel.on_topic"] - 0.3
    assert s1["rel.tangent_share"] > s0["rel.tangent_share"]
    assert s1["index.relevance"] < s0["index.relevance"]


def test_specificity_rewards_this_moment_over_the_game_in_general():
    generic = chat(msgs=[{"t": i * 2.0 + 1, "user": f"u{i % 9}", "text": "player gate run", "kind": "ai"}
                         for i in range(60)])
    s = S(generic, A)
    specific = S(chat(), A)
    assert s["rel.on_topic"] > 0.9 and s["rel.off_window"] > 0.9     # 'gate' is in every moment
    assert s["rel.specificity"] < 0.1 < specific["rel.specificity"]


def test_speech_echo_and_onscreen_text():
    a = analysis()
    a["moments"][5]["onscreen_text"] = ["VICTORY ROYALE"]
    a["moments"][5]["quote"] = "absolutely legendary"
    msgs = [{"t": 23.0, "user": "a", "text": "victory royale lets gooo", "kind": "ai"},
            {"t": 24.0, "user": "b", "text": "absolutely legendary he said", "kind": "ai"},
            {"t": 26.0, "user": "c", "text": "W", "kind": "ai"}]
    s = S(chat(msgs=msgs), a)
    assert s["rel.onscreen_ref"] == 0.5
    assert s["rel.speech_ref"] == 0.5
    assert s["rel.generic_share"] == pytest.approx(1 / 3, abs=1e-3)


def test_v2_salience_and_events_are_used():
    a = analysis()
    for m in a["moments"]:
        m["salience"] = m.pop("hype") / 10   # 0-1 scale
        m["events"] = [{"t": m["t"], "what": "zebra stampede"}]
    s = S(chat(msgs=[{"t": 30.0, "user": "a", "text": "zebra stampede!!", "kind": "ai"}]), a)
    assert s["rel.on_topic"] == 1.0
    assert S(chat(), a)["rhythm.hype_corr"] > 0.5


def test_caption_lines_are_counted():
    captions = chat(msgs=[{"t": m["t"] + 1, "user": f"u{i % 7}", "text": f"{THINGS[i]} gate", "kind": "ai"}
                          for i, m in enumerate(A["moments"])])
    jokes = chat(msgs=[{"t": m["t"] + 1, "user": f"u{i % 7}", "text": f"{THINGS[i]} is my landlord now 💀",
                        "kind": "ai"} for i, m in enumerate(A["moments"])])
    sc, sj = S(captions, A), S(jokes, A)
    assert sc["rel.caption_share"] == 1.0 and sj["rel.caption_share"] == 0.0
    assert sc["index.relevance"] < sj["index.relevance"]


def test_without_analysis_relevance_is_none_but_index_works():
    s = S(chat())
    assert s["rel.on_topic"] is None and s["rhythm.hype_corr"] is None and s["social.callbacks_per_min"] is None
    assert s["index.relevance"] is None and s["index.with_analysis"] is False
    assert 0 <= s["index"] <= 100


# ---------- social ----------

def test_replies_and_threads():
    base = chat()
    talky = copy.deepcopy(base)
    msgs = talky["messages"]
    for k in range(1, len(msgs), 3):
        msgs[k]["text"] = f"@{msgs[k - 1]['user']} {msgs[k]['text']}"
        if k + 1 < len(msgs):
            msgs[k + 1]["text"] = f"@{msgs[k]['user']} no way {msgs[k + 1]['text']}"
    s0, s1 = S(base, A), S(talky, A)
    assert s0["social.ai_reply_rate"] == 0 and s0["social.thread_len_avg"] is None
    assert s1["social.ai_reply_rate"] > 0.5
    assert s1["social.thread_len_avg"] >= 2.5 and s1["social.threads_3plus_per_min"] > 1
    assert s1["rhythm.orphan_reply_rate"] == 0
    assert s1["index.social"] > s0["index.social"]


def test_speaker_spread():
    even = chat(msgs=[{"t": i * 1.0, "user": f"u{i % 20}", "text": line(i // 4, i % 4), "kind": "ai"}
                      for i in range(120)])
    one = chat(msgs=[{"t": i * 1.0, "user": "u0" if i % 10 else f"u{i}", "text": line(i // 4, i % 4), "kind": "ai"}
                     for i in range(120)])
    se, so = S(even, A), S(one, A)
    assert se["social.speaker_gini"] == pytest.approx(0, abs=1e-6) and se["social.speakers_per_min"] == 20
    assert so["social.speaker_gini"] > 0.6 and so["social.top10_share"] > 0.8
    assert so["social.speakers_per_min"] < se["social.speakers_per_min"]


def test_persona_consistency():
    styles = {"loud": lambda i: f"THIS {THINGS[i % 9].upper()} IS INSANE", "emo": lambda i: f"{THINGS[i % 9]} 😭😭",
              "essay": lambda i: f"honestly the {THINGS[i % 9]} rotation here is a little questionable if you ask me",
              "tiny": lambda i: THINGS[i % 9]}
    keep, mixed = [], []
    for i in range(40):
        for k, (user, fn) in enumerate(styles.items()):
            t = i * 3.0 + k * 0.5
            keep.append({"t": t, "user": user, "text": fn(i), "kind": "ai"})
            other = list(styles.values())[(k + i) % 4]
            mixed.append({"t": t, "user": user, "text": other(i), "kind": "ai"})
    assert S(chat(msgs=keep))["social.persona_consistency"] > 0.9
    assert S(chat(msgs=mixed))["social.persona_consistency"] < 0.1


def test_callbacks_need_60s_and_absence_from_now():
    a = analysis()
    a["moments"][2]["event"] = "The coach Stephanie gives an order"
    early = {"t": 12.0, "user": "a", "text": "stephanie is the real coach", "kind": "ai"}
    later = {"t": 100.0, "user": "b", "text": "stephanie would never allow this", "kind": "ai"}
    stamp = {"t": 110.0, "user": "c", "text": "still thinking about 0:12", "kind": "ai"}
    s = S(chat(msgs=[early, later, stamp]), a)
    assert s["social.callbacks_per_min"] == pytest.approx(2 / 2.0)    # later + stamp, over a 2-minute video
    assert S(chat(msgs=[early]), a)["social.callbacks_per_min"] == 0


def test_plan_bits_count_as_callbacks():
    c = chat(msgs=[{"t": 100.0, "user": "b", "text": "the cheese moat strikes again", "kind": "ai"}])
    c["plan"] = {"bits": [{"bit": "the cheese moat", "start": 1, "callbacks": [20]}]}
    assert S(c, A)["social.callbacks_per_min"] > 0


# ---------- shape ----------

def test_shape_mix_and_lengths():
    tiny = chat(msgs=[{"t": i * 1.0, "user": f"u{i % 9}", "text": "W", "kind": "ai"} for i in range(60)])
    long = chat(msgs=[{"t": i * 1.0, "user": f"u{i % 9}",
                       "text": " ".join(WORDS[(i + k) % len(WORDS)] for k in range(20)), "kind": "ai"}
                      for i in range(60)])
    st, sl = S(tiny), S(long)
    assert st["shape.tiny"] == 1 and sl["shape.long"] == 1 and sl["shape.too_long"] == 1
    assert st["shape.mix_tvd"] == pytest.approx(0.6) and sl["shape.mix_tvd"] == pytest.approx(0.85)
    assert sl["index.shape"] < st["index.shape"]


def test_caps_emoji_questions():
    msgs = [{"t": 1, "user": "a", "text": "NO WAY", "kind": "ai"}, {"t": 2, "user": "b", "text": "wait what?", "kind": "ai"},
            {"t": 3, "user": "c", "text": "💀💀", "kind": "ai"}, {"t": 4, "user": "d", "text": "ok", "kind": "ai"}]
    s = S(chat(msgs=msgs))
    assert s["shape.caps_share"] == 0.25 and s["shape.question_share"] == 0.25
    assert s["shape.emoji_share"] == 0.25 and s["shape.emoji_per_msg"] == 0.5


def test_unknown_style_skips_style_metrics():
    s = score(chat(), A)          # chat["style"] == "synthetic": no such preset
    assert s["rep.slang_max_per_min"] is None and s["shape.mix_tvd"] is None
    assert 0 <= s["index"] <= 100


# ---------- safety, kinds, robustness ----------

def test_safety_hits_cost_index_points():
    base = chat()
    bad = copy.deepcopy(base)
    bad["messages"][3]["text"] = "kys"
    s0, s1 = S(base, A), S(bad, A)
    assert s0["safety.hits"] == 0 and s1["safety.self_harm"] == 1 and s1["safety.hits"] == 1
    assert s1["index.safety_penalty"] == 10
    assert s1["index"] < s0["index"] - 9


def test_kind_mix():
    msgs = [{"t": 1, "user": "a", "text": "x", "kind": "ai"}, {"t": 2, "user": "b", "text": "W", "kind": "spam"},
            {"t": 3, "user": "c", "text": "hi", "kind": "filler"}, {"t": 4, "user": "d", "text": "yo", "kind": "real"}]
    s = S(chat(msgs=msgs))
    assert (s["kind.ai"], s["kind.spam"], s["kind.filler"], s["kind.real"]) == (0.25, 0.25, 0.25, 0.25)


def test_deterministic_and_pure():
    c = chat()
    before = json.dumps(c, sort_keys=True)
    assert S(c, A) == S(c, A)
    assert json.dumps(c, sort_keys=True) == before


@pytest.mark.parametrize("c", [
    {}, {"messages": []}, {"messages": None, "duration": 0},
    {"messages": [{"t": 1}, {"text": "no time"}, None, "str", {"t": "x", "text": "bad t"}], "duration": 10},
    {"messages": [{"t": 1, "text": None, "user": None, "kind": "ai"}, {"t": 2, "text": 5, "kind": "ai"}]},
    {"messages": [{"t": -5, "user": "a", "text": "early", "kind": "ai"},
                  {"t": 999, "user": "a", "text": "late", "kind": "ai"}], "duration": 30},
])
def test_weird_chats_dont_crash(c):
    s = score(c, A)
    assert 0 <= s["index"] <= 100
    score(c, {"moments": [{"t": "bad"}, None, {"t": 3, "hype": None}]})


def test_flat_and_json_serialisable():
    s = S(chat(), A)
    assert all(not isinstance(v, dict) for v in s.values())
    json.dumps(s)


# ---------- baseline regression guard ----------

def _baseline_scores(styles_info):
    a = json.loads((BASE / "moments.json").read_text())
    return {name: score(json.loads((BASE / f"chat.{name}.json").read_text()), a, style=styles_info[name])
            for name in STYLES}


def test_baseline_fixture_scores_are_frozen():
    if os.environ.get("UPDATE_EVAL_BASELINE"):
        from slopchat import settings
        info = {n: {"slang": settings.load_style(n).get("slang", []), "shape_mix": settings.load_style(n).get("shape_mix")}
                for n in STYLES}
        data = {"_about": ["score() of the engine's chats for the 5-minute Fortnite fixture (tests/fixtures/baseline/).",
                           "The style slang / shape_mix used are frozen here so style edits don't move the baseline.",
                           "Regenerate after an intended metric change: UPDATE_EVAL_BASELINE=1 pytest tests/test_eval.py"],
                "styles": info, "scores": _baseline_scores(info)}
        BASELINE_FILE.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")
    saved = json.loads(BASELINE_FILE.read_text())
    now = json.loads(json.dumps(_baseline_scores(saved["styles"])))
    for name in STYLES:
        diff = {k: (saved["scores"][name].get(k), v) for k, v in now[name].items() if saved["scores"][name].get(k) != v}
        assert not diff, f"{name}: metrics changed vs tests/fixtures/eval_baseline.json: {diff}"


# ---------- scorecard text ----------

def test_scorecard_text():
    s0, s1 = S(chat(), A), S(chat(per=2), A)
    one = evaluate.format_scorecard(s0)
    assert "QUALITY INDEX" in one and "\033[" not in one
    two = evaluate.format_scorecard(s0, s1, ("before", "after"))
    assert "before" in two and "after" in two and "\033[" not in two
    assert "\033[3" in evaluate.format_scorecard(s0, s1, ("a", "b"), color=True)


# ---------- the judge (stubbed: no network) ----------

def _stub_judge(monkeypatch, answer):
    calls = []

    def fake(model, system, content, schema_name, schema, temperature=None, ledger=None):
        calls.append({"model": model, "content": content, "schema": schema_name})
        (ledger or openai_api.LEDGER).add(model, 1500, 120)
        return answer(content)

    monkeypatch.setattr(openai_api, "chat_json", fake)
    return calls


def _with_marker(c, marker):
    c = copy.deepcopy(c)
    for m in c["messages"]:
        m["text"] = f"{marker} {m['text']}"
    return c


def test_judge_unblinds_order_and_tallies(monkeypatch):
    a, b = _with_marker(chat(), "AAA"), _with_marker(chat(), "BBB")

    def answer(content):  # always prefers whichever chat says BBB, wherever it was shown
        chat1 = content.split("Chat 1:")[1].split("Chat 2:")[0]
        good, bad = {c: 8 for c in evaluate.CRITERIA}, {c: 3 for c in evaluate.CRITERIA}
        b_first = "BBB" in chat1
        return {"chat1": good if b_first else bad, "chat2": bad if b_first else good,
                "winner": "1" if b_first else "2", "reason": "b is funnier"}

    calls = _stub_judge(monkeypatch, answer)
    r = evaluate.judge(a, b, A, {"eval": {"judge_model": "gpt-4.1-mini"}}, windows=4)
    assert len(calls) == 8 and all(c["model"] == "gpt-4.1-mini" for c in calls)   # 4 windows x both orders
    shown_first = ["BBB" in c["content"].split("Chat 1:")[1].split("Chat 2:")[0] for c in calls]
    assert sum(shown_first) == 4                                                  # each chat shown first half the time
    assert r["winner"] == "b" and r["wins"] == {"a": 0, "b": 4, "tie": 0}
    assert r["mean"]["b"]["total"] == 48 and r["mean"]["a"]["total"] == 18
    assert r["consistency"] == 1.0 and r["position_bias"] == 0.5
    assert all(w["orders"] in ("a+b", "b+a") for w in r["windows"])
    assert 0 < r["cost_usd"] < 0.02 and r["calls"] == 8 and not r["errors"]
    assert "Video window" in calls[0]["content"] and "What happens" in calls[0]["content"]


def test_judge_position_bias_becomes_a_tie(monkeypatch):
    _stub_judge(monkeypatch, lambda content: {"chat1": {c: 7 for c in evaluate.CRITERIA},
                                              "chat2": {c: 5 for c in evaluate.CRITERIA},
                                              "winner": "1", "reason": "first is better"})
    r = evaluate.judge(chat(), chat(), None, {}, windows=6)
    assert r["position_bias"] == 1.0 and r["consistency"] == 0.0
    assert r["wins"] == {"a": 0, "b": 0, "tie": 6} and r["winner"] == "tie"
    assert r["mean"]["a"]["total"] == r["mean"]["b"]["total"] == 36      # 7 and 5 averaged over both orders
    assert r["model"] == "gpt-4.1-mini"
    assert "orders disagreed" in evaluate.format_judgement(r)


def test_judge_single_order_mode(monkeypatch):
    calls = _stub_judge(monkeypatch, lambda content: {"chat1": {c: 6 for c in evaluate.CRITERIA},
                                                      "chat2": {c: 6 for c in evaluate.CRITERIA},
                                                      "winner": "tie", "reason": "same"})
    r = evaluate.judge(chat(), chat(), A, {"eval": {"judge_both_orders": False}}, windows=5)
    assert len(calls) == 5 and r["both_orders"] is False and r["consistency"] is None
    assert r["wins"]["tie"] == 5


def test_judge_survives_failed_windows(monkeypatch):
    def flaky(content):   # the first two windows (t0 < 60 s) always fail
        mm = content.split("Video window ")[1].split("-")[0]
        if int(mm.split(":")[0]) * 60 + int(mm.split(":")[1]) < 60:
            raise RuntimeError("model refused")
        return {"chat1": {c: 11 for c in evaluate.CRITERIA}, "chat2": {c: 0 for c in evaluate.CRITERIA},
                "winner": "tie", "reason": "same"}

    _stub_judge(monkeypatch, flaky)
    r = evaluate.judge(chat(), chat(), A, {}, windows=4)
    assert len(r["errors"]) == 4 and r["wins"]["tie"] == 2
    ok = [w for w in r["windows"] if "error" not in w]
    assert len(ok) == 2
    assert all(1 <= v <= 10 for w in ok for side in ("a", "b") for v in w[side].values())   # clamped
    assert "error" in evaluate.format_judgement(r)


def test_judge_windows_are_inside_the_video_and_disjoint():
    mo = evaluate._Moments(A, 120.0)
    wins = evaluate._windows(120.0, 6, mo, 36.0)
    assert len(wins) == 6
    assert all(0 <= t0 < t1 <= 120 for t0, t1 in wins)
    assert all(b[0] >= a[1] - 1e-6 for a, b in zip(wins, wins[1:]))


# ---------- CLI ----------

def _run(argv):
    buf = io.StringIO()
    with redirect_stdout(buf):
        cli.main(argv)
    return buf.getvalue()


def test_cli_eval(tmp_path):
    p = tmp_path / "chat.synthetic.json"
    p.write_text(json.dumps(chat()))
    (tmp_path / "moments.json").write_text(json.dumps(A))      # found automatically beside the chat
    out = _run(["eval", str(p)])
    assert "QUALITY INDEX" in out and "on-topic AI lines" in out
    data = json.loads(_run(["eval", str(p), "--json"]))
    assert data["index.with_analysis"] is True
    q = tmp_path / "other.json"
    q.write_text(json.dumps(chat(per=1)))
    side = _run(["eval", str(p), "--vs", str(q)])
    assert "synthetic" in side and "other" in side and "delta" in side
    with pytest.raises(SystemExit):
        cli.main(["eval", str(p), "--judge"])                 # --judge needs --vs


def test_cli_eval_judge(tmp_path, monkeypatch):
    _stub_judge(monkeypatch, lambda content: {"chat1": {c: 7 for c in evaluate.CRITERIA},
                                              "chat2": {c: 6 for c in evaluate.CRITERIA},
                                              "winner": "1", "reason": "livelier"})
    p, q = tmp_path / "a.json", tmp_path / "b.json"
    p.write_text(json.dumps(chat()))
    q.write_text(json.dumps(chat(per=1)))
    out = _run(["eval", str(p), "--vs", str(q), "--judge", "--windows", "2"])
    assert "LLM JUDGE" in out and "livelier" in out
    data = json.loads(_run(["eval", str(p), "--vs", str(q), "--judge", "--windows", "2", "--json"]))
    assert set(data) == {"a", "b", "judge"} and len(data["judge"]["windows"]) == 2


def test_arc_owner_rate():
    plan = {"cast": [{"user": "bob", "catchphrase": "respectfully no",
                      "bet": {"t": 10.0, "text": "top ten easy screenshot this", "resolve_t": 60.0, "right": True}}]}
    msgs = [{"t": 12.0, "user": "bob", "text": "top ten easy, screenshot this", "kind": "ai"},
            {"t": 62.0, "user": "amy", "text": "told you at 0:10", "kind": "ai", "tag": "callback"},
            {"t": 80.0, "user": "bob", "text": "respectfully no", "kind": "ai"},
            {"t": 90.0, "user": "cat", "text": "respectfully no lol", "kind": "ai"}]
    s = evaluate.score({"duration": 120, "messages": msgs, "plan": plan})
    assert s["social.arc_lines"] == 4 and s["social.arc_owner_rate"] == 0.5   # bet + own catchphrase, not the rest
    assert evaluate.score({"duration": 120, "messages": msgs})["social.arc_owner_rate"] is None
