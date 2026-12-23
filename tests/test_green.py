"""Green-screen exports and the chat label: OBS's default Chroma Key must leave the chat readable, and the site
renderer (site/src/components/chat/) must do the same maths and draw the same label as slopchat/render.py.
Needs ffmpeg for the export test and node for the cross-checks against the site's JavaScript (else skipped)."""
import inspect
import json
import math
import shutil
import subprocess
from pathlib import Path

import pytest
from PIL import Image

from slopchat import green, render, settings

ROOT = Path(__file__).resolve().parent.parent
CHAT_DIR = ROOT / "site/src/components/chat"
OBS_CUT, OBS_FULL = 0.40, 0.48  # OBS defaults: Similarity 400 removes below 0.40, Smoothness 80 fades up to 0.48
GRID = [(r, g, b) for r in range(0, 256, 17) for g in range(0, 256, 17) for b in range(0, 256, 17)]
CHAT = {
    "style": "dynamic", "label": "Dynamic", "accent": "#ff4fd8",
    "crowd": [{"name": "pixelCat67", "role": "mod", "avatar": "#4caf50"}, {"name": "lime_lad", "role": "member", "avatar": "#76ff03"},
              {"name": "TheCreator", "role": "creator", "avatar": "#ff335c"}, {"name": "realone", "role": "real", "avatar": "#00e676"}],
    "messages": [{"t": 0.2, "user": "pixelCat67", "text": "W 🍀🟩💚", "kind": "ai"},
                 {"t": 0.4, "user": "lime_lad", "text": "green screen check", "kind": "ai"},
                 {"t": 0.6, "user": "TheCreator", "text": "hi chat 🎥", "kind": "creator"},
                 {"t": 0.8, "user": "realone", "text": "from the drop page", "kind": "real"},
                 {"t": 1.0, "user": "nobody", "text": "vivid " * 8, "kind": "ai"}],
    "pinned": [{"t_start": 0.5, "t_end": 9, "user": "TheCreator", "text": "pinned 🥦"}],
}


def node(script: str):
    if not shutil.which("node"):
        pytest.skip("node not installed")
    out = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True, cwd=CHAT_DIR)
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout)


# ---- the maths ----
def test_obs_distance():
    assert green.key_distance((0, 255, 0)) == 0
    for grey in ((0, 0, 0), (128, 128, 128), (255, 255, 255)):
        assert green.key_distance(grey) == pytest.approx(0.5232, abs=1e-4)  # every grey is the same distance away
    assert OBS_FULL < green.KEY_SAFE < green.key_distance((128, 128, 128))
    # the yellow plate is far enough itself, but its soft edge on black dips closer: that's what blend_distance sees
    assert green.key_distance(render.LABEL_PLATE) > green.KEY_SAFE > green.blend_distance(render.LABEL_PLATE)
    for c in GRID:
        assert green.blend_distance(c) <= green.key_distance(c) + 1e-12
        if c[0] == c[1] == c[2]:
            assert green.blend_distance(c) == pytest.approx(green.key_distance(c), abs=1e-12)


def test_key_safe_is_the_least_change():
    y = lambda v: 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
    for c in GRID:
        out = green.key_safe_rgb(c)
        assert green.blend_distance(out) >= green.KEY_SAFE, (c, out)
        if green.blend_distance(c) >= green.KEY_SAFE:
            assert out == c
        else:
            assert abs(y(out) - y(c)) < 24, (c, out)  # keeps its brightness
    # the plate goes a touch warmer and stays strong; a bright green goes a pale grey-green, as bright as it was
    r, g, b = green.key_safe_rgb(render.LABEL_PLATE)
    assert r >= 245 and 175 <= g < 196 and b < 10
    out = green.key_safe_rgb((0, 255, 0))
    assert max(out) - min(out) < 12


def test_site_maths_is_the_same():
    js = node(f"""
      import {{ keySafeRgb, keyDistance, blendDistance, KEY_SAFE, GREEN }} from './green.js';
      const grid = {json.dumps(GRID)};
      console.log(JSON.stringify({{ safe: grid.map((c) => keySafeRgb(c)), d: grid.map((c) => keyDistance(c)), b: grid.map((c) => blendDistance(c)), KEY_SAFE, GREEN }}));
    """)
    assert js["KEY_SAFE"] == green.KEY_SAFE and js["GREEN"] == green.GREEN
    assert [tuple(c) for c in js["safe"]] == [green.key_safe_rgb(c) for c in GRID]
    assert js["d"] == [green.key_distance(c) for c in GRID]  # to the last bit
    assert js["b"] == [green.blend_distance(c) for c in GRID]


