"""Bundle web/index.html into a single-page artifact: inline its JS modules, the shared stylesheets and the icon
sprite, and copy the landing assets (clip, poster, data, illustrations, the real Make screens) next to it. Every path stays relative.

Modules: every `import { ... } from "./js/NAME.js";` line in the page, every `import("./js/NAME.js")` (Home's lazy
pieces), and whatever those modules import from each other ("./other.js") are inlined, each in its own scope
(__m["NAME"] = (() => { ...; return { exports }; })()), so their top-level names can't collide. A dynamic import
becomes Promise.resolve(__m["NAME"]). ./js/ui.js stays a real import: the page never runs it in the bundle
(<html data-bundle> keeps the static header). Anything else the bundle can't inline stops the build."""
import re, shutil, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
out = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "dist" / "landing"
out.mkdir(parents=True, exist_ok=True)
page = (ROOT / "web/index.html").read_text()
NOT_INLINED = {"ui"}  # only ever imported when the page is not the bundle

# the bundle has no ui.js: <html data-bundle> keeps the page's static header (wired by js/header-nav.js, as ui.js's is),
# and the search button and the Menu's Search row go (the Ctrl+K palette lives in ui.js)
if '<html lang="en"' not in page or "<!--search-->" not in page:
    sys.exit("web/index.html no longer has <html lang=\"en\" ...> or the <!--search--> marker: update tools/build_artifact.py")
page = page.replace('<html lang="en"', '<html lang="en" data-bundle', 1)
page = re.sub(r"<!--search-->.*?<!--/search-->", "", page, flags=re.S)

# ---- modules ----
STATIC = re.compile(r'^import \{([^}]*)\} from "\./(?:js/)?([\w-]+)\.js";[^\n]*\n', re.M)
DYNAMIC = re.compile(r'\bimport\("\./js/([\w-]+)\.js"\)')
done, chunks = set(), []


def binds(names):  # "A, B as C" -> "A, B: C"
    return ", ".join(n.strip().replace(" as ", ": ") for n in names.split(",") if n.strip())


def module(name):
    if name in done:
        return
    done.add(name)
    f = ROOT / f"web/js/{name}.js"
    if not f.exists():
        sys.exit(f"web/js/{name}.js is imported but missing")
    src = f.read_text()

    def dep(m):
        module(m.group(2))
        return f'const {{ {binds(m.group(1))} }} = __m["{m.group(2)}"];\n'
    src = STATIC.sub(dep, src)
    src = DYNAMIC.sub(lambda m: (module(m.group(1)), f'Promise.resolve(__m["{m.group(1)}"])')[1], src)
    exports = set()
    for m in re.finditer(r"^export \{([^}]*)\};?[^\n]*\n", src, flags=re.M):
        exports |= {n.split(" as ")[-1].strip() for n in m.group(1).split(",") if n.strip()}
    src = re.sub(r"^export \{[^}]*\};?[^\n]*\n", "", src, flags=re.M)
    exports |= set(re.findall(r"^export (?:async )?(?:function\*?|class|const|let|var) (\w+)", src, flags=re.M))
    src = re.sub(r"^export ", "", src, flags=re.M)
    if re.search(r"^\s*import\b|\bimport\(|\bimport\.meta\b", src, flags=re.M):
        sys.exit(f"web/js/{name}.js has an import the bundle can't inline: update tools/build_artifact.py")
    chunks.append(f'__m["{name}"] = (() => {{\n{src}\nreturn {{ {", ".join(sorted(exports))} }};\n}})();\n')


page_imports = [m for m in STATIC.finditer(page) if m.group(2) not in NOT_INLINED]
if not page_imports:
    sys.exit("web/index.html no longer imports its modules from ./js/: update tools/build_artifact.py")
for m in page_imports:
    module(m.group(2))
for name in DYNAMIC.findall(page):
    if name not in NOT_INLINED:
        module(name)
# the section edges (js/edges.js): the bundle has no ui.js, so Home imports and mounts them itself
if "edges" not in done:
    sys.exit("web/index.html no longer imports ./js/edges.js (the section edges): update tools/build_artifact.py")
