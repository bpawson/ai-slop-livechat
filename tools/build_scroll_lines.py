"""Build web/assets/landing/scroll.json: the chat lines Home's scroll moments show (web/js/home-scroll.js).

usage: python3 tools/build_scroll_lines.py        (tools/build_landing_data.py also runs it after a rebuild)

Home fetches it once, after the first paint (it is not in data.json, which the hero waits for):
  kinds   "Made for videos that were never live" turns into six small streams, one per kind of video, in the order of
          the section's list. Each stream's chat is one crowd's real lines and real chatters:
            Gaming VODs, Shorts & TikTok   the hero clip's own chat (engine output: data.json, Brain-rot and Dynamic)
            Just chatting, IRL & vlogs,    the crowd's own pools (slopchat/styles/<style>.json: the filler, replies and
            Tutorials, Podcasts             events the engine fills every real chat with), only lines that read without
                                            a game on screen
          The names are the crowd's real chatters from the hero chat, each in its avatar colour.
  wall    "Put your real viewers in the chat" opens on a wall of all eight crowds' lines: the hero clip's chats.
  real    the gold ✅ lines on that wall: the demo's made-up viewers (web/js/watch.js DEMO_REAL, then the demo
          comments in web/js/api.js that aren't rejected or flagged), never a real person.

Every line and name passes slopchat/safety.py check_text at "strict" (names also check_name), and the public-page
rules of tools/build_edge_lines.py (no @replies, links, timestamps or quotes, nothing violent). Deterministic:
tests/test_scroll_lines.py rebuilds it and compares.
"""
import importlib.util, json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from slopchat import safety  # noqa: E402

OUT = ROOT / "web/assets/landing/scroll.json"
STYLES = ["brainrot", "dynamic", "cynical", "devotional", "wholesome", "sportscaster", "backseat", "studyhall"]
N_KIND, N_WALL = 4, 34

# the edges' public-page rules (one definition): ok_line, HARM, GAME, QUOTES, NAME_NUMBERS, key, norm
_spec = importlib.util.spec_from_file_location("build_edge_lines", ROOT / "tools/build_edge_lines.py")
E = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(E)

# the six kinds of video, in the order of Home's #videos list: the crowd whose chat each stream shows, and where its
# lines come from ("hero": the clip's chat, with a window in clip seconds and a length cap; else the pools to draw from
# in turn). Gaming and Shorts are the same clip (Shorts is its vertical cut), so they replay its chat.
KINDS = [
    {"kind": "Gaming VODs", "crowd": "brainrot", "hero": (17.0, 30.0, 40, ("ai", "filler"))},
    {"kind": "Shorts & TikTok", "crowd": "dynamic", "hero": (9.0, 17.0, 24, ("ai", "filler", "spam"))},
    {"kind": "Just chatting", "crowd": "cynical", "pools": ["filler.funny", "filler.any", "events.latecomer", "replies", "events.agree"]},
    {"kind": "IRL & vlogs", "crowd": "wholesome", "pools": ["filler.menu", "filler.any", "events.settings_q", "filler.chill", "replies"]},
    {"kind": "Tutorials", "crowd": "studyhall", "pools": ["filler.any", "events.settings_q", "events.latecomer", "filler.funny", "replies"]},
    {"kind": "Podcasts & reactions", "crowd": "sportscaster", "pools": ["replies", "filler.funny", "filler.any", "events.agree"]},
]
# a stream that isn't a game: none of its lines may talk about one
NOT_A_GAME = re.compile(r"\b(controller|settings?|sens|fps|keybinds?|crosshair|mkb|fov|loadout|skin|ranked|match|game|"
                        r"lobby|warmups?|kickoff|stadium|field|halftime|lineup|locker|gear|player|score)\b", re.I)
TIME = re.compile(r"\d:\d|\b\d+s\b")


def safe(t: str) -> bool:
    return safety.check_text(t, level="strict") is None


def safe_name(u: str) -> bool:
    return not (E.NAME_NUMBERS.search(u) or len(u) > 18 or safety.check_name(u) or not safe(u))


def plain_line(t: str, cap: int) -> bool:
    """Worded, short, strict-safe, and no @reply, link, time, quote or dash: a line that can stand on a public page (the
    owner's house style: no em dashes in anything he reads)."""
    return (bool(re.search(r"[A-Za-z]", t)) and 2 <= len(t) <= cap and "@" not in t and "{" not in t and not re.search("[\u2013\u2014]", t)
            and not re.search(r"https?:|www\.|\.(com|tv|gg)\b", t, re.I) and not TIME.search(t) and not E.QUOTES.search(t)
            and safe(t))


def chat_line(t: str, cap: int) -> bool:
    """A crowd's line out of its video: also nothing violent and none of the sample match's own running bits."""
    return plain_line(t, cap) and not E.HARM.search(t) and not E.BIT.search(t)


