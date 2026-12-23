"""The load test's smoke run, end to end: the real server (uvicorn subprocess) against the fake OpenAI, 2 simulated
users x 1 short job (sign-in, upload, analysis, chat, restyle, editor save, window redo), then the ledger, disk and
log audits. ~6-10 s. The full scenarios: `python scripts/loadtest.py` (server/deploy/DEPLOY.md, section 10)."""
from __future__ import annotations

import json
import shutil
import subprocess
import sys

import pytest
from conftest import SERVER


@pytest.mark.skipif(not (shutil.which("ffmpeg") and shutil.which("ffprobe")), reason="needs ffmpeg")
def test_loadtest_smoke(tmp_path):
    r = subprocess.run([sys.executable, str(SERVER / "scripts" / "loadtest.py"), "--smoke", "--out", str(tmp_path)],
                       capture_output=True, text=True, timeout=180)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-3000:]
    rep = json.loads((tmp_path / "report.json").read_text())[0]
    assert rep["pass"] and rep["jobs"]["outcomes"] == {"chat": 2}
    assert rep["jobs"]["restyle"] == {"done": 2} and rep["jobs"]["redo"] == {"200": 2}
    assert rep["audit"]["ledger"]["ok"] and rep["audit"]["disk"]["ok"] and not rep["audit"]["stuck"]
    assert rep["fake"]["requests"]["chat"] > 0 and not rep["fake"]["invalid"]
    assert rep["audit"]["spend"]["recorded_pct"] == 100.0  # every dollar OpenAI would bill reached spend_daily
    assert (tmp_path / "report.md").exists()


def test_loadtest_refuses_a_non_local_openai(tmp_path):
    """The driver can never point the server at the real API."""
    sys.path.insert(0, str(SERVER / "scripts"))
    import loadtest
    with pytest.raises(SystemExit, match="local fake"):
        loadtest.Server(tmp_path, "https://api.openai.com/v1")