first = page_imports[0]
lib = "const __m = {};\n" + "".join(chunks) + "".join(f'const {{ {binds(m.group(1))} }} = __m["{m.group(2)}"];\n' for m in page_imports)
page = page[:first.start()] + "\x00LIB\x00\n" + page[first.start():]
page = STATIC.sub(lambda m: m.group(0) if m.group(2) in NOT_INLINED else "", page)
page = DYNAMIC.sub(lambda m: m.group(0) if m.group(1) in NOT_INLINED else f'Promise.resolve(__m["{m.group(1)}"])', page)
page = page.replace("\x00LIB\x00\n", lib, 1)
if re.search(r'^import .* from "\./js/', page, flags=re.M) or re.search(r'\bimport\("\./js/(?!ui\.js)', page):
    sys.exit("web/index.html imports a module the bundle doesn't inline: update tools/build_artifact.py")

# the shared design system: inline both stylesheets (url(...) inside them are data: URIs only)
for css in ("css/app.css", "css/public.css"):
    link = f'<link rel="stylesheet" href="{css}">'
    if link not in page:
        sys.exit(f"web/index.html no longer links {css!r}: update tools/build_artifact.py")
    page = page.replace(link, "<style>\n" + (ROOT / "web" / css).read_text() + "\n</style>")

# icons: put the sprite in the page and point every <use> at it, so icons work from file:// too
sprite = (ROOT / "web/assets/icons.svg").read_text()
sprite = re.sub(r"<!--.*?-->", "", sprite, flags=re.S).strip()
sprite = sprite.replace("<svg ", '<svg aria-hidden="true" ', 1)
page = page.replace('href="assets/icons.svg#', 'href="#')
page = re.sub(r"(<body[^>]*>)", lambda m: m.group(1) + "\n" + sprite, page, count=1)
if 'href="assets/icons.svg' in page:
    sys.exit("an icon reference was not rewritten")

(out / "index.html").write_text(page)
# the landing assets: everything the page (with its modules) and its data files name under assets/landing/
L = ROOT / "web/assets/landing"
(out / "assets/landing").mkdir(parents=True, exist_ok=True)
texts = page + "".join((L / f).read_text() for f in ("data.json", "more.json") if (L / f).exists())
landing = sorted(set(re.findall(r"assets/landing/([\w.-]+\.(?:json|mp4|jpg|webp|png))", texts)) | {"data.json", "clip.mp4", "poster.jpg"})
for f in landing:  # poster.jpg: tools/build_og_image.py
    if not (L / f).exists():
        sys.exit(f"web/assets/landing/{f} is referenced but missing")
    shutil.copy(L / f, out / "assets/landing" / f)
# the section edges' crowd lines (js/edges.js fetches assets/edge-lines.json in the bundle; tools/build_edge_lines.py)
if "assets/edge-lines.json" in page:
    if not (ROOT / "web/assets/edge-lines.json").exists():
        sys.exit("web/assets/edge-lines.json is missing: run python3 tools/build_edge_lines.py")
    shutil.copy(ROOT / "web/assets/edge-lines.json", out / "assets/edge-lines.json")
# illustrations the page uses (webp + png fallback)
(out / "assets/illustrations").mkdir(parents=True, exist_ok=True)
used = sorted(set(re.findall(r"assets/illustrations/([\w-]+)\.(?:webp|png)", page)))
for name in used:
    for ext in ("webp", "png"):
        shutil.copy(ROOT / f"web/assets/illustrations/{name}.{ext}", out / f"assets/illustrations/{name}.{ext}")
# the real Make screens How it works shows (webp + png fallback)
shots = sorted(set(re.findall(r"assets/howto/([\w-]+)\.(?:webp|png)", page)))
if shots:
    (out / "assets/howto").mkdir(parents=True, exist_ok=True)
for name in shots:
    for ext in ("webp", "png"):
        f = ROOT / f"web/assets/howto/{name}.{ext}"
        if not f.exists():
            sys.exit(f"web/assets/howto/{name}.{ext} is referenced but missing")
        shutil.copy(f, out / f"assets/howto/{name}.{ext}")
# what the page's <head> links to (icons, manifest, share image), so the bundle has no broken links
(out / "assets/og").mkdir(parents=True, exist_ok=True)
for f in ("favicon.ico", "apple-touch-icon.png", "site.webmanifest", "assets/og/og-default.png", "assets/og/icon-192.png",
          "assets/og/icon-512.png", "assets/logo-mark.svg"):
    shutil.copy(ROOT / "web" / f, out / f)
print(out / "index.html", f"({len(done)} modules, {len(landing)} landing files, {len(used)} illustrations, {len(shots)} Make screens)")
