"""Launch-ready security pass (polish round 2): the server in front of the block site (site/dist).

Each test here failed before its fix: outside script hosts allowed for a site that never uses them, content-hashed
build files revalidated on every load (and a 404 that could be cached), no Permissions-Policy, unknown API paths
answered with the site's HTML 404 page, a mistyped APP_ENV quietly running production as a dev server, and the
drop page's share tags pointing at a picture the block site doesn't have."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app import config, headers

PAGE = ('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>{title}</title>'
        '<meta name="description" content="generic"><link rel="stylesheet" href="/_astro/Block.CQ4O5amG.css">'
        '</head><body><main data-face="x">{title}</main>'
        '<script type="module" src="/_astro/Block.D3lKYgZ8.js"></script></body></html>')


def block_site(root, extra_js: str = "") -> object:
    """A small stand-in for site/dist: Astro's layout (pages as dir/index.html, hashed files in /_astro/)."""
    web = root / "dist"
    for rel, title in (("index.html", "AI Slop Livechat"), ("c/index.html", "Leave a comment"),
                       ("w/index.html", "Watch"), ("signin/index.html", "Sign in")):
        (web / rel).parent.mkdir(parents=True, exist_ok=True)
        (web / rel).write_text(PAGE.format(title=title))
    (web / "404.html").write_text("<html><p>Not here</p></html>")
    (web / "_astro").mkdir()
    (web / "_astro" / "Block.D3lKYgZ8.js").write_text("import('./media.Uowodxzr.js');" + extra_js)
    (web / "_astro" / "Block.CQ4O5amG.css").write_text("body{background:#888}")
    (web / "memefx").mkdir()
    (web / "memefx" / "concrete-face.webp").write_bytes(b"RIFF0000WEBP")
    return web


def app_for(web, monkeypatch):
    monkeypatch.setenv("WEB_DIR", str(web))
    config.reload()
    from app import main
    return TestClient(main.create_app(), base_url="http://testserver")


def test_block_site_csp_allows_no_outside_script_or_font_hosts(env, fake_openai, monkeypatch):
    with app_for(block_site(env), monkeypatch) as c:
        csp = c.get("/").headers["content-security-policy"]
    assert "jsdelivr" not in csp and "googleapis" not in csp and "gstatic" not in csp
    assert "script-src 'self' 'wasm-unsafe-eval';" in csp and "connect-src 'self';" in csp
    assert "object-src 'none'" in csp and "frame-ancestors 'self'" in csp and "base-uri 'self'" in csp


def test_a_site_that_loads_from_outside_hosts_gets_exactly_those(env, fake_openai, monkeypatch):
    web = block_site(env, extra_js='import("https://cdn.jsdelivr.net/npm/mediabunny@1/x.js")')
    (web / "index.html").write_text(PAGE.format(title="v1").replace(
        "</head>", '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"></head>'))
    with app_for(web, monkeypatch) as c:
        csp = c.get("/").headers["content-security-policy"]
    assert "script-src 'self' https://cdn.jsdelivr.net 'wasm-unsafe-eval'" in csp
    assert "connect-src 'self' https://cdn.jsdelivr.net" in csp
    assert "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;" in csp
    assert "font-src 'self' data:;" in csp  # gstatic is named nowhere, so it isn't allowed


def test_watch_pages_add_only_the_youtube_player(env, fake_openai, monkeypatch):
    with app_for(block_site(env), monkeypatch) as c:
        csp = c.get("/w/?demo=1").headers["content-security-policy"]
    assert "script-src 'self' https://www.youtube.com 'wasm-unsafe-eval';" in csp
    assert csp.endswith("frame-src https://www.youtube-nocookie.com https://www.youtube.com")


def test_hashed_build_files_are_kept_and_a_missing_one_is_not(env, fake_openai, monkeypatch):
    with app_for(block_site(env), monkeypatch) as c:
        js = c.get("/_astro/Block.D3lKYgZ8.js")
        assert js.status_code == 200 and js.headers["cache-control"] == "public, max-age=31536000, immutable"
        assert c.get("/_astro/Block.CQ4O5amG.css").headers["cache-control"] == "public, max-age=31536000, immutable"
        gone = c.get("/_astro/Old.aaaaaaaa.js")
        assert gone.status_code == 404 and gone.headers["cache-control"] == "no-cache"
        assert c.get("/memefx/concrete-face.webp").headers["cache-control"] == "public, max-age=86400"
        assert c.get("/").headers["cache-control"] == "no-cache"
        assert c.get("/signin/").headers["cache-control"] == "no-cache"


