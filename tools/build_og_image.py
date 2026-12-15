"""Build the brand share image and the landing hero poster from the real product.

  web/assets/og/og-default.png   1200x630 Open Graph / Twitter card: a frame of the sample clip with the chat
                                 panel drawn by slopchat/render.py (the same renderer the exporter uses)
  web/assets/landing/poster.jpg  the hero video's poster frame (shown before the 5.5 MB clip loads)

usage: .venv/bin/python tools/build_og_image.py      (needs ffmpeg + Pillow)
"""
import io
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from slopchat import render, settings  # noqa: E402

CLIP = ROOT / "web/assets/landing/clip.mp4"
DATA = ROOT / "web/assets/landing/data.json"
POSTER_T = 20.0  # keep in sync with POSTER_T in web/index.html
GROUND, BRAND, TEXT, MUTED = (13, 18, 14), (91, 253, 40), (242, 246, 241), (154, 163, 155)


def frame_at(t: float) -> Image.Image:
    png = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t:.3f}", "-i", str(CLIP), "-frames:v", "1",
                          "-f", "image2pipe", "-c:v", "png", "-"], capture_output=True, check=True).stdout
    return Image.open(io.BytesIO(png)).convert("RGBA")


def with_chat(t: float, W: int = 1920, H: int = 1080) -> Image.Image:
    """The clip frame at t, upscaled, with the brain-rot chat panel as it looks at t (crisp text at 1080p)."""
    chat = json.loads(DATA.read_text())["styles"]["brainrot"]["hero"]
    chat.setdefault("crowd", [])
    chat.setdefault("style", "brainrot")
    ov = settings.load()["overlay"]
    ov.update(width=0.36, top=0.06, bottom=0.94, font_scale=1.5, margin=0.015)
    frame = frame_at(t).resize((W, H), Image.LANCZOS)
    panel = render.Panel(W, H, ov, chat)
    img, _ = render.Timeline(panel, chat["messages"], animate=False).image(t)
    frame.alpha_composite(img, (panel.x, panel.y))
    return frame


def rounded(img: Image.Image, r: int) -> Image.Image:
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, img.width - 1, img.height - 1), r, fill=255)
    out = img.copy()
    out.putalpha(mask)
    return out


def og():
    W, H = 1200, 630
    card = Image.new("RGBA", (W, H), GROUND + (255,))
    # soft brand glow, like the site's background
    glow = Image.new("RGBA", (W, H))
    ImageDraw.Draw(glow).ellipse((W - 760, -420, W + 360, 420), fill=BRAND + (60,))
    card.alpha_composite(glow.filter(ImageFilter.GaussianBlur(120)))

    shot = with_chat(POSTER_T + 2).resize((736, 414), Image.LANCZOS)
    sx, sy = W - shot.width - 44, (H - shot.height) // 2 + 34
    shadow = Image.new("RGBA", (W, H))
    ImageDraw.Draw(shadow).rounded_rectangle((sx + 4, sy + 22, sx + shot.width - 4, sy + shot.height + 26), 22, fill=(0, 0, 0, 170))
    card.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(18)))
    card.alpha_composite(rounded(shot, 20), (sx, sy))

    d = ImageDraw.Draw(card)
    # brand pill
    f_pill = render.font("inter", 800, 22)
    label = "AI SLOP LIVECHAT"
    tw = d.textlength(label, font=f_pill)
    d.rounded_rectangle((56, 56, 56 + tw + 36, 56 + 44), 22, fill=BRAND)
    d.text((56 + 18, 56 + 22), label, font=f_pill, fill=(255, 255, 255), anchor="lm")
    # headline, left column
    f_ts = render.font("mono", 600, 20)
    f_who = render.font("inter", 500, 22)
    d.text((56, 150), "[00:00.4]", font=f_ts, fill=(138, 131, 163))
    d.text((56 + 118, 147), "sigmaking", font=f_who, fill=MUTED)
    f_h = render.font("inter", 900, 64)
    y = 186
    for line, accent in (("Your VOD", None), ("deserves", None), ("a ", "chat.")):
        d.text((54, y), line, font=f_h, fill=TEXT)
        if accent:
            d.text((54 + d.textlength(line, font=f_h), y), accent, font=f_h, fill=BRAND)
        y += 72
    f_sub = render.font("inter", 500, 24)
    for i, line in enumerate(("A fake, openly-AI live chat", "for videos that were never live.")):
        d.text((56, 430 + i * 34), line, font=f_sub, fill=MUTED)
    d.text((56, 540), "10 free minutes · no card", font=render.font("inter", 700, 22), fill=(255, 214, 102))

    out = ROOT / "web/assets/og/og-default.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    # a 256-colour palette keeps it ~150 KB (link-preview crawlers time out on big images); dithering hides banding
    card.convert("RGB").quantize(256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG).save(out, optimize=True)
    print(out, out.stat().st_size // 1024, "KB")


def poster():
    out = ROOT / "web/assets/landing/poster.jpg"
    frame_at(POSTER_T).convert("RGB").save(out, quality=82, optimize=True, progressive=True)
    print(out, out.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    og()
    poster()
