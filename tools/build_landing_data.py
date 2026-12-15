"""Rebuild web/assets/landing/data.json (+ web/demo fixtures) from a workspace that has every crowd.

usage: python3 tools/build_landing_data.py VIDEO|WORKSPACE_DIR [CLIP_START=128] [CLIP_LEN=45] [--chats SUBDIR] [--stills]
Needs <workspace>[/SUBDIR]/chat.<style>.json for every style in STYLES and moments.json (run `slopchat generate` per
style), plus chat.<style>.tiny.json / .huge.json for Home's Audience slider. --chats v2 reads the chat engine v2
outputs (workspace/<video>/v2/, and its extremes/ for the demo variants).
--stills also embeds a 720 px still per crowd (base64 JPEG, ~55 KB each): it needs the source VIDEO and ffmpeg.
Nothing on the site reads the stills any more, so they are off by default and data.json stays small (the Home page
loads it before the player draws: only what Home draws goes in, and only the 45 s hero window of each chat).
  python3 tools/build_landing_data.py workspace/2shortfor-5-c5677f 128 45 --chats final

What Home reads from data.json (web/index.html and its web/js/home-*.js modules):
  clip            the hero clip's place in the match
  styles[s]       per crowd: label, tagline, accent, rate, room, hero (the clip's chat), rooms (the Audience slider:
                  tiny / mid / huge, each with who talks and how fast; mid's chat is hero, tiny's and huge's are in
                  more.json)
  palette         avatar colours, indexed by rooms[*].heads (one character per person who talks)
  timing          the five-minute match: messages per 2 s, hype, big moments (the lag chart)
  story           the showrunner's plan for the Brain-rot chat, as story lanes (running jokes, bets, who came, clips)
  film            one real moment (0:18) through the engine, for How it works step 3
and web/assets/landing/more.json, fetched only when a reader reaches for what needs it (the Audience slider, the
"You're the streamer" box), so the first paint doesn't wait on it:
  rooms[s]        the tiny and huge rooms' hero windows for the Audience slider
  safe            a small subset of slopchat/data/safety_terms.json, ROT13'd so the file doesn't read as a slur list,
                  for the "You're the streamer" box (js/home-say.js refuses abusive lines before chat repeats them)
Then it runs tools/build_edge_lines.py (web/assets/edge-lines.json: the section edges' lines, per crowd) and
tools/build_scroll_lines.py (web/assets/landing/scroll.json: the lines of Home's scroll moments, fetched after the
first paint).
"""
import base64, codecs, collections, json, re, shutil, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from slopchat import cli, safety, settings  # noqa: E402

args = [a for a in sys.argv[1:] if not a.startswith("--")]
flags = sys.argv[1:]
chats_sub = flags[flags.index("--chats") + 1] if "--chats" in flags else ""
if chats_sub in args:
    args.remove(chats_sub)
STILLS = "--stills" in flags
src = Path(args[0])
CLIP0 = float(args[1]) if len(args) > 1 else 128
CLIPLEN = float(args[2]) if len(args) > 2 else 45
W = src if src.is_dir() else cli.workspace(src)
C = W / chats_sub if chats_sub else W
video = Path((W / "source.txt").read_text().strip()) if src.is_dir() else src
A = ROOT / "web/assets/landing"
# Home's crowd chips, the Look gallery and Make's demo fixtures all follow this order (web/index.html ORDER)
STYLES = ["brainrot", "dynamic", "cynical", "devotional", "wholesome", "sportscaster", "backseat", "studyhall"]
# a lively moment per crowd for the still (--stills only)
STILL_T = {"brainrot": 150, "dynamic": 170, "cynical": 62, "devotional": 266, "wholesome": 230, "sportscaster": 146,
           "backseat": 190, "studyhall": 82}
CAST = ("real", "creator")  # not crowd: never counted as "people who talk"


# The owner's footage shows names that must never ship: his Fortnite username and an ID string, faint in the top-left
# corner, and the kill feed (his name and other players'). Each box is (x0, y0, x1, y1) on the 1920 x 1080 source and
# the tiny size it is averaged down to before it is stretched back (the blur), scaled to whatever frame it lands on
# (512 x 288 snapshot: 0-112 x 0-13 and 0-171 x 157-214; 960 x 540 clip: 0-210 x 0-24 and 0-320 x 295-400).
BLUR_BOXES = [((0, 0, 420, 48), (10, 2)), ((0, 590, 640, 800), (16, 4))]


