# site/ — the new AI Slop Livechat website

Built with [Astro](https://astro.build) (pinned at 7.4.2). It turns these files into plain, fast HTML. A page only carries JavaScript where it needs it: the Make tool, the meme transitions, sound, WebGL. How it's built never limits what the site can look like or do.

The first version of the site (v1) is kept whole in `../web/`. Good parts come over from there one at a time and get cleaned up on the way.

## Run it

```bash
npm run dev      # http://localhost:4321, reloads as you edit (dev pages at /dev/kitchen-sink/, /dev/memefx-test/)
npm run build    # writes plain files to dist/ (FastAPI serves these); dev pages are never in it
npm test         # unit tests (vitest): src/lib and the chat renderer, compared against v1 in ../web
npm run check    # typecheck + unit tests + page checker + feature coverage
```

The page checker (`npm run check:pages`) builds the site plus its dev pages into `.check/dist`, serves it with
`../tools/static_server.py` on a free port, and walks every page through the shared crew browser at 360, 768
and 1440 px: axe 0, no sideways scroll, no console errors, no broken internal links, and a weight table
(HTML + CSS + JS per page, raw and gzipped). `npm run check:features` prints how much of
`../docs/FEATURES.md` has a home (mapped in `tests/features.map/`, one file per section); add
`--list` to see what's left, `--strict` to fail until it's 100%.

## Where things go

| folder | holds | rule |
|---|---|---|
| `src/pages/` | one file per page; the folder IS the site map | a page puts components together; it doesn't define styles or scripts |
| `src/layouts/` | the page frame (head, header, footer) | written once and used by every page |
| `src/components/` | small shared pieces (chat box, plugin row, price box), each with its own CSS | one job per component; `block/` is the site's one layout (the turning block: read its README before making a page); `faces/` holds each public face's content; `chat/` is the chat overlay renderer (framework-free) plus `ChatOverlay.astro` |
| `src/effects/` | meme transitions, sounds, scroll moments, the 3D field | self-contained; loaded only on pages that use them; motion and sound follow the block's rules (below) |
| `src/tool/` | the Make app: its steps, its state | talks to the server only through `src/lib/` |
| `src/lib/` | the API client (`api.js` puts together `http.js` + one file per area: `auth`, `plans`, `jobs`, `community`, `account`), the `?demo=1` backend (`demo/`), the in-browser video/audio extraction (`media/`) | no looks, no page markup, JSDoc-typed (`npm run typecheck`), unit-tested against v1 |
| `src/dev/pages/` | dev-only pages (kitchen sink, memefx test run) at `/dev/<name>/` | only in `astro dev` and check builds, never in `dist/`; noindex |
| `src/styles/` | tokens and base styles only | everything else lives next to its component |
| `src/content/` | help articles (`help/NN-<group>.json`, `help/technical/`) and plugin how-tos as text files | the words live here, not in markup |
| `public/` | images, video (`media/`), fonts (`fonts/`, licence file next to every font), demo fixtures (`demo/`), memefx textures | only assets we're allowed to use; nothing loaded from other sites |
| `tests/` | `unit/` (vitest), `pages/` (the page checker), `features.mjs` + `features.map/` (feature checklist, one file per FEATURES.md section) | must pass before anything ships |

## Motion and sound

- **Motion** is full by default: a turn is the whole grinding cinder block. Under the system's reduced-motion setting it
  starts as "less": a 260 ms nudge (a few degrees and a fade, no shake, no dust). The bar's Motion switch picks either
  way and is remembered. With less motion, or Save-Data, no clip or film starts by itself. Use `reduced()` and
  `holdStill()` from `src/components/block/still.js`, never the media query on its own.
- **Sound**: the grind plays on every turn from the visitor's first click, tap or key on the page (browsers block it
  before that), never on load. The bar's Sound button mutes it, remembered (`src/components/block/sound.js`).

## House rules

- No file over about 400 lines. If it grows past that, it's two things.
- Nothing copied and pasted between pages. Shared means a component.
- No `!important` hacks and no dead code left behind.
- Every feature in `../docs/FEATURES.md` keeps a home (merging is fine, losing one isn't).
- Fast: each page's weight is measured and kept small. The numbers are part of the joke: the site looks basic and is technically excellent underneath.
- The page source is meant to be read: clean markup, dry comments.
- No globals: modules export what they share. The layout's `<slot name="head" />` is how a page adds to `<head>`.
- Dependencies: exact versions only, from the npm registry, installed with `--ignore-scripts` and `--before` a date two weeks back (`npm install --save-exact --ignore-scripts --before=YYYY-MM-DD pkg@x.y.z`). Runtime code we need (mediabunny) is bundled from npm and served from our own origin, never a CDN.