def test_static_cache_rules_for_the_block_site():
    assert headers.static_cache_control("/_astro/Block.D3lKYgZ8.js") == "public, max-age=31536000, immutable"
    assert headers.static_cache_control("/_astro/deeper/x.js") == "no-cache"  # Vite writes no folders there
    assert headers.static_cache_control("/media/clip.mp4") == "public, max-age=86400"
    assert headers.static_cache_control("/fonts/arial.woff2") == "public, max-age=86400"
    assert headers.static_cache_control("/media/notes.txt") == "no-cache"
    assert headers.static_cache_control("/make/") == "no-cache"


def test_every_response_denies_device_features(env, fake_openai, monkeypatch):
    with app_for(block_site(env), monkeypatch) as c:
        for path in ("/", "/api/health", "/w/?demo=1"):
            pp = c.get(path).headers["permissions-policy"]
            assert "camera=()" in pp and "microphone=()" in pp and "geolocation=()" in pp, path
            assert "fullscreen" not in pp and "autoplay" not in pp  # the YouTube player needs those


@pytest.mark.parametrize("path", ["/api/nope", "/api/v1/jobs", "/api", "/api/auth/verify/extra"])
def test_unknown_api_paths_are_json_404s_not_the_site(env, fake_openai, monkeypatch, path):
    web = block_site(env)
    (web / "api").mkdir()
    (web / "api" / "nope").write_text("a stray file must never pass for the API")
    with app_for(web, monkeypatch) as c:
        r = c.get(path)
    assert r.status_code == 404 and r.headers["content-type"].startswith("application/json"), path
    assert r.json() == {"detail": "Not found"}
    assert r.headers["content-security-policy"] == headers.API_CSP and r.headers["cache-control"] == "no-store"


def test_wrong_methods_on_the_site_still_say_so(env, fake_openai, monkeypatch):
    with app_for(block_site(env), monkeypatch) as c:
        assert c.post("/signin/").status_code in (403, 405)  # never served as a page
        assert c.get("/nope/").status_code == 404 and "Not here" in c.get("/nope/").text


@pytest.mark.parametrize("value", ["prod", "Prod", "live", "PRODUCTION-1"])
def test_a_mistyped_app_env_stops_the_server(env, monkeypatch, value):
    monkeypatch.setenv("APP_ENV", value)
    with pytest.raises(ValueError, match="APP_ENV"):
        config.reload()
    monkeypatch.setenv("APP_ENV", "production")
    assert not config.reload().dev


@pytest.mark.parametrize("value", ["dev", "test", "staging", "production", "PRODUCTION"])
def test_the_known_app_envs_still_load(env, monkeypatch, value):
    monkeypatch.setenv("APP_ENV", value)
    assert config.reload().env == value.lower()


def test_drop_page_share_tags_only_name_a_picture_that_exists(env, fake_openai, monkeypatch):
    from conftest import login
    web = block_site(env)
    links: list[str] = []
    from app import auth, main
    monkeypatch.setattr(auth, "send_magic_link", lambda to, link: links.append(link))
    monkeypatch.setenv("WEB_DIR", str(web))
    config.reload()
    with TestClient(main.create_app(), base_url="http://testserver") as c:
        c.links = links
        login(c, "share@example.com")
        assert c.put("/api/creator/profile", json={"handle": "sharer", "bio": "hi"}).status_code == 200
        r = c.get("/c/sharer")
        assert r.status_code == 200 and "og:image" not in r.text and "og-drop.png" not in r.text
        assert 'name="twitter:card" content="summary"' in r.text
        (web / "og").mkdir()
        (web / "og" / "drop.jpg").write_bytes(b"\xff\xd8")
        r = c.get("/c/sharer")
        assert 'property="og:image" content="http://testserver/og/drop.jpg"' in r.text
        assert 'property="og:image:width" content="1200"' in r.text and 'name="twitter:image" content="http' in r.text
        assert 'content="summary_large_image"' in r.text


