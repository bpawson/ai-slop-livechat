"""web/demo/analysis.json: what demo mode (web/js/api.js) needs from the fixture video's real analysis to play the
parts of Make that come from the server: the live peek while a chat is made (the lines said and the text read off the
screen, in video order; the story) and the chat's story (acts + per-moment salience, slopchat.generate.chat_story),
which the 25 fixture chats were made before. Run from the repo root:

    .venv/bin/python tools/build_demo_analysis.py [workspace/2shortfor-5-c5677f/final/moments.json]
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from slopchat import analyze, generate  # noqa: E402

src = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "workspace/2shortfor-5-c5677f/final/moments.json")
a = analyze.load_analysis(src)
finds, seen = [], set()
for s in a.get("transcript") or []:  # what each vision batch reports (analyze._peek_batch): the creator's lines...
    text = analyze._short_quote(str(s.get("text") or "").strip())
    if len(text.split()) >= 2 and text.lower() not in seen:
        seen.add(text.lower())
        finds.append({"t": round(float(s["start"]), 1), "k": "q", "text": text[:90]})
for m in a["moments"]:  # ...and the text read off the screen (a HUD read on every frame counts once)
    text = str(m.get("onscreen_text") or "").strip()
    if text and text.lower() not in seen and not text.replace(" ", "").isdigit():
        seen.add(text.lower())
        finds.append({"t": round(float(m["t"]), 1), "k": "r", "text": text[:48]})
st = a.get("story") or {}
out = {"duration": round(float(a["duration"]), 2), "finds": sorted(finds, key=lambda x: x["t"]),
       "story": {"summary": str(st.get("summary") or "")[:280],
                 "acts": [{k: x[k] for k in ("t0", "t1", "label")} for x in st.get("acts") or []]},
       "chat_story": generate.chat_story(a)}
dest = ROOT / "web/demo/analysis.json"
dest.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
print(f"{dest.relative_to(ROOT)}: {len(finds)} finds, {len(out['chat_story']['moments'])} moments, {dest.stat().st_size} bytes")
