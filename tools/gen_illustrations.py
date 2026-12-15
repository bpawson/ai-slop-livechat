"""Generate, slice and optimise the AI Slop Livechat illustration set.

Two sheet generations make the whole set (see the image-gen skill: batch assets that share a treatment, keep the
raw sheets, slice by arithmetic):

  mascot  1536x1024, 3 cols x 2 rows: the chat-bubble mascot in six poses        (images/generations)
  scenes  1536x1024, 3 cols x 2 rows: six product scenes starring the same mascot (images/edits, mascot sheet as
          the reference image so the character stays the same)

Raw sheets are kept in tools/illustrations_raw/ (recutting is free, regenerating is not). Cut assets land in
web/assets/illustrations/<name>.webp + <name>.png with manifest.json (sizes + alt text), and the same data as
web/js/illustrations.js (imported by ui.js illustration()).

Later pieces made for single cards (PRECUT below: three more Slop poses and the trophy) were generated as their own
1024x1024 sheets (poses.png, trophy.png, kept in tools/illustrations_raw/) and cut by hand at their display size.
`cut` never recuts them; it lists them in the manifest with the sizes of the shipped files.

usage:
  .venv/bin/python tools/gen_illustrations.py generate mascot [--quality medium] [--model gpt-image-2.5-flare]
  .venv/bin/python tools/gen_illustrations.py generate scenes
  .venv/bin/python tools/gen_illustrations.py cut            # slice every raw sheet that exists + write manifest
  .venv/bin/python tools/gen_illustrations.py manifest       # rewrite manifest + illustrations.js only (no image touched)
  .venv/bin/python tools/gen_illustrations.py cost           # print the spend log

The OpenAI key is read from $OPENAI_API_KEY or ~/.openai-key (one line, optionally KEY=value). Never printed.
"""
from __future__ import annotations

import argparse
import base64
import io
import json
import os
import sys
import time
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "tools" / "illustrations_raw"
OUT = ROOT / "web" / "assets" / "illustrations"
COST_LOG = RAW / "cost-log.jsonl"
JS_OUT = ROOT / "web" / "js" / "illustrations.js"

# Rough list-price estimates in USD per image (1536x1024). The API does not return a price, so this is an estimate
# logged next to the token usage it does return. Adjust if the owner's billing says otherwise.
EST_USD = {"low": 0.016, "medium": 0.063, "high": 0.25, "xhigh": 0.40, "max": 0.60, "auto": 0.063}

STYLE = (
    "Flat vector sticker illustration, clean and polished, like a modern app's onboarding art. "
    "Bold rounded shapes, consistent thick dark plum outlines (#1c1233), simple cel shading with one soft highlight per "
    "shape. Limited palette only: toxic slime green (#5bfd28), violet (#8b6cff), sky blue (#5ab0ff), warm gold (#ffd23f), "
    "aqua teal (#2fe0d0), lime (#a3ff12) and off-white (#f7f3ff). Playful, slightly chaotic 'chat bubbles everywhere' "
    "energy, friendly and funny, never creepy. Made to sit on a very dark indigo web page, so shapes use bright or light "
    "fills inside the dark outline and there are no large dark areas. FULLY TRANSPARENT BACKGROUND: no backdrop, no "
    "floor, no ground shadow, no frame, no vignette, no colour wash behind the figures. "
    "NO TEXT, NO LETTERS, NO WORDS, NO NUMBERS, NO LOGOS, no brand marks; speech bubbles contain only simple shapes "
    "such as three dots, a heart, a sparkle, a flame, a tiny smiley or squiggle lines."
)

MASCOT = (
    "Character: 'Slop', a chubby, friendly speech-bubble creature. Its body IS a rounded hot-pink speech bubble "
    "(#5bfd28) with a short pointed tail at the bottom left, a soft lighter-green highlight on the top left, two big "
    "glossy oval eyes with white sparkles, a wide happy open mouth, tiny round pink cheeks, short stubby arms and two "
    "little feet. A small four-pointed gold sparkle star (#ffd23f) always floats just above its head like a halo: the "
    "mark that says it is an AI. Same character in every cell: same proportions, same colours, same outline weight, "
    "same size."
)