def blur_boxes(w, h):
    """BLUR_BOXES in pixels of a w x h frame: [(x, y, width, height, small_w, small_h)], rounded outward."""
    out = []
    for (x0, y0, x1, y1), (sw, sh) in BLUR_BOXES:
        a, b = int(x0 * w / 1920), int(y0 * h / 1080)
        c, d = -(-x1 * w // 1920), -(-y1 * h // 1080)
        out.append((a, b, min(w, c) - a, min(h, d) - b, sw, sh))
    return out


def blurred(src, dst=None, scale=None, at=None):
    """A frame of the footage (an image, or the video at `at` seconds) with every BLUR_BOXES box blurred, optionally
    scaled (an ffmpeg scale, e.g. "720:-2"): written to dst, or returned as JPEG bytes. Every frame or still this tool
    ships goes through here, so a rebuild can never put a readable name back."""
    dims = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                           "-of", "csv=p=0:s=x", str(src)], capture_output=True, text=True, check=True).stdout.strip()
    w, h = (int(v) for v in dims.split("x")[:2])
    boxes = blur_boxes(w, h)
    graph = f"[0:v]split={len(boxes) + 1}[v0]" + "".join(f"[s{i}]" for i in range(len(boxes))) + ";"
    for i, (x, y, bw, bh, sw, sh) in enumerate(boxes):
        graph += f"[s{i}]crop={bw}:{bh}:{x}:{y},scale={sw}:{sh}:flags=area,scale={bw}:{bh}:flags=bilinear[b{i}];"
    for i, (x, y, *_rest) in enumerate(boxes):
        graph += f"[v{i}][b{i}]overlay={x}:{y}[v{i + 1}];"
    graph += f"[v{len(boxes)}]" + (f"scale={scale}" if scale else "null") + "[v]"
    cmd = ["ffmpeg", "-v", "error", *(["-ss", str(at)] if at is not None else []), "-i", str(src), "-frames:v", "1",
           "-filter_complex", graph, "-map", "[v]", "-q:v", "3" if dst else "6"]
    if dst:
        subprocess.run([*cmd, "-y", str(dst)], check=True)
        return None
    return subprocess.run([*cmd, "-f", "image2pipe", "-c:v", "mjpeg", "-"], capture_output=True, check=True).stdout


def trim(chat, a, b, shift):
    """The chat between a and b (seconds), re-timed from `shift`: just what the overlay renderer draws."""
    msgs = [{"t": round(m["t"] - shift, 2), "user": m["user"], "text": m["text"], "kind": m.get("kind", "ai")}
            for m in chat["messages"] if a <= m["t"] < b]
    users = {m["user"] for m in msgs}
    return {"style": chat["style"], "label": chat["label"], "accent": chat.get("accent"),
            "crowd": [{k: u[k] for k in ("name", "role", "avatar") if k in u} for u in chat["crowd"] if u["name"] in users],
            "messages": msgs}


palette = []  # every avatar colour used by a heads row


def talk(chat, tiny=False, waves=False):
    """Who talks in this room and how fast: the Audience slider's caption and its row of heads."""
    msgs = [m for m in chat["messages"] if m.get("kind") not in CAST]
    order = list(dict.fromkeys(m["user"] for m in msgs))  # one head per person, in the order they first speak
    colors = {u["name"]: u.get("avatar") or "#607d8b" for u in chat["crowd"]}
    keys = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
    heads = ""
    for u in order:
        c = colors.get(u, "#607d8b")
        if c not in palette:
            palette.append(c)
        heads += keys[palette.index(c)]
    n = collections.Counter(m["user"] for m in msgs)
    out = {"people": len(order), "rate": round(len(chat["messages"]) / chat["duration"] * 60), "heads": heads,
           "once": round(sum(1 for v in n.values() if v == 1) / max(1, len(n)), 2)}
    if tiny:  # few enough heads to letter them
        out["initials"] = "".join((re.sub(r"^(?:the|x+)", "", u, flags=re.I) or u)[:1].upper() for u in order)
    if waves:  # the spam that rolls through the big room: the two loudest with a word in them
        sp = collections.Counter(m["text"].strip() for m in msgs if m.get("kind") == "spam")
        worded = [t for t, _ in sp.most_common() if re.search(r"[A-Za-z]", t)]
        out["waves"] = (worded or [t for t, _ in sp.most_common()])[:2]
    return out