@pytest.mark.parametrize("skin", list(settings.SKINS))
def test_keyed_overlay_is_solid_and_safe(skin):
    ov = settings.load(sets=[f"overlay.skin={skin}"], cwd_config=False)["overlay"]
    k = green.keyed_overlay(green.green_overlay(ov))
    assert k["opacity"] in (0.0, 1.0) and k["bubble_opacity"] in (0.0, 1.0)
    for name in ("panel_color", "bubble_color", "text_color", "outline_color"):
        assert green.key_distance(green.hex_rgb(k[name])) >= green.KEY_SAFE
    see_through = green.keyed_overlay(green.green_overlay(ov, solid=False))
    assert see_through["opacity"] == ov["opacity"]
    assert green.keyed_overlay(ov) is ov  # not on a green screen: untouched
    js = node(f"""
      import {{ keyedOverlay, greenOverlay }} from './green.js';
      console.log(JSON.stringify(keyedOverlay(greenOverlay({json.dumps(ov)}))));
    """)
    assert js == json.loads(json.dumps(k))


# ---- what gets drawn ----
@pytest.mark.parametrize("skin", list(settings.SKINS))
def test_every_drawn_pixel_survives_obs(skin):
    """Every fully drawn pixel of the green-screen panel (pin and emoji included) is kept whole by OBS's
    default key. Chosen colours are at least KEY_SAFE away; anti-aliased blends between two of them (the black
    letters on the yellow plate) can sit a hair under, never under the 0.48 OBS keeps whole."""
    cfg = settings.load(sets=[f"overlay.skin={skin}"], cwd_config=False)
    p = render.Panel(1920, 1080, green.green_overlay(cfg["overlay"]), CHAT)
    img, _ = render.Timeline(p, CHAT["messages"], animate=False, pinned=CHAT["pinned"]).image(2.0)
    opaque = {(r, g, b) for r, g, b, a in img.get_flattened_data() if a == 255}
    worst = min(green.key_distance(c) for c in opaque)
    assert worst >= OBS_FULL, (skin, worst)
    if p.o["opacity"] > 0:  # the panel itself is solid: its middle is opaque
        assert img.getpixel((p.w // 2, p.h // 2))[3] == 255


def test_label_is_the_yellow_plate():
    cfg = settings.load(cwd_config=False)
    p = render.Panel(1920, 1080, cfg["overlay"], CHAT)
    plate = {p.base.getpixel((p.pad_x + 2, y))[:3] for y in range(p.header_h // 2 - 8, p.header_h // 2 - 4)}
    assert render.LABEL_PLATE in plate
    lh = round(28 * p.s * p.o["label_scale"])
    y_edge = (p.header_h - lh) // 2 + lh - 1
    assert p.base.getpixel((p.pad_x + 2, y_edge))[:3] == render.LABEL_EDGE  # the darker bottom edge
    slime = [(91, 253, 40), (118, 255, 84), (3, 20, 0)]
    assert not slime_in(p.base, slime)
    on_green = render.Panel(1920, 1080, green.green_overlay(cfg["overlay"]), CHAT)  # the same exact yellow there
    assert on_green.base.getpixel((p.pad_x + 2, p.header_h // 2 - 6))[:3] == render.LABEL_PLATE
    assert render.ROLE_COLORS["creator"][0] == render.LABEL_PLATE


def slime_in(img: Image.Image, cols) -> bool:
    return any(px[:3] in cols for px in img.get_flattened_data() if px[3])


def test_site_draws_the_same_label():
    """colors.js, fonts.js and overlay.js carry the same label as render.py (the pixels are compared in a real
    browser by the page checker and the green-screen card; this keeps the numbers from drifting)."""
    js = node("""
      import { LABEL, ROLE_COLORS } from './colors.js';
      import { LABEL_FONT } from './fonts.js';
      console.log(JSON.stringify({ LABEL, ROLE_COLORS, LABEL_FONT }));
    """)
    hx = lambda c: "#" + "".join(f"{v:02x}" for v in c)
    assert js["LABEL"] == {"plate": hx(render.LABEL_PLATE), "edge": hx(render.LABEL_EDGE), "ink": hx(render.LABEL_INK)}
    assert js["ROLE_COLORS"] == {k: [hx(a), hx(b)] for k, (a, b) in render.ROLE_COLORS.items()}
    assert js["LABEL_FONT"].startswith("Arial")
    src = (CHAT_DIR / "overlay.js").read_text() + (CHAT_DIR / "colors.js").read_text()
    for gone in ("BRAND", "DRIPS", "5bfd28", "76ff54", "slime"):
        assert gone not in src
    assert "accent" not in (CHAT_DIR / "overlay.js").read_text()  # the dot is plain grey now, like render.py
    assert "accent" not in inspect.getsource(render.Panel._base)


# ---- the export ----
@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg not installed")
def test_green_screen_export_keys_at_obs_defaults(tmp_path):
    video = tmp_path / "in.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=2", "-f", "lavfi",
                    "-i", "sine=d=2", "-c:v", "libx264", "-c:a", "aac", "-shortest", str(video)], check=True)
    cfg = settings.load(sets=["render.encoder=libx264"], cwd_config=False)
    out = render.render_video(video, CHAT, cfg, tmp_path / "g.mp4", quiet=True, green_screen=True)
    probe = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_streams", "-of", "json", str(out)],
                                      capture_output=True, check=True).stdout)["streams"]
    v = next(s for s in probe if s["codec_type"] == "video")
    assert (v["color_space"], v["color_primaries"], v["color_transfer"], v["color_range"]) == ("bt709",) * 3 + ("tv",)
    assert any(s["codec_type"] == "audio" for s in probe)  # the video's sound comes along, for lining up
    W, H = 1280, 720
    p = render.Panel(W, H, green.green_overlay(cfg["overlay"]), CHAT)
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", "1.5", "-i", str(out), "-frames:v", "1", "-vf",
                          "scale=in_color_matrix=bt709:in_range=tv:flags=accurate_rnd+full_chroma_int,format=rgb24",
                          "-f", "rawvideo", "-"], capture_output=True, check=True).stdout
    px = lambda x, y: tuple(raw[(y * W + x) * 3:(y * W + x) * 3 + 3])
    assert green.key_distance(px(20, 20)) < 0.01 and max(abs(a - b) for a, b in zip(px(20, 20), (0, 255, 0))) <= 2
    # ffmpeg's chromakey at OBS's default cut-off (ffmpeg measures U/V distance on a scale sqrt(2) smaller)
    sim, blend = OBS_CUT / math.sqrt(2), (OBS_FULL - OBS_CUT) / math.sqrt(2)
    alpha = subprocess.run(["ffmpeg", "-v", "error", "-ss", "1.5", "-i", str(out), "-frames:v", "1", "-vf",
                            f"chromakey=0xAD2A1A:{sim}:{blend}:yuv=1,format=yuva420p,alphaextract,format=gray",
                            "-f", "rawvideo", "-"], capture_output=True, check=True).stdout
    a = lambda x, y: alpha[y * W + x]
    assert a(20, 20) == 0                                  # the key goes
    inside = [a(x, y) for y in range(p.y + 12, p.y + p.h - 12) for x in range(p.x + 12, p.x + p.w - 12)]
    # the whole panel stays: label, text, emoji and all. The only softening is on the thin edges of yellow
    # letters at 720p, where 4:2:0 video shares one colour sample between a yellow pixel and its dark neighbours
    print(f"panel kept whole: {sum(v == 255 for v in inside) / len(inside):.3%}, lowest {min(inside)}")
    assert sum(v == 255 for v in inside) / len(inside) > 0.995
    assert min(inside) >= 200