PROMPTS = {
    "mascot": (
        f"{STYLE} {MASCOT} "
        "Layout: a character sheet laid out as a GRID of 3 columns and 2 rows, 6 equal cells. Each pose is centred in "
        "its own cell with a wide empty transparent margin all around it, nothing crosses into another cell, no "
        "borders or dividing lines between cells, every pose drawn at the SAME scale (the body about half the cell "
        "height). "
        "Row 1, left: waving hello with one arm, big smile. "
        "Row 1, middle: curious, peeking at a small floating rounded video card with a white play triangle on it. "
        "Row 1, right: celebrating, both arms up, jumping, with a burst of tiny colourful confetti and mini chat bubbles. "
        "Row 2, left: asleep, eyes closed, sitting, with three small floating pastel dots drifting up (no letters). "
        "Row 2, middle: puzzled and lost, shrugging, holding an unplugged cable with a plug, one small floating blank "
        "pastel bubble beside it. "
        "Row 2, right: pointing confidently to the right with one arm, a small sparkle at the fingertip."
    ),
    "scenes": (
        f"{STYLE} The slime-green speech-bubble mascot from the reference image appears in several scenes: keep it exactly "
        "the same character (same slime-green bubble body, tail, eyes, gold sparkle above its head), same outline weight. "
        "Layout: a GRID of 3 columns and 2 rows, 6 equal cells, each a separate small spot illustration centred in "
        "its own cell with a wide empty transparent margin all around it; nothing crosses into another cell, no "
        "borders or dividing lines between cells, all six at a similar visual size. "
        "Row 1, left (pick your video): the mascot pulling a big rounded video file card out of an open laptop, the "
        "card is sky blue with a white play triangle and film-strip holes along its edges. "
        "Row 1, middle (the crowd watches): a rounded video screen in violet, beside it a tall column of many small "
        "speech bubbles in slime green, magenta, teal and gold streaming upward, several tiny round bubble-creatures in "
        "different colours peeking over the screen edge reacting with hearts, flames and sparkles. "
        "Row 1, right (export and share): a teal video card flying out of a box with motion swooshes, splitting into a "
        "tall phone shape and a bright green rectangle panel, small arrows and sparkles. "
        "Row 2, left (real viewers join in): a small crowd of three simple round friendly person heads in gold and "
        "off-white, each with a gold speech bubble holding a heart or a star, mixing with two pink AI speech bubbles, "
        "the mascot high-fiving one of them. "
        "Row 2, middle (all set up): the mascot giving a thumbs up next to a big clipboard checklist with three lime "
        "tick marks in round boxes, a few confetti pieces. "
        "Row 2, right (empty): an empty rounded chat window in violet with faint dashed outline bubbles, the mascot "
        "peeking shyly from behind its lower corner, a tiny gold sparkle."
    ),
}

# name, sheet, row, col, alt text (alt is written for use as a meaningful image; decorative use should pass alt="")
CELLS = [
    ("mascot-wave", "mascot", 0, 0, "Slop, the slime-green chat-bubble mascot with a gold AI sparkle over its head, waving hello."),
    ("mascot-curious", "mascot", 0, 1, "Slop the chat-bubble mascot peeking curiously at a floating video card."),
    ("mascot-celebrate", "mascot", 0, 2, "Slop the chat-bubble mascot jumping for joy in a burst of confetti and tiny chat bubbles."),
    ("mascot-sleep", "mascot", 1, 0, "Slop the chat-bubble mascot dozing peacefully."),
    ("mascot-lost", "mascot", 1, 1, "Slop the chat-bubble mascot shrugging, holding an unplugged cable."),
    ("mascot-point", "mascot", 1, 2, "Slop the chat-bubble mascot pointing to the right."),
    ("pick-video", "scenes", 0, 0, "The mascot pulls a video card out of a laptop: pick a video from your computer."),
    ("crowd-watches", "scenes", 0, 1, "A video screen with a stream of colourful chat bubbles beside it while tiny bubble creatures react: the AI crowd watches your video."),
    ("export-share", "scenes", 0, 2, "A video card flies out of a box towards a phone and a green panel: export and share."),
    ("real-viewers", "scenes", 1, 0, "Smiling gold viewer faces with heart and star chat bubbles above two slime-green chat-bubble mascots high-fiving: real viewers join the AI chat."),
    ("setup-done", "scenes", 1, 1, "The mascot gives a thumbs up next to a checklist with every box ticked: all set up."),
    ("empty-chat", "scenes", 1, 2, "An empty chat window with dashed placeholder bubbles and the mascot peeking out from behind it."),
]
GRID = {"mascot": (2, 3), "scenes": (2, 3)}  # rows, cols
# shipped as cut by hand (see the docstring): name, sheet, alt. poses.png is 2x2: mic, showrunner / wave (spare), listen
PRECUT = [
    ("mascot-mic", "poses", "Slop the chat-bubble mascot talking excitedly into a microphone, sound waves coming off it."),
    ("mascot-listen", "poses", "Slop the chat-bubble mascot with a hand cupped behind its ear, listening closely."),
    ("mascot-showrunner", "poses", "Slop the chat-bubble mascot as the showrunner, in a headset and holding a clipboard."),
    ("slop-trophy", "trophy", "Slop the chat-bubble mascot holding a gold medal with a tick on it high over its head."),
]
MAX_SIDE = 640          # 2x a ~320 CSS-px display slot
TARGET_BYTES = 150_000


