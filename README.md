# AI Slop Livechat

A side project: give it a recorded video and it writes a fake live chat for it, timed to what happens on screen. The
chat is labelled as AI and the label can't be turned off.

The interesting part is mostly the backend: a video analysis and generation pipeline, a job server that survives
crashes and provider outages, and a renderer that has to draw the same thing in two languages. The website is one
rotating cinder block, because it was funny.

![The site turning from page to page](docs/media/block-turning.gif)

It works and it's tested, but it was never launched. I've moved on to other things, so this is here to read.

## The pipeline (`slopchat/`)

Python, standard library plus Pillow and ffmpeg.

1. **Analyze.** Sample frames, transcribe the speech, and find moments. Loudness peaks and silences come straight from
   the audio with no API call, and a few extra frames are spent on the loud bits. Frames where nothing changed reuse
   the last description. The result is cached, so trying another style doesn't redo it.
2. **Plan.** One cheap call reads the whole video and plans what a chat would remember: running jokes, regulars,
   bets that get settled later.
3. **Write.** Chunks are written in parallel, each with the same cast and a compact memory of what came before, so
   separate calls read as one conversation.
4. **Time it.** Each message lands at its event, plus a reaction delay, plus typing time. Filler is a Poisson stream
   that follows how exciting the video is.
5. **Render.** The panel is redrawn only when the chat changes and piped raw into a single ffmpeg pass, so there are
   no temp files.

Repetition caps, message lengths and the safety filter are enforced in code rather than asked for in a prompt.
`python3 -m slopchat eval chat.json` scores a chat on them, offline.

## The server (`server/`)

FastAPI and SQLite in one process, with an in-process worker. Things I'd point at:

- **Usage accounting.** Jobs reserve time up front, settle to the measured length, and release on failure. Everything
  goes through `BEGIN IMMEDIATE` transactions and a ledger, so parallel jobs can't overdraw. Payment webhooks are
  idempotent, and tests replay them and deliver them eight at once.
- **Failure handling.** Interrupted jobs are re-queued on restart. During a provider outage jobs wait instead of
  failing. There are kill switches and a daily spend limit.
- **A load and fault test.** `server/scripts/loadtest.py` runs the real server against a fake OpenAI that rate-limits,
  times out, truncates replies and dies on cue, including `kill -9` in the middle of a job. Every scenario ends with an
  audit of the ledger.
- **Untrusted input.** Signed Discord interactions, webhooks, proof of work on the anonymous comment form, a strict
  CSP, and per-IP limits that know which proxy header to believe.

Measured on a 16-core desktop with the fake provider at realistic latency:

| | |
|---|---|
| 16 five-minute videos, 8 jobs at once | 78 s to a finished chat (p50), 98 s (p95) |
| API under 8 clients polling flat out | 750 requests/s, p95 15 ms |
| Memory | about 105 MB idle, 236 MB with 8 videos in flight |
| `database is locked` errors | 0 in every scenario |

The rest of the numbers are in [`server/deploy/DEPLOY.md`](server/deploy/DEPLOY.md#10-capacity-the-load-test-plan-size-and-worker-concurrency),
and the routes are in [`server/API.md`](server/API.md).

## The site (`site/`)

Astro, with no UI framework. The video work (frames, audio, MP4 export) happens in the browser, so the server only ever
sees small uploads.

![The editor: styling the chat by dragging it on the video](docs/media/make-style.jpg)

![Looking down into the block mid-turn](docs/media/block-cores.jpg)

The block is a small WebGL2 renderer of its own, about 8 KB gzipped. The geometry is built at runtime to fit the
window, and the concrete was made with a Blender script (`tools/block3d/`). The page you're reading stays normal HTML
on the front face, so text is sharp and it works with a keyboard and a screen reader. Weak devices get a CSS version.

## Running it

Python 3.12+, Node 22.12+ and ffmpeg.

```bash
python3 -m venv .venv && .venv/bin/pip install -r server/requirements.txt
npm --prefix site ci && npm --prefix site run build
cd server && APP_ENV=dev ../.venv/bin/uvicorn app.main:app --port 8000
```

The demo at <http://localhost:8000/make/?demo=1&sample=1> needs no keys. Writing a real chat needs `OPENAI_API_KEY`.
In dev, sign-in links are printed in the server log.

## Tests

```bash
.venv/bin/python -m pytest tests -q                # engine
cd server && ../.venv/bin/python -m pytest -q      # server
cd site && npm run check                           # types, unit tests, then every page in a real browser
```

The last one opens each page at three widths and checks accessibility (axe), overflow, console errors and links, then
uses the page: turns the block, drags the chat, runs an export. It needs Playwright
(`npm i --no-save playwright && npx playwright install chromium`, in `site/`).

## How it was made

I designed and directed it; most of the code was written with Claude Code, with the tests above as the bar for every
change.

No licence: have a look around, but please don't reuse it. Bundled fonts are under the SIL Open Font License and
`axe-core` is under its own. The sample clip is Fortnite footage (Epic Games). Not affiliated with any of the services
it mentions.