# ---- the label's own colours (paid plans): always readable, the same in the browser and the engine ----
LABEL_PAIRS = [(f"#{p:06x}", f"#{i:06x}") for p in (0xf5c400, 0x777777, 0x1a1a1a, 0xff00ff, 0x00ff00, 0xffffff, 0x000000,
                                                    0x3366cc, 0xe0115f, 0x808080, 0x7f7f7f)
               for i in (0x000000, 0xffffff, 0x888888, 0xf5c400, 0x202020)]


def test_label_colours_stay_readable():
    assert render.label_colors("#f5c400", "#000000") == (render.LABEL_PLATE, render.LABEL_EDGE, render.LABEL_INK)
    for plate, ink in LABEL_PAIRS:
        p, edge, i = render.label_colors(plate, ink)
        assert render.contrast(p, i) >= render.LABEL_CONTRAST, (plate, ink)
        if render.contrast(green.hex_rgb(plate), green.hex_rgb(ink)) >= render.LABEL_CONTRAST:
            assert (p, i) == (green.hex_rgb(plate), green.hex_rgb(ink))  # readable already: exactly what was picked
        assert all(e <= v for e, v in zip(edge, p))


def test_site_guards_the_label_the_same():
    js = node(f"""
      import {{ labelColors }} from './colors.js';
      console.log(JSON.stringify({json.dumps(LABEL_PAIRS)}.map(([p, i]) => labelColors(p, i))));
    """)
    hx = lambda c: "#" + "".join(f"{v:02x}" for v in c)
    for (plate, ink), got in zip(LABEL_PAIRS, js):
        p, edge, i = render.label_colors(plate, ink)
        assert (got["plate"], got["edge"], got["ink"]) == (hx(p), hx(edge), hx(i)), (plate, ink)


def test_label_colours_on_green():
    cfg = settings.load(cwd_config=False)
    ov = green.green_overlay({**cfg["overlay"], "label_color": "#00ff00", "label_ink": "#00e000"})
    p = render.Panel(1920, 1080, ov, CHAT)
    plate = p.base.getpixel((p.pad_x + 2, p.header_h // 2 - 6))[:3]
    assert green.blend_distance(plate) >= green.KEY_SAFE  # a green plate is moved off the key like every colour
    js = node("""
      import { keyedOverlay, GREEN } from './green.js';
      console.log(JSON.stringify(keyedOverlay({ key_color: GREEN, panel_color: '#000000', bubble_color: '#000000',
        text_color: '#ffffff', outline_color: '#000000', name_colors: 'role', opacity: 1, bubble_opacity: 1,
        label_color: '#00ff00', label_ink: '#00e000' })));
    """)
    keyed = green.keyed_overlay(ov)
    assert (js["label_color"], js["label_ink"]) == (keyed["label_color"], keyed["label_ink"])