out = {"clip": {"start": CLIP0, "len": CLIPLEN}, "styles": {}}
more = {"rooms": {}}  # more.json
for s in STYLES:
    chat = json.loads((C / f"chat.{s}.json").read_text())
    st = settings.load_style(s)
    room = {k: {**settings.DEFAULTS["chat"], **st.get("defaults", {}).get("chat", {})}[k] for k in ("audience", "regulars")}
    out["styles"][s] = {"label": st["label"], "tagline": st["tagline"], "accent": st["accent"],
                        "hero": trim(chat, CLIP0, CLIP0 + CLIPLEN, CLIP0),
                        "rate": round(len(chat["messages"]) / chat["duration"] * 60),
                        # the crowd's starting room (its style "defaults"), for Home's crowd caption
                        "room": room}
    # the Audience slider: the same 45 s from a room of ~8 regulars (tiny, regulars 1) and ~20k drive-bys (huge,
    # regulars 0), next to the crowd's own room (mid, the hero chat above)
    rooms = {"mid": talk(chat)}
    for v in ("tiny", "huge"):
        f = C / f"chat.{s}.{v}.json"
        if not f.exists():
            print(f"warning: no {f.name}: Home's Audience slider is off for {s}", file=sys.stderr)
            continue
        vc = json.loads(f.read_text())
        rooms[v] = talk(vc, tiny=v == "tiny", waves=v == "huge")
        more["rooms"].setdefault(s, {})[v] = trim(vc, CLIP0, CLIP0 + CLIPLEN, CLIP0)
    if len(rooms) == 3:
        out["styles"][s]["rooms"] = rooms
    else:
        more["rooms"].pop(s, None)
    if STILLS:
        jpg = blurred(video, scale="720:-2", at=STILL_T[s])
        out["styles"][s]["still"] = "data:image/jpeg;base64," + base64.b64encode(jpg).decode()
    shutil.copy(C / f"chat.{s}.json", ROOT / f"web/demo/chat.{s}.json")  # app demo-mode fixtures
out["palette"] = palette
# demo-mode variants (web/js/api.js DEMO_VARIANTS): Make's demo answers the Audience / Language pickers with them.
# Every crowd's chat.<style>.tiny.json / .huge.json (audience tiny + regulars 1 / huge + regulars 0) and
# chat.dynamic.es.json, beside the main chats (final/) or in the older extremes/ layout (v2/).
VARIANTS = {f"{s}.{v}": [f"chat.{s}.{v}.json"] for s in STYLES for v in ("tiny", "huge")}
VARIANTS["brainrot.tiny"].append("extremes/chat.brainrot.tiny-tight.json")
VARIANTS["brainrot.huge"].append("extremes/chat.brainrot.huge-driveby.json")
VARIANTS["dynamic.es"] = ["chat.dynamic.es.json", "extremes/chat.dynamic.es.json"]
for name, files in VARIANTS.items():
    f = next((C / x for x in files if (C / x).exists()), None)
    if f:
        shutil.copy(f, ROOT / f"web/demo/chat.{name}.json")
    else:
        print(f"warning: no {name} variant in {C} (Make's demo shows the crowd's usual chat for it)", file=sys.stderr)
