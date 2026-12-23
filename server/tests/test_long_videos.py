"""Long videos (found by scripts/loadtest.py on a 3-hour Pro video): the chat editor refused to save the creator's own
generated chat, because the engine had given two drive-by viewers the same name."""
from __future__ import annotations

import json
import random

from conftest import login, upload_all, wait_for

from app import engine
from app.worker import chat_path


def test_editor_saves_a_chat_with_thousands_of_drive_by_viewers(client, tmp_path):
    login(client)
    r = client.post("/api/jobs", json={"duration_s": 30, "interval": 4, "style": "wholesome"})
    job = r.json()
    upload_all(client, job, tmp_path)
    assert client.post(f"/api/jobs/{job['id']}/start").status_code == 200
    j = wait_for(client, job["id"], lambda j: j["state"] in ("done", "failed"))
    assert j["state"] == "done", j
    chat = json.loads(chat_path(job["id"], 1).read_text())
    # what a 3-hour video's generation does: the real engine's drive-by viewers, ~1,900 of them
    gen = engine.mod().generate
    style = engine.load_preset("wholesome")
    drive = gen.DriveBys(style, random.Random(5), chat["crowd"], share=1.0, grow=True)
    for k in range(2500):
        who = drive.maybe(k * 0.01)
        if who and k % 5 == 0:
            chat["messages"].append({"t": min(29.0, k * 0.01), "user": who, "text": "hi chat", "kind": "filler"})
    chat["messages"].sort(key=lambda m: m["t"])
    assert len(chat["crowd"]) > 1500
    chat_path(job["id"], 1).write_text(json.dumps(chat))
    r = client.post(f"/api/jobs/{job['id']}/chat", json={"generation": 1, "chat": {
        "crowd": chat["crowd"], "messages": chat["messages"], "pinned": []}})
    assert r.status_code == 200, r.text
