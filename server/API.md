# AI Slop Livechat API (for the frontend)

Same origin: the backend serves `web/` at `/` and the API under `/api`. `/c/{handle}` serves
`web/c/index.html`, else `web/creator.html`, else `web/index.html` (the page reads `/api/public/{handle}`).
Auth is an HttpOnly cookie (`slop_session`), so just use `fetch(url, {credentials: "same-origin"})`.
Errors are always `{"detail": "human readable message"}` (validation errors too). Status codes worth handling: 401 sign in,
402 not enough minutes, 403 plan gate / closed, 409 wrong state, 413 too big, 422 invalid, 429 rate or
concurrency limit (`Retry-After` header), 503 paused / not configured.
Dev only: interactive docs at `/api/docs`.

## Auth

| Route | Body / query | Response |
| --- | --- | --- |
| `POST /api/auth/magic-link` | `{email, next?: "/path"}` | `{ok: true}` (always, unless 422 invalid/disposable, 429, 503, or 403 below). Also sets a short-lived `slop_login` cookie marking this browser. While `SIGNUPS` is `invite`/`closed`, an email with no account that isn't allowed in gets **403** `{"detail": "AI Slop Livechat isn't open for new accounts yet.", "code": "signups_closed"}` (`detail` stays a plain string): offer the waitlist. |
| `GET /api/auth/verify?token=` | the emailed link | HTML page. In the browser that asked for the link it auto-POSTs the token; anywhere else (other device, or a link someone sent you) it shows "Sign in as j\*\*\*@gmail.com?" and waits for a click (stops login CSRF). Email scanners can't burn the token either way. |
| `POST /api/auth/verify` | form `token=` -> 303 redirect to `next` (errors: redirect to `/login.html?login_error=...`); or JSON `{token}` -> `{ok, next, new_account}` | sets cookie (any previous session in this browser is ended). `new_account: true` = this sign-in just created the account. The form (emailed-link) flow sends a new account to `/start/` when `next` is generic (`/`, `/app.html`, `/login.html`, `/start/`, no query); JSON callers get `next` unchanged and apply the same rule (`web/js/ui.js` `landingAfterSignIn`). 403 `signups_closed` if sign-ups closed after the link was sent. |
| `GET /api/auth/session` | - | always 200: `{signed_in: false}` or `{signed_in: true, new_account, user: {id, email, plan, is_admin}}` (use this on public pages instead of `/api/me` to avoid a 401). `new_account` is true for 30 minutes after sign-up, until the first job. |
| `POST /api/waitlist` | `{email}` | `{ok: true}` (stored: normalised email + time; never says whether it was already listed), or `{ok: true, signups_open: true}` when sign-ups are open (nothing stored: just sign in). 422 invalid/disposable, 429 (5/hour per IP, 3/day per inbox). |
| `POST /api/auth/logout` | - | `{ok: true}` |

`next` must be a same-site path (`/...`, conservative URL characters, no `//`, no whitespace); anything else
becomes `/`. Free minutes are granted once per real inbox (case, `+tags` and Gmail dots don't create new ones) and
to at most `FREE_GRANTS_PER_IP_WEEK` new accounts per network per week; otherwise the account starts at 0 minutes.

CSRF: state-changing `/api/*` calls are refused (403) when the browser says they're cross-site
(`Sec-Fetch-Site: cross-site`), when `Origin` is another site, or when `Origin: null` comes without
`Sec-Fetch-Site: same-origin`. Plain `fetch()` from our pages is unaffected. Non-upload request bodies must be
<= 1 MB with a `Content-Length`.

## Account

`GET /api/plans` (public) -> `{plans: [Plan...], topup: {minutes:150, price_usd:10, valid_days:365, subscribers_only:true}, included_generations: 5, extra_generation_factor: 0.2}`

`Plan` = `{id, name, price_usd, monthly_minutes, one_time_minutes, max_video_minutes, presets: [..]|"all", custom_styles: n|"unlimited", export: "720p30"|"1080p60"|"2160p60", green_screen, label_restyle, label_large, priority, cli, concurrent_jobs, can_buy_topup, real_comments: n|"unlimited", integrations: ["dropbox", "paste", ...]}`
(`integrations`: which comment sources the plan may use, see "Community integrations": Free = dropbox + paste,
Creator/Pro = dropbox, discord, youtube, paste, webhook.)

`GET /api/me` ->
```json
{"user": {"id": 1, "email": "a@b.c", "created_at": 1790000000, "is_admin": false},
 "plan": "free",
 "limits": {"...Plan fields...": "", "custom_styles_used": 0, "max_video_seconds": 600,
            "included_generations": 5, "extra_generation_factor": 0.2},
 "balance": {"total_minutes": 10, "plan_minutes": 0, "topup_minutes": 0, "free_minutes": 10, "admin_minutes": 0,
             "buckets": [{"kind": "free", "remaining_minutes": 10, "amount_minutes": 10, "expires_at": null}]},
 "subscription": {"status": null, "plan": "free", "current_period_end": null, "has_billing_account": false},
 "service": {"paused": false}}
```
`GET /api/usage` -> `{balance: {...as above}, used_minutes_30d, ledger: [{minutes, reason, job_id, generation_id, at}]}`

### Your data (account page, `web/account/index.html`)
- `GET /api/account/export` -> a JSON download (`Content-Disposition: attachment`) of everything we hold about the
  signed-in user: `{format: "ai-slop-livechat-export/1", exported_at, account, sessions: [{created_at, expires_at, ip,
  user_agent}], minutes: {balance, grants}, ledger, jobs: [{..., settings, generations}], custom_styles,
  looks: [{name, look, saved_at}], creator_profile, posts, viewer_comments, other?, notes}`. No secrets, hashes, Stripe IDs or tokens. 10/hour.
  Generated chat.json files aren't included (download them from the workspace while the job exists).
- `POST /api/account/delete` `{email}` (must equal the account email, case-insensitive) -> `{ok: true, subscription:
  "none"|"cancelled"|"manual"}` and the session cookie is cleared. 422 wrong email, 409 while a video is still
  processing, 502 if Stripe refuses to cancel the subscription (nothing is deleted then), 5/hour.
  What happens: an active subscription is cancelled immediately in Stripe (no proration; "manual" = billing isn't
  configured, recorded in `account_deletions` for follow-up); every session and sign-in link ends; jobs' files are
  deleted and their titles/contexts/settings blanked; custom styles, saved looks, the creator page, posts and viewer comments are
  deleted, and so is every row in any other table keyed by `user_id` (Discord link, webhook token, watch pages, ...) (the handle stays blocked for look-alikes for 90 days); unused minutes are forfeited (ledger
  `forfeit:account_deleted`); the user row is anonymised (`deleted-{id}@deleted.invalid`, blocked). Kept for billing
  and tax records: ledger, grants, job durations/minutes, Stripe customer/subscription IDs. The free-minutes email
  hash stays, so signing up again with the same inbox gives a fresh account with 0 free minutes.

## Styles

`GET /api/styles` (works signed out) -> `{presets: [{name, label, tagline, accent, allowed, defaults}], custom: [CustomStyle], custom_limit, can_create_custom}`

Presets (8): `brainrot`, `dynamic`, `cynical`, `devotional`, `wholesome`, `sportscaster`, `backseat` (Backseat Pros),
`studyhall` (Study Hall); Free may use brainrot, dynamic and wholesome (`allowed`). `defaults` = the crowd's starting
room `{audience, regulars, humor, helpfulness, wordiness}` (the style file's chat defaults over the engine's), e.g.
studyhall `{"audience": "small", "regulars": 0.75, "humor": 0.4, "helpfulness": 0.9, "wordiness": 0.35}`. Show them as starting values: a
room key the user sets in `settings.chat` wins, an omitted one falls back to the crowd's.

`CustomStyle` = `{id, name, base, label, voice, rules: [str], filler: [str], accent, created_at, updated_at}`

`POST /api/styles/custom` / `PUT /api/styles/custom/{id}` body `{name<=40, base: preset name, label<=40, voice 10..800, rules: [<=8 x <=200], filler: [<=40 x <=40], accent?: "#rrggbb"}` (moderated; 422 if flagged) ·
`GET /api/styles/custom/{id}` · `DELETE /api/styles/custom/{id}`

## Your looks (server/app/looks.py; Make, step 3, Your looks)

Signed in only (401 otherwise). A look = `{name, o, at}`: `o` holds only the known look settings, cleaned like a
watch page's overlay (`watch.clean_overlay`: known keys, clamped numbers, `#rrggbb` colours; the label's text, its
size and `fps` are never kept), and `label_color` / `label_ink` only when the plan has `label_restyle`. `at` is unix
seconds; newest first. One look per name (case aside), at most 12. Writes: 60/hour.