def api_key() -> str:
    k = os.environ.get("OPENAI_API_KEY", "").strip()
    if not k:
        p = Path.home() / ".openai-key"
        if p.exists():
            k = p.read_text().strip().splitlines()[0].strip()
            if "=" in k:
                k = k.split("=", 1)[1].strip().strip('"').strip("'")
    if not k:
        sys.exit("No OpenAI key: set OPENAI_API_KEY or write it to ~/.openai-key")
    return k


def log_cost(entry: dict) -> None:
    RAW.mkdir(parents=True, exist_ok=True)
    with COST_LOG.open("a") as f:
        f.write(json.dumps(entry) + "\n")


def generate(sheet: str, quality: str, model: str, size: str = "1536x1024") -> Path:
    import httpx

    key = api_key()
    prompt = PROMPTS[sheet]
    headers = {"Authorization": f"Bearer {key}"}
    t0 = time.time()
    if sheet == "scenes":
        ref = RAW / "mascot.png"
        if not ref.exists():
            sys.exit("Generate the mascot sheet first: the scenes use it as the reference image.")
        files = [("image[]", ("mascot.png", ref.read_bytes(), "image/png"))]
        data = {"model": model, "prompt": prompt, "size": size, "quality": quality, "background": "transparent",
                "output_format": "png", "n": "1"}
        r = httpx.post("https://api.openai.com/v1/images/edits", headers=headers, data=data, files=files, timeout=600)
    else:
        body = {"model": model, "prompt": prompt, "size": size, "quality": quality, "background": "transparent",
                "output_format": "png", "n": 1}
        r = httpx.post("https://api.openai.com/v1/images/generations", headers=headers, json=body, timeout=600)
    took = round(time.time() - t0, 1)
    entry = {"ts": int(time.time()), "sheet": sheet, "model": model, "quality": quality, "size": size,
             "status": r.status_code, "seconds": took, "est_usd": EST_USD.get(quality, 0.1) if r.is_success else 0}
    if not r.is_success:
        entry["error"] = r.text[:400]
        log_cost(entry)
        sys.exit(f"generation failed ({r.status_code}): {r.text[:400]}")
    j = r.json()
    entry["usage"] = j.get("usage")
    log_cost(entry)
    png = base64.b64decode(j["data"][0]["b64_json"])
    RAW.mkdir(parents=True, exist_ok=True)
    out = RAW / f"{sheet}.png"
    if out.exists():  # keep the previous take
        out.rename(RAW / f"{sheet}.{int(out.stat().st_mtime)}.png")
    out.write_bytes(png)
    im = Image.open(io.BytesIO(png))
    alpha_min = im.getchannel("A").getextrema()[0] if im.mode == "RGBA" else 255
    print(f"{sheet}: {im.size} {im.mode} in {took}s, est ${entry['est_usd']}, usage={entry['usage']}")
    if alpha_min == 255:  # the gate from the image-gen skill: transparent was requested, opaque came back
        print("WARNING: the sheet came back fully opaque (no transparency). Refuse it and retry.")
    return out


def save_optimised(im: Image.Image, name: str) -> dict:
    OUT.mkdir(parents=True, exist_ok=True)
    webp = OUT / f"{name}.webp"
    png = OUT / f"{name}.png"
    for q in (84, 78, 70, 62, 55):
        im.save(webp, "WEBP", quality=q, alpha_quality=90, method=6)
        if webp.stat().st_size <= TARGET_BYTES:
            break
    # PNG fallback: 256-colour palette with alpha (libimagequant if Pillow has it, else fast octree)
    try:
        pal = im.quantize(colors=256, method=Image.Quantize.LIBIMAGEQUANT, dither=Image.Dither.FLOYDSTEINBERG)
    except Exception:
        pal = im.quantize(colors=256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG)
    pal.save(png, optimize=True)
    if png.stat().st_size > TARGET_BYTES * 1.6:  # still huge: shrink the fallback (rarely served)
        small = im.copy()
        small.thumbnail((int(im.width * 0.75), int(im.height * 0.75)), Image.LANCZOS)
        small.quantize(colors=200, method=Image.Quantize.FASTOCTREE).save(png, optimize=True)
    return {"webp": f"/assets/illustrations/{webp.name}", "png": f"/assets/illustrations/{png.name}",
            "webp_bytes": webp.stat().st_size, "png_bytes": png.stat().st_size}