chat = json.loads((C / "chat.brainrot.json").read_text())
mo = json.loads(((C if (C / "moments.json").exists() else W) / "moments.json").read_text())
nb = int(chat["duration"] // 2) + 1
bins = [0] * nb
for m in chat["messages"]:
    bins[min(nb - 1, int(m["t"] // 2))] += 1
out["timing"] = {"bin": 2, "counts": bins, "hype": [[m["t"], m["hype"], m["mood"]] for m in mo["moments"]],
                 "events": [[m["t"], m["event"]] for m in mo["moments"] if m["hype"] >= 8]}

# ---- the story of the match (Home, "See the whole match"): the Brain-rot showrunner's plan, and the real lines that
# carried it out. Every running joke and each time it came back, every bet and whether it paid off, who arrived late or
# left, every "clip it".
M, plan = chat["messages"], chat.get("plan") or {}
r2 = lambda v: round(v, 1)  # noqa: E731
line = lambda m: [r2(m["t"]), m["user"], m["text"]]  # noqa: E731


def near(t0, t1, ok):
    return next((m for m in M if t0 <= m["t"] <= t1 and ok(m)), None)


def keywords(*texts):
    words = {w.lower() for t in texts for w in re.findall(r"[A-Za-z']{4,}", t)} - {"chat", "like", "with", "that", "this",
                                                                                     "again", "then", "it's", "they"}
    return re.compile(r"\b(?:" + "|".join(map(re.escape, sorted(words))) + r")", re.I) if words else None


story = {"dur": round(chat["duration"]), "bits": [], "bets": [], "who": [], "clips": []}
for b in plan.get("bits", []):
    name_rx = keywords(b["bit"])
    beats = []
    for x in b["beats"]:
        quote_rx = keywords(*re.findall(r"[“\"]([^”\"]+)[”\"]", x["do"]))
        # a line carries the beat when it names the joke, or shares two words with the line the plan wrote for chat
        hits = lambda m, rx: 0 if rx is None or m.get("kind") == "spam" else len({w.lower() for w in rx.findall(m["text"])})  # noqa: E731
        m = (near(x["t"] - 4, x["t"] + 20, lambda m: m.get("tag") == "callback" and (hits(m, name_rx) or hits(m, quote_rx) >= 2))
             or near(x["t"] - 4, x["t"] + 20, lambda m: hits(m, name_rx) > 0)
             or near(x["t"] - 4, x["t"] + 20, lambda m: hits(m, quote_rx) >= 2))
        beats.append({"t": r2(x["t"]), "plan": re.sub(r"\s*#\d+\s*$", "", x["do"]), **({"m": line(m)} if m else {})})
    story["bits"].append({"name": b["bit"], "beats": beats})
for c in plan.get("cast", []):
    bet = c.get("bet")
    if not bet or bet.get("resolve_t") is None:
        continue
    said = (near(bet["t"] - 4, bet["t"] + 12, lambda m: m["user"] == c["user"] and m.get("tag") == "prediction")
            or near(bet["t"] - 4, bet["t"] + 12, lambda m: m["user"] == c["user"]))
    paid = (near(bet["resolve_t"] - 1, bet["resolve_t"] + 20, lambda m: m["user"] == c["user"] and m.get("tag") == "callback")
            or near(bet["resolve_t"] - 1, bet["resolve_t"] + 20, lambda m: m["user"] == c["user"]))
    story["bets"].append({"user": c["user"], "text": bet["text"], "t": r2(said["t"] if said else bet["t"]),
                          "rt": r2(paid["t"] if paid else bet["resolve_t"]), "right": bool(bet.get("right")),
                          **({"said": line(said)} if said else {}), **({"paid": line(paid)} if paid else {})})
story["who"] = [{"out": m["tag"] == "leave", "m": line(m)} for m in M if m.get("tag") in ("latecomer", "newcomer", "leave")]
story["clips"] = [line(m) for m in M if m.get("tag") == "clip"]
out["story"] = story

# ---- How it works, step 3: one real moment through the engine (0:18 of the match, the opening double elimination;
# outside the hero clip, so the page doesn't repeat it). Heard: the transcript before it. Seen: the 512 px snapshot the
# browser sent (frames_4s, with the names in it blurred: BLUR_BOXES) and what the analysis read in it. Planned: the showrunner's notes that point at it. Written:
# the Brain-rot chat around it, each line's lag after the moment.
FILM_T = 18.0
snap = W / "frames_4s" / f"{FILM_T:09.2f}.jpg"
moment = next((m for m in mo["moments"] if abs(m["t"] - FILM_T) < 0.01), None)
if moment and snap.exists():
    blurred(snap, A / "film-0018.jpg")  # the names in the footage, blurred (BLUR_BOXES)
    heard = [[r2(s["start"]), s["text"]] for s in mo.get("transcript", []) if FILM_T - 11 <= s["start"] < FILM_T]
    lore = next((x for x in plan.get("lore", []) if abs(x["t"] - FILM_T) < 0.01), None)
    later = lore and next((m for m in M if m["t"] > FILM_T + 60 and m.get("tag") == "callback"
                           and re.search(r"\b0?:?" + f"{int(FILM_T) // 60}:{int(FILM_T) % 60:02d}" + r"\b", m["text"])), None)
    bit = next((b for b in plan.get("bits", []) if any(f"{int(FILM_T) // 60}:{int(FILM_T) % 60:02d}" in x["do"] for x in b["beats"])), None)
    notes = []
    if lore:
        notes.append({"tag": "lore", "text": lore["tag"], **({"back": line(later)} if later else {})})
    if bit:
        x = next(x for x in bit["beats"] if f"{int(FILM_T) // 60}:{int(FILM_T) % 60:02d}" in x["do"])
        notes.append({"tag": "bit", "text": bit["bit"], "t": r2(x["t"]), "plan": x["do"]})
    if plan.get("nicknames"):
        notes.append({"tag": "nickname", "text": plan["nicknames"][0]})
    # chat around it: worded AI lines from a beat before the moment to 4 s after (the first one, then the ones that name
    # what the analysis saw, then the rest), and the first later line that quotes the snapshot's own words
    seen_words = keywords(moment.get("onscreen_text", ""), *moment.get("hooks", []))
    near_lines = [m for m in M if FILM_T - 2 <= m["t"] <= FILM_T + 4 and m.get("kind") == "ai" and re.search(r"[A-Za-z]", m["text"])]
    named = [m for m in near_lines[1:] if seen_words and seen_words.search(m["text"])]
    lines = (near_lines[:1] + named + [m for m in near_lines[1:] if m not in named])[:4]
    lines.sort(key=lambda m: m["t"])
    quoted = next((m for m in M if FILM_T + 4 < m["t"] < FILM_T + 20 and m.get("kind") == "ai" and moment.get("onscreen_text")
                   and moment["onscreen_text"].lower() in m["text"].lower()), None)
    roles = {u["name"]: u.get("role", "viewer") for u in chat["crowd"]}
    film = {"t": FILM_T, "label": chat["label"], "frame": "assets/landing/film-0018.jpg", "heard": heard,
            "seen": {"text": moment.get("onscreen_text", ""), "event": moment["event"], "hype": moment["hype"],
                     "mood": moment["mood"], "hooks": moment.get("hooks", [])},
            # where the snapshot shows what the analysis read (percent of the 512 x 288 frame; placed by eye on
            # frames_4s/000018.00.jpg: the DOUBLE ELIM! banner, the pink truck, the tree)
            "boxes": [{"x": 45.5, "y": 82.6, "w": 10.5, "h": 6.6, "label": "DOUBLE ELIM"},
                      {"x": 72.3, "y": 32.6, "w": 8.2, "h": 6.6, "label": "PINK TRUCK", "r": 1},
                      {"x": 22.5, "y": 7.5, "w": 29.5, "h": 30, "label": "TREE", "b": 1}],
            "plan": notes,
            "chat": [[r2(m["t"] - FILM_T), m["user"], roles.get(m["user"], "viewer"), m["text"]] for m in lines + ([quoted] if quoted else [])],
            "words": sorted({w for w in re.findall(r"[a-z]{4,}", " ".join([moment.get("onscreen_text", "")] + moment.get("hooks", [])).lower())})}
    out["film"] = film
else:
    print(f"warning: no moment or snapshot at {FILM_T} s: How it works keeps its picture", file=sys.stderr)

# ---- "You're the streamer": a small, local blocklist from slopchat/data/safety_terms.json. Hate, sexual and harassment
# terms (and the threat / self-harm / harassment patterns of slopchat/safety.py) refuse the line quietly; profanity only
# stops chat quoting it back. ROT13 so the shipped JSON doesn't read as a slur list (it is not a secret).
terms = json.loads(safety.TERMS_FILE.read_text(encoding="utf-8"))
rot = lambda v: codecs.encode(v, "rot13") if isinstance(v, str) else [rot(x) for x in v]  # noqa: E731
block = {k: sorted({w for cat in ("hate", "sexual", "harassment") for w in terms[cat].get(k, [])})
         for k in ("words", "embed", "nospace", "masked")}
block["phrases"] = [safety._squeeze_regex(p) for cat in ("hate", "sexual", "harassment") for p in terms[cat].get("phrases", [])]
block["phrases"] += [rx.pattern for rx, _ in safety._SELF_HARM + safety._THREAT + safety._HARASS]
block["emoji"] = terms["innuendo"].get("emoji", [])
mild = {k: terms["profanity"].get(k, []) for k in ("words", "embed")}
more["safe"] = {"rot13": True, "block": {k: rot(v) for k, v in block.items()}, "mild": {k: rot(v) for k, v in mild.items()}}

for name, obj in (("data.json", out), ("more.json", more)):
    (A / name).write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))
    print(A / name, f"{(A / name).stat().st_size / 1024:.0f} KB")

# the section edges speak in the crowds' voices from these chats: rebuild their lines too (web/assets/edge-lines.json)
import runpy  # noqa: E402
runpy.run_path(str(ROOT / "tools/build_edge_lines.py"), run_name="__main__")
# and Home's scroll moments (the six kinds of video, the chat wall and its real viewers): web/assets/landing/scroll.json
runpy.run_path(str(ROOT / "tools/build_scroll_lines.py"), run_name="__main__")
