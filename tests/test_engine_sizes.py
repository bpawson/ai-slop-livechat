"""web/js/engine-sizes.js mirrors the engine's room sizing (Make's "See the room" preview): same numbers, always."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

from slopchat import generate, showrunner

JS = Path(__file__).resolve().parent.parent / "web/js/engine-sizes.js"


@pytest.mark.skipif(not shutil.which("node"), reason="node isn't installed")
def test_js_sizes_match_the_engine():
    grid = [(m, h, r, c) for m in (0.5, 1, 4.9, 5, 12, 19.9, 20, 45, 180) for h in (0, 0.2, 0.25, 0.6, 0.8, 1)
            for r in (0, 0.05, 0.4, 0.5, 0.7, 1) for c in (8, 15, 30, 45, 60)]
    script = (f"import('{JS.as_uri()}').then((m) => process.stdout.write(JSON.stringify({{aud: m.AUDIENCE, "
              f"sizes: {json.dumps(grid)}.map(([a, b, c, d]) => m.planSizes(a, b, c, d))}})))")
    out = json.loads(subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True,
                                    check=True, timeout=30).stdout)
    assert out["aud"] == {k: {"viewers": v["viewers"], "chatters": v["crowd"]} for k, v in generate.AUDIENCE.items()}
    for args, js in zip(grid, out["sizes"]):
        assert js == showrunner.sizes(*args), args