def shipped(name: str, sheet: str, alt: str) -> dict | None:
    """A manifest entry read from the files already in web/assets/illustrations (no image is touched)."""
    webp, png = OUT / f"{name}.webp", OUT / f"{name}.png"
    if not (webp.exists() and png.exists()):
        print(f"skip {name}: not shipped")
        return None
    with Image.open(webp) as im:
        w, h = im.size
    return {"alt": alt, "width": w, "height": h, "sheet": sheet, "webp": f"/assets/illustrations/{webp.name}",
            "png": f"/assets/illustrations/{png.name}", "webp_bytes": webp.stat().st_size, "png_bytes": png.stat().st_size}


def new_manifest() -> dict:
    return {"generated_by": "tools/gen_illustrations.py", "style": "flat vector sticker, transparent background",
            "usage": "<picture><source srcset=WEBP type=image/webp><img src=PNG width height alt></picture> "
                     "or ui.js illustration(name, {alt})", "items": {}}


def write_manifest(manifest: dict) -> None:
    for name, sheet, alt in PRECUT:
        entry = shipped(name, sheet, alt)
        if entry:
            manifest["items"][name] = entry
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    # the same data as an ES module, so ui.js illustration() needs no fetch (and knows width/height up front)
    data = {k: {"alt": v["alt"], "w": v["width"], "h": v["height"]} for k, v in manifest["items"].items()}
    JS_OUT.write_text("// Generated by tools/gen_illustrations.py cut. Do not edit by hand.\n"
                      "// name -> { alt, w, h }; files: /assets/illustrations/<name>.webp (+ .png fallback)\n"
                      f"export const ILLUSTRATIONS = {json.dumps(data, indent=2)};\n")
    print(f"manifest: {len(manifest['items'])} items -> {OUT / 'manifest.json'}")


def manifest_only() -> None:
    manifest = new_manifest()
    for name, sheet, _row, _col, alt in CELLS:
        entry = shipped(name, sheet, alt)
        if entry:
            manifest["items"][name] = entry
    write_manifest(manifest)


def cut() -> None:
    manifest = new_manifest()
    for name, sheet, row, col, alt in CELLS:
        src = RAW / f"{sheet}.png"
        if not src.exists():
            print(f"skip {name}: no {src.name}")
            continue
        sh = Image.open(src).convert("RGBA")
        rows, cols = GRID[sheet]
        cw, ch = sh.width / cols, sh.height / rows
        box = (round(col * cw), round(row * ch), round((col + 1) * cw), round((row + 1) * ch))
        cell = sh.crop(box)
        a = cell.getchannel("A").point(lambda v: 255 if v > 24 else 0)
        bbox = a.getbbox()
        if not bbox:
            print(f"skip {name}: empty cell")
            continue
        edge = bbox[0] <= 1 or bbox[1] <= 1 or bbox[2] >= cell.width - 1 or bbox[3] >= cell.height - 1
        if edge:
            print(f"WARNING {name}: artwork touches the cell edge, it may be clipped; check the raw sheet")
        art = cell.crop(bbox)
        pad = round(max(art.size) * 0.04)
        canvas = Image.new("RGBA", (art.width + pad * 2, art.height + pad * 2), (0, 0, 0, 0))
        canvas.paste(art, (pad, pad))
        canvas.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
        files = save_optimised(canvas, name)
        manifest["items"][name] = {"alt": alt, "width": canvas.width, "height": canvas.height, "sheet": sheet, **files}
        print(f"{name}: {canvas.size} webp {files['webp_bytes'] // 1024} KB png {files['png_bytes'] // 1024} KB"
              + ("  (edge!)" if edge else ""))
    write_manifest(manifest)


def cost() -> None:
    if not COST_LOG.exists():
        print("no generations logged")
        return
    total, n = 0.0, 0
    for line in COST_LOG.read_text().splitlines():
        e = json.loads(line)
        n += 1
        total += e.get("est_usd", 0)
        print(f"{time.strftime('%Y-%m-%d %H:%M', time.localtime(e['ts']))}  {e['sheet']:7} {e['model']:22} "
              f"{e['quality']:7} {e['status']}  ~${e.get('est_usd', 0):.3f}  {e.get('seconds') or '?'}s")
    print(f"{n} calls, estimated total ~${total:.2f}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    g = sub.add_parser("generate")
    g.add_argument("sheet", choices=sorted(PROMPTS))
    g.add_argument("--quality", default="medium")
    g.add_argument("--model", default="gpt-image-2.5-flare")
    sub.add_parser("cut")
    sub.add_parser("manifest")
    sub.add_parser("cost")
    args = ap.parse_args()
    if args.cmd == "generate":
        generate(args.sheet, args.quality, args.model)
    elif args.cmd == "cut":
        cut()
    elif args.cmd == "manifest":
        manifest_only()
    else:
        cost()
