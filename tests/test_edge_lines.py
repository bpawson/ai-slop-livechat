"""web/assets/edge-lines.json (what each crowd says along the site's section edges) is built by
tools/build_edge_lines.py from what the site already ships: it must match a fresh build, stay small, and every line
must pass the strict safety level (the edges sit on public pages, Brain-rot by default)."""
import importlib.util, json
from pathlib import Path

from slopchat import safety

ROOT = Path(__file__).resolve().parent.parent
SHIPPED = ROOT / "web/assets/edge-lines.json"


def _tool():
    spec = importlib.util.spec_from_file_location("build_edge_lines", ROOT / "tools/build_edge_lines.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_shipped_file_is_current():
    built = _tool().build()
    assert json.loads(SHIPPED.read_text(encoding="utf-8")) == built, "run: python3 tools/build_edge_lines.py"


def test_small_and_complete():
    assert SHIPPED.stat().st_size <= 25 * 1024
    data = json.loads(SHIPPED.read_text(encoding="utf-8"))
    edges_js = (ROOT / "web/js/edges.js").read_text(encoding="utf-8")
    assert data["order"][0] == "brainrot"
    for style in data["order"]:
        assert f"{style}:" in edges_js, f"js/edges.js has no colour for {style}"
        c = data["crowds"][style]
        assert len(c["lines"]) >= 15 and len(c["reacts"]) >= 8 and len(c["names"]) >= 8 and c["cheer"] and c["replies"]
        assert set(c["ask"]) == {"upload", "price", "start", "discord"}


def test_every_line_is_strict_safe_and_short():
    data = json.loads(SHIPPED.read_text(encoding="utf-8"))
    for style, c in data["crowds"].items():
        texts = c["lines"] + c["reacts"] + c["cheer"] + c["replies"] + list(c["ask"].values())
        for t in texts:
            assert safety.check_text(t, level="strict") is None, (style, t)
            assert "@" not in t and "http" not in t.lower(), (style, t)
        for t in c["lines"] + c["reacts"] + c["cheer"] + c["replies"]:
            assert len(t) <= 30, (style, t)
        for name in c["names"]:
            assert safety.check_name(name) is None and safety.check_text(name, level="strict") is None, (style, name)
