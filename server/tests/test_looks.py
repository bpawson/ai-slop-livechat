"""Your saved looks on the account (/api/looks): signed in only, strictly cleaned, the label's colours only on a plan
that may restyle the label, at most 12, the browser's looks imported once with no duplicates, CSRF and rate limits,
in the data download and gone with the account."""
from conftest import give_minutes, login

from app import looks, ratelimit

MINE = {"skin": "terminal", "panel_color": "#112233", "side": "left", "width": 0.3, "text_size": 24}


def put(client, name, o, **kw):
    return client.put(f"/api/looks/{name}", json={"o": o, **kw})


def test_signed_in_only(client):
    assert client.get("/api/looks").status_code == 401
    assert put(client, "a", MINE).status_code == 401
    assert client.delete("/api/looks/a").status_code == 401
    assert client.post("/api/looks/import", json={"looks": []}).status_code == 401


def test_save_list_replace_delete(client):
    login(client, "looks@example.com")
    assert client.get("/api/looks").json() == {"looks": [], "max": 12}
    r = put(client, "  My   stream look ", MINE)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["saved"] == "My stream look" and d["replaced"] is False and d["dropped"] is None
    assert d["looks"][0]["name"] == "My stream look" and d["looks"][0]["o"] == MINE
    # the same name, case aside, replaces it
    d = put(client, "my STREAM look", {**MINE, "side": "right"}).json()
    assert d["replaced"] is True and len(d["looks"]) == 1 and d["looks"][0]["name"] == "my STREAM look"
    assert d["looks"][0]["o"]["side"] == "right"
    put(client, "Second", {"skin": "comic"}, at=1)
    names = [x["name"] for x in client.get("/api/looks").json()["looks"]]
    assert names == ["my STREAM look", "Second"]  # newest first (at: an older browser look sorts after)
    # names with a slash or spaces travel in the path
    assert put(client, "a/b c", {"skin": "arcade"}).status_code == 200
    assert client.delete("/api/looks/A%2Fb%20C").status_code == 200
    assert client.delete("/api/looks/my%20stream%20look").json()["looks"][0]["name"] == "Second"
    assert client.delete("/api/looks/nope").status_code == 404


def test_only_known_keys_and_real_colours(client):
    login(client, "strict@example.com")
    o = {**MINE, "evil": "<script>", "label": "NOT AI", "label_scale": 0.1, "fps": 60, "text_color": "red",
         "bubble_color": "#ABCDEF", "outline_color": "#12345", "width": 99, "radius": 3.7, "header": "yes",
         "skin": "neon", "name_colors": "#FFAA00", "sublabel": "  hi\x00 there  "}
    kept = put(client, "x", o).json()["looks"][0]["o"]
    for k in ("evil", "label", "label_scale", "fps", "text_color", "outline_color", "header"):
        assert k not in kept, k
    assert "skin" not in kept  # an unknown skin is dropped, never echoed
    assert kept["bubble_color"] == "#abcdef" and kept["name_colors"] == "#ffaa00"
    assert kept["width"] == 1.0 and kept["radius"] == 4 and kept["sublabel"] == "hi there"
    assert put(client, "x", "not an object").status_code == 422
    assert put(client, "x", {f"k{i}": 1 for i in range(81)}).status_code == 422
    assert put(client, "   ", MINE).status_code == 422
    assert put(client, "n" * 80, MINE).json()["saved"] == "n" * 30
    assert put(client, "later", MINE, at=10 ** 12).json()["looks"][0]["at"] <= looks.db.now()


def test_label_colours_only_where_the_plan_allows(client):
    login(client, "free@example.com")
    o = {**MINE, "label_color": "#ff0000", "label_ink": "#ffffff"}
    kept = put(client, "free", o).json()["looks"][0]["o"]
    assert "label_color" not in kept and "label_ink" not in kept
    give_minutes("free@example.com", 60, kind="pack")  # a pack holder may restyle the label
    kept = put(client, "paid", o).json()["looks"][0]["o"]
    assert kept["label_color"] == "#ff0000" and kept["label_ink"] == "#ffffff"


