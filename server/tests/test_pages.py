"""The new site (site/dist) in WEB_DIR: its drop and watch shells get per-page share tags without v1's markers, and
v1's renamed URLs (old emails, Stripe settings, the server's own links) land on the new pages."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app import config, pages

# what Astro writes (compressed, no comments, the tags in the head in this order)
ASTRO_HEAD = ('<!DOCTYPE html><html lang="en"> <head><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
              '<title>{title}</title><meta name="description" content="generic words"><meta property="og:title" content="generic">'
              '<link rel="icon" href="/favicon.ico"><link rel="stylesheet" href="/_astro/x.css"></head> <body><h1>{title}</h1>'
              '<script type="module" src="/_astro/{name}.js"></script></body></html>')

NEW_SITE = {
    "index.html": ASTRO_HEAD.format(title="AI Slop Livechat", name="home"),
    "404.html": "<html><p>Page not found</p></html>",
    "signin/index.html": ASTRO_HEAD.format(title="Sign in", name="signin"),
    "community/index.html": ASTRO_HEAD.format(title="Community", name="community"),
    "account/index.html": ASTRO_HEAD.format(title="Account", name="account"),
    "admin/index.html": ASTRO_HEAD.format(title="Owner panel", name="admin"),
    "make/index.html": ASTRO_HEAD.format(title="Make", name="make"),
    "pricing/index.html": ASTRO_HEAD.format(title="Pricing", name="pricing"),
    "legal/terms/index.html": ASTRO_HEAD.format(title="Terms", name="legal"),
    "c/index.html": ASTRO_HEAD.format(title="Leave a comment", name="drop"),
    "w/index.html": ASTRO_HEAD.format(title="Watch with AI chat", name="watch"),
}


def test_fill_meta_swaps_plain_tags_in_place():
    tpl = NEW_SITE["c/index.html"]
    out = pages.fill_meta(tpl, "C:META", '<title>Mine</title><meta name="description" content="mine">'
                                          '<meta property="og:title" content="mine">')
    assert out.count("<title>") == 1 and "<title>Mine</title>" in out
    assert "generic" not in out and out.count('name="description"') == 1
    assert out.index('charset="utf-8"') < out.index("<title>Mine") < out.index('rel="icon"')  # charset stays first
    assert "<h1>Leave a comment</h1>" in out and out.endswith("</body></html>")  # the body is untouched


def test_fill_meta_keeps_v1_markers():
    tpl = "<head><!--C:META--><title>generic</title><!--/C:META--><title>x</title></head>"
    assert pages.fill_meta(tpl, "C:META", "<title>Mine</title>") == "<head><!--C:META--><title>Mine</title><!--/C:META--><title>x</title></head>"


def test_fill_meta_without_a_title_adds_to_the_head():
    assert pages.fill_meta("<html><head></head></html>", "W:META", "<title>T</title>") == "<html><head><title>T</title></head></html>"


def write(root, files):
    for rel, body in files.items():
        f = root / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(body)
    return root


def test_moved_pages_for_the_new_site(tmp_path):
    m = pages.moved_pages(write(tmp_path / "dist", NEW_SITE))
    assert m["/login.html"] == "/signin/" and m["/dashboard.html"] == "/community/" and m["/admin.html"] == "/admin/"
    assert m["/app.html"] == "/make/" and m["/start/"] == "/make/" and m["/pricing.html"] == "/pricing/"
    assert m["/legal/terms.html"] == "/legal/terms/"
    assert "/pricing/" not in m and "/docs" not in m  # v1's own merges need v1's targets
    for old, new in m.items():  # never a loop, never to somewhere that isn't there
        assert new not in m and pages._file(tmp_path / "dist", new)


def test_moved_pages_leave_v1_alone(tmp_path):
    v1 = write(tmp_path / "web", {"index.html": "home", "login.html": "login", "pricing.html": "p", "dashboard.html": "d",
                                  "start/index.html": "s", "help/technical/index.html": "t", "signin/index.html": "?"})
    m = pages.moved_pages(v1)
    assert m["/pricing/"] == "/pricing.html" and m["/docs"] == "/help/technical/"
    assert "/login.html" not in m and "/start/" not in m and "/dashboard.html" not in m and "/pricing.html" not in m


@pytest.fixture
def new_site(env, fake_openai, tmp_path, monkeypatch):
    from app import auth, main
    web = write(tmp_path / "dist", NEW_SITE)
    monkeypatch.setenv("WEB_DIR", str(web))
    config.reload()
    links = []
    monkeypatch.setattr(auth, "send_magic_link", lambda to, link: links.append(link))
    with TestClient(main.create_app(), base_url="http://testserver") as c:
        c.links = links
        yield c


def sign_in(c, email):
    assert c.post("/api/auth/magic-link", json={"email": email}).status_code == 200
    token = c.links[-1].split("token=")[1]
    assert c.post("/api/auth/verify", data={"token": token}, follow_redirects=False).status_code == 303


def test_renamed_urls_redirect_with_their_query(new_site):
    for old, new in [("/login.html?login_error=Link+expired", "/signin/?login_error=Link+expired"),
                     ("/dashboard.html?status=approved", "/community/?status=approved"),
                     ("/pricing.html?checkout=cancelled", "/pricing/?checkout=cancelled"),
                     ("/admin.html", "/admin/"), ("/start/?discord=linked", "/make/?discord=linked")]:
        r = new_site.get(old, follow_redirects=False)
        assert r.status_code == 301 and r.headers["location"] == new, old
    assert new_site.get("/pricing/").status_code == 200 and "Pricing" in new_site.get("/pricing/").text


def test_a_bad_sign_in_link_lands_on_the_new_sign_in_page(new_site):
    r = new_site.post("/api/auth/verify", data={"token": "nope"}, follow_redirects=True)
    assert r.status_code == 200 and str(r.url).startswith("http://testserver/signin/?login_error=")
    assert "<title>Sign in</title>" in r.text


def test_drop_page_shell_gets_the_creators_tags(new_site):
    c = new_site
    sign_in(c, "drop@example.com")
    assert c.put("/api/creator/profile", json={"handle": "newsite", "display_name": 'Big "Slop"', "bio": "vods & chaos"}).status_code == 200
    c.cookies.clear()
    r = c.get("/c/newsite")
    assert r.status_code == 200
    assert "<title>Leave a comment for Big &quot;Slop&quot; · AI Slop Livechat</title>" in r.text
    assert 'property="og:description" content="vods &amp; chaos"' in r.text and "generic" not in r.text
    assert r.text.count("<title>") == 1 and '<script type="module" src="/_astro/drop.js">' in r.text
    missing = c.get("/c/nobody-here")
    assert missing.status_code == 404 and "generic" in missing.text  # the shell shows its own "nobody here"
    assert c.get("/c/").status_code == 200  # /c/?h=handle, the static fallback (and Astro's dev server)


def test_watch_page_shell_gets_the_pages_tags(new_site):
    from test_watch import make_generation, publish
    c = new_site
    sign_in(c, "watch@example.com")
    slug = publish(c, make_generation("watch@example.com"), title="My <b>run</b>").json()["slug"]
    c.cookies.clear()
    r = c.get(f"/w/{slug}")
    assert r.status_code == 200 and "<title>My &lt;b&gt;run&lt;/b&gt; · watch with AI chat</title>" in r.text
    assert "generic" not in r.text and "hqdefault.jpg" in r.text
    assert "frame-src https://www.youtube-nocookie.com" in r.headers["content-security-policy"]
    assert c.get("/w/aaaaaaaaaa").status_code == 404
    assert c.get("/w/?demo=1").status_code == 200


def test_share_meta_is_complete_and_escaped():
    m = pages.share_meta(title='A "b" & c', page_title="A · AI Slop Livechat", description="<d>", url="https://x.example/c/a",
                         image="https://x.example/og/drop.jpg", image_size=(1200, 630), image_alt="alt")
    for tag in ('property="og:type" content="website"', 'property="og:site_name" content="AI Slop Livechat"',
                'property="og:title" content="A &quot;b&quot; &amp; c"', 'property="og:description" content="&lt;d&gt;"',
                'property="og:url" content="https://x.example/c/a"', 'property="og:image" content="https://x.example/og/drop.jpg"',
                'property="og:image:width" content="1200"', 'property="og:image:height" content="630"',
                'property="og:image:alt" content="alt"', 'name="twitter:card" content="summary_large_image"',
                'name="twitter:title"', 'name="twitter:description"', 'name="twitter:image" content="https://x.example/og/drop.jpg"',
                'name="twitter:image:alt"'):
        assert tag in m, tag
    small = pages.share_meta(title="t", page_title="t", description="d", url="u")
    assert 'content="summary"' in small and "og:image" not in small and "twitter:image" not in small


def test_drop_page_picture_is_absolute_from_app_url(tmp_path):
    assert pages.drop_image(tmp_path, "https://slop.example") is None
    (tmp_path / "og").mkdir()
    (tmp_path / "og" / "drop.jpg").write_bytes(b"\xff\xd8")
    url, size, alt = pages.drop_image(tmp_path, "https://slop.example")
    assert url == "https://slop.example/og/drop.jpg" and size == (1200, 630) and "Leave a comment" in alt
