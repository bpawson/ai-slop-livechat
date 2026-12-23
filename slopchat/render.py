"""Stage 3: draw the chat panel and composite it onto the video in ONE ffmpeg pass.

The panel is rendered by Pillow only when the chat changes (or while it animates) and streamed to ffmpeg as raw
RGBA on stdin, so there are no intermediate files and the video is decoded/encoded exactly once.
Every look (skin) is data in skins.json; site/src/components/chat/overlay.js draws the same thing in the browser.
green=True draws the chat on pure #00FF00 instead of the video, ready for a chroma key (green.py).
"""
from __future__ import annotations

import functools
import io
import math
import re
import subprocess
import sys
import time
import zlib
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFont

from . import green, media, settings
from .green import hex_rgb

# the AI SLOP LIVECHAT label: the site's flat safety-yellow plate with its darker bottom edge, black text (12:1)
LABEL_PLATE, LABEL_EDGE, LABEL_INK = (245, 196, 0), (217, 173, 0), (0, 0, 0)
LABEL_CONTRAST = 7.0  # paid plans pick the label's colours; its letters always stay at least this far from the plate
BADGES = {"mod": "🔧", "member": "⭐", "real": "✅", "creator": "🎥"}  # ✅ = a real viewer; 🎥 = the creator
ROLE_COLORS = {  # (on dark panels, on light panels)
    "viewer": ((176, 176, 176), (96, 96, 104)), "member": ((255, 133, 223), (176, 19, 127)),
    "mod": ((120, 150, 255), (40, 82, 214)), "real": ((255, 214, 102), (176, 116, 0)),
    "creator": ((245, 196, 0), (148, 104, 0)),  # the creator reads as the label's safety yellow (dark ochre on light panels, 5:1)
}
VIVID = {  # a colour per chatter, readable on dark / light grounds
    "dark": ["#ff4f4f", "#4f8bff", "#3ddc6a", "#ff7a3d", "#9acd32", "#ff4500", "#2ec27e", "#daa520", "#d2691e",
             "#5f9ea0", "#1e90ff", "#ff69b4", "#a26bff", "#00e68a", "#ffd23f"],
    "light": ["#c81e1e", "#1d4ed8", "#15803d", "#c2410c", "#4d7c0f", "#b91c1c", "#047857", "#a16207", "#9a3412",
              "#0e7490", "#1d4ed8", "#be185d", "#6d28d9", "#047857", "#a16207"],
}

EMOJI_RE = re.compile(
    "[\U0001F1E6-\U0001F1FF]{2}"
    "|(?:[\U0001F000-\U0001FAFF⌀-⏿☀-➿⬀-⯿‼⁉〰〽]"
    "[️\U0001F3FB-\U0001F3FF]*(?:‍[\U0001F000-\U0001FAFF☀-➿][️\U0001F3FB-\U0001F3FF]*)*)")

FONT_DIR = Path(__file__).resolve().parent / "fonts"
FONT_FILES = {  # family -> (file, has weight axis); "noto" and "arial" (the label) come from the system via fontconfig
    "inter": ("Inter-Variable.ttf", True), "nunito": ("Nunito-Variable.ttf", True),
    "mono": ("JetBrainsMono-Variable.ttf", True), "pixel": ("PressStart2P-Regular.ttf", False),
    "comic": ("Bangers-Regular.ttf", False),
}


def _fc(pattern: str) -> str | None:
    try:
        return subprocess.run(["fc-match", "-f", "%{file}", pattern], capture_output=True, text=True).stdout or None
    except OSError:
        return None


