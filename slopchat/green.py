"""Green-screen exports: the chat drawn on pure #00FF00 so a creator can key it out in OBS or an editor.

OBS's Chroma Key at its defaults (Similarity 400, Smoothness 80) removes every colour whose chroma is within
0.48 of the key, however dark or bright it is, so a see-through panel (dark green on the key) or a green name
vanishes and the text floats. green_overlay() asks the renderer for a solid panel and for every colour it draws
to sit at least KEY_SAFE away from the key, its soft edges included (blend_distance). site/src/components/chat/green.js is the same maths.
"""
from __future__ import annotations

import functools
import math

from PIL import Image

GREEN = "#00FF00"
GREEN_RGB = (0, 255, 0)

# OBS obs-filters chroma key: BT.709 video-range Cb/Cr of 0..1 RGB, distance in the (Cr, Cb) plane
CB = (-0.100644, -0.338572, 0.439216, 0.501961)
CR = (0.439216, -0.398942, -0.040274, 0.501961)
KEY_SAFE = 0.5  # greys sit 0.523 from green; OBS's default cut-off plus its soft edge is 0.48


def hex_rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def _chroma(rgb) -> tuple[float, float]:
    r, g, b = rgb
    return (CR[0] * r / 255 + CR[1] * g / 255 + CR[2] * b / 255 + CR[3],
            CB[0] * r / 255 + CB[1] * g / 255 + CB[2] * b / 255 + CB[3])


def _len(x: float, y: float) -> float:
    return math.sqrt(x * x + y * y)  # not hypot: sqrt rounds the same in JavaScript, so green.js agrees exactly


def key_distance(rgb, key: str = GREEN) -> float:
    """How far a colour is from the key, as OBS measures it."""
    (a, b), (ka, kb) = _chroma(rgb), _chroma(hex_rgb(key))
    return _len(a - ka, b - kb)


def blend_distance(rgb, key: str = GREEN) -> float:
    """The nearest the key gets to the colour or any mix of it with a grey (its soft edge on a dark panel, or
    the colour sample 4:2:0 video shares between it and its neighbours). Every grey has the same chroma, so
    that's the line from the colour to neutral; for a yellow it dips closer to green than the yellow itself."""
    (a, b), (ka, kb) = _chroma(rgb), _chroma(hex_rgb(key))
    dx, dy = CR[3] - a, CB[3] - b
    dd = dx * dx + dy * dy
    t = min(1.0, max(0.0, ((ka - a) * dx + (kb - b) * dy) / dd)) if dd else 0.0
    return _len(a + t * dx - ka, b + t * dy - kb)


KR, KB = 0.2126, 0.0722  # BT.709 luma weights


def _clamp(v: float) -> int:
    return min(255, max(0, math.floor(v + 0.5)))


def _luma(c) -> float:
    return KR * c[0] + (1 - KR - KB) * c[1] + KB * c[2]


def _from_chroma(y: float, cr: float, cb: float) -> tuple[float, float, float]:
    """_chroma() backwards at a given brightness (luma 0..255)."""
    pr, pb = (cr - CR[3]) * 255 / 224, (cb - CB[3]) * 255 / 224
    r, b = y + 2 * (1 - KR) * pr * 255, y + 2 * (1 - KB) * pb * 255
    return r, (y - KR * r - KB * b) / (1 - KR - KB), b


@functools.lru_cache(maxsize=65536)
def key_safe_rgb(rgb: tuple[int, int, int], key: str = GREEN) -> tuple[int, int, int]:
    """The colour itself when it and its mixes with greys stay KEY_SAFE from the key (blend_distance), else the
    least change that does. First its chroma is pushed straight away from the key at the same brightness (the
    hue turns a little, the label's yellow goes a touch warmer, but it stays as strong); a colour that can't go
    that way (a bright green) is mixed toward the grey of its own brightness instead (it stays as light or dark
    as it was, it just loses its green)."""
    rgb = tuple(rgb)
    if blend_distance(rgb, key) >= KEY_SAFE:
        return rgb
    y, d0 = _luma(rgb), key_distance(rgb, key)
    (ca, cb), (ka, kb) = _chroma(rgb), _chroma(hex_rgb(key))
    if d0 > 1e-6:
        for i in range(60):
            f = (max(d0, KEY_SAFE) + i * 0.004) / d0
            out = tuple(_clamp(v) for v in _from_chroma(y, ka + (ca - ka) * f, kb + (cb - kb) * f))
            if abs(_luma(out) - y) >= 24:  # out of range at this brightness
                break
            if blend_distance(out, key) >= KEY_SAFE:
                return out
    a, d = (ca - ka, cb - kb), (CR[3] - ca, CB[3] - cb)  # to the key, and on to neutral
    dd, ad, aa = d[0] * d[0] + d[1] * d[1], a[0] * d[0] + a[1] * d[1], a[0] * a[0] + a[1] * a[1]
    k = (-ad + math.sqrt(max(0.0, ad * ad - dd * (aa - KEY_SAFE * KEY_SAFE)))) / dd if dd else 1.0
    while True:  # past the key's circle the rest of the way to grey stays outside it; rounding can land a hair short
        out = tuple(math.floor(v + min(1.0, k) * (y - v) + 0.5) for v in rgb)
        if k >= 1 or blend_distance(out, key) >= KEY_SAFE:
            return out
        k += 0.01


def key_safe(h: str, key: str = GREEN) -> str:
    """key_safe_rgb for '#rrggbb'."""
    return "#" + "".join(f"{v:02x}" for v in key_safe_rgb(hex_rgb(h), key))


def green_overlay(ov: dict, solid: bool = True) -> dict:
    """The overlay settings for drawing on the key colour. solid: panels and bubbles fully opaque (default)."""
    return {**ov, "key_color": GREEN, "key_solid": solid}


def keyed_overlay(o: dict) -> dict:
    """What the renderer draws with on the key: key-safe colours and (key_solid) an opaque panel and bubbles."""
    key = o.get("key_color")
    if not key:
        return o
    k = functools.partial(key_safe, key=key)

    def label(name: str, dflt: str) -> str:
        # the label's own yellow stays exact (its letters' soft edges dip to 0.483, still whole in OBS: see
        # render.Panel._base); a plate or ink someone picked is made key-safe like every other colour
        v = o.get(name, dflt).lower()
        return v if v == dflt else k(v)

    out = {**o, "panel_color": k(o["panel_color"]), "bubble_color": k(o["bubble_color"]),
           "text_color": k(o["text_color"]), "outline_color": k(o["outline_color"]),
           "label_color": label("label_color", "#f5c400"), "label_ink": label("label_ink", "#000000"),
           "name_colors": k(o["name_colors"]) if o["name_colors"].startswith("#") else o["name_colors"]}
    if o.get("key_solid", True):
        out.update(opacity=1.0 if o["opacity"] > 0 else 0.0, bubble_opacity=1.0 if o["bubble_opacity"] > 0 else 0.0)
    return out


def key_safe_image(img: Image.Image, key: str = GREEN) -> Image.Image:
    """Every drawn pixel of an RGBA image made key-safe (for what isn't drawn in a colour we chose: emoji)."""
    px = [(*key_safe_rgb((r, g, b), key), a) if a else (r, g, b, a) for r, g, b, a in img.get_flattened_data()]
    out = Image.new("RGBA", img.size)
    out.putdata(px)
    return out
