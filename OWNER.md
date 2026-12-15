# AI Slop Livechat: owner's runbook

It runs itself. This page is the 1-2 hours a month that keeps it that way. **Most emails from the site need
nothing but a glance.** If something feels urgent, jump to section 3. Not live yet? Start at section 6, the launch
checklist.

What people buy: **Free** (10 minutes once, no card) and **minute packs** ($5 for 60, $10 for 150, $25 for 450,
they never run out). No subscriptions: nothing renews, nothing to cancel. (Accounts from before the switch that
had a Creator or Pro plan keep what they paid for.)

| Where | What for |
|---|---|
| `https://aisloplivechat.com/admin/` | Owner panel: numbers, pause switches, recent alerts, "Back up now" |
| `https://aisloplivechat.com/community/` | Community: approve viewer comments, block people |
| Railway (the service: Variables / Deployments / Logs) | The server, its settings, restarts, the bill |
| Stripe Dashboard | The real money numbers, refunds, webhooks |
| OpenAI usage page / Resend / Cloudflare | AI cost / sign-in emails / domain, support email, backup bucket |

Times in emails and settings are UTC. Sydney and Melbourne are UTC+11 in summer, +10 in winter.
Changed a Railway variable? Press **Deploy** if Railway holds it as a staged change; it restarts in seconds.

## 1. What runs by itself

- **Backups.** Every night after 03:00 UTC (about 1-2pm Sydney) the database is copied, checked and kept: 7 daily
  + 4 weekly in `/data/backups`. With all four `BACKUP_S3_*` variables set, each copy also goes off-site to
  Cloudflare R2. Only the database is saved (accounts, minutes, billing, comments); job files are temporary.
- **Alerts.** Plain emails to `ADMIN_EMAILS`, at most one per kind per hour (the cost alarm: once a day).
  `ALERTS=off` silences them.
- **Weekly summary.** `WEEKLY_SUMMARY=on`: Mondays 08:00 UTC (Monday evening Sydney). Sign-ups, active creators,
  failed jobs, estimated revenue, OpenAI spend, API cost per video-minute and the margin each pack keeps,
  economy mode, alerts sent, last backup.
- **Spend cap.** `DAILY_SPEND_CAP_USD` (default 25): at 60% free generations pause, at 100% everything pauses
  until 00:00 UTC (10-11am Sydney). Waiting jobs carry on by themselves afterwards.
- **Restarts.** If the job worker dies, the watchdog restarts it within minutes; if it keeps dying, the app exits
  on purpose so Railway starts a fresh copy. If the server crashes, Railway starts it again (restart policy On Failure). After any restart or
  redeploy, queued and running jobs resume. One bad job never stops the others, and a failed job refunds the
  customer's minutes automatically.
- **OpenAI outages.** If OpenAI is down (errors, timeouts, "slow down" for too long), a video that was being
  worked on waits instead of failing: the customer sees "OpenAI is having trouble, we'll retry automatically (next
  try in 2 min)", their minutes stay on hold, and it tries again after 1, 2, 4, 8 and 15 minutes. Only if OpenAI is
  still down after those 30 minutes is it failed and refunded, and you get one email (not one per video). An empty
  OpenAI balance or a bad key is not an outage: those fail at once, as before.
- **Clean-ups** (every 10 minutes): frames and audio deleted right after analysis; analysis and chat after 30
  days (`RETENTION_DAYS`); failed jobs after 24 hours; never-started uploads after 6 hours; viewer comments on
  the schedule in `server/legal/privacy.md`.
- **Cost alarm.** Every 5 minutes the app divides the last 3 days' AI spend by the video-minutes customers
  used. Normal is about USD 0.015-0.021 a minute (one crowd ~0.015 all-in, both included crowds ~0.021, each extra
  ~0.005). Above 0.04 (`COST_ALERT_USD_PER_MIN`, about twice normal) you get one email a day
  saying what each pack still earns. A price rise can't put you in debt (the spend cap and OpenAI's budget stop
  that); this is about margin. With `ECONOMY=auto`, economy mode also switches itself on above the alarm and off
  again below 80% of it.
