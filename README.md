# AI Slop Livechat

A fake, **openly labelled** AI live chat for videos that were never live. Give it a recording and it writes a crowd
that reacts to what happens on screen, with real stream-chat timing. Then it burns the chat into the video, or hands
it over as a green-screen overlay, a vertical Short or plain data.

The whole website is one rotating cinder block. Every page is a face.

![The block turning between pages](docs/media/block-turning.gif)

**Status:** finished and tested, never launched. It's here as a portfolio piece: a complete product (engine, server,
site, payments, deploy config).

## What's in it

| | |
|---|---|
| ![The block mid-turn](docs/media/block-midturn.jpg) | **The block.** A real 3D cinder block drawn by a small WebGL2 renderer written for it (8 KB gzipped, no 3D library). The geometry is built at runtime to fit any screen, with two real cores, chamfered and chipped edges, and concrete textures made by a Blender script. The page you read stays real DOM on the front face, so text is sharp and everything is accessible. Phones without the horsepower keep a CSS 3D fallback. |
| ![Styling the chat](docs/media/make-style.jpg) | **Make.** The tool, in five steps: your video, who's watching, watch it write, fix anything, get it out. Frames and audio are extracted in the browser. You drag the chat around on the video, match its colours to your footage, and export an MP4, a green-screen chat, Shorts or `chat.json`. |
| ![Minutes as bricks](docs/media/account-bricks.jpg) | **Numbers as things.** Minutes are bricks, usage is a wall you drag along, videos sit on a shelf of blocks. Every one also reads as a plain list for screen readers. |
| ![Share pictures](docs/media/share-pictures.jpg) | **The small stuff.** Link previews for every page, a search palette, keyboard-only flows, reduced-motion and low-battery modes, sound you can turn off. |

## How it works

1. **Analyze** (`slopchat/analyze.py`): samples frames, transcribes speech, and finds the moments (kills, chokes,
   quotes, silences). This runs once per video and is cached.
2. **Generate** (`slopchat/generate.py`): one pass plans running jokes and regulars for the whole video, then the
   chat is written in parallel chunks for one of eight crowds (Brain-rot, Cynical, Sports-caster and so on).
   Message lengths, slang, repetition and replies are held to real-chat shapes in code, not left to the prompt.
3. **Time it**: each message lands at its event time, plus a human reaction delay, plus typing time.
4. **Real viewers**: comments from a drop page, YouTube, Discord, a spreadsheet paste or a webhook are approved by
   the creator and woven in at the moment they fit, marked ✅.
5. **Render**: the same chat data is drawn by a canvas renderer in the browser and by Pillow + ffmpeg in the engine,
   and tests hold the two to each other.

Every chat carries an AI label that can't be removed.

## The parts

| path | what |
|---|---|
| `slopchat/` | the engine and CLI (Python: stdlib, Pillow, ffmpeg) |
| `server/` | the backend (FastAPI + SQLite): email-link sign-in, the job worker, minute packs through Stripe, comment moderation, watch pages, an owner panel |
| `site/` | the website (Astro, no framework runtime): the block, Make, and every other face |
| `web/` | the first version of the site. Kept because the engine and demo tests still hold the new one to it |
| `tools/` | build scripts: the Blender concrete (`tools/block3d/`), the share pictures (`tools/og/`), skin sync |
| `docs/` | the feature inventory the site is checked against (`FEATURES.md`), and the cost sheet (`money/`) |
| `OWNER.md`, `server/deploy/` | the runbook and launch checklist for whoever runs it |

## Run it

Needs Python 3.12+, Node 22.12+ and ffmpeg.

```bash
python3 -m venv .venv && .venv/bin/pip install -r server/requirements.txt
npm --prefix site ci && npm --prefix site run build
cd server && APP_ENV=dev ../.venv/bin/uvicorn app.main:app --port 8000
```

Open <http://localhost:8000>. The demo needs no keys: <http://localhost:8000/make/?demo=1&sample=1>. Writing a real
chat needs an OpenAI key in `OPENAI_API_KEY`. In dev, sign-in links are printed in the server log instead of emailed.

The engine also runs by itself:

```bash
python3 -m slopchat styles
python3 -m slopchat render my_clip.mp4 --style dynamic -o clip-with-chat.mp4
```

## Checks

```bash
.venv/bin/python -m pytest tests -q                   # engine: 997 tests
cd server && ../.venv/bin/python -m pytest -q         # server: 591 tests
cd site && npm run check                              # site: typecheck, 339 unit tests, the page checker
```

The page checker builds the site and walks every page at three widths in a real browser: no accessibility
violations (axe), no sideways scroll, no console errors, no broken links, and a probe per page that uses the thing
(turns the block, drags the chat, runs a demo export). It needs Playwright: `npm i -D playwright` in `site/`, or
point `PLAYWRIGHT_MODULE` at an installed copy. `npm run check:features` holds the site to the 783-row feature
inventory in `docs/FEATURES.md`.

## How it was built

By [bpawson](https://github.com/bpawson), working with Claude Code. The direction, the product decisions and the
taste are human. Most of the code was written by AI agents working to written briefs, with tests and a browser-based
page checker as the gate for every change.

## Rights

The code is here to read; there's no open-source licence. Fonts in `site/public/fonts/` and `slopchat/fonts/` are
under the SIL Open Font License (their licence files sit next to them), and `tools/vendor/axe-core` under its own.
The sample gameplay clip is Fortnite footage (Epic Games) used as an example. Not affiliated with YouTube, Twitch,
Discord, OBS or Epic Games.
