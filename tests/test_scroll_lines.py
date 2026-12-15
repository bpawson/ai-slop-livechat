"""web/assets/landing/scroll.json (the lines of Home's scroll moments: the six kinds of video, the chat wall and its
real viewers) is built by tools/build_scroll_lines.py from what the site already ships. It must match a fresh build,
stay small, cover what web/js/home-scroll.js draws, and every line and name must pass the strict safety level."""
import importlib.util, json, re
from pathlib import Path

from slopchat import safety

ROOT = Path(__file__).resolve().parent.parent
SHIPPED = ROOT / "web/assets/landing/scroll.json"


def _tool():
    spec = importlib.util.spec_from_file_location("build_scroll_lines", ROOT / "tools/build_scroll_lines.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_shipped_file_is_current():
    assert json.loads(SHIPPED.read_text(encoding="utf-8")) == _tool().build(), "run: python3 tools/build_scroll_lines.py"


def test_small_and_complete():
    assert SHIPPED.stat().st_size <= 24 * 1024
    data = json.loads(SHIPPED.read_text(encoding="utf-8"))
    page = (ROOT / "web/index.html").read_text(encoding="utf-8")
    kinds = re.findall(r'<li class="lp-card[^"]*"[^>]*>.*?<h3>(.*?)</h3>', page.split('id="videos"')[1].split("</section>")[0], re.S)
    assert [k["kind"] for k in data["kinds"]] == [k.replace("&amp;", "&") for k in kinds], "scroll.json kinds follow #videos"
    for k in data["kinds"]:
        assert len(k["lines"]) >= 3, k["kind"]
    landing = json.loads((ROOT / "web/assets/landing/data.json").read_text(encoding="utf-8"))
    assert set(data["wall"]) == set(landing["styles"])
    assert all(len(v) >= 12 for v in data["wall"].values())
    assert len(data["real"]) >= 6


def test_real_viewers_are_the_demos_made_up_names():
    data = json.loads(SHIPPED.read_text(encoding="utf-8"))
    demo = (ROOT / "web/js/api.js").read_text(encoding="utf-8") + (ROOT / "web/js/watch.js").read_text(encoding="utf-8")
    for name, text in data["real"]:
        assert f'"{name}"' in demo and text in demo, name


def test_every_line_and_name_is_strict_safe():
    data = json.loads(SHIPPED.read_text(encoding="utf-8"))
    rows = [r for k in data["kinds"] for r in k["lines"]] + [r for v in data["wall"].values() for r in v]
    for name, colour, text in rows:
        assert re.fullmatch(r"#[0-9a-fA-F]{6}", colour), (name, colour)
        assert safety.check_text(text, level="strict") is None, text
        assert "@" not in text and "http" not in text.lower() and "\u2014" not in text, text
        assert safety.check_name(name) is None and safety.check_text(name, level="strict") is None, name
    for name, text in data["real"]:
        assert safety.check_text(text, level="strict") is None and safety.check_name(name) is None, name