def pool(st: dict, path: str) -> list:
    a, b = path.split(".") if "." in path else (path, None)
    v = st.get(a, {})
    v = v.get(b, []) if b else v
    return [E.norm(x) for x in v if isinstance(x, str)]


def chatters(hero: dict) -> list:
    """The crowd's real chatters, in the order they first speak, with their avatar colour."""
    col = {u["name"]: u.get("avatar") or "#607d8b" for u in hero["crowd"]}
    order = list(dict.fromkeys(m["user"] for m in hero["messages"] if m.get("kind") not in ("real", "creator")))
    return [(u, col.get(u, "#607d8b")) for u in order if safe_name(u)]


def build() -> dict:
    data = json.loads((ROOT / "web/assets/landing/data.json").read_text(encoding="utf-8"))
    out = {"v": 1, "kinds": [], "wall": {}, "real": []}

    for k in KINDS:
        s = k["crowd"]
        hero = data["styles"][s]["hero"]
        names = chatters(hero)
        lines = []
        if "hero" in k:
            a, b, cap, kinds = k["hero"]
            col = dict(names)
            seen = set()
            for m in hero["messages"]:
                t = E.norm(m["text"])
                if not (a <= m["t"] < b) or m.get("kind") not in kinds or m["user"] not in col or not chat_line(t, cap):
                    continue
                if E.key(t) in seen:
                    continue
                seen.add(E.key(t))
                lines.append([m["user"], col[m["user"]], t])
                if len(lines) == N_KIND:
                    break
        else:
            st = json.loads((ROOT / f"slopchat/styles/{s}.json").read_text(encoding="utf-8"))
            every = {x for p in k["pools"] for x in pool(st, p)}
            queues = [[x for x in pool(st, p) if E.ok_line(x, every, s) and not NOT_A_GAME.search(x)
                       and re.search(r"[A-Za-z]{2}", x) and len(x.split()) >= 2 and safe(x)] for p in k["pools"]]
            picked, seen = [], set()
            while len(picked) < N_KIND and any(queues):
                for q in queues:  # one from each pool in turn, so a stream doesn't read as one kind of line
                    while q and E.key(q[0]) in seen:
                        q.pop(0)
                    if q and len(picked) < N_KIND:
                        x = q.pop(0)
                        seen.add(E.key(x))
                        picked.append(x)
            lines = [[u, c, t] for (u, c), t in zip(names[1:], picked)]  # the first chatter speaks in the hero window
        out["kinds"].append({"kind": k["kind"], "crowd": s, "lines": lines})

    for s in STYLES:
        hero = data["styles"][s]["hero"]
        col = dict(chatters(hero))
        wall, seen = [], set()
        for m in hero["messages"]:
            t = E.norm(m["text"])
            if m["user"] not in col or m.get("kind") not in ("ai", "filler", "spam") or not chat_line(t, 58) or E.key(t) in seen:
                continue
            seen.add(E.key(t))
            wall.append([m["user"], col[m["user"]], t])
            if len(wall) == N_WALL:
                break
        out["wall"][s] = wall

    # the demo's made-up real viewers: the watch-page demo's first, then the Community demo's comments that a creator
    # would use (not rejected, not flagged for review). They are the demo's own lines (Home's drop page demo already
    # shows the first), so they keep their game talk; strict safety and the public-page shape still apply.
    real, names = [], set()
    watch = (ROOT / "web/js/watch.js").read_text(encoding="utf-8")
    block = re.search(r"const DEMO_REAL = \[(.*?)\];", watch, re.S)
    found = re.findall(r'\[\s*[\d.]+,\s*"([^"]+)",\s*"([^"]+)"\s*\]', block.group(1)) if block else []
    api = (ROOT / "web/js/api.js").read_text(encoding="utf-8")
    for m in re.finditer(r'\{ id: \d+, name: "([^"]+)", text: "([^"]+)"([^}]*)\}', api):
        if re.search(r'status: "(approved|pending)"', m.group(3)) and "mod_note" not in m.group(3):
            found.append((m.group(1), m.group(2)))
    for u, t in found:
        if u in names or not safe_name(u) or not plain_line(t, 58):
            continue
        names.add(u)
        real.append([u, t])
    out["real"] = real
    return out


def main():
    out = build()
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    for k in out["kinds"]:
        print(f"{k['kind']:22} {k['crowd']:12} " + " | ".join(t for _, _, t in k["lines"]))
    print("wall:", {s: len(v) for s, v in out["wall"].items()})
    print("real:", ", ".join(u for u, _ in out["real"]))
    size = OUT.stat().st_size
    print(OUT, f"{size / 1024:.1f} KB")
    bad = [k["kind"] for k in out["kinds"] if len(k["lines"]) < 3] + [s for s, v in out["wall"].items() if len(v) < 12]
    if bad or len(out["real"]) < 6:
        sys.exit(f"not enough lines for: {bad or 'the real viewers'}")
    if size > 24 * 1024:
        sys.exit("scroll.json is over 24 KB: trim N_WALL")


if __name__ == "__main__":
    main()
