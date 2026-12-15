"""margins.png: each pack as a stack of bricks the height of its price. Black is Stripe's cut, grey the AI, yellow
what's left. What sticks out over the top is a loss. Drawn by cost.py --png from its own numbers."""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
FONT = "/usr/share/fonts/liberation/LiberationSans-{}.ttf"
INK, CONCRETE, DUST, YELLOW, YELLOW_D, BAD, PAPER = "#141413", "#8d8c88", "#b3b1aa", "#f5c400", "#d9ad00", "#9e2a1d", "#d8d6d0"
W, H = 1600, 1120


def font(size: int, bold: bool = True) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT.format("Bold" if bold else "Regular"), size)


def bricks(d: ImageDraw.ImageDraw, x0: int, y0: int, x1: int, y1: int, fill: str, line: str, bh: int = 14) -> None:
    """A run of bricks, half-offset every other row, filling the box from the bottom."""
    d.rectangle([x0, y0, x1, y1], fill=fill)
    y, odd = y1, False
    while y > y0:
        d.line([x0, y, x1, y], fill=line, width=2)
        off = (x1 - x0) // 4 if odd else 0
        for x in range(x0 + off, x1, (x1 - x0) // 2):
            if x > x0:
                d.line([x, max(y0, y - bh), x, y], fill=line, width=2)
        y, odd = y - bh, not odd


def money(v: float) -> str:
    return f"{'-' if v < 0 else '+'}${abs(v):.2f}"


def draw(rows: list[dict], out: Path, invite: tuple[int, int]) -> None:
    img = Image.new("RGB", (W, H), "#161615")
    try:  # the block's own concrete
        tex = Image.open(ROOT / "site/public/memefx/concrete-face.webp").convert("RGB").resize((W - 80, H - 80))
        img.paste(tex, (40, 40))
    except OSError:
        ImageDraw.Draw(img).rectangle([40, 40, W - 40, H - 40], fill=CONCRETE)
    d = ImageDraw.Draw(img)
    d.rectangle([40, 40, W - 40, H - 40], outline="#050505", width=6)

    d.text((90, 80), "What's left of each pack", font=font(58), fill=INK)
    d.text((92, 152), "Every minute used.  Black: Stripe.  Grey: the AI.  Yellow: what you keep.", font=font(28, False), fill=INK)

    packs = []
    for r in rows:
        if not packs or packs[-1][0] is not r["pack"]:
            packs.append((r["pack"], []))
        packs[-1][1].append(r)

    top, base = 500, 880                # the top of every bar is the full price; room above for a loss
    gw = (W - 180) // len(packs)
    bw, gap = 120, 34
    for gi, (pack, cases) in enumerate(packs):
        gx = 90 + gi * gw
        d.text((gx, 226), f"{pack.name}", font=font(34), fill=INK)
        d.text((gx + d.textlength(pack.name + "  ", font=font(34)), 228), f"${pack.price_usd} for {pack.minutes} min",
               font=font(30, False), fill=INK)
        for ci, r in enumerate(cases):
            x0 = gx + ci * (bw + gap)
            x1 = x0 + bw
            scale = (base - top) / pack.price_usd
            y_fee = base - r["fee"] * scale
            y_ai = y_fee - r["ai"] * scale
            d.rectangle([x0 - 4, top - 4, x1 + 4, base + 4], outline="#050505", width=3)  # the slot it has to fit
            d.rectangle([x0, y_fee, x1, base], fill=INK)
            bricks(d, x0, int(max(y_ai, 300)), x1, int(y_fee), "#5c5b57", "#3d3d3a")
            if r["left"] >= 0:
                d.rectangle([x0, top, x1, y_ai], fill=YELLOW)
                d.line([x0, top, x1, top], fill=YELLOW_D, width=4)
                label, colour, ly = money(r["left"]), INK, top - 52
            else:  # it doesn't fit: the AI sticks out over the top
                d.rectangle([x0, int(max(y_ai, 300)), x1, top], outline=BAD, width=5)
                label, colour, ly = money(r["left"]), BAD, int(max(y_ai, 300)) - 52
            d.text(((x0 + x1) / 2, ly), label, font=font(36), fill=colour, anchor="ma")
            name = ["normal", "worst", "worst +\ninvite"][ci]
            d.multiline_text(((x0 + x1) / 2, base + 18), name, font=font(24, False), fill=INK, anchor="ma",
                             align="center", spacing=2)

    foot = ("Normal: a US card, the AI at $0.018 a minute.\nWorst: an Australian Stripe account, an overseas card, 10% tax, the AI at "
            f"the $0.04 cost alarm.\nInvite: the {sum(invite)} bonus minutes ({invite[0]} + {invite[1]}) a first pack through an invite "
            "link hands out, all used.")
    d.multiline_text((90, H - 150), foot, font=font(24, False), fill=INK, spacing=8)
    img.save(out, optimize=True)