- **Model fallback.** If OpenAI retires a model, the app moves to the next one by itself and emails you once.
  Chat: `gpt-5.4-mini`, `gpt-5-mini`, `gpt-4.1-mini`. Vision: `gpt-4.1-mini`, `gpt-5.4-mini`, `gpt-4o-mini`.
  Speech-to-text (`whisper-1`) has no backup: jobs carry on without the streamer's speech.

**What each alert email means** (subjects start with `[AI Slop Livechat]`):

| Subject says | In one line |
|---|---|
| Daily AI spend cap reached ... ALL generations paused | Hit 100% of the daily cap; everything waits until 00:00 UTC |
| Free generations paused: AI spend at 60% ... | Free accounts paused; bought minutes still work |
| The job worker is not running | Rare: the worker died and its automatic self-restart didn't fix it; new jobs queue up |
| Worker crashed on analyze / generate ... | One job hit an unexpected error; the worker carried on |
| N jobs failed in the last hour | 5+ failures and at least as many as successes; customers were refunded |
| OpenAI has been down for over 30 minutes: waiting jobs are now failing | Videos waited out an OpenAI outage for 30 minutes and gave up (refunded); one email an hour however many |
| Stripe webhooks are being rejected (bad signature) | Payments are not being recorded |
| A Stripe webhook failed to process | One Stripe message errored; Stripe retries for 3 days |
| N server errors in the last 10 minutes | 10+ server errors (5xx) |
| AI model fallback: A -> B | OpenAI refused a model; a backup is doing the job |
| Transcription is unavailable | `whisper-1` refused; jobs run without speech |
| The nightly database backup failed | Backup or off-site copy failed; the site itself is fine |
| API costs are up: $X per video-minute | The AI costs more per minute than normal, so the margin is shrinking (not debt) |

## 2. Your routine

**Weekly (2 minutes)**
- [ ] Glance at Monday's summary email. Odd number? Open `/admin/`. All fine? Close it.
- [ ] Community (`/community/`): approve or reject viewer comments for your channel (select, then **Approve**
  or press `A`). Nothing reaches a video until you approve it.

**Monthly (15-30 minutes)**
- [ ] `/admin/`: AI spend for the last 30 days against pack sales for the last 30 days: the margin should not say
  "Losing money". These are estimates; Stripe has the real revenue.
- [ ] `/admin/`: **API cost per video-minute (last 3 days)** is about USD 0.015-0.021, and each pack still keeps a
  healthy share of what it sells for.
- [ ] OpenAI usage page: the spend matches roughly, and your monthly budget limit is still right.
- [ ] Railway bill and volume space (soft launch is about USD 5-10 a month; grow the volume if it is nearly full).
- [ ] `/admin/` **Recent owner alerts**, **Top errors (7 days)**, **Last backup** (should be under 2 days old).
- [ ] Stripe Dashboard: disputes and failed payments. In `railway logs`, search `DISPUTE` (a chargeback: the
  unused minutes of that pack were already removed; decide on a ban).
- [ ] Run the settings checker from the project folder (it never prints secrets; aim for "0 to fix"):
  `railway run --service web .venv/bin/python server/scripts/preflight.py`
- [ ] Run the live-site check (use an `ADMIN_EMAILS` address):
  `.venv/bin/python server/scripts/smoke_live.py https://aisloplivechat.com --email YOUR-OWNER-EMAIL`
- [ ] Click **Send test alert** in `/admin/`: proves alert emails still reach you.

