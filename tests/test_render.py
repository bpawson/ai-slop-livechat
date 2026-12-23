"""Render edge cases on synthetic videos (needs ffmpeg; no API calls)."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

from slopchat import media, render, settings

pytestmark = pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg not installed")

CHAT = {
    "style": "brainrot", "label": "Brain-rot", "accent": "#a3ff12",
    "crowd": [{"name": "sigmaking", "role": "viewer", "avatar": "#e91e63"},
              {"name": "goofygremlin", "role": "mod", "avatar": "#3f51b5"},
              {"name": "toilet_enjoyer", "role": "member", "avatar": "#009688"},
              {"name": "real_viewer", "role": "real", "avatar": "#ff9800"}],
    "messages": [
        {"t": 0.1, "user": "sigmaking", "text": "W 🔥🔥", "kind": "ai"},
        {"t": 0.3, "user": "goofygremlin", "text": "timeout if u miss again 💀👨‍💻🇦🇺", "kind": "ai"},
        {"t": 0.5, "user": "toilet_enjoyer", "text": "a" * 90, "kind": "filler"},
        {"t": 0.7, "user": "real_viewer", "text": "hi from the drop page", "kind": "real"},
        {"t": 0.9, "user": "unknown_user", "text": "not in the crowd list", "kind": "ai"},
    ] + [{"t": 1.0 + i * 0.05, "user": "sigmaking", "text": f"spam {i}", "kind": "spam"} for i in range(30)],
}

CASES = {  # name: (ffmpeg input args, expected output WxH)
    "landscape_audio": (["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=3", "-f", "lavfi", "-i", "sine=d=3",
                         "-c:a", "aac", "-shortest"], (1280, 720)),
    "vertical": (["-f", "lavfi", "-i", "testsrc2=s=720x1280:r=30:d=3"], (720, 1280)),
    "odd_size": (["-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=3", "-vf", "scale=641:361"], (640, 360)),
    "rotated": (None, (360, 640)),
    "tiny": (["-f", "lavfi", "-i", "testsrc2=s=320x180:r=24:d=1.5"], (320, 180)),
}


def make(tmp_path, name):
    args, _ = CASES[name]
    out = tmp_path / f"{name}.mkv"
    if name == "rotated":
        base = tmp_path / "land.mp4"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=3",
                        "-c:v", "libx264", "-pix_fmt", "yuv420p", str(base)], check=True)
        out = tmp_path / "rotated.mp4"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-display_rotation", "90", "-i", str(base), "-c", "copy",
                        str(out)], check=True)
        return out
    codec = ["-c:v", "ffv1"]  # lossless, allows odd sizes
    subprocess.run(["ffmpeg", "-v", "error", "-y", *args, *codec, str(out)], check=True)
    return out


@pytest.mark.parametrize("name", list(CASES))
@pytest.mark.parametrize("encoder", ["libx264", "auto"])
def test_render_edge_cases(tmp_path, name, encoder):
    video = make(tmp_path, name)
    cfg = settings.load(sets=[f"render.encoder={encoder}"], cwd_config=False)
    out = render.render_video(video, CHAT, cfg, tmp_path / "out.mp4", quiet=True)
    info = media.probe(out)
    assert (info["width"], info["height"]) == CASES[name][1]
    assert abs(info["duration"] - media.probe(video)["duration"]) < 0.25


def test_portrait_layout_applies_only_to_untouched_keys():
    ov = settings.load(cwd_config=False)["overlay"]
    p = settings.resolve_overlay(ov, 1080, 1920)
    assert p["side"] == "left" and p["width"] == settings.PORTRAIT_OVERLAY["width"]
    custom = settings.resolve_overlay({**ov, "width": 0.4}, 1080, 1920)
    assert custom["width"] == 0.4
    assert settings.resolve_overlay(ov, 1920, 1080) == ov


def test_still_and_timeline_seek_back(tmp_path):
    video = make(tmp_path, "vertical")
    cfg = settings.load(cwd_config=False)
    out = render.render_still(video, CHAT, cfg, 2.0, tmp_path / "still.jpg")
    assert out.exists() and out.stat().st_size > 5000
    # panels for many rows never exceed the panel area and empty chats render
    panel = render.Panel(720, 1280, cfg["overlay"], CHAT)
    img = render.Timeline(panel, [], True, 140).image(5.0)[0]
    assert img.size == (panel.w, panel.h)


def test_start_past_end_is_an_error(tmp_path):
    video = make(tmp_path, "tiny")
    with pytest.raises(ValueError):
        render.render_video(video, CHAT, settings.load(cwd_config=False), tmp_path / "x.mp4", start=10, quiet=True)


def test_web_skins_in_sync():
    """The site's skins.js is generated from skins.json + settings; regenerate with tools/sync_skins.py."""
    import importlib.util
    from pathlib import Path
    root = Path(__file__).resolve().parent.parent
    spec = importlib.util.spec_from_file_location("sync_skins", root / "tools/sync_skins.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert (root / "site/src/components/chat/skins.js").read_text() == mod.body, "run: python3 tools/sync_skins.py"


@pytest.mark.parametrize("skin", list(settings.SKINS))
def test_every_skin_renders(skin):
    cfg = settings.load(sets=[f"overlay.skin={skin}"], cwd_config=False)
    for W, H in ((1920, 1080), (1080, 1920)):
        panel = render.Panel(W, H, cfg["overlay"], CHAT)
        tl = render.Timeline(panel, CHAT["messages"])
        img, _ = tl.image(1.2)  # mid-animation
        assert img.size == (panel.w, panel.h) and img.getbbox()


def test_skin_precedence():
    ov = settings.load(sets=["overlay.skin=purple", "overlay.colon=false"], cwd_config=False)["overlay"]
    r = settings.resolve_overlay(ov, 1920, 1080)
    assert r["font"] == "inter" and r["colon"] is False  # skin value, then the user's override wins


def test_pinned_message_and_creator_role():
    chat = {**CHAT, "crowd": CHAT["crowd"] + [{"name": "TheCreator", "role": "creator", "avatar": "#ff335c"}],
            "messages": CHAT["messages"] + [{"t": 1.1, "user": "TheCreator", "text": "hi chat", "kind": "creator"}],
            "pinned": [{"t_start": 1.0, "t_end": 2.0, "user": "TheCreator", "text": "drop predictions below"}]}
    cfg = settings.load(cwd_config=False)
    panel = render.Panel(1920, 1080, cfg["overlay"], chat)
    assert panel.name_color("TheCreator", "creator") == render.ROLE_COLORS["creator"][0]
    tl = render.Timeline(panel, chat["messages"], animate=False, pinned=chat["pinned"])
    with_pin, _ = tl.image(1.5)
    assert tl.pin_now == 0
    without, _ = render.Timeline(panel, chat["messages"], animate=False).image(1.5)
    assert with_pin.tobytes() != without.tobytes()      # the pin bar is drawn
    tl.image(2.5)
    assert tl.pin_now is None                            # and goes away after t_end


def test_text_is_as_wide_as_in_the_browser():
    """The engine measures text the way Chrome's canvas does (the preview and the browser's MP4), so its lines wrap
    in the same places. Before: Inter's optical size followed the pixel size (4% narrower at 21 px) and glyph
    advances weren't rounded (a long line about 3% narrower), so engine renders wrapped differently."""
    rows = json.loads((Path(__file__).parent / "fixtures/chrome_text_widths.json").read_text())["rows"]
    by: dict[str, list[float]] = {}
    for fam, w, px, text, chrome in rows:
        by.setdefault(fam, []).append(abs(render.text_width(render.font(fam, w, px), text) - chrome))
    for fam, errs in by.items():
        assert sum(errs) / len(errs) < 1, fam                 # under a pixel on average
        assert sum(e <= 1 for e in errs) / len(errs) >= 0.8, fam
        assert max(errs) < 5, fam                             # kerning rounding on long lines, at worst


def test_engine_wraps_where_the_browser_does():
    """A line that wrapped differently before the fix: Chrome puts "friend" on the next line at 720p."""
    chat = {"style": "dynamic", "label": "Dynamic", "crowd": [{"name": "lime_lad", "role": "member", "avatar": "#3f51b5"}],
            "messages": [{"t": 1.0, "user": "lime_lad", "text": "who taught him to build like that, genuinely asking for a friend",
                          "kind": "ai"}]}
    ov = {**settings.load(cwd_config=False)["overlay"], "badges": False}
    p = render.Panel(1280, 720, ov, chat)
    lines = p._wrap(p._tokens(chat["messages"][0]), p.w - (p.pad_x + p.avatar + p.gap) - p.pad_x)
    assert ["".join(t[1] for t in ln if t[0] == "text").strip() for ln in lines][-1] == "friend"