# ---------- the legal pages: the owner's details are settings, the text has no blanks (ready lane) ----------

def test_the_shipped_legal_text_has_no_blanks_no_banner_and_only_known_tokens():
    """Nothing for the owner to edit: every {{token}} is one legal.values() fills, no [BLANK], no lawyer note, no
    DRAFT banner, and the effective date is a fixed day."""
    from app import legal
    assert legal.blanks(config.SERVER_DIR / "legal") == []
    for doc in legal.DOCS:
        text = (config.SERVER_DIR / "legal" / f"{doc}.md").read_text()
        assert "DRAFT" not in text and "Last updated: 12 November 2026" in text, doc
        assert "aisloplivechat.com" not in text, doc  # the support address follows APP_URL
        filled = legal.fill(text)
        assert "{{" not in filled and " not set]" not in filled, doc  # conftest's owner fills every token


def test_blanks_lawyer_notes_and_unknown_tokens_are_found_links_and_code_are_not(tmp_path):
    from app import legal
    (tmp_path / "terms.md").write_text(
        "# Terms\n\nLast updated: [DATE]\nRun by {{owner}} ({{abn}}). See [Privacy](/legal/privacy/) and [Refunds][r].\n"
        "Write `[BRACKETED]` like this. [LAWYER REVIEW: check this\n  clause]\n\n[r]: /legal/refunds/\n")
    assert legal.blanks(tmp_path) == ["terms.md:3 [DATE]", "terms.md:4 {{abn}}", "terms.md:5 [LAWYER REVIEW ...]"]
    (tmp_path / "terms.md").write_text("Run by {{owner}}, {{based}}. Mail [{{support_email}}](mailto:{{support_email}}).\n")
    assert legal.blanks(tmp_path) == []


def _owner(monkeypatch, **env):
    for k in ("LEGAL_NAME", "LEGAL_COUNTRY", "LEGAL_STATE", "LEGAL_BUSINESS_NUMBER", "LEGAL_ADDRESS",
              "STRIPE_MANAGED_PAYMENTS", "APP_URL"):
        monkeypatch.delenv(k, raising=False)
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    return config.reload()


def test_an_australian_owner(env, monkeypatch):
    from app import legal
    s = _owner(monkeypatch, LEGAL_NAME="Jane Citizen", LEGAL_COUNTRY="Australia", LEGAL_STATE="qld",
               LEGAL_BUSINESS_NUMBER="51824753556", APP_URL="https://www.slop.example")
    v = legal.values(s)
    assert s.legal_state == "Queensland" and s.stripe_managed_payments  # Stripe sells, through Link
    assert v["owner"] == "Jane Citizen (ABN 51 824 753 556)" and v["based"] == "based in Queensland, Australia"
    assert v["governing_law"].startswith("the laws of Queensland, Australia, and the courts of Queensland")
    assert v["consumer_law"] == "the Australian Consumer Law" and "oaic.gov.au" in v["regulator"]
    assert v["support_email"] == "support@slop.example" and s.email_from == "AI Slop Livechat <login@slop.example>"
    assert "Link" in v["sold_by"] and v["business_use"] == ""
    s = _owner(monkeypatch, LEGAL_NAME="Jane Citizen", LEGAL_COUNTRY="AU", LEGAL_STATE="ACT",
               LEGAL_ADDRESS="PO Box 1, Canberra ACT 2601, Australia")
    assert legal.values(s)["based"] == "PO Box 1, Canberra ACT 2601, Australia"
    assert "the laws of the Australian Capital Territory, Australia" in legal.values(s)["governing_law"]


def test_a_new_zealand_owner_sells_the_packs_himself(env, monkeypatch):
    """Stripe's Managed Payments isn't offered to New Zealand businesses, so the default flips and the pages say who
    the seller really is."""
    from app import legal
    s = _owner(monkeypatch, LEGAL_NAME="Kiwi Trading", LEGAL_COUNTRY="NZ", LEGAL_BUSINESS_NUMBER="9429041234563")
    v = legal.values(s)
    assert not s.stripe_managed_payments and s.missing_for_launch == [("APP_URL", s.missing_for_launch[0][1])]
    assert v["owner"] == "Kiwi Trading (NZBN 9429041234563)" and v["based"] == "based in New Zealand"
    assert v["governing_law"].startswith("the laws of New Zealand")
    assert "Consumer Guarantees Act 1993" in v["consumer_law"] and "privacy.org.nz" in v["regulator"]
    assert "Consumer Guarantees Act 1993 does not apply" in v["business_use"]
    assert v["sold_by"].startswith("We sell the packs ourselves") and "Link" not in v["refund_route"] + v["payment_processors"]