**Yearly**
- [ ] Cloudflare: domain auto-renew is on and the card is in date (about USD 10-11 a year).
- [ ] Rotate keys only if one leaked or you want a tidy-up: new key, deploy, *then* delete the old one (`KEYS.md`, "If a key leaks").
- [ ] Re-read the legal pages in `server/legal/` with your lawyer or accountant, update the "Last updated" date
  and redeploy (the site's build turns them into the Terms, Privacy and Refunds pages).
- [ ] Restore drill (5 minutes, touches nothing live): `DEPLOY.md`, section 7.
- [ ] Check https://platform.openai.com/docs/deprecations for models you rely on.

## 3. If this happens, do this

Act the same day on: **worker stopped**, **Stripe signatures failing**, **site down**, **leaked key**.

| You see | What it means | Do this |
|---|---|---|
| Spend cap: all paused | AI paused to protect your wallet until 00:00 UTC | Real demand? Raise `DAILY_SPEND_CAP_USD` in Railway. Odd spike? Check `/admin/` (spend graph, Top errors) and use **Pause free generations** |
| Spend cap: free paused | 60% of today's cap used; bought minutes still work | Usually nothing. Early in the day or unexpected? Same check as above |
| Worker stopped | It restarts itself first (and, if it keeps dying, the app restarts the whole service); this email means that didn't work. `/api/health` shows 503 | Railway -> the service -> Deployments -> ... -> **Restart**. Waiting jobs resume. Then send Claude the `worker` lines from the logs |
| Worker crashed on a job | One job failed; everything else is fine | Once: ignore. Repeating: send Claude the traceback from the email |
| Many jobs failing | Usually an OpenAI outage, empty OpenAI budget or a model problem | Check OpenAI status and billing, then Top errors in `/admin/`. Customers are refunded automatically |
| OpenAI account out of credit | OpenAI said `insufficient_quota`: every new job fails at once and is refunded; creating a job says "try again shortly" | Today: platform.openai.com -> Settings -> Billing, add credit (turn on auto-recharge) or raise the project's monthly budget. Works again within a minute, no redeploy |
| OpenAI down for over 30 minutes | Videos waited and retried for 30 minutes, then were refunded. Shorter outages fix themselves (customers just wait) | Check https://status.openai.com. OpenAI's problem: nothing to do, it recovers by itself; a long one, **Pause ALL generations** so customers see "paused". All fine there? Check `OPENAI_API_KEY` / `OPENAI_BASE_URL` and the logs |
| OpenAI rejected the API key | The key was revoked or mistyped: every job fails (refunded) | Today: new key at platform.openai.com -> API keys, paste into `OPENAI_API_KEY` in Railway, deploy (`KEYS.md`) |
| A job kept dying with the server | One job was running every time the server crashed, 3 times in a row (usually out of memory). It was stopped and refunded so the site keeps running | Railway -> the service -> Metrics: memory at the limit? Give it more RAM or lower `WORKER_CONCURRENCY` (section 8). Then send Claude the logs around the restarts |
| Model fallback in use | Still working on a backup model | No rush. This month, ask Claude to update the model list. If the email says "none left", do it today: those jobs fail |
| Transcription unavailable | Chat reacts to visuals only | Check your OpenAI project's model access. It retries every 6 hours. If `whisper-1` is retired, ask Claude |
| Backup failed | Site is fine; it retries every 10 minutes | Check the R2 token and the four `BACKUP_S3_*` values, and that the volume isn't full. Then **Back up now** in `/admin/` |
| Stripe webhook signatures failing | Payments aren't being recorded (Stripe retries for 3 days) | Stripe -> Developers -> Webhooks -> your endpoint -> Signing secret. Paste it into `STRIPE_WEBHOOK_SECRET`, deploy (test and live differ) |
| Stripe webhook processing failed | One event errored | Wait: Stripe retries. Repeating? Check the event in Stripe -> Webhooks and tell Claude |
| Server errors spike | Something is broken, often after a change | Railway -> Deploy Logs, search `unhandled error`. Started after a deploy? Tell Claude what changed |
| Site down (UptimeRobot, or page won't load) | Server, deploy or domain problem | Railway status page, then the service's Deployments (red = failed build) and Logs; **Restart** or redeploy. Domain tick green? Cloudflare cloud grey (DNS only)? |
| Nobody gets sign-in emails | Resend problem | Resend: domain still **Verified**, key valid, free plan's 100 emails a day not used up. Run preflight |
| Leaked key (screenshot, chat, code) | Treat it as stolen | Revoke it at the service first, make a new one, paste into Railway, deploy, check that service's usage page. Step-by-step table: `KEYS.md`, "If a key leaks" |
| Abuse or bad comments | Someone is gaming it | Community -> **Block** (rejects their pending comments, drops future ones). Free-account abuse or a cost spike: `PAUSE_FREE` (section 4) |
| Refund request | Policy: `server/legal/refunds.md` | Refund the pack in Stripe -> Payments. Only that pack's unused minutes come off, by themselves; minutes already spent stay spent |
| Cost alert: "API costs are up" | Each video-minute costs more AI than normal: an OpenAI price rise, a model change or a fallback to a pricier model. No debt risk | Turn on **Economy mode** (see "If you get a cost alert" below), then review pricing |
| Cost alert while economy mode is already on | Even the cheaper model costs too much for today's prices | Review pricing this week (steps below). The margin numbers in `/admin/` show which pack is thin |
| Economy mode turned itself on (`ECONOMY=auto`) | Costs crossed the alarm; it turns off again below 80% of it | Nothing urgent. Flipping on and off every few days? The rise is real: review pricing, or keep it on with the switch |

### If you get a cost alert, do this

1. Read the email's "you keep" table: it shows what each pack still earns if every minute is used.
2. `/admin/` -> **Kill switches** -> **Economy mode** on. It takes effect for new chats at once (no redeploy):
   new chats are written by `ECONOMY_CHAT_MODEL` (default `gpt-5-nano`, about 70% cheaper than the normal
   `gpt-5.4-nano`): a video-minute costs about 25-40% less, and the chat reads noticeably plainer.
3. Check <https://openai.com/api/pricing> (and **Model fallback** emails: a fallback model can cost more).
4. Still thin after a week, or the alert comes with economy mode on? Ask Claude to change the packs (their price
   or their minutes: `server/app/plans.py`, then `scripts/stripe_setup.py` makes the new Stripe prices). Packs
   people already bought keep their minutes; only new sales change.
5. Costs back to normal (the panel shows about 0.015-0.021 for a few days)? Switch economy mode off.

## 4. Emergency brakes

| Brake | What it does | Undo |
|---|---|---|
| `PAUSE_FREE` | Free accounts get "paused"; bought minutes keep working | Switch off / set `0` |
| `PAUSE_ALL` | Every new job and restyle paused; waiting jobs wait (nothing is lost) | Switch off / set `0` |
| `SIGNUPS=closed` | No new accounts. Existing accounts and `ADMIN_EMAILS` still sign in | Set `invite` or `open` |
| Economy mode (panel switch, or `ECONOMY=on`) | Nothing pauses: new chats are written by `ECONOMY_CHAT_MODEL` (default `gpt-5-nano`: about USD 0.0015 a crowd-minute instead of 0.005, a plainer chat), and frames by `ECONOMY_VISION_MODEL` if set (empty by default: no cheaper vision model is good enough yet) | Switch off / remove `ECONOMY` |

- **Fastest:** `/admin/` -> **Kill switches**. Instant, no redeploy.
- **If the panel won't load:** set `PAUSE_FREE=1` or `PAUSE_ALL=1` in Railway -> Variables and deploy. A variable
  overrides the panel, and so does the spend cap, so set it back to `0` when you are done.
- `SIGNUPS` is a Railway variable only (`closed`, `invite` with `INVITE_EMAILS`, or `open`).
- OpenAI bill looks scary? `PAUSE_ALL=1` first, work out why second. Margin looking thin but no emergency?
  **Economy mode** first (it keeps everything running).
- `ECONOMY=auto` lets the cost alarm flip economy mode on and off by itself. Leave `ECONOMY_VISION_MODEL` empty:
  `gpt-5-nano` missed every elimination banner in testing and `gpt-4.1-nano` is retired.
- **Another AI provider** (if OpenAI's prices jump): `OPENAI_BASE_URL`, `CHAT_MODEL` and `VISION_MODEL` point the
  app at any OpenAI-compatible service without a code change. Read `KEYS.md`, Part 4, 4d ("Provider hedge") first: it must
  support structured outputs, image input and `whisper-1` timestamps, and the key goes to that provider.

## 5. Restore from a backup

Details and the practice run: `server/deploy/DEPLOY.md`, section 7.

1. `/admin/` -> switch on **Pause ALL generations**.
2. In a terminal: `railway ssh`, then `cd /app/server` and `python scripts/restore_backup.py list`.
3. `python scripts/restore_backup.py restore latest` (or a name from the list) and type `restore` when asked.
   It saves the current database first, so even a restore can be undone. Volume lost? First run
   `python scripts/restore_backup.py fetch app-YYYY-MM-DD.db.gz` to pull it from R2.
4. Railway -> the service -> Deployments -> **Restart**. Then check **Pause ALL generations** is off again.
5. Anything after that backup is gone: check Stripe for payments in the gap and grant minutes by hand.

## 6. The launch checklist (the morning you go live)

Everything else is built, tested and filled in. These are the only things you do, in order. Where to click for
each: `server/deploy/KEYS.md` (the part in brackets).

**The night before: start Stripe.** Its account check (and Managed Payments, if you're in Australia) can take a day
or more, and everything else is one afternoon. Make the account in your country now (Part 3).

1. **Buy the domain** `aisloplivechat.com` at Cloudflare and turn on Email Routing, so `support@` reaches your
   Gmail (Part 1, steps 1-2).
2. **Resend:** add the domain, let it put its records into Cloudflare, wait for **Verified**, make an API key with
   Sending access (Part 1, step 5). The key is shown once: paste it somewhere safe straight away.
3. **OpenAI:** a project "AI Slop Livechat" with a monthly budget, and an API key (Part 1, step 4).
4. **Railway** (the Hobby plan, about US$5 a month), in the project folder: `npm i -g @railway/cli`,
   `railway login`, `railway init`, `npm --prefix .railway install`, `railway config apply`. That makes the
   service, the `/data` volume, one copy, the health check and the domain. If `config apply` fails,
   `server/deploy/DEPLOY.md` section 1.1 does the same by hand in the dashboard.
5. **Stripe, test mode first** (Part 3): in the sandbox, run the one setup command in KEYS.md Part 3 with your
   `sk_test_` key. It makes the three packs, the webhook and the billing page's return link, and prints the
   webhook secret **once**: copy it. Do one test purchase with Stripe's test card (Part 3 says how). Then the same
   command with your live `sk_live_` key, and clear it from your terminal history afterwards (`history clear` in
   fish).
6. **Paste the variables** in Railway -> the service -> Variables: `ADMIN_EMAILS`, `OPENAI_API_KEY`,
   `RESEND_API_KEY`, `STRIPE_SECRET_KEY` (live), `STRIPE_WEBHOOK_SECRET` (the live one), `LEGAL_NAME`,
   `LEGAL_COUNTRY` (AU or NZ), `LEGAL_STATE` (Australia only, e.g. NSW), and if you have them
   `LEGAL_BUSINESS_NUMBER` (ABN or NZBN) and `LEGAL_ADDRESS`. Friends to let in: `INVITE_EMAILS`. Then
   `railway run --service web .venv/bin/python server/scripts/preflight.py` until it says "0 to fix".
   **Stripe hasn't approved Managed Payments yet** (Australia)? Add `STRIPE_MANAGED_PAYMENTS=0` for now: you sell
   the packs yourself until it's approved (the legal pages switch their wording by themselves), then remove it.
7. **`railway up --service web`.** A few minutes the first time. If a setting is missing it won't start, and the
   log says which one.
8. **DNS:** Railway -> the service -> Settings -> Networking shows a CNAME and a TXT for the domain. Add both at
   Cloudflare with the cloud **grey** (DNS only) and wait for the green tick. Then
   `https://aisloplivechat.com/api/health` says `"ok": true`, and `server/scripts/smoke_live.py` (KEYS.md says
   how) walks the live site for you.
9. **One real purchase and one refund:** sign in with your `ADMIN_EMAILS` address, buy the $5 pack with your own
   card, see 60 minutes arrive in Account. **Look at the receipt email:** with Managed Payments it should say the
   sale was made through Link. If it names you instead, set `STRIPE_MANAGED_PAYMENTS=0` so the legal pages match.
   Then refund it in Stripe -> Payments and see the minutes go again.

That's the launch. The site starts invite-only (`SIGNUPS=invite`); set `SIGNUPS=open` when you're happy. In the
first week: off-site backups and an uptime monitor (KEYS.md Part 4), and **Send test alert** in `/admin/`.

**Refunds, the rule the site states:** unused minutes back within 30 days of buying, pro rata for a pack you've
started, in full for one you haven't touched; used minutes aren't refunded. With Managed Payments, Stripe (Link) may refund a buyer itself if
you don't answer a refund request within 48 hours, so answer `support@` mail within two days.

**"Last updated" on the legal pages** is fixed in the text (12 November 2026). When you change the wording, change
that date in `server/legal/*.md` too.

**If you're in New Zealand:** Stripe doesn't offer Managed Payments there, so with `LEGAL_COUNTRY=NZ` you sell the
packs yourself (the pages say so by themselves; Stripe's fee is lower) and the tax is yours: register for GST with
Inland Revenue once sales pass NZ$60,000 in 12 months, and overseas buyers' taxes (EU and UK VAT from the first
sale) are yours too. An hour with an accountant before the first sale. Details: COST.md, "Who sells it".

**Another domain?** Change `DOMAIN` in `.railway/railway.ts` (it sets `APP_URL`), and use it in steps 1, 2, 4 and
8. Everything follows `APP_URL`: sign-in emails come from `login@` it, the support address is `support@` it (legal
pages and Help), and the share links, Stripe's return links and the cookies use it.

**Worth a lawyer's read** (the pages are plain, standard and honest, and the site runs without this; have someone
look once, early):
- Privacy: Australia's Privacy Act usually exempts a business under A$3 million a year (the page follows the
  Australian Privacy Principles anyway); New Zealand's Privacy Act 2020 applies to everyone. If many buyers are in
  the EU or UK, GDPR may need a named representative there.
- Terms 10, the liability limit ("supplying the services again"), for consumers; and in New Zealand the line that
  business buyers contract out of the Consumer Guarantees Act (it has to be fair and reasonable).
- Who is the seller: with Managed Payments, that "sold through Link" matches Stripe's terms for your account.
- Viewers of any age leave comments that creators put in their videos (names and messages, worldwide, unpaid).
- The free-minutes email hash kept after an account is deleted (to stop the free minutes being claimed twice).
- Whether to show a postal address (`LEGAL_ADDRESS` is optional).

## 7. When to ask Claude

Ask Claude for anything that changes the code: new features, bigger changes, new styles, pack or price changes
(packs live in `server/app/plans.py` *and* Stripe; packs already bought keep their minutes), updating the model list when a model retires, or reading
logs you can't make sense of. Open the project and say:

> Read OWNER.md and server/deploy/DEPLOY.md. I got this alert: (paste the email, minus any keys). What should I do?

Always give it **this file plus `server/deploy/DEPLOY.md`** (add `KEYS.md` if keys are involved). Never paste a
key into the chat: describe it ("the OpenAI key") instead.

**The invite bonus** is 30 minutes for the inviter and 15 for the new buyer, after the new account's first pack.
It was 60 + 30, but at the cost alarm's AI price that lost money on a Small pack (COST.md). To raise it again
without Claude: set `REFERRAL_REFERRER_MIN` and `REFERRAL_REFEREE_MIN` in Railway and deploy; then Help still says
30 and 15 until `inviterBonus` / `inviteeBonus` in `site/src/content/offer.json` change too (ask Claude for that
part: a test holds them to the server's defaults in `server/app/referrals.py`). Re-run
`docs/money/cost.py` first to see that every pack still makes money.

**Later, if you want it:**
- Posting the pinned comment for creators (today they copy it from Make step 5 and paste it) would need a "Sign in
  with Google" for each creator with YouTube's `youtube.force-ssl` scope, which is sensitive: Google's app
  verification first (a privacy policy and a review, weeks). YouTube's API can't pin comments at all, so they would
  still press Pin themselves.

## 8. Load test: how to re-run it and what the numbers mean

It answers "how good actually is it?" for free: it starts the real server on your computer, points it at a **fake**
OpenAI (no API money, no real emails, no Stripe), and has pretend creators upload videos, get chats, restyle, edit
and redo parts, while it breaks things on purpose. Run it before a launch, after a big change, and before raising
`WORKER_CONCURRENCY`. In the project folder:

```bash
.venv/bin/python server/scripts/loadtest.py          # everything, about 40 minutes
.venv/bin/python server/scripts/loadtest.py --smoke  # a 10-second check that it all still works
```

It prints PASS or FAIL for every check and writes `server/data/loadtest/<date-time>/report.md` (the full numbers
are in `report.json` next to it). **Any FAIL:** open the project and ask Claude: "Read OWNER.md section 8 and this
report.md: what failed?"

| Scenario | What it pretends | It passes when |
|---|---|---|
| a baseline | 10 creators, 2 videos each (2-5 min) | every video gets its chat, minutes charged exactly, no errors |
| b ratelimit | a brand-new OpenAI account that keeps saying "slow down" | videos take longer, none fail |
| c outage | OpenAI down for 5 minutes, then down for longer than the retry limit | running videos wait it out and still get their chat (the page says "OpenAI is having trouble, we'll retry"), minutes held meanwhile, the site stays fast; past the limit they fail cleanly, refunded, with one email |
| d quota | your OpenAI credit runs out | videos fail at once (refunded), no hammering of OpenAI, you get the "out of credit" email |
| e crash | the server dies 3 times (mid-analysis, mid-chat, mid-redo) | everything carries on after the restart, nobody charged twice |
| f spendcap | the daily AI spend cap is hit | free pauses first, then everything, both emails arrive, paused videos finish once the cap is raised |
| g abuse | broken or hostile uploads, request floods | always a polite error, never a crash |
| i disk | the clean-up rules | videos' frames and audio deleted right after analysis; abandoned and old jobs cleaned up |
| j flaky | a bad network and an AI model that was switched off | videos still finish; one "model fallback" email |
| k api | 8 browser tabs refreshing as fast as they can | no errors, quick answers |

The money check (every refund and charge adds up, no minutes stuck "on hold") runs inside every scenario.

**What the numbers mean** (measured 2026-11-03, fake OpenAI at real-world speed):

- **A 5-minute video's chat is ready ~45-80 seconds after the upload**, 98 seconds at worst with 8 at once. Almost
  all of that is waiting for OpenAI, not the server.
- **Throughput:** with `WORKER_CONCURRENCY=8`, about 4 five-minute videos a minute (19 video-minutes a minute, ~25,000
  a day). Past that, OpenAI's own limits are the ceiling, not your server.
- **The server is light:** under 2 seconds of CPU per 5-minute video; about 110 MB of memory idle, plus ~16 MB per
  5-minute video being worked on at that moment (~95 MB for a 45-minute one, ~145 MB for a 3-hour one).
- **Visitors:** about 750 status checks a second without an error. Each open "making your chat" tab checks every
  1.8 seconds, so that's ~1,300 people watching at once.
- **A new OpenAI account** (low rate limits) makes chats ~3x slower (about 2 minutes), but they still arrive.
- **OpenAI down for 5 minutes:** every video that was being made waited and still got its chat, about a minute after
  OpenAI came back (before this, all of them failed and the creators had to start again).
- **A 3-hour video's speech** is transcribed in about 1 minute instead of 5-6 (its 18 parts go 6 at a time).
- **AI cost:** ~$0.018 per video-minute, and the app records 100% of it toward `DAILY_SPEND_CAP_USD`.

**Recommended settings:** Railway Hobby plan, the service's resource limits at **2 vCPU / 2 GB RAM** (it normally
uses a tenth of a CPU and 150-300 MB, and Railway bills what's used). Keep **`WORKER_CONCURRENCY=4`** while your
OpenAI account is new; raise it to **8** once OpenAI's Limits page shows usage tier 2 or higher. The details and the
sizing maths: `server/deploy/DEPLOY.md`, section 10.

**When to raise them: the "OpenAI rate limits" box in `/admin/`** shows, per AI model, how many requests the
server may send at once right now ("32 of 32" is full speed), and OpenAI's "slow down" answers (429s) and the time held
back in the last hour. Any 429s: your OpenAI tier is the limit, so leave `WORKER_CONCURRENCY` alone (more only adds
waiting). No 429s while videos queue up, or a model sits at 32 at once: raise `WORKER_CONCURRENCY` to 8 once OpenAI's
Limits page says tier 2 or higher, and only after that `OPENAI_MAX_CONCURRENCY`. The box says which, in one line.