@functools.cache
def font(family: str, weight: int, size: int) -> ImageFont.FreeTypeFont:
    """A font instance per (family, weight, size); variable fonts get their weight axis set."""
    if family in FONT_FILES:
        name, variable = FONT_FILES[family]
        try:
            f = ImageFont.truetype(str(FONT_DIR / name), size)
            if variable:
                axes = f.get_variation_axes()
                vals = []
                for ax in axes:
                    n = ax["name"].lower() if isinstance(ax["name"], str) else ax["name"].decode().lower()
                    # every other axis (Inter's optical size) stays at its default: the site's font files are
                    # Google's static-optical-size subsets, so setting it to the pixel size made engine text narrower
                    v = weight if n.startswith("weight") else ax["default"]
                    vals.append(min(ax["maximum"], max(ax["minimum"], v)))
                f.set_variation_by_axes(vals)
            return f
        except (OSError, ValueError):
            pass
    style = "bold" if weight >= 650 else "medium" if weight >= 500 else "regular"
    if family == "arial":  # Arial, or what fontconfig gives for it (Liberation Sans, Arimo: Arial's metrics)
        try:
            return ImageFont.truetype(_fc(f"Arial:{'bold' if weight >= 650 else 'regular'}"), size)
        except (OSError, TypeError):
            pass
    try:
        return ImageFont.truetype(_fc(f"Noto Sans:{style}"), size)
    except (OSError, TypeError):
        return ImageFont.load_default(size)


@functools.lru_cache(maxsize=65536)
def _char_round(f: ImageFont.FreeTypeFont, ch: str) -> float:
    a = f.getlength(ch)
    return round(a) - a


def text_width(f: ImageFont.FreeTypeFont, text: str) -> float:
    """How wide the browser's canvas makes this text: shaped as Pillow shapes it (harfbuzz: kerning, ligatures),
    with each glyph's advance rounded to a whole pixel as Chrome does, so the engine wraps lines where the preview
    and the browser's MP4 do (within a pixel a word; tests/test_render.py checks it against Chrome's numbers)."""
    return f.getlength(text) + sum(_char_round(f, ch) for ch in text)


@functools.cache
def _emoji_font() -> ImageFont.FreeTypeFont | None:
    path = _fc("Noto Color Emoji")
    try:
        return ImageFont.truetype(path, 109, layout_engine=ImageFont.Layout.RAQM)  # bitmap font: 109px only
    except (OSError, TypeError, ValueError):
        return None


@functools.lru_cache(maxsize=4096)
def emoji_image(seq: str, size: int) -> Image.Image | None:
    f = _emoji_font()
    if f is None:
        return None
    canvas = Image.new("RGBA", (160 * 3, 160))
    ImageDraw.Draw(canvas).text((10, 10), seq, font=f, embedded_color=True)
    box = canvas.getbbox()
    if not box:
        return None
    g = canvas.crop(box)
    return g.resize((max(1, round(g.width * size / g.height)), size), Image.LANCZOS)


@functools.lru_cache(maxsize=1024)
def _keyed_emoji(seq: str, size: int, key: str) -> Image.Image:
    return green.key_safe_image(emoji_image(seq, size), key)


def _half_up(x: float) -> int:
    return math.floor(x + 0.5)  # not round(): Python rounds halves to even, Math.round in colors.js rounds them up