@pytest.mark.parametrize("var,value,says", [
    ("LEGAL_COUNTRY", "UK", "AU or NZ"),
    ("LEGAL_STATE", "Sydney", "one of NSW"),
    ("LEGAL_BUSINESS_NUMBER", "51 824 753 557", "valid ABN"),
    ("LEGAL_BUSINESS_NUMBER", "ABN51824753556", "digits only"),
])
def test_a_typo_in_the_owners_details_stops_the_server_saying_which(env, monkeypatch, var, value, says):
    monkeypatch.setenv(var, value)
    with pytest.raises(ValueError, match=f"{var}.*{says}|{says}"):
        config.reload()
    monkeypatch.delenv(var)  # the fixture re-reads the settings on the way out


def test_new_zealand_has_no_state_and_a_checked_nzbn(env, monkeypatch):
    with pytest.raises(ValueError, match="LEGAL_STATE is only for Australia"):
        _owner(monkeypatch, LEGAL_COUNTRY="NZ", LEGAL_STATE="NSW")
    with pytest.raises(ValueError, match="valid NZBN"):
        _owner(monkeypatch, LEGAL_COUNTRY="NZ", LEGAL_BUSINESS_NUMBER="9429041234561")
    _owner(monkeypatch)


def _prod(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("WORKER_ENABLED", "0")
    monkeypatch.setenv("BACKUPS", "0")
    config.reload()
    from app import main
    return TestClient(main.create_app(), base_url="https://testserver")


def test_a_production_server_refuses_to_start_naming_each_missing_setting(env, fake_openai, monkeypatch):
    for k in ("LEGAL_NAME", "LEGAL_STATE", "APP_URL"):
        monkeypatch.delenv(k)
    with pytest.raises(RuntimeError) as e:
        with _prod(monkeypatch):
            pass
    msg = str(e.value)
    assert "APP_URL is missing (your site's address" in msg and "LEGAL_NAME is missing" in msg
    assert "LEGAL_STATE is missing" in msg and "LEGAL_COUNTRY" not in msg  # only what's really missing
    assert "OWNER.md, section 6" in msg


def test_with_its_settings_a_production_server_starts_and_warns_of_nothing_they_cover(env, fake_openai, monkeypatch):
    """No APP_SECRET (kept on the volume) and no EMAIL_FROM (follows APP_URL): neither is a warning any more."""
    monkeypatch.setenv("RESEND_API_KEY", "re_test")
    with _prod(monkeypatch) as c:
        warnings = c.get("/api/health").json()["warnings"]
    assert "app_secret_not_set" not in warnings and "email_from_not_set" not in warnings


def test_dev_servers_start_without_the_owners_details(env, fake_openai, monkeypatch):
    from app import main
    _owner(monkeypatch)
    with TestClient(main.create_app()) as c:
        assert c.get("/api/health/live").status_code == 200


def test_the_legal_faces_are_served_with_the_details_written_in(env, fake_openai, monkeypatch, tmp_path):
    """The build leaves the tokens in the page (braces inside a link's address arrive percent-encoded); the server
    writes them out, escaped, on the page and on the address the block fetches when it turns to it."""
    web = tmp_path / "web"
    (web / "legal" / "terms").mkdir(parents=True)
    (web / "index.html").write_text("<html>home</html>")
    (web / "legal" / "terms" / "index.html").write_text(
        '<html><p>Run by {{owner}}, {{based}}. <a href="mailto:%7B%7Bsupport_email%7D%7D">{{support_email}}</a>.</p>'
        "<p>{{governing_law}}</p></html>")
    monkeypatch.setenv("WEB_DIR", str(web))
    _owner(monkeypatch, LEGAL_NAME='Jane <script>"Citizen"', LEGAL_COUNTRY="AU", LEGAL_STATE="NSW",
           APP_URL="https://slop.example")
    from app import main
    with TestClient(main.create_app()) as c:
        for path in ("/legal/terms/", "/legal/terms/index.html"):
            r = c.get(path)
            assert r.status_code == 200 and r.headers["content-type"].startswith("text/html")
            assert "Run by Jane &lt;script&gt;&quot;Citizen&quot;, based in New South Wales, Australia." in r.text
            assert 'href="mailto:support@slop.example">support@slop.example</a>' in r.text
            assert "{{" not in r.text and "%7B" not in r.text and "<script>" not in r.text
        assert c.get("/legal/privacy/").status_code == 404  # not in this build: the site's own 404


def test_the_image_build_check_passes_the_shipped_text_and_stops_on_a_blank(monkeypatch, tmp_path, capsys):
    import importlib.util
    spec = importlib.util.spec_from_file_location("check_legal", config.SERVER_DIR / "scripts" / "check_legal.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    from app import legal
    assert mod.main() == 0
    (tmp_path / "terms.md").write_text("Run by [BUSINESS NAME].\n")
    monkeypatch.setattr(legal, "LEGAL_DIR", tmp_path)
    assert mod.main() == 1 and "terms.md:1 [BUSINESS NAME]" in capsys.readouterr().err


# ---------- packs only: the owner panel's numbers (one place each) ----------

def test_owner_stats_count_packs_not_subscriptions(client):
    from conftest import give_minutes, login
    login(client, "buyer@example.com")
    give_minutes("buyer@example.com", 60, kind="pack", ref="checkout:cs_test_1")
    login(client, "owner@example.com")
    d = client.get("/api/admin/stats").json()
    assert "sales" not in d and "subscribers" not in d["users"]  # top-ups and plan invoices aren't sold
    assert {"packs_30d", "buyers_30d"} <= set(d["money"]) and d["usage"]["paying_users"] >= 1


# ---------- the server's own words match what the site sells: Free and packs (review.md row 8) ----------

def test_refusals_name_free_and_packs_never_plans(client, monkeypatch):
    from conftest import login
    login(client, "words@example.com")
    r = client.post("/api/jobs", json={"duration_s": 11 * 60, "has_audio": False})
    assert r.status_code == 403
    assert r.json()["detail"] == "Free takes videos up to 10 minutes. A pack of minutes takes longer ones (see Pricing)."
    r = client.post("/api/styles/custom", json={"name": "mine", "label": "Mine", "voice": "a calm and kind crowd"})
    assert r.status_code == 403 and r.json()["detail"] == "Your own crowds need a pack of minutes."
    monkeypatch.setenv("PAUSE_FREE", "1")
    config.reload()
    r = client.post("/api/jobs", json={"duration_s": 60, "has_audio": False})
    assert r.status_code == 503 and r.json()["detail"].endswith("Bought minutes still work.")


def test_no_refusal_in_the_server_names_a_plan_or_an_upgrade():
    """Every HTTPException / Refusal message in launch's server files: no Creator, Pro, plan, upgrade, subscribe."""
    import re
    from pathlib import Path
    app_dir = Path(__file__).resolve().parent.parent / "app"
    bad = re.compile(r"\b(Creator|Pro|plan|plans|upgrade|subscri\w*|top-?ups?)\b")
    msg = re.compile(r"(?:HTTPException\(\d+,|Refusal\()\s*((?:f?\"(?:[^\"\\]|\\.)*\"\s*)+)")
    hits = []
    for name in ("ingest.py", "styles.py", "watch.py", "jobs.py", "guard.py", "discord.py", "community.py",
                 "integrations.py", "editor.py", "setup.py", "discord_oauth.py", "auth.py", "waitlist.py"):
        for m in msg.finditer((app_dir / name).read_text()):
            words = re.sub(r"\{[^}]*\}", "", m.group(1))
            # not about buying: the upload plan (the API's own word for it, read by scripts) and the streamer's lines
            words = words.replace("the upload plan", "").replace("Creator messages must come from the creator", "")
            if bad.search(words):
                hits.append(f"{name}: {words[:100]}")
    assert not hits, hits