- `GET /api/looks` -> `{looks: [Look], max: 12}`
- `PUT /api/looks/{name}` `{o, at?}` -> `{looks, max, saved, replaced, dropped}`: the same name is replaced; a new one
  with 12 kept pushes the oldest out (`dropped` = its name). 422 for an empty name or an `o` that isn't an object.
- `DELETE /api/looks/{name}` -> `{looks, max}` (404 if there's none by that name)
- `POST /api/looks/import` `{looks: [<=12 x {name, o, at?}]}` -> `{looks, max, added: [names], results: ["added" |
  "same" | "no_room", one per look sent]}`: the browser's looks, offered once after sign-in. The same settings as a
  look already kept is skipped; a taken name gets a number ("Stream 2"); nothing already kept is ever pushed out.

## Jobs: create -> upload -> start -> poll -> chat.json -> restyle

### `POST /api/jobs` (201)
```json
{"duration_s": 734.2, "interval": 4, "context": "minecraft gameplay", "title": "optional",
 "style": "brainrot", "custom_style_id": null,
 "settings": {"chat": {"audience": "medium", "regulars": 0.4, "humor": 0.8, "helpfulness": 0.15,
                       "callbacks": true, "arcs": true, "events": "all", "language": "auto", "safety": "standard",
                       "density": 1.0, "filler": 1.0, "crowd_size": 30, "reaction_delay": 1.4, "typing_cps": 7,
                       "stream_delay": 0, "streamer": "", "pronouns": "", "extra": "", "spam_waves": true, "seed": 0}},
 "has_audio": true, "audio_format": "webm", "width": 1920, "height": 1080,
 "real": {"source": "none|post|unused", "post_id": null, "replay": false}}
```
Only those `settings.chat` keys are accepted (+ `analysis.context`); any other key (the models included) or a bad
choice is a 422. Numbers are clamped (crowd_size 5-60, density 0.2-3, regulars / humor /
helpfulness 0-1, ...), strings trimmed (extra 300, streamer 40, pronouns 20, context 120). Choice keys
(`server/app/engine.py` `CHOICES`, lower-cased first):
- `audience`: `tiny | small | medium | big | huge` or a viewer count `"1"`-`"9999999"` (interpolated). tiny ~8
  viewers / 8 chatters, small ~40 / 15, medium ~200 / 30 (the classic engine), big ~2k / 45, huge ~20k / 60.
- `events`: `all | none` or a comma list of `first, latecomers, leavers, polls, questions, backseat, settings, clips,
  emotes, agree, threads, mod, copypasta`; `-name` removes one (`"all,-mod"`). Unknown names are a 422.
- `language`: `auto` (the video's spoken language, else English) or a code (`xx` / `xx-yy`). The engine writes
  en es pt fr de it nl pl tr id tl sv da no fi ro cs hu vi (Latin script) and falls back to English otherwise.
- `safety`: `standard | strict` (strict = for young audiences: also no swearing, innuendo, drugs or drinking).
- `names`: `anyone | creator_only` (creator_only: other people the creator names, a teammate or a coach, become
  their role in the chat and the stored plan).

`callbacks` / `arcs` are booleans (default true). `wordiness` 0-1 is line length (0 terse real chat, 1 roomy jokes).
Room keys (`audience`, `regulars`, `humor`, `helpfulness`, `wordiness`) left out
come from the crowd's `defaults` (`GET /api/styles`); `crowd_size` / `density` / `filler` are multipliers on top of
`audience` (relative to medium's 30 / 1.0 / 1.0). What every key does, for users: `web/help/technical/` `#chat-settings`.
`interval` 3-10 s. `audio_format`: webm | ogg | wav | mp3 | m4a. Reserves `ceil(duration_s)` seconds of credit.

Response = `Job` (below) plus `upload`:
```json
{"max_total_bytes": 20297728, "max_request_bytes": 10485760,
 "audio": {"required": true, "format": "webm", "file_extension": ".webm",
           "spec": "mono, 16 kHz; webm/ogg Opus ~32 kbps preferred (WAV allowed but large)",
           "segment_seconds": 600, "segments": [{"seg": 0, "start": 0.0, "duration": 600.0},
                                                 {"seg": 1, "start": 600.0, "duration": 134.2}],
           "put_url": "/api/jobs/{id}/audio/{seg}"},
 "frames": {"interval": 4.0, "width": 512, "format": "image/jpeg", "max_frame_bytes": 409600,
            "count": 184, "max_frames": 184, "timestamps": [2.0, 6.0, 10.0],
            "rule": "frame k is sampled at t=(k+0.5)*interval seconds (mid-window), last one clamped to duration-0.05",
            "post_url": "/api/jobs/{id}/frames",
            "post_fields": "multipart/form-data: repeated 'files' (JPEG) + 'timestamps' (JSON array, same order)",
            "min_required_fraction": 0.8,
            "extra": {"max": 28, "min_gap_s": 0.25, "optional": true, "rule": "..."}},
 "start_url": "/api/jobs/{id}/start"}
```
Upload rules: every request <= 10 MB (`Content-Length` required); frames <= 400 KB each, <= 1280 px,
real JPEG that fully decodes, timestamps exactly from `upload.frames.timestamps`, plus optionally up to
`frames.extra.max` (15%) extra "quick look" frames at other times (adaptive sampling: the web app puts them at the
audio's sudden loud moments) that are >= `min_gap_s` from every regular timestamp and not after the last one (a 422
otherwise, or once the budget is used); extras never count toward the 80% minimum; whole job <= `max_total_bytes`
(1.5 MB per video-minute + 1 MB; WAV jobs get 2.5 MB/min and 240 s segments). Re-uploading a segment or
frame replaces it. Uploads are rate-limited (600 requests/hour per account) and get 409 once the job has started.

- `PUT /api/jobs/{id}/audio/{seg}` raw body (Content-Type `audio/webm` etc.) -> `{ok, seg, bytes, duration_s}`.
  The file must really be the job's `audio_format` container with exactly one audio stream (the demuxer is forced:
  an Ogg file sent for a `webm` job is a 422). Its length is measured by decoding and counting samples, never from
  the container header; non-last segments must be within 3 s of `segment_seconds`, none may be > 3 s longer.
- `POST /api/jobs/{id}/frames` multipart (`files` x N, `timestamps` = JSON array) -> `{ok, received, frames_total, frames_expected}`. Batch ~50-150 frames per request.
- `PUT /api/jobs/{id}/replay?offset_s=0` raw body = yt-dlp `*.live_chat.json` (<= 20 MB; YouTube Premiere/live
  replay). `offset_s` shifts its timestamps onto this video. Flagged and out-of-range messages are dropped; more
  than 5000 messages are sampled evenly down to 5000. 20 uploads/hour per account.
  -> `{ok, messages, first_t, last_t}`. `DELETE /api/jobs/{id}/replay`. Use with `real.replay: true`.
- `POST /api/jobs/{id}/start` -> `Job`. Needs every audio segment and >= 80% of the regular frames. Credit is settled here
  (402 if the extra isn't covered) to the billed duration = the longer of the decoded audio and the span the
  uploaded frames cover (last frame + interval/2, capped at `duration_s`). That is `measured_s`.

### `Job` (GET /api/jobs/{id}; GET /api/jobs -> `{jobs: [Job]}`)
```json
{"id": "vjIC9dojm6g0QPuQ", "status": "created|queued|analyzing|ready|failed|expired|purged",
 "state": "awaiting_upload|queued|analyzing|generating|done|failed|expired|purged",
 "stage": "transcribing", "waiting": null, "progress": 0.35, "error": null, "title": null,
 "declared_s": 734.2, "measured_s": 734.25, "minutes_charged": 12.25, "interval": 4.0,
 "context": "minecraft gameplay", "has_audio": true, "api_usd": 0.0123,
 "created_at": 0, "started_at": 0, "finished_at": 0, "expires_at": 0,
 "replay": {"messages": 120, "first_t": 3.0, "last_t": 700.1},
 "included_generations_left": 4, "extra_generation_minutes": 2.45,
 "generations": [{"n": 1, "style": "brainrot", "custom_style_id": null, "status": "waiting|queued|running|done|failed",
                  "error": null, "api_usd": 0.004, "minutes_charged": 0, "message_count": 812,
                  "real": {"source": "unused", "post_id": null, "replay": false}, "real_count": 3,
                  "created_at": 0, "finished_at": 0, "chat_url": "/api/jobs/{id}/chat.json?generation=1",
                  "retry_in_s": null}],
 "uploads": {"audio_segments": [0], "frames": 120, "bytes": 123456}}
```
Poll every 1-2 s while `state` is queued/analyzing/generating. If the service is paused (daily spend cap / kill
switch) after a job was queued, it stays `queued` with `stage` "paused (high demand) - will resume automatically".
If OpenAI itself is down (server errors, timeouts, rate limits past the client's patience; never no credit, a bad key,
a bad request or a refusal), the analysis or generation goes back to `queued` (minutes still held) with `stage`
"waiting for OpenAI" and `waiting: {reason: "openai", retry_in_s, retries, max_wait_s, message}` (`message`: "OpenAI
is having trouble, we'll retry automatically (next try in 2 min)."); that generation's `retry_in_s` is set too. It is
retried after 1, 2, 4, 8, then 15 min (`OUTAGE_RETRY_FIRST_S`, `OUTAGE_RETRY_MAX_S` = 30 min in all), then failed and
refunded with an `error` saying OpenAI was down. `waiting` is null otherwise.
`queue`: while the video waits for a free spot (status `queued`, not an outage wait), `{ahead, message}`: how many
videos started before it (same or higher priority) are still waiting, and a plain sentence Make can show as is
("2 videos ahead of yours. It starts by itself, no need to wait here."); null otherwise.
`error` is always a user-facing sentence (never an internal message). `uploads` only while awaiting upload;
`upload` (the plan) is repeated on GET while awaiting upload, so an interrupted upload can resume.

- `GET /api/jobs/{id}/chat.json?generation=n` (default: latest done) -> the engine's chat.json plus
  `ai_label: "AI SLOP LIVECHAT"`, `job_id`, `generation`. Messages `{t, user, text, kind: ai|filler|spam|real|creator,
  reply_to?, tag?}`; crowd entries `{name, role: viewer|member|mod|real|creator, avatar, persona?, weight?}` (role
  `real` -> show a ✅ badge). Real viewers' crowd entries and `kind: "real"` messages also carry `source`: `dropbox |
  discord | youtube | paste | webhook | replay` (where the comment came from; optional to show).
  Engine 2 chats (`version: 1, engine: 2`) add optional fields; older chats and renderers that ignore them keep
  working: `reply_to` (the chatter being answered; `text` already starts with `@name`), `tag` (from the writer:
  `punchline | callback | answer | tip | prediction`; from local dynamics: `first | latecomer | newcomer | leave |
  copypasta | vote | emotes | agree | clip | settings | mod`), top-level `settings` (the resolved chat settings), `plan` (v2:
  `{version: 2, language, premise, nicknames, bits, lore, copypasta, polls, cast, presence, entrances, exits, quirks}`,
  fields in `web/help/technical/` `#chat-json-plan`), `language` (only when not English) and `safety: {dropped: n}`
  (only when the safety filter dropped lines). The chat editor keeps `reply_to` / `tag` / `source` on save.
- `POST /api/jobs/{id}/generate` (202) `{style | custom_style_id, settings: {chat: {...}}, real?: {...}}` -> `Job`
  (same `settings.chat` keys and rules as `POST /api/jobs`).
  Restyle from the cached analysis. The first 5 non-failed generations are included; after that each costs
  `extra_generation_minutes` (refunded if it fails). `analysis.*` settings are rejected here.
- `DELETE /api/jobs/{id}` -> `{ok}`: deletes files now; refunds the reservation if never started.

Retention: frames/audio deleted right after analysis; analysis + chat.json 30 days (`expires_at`).

## Billing

- `POST /api/billing/checkout` `{price: "pack60"|"pack150"|"pack450"}` -> `{url, id}`: redirect to `url`. A
  one-time Stripe Checkout for that minute pack (any signed-in account; pack minutes never expire; the server
  finds each pack's Stripe price by its lookup key). Returns to `/account/?checkout=success&session_id=...` or
  `/pricing/?checkout=cancelled`. Minutes arrive via webhook a few seconds later, credited once per checkout:
  poll `/api/me`. 422 for anything but a pack id, 503 if Stripe isn't set up. No subscription is sold; accounts
  that had one before packs keep it until it ends.
- Refunds remove the refunded share of that purchase's unused minutes (spent minutes stay spent); a dispute
  (chargeback) removes all of its unused minutes.
- `POST /api/billing/portal` -> `{url}` (Stripe Customer Portal; returns to `/account`).
- `POST /api/webhooks/stripe` (Stripe only).

## Community drop box

### Creator (signed in)
- `GET /api/creator/profile` -> `{profile: Profile|null, suggested_handle: "name"|null}`
- `PUT /api/creator/profile` `{handle?, display_name?<=40, bio?<=300, avatar_url?: "https://...", avatar_color?: "#rrggbb", dropbox_open?: bool, show_comments?: bool}` -> `{profile}`.
  Handle: 3-30 chars `a-z 0-9 - _`, case-insensitive, unique (409), some reserved (422). Look-alikes count as the
  same handle (`mr-beast` = `mrbeast` = `mrb3ast`, 409), a handle given up stays blocked for others for 90 days,
  and handles starting/ending with admin / official / moderator / slopchat are reserved.
  `avatar_url`: `https://host/path` with plain URL characters only (no quotes, parentheses, spaces, backslashes).
  Invisible and text-direction characters are stripped from all names and texts (emoji ZWJ sequences survive).
  `Profile` = `{handle, display_name, bio, avatar_url, avatar_color, dropbox_open, show_comments, page_url}`
- `GET /api/creator/posts` -> `{posts: [{id, title, body, open, created_at, updated_at, comment_counts: {pending, approved, rejected}}]}`
- `POST /api/creator/posts` `{title<=100, body<=1000, open: true}` (201) · `PUT /api/creator/posts/{id}` (same body) · `DELETE /api/creator/posts/{id}`
- `GET /api/creator/comments?status=pending|approved|rejected|all&post_id=&unused=1&limit=100&before_id=&source=` ->
  `{comments: [{id, post_id, name, text, status, created_at, decided_at, used_at, used_in_job, source, can_block, mod_note}], counts: {pending, approved, rejected, approved_unused}, pending_cap: 500}`
  `source` = `dropbox | discord | youtube | paste | webhook` (show it as a small badge); `can_block` is true for
  Discord / YouTube comments (they carry a hashed author id). `mod_note` is null, or why moderation let a flagged
  comment through to the queue: `"flagged: violence (gaming?)"` (see Community integrations).
- `POST /api/creator/comments/block` `{ids: [..]}` -> `{ok, blocked, rejected}`: block the people behind those
  comments (Discord / YouTube only); their pending comments are rejected and future ones are dropped silently
  (Discord users still see the normal "sent" reply, so blocks can't be probed).
- `POST /api/creator/comments/decide` `{ids: [..], action: "approve"|"reject"|"delete"}` -> `{ok, updated}`
- `POST /api/creator/comments/mark-used` `{ids: [..], used: true|false, job_id?}` -> `{ok, updated}`
  (generations mark their comments used automatically when they finish).
- Weave into a job/generation with `real: {source: "unused"}` (all approved, not yet used),
  `{source: "post", post_id}` (approved comments on that post), and/or `replay: true`.
  Per-generation cap: Free 10, Creator 200, Pro unlimited (`limits.real_comments`); drop-box comments first,
  replay fills the rest (sampled evenly across the video).

### Public (no account)
- `GET /api/public/{handle}` -> `{profile: Profile, posts: [{id, title, body, open, created_at, updated_at, approved_count, comments?}], approved_count, general_approved_count, comments?}`.
  `comments` (`[{name, text, created_at}]`, approved only, latest 100) appear only if the creator enabled `show_comments`.
- `GET /api/public/{handle}/posts` -> `{posts: [...]}`
- `GET /api/public/{handle}/challenge` -> `{token, difficulty, min_wait_ms, expires_in, algorithm}` (403 if the drop box is closed)
- `POST /api/public/{handle}/comments` (201) `{name<=22, text<=180, post_id?: int, challenge: token, nonce: "123", website: ""}` -> `{ok: true, status: "pending"}`.
  A challenge is spent as soon as it is verified, even if moderation then fails (422) or is unavailable (503):
  on any error, fetch a new challenge before retrying.
  `website` is a honeypot: render it hidden (off-screen, `tabindex=-1`, `autocomplete=off`) and send it empty.
  Fetch the challenge when the form is shown, submit no sooner than `min_wait_ms` later (400 "Slow down"),
  one comment per challenge. 422 if moderation rejects it, 429 if rate-limited or the box is full.
  Never ask viewers for an email.

Proof-of-work (browser):
```js
async function solve(token, bits) {
  const enc = new TextEncoder();
  for (let n = 0; ; n++) {
    const d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(`${token}:${n}`)));
    let z = 0;
    for (const b of d) { if (b === 0) { z += 8; continue; } z += Math.clz32(b) - 24; break; }
    if (z >= bits) return String(n);
  }
}
```
(difficulty 14 = ~16k hashes, well under a second on a phone; start solving while the viewer types.)

## Community integrations

Every integration feeds the same queue as the drop box: comments are cleaned (invisible / control characters
stripped, names made overlay-safe, max 22 / 180 chars), moderated (OpenAI, fails closed: 503 and nothing stored;
game talk OpenAI flags for violence alone at a low score, such as "more canyon fights please", is queued with a
`mod_note` instead of refused, see `slopchat/safety.py` `game_violence_only`; the drop box does the same),
capped by the 500-pending limit, and land as `pending` with a `source`. Nothing reaches a chat until the creator
approves it; per-generation real-comment caps are unchanged. External ids (Discord user ids, YouTube channel /
comment ids, webhook item ids) are only ever stored as keyed hashes (HMAC with `APP_SECRET`).
Plan gate (`plans.py`): Free = drop box + paste/CSV; Creator & Pro = all of them. 403 otherwise.

Import result (`Result`) = `{received, imported, flagged, duplicates, skipped, skip_reasons: {too_long|empty|queue_full|blocked_author|over_line_cap: n}}`.

### Status (signed in)
`GET /api/creator/integrations` ->
```json
{"allowed": {"dropbox": true, "discord": true, "youtube": true, "paste": true, "webhook": true},
 "discord": {"configured": true, "linked": true, "guild_id_hint": "…4821", "label": "Slop Squad",
             "channel_name": "slop-chat", "restrict_channel": true, "linked_at": 0, "code_pending_until": null},
 "youtube": {"configured": true, "available": true, "max_comments": 500},
 "paste": {"max_lines": 500},
 "webhook": {"active": true, "hint": "x9Qa", "created_at": 0, "last_used_at": 0},
 "blocked_authors": 0, "comment_counts_by_source": {"dropbox": 3, "discord": 1, "youtube": 0, "paste": 0, "webhook": 0}}
```
`DELETE /api/creator/integrations/blocks` -> `{ok, removed}` (unblock everyone).

### Discord (HTTP interactions, no bot process)
- `GET /api/integrations/discord/info` (public) -> `{configured, app_id, invite_url, oauth, commands: [{name, description, managers_only}]}`.
  `invite_url` uses scope `applications.commands` only (no bot user, no permissions).
- `POST /api/creator/integrations/discord/link-code` -> `{code: "ABCD-EFGH", expires_at, expires_in: 600, command: "/slop-link code:ABCD-EFGH"}`.
  Needs a drop page (409) and the plan (403); 503 if Discord isn't configured; 20/hour. Single use, 10 minutes,
  stored hashed; a new code invalidates the previous unused one.
- `PUT /api/creator/integrations/discord` `{restrict_channel?: bool, label?: str<=40}` -> `{discord: {...status}}` (404 if not linked).
- `DELETE /api/creator/integrations/discord` -> `{ok, unlinked}`.
- `POST /api/integrations/discord/interactions` - Discord only. Ed25519-verified (`X-Signature-Ed25519` over
  `X-Signature-Timestamp` + raw body, against `DISCORD_PUBLIC_KEY`), timestamps older/newer than 5 min refused,
  each interaction id handled once, body <= 64 KB, 401 on any signature problem (30 failures / 10 min / IP -> 429).
  PING -> PONG. Every reply is ephemeral with mentions disabled. Commands:
  - `/slop message:<text> [post:<autocomplete>]` -> the linked creator's queue (source `discord`, name = server
    nickname / display name, cleaned). Same rules as the drop box: drop box open, post open, <= 180 chars,
    moderation, plus 3 per 10 min and 40 per day per Discord user, 120 per 10 min per server. The reply says the
    message and display name may appear in the creator's videos with a ✅ badge (no personal info). If the
    answer isn't ready within 2 s (slow moderation) the endpoint returns a deferred ephemeral response and PATCHes
    `webhooks/{app_id}/{token}/messages/@original` when done (retries 404 / 429 / 5xx).
  - `/slop-teaser` -> the creator's newest open teaser post (ephemeral: anyone can run it, so public replies would
    let any member spam the channel with it).
  - `/slop-link code:<code> [this_channel_only]`, `/slop-channel where:here|anywhere`, `/slop-unlink`:
    Manage Server only (`default_member_permissions`, re-checked on the server). One server <-> one creator;
    linking a new server moves the creator's link; a server linked to someone else must be unlinked first.

### YouTube comments import
`POST /api/creator/integrations/youtube/import` `{url: video / Short / live URL or 11-char id, post_id?, max?: 1..500}` ->
`{ok, video_id, fetched, pages, more_available, ...Result}`. Official YouTube Data API v3 only (`commentThreads.list`,
`part=snippet, maxResults=100, order=relevance, textFormat=plainText`, following `nextPageToken`, max 5 pages =
500 comments; never scraping). Name = author display name (leading @ dropped), text = `textOriginal` (HTML
stripped, > 180 chars skipped). Re-imports skip comments seen before (`duplicates`). Limits: 10 imports / hour and
30 / day per creator; each page costs 1 quota unit and the site stops at `YOUTUBE_DAILY_UNITS` (default 9000 of the
key's 10,000) per Pacific-time day. Errors: 422 bad link / comments off, 404 video not found, 403 private,
429 daily limit, 502 YouTube unreachable, 503 not configured.

### Paste / CSV
`POST /api/creator/integrations/paste` `{text<=200000 chars, format?: "auto"|"lines"|"csv", post_id?}` ->
`{ok, lines, truncated, ...Result}`. Lines: `name: message` or `message` (name "viewer"); CSV: header row with a
`message`/`text`/`comment` column (+ optional `name`/`author`/`user`), or `format: "csv"` for headerless
`name,message`. First 500 lines per import. 30 imports / hour. Files: read them in the browser and send the text.

### Webhook (connect anything)
- `POST /api/creator/integrations/webhook` (201) -> `{url, token, active, hint, created_at, last_used_at}`: create or
  rotate (the old URL dies at once). The URL is shown once; only a hash is stored.
- `DELETE /api/creator/integrations/webhook` -> `{ok, revoked, webhook}`.
- `POST /api/integrations/webhook/{token}` (no cookies, any origin) body `{name?, text, post_id?, id?}` or a list of
  up to 50 -> `{ok, ...Result}`. `text` may also be called `message`; `id` (your own id, <= 200 chars) makes
  retries idempotent (`duplicates`). The drop box must be open (403) and the post open; body <= 64 KB (413);
  120 requests/hour and 2000 comments/day per creator; unknown tokens 404 (20 / 10 min / IP, then 429).
  Moderation unavailable -> 503 (retry later). The token is redacted from the app's access log (and Caddy's, see
  `deploy/Caddyfile`).

```bash
curl -X POST 'https://aisloplivechat.com/api/integrations/webhook/slopwh_...' \
  -H 'Content-Type: application/json' \
  -d '[{"name": "viewer123", "text": "you will fall off the bridge", "id": "row-17"}]'
```
Zapier: "Webhooks by Zapier" -> POST, payload type JSON, data `name` / `text` (map them from your trigger, e.g. a
Google Form or a Typeform answer). Make: HTTP -> "Make a request", method POST, body type raw JSON.
n8n: "HTTP Request" node, POST, JSON body. Treat the URL like a password.

### One-click "Add to Discord" (OAuth2 install, server/app/discord_oauth.py)
Needs `DISCORD_CLIENT_SECRET` too (`GET /api/integrations/discord/info` and `GET /api/setup` say `oauth: true`).
The link-code path above stays as the fallback.
- `POST /api/creator/integrations/discord/oauth/start` `{return_to?: "start"|"dashboard"}` -> `{url, expires_in: 600,
  redirect_uri}`. Send the browser to `url` (Discord's own authorize screen + server picker; scope
  `applications.commands guilds`, `integration_type=0`, still no bot user and no permissions). 403 plan, 409 no drop
  page yet, 503 not configured, 20/hour.
- `GET /api/integrations/discord/oauth/callback?code&state&guild_id` (Discord redirects here; register this exact URL
  under OAuth2 -> Redirects). `state` is HMAC-signed (APP_SECRET), bound to the signed-in user, 10 minutes, single
  use. The code is exchanged server-to-server; the server comes from the token response's `guild`, or (fallback) the
  redirect's `guild_id` only if `/users/@me/guilds` says this person owns / manages it. Then the same `discord_links`
  row as `/slop-link` is written (label = server name, any channel; a pending link code is dropped) and the
  browser goes to `/start/?discord=RESULT#community` (or `/dashboard.html?discord=RESULT#integrations`).
  `RESULT`: `linked | cancelled | expired | signin | error | taken | plan | noguild | config`. The access token is
  used once and never stored; code / state are redacted from access logs.

## Easy setup (server/app/setup.py, page `/start/`)

- `GET /api/setup` -> `{state, steps: ["account","make","channel","community","biolink","first","done"], presets: [...ids],
  facts: {plan, allowed: {dropbox, discord, youtube, paste, webhook}, profile: Profile|null, suggested_handle,
  discord: {configured, oauth, linked, label}, youtube: {configured, available}, open_posts, jobs}}`.
- `PUT /api/setup` any of `{step, done: [step], skipped: [step], preset: id|"", channel_id: "UC..."|"",
  latest_video_id: id|"", finished: bool}` -> `{state}`. Merges; `""` / `false` clears. `state` =
  `{v: 1, step?, done?, skipped?, preset?, channel_id?, latest_video_id?, finished_at?}` (<= 4 KB, 120 writes/hour).
  The workspace reads `preset` as the account's default look (`app.html?preset=ID` applies one directly).
- `GET /api/setup/handle?h=` -> `{handle (normalised), valid, available, message|null, alternatives?: [..]}` (60 / 10 min).
- `POST /api/setup/youtube-channel` `{input}`: channel URL (`/@handle`, `/channel/UC...`, `/user/..`, `/c/..`), `@handle`,
  bare handle, `UC...` id, or a video / Short / live URL -> `{channel_id, title, handle, avatar_url|null,
  latest_video: {id, title, thumb, url}|null, handle_suggestion, handle_available, handle_alternatives: [..],
  has_profile, can_import}`. YouTube Data API v3 only: `channels.list` (forHandle / id / forUsername) + the uploads
  playlist's newest `playlistItems.list` item (+ `videos.list` first for a video link), 1 quota unit each, reserved
  through the same daily guard as imports. Cached in memory for 1 hour (cache hits cost nothing); 12 lookups/hour
  and 40/day per account. Saves only `channel_id` / `latest_video_id` into the setup state. Errors: 422 not a
  channel, 404 not found, 429 daily quota, 502 YouTube down, 503 no `YOUTUBE_API_KEY` (the page falls back to manual
  fields). It never writes the profile: the page then saves the handle / name / avatar with `PUT /api/creator/profile`.

## Watch-with-chat pages (server/app/watch.py)

A creator publishes one finished generation as a public page, `/w/{slug}`: viewers watch the creator's own
YouTube video (IFrame Player API on youtube-nocookie.com) with the chat replaying in sync beside it (or over it).
Nothing is rendered or uploaded. The page keeps its own trimmed copy of the chat (`published_pages.chat_json`),
so it stays up after the 30-day job retention, until the creator unpublishes it or deletes the account.
Live pages per plan (`limits.published_pages`): Free 1, Creator 25, Pro `"unlimited"`; over the limit -> 403
(pages published before a downgrade stay up). Workspace UI: `web/js/publish.js` (`openPublishDialog`).

- `POST /api/jobs/{id}/publish` (201) `{generation, youtube_url, title?<=100, offset_s?: -3600..3600,
  overlay?: {saved look}, layout: "side"|"overlay"}` -> `{page: Page, slug, url}`.
  `youtube_url`: youtube.com/watch?v=, youtu.be/, /shorts/, /live/, /embed/ or a bare 11-character id (422 otherwise).
  `offset_s` = the YouTube time where the chat's 0:00 is (e.g. 12 for a 12 s intro added before uploading).
  `overlay` keys are whitelisted/clamped like DEFAULT_OVERLAY (unknown or malformed values are dropped; `label` /
  `label_scale` are never stored: the label is always AI SLOP LIVECHAT, large on Free). Title and `sublabel` are
  moderated (422 / 503 like posts). 404 unknown job/generation, 409 chat already deleted by retention, 413 too big.
  The title never defaults to the job title (often a file name).
- `GET /api/published` -> `{pages: [Page], used, limit: n|"unlimited"}` · `GET /api/published/{slug}` -> `{page}`
- `PUT /api/published/{slug}` any of `{youtube_url, title, offset_s, overlay, layout, generation}` -> `{page}`
  (`generation` re-copies that generation's chat while the job still has it).
- `DELETE /api/published/{slug}` -> `{ok}` (the copied chat is deleted with it).
- `Page` = `{slug, url, path, job_id, generation, youtube_id, youtube_url, title, offset_s, overlay, layout,
  message_count, created_at, updated_at}`. Rate limit: 30 writes/hour per account.

Public (no account; 300 requests / 10 min per IP; `Cache-Control: public, max-age=60`):
- `GET /api/public/watch/{slug}` -> `{slug, title, youtube_id, offset_s, layout, overlay (+label, label_scale),
  creator: {handle, display_name, avatar_url, avatar_color, dropbox_open, page_url: "/c/handle"}|null,
  ai_label: "AI SLOP LIVECHAT", message_count, updated_at, made_with_url: "/?ref=CODE", chat: {version, style, label,
  accent, duration, crowd: [{name, role, avatar}], messages: [{t, user, text, kind}]}}`. Only what the player draws
  is published (no personas, plan notes or generation settings); real viewers' names are included (they consented
  to appearing in videos). 404 when unknown, unpublished or the creator is banned.
- `GET /w/{slug}` -> `web/w/index.html` with that page's `<title>`, description, Open Graph / Twitter tags
  (og:image = `https://i.ytimg.com/vi/{id}/hqdefault.jpg`) filled in server-side between the `<!--W:META-->`
  markers (404 + generic tags when unknown). `/w/index.html?demo=1` is a layout demo with the fixture chat over a
  public sample video (timing doesn't match); `?debug=1` exposes `window.__watch` for checking sync.

## Referrals (server/app/referrals.py)

- `?ref=CODE` on any page (not /api) sets an HttpOnly first-party cookie `slop_ref` for 30 days (first touch wins;
  unknown codes are ignored). A magic link requested with that cookie remembers it, so opening the link on another
  device still counts. Only a brand-new account is attached to the referrer.
- Reward on the referee's FIRST PAYMENT (subscription invoice with `amount_paid` > 0, or a top-up), never on sign-up:
  referrer 30 min, referee 15 min, as `bonus` buckets valid 12 months (spent like a top-up). Self-referral and the
  same canonical inbox (case, +tags, Gmail dots) are blocked; at most 10 referrer rewards per rolling 30 days (the
  referee still gets theirs). A fully refunded / disputed qualifying purchase revokes what's left of both bonuses.
  Owner settings (env): `REFERRALS_ENABLED` (default 1), `REFERRAL_REFERRER_MIN` (30), `REFERRAL_REFEREE_MIN` (15),
  `REFERRAL_MONTHLY_CAP` (10).
- `GET /api/referrals` -> `{code, link, enabled, reward: {referrer_minutes, referee_minutes, valid_days, monthly_cap},
  stats: {signed_up, pending, rewarded, blocked, minutes_earned, rewards_left_this_month}, referred: null|"pending"|"rewarded"|...}`.
  UI card: `web/js/referral.js` (`mountReferralCard(el)`).

## Admin (ADMIN_EMAILS only; others get 404)
- `GET /api/admin/stats` -> users / jobs / spend / sales / worker / guard summary, plus (server/app/admin_stats.py)
  `daily` (30 UTC days: signups, active_users, jobs, jobs_failed, video_minutes, api_usd, revenue_usd), `money`
  (mrr_usd, revenue_30d_usd_est, api_usd_30d, margin_30d_usd_est, api_usd_per_video_minute_30d), `usage`,
  `top_errors_7d`, `comments`, `published`, `referrals`, `switches` {pause_free, pause_all, env_pause_free, env_pause_all,
  economy, env_economy: off|on|auto}. `guard` includes `economy: {on, reason, mode, switch, auto, auto_since,
  chat_model, vision_model}`. `costs` (margin protection, ops.cost_window): `{days, since, usd, minutes, usd_per_min,
  threshold, min_minutes, enough_data, over, normal_usd_per_min, margins: [{id, name, price_usd, minutes, api_usd,
  margin_usd, margin_pct, break_even_usd_per_min}], models: {chat, vision, normal_chat, economy_chat, base_url},
  economy_saving}`: real API cost per consumed video-minute (net job-linked ledger charges) over the window.
  Revenue is a gross estimate from webhook grants at list price (Stripe is the source of truth).
  `ops` (server/app/ops.py): `{signups: {mode, invites}, waitlist: {count, new_7d}, alerts: {enabled, recipients,
  weekly_summary, recent: [{kind, label, subject, delivery: email|console|failed|no_recipients, repeats, at}]},
  backups: {enabled, hour_utc, keep, last_at, last_bytes, last_file, last_error: {at, error}|null, count: {daily,
  weekly}, offsite: {enabled, last_at, last_error}}, models_unavailable: [{model, role, reason, retry_in_s}], proxy,
  email_problem}`. `openai` (admin_stats.openai_limits: the engine's shared per-model rate limiters, since the last
  restart): `{models: [{model, allowed_now, ceiling, in_flight, peak_1h, throttled_1h, paused_1h_s, paused_now_s,
  status: ok|limited|at_ceiling, requests}], ceiling, worker_concurrency, queued, level: ok|info|warn, advice,
  window_s}`; `advice` is one plain sentence on whether to raise `WORKER_CONCURRENCY` / `OPENAI_MAX_CONCURRENCY`.
- `POST /api/admin/pause` `{pause_free?: bool, pause_all?: bool}` -> guard state
- `POST /api/admin/economy` `{on: bool}` -> guard state (the owner's economy-mode switch, db flag `economy`;
  `ECONOMY=on` still forces it, `ECONOMY=auto` can still switch it on)
- `POST /api/admin/test-alert` -> `{ok, delivery: email|console|no_recipients, recipients}` (sent now, ignores the
  hourly cooldown; 502 if the email provider refuses; 5/hour)
- `POST /api/admin/backup` -> `{ok, file, bytes, weekly, deleted, offsite: null|"ok"}` (500 on failure; 6/hour)
- `GET /api/admin/waitlist` -> `{count, entries: [{email, created_at}]}`; `POST /api/admin/waitlist/remove` `{email}`
  -> `{ok, removed}`
- Owner panel: `/admin.html` (shows "not authorised" to everyone else; the API is the real guard).

## Health
- `GET /api/health` -> `{ok, db, engine, ffprobe, worker: {running, healthy, active, queued}, warnings: [code],
  email, billing, paused: {all, free}}`; 503 when the database, engine, ffmpeg or (enabled) worker is broken. Used by
  Railway's deploy healthcheck. `warnings` are short codes only (production): `resend_api_key_not_set`,
  `email_from_not_set` (neither EMAIL_FROM nor APP_URL), `admin_emails_not_set`, `app_url_not_https`, `backup_failing`.
- `GET /api/health/live` -> `{ok: true}`: no database, disk or engine; for uptime monitors.

## Frontend rules (security)
- Everything user-supplied comes back as plain text: creator `display_name`, `bio`, post `title`/`body`, viewer
  comment `name`/`text`, custom style fields, job `title`/`context`, and chat.json `user`/`text`/crowd names
  (they include real viewers' names). Render with `textContent` / `createTextNode`, never `innerHTML`, and
  draw on canvas with `fillText`. Put `avatar_url` only in `<img src>` (never in inline CSS) and keep
  `avatar_color`/`accent` to the `#rrggbb` values the API validated.
- CSP (sent on every page, see `server/app/headers.py`): scripts only from our origin and cdn.jsdelivr.net, plus
  the inline `<script>` blocks and `on*="..."` handlers that exist in the shipped HTML (allowed by sha256 hash,
  recomputed when the files change). Anything injected at runtime is blocked, so don't build `<script>` or
  `onclick=` strings in JS, and don't use `eval`/`new Function`. Styles: own files, inline styles and Google
  Fonts. Images: own, `data:`, `blob:`, any https. `fetch()`: own API and cdn.jsdelivr.net only. Pages can only be
  framed by our own origin. Only `/w/*` (watch pages) may also load scripts from https://www.youtube.com (the IFrame
  API) and frame https://www.youtube-nocookie.com / https://www.youtube.com (`headers.csp_for`).
- Caching: `.html/.js/.css` are `Cache-Control: no-cache` (revalidated with ETag); files under `/assets/` that are
  media/fonts or have a content hash in the name (`app.3f9a12bc.js`) get `public, max-age=86400`.

## Chat editor (server/app/editor.py)

Both routes create a new generation `n` (shown in `Job.generations` with `edit: {from, kind: "save"|"window", window?: [t0, t1]}`;
normal generations have `edit: null`). Edit versions never use up the job's included restyles. At most 100 edit
versions per job (409 after that). Their chat.json carries `edited_from: <source n>` and `edits: [...]`.

- `POST /api/jobs/{id}/chat` `{generation: n, chat: {crowd, messages, pinned?}}` -> `{generation, job: Job}`. Free.
  Saves a hand-edited chat (body <= 4 MB, `Content-Length` required). Metadata (style, label, accent, plan, settings,
  duration) always comes from generation `n`; only `crowd`, `messages` and `pinned` are taken from the body.
  Limits: <= 20,000 messages; `text` 1-180 chars, `user` 1-22 chars (plain text: anything that looks like an HTML
  tag is a 422; `<3` is fine); `t` within [0, duration]; `kind` ai|filler|spam|real|creator; crowd `role`
  viewer|member|mod|real|creator, `avatar` `#rrggbb`; <= 20 new chatters per save; `pinned` <= 20 x
  `{t_start, t_end, user, text}` (t_start < t_end, inside the video; drawn as a 📌 bar while t_start <= t < t_end).
  Honesty: role `real` only for viewers who were real in generation `n`; their messages may be moved, pinned or
  deleted but never rewritten, duplicated or reassigned (`kind: "real"` is accepted only for those). The creator is a
  crowd entry with role `creator` and writes `kind: "creator"` messages (brand-pink name + 🎥 badge in the overlay).
  New or changed lines go through moderation (422 if flagged). Rate limit 120 saves/hour.
- `POST /api/jobs/{id}/regenerate-window` `{generation: n, t0, t1, style?, custom_style_id?, settings?: {chat: {...}}, seed?}`
  -> `{generation, minutes_charged, job: Job}`. "Redo this part": rewrites only `[t0, t1)` of generation `n` from the
  cached analysis (same crowd and nicknames; real viewers' and the creator's messages are kept; the AI never writes as
  the creator). Synchronous (typically 5-30 s). Window 2-120 s (clamped to the video). Costs
  `extra_generation_factor` x window minutes (min 0.05 min), refunded if it fails (502 with a user-facing `detail`).
  Defaults to generation `n`'s style and settings. 402 not enough minutes, 410 analysis expired, 429 rate limit
  (30/hour) or another redo still running, 503 paused (daily spend breaker / kill switch).