def luminance(rgb) -> float:
    """WCAG relative luminance of 0..255 RGB."""
    lin = [v / 255 / 12.92 if v / 255 <= 0.04045 else ((v / 255 + 0.055) / 1.055) ** 2.4 for v in rgb]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def contrast(a, b) -> float:
    """WCAG contrast ratio, 1 to 21."""
    la, lb = luminance(a), luminance(b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


def label_colors(plate: str, ink: str) -> tuple[tuple[int, int, int], tuple[int, int, int], tuple[int, int, int]]:
    """(plate, edge, ink) as drawn: the colours asked for when the letters read at LABEL_CONTRAST on the plate; else
    black or white letters, whichever reads better, and if even that falls short the plate is lightened (black
    letters) or darkened (white ones) just enough. The edge is the plate 11.5% darker. colors.js labelColors is
    the same maths."""
    p, i = hex_rgb(plate), hex_rgb(ink)
    if contrast(p, i) < LABEL_CONTRAST:
        i = (0, 0, 0) if contrast(p, (0, 0, 0)) >= contrast(p, (255, 255, 255)) else (255, 255, 255)
        to = 255 if i == (0, 0, 0) else 0
        for k in range(1, 51):
            if contrast(p, i) >= LABEL_CONTRAST:
                break
            p = tuple(_half_up(v + (to - v) * k / 50) for v in hex_rgb(plate))
    edge = tuple(v - _half_up(v * 0.115) for v in p)
    return tuple(p), edge, tuple(i)


def is_light(rgb: tuple[int, int, int]) -> bool:
    r, g, b = rgb
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 150


def name_hash(name: str) -> int:
    return zlib.crc32(name.encode())  # same as crc32 in chat-overlay.js


def mmss(t: float) -> str:
    return f"{int(t // 60)}:{int(t % 60):02d}"


class Panel:
    """Geometry + drawing for one video size and overlay config (skin already resolved)."""

    def __init__(self, W: int, H: int, ov: dict, chat: dict):
        o = self.o = green.keyed_overlay(settings.resolve_overlay(ov, W, H))  # on a green screen: key-safe and solid
        self.key = o.get("key_color")
        s = self.s = min(W, H) / 1080 * o["font_scale"]  # short side, so vertical video doesn't get giant text
        self.w = round(W * o["width"])
        self.h = round(H * o["bottom"]) - round(H * o["top"])
        m = round(W * o["margin"])
        self.x = W - m - self.w if o["side"] == "right" else m
        self.y = round(H * o["top"])
        self.text_px = max(6, round(o["text_size"] * s))
        self.line_h = round(self.text_px * o["line_height"])
        self.emoji_px = round(self.text_px * 1.18)
        self.pad_x, self.pad_y = round(14 * s), round(5 * s)
        self.avatar = round(28 * s) if o["avatars"] else 0
        self.gap = round(10 * s) if o["avatars"] else 0
        self.f_text = font(o["font"], o["text_weight"], self.text_px)
        self.f_name = font(o["font"], o["name_weight"], self.text_px)
        self.f_ts = font("mono" if o["font"] != "pixel" else "pixel", 500, max(6, round(self.text_px * 0.78)))
        self.text_rgb = hex_rgb(o["text_color"])
        # light or dark ground decides which name palette stays readable
        ground = hex_rgb(o["bubble_color"]) if o["bubbles"] and o["bubble_opacity"] > 0.5 else (
            hex_rgb(o["panel_color"]) if o["opacity"] > 0.5 else (20, 20, 20))
        self.light = is_light(ground)
        self.roles = {u["name"]: u for u in chat["crowd"]}
        self.stroke = round(o["outline"] * s)
        self.bub_pad = round(9 * s) if o["bubbles"] else 0
        self.bub_gap = round(6 * s) if o["bubbles"] else 0
        ls = o["label_scale"]
        self.header_h = round(max(46, 28 * ls + 18) * s)
        self.area = (0, self.header_h + round(4 * s), self.w, self.h - round(8 * s))  # x0, y0, x1, y1
        self.base = self._base(chat)
        ah = self.area[3] - self.area[1]
        mask = Image.new("L", (self.w, ah), 255)
        if o["fade_top"]:
            fade_h = min(ah, round(48 * s))
            mask.paste(Image.linear_gradient("L").resize((1, fade_h)).resize((self.w, fade_h)), (0, 0))
        self.mask = mask

    def k(self, rgb: tuple[int, int, int]) -> tuple[int, int, int]:
        """A colour as drawn: itself, or key-safe on a green screen."""
        return green.key_safe_rgb(tuple(rgb), self.key) if self.key else tuple(rgb)

    def emoji(self, seq: str, size: int) -> Image.Image | None:
        g = emoji_image(seq, size)
        return _keyed_emoji(seq, size, self.key) if g is not None and self.key else g

    def _base(self, chat: dict) -> Image.Image:
        o, s = self.o, self.s
        r = round(o["radius"] * s)
        img = Image.new("RGBA", (self.w, self.h))
        d = ImageDraw.Draw(img)
        if o["opacity"] > 0:
            d.rounded_rectangle((0, 0, self.w - 1, self.h - 1), r, fill=hex_rgb(o["panel_color"]) + (round(255 * o["opacity"]),))
        if o["header"] and o["opacity"] > 0:
            # translucent layers must be composited: ImageDraw overwrites pixels instead of blending
            lit = Image.new("RGBA", img.size)
            ld = ImageDraw.Draw(lit)
            tint = (0, 0, 0) if self.light else (255, 255, 255)
            ld.rounded_rectangle((0, 0, self.w - 1, self.header_h), r, fill=tint + (16,), corners=(True, True, False, False))
            ld.line((0, self.header_h, self.w, self.header_h), fill=tint + (38,), width=max(1, round(s)))
            img.alpha_composite(lit)
            d = ImageDraw.Draw(img)
        # the label: always present, the chat is openly AI. A flat yellow plate (= the site's Try it free button):
        # square corners, a darker bottom edge, black Arial bold
        ls = o["label_scale"]
        f = font("arial", 700, round(15 * s * ls))
        label = o["label"] or "AI SLOP LIVECHAT"
        tw = math.ceil(text_width(f, label))
        px, lh = round(10 * s * ls), round(28 * s * ls)
        edge, lw = max(2, round(3 * s * ls)), tw + 2 * round(10 * s * ls)
        x0, y0 = self.pad_x, (self.header_h - lh) // 2
        # On a green screen too the plate is this exact yellow: it sits 0.515 from the key and its edge 0.503, past
        # KEY_SAFE, and the soft edges of the black letters on it dip to 0.483, still above the 0.48 OBS keeps whole.
        plate, edge_rgb, ink = label_colors(o.get("label_color", "#f5c400"), o.get("label_ink", "#000000"))
        d.rectangle((x0, y0, x0 + lw - 1, y0 + lh - 1), fill=plate)
        d.rectangle((x0, y0 + lh - edge, x0 + lw - 1, y0 + lh - 1), fill=edge_rgb)
        d.text((x0 + px, y0 + (lh - edge) / 2), label, font=f, fill=ink, anchor="lm")
        # then the crowd's name, after a plain square dot in the same grey as the words
        sub = o["sublabel"] or f"{chat.get('label', chat['style'])} · AI-generated"
        fs = font("arial", 400, round(14 * s))
        muted = (85, 85, 92) if self.light and o["opacity"] > 0.5 else (200, 200, 208) if o["opacity"] <= 0.5 else (170, 170, 178)
        sx = x0 + lw + round(12 * s)
        dot = round(6 * s)
        dy = math.floor(self.header_h / 2 - dot / 2 + 0.5)
        d.rectangle((sx, dy, sx + dot - 1, dy + dot - 1), fill=muted)
        d.text((sx + dot + round(7 * s), self.header_h / 2), sub, font=fs, fill=muted, anchor="lm",
               stroke_width=round(2 * s) if o["opacity"] <= 0.5 else 0, stroke_fill=(0, 0, 0))
        return img

    # ---- one message row ----
    def name_color(self, user: str, role: str) -> tuple[int, int, int]:
        mode = self.o["name_colors"]
        if role in ("real", "creator"):  # real viewers and the creator always read as themselves
            return self.k(ROLE_COLORS[role][self.light])
        if mode == "vivid":
            pal = VIVID["light" if self.light else "dark"]
            return self.k(hex_rgb(pal[name_hash(user) % len(pal)]))
        if mode.startswith("#"):
            return hex_rgb(mode)  # already key-safe (keyed_overlay)
        return self.k(ROLE_COLORS.get(role, ROLE_COLORS["viewer"])[self.light])

    def _tokens(self, m: dict) -> list[tuple]:
        o = self.o
        u = self.roles.get(m["user"], {"role": "viewer"})
        toks: list[tuple] = []
        if o["timestamps"]:
            muted = (110, 110, 118) if self.light else (140, 150, 140)
            toks.append(("text", mmss(m["t"]) + " ", self.f_ts, muted))
        badge = (o["badges"] and u["role"] in BADGES) or u["role"] in ("real", "creator")
        name = ("text", m["user"] + (":" if o["colon"] else ""), self.f_name, self.name_color(m["user"], u["role"]))
        if o["colon"]:  # compact "name: text" looks put badges in front of the name
            toks += ([("emoji", BADGES[u["role"]]), ("text", " ", self.f_name, self.text_rgb)] if badge else []) + [name]
        else:
            toks += [name] + ([("text", " ", self.f_name, self.text_rgb), ("emoji", BADGES[u["role"]])] if badge else [])
        toks.append(("text", " " if o["colon"] else "  ", self.f_text, self.text_rgb))
        pos, text = 0, m["text"]
        for e in EMOJI_RE.finditer(text):
            if e.start() > pos:
                toks += [("text", w, self.f_text, self.text_rgb) for w in re.findall(r"\S+\s*|\s+", text[pos:e.start()])]
            toks.append(("emoji", e.group()))
            pos = e.end()
        toks += [("text", w, self.f_text, self.text_rgb) for w in re.findall(r"\S+\s*|\s+", text[pos:])]
        return toks

    def _width(self, tok: tuple) -> float:
        return self.emoji_px + round(2 * self.s) if tok[0] == "emoji" else text_width(tok[2], tok[1])

    def _wrap(self, toks: list[tuple], max_w: float) -> list[list[tuple]]:
        lines: list[list[tuple]] = [[]]
        x = 0.0
        for tok in toks:
            w = self._width(tok)
            if tok[0] == "text" and w > max_w:  # one giant word: hard-break it
                chunk = ""
                for ch in tok[1]:
                    if text_width(tok[2], chunk + ch) + x > max_w and (chunk or lines[-1]):
                        if chunk:
                            lines[-1].append(("text", chunk, tok[2], tok[3]))
                        lines.append([]); x = 0.0; chunk = ""
                    chunk += ch
                tok, w = ("text", chunk, tok[2], tok[3]), text_width(tok[2], chunk)
            elif x + w > max_w and lines[-1] and not (tok[0] == "text" and not tok[1].strip()):
                lines.append([]); x = 0.0
            if not lines[-1] and tok[0] == "text" and not tok[1].strip():
                continue  # no leading spaces on a wrapped line
            lines[-1].append(tok)
            x += w
        return lines

    def row(self, m: dict, reserve: int = 0) -> Image.Image:
        o, s = self.o, self.s
        bp = self.bub_pad
        x0 = self.pad_x + self.avatar + self.gap + bp
        lines = self._wrap(self._tokens(m), self.w - x0 - self.pad_x - bp - reserve)
        h = self.pad_y * 2 + len(lines) * self.line_h + 2 * bp + self.bub_gap
        img = Image.new("RGBA", (self.w, h))
        top0 = self.pad_y + bp + self.bub_gap // 2
        if o["bubbles"]:
            widths = [sum(self._width(t) for t in line) for line in lines]
            bub = Image.new("RGBA", img.size)
            ImageDraw.Draw(bub).rounded_rectangle(
                (x0 - bp, top0 - bp, min(self.w - self.pad_x, x0 + max(widths) + bp), top0 + len(lines) * self.line_h + bp),
                min(round(o["radius"] * s), (len(lines) * self.line_h + 2 * bp) // 2),
                fill=hex_rgb(o["bubble_color"]) + (round(255 * o["bubble_opacity"]),))
            img.alpha_composite(bub)
        d = ImageDraw.Draw(img)
        if self.avatar:
            u = self.roles.get(m["user"], {})
            ay = top0 + (self.line_h - self.avatar) // 2
            d.ellipse((self.pad_x, ay, self.pad_x + self.avatar, ay + self.avatar), fill=self.k(hex_rgb(u.get("avatar", "#607d8b"))))
            d.text((self.pad_x + self.avatar / 2, ay + self.avatar / 2), m["user"][:1].upper(),
                   font=font("noto", 700, round(self.avatar * 0.5)), fill=(255, 255, 255), anchor="mm")
        asc, desc = self.f_text.getmetrics()
        stroke = {"stroke_width": self.stroke, "stroke_fill": hex_rgb(o["outline_color"])} if self.stroke else {}
        for i, line in enumerate(lines):
            top = top0 + i * self.line_h
            base = top + self.line_h / 2 + (asc - desc) / 2
            x = float(x0)
            for tok in line:
                if tok[0] == "emoji":
                    g = self.emoji(tok[1], self.emoji_px)
                    if g is not None:
                        img.alpha_composite(g, (round(x + s), round(top + (self.line_h - g.height) / 2)))
                        x += g.width + round(2 * s)
                    continue
                d.text((x, base), tok[1], font=tok[2], fill=tok[3], anchor="ls", **stroke)
                x += text_width(tok[2], tok[1])
        return img

    def pin_image(self, pin: dict) -> Image.Image:
        """A pinned message: the normal row on a lit bar with a 📌, drawn over the top of the message area."""
        row = self.row({"t": pin.get("t_start", 0), "user": pin["user"], "text": pin["text"]},
                       reserve=round(self.text_px * 1.4))  # room for the 📌
        pad = round(4 * self.s)
        img = Image.new("RGBA", (self.w, row.height + 2 * pad))
        tint = (0, 0, 0) if self.light else (255, 255, 255)
        ImageDraw.Draw(img).rounded_rectangle((round(6 * self.s), 0, self.w - round(6 * self.s), img.height - 1),
                                              round(10 * self.s), fill=hex_rgb(self.o["panel_color"]) + (255 if self.key else 235,),
                                              outline=tint + (60,), width=max(1, round(self.s)))
        img.alpha_composite(row, (0, pad))
        g = self.emoji("📌", round(self.text_px * 0.95))
        if g is not None:
            img.alpha_composite(g, (self.w - g.width - round(14 * self.s), pad + round(4 * self.s)))
        return img

    # ---- whole panel ----
    def compose(self, rows: list[Image.Image], offset: float, alphas: dict[int, float] | None = None,
                pin: Image.Image | None = None) -> Image.Image:
        """rows oldest->newest; alphas: {index from the end (1 = newest): opacity} for fade-in."""
        ax0, ay0, ax1, ay1 = self.area
        ah = ay1 - ay0
        area = Image.new("RGBA", (self.w, ah))
        y = ah + round(offset)
        for k, r in enumerate(reversed(rows), 1):
            y -= r.height
            if y + r.height <= 0:
                break
            if y >= ah:
                continue
            src_y = max(0, -y)
            piece = r.crop((0, src_y, r.width, min(r.height, ah - y)))
            if alphas and k in alphas and alphas[k] < 1:
                piece.putalpha(piece.getchannel("A").point(lambda v, a=alphas[k]: round(v * a)))
            area.alpha_composite(piece, (0, max(0, y)))
        area.putalpha(ImageChops.multiply(area.getchannel("A"), self.mask))
        frame = self.base.copy()
        frame.alpha_composite(area, (ax0, ay0))
        if pin is not None:
            frame.alpha_composite(pin, (ax0, ay0))
        return frame


class Timeline:
    """Panel state at any time t.

    Same maths as site/src/components/chat/overlay.js, so a browser preview and an exported MP4 match frame for frame:
    scroll: every arrival younger than anim_ms pushes the stack down by height*(1-p)^3;
    fade:   the stack jumps, and each arrival younger than anim_ms is drawn at opacity p.
    """

    def __init__(self, panel: Panel, messages: list[dict], animate: bool | None = None, anim_ms: int | None = None,
                 pinned: list[dict] | None = None):
        self.p, self.msgs = panel, sorted(messages, key=lambda m: m["t"])
        self.pinned = pinned or []  # [{t_start, t_end, user, text}] from chat.json "pinned"
        self.pin_cache: dict[int, Image.Image] = {}
        self.pin_now: int | None = None
        animate = panel.o["animate"] if animate is None else animate
        self.dur = (panel.o["anim_ms"] if anim_ms is None else anim_ms) / 1000 if animate else 0
        self.mode = panel.o["anim"]
        self.i, self.rows, self.arrivals = 0, [], []  # arrivals: (t, height) of recent messages
        self.cache: bytes | None = None
        self.max_rows = 60

    def _anim(self, t: float) -> tuple[float, dict[int, float]]:
        if self.dur <= 0:
            return 0.0, {}
        self.arrivals = [(ta, h) for ta, h in self.arrivals if t - ta < self.dur]
        if self.mode == "fade":
            n = len(self.arrivals)
            return 0.0, {n - j: (t - ta) / self.dur for j, (ta, _) in enumerate(self.arrivals)}
        off = sum(h * (1 - (t - ta) / self.dur) ** 3 for ta, h in self.arrivals)
        return min(off, self.p.area[3] - self.p.area[1]), {}

    def image(self, t: float) -> tuple[Image.Image | None, bool]:
        changed = False
        while self.i < len(self.msgs) and self.msgs[self.i]["t"] <= t:
            m = self.msgs[self.i]
            row = self.p.row(m)
            self.arrivals.append((m["t"], row.height))
            self.rows = (self.rows + [row])[-self.max_rows:]
            self.i += 1
            changed = True
        off, alphas = self._anim(t)
        pin = next((k for k, p in enumerate(self.pinned) if p["t_start"] <= t < p["t_end"]), None)
        if pin != self.pin_now:
            self.pin_now, changed = pin, True
        settled = off == 0 and not alphas
        if not changed and settled and self.cache is not None:
            return None, False
        pin_img = None
        if pin is not None:
            if pin not in self.pin_cache:
                self.pin_cache[pin] = self.p.pin_image(self.pinned[pin])
            pin_img = self.pin_cache[pin]
        return self.p.compose(self.rows, off, alphas, pin_img), settled

    def frame_bytes(self, t: float) -> bytes:
        img, settled = self.image(t)
        if img is None:
            return self.cache
        b = img.tobytes()
        self.cache = b if settled else None
        return b


@functools.cache
def _hw_encoder() -> str:
    """First hardware H.264 encoder that actually works on this machine (tested once), else libx264."""
    tests = {"vaapi": ["-vaapi_device", "/dev/dri/renderD128", "-f", "lavfi", "-i", "color=s=256x144:d=0.2",
                       "-vf", "format=nv12,hwupload", "-c:v", "h264_vaapi"],
             "nvenc": ["-f", "lavfi", "-i", "color=s=256x144:d=0.2", "-c:v", "h264_nvenc"]}
    for name, args in tests.items():
        if subprocess.run(["ffmpeg", "-v", "error", "-y", *args, "-f", "null", "-"], capture_output=True).returncode == 0:
            return name
    return "libx264"


def _encoder_args(r: dict) -> tuple[list[str], list[str], str]:
    """(pre-input args, codec args, filter suffix) for the chosen encoder."""
    enc = _hw_encoder() if r["encoder"] == "auto" else r["encoder"]
    if enc == "vaapi":  # hardware QP runs bigger than x264 CRF at the same number
        return (["-vaapi_device", "/dev/dri/renderD128"],
                ["-c:v", "h264_vaapi", "-qp", str(r["crf"] + 4)], ",format=nv12,hwupload")
    if enc == "nvenc":
        return [], ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", str(r["crf"] + 3), "-pix_fmt", "yuv420p"], ""
    return [], ["-c:v", "libx264", "-preset", r["preset"], "-crf", str(r["crf"]), "-pix_fmt", "yuv420p"], ""


def render_video(video: Path, chat: dict, cfg: dict, out: Path, start: float = 0.0,
                 duration: float | None = None, quiet: bool = False, green_screen: bool = False) -> Path:
    """The video with the chat burned in; green_screen: the chat alone on #00FF00 (the video's size, length and
    sound), drawn key-safe with a solid panel so OBS's Chroma Key at its defaults leaves it readable."""
    info = media.probe(video)
    ov, r = cfg["overlay"], cfg["render"]
    if green_screen:
        ov = green.green_overlay(ov)
    dur = min(duration or info["duration"], info["duration"] - start)
    if dur <= 0:
        raise ValueError(f"start {start}s is past the end of the video ({info['duration']:.1f}s)")
    enc = _hw_encoder() if r["encoder"] == "auto" else r["encoder"]
    try:
        return _render(video, chat, ov, {**r, "encoder": enc}, info, out, start, dur, duration is None, quiet)
    except RuntimeError:
        if r["encoder"] != "auto" or enc == "libx264":
            raise
        if not quiet:  # some inputs (10-bit, odd sizes, >4K) trip hardware encoders: redo on the CPU
            print(f"{enc} encoder failed, retrying with libx264", file=sys.stderr)
        return _render(video, chat, ov, {**r, "encoder": "libx264"}, info, out, start, dur, duration is None, quiet)


def _render(video, chat, ov, r, info, out, start, dur, whole, quiet) -> Path:
    W, H = info["width"], info["height"]
    panel = Panel(W, H, ov, chat)
    tl = Timeline(panel, chat["messages"], pinned=chat.get("pinned"))
    fps = ov["fps"]
    n = math.ceil(dur * fps)
    pre, codec, suffix = _encoder_args(r)
    even = "" if W % 2 == 0 and H % 2 == 0 else f",crop={W - W % 2}:{H - H % 2}:0:0"  # 4:2:0 needs even sizes
    audio = ["-c:a", "copy"] if r["audio"] == "copy" and start == 0 and whole else ["-c:a", "aac", "-b:a", "192k"]
    ground, mix, tags = "[0:v]", "", []
    if panel.key:  # the chat on the key colour: composited in RGB, then converted once to BT.709 and tagged so,
        # so OBS and editors decode the ground back to exactly the key colour
        ground = f"color=c=0x{panel.key.lstrip('#')}:s={W}x{H}:r={fps}:d={dur:.3f},format=gbrp[key];[key]"
        mix = ":format=gbrp"
        even += (",scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,"
                 "setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv")
        tags =["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]
    cmd = (["ffmpeg", "-y", "-v", "error", "-stats"] + pre
           + ["-ss", f"{start:.3f}", "-t", f"{dur:.3f}", "-i", str(video),
              "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{panel.w}x{panel.h}", "-framerate", str(fps), "-i", "pipe:0",
              "-filter_complex", f"{ground}[1:v]overlay={panel.x}:{panel.y}:eof_action=pass{mix}{even}{suffix}[v]",
              "-map", "[v]", "-map", "0:a?"] + codec + tags + audio + ["-movflags", "+faststart", str(out)])
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.DEVNULL if quiet else None)
    t0 = time.time()
    try:
        for k in range(n):
            proc.stdin.write(tl.frame_bytes(start + k / fps))
        proc.stdin.close()
    except BrokenPipeError:
        pass
    if proc.wait() != 0:
        raise RuntimeError(f"ffmpeg failed (exit {proc.returncode}) with encoder {r['encoder']}")
    if not quiet:
        print(f"\nrendered {dur:.1f}s in {time.time() - t0:.1f}s ({dur / max(0.01, time.time() - t0):.2f}x realtime)",
              file=sys.stderr)
    return out


def render_still(video: Path, chat: dict, cfg: dict, t: float, out: Path) -> Path:
    info = media.probe(video)
    png = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t:.3f}", "-i", str(video), "-frames:v", "1",
                          "-f", "image2pipe", "-c:v", "png", "-"], capture_output=True, check=True).stdout
    frame = Image.open(io.BytesIO(png)).convert("RGBA")
    panel = Panel(info["width"], info["height"], cfg["overlay"], chat)
    tl = Timeline(panel, chat["messages"], animate=False, pinned=chat.get("pinned"))
    img, _ = tl.image(t)
    frame.alpha_composite(img, (panel.x, panel.y))
    frame.convert("RGB").save(out, quality=92)
    return out