def test_twelve_at_most_the_oldest_makes_room(client):
    login(client, "many@example.com")
    for i in range(12):
        assert put(client, f"Look {i}", {"width": 0.1 + i / 100}, at=100 + i).json()["dropped"] is None
    d = put(client, "Look 12", {"width": 0.5}).json()
    assert d["dropped"] == "Look 0" and len(d["looks"]) == 12 and d["looks"][0]["name"] == "Look 12"
    # replacing one by name never pushes another out
    assert put(client, "look 5", {"width": 0.6}).json()["dropped"] is None


def test_import_once_without_duplicates(client):
    login(client, "import@example.com")
    put(client, "Stream", MINE)
    browser = [{"name": "Stream", "o": MINE, "at": 5},                  # the same look: skipped
               {"name": "stream", "o": {"skin": "comic"}, "at": 4},     # a different look, a taken name: numbered
               {"name": "Comic copy", "o": {"skin": "comic"}, "at": 3},  # the same as the one above: skipped
               {"name": "Bubbles", "o": {"skin": "bubbles", "nope": 1}, "at": 2}]
    r = client.post("/api/looks/import", json={"looks": browser})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["added"] == ["stream 2", "Bubbles"] and d["results"] == ["same", "added", "same", "added"]
    assert [x["name"] for x in d["looks"]] == ["Stream", "stream 2", "Bubbles"]
    # offered again by mistake: nothing new
    d = client.post("/api/looks/import", json={"looks": browser}).json()
    assert d["added"] == [] and d["results"] == ["same"] * 4 and len(d["looks"]) == 3
    assert client.post("/api/looks/import", json={"looks": ["junk"]}).status_code == 422
    assert client.post("/api/looks/import", json={"looks": [{"o": {}}]}).status_code == 422
    assert client.post("/api/looks/import", json={"looks": [{"name": "x", "o": {}}] * 13}).status_code == 422


def test_import_never_pushes_a_look_out(client):
    login(client, "full@example.com")
    for i in range(11):
        put(client, f"L{i}", {"width": 0.1 + i / 100})
    d = client.post("/api/looks/import", json={"looks": [{"name": "a", "o": {"skin": "comic"}},
                                                          {"name": "b", "o": {"skin": "arcade"}}]}).json()
    assert d["added"] == ["a"] and d["results"] == ["added", "no_room"] and len(d["looks"]) == 12


def test_cross_site_writes_are_blocked(client):
    login(client, "csrf@example.com")
    evil = {"Origin": "https://evil.example"}
    assert client.put("/api/looks/x", json={"o": MINE}, headers=evil).status_code == 403
    assert client.delete("/api/looks/x", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403
    assert client.post("/api/looks/import", json={"looks": []}, headers=evil).status_code == 403
    assert client.get("/api/looks").json()["looks"] == []


def test_writes_are_rate_limited(client, monkeypatch):
    login(client, "fast@example.com")
    monkeypatch.setitem(ratelimit.LIMITS, "looks_write_user", (3, 3600))
    for i in range(3):
        assert put(client, f"n{i}", MINE).status_code == 200
    assert put(client, "n4", MINE).status_code == 429
    assert client.delete("/api/looks/n0").status_code == 429
    assert client.post("/api/looks/import", json={"looks": []}).status_code == 429
    assert client.get("/api/looks").status_code == 200  # reading isn't limited


def test_in_the_download_and_gone_with_the_account(client):
    me = login(client, "gone@example.com")
    put(client, "Mine", MINE)
    data = client.get("/api/account/export").json()
    assert data["looks"] == [{"name": "Mine", "look": MINE, "saved_at": data["looks"][0]["saved_at"]}]
    assert "looks" not in data.get("other", {})  # exported once, by name
    r = client.post("/api/account/delete", json={"email": "gone@example.com"})
    assert r.status_code == 200, r.text
    assert looks.db.one("SELECT COUNT(*) AS n FROM looks WHERE user_id=?", (me["user"]["id"],))["n"] == 0
