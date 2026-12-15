"""Static site routing: merged pages 301 to their new home, the style guide is dev-only, and the creator / watch
page routes still win over the static mount."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app import config

PAGES = {
    "index.html": "<html><title>home</title></html>",
    "404.html": "<html><title>not found</title><p>Page not found</p></html>",
    "how-it-works.html": "<html>old how it works</html>",
    "pricing.html": "<html>pricing</html>",
    "pricing/index.html": "<html>old pricing stub</html>",
    "docs/index.html": "<html>old docs</html>",
    "help/index.html": "<html>help</html>",
    "help/technical/index.html": "<html>technical setup</html>",
    "styleguide.html": "<html>style guide</html>",
    "css/styleguide.css": "body{}",
    "js/styleguide.js": "console.log(1)",
    "css/app.css": "body{}",
    "c/index.html": "<html><title>drop page</title></html>",
    "w/index.html": "<html><title>watch</title></html>",
}


def make_client(tmp_path, monkeypatch, app_env: str) -> TestClient:
    web = tmp_path / f"web-{app_env}"
    for rel, body in PAGES.items():
        f = web / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(body)
    monkeypatch.setenv("WEB_DIR", str(web))
    monkeypatch.setenv("APP_ENV", app_env)
    config.reload()
    from app import main
    return TestClient(main.create_app())


@pytest.fixture
def site(env, fake_openai, tmp_path, monkeypatch):
    with make_client(tmp_path, monkeypatch, "dev") as c:
        yield c


@pytest.mark.parametrize("old, new", [
    ("/how-it-works.html", "/"),
    ("/docs", "/help/technical/"),
    ("/docs/", "/help/technical/"),
    ("/docs/index.html", "/help/technical/"),
    ("/pricing", "/pricing.html"),
    ("/pricing/", "/pricing.html"),
    ("/pricing/index.html", "/pricing.html"),
])
def test_merged_pages_redirect_permanently(site, old, new):
    for method in ("GET", "HEAD"):
        r = site.request(method, old, follow_redirects=False)
        assert r.status_code == 301, (method, old, r.status_code)
        assert r.headers["location"] == new
    assert site.get(old).status_code == 200  # and the new home is there


def test_redirect_keeps_the_query_string(site):
    # Stripe's cancel URL lands on /pricing?checkout=cancelled; referral links can carry ?ref= on any page
    r = site.get("/pricing?checkout=cancelled", follow_redirects=False)
    assert r.status_code == 301 and r.headers["location"] == "/pricing.html?checkout=cancelled"
    r = site.get("/how-it-works.html?ref=ABC123", follow_redirects=False)
    assert r.status_code == 301 and r.headers["location"] == "/?ref=ABC123"


def test_redirects_point_at_our_own_paths_only(site):
    r = site.get("/docs/?next=//evil.example", follow_redirects=False)
    assert r.headers["location"].startswith("/help/technical/?") and "://" not in r.headers["location"].split("?")[0]


def test_other_static_pages_unchanged(site):
    assert site.get("/").status_code == 200
    assert site.get("/help/").text == PAGES["help/index.html"]
    assert site.get("/help/technical/").text == PAGES["help/technical/index.html"]
    assert site.get("/pricing.html").text == PAGES["pricing.html"]
    r = site.get("/no-such-page.html")
    assert r.status_code == 404 and "Page not found" in r.text


def test_creator_and_watch_routes_still_work(site):
    # unknown handle / slug: the page shell (it shows its own "not found" state), never the static 404 page
    r = site.get("/c/somecreator")
    assert r.status_code == 404 and "drop page" in r.text
    r = site.get("/w/nosuchslug1")
    assert r.status_code in (200, 404) and "watch" in r.text and "Page not found" not in r.text
    assert site.get("/c/index.html").status_code == 200 and site.get("/w/index.html").status_code == 200


def test_style_guide_served_in_dev(site):
    assert site.get("/styleguide.html").status_code == 200
    assert site.get("/css/styleguide.css").status_code == 200
    assert site.get("/js/styleguide.js").status_code == 200


@pytest.mark.parametrize("app_env", ["production", "staging"])
def test_style_guide_hidden_outside_dev(env, fake_openai, tmp_path, monkeypatch, app_env):
    monkeypatch.setenv("BACKUPS", "0")
    monkeypatch.setenv("APP_SECRET", "test-secret-for-redirect-tests")
    with make_client(tmp_path, monkeypatch, app_env) as c:
        for path in ("/styleguide.html", "/css/styleguide.css", "/js/styleguide.js"):
            for method in ("GET", "HEAD"):
                r = c.request(method, path)
                assert r.status_code == 404, (app_env, method, path)
        r = c.get("/styleguide.html")
        assert "Page not found" in r.text and "style guide" not in r.text
        assert c.get("/css/app.css").status_code == 200  # the shared stylesheet is untouched
        assert c.get("/how-it-works.html", follow_redirects=False).status_code == 301


@pytest.mark.parametrize("app_env", ["dev", "production"])
def test_media_answers_range_requests(env, fake_openai, tmp_path, monkeypatch, app_env):
    """Browsers only seek a video the server sends in parts: the home page's hero clip jumps to its poster frame
    (web/index.html POSTER_T) and the editor scrubs uploads. A plain 200 would start every clip at 0:00."""
    monkeypatch.setenv("BACKUPS", "0")
    monkeypatch.setenv("APP_SECRET", "test-secret-for-redirect-tests")
    clip = bytes(range(256)) * 16  # 4 KiB stand-in for assets/landing/clip.mp4
    with make_client(tmp_path, monkeypatch, app_env) as c:
        f = tmp_path / f"web-{app_env}" / "assets" / "landing" / "clip.mp4"
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(clip)
        whole = c.get("/assets/landing/clip.mp4")
        assert whole.status_code == 200 and whole.headers["accept-ranges"] == "bytes" and whole.content == clip
        part = c.get("/assets/landing/clip.mp4", headers={"Range": "bytes=0-1023"})
        assert part.status_code == 206, (app_env, part.status_code)
        assert part.headers["content-range"] == f"bytes 0-1023/{len(clip)}" and part.content == clip[:1024]
        tail = c.get("/assets/landing/clip.mp4", headers={"Range": "bytes=4000-"})
        assert tail.status_code == 206 and tail.content == clip[4000:]
        assert part.headers["cache-control"] == "public, max-age=86400"  # media keep their cache rule in parts
