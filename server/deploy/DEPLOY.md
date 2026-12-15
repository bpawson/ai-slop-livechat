# Deploying AI Slop Livechat

One process runs everything: the API, the job worker and the static site (the block site, `site/dist`, built inside the image), with SQLite (WAL) and the
job files on one disk. The browser does all the video work, so the server only handles small uploads and
OpenAI calls. **Railway** is the main path (section 1); a Hetzner VPS with Caddy is the alternative (section 9).

Where the keys come from, step by step and in plain words: `KEYS.md`. Every variable, grouped: `.env.example`.

Built to run itself (about 1-2 hours a month): it alerts you by email when something needs you (section 6),
backs itself up every night (section 7), and has two scripts you run after changes: `scripts/preflight.py`
(is the configuration right?) and `scripts/smoke_live.py` (does the live site work?).

## 1. Railway (primary)

What you get: one service built from the `Dockerfile` at the repo root (Python 3.14, ffmpeg, non-root user),
one volume at `/data` (database, job files, backups), HTTPS on `aisloplivechat.com` from Railway's edge.
Expect roughly USD 5-10 a month at soft-launch traffic.

### 1.1 Create the service

1. Install the CLI and sign in: `npm i -g @railway/cli && railway login`.
2. In the project folder: `railway init` (new project "AI Slop Livechat"), then `railway up`. Railway finds the
   `Dockerfile` and builds it; `.railwayignore` keeps the 500 MB `workspace/`, the venv and the raw illustration
   sheets out of the upload. (Later you can connect a GitHub repo instead: Settings -> Source.)
3. **Volume:** the service -> right-click / Command palette -> **Add Volume**, mount path `/data`, 5 GB to start
   (growing it later is safe). A volume can be mounted by one deployment at a time, so a redeploy has a few
   seconds of downtime; queued and running jobs resume by themselves after it.
4. **Settings** of the service:
   - Healthcheck path `/api/health`, timeout 120 s. It answers 200 only when the database, the engine, ffmpeg and
     the worker are all fine, so a broken build never replaces a working one.
   - Restart policy: **On Failure** (max 10 retries).
   - Replicas: **1** (the job queue, rate limits and kill switches live in one process).
   - Resource limits: **2 vCPU, 2 GB RAM** (load-tested sizing and `WORKER_CONCURRENCY` advice: section 10).
   - Serverless / app sleeping: **off** (the worker, the nightly backup and the alerts need the process awake).
   - Don't set a custom start command: the image's entrypoint makes the root-owned volume writable for the
     `slopchat` user, drops root and starts uvicorn on Railway's `$PORT` (one worker, `--no-proxy-headers`).
5. **Variables** -> Raw Editor: paste the required, soft-launch and email lines of `.env.example` and fill them in
   (`DATA_DIR=/data`, `APP_ENV=production`, `APP_URL=https://aisloplivechat.com`, `SIGNUPS=invite` plus your
   `INVITE_EMAILS`). Don't set
   `PORT`. Railway injects its own `RAILWAY_*` variables, from which the app switches the client-IP mode to
   Railway's edge header automatically; `TRUST_PROXY_HEADERS=railway` says so explicitly (harmless, recommended).
6. **Domain:** Settings -> Networking -> Custom Domain -> `aisloplivechat.com` (and `www.aisloplivechat.com` if you
   want it). Railway shows a CNAME target; at Cloudflare add it as a CNAME on `@` (Cloudflare flattens it) with the
   cloud **grey (DNS only)**. With the orange cloud on, Railway sees Cloudflare's addresses instead of your
   visitors' and every visitor behind the same Cloudflare location would share one rate limit.

The same as steps 3-6 in code (what OWNER.md section 6 uses): `.railway/railway.ts`, Railway Infrastructure as
Code. `npm --prefix .railway install` once (the `railway` package it imports, pinned in `.railway/package.json`),
then `railway config plan` to preview and `railway config apply`: the service `web` built from the `Dockerfile`,
the 5 GB volume at `/data`, one replica in `us-west2` (the Privacy page says "servers in the USA"), the health
check, restart on failure, no sleeping, the custom domain and the plain variables (secrets stay `preserve()`, set
in the dashboard). Then `railway up --service web`. Railway's older `railway.json` / `railway.toml` "config as code"
is deprecated (existing files are read only until 2026-12-01, docs.railway.com/reference/config-as-code), so there
is no such file in this repo.

### 1.2 Client IP behind Railway (why the proxy setting matters)

Per-IP rate limits (sign-in emails, job creation, the waitlist, free minutes per network) need each visitor's
real address. Railway's edge proxy sets `X-Real-IP` to the connecting client's address on every request, and a
client can't set it (docs.railway.com -> Public networking -> Specs & limits). Railway's handling of a
client-sent `X-Forwarded-For` isn't documented, so in `railway` mode it is ignored. If the app trusted
nothing, every request would come "from" the edge and the first five sign-ins would lock everybody out for ten
minutes; if it trusted `X-Forwarded-For` blindly, anyone could pick a fresh IP per request. Modes
(`TRUST_PROXY_HEADERS`): `railway` (X-Real-IP), `xff` (X-Forwarded-For from a trusted local proxy: Caddy;
`TRUSTED_PROXIES` adds CIDR ranges), `off` (TCP peer). `preflight.py` fails if Railway is detected with any
other mode.

Behind Railway's TLS: `APP_URL` is https, session cookies are `Secure; HttpOnly; SameSite=Lax` (production
default), the app adds `Strict-Transport-Security`, and the CSP only uses `'self'`-relative sources, so nothing
depends on the internal http hop.

### 1.3 Check it

```bash
railway run .venv/bin/python server/scripts/preflight.py   # the service's variables, checked on your machine (uses the project venv)
python server/scripts/smoke_live.py https://aisloplivechat.com --email you@example.com
```

`preflight.py` prints a ✓/!/✗ checklist with a plain-language fix for each problem (never the secret values):
required variables, APP_SECRET strength, APP_URL https, Stripe key mode and that the price IDs exist in that mode,
the Resend key and that the sending domain is verified, the OpenAI key and that the chat/vision/transcription
models are available, the YouTube key (1 quota unit), Discord id/key format, ffmpeg, DATA_DIR writable, sign-up
mode, proxy mode, backups, alerts. `--env-file FILE` checks a file instead, `--offline` skips the API calls.

`smoke_live.py` checks liveness and health, security headers, the main pages, 404s, http -> https, the sign-in
cookie flags, and with `--email` that a sign-in link can be sent. `--with-ai` also runs one tiny synthetic job
end to end (8 s of video, 2 frames, no audio: well under USD 0.01) and deletes it; it needs a signed-in session in
`SMOKE_SESSION` (copy the `slop_session` cookie from your browser; it is never printed).

### 1.4 Uptime monitor (free)

Railway only runs the healthcheck during a deploy. For "tell me when the site is down":

- **UptimeRobot** (free: 50 monitors, 5-minute checks) -> New monitor -> HTTP(s) ->
  `https://aisloplivechat.com/api/health` (503 when the database, engine, ffmpeg or worker is broken) and a second
  one on `https://aisloplivechat.com/api/health/live` (cheap: no database, answers whenever the process is up).
  Alert contact: your email.
- **Better Stack Uptime** (free: 10 monitors, 3-minute checks) works the same way.

`/api/health` is public and returns only booleans plus short warning codes (e.g. `resend_api_key_not_set`).

## 2. Email and the soft launch

Resend: verify `aisloplivechat.com` (DNS records at Cloudflare, DNS only), create an API key with sending access.
The sender follows `APP_URL`: `AI Slop Livechat <login@aisloplivechat.com>` (set `EMAIL_FROM` only to send from a
verified subdomain instead). In production the server refuses to send sign-in links (503) until `RESEND_API_KEY`
is set, and `/api/health` lists `resend_api_key_not_set`. Support and privacy contact: `support@` the `APP_URL`
domain (Cloudflare Email Routing), on the legal pages and in Help alike.

**A production start needs** `APP_URL` and the owner's details for the legal pages (`LEGAL_NAME`, `LEGAL_COUNTRY`
AU or NZ, and in Australia `LEGAL_STATE`; optional `LEGAL_BUSINESS_NUMBER`, `LEGAL_ADDRESS`). Without them the
server stops at start and its log names each missing one (`config.Settings.check_launch`). The server writes them
into the Terms, Privacy and Refunds faces when it serves them (`app/legal.py`); `server/legal/*.md` holds only
`{{tokens}}` for them, and the image build stops if the text has anything else to fill (`scripts/check_legal.py`).

`SIGNUPS` decides who may create a **new** account; existing accounts can always sign in:

| `SIGNUPS` | New accounts allowed | Use |
|---|---|---|
| `invite` | `INVITE_EMAILS` + `ADMIN_EMAILS` (same inbox with +tags / gmail dots matches) | **recommended soft launch**: you plus the friends / beta creators you list |
| `closed` | `ADMIN_EMAILS` only | pause new sign-ups (existing accounts and admins still get in) |
| `open` (the default if `SIGNUPS` is missing) | everyone | public launch |

A blocked new email gets HTTP 403 `{"detail": "AI Slop Livechat isn't open for new accounts yet.",
"code": "signups_closed"}` and the sign-in form offers the waitlist (`POST /api/waitlist`). The owner panel shows
the mode and the waitlist count; "Copy waitlist emails" copies them for `INVITE_EMAILS`. Changing a variable on
Railway redeploys the service (a few seconds).

## 3. Stripe (Managed Payments = Stripe is merchant of record)

1. In the Stripe Dashboard: activate **Managed Payments** and accept its terms
   (Settings -> Managed Payments). Australia is a supported business location; New Zealand is not (with
   `LEGAL_COUNTRY=NZ`, `STRIPE_MANAGED_PAYMENTS` defaults to 0 and the owner is the seller). Set your support email
   (Settings -> Business details) to `support@aisloplivechat.com`: Link/Stripe escalate customer issues there.
2. Create products/prices (test mode first), from the project folder:

```bash
cd server
STRIPE_SECRET_KEY=sk_test_... ../.venv/bin/python scripts/stripe_setup.py \
    --webhook-url https://aisloplivechat.com/api/webhooks/stripe --return-url https://aisloplivechat.com/account/
```

   It prints the `STRIPE_WEBHOOK_SECRET` line: paste it (and the key) into Railway's variables. The three packs are
   found by their lookup keys (`slopchat_pack_60`, `_150`, `_450`), so there are no price ids to paste.
   Re-running is safe. The products use tax code `txcd_10103000` (SaaS, personal use); pass `--tax-code` to
   change it (e.g. `txcd_10105001`, AI-as-a-service).
3. Customer Portal: the script creates a configuration; make sure a default portal configuration is saved in
   Settings -> Billing -> Customer portal (Stripe requires one before portal sessions work; buyers find their
   receipts there). Nothing is sold as a subscription, so its subscription settings only matter for accounts from
   before packs, which keep renewing until they cancel. The webhook must include `charge.refunded` and
   `charge.dispute.created` (the script adds them). Create the webhook endpoint with the script, not by hand: it
   pins the API version the code is written against (`stripe.api_version`); a mismatch is logged as a warning.
4. Test with card `4242 4242 4242 4242` (buy the $5 pack, see 60 minutes arrive, refund it, see them go), then
   repeat steps 2-3 with the live key (`sk_live_...`); `preflight.py` checks that each pack's price exists in the
   key's mode at the right amount. `STRIPE_MANAGED_PAYMENTS=0` falls back to normal Checkout (you are then
   merchant of record and responsible for tax).

Local webhook testing: `stripe listen --forward-to localhost:8000/api/webhooks/stripe` and use the
`whsec_...` it prints as `STRIPE_WEBHOOK_SECRET`. Checkout returns to `/account/` (success) and
`/pricing.html?checkout=cancelled` (cancel).

## 4. Community integrations (optional: Discord, YouTube import)

Paste/CSV and the per-creator webhook need nothing. Discord and YouTube stay hidden ("not set up on this
server") until their keys are set. Creators with bought minutes set them up themselves in Community -> Integrations.

**Discord** (slash commands over HTTP interactions; no gateway, no bot process, no extra service):

1. https://discord.com/developers/applications -> New Application (name it "AI Slop Livechat", add an icon).
2. General Information: copy **Application ID** -> `DISCORD_APP_ID` and **Public Key** -> `DISCORD_PUBLIC_KEY`
   into the service's variables (Railway redeploys).
3. Bot -> Reset Token: copy the **bot token** (keep it out of the variables; the server doesn't need it).
   Leave "Public Bot" on if any creator should be able to add it; no privileged intents are needed.
4. Register the commands and set the endpoint (the server must already be running with the public key, because
   Discord verifies the URL with a signed PING):

```bash
cd server
DISCORD_APP_ID=... DISCORD_BOT_TOKEN=... ../.venv/bin/python scripts/discord_setup.py \
    --endpoint-url https://aisloplivechat.com/api/integrations/discord/interactions
```

   (or paste that URL into General Information -> **Interactions Endpoint URL** and save). The script prints the
   install link, which uses only the `applications.commands` scope (no bot user joins, no permissions). Re-run
   the script whenever the commands change; `--dry-run` shows them, `--guild <server id>` registers them in one
   test server instantly. Commands: `/slop` (viewers), `/slop-teaser`, and for server managers `/slop-link`,
   `/slop-channel`, `/slop-unlink`.
5. Test: add the app to a test server with the printed link, sign in as an account holding a pack, generate a link
   code in Community -> Integrations, run `/slop-link code:XXXX-XXXX` in the server, then `/slop message:hi`.
6. One-click install (optional, recommended: it's what Easy setup at `/start/` uses). OAuth2 -> **Client Secret**
   (Reset Secret) -> `DISCORD_CLIENT_SECRET`. OAuth2 -> **Redirects** -> add exactly
   `https://aisloplivechat.com/api/integrations/discord/oauth/callback` and save. Creators then press
   "Add to Discord", pick their server on Discord's own screen and land back on `/start/` with it linked (scope
   `applications.commands guilds`: still no bot user; `guilds` is read once to confirm they manage the server and
   is never stored). Without the secret the link-code flow above is shown instead. `scripts/discord_setup.py`
   prints the redirect URL to register (`--app-url https://aisloplivechat.com`).

**YouTube comment import** (official YouTube Data API v3, no scraping):

1. https://console.cloud.google.com -> create a project -> APIs & Services -> Library -> enable
   **YouTube Data API v3**.
2. Credentials -> Create credentials -> API key. Edit it: API restrictions -> "Restrict key" -> YouTube Data API v3
   only. (Railway has no fixed outbound IP, so leave the application restriction off.)
3. Put it in `YOUTUBE_API_KEY`. Easy setup (`/start/`) uses the same key to look up a creator's channel from its
   URL / @handle (name, avatar, latest upload: 2-3 units per lookup, cached for an hour, 12 per account per hour).
   The default quota is 10,000 units/day per project; one import of 500 comments costs 5 units.
   `YOUTUBE_DAILY_UNITS` (default 9000) is the app's own ceiling; when YouTube reports the quota as used up,
   imports pause until midnight Pacific time. Request more quota from Google if needed.

## 5. AI models and spend

**OpenAI:** set a monthly budget/alert in the OpenAI dashboard too. `DAILY_SPEND_CAP_USD` (default 25) is the
app's own circuit breaker: free generations pause at 60% of it, everything at 100%, resetting at 00:00 UTC; you
get an email the moment either threshold trips.

**Model fallback:** each role has a chain (`slopchat/settings.py`, `MODEL_FALLBACKS`): chat writer
`gpt-5.4-mini -> gpt-5-mini -> gpt-4.1-mini`, vision `gpt-4.1-mini -> gpt-5.4-mini -> gpt-4o-mini` (all support
structured outputs; the vision ones take images). When OpenAI says a model doesn't exist, was retired, isn't
available to the project or can't do the request, the next one is used transparently, the refused model is
skipped for 6 hours, and you get one "AI model fallback" alert. Transcription has no fallback (`whisper-1` is the
only model that returns segment timestamps): if it's unavailable, jobs carry on without speech (chat reacts to
the visuals) and you get a "Transcription unavailable" alert. `preflight.py` lists which models the key can use.

**OpenAI outages:** the client retries each request (5xx and network errors ~50 s, 429s up to
`OPENAI_RATE_LIMIT_PATIENCE_S`). If an analysis or a generation still fails *only* because OpenAI was unavailable (5xx,
unreachable, timeouts, 429s past that patience; `engine.outage_failure`), the worker puts it back in the queue with the
customer's minutes still held and tries again after 1, 2, 4, 8, then 15 minutes (`OUTAGE_RETRY_FIRST_S`=60, doubling,
`OUTAGE_RETRY_MAX_S`=1800 in all; 0 = the old fail-at-once). Meanwhile the job's `stage` is "waiting for OpenAI" and the
Make page says "OpenAI is having trouble, we'll retry automatically (next try in 2 min)". Each try still passes the pause
switches and the spend cap, finished transcription segments are reused, and an outage try doesn't count toward the
crash-loop guard (`worker.MAX_ATTEMPTS`). After the last wait it is failed + refunded as before, and you get one "OpenAI
down too long" email (an hour, repeats counted). No credit, a bad key, a bad request or a refusal never waits: those
fail at once.

## 6. Owner alerts and the weekly summary

Emails go to `ADMIN_EMAILS` (or `ALERT_EMAILS`), through the same Resend sender (dev without a key: the server
log). Each kind at most once an hour; repeats inside the hour are counted into the next email. Kinds:

| Alert | When |
|---|---|
| Spend cap: free / all paused | the day's OpenAI spend crosses 60% / 100% of `DAILY_SPEND_CAP_USD` |
| Worker crashed / stopped | an unexpected error escapes the job pipeline / the worker loop died (also makes `/api/health` 503) |
| Many jobs failing | >= `ALERT_FAILED_JOBS_PER_HOUR` (5) failures in an hour, and at least as many as successes |
| Stripe webhook signatures failing | 3 real-looking deliveries in an hour fail verification (wrong `STRIPE_WEBHOOK_SECRET`) |
| Stripe webhook processing failed | an event raised while being applied (Stripe retries it for 3 days) |
| Server errors spike | >= `ALERT_5XX_PER_10MIN` (10) 5xx answers in 10 minutes (deliberate 503 pauses don't count) |
| AI model fallback / transcription unavailable | see section 5 |
| OpenAI down too long | work that waited out an OpenAI outage for `OUTAGE_RETRY_MAX_S` (30 min) was failed + refunded (section 5); one email an hour however many jobs |
| Backup failed | the nightly backup or its off-site copy failed |

`WEEKLY_SUMMARY=on`: every Monday 08:00 UTC, the last 7 days: sign-ups, active creators, jobs and failures,
video minutes, estimated revenue, OpenAI spend, alerts sent, last backup. The owner panel (`/admin/`)
has **Send test alert** (ignores the cooldown) and lists the recent alerts with their delivery status.

## 7. Backups and restore

Built in, nothing to install: every night after `BACKUP_HOUR_UTC` (3) the app makes an online, consistent copy
of the database with SQLite's backup API (the site keeps running), checks it (`PRAGMA integrity_check`), gzips
it into `/data/backups/daily/app-YYYY-MM-DD.db.gz` and, once a week, `weekly/app-YYYY-Www.db.gz`. It keeps
`BACKUP_KEEP_DAILY` (7) + `BACKUP_KEEP_WEEKLY` (4). The owner panel shows the last backup's time and size and has
**Back up now**. Only the database is backed up (accounts, minutes ledger, billing, comments, pages); job files are
temporary by design (30-day retention).

**Off-site copy (recommended, free):** a backup on the same volume doesn't survive losing the volume. Cloudflare
R2 (10 GB free): R2 -> Create bucket `slopchat-backups` -> Manage R2 API tokens -> Create token, "Object Read &
Write", that bucket only. Set `BACKUP_S3_ENDPOINT=https://<account id>.r2.cloudflarestorage.com`,
`BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` (region `auto` is the default). Every
new file is uploaded under `slopchat/daily/` and `slopchat/weekly/` and remote copies are deleted when they rotate
out locally. Any S3-compatible store works (Backblaze B2, AWS S3 with `BACKUP_S3_REGION`). The client is a
~60-line AWS Signature V4 signer over httpx (already a dependency), not boto3 (~25 MB, several packages).

**Restore** (`server/scripts/restore_backup.py`; it integrity-checks the backup, saves the current database to
`/data/backups/pre-restore/` so a restore can be undone, then writes the backup into the live database):

1. Owner panel -> **Pause ALL generations**.
2. `railway ssh` (Railway CLI: a shell in the running container), then:

```bash
cd /app/server
python scripts/restore_backup.py list
python scripts/restore_backup.py restore latest        # or a name from the list; asks you to type "restore"
# volume gone? download from R2 first:  python scripts/restore_backup.py fetch app-2026-11-02.db.gz
```

3. Railway -> the service -> Deployments -> **Restart** (rebuilds the job queue from the restored data), then
   switch generation back on. Changes made after that backup are lost (Stripe re-sends nothing; check the
   Dashboard for payments in the gap and grant minutes by hand if needed).

Restore drill (do it once after launch, ~5 minutes, touches nothing live): on your machine, restore last night's
off-site copy into a scratch folder and count the accounts:

```bash
railway run env DATA_DIR=/tmp/drill .venv/bin/python server/scripts/restore_backup.py fetch app-2026-11-02.db.gz
railway run env DATA_DIR=/tmp/drill .venv/bin/python server/scripts/restore_backup.py restore app-2026-11-02.db.gz --yes
sqlite3 /tmp/drill/app.db 'select count(*) from users'
```

## 8. Operations (the monthly hour)

- Read the weekly summary emails; act on alert emails when they come.
- Once a month: open `/admin/` (top errors, spend vs revenue, last backup), run `smoke_live.py`, look at the
  OpenAI usage page and the Stripe Dashboard (disputes, failed payments), and `railway logs` for `DUPLICATE
  SUBSCRIPTION` (a customer paid twice: refund one) or `DISPUTE` (chargeback: the purchase's unused minutes were
  revoked automatically; decide whether to ban).
- Pause generation instantly: owner panel switches, or `PAUSE_FREE=1` / `PAUSE_ALL=1` in the variables.
- Before a launch, after a big change, or before raising `WORKER_CONCURRENCY`: run the load test locally
  (`server/scripts/loadtest.py`, section 10; free, ~40 min) and look for FAIL lines.
- Update: `railway up` (or push to the connected branch). The schema migrates itself on start; queued and running
  jobs resume after the restart. Run `preflight.py` after changing variables.
- Retention runs every 10 minutes inside the app (frames/audio deleted right after analysis; analysis and
  chat.json after 30 days; failed jobs after 24 h; viewer comments and the waitlist per legal/privacy.md).
- Logs never contain the OpenAI key, sign-in tokens, webhook secrets or Discord OAuth codes. Magic links are only
  logged in dev mode.
- Legal pages: `server/legal/*.md`, filled in by the server from the LEGAL_* settings; what is worth a lawyer's read: OWNER.md section 6.

## 9. Alternative: Hetzner VPS + Caddy

One small VPS (CX22: 2 vCPU, 4 GB, ~EUR 4/month) running Caddy (HTTPS) -> uvicorn -> SQLite.

1. Hetzner Cloud -> Ubuntu 24.04 (Python 3.12+), your SSH key. DNS: `A aisloplivechat.com -> <server IPv4>`
   (+ `AAAA`, + `www`).
2. Prepare:

```bash
apt update && apt -y upgrade
apt -y install python3 python3-venv ffmpeg debian-keyring debian-archive-keyring apt-transport-https curl ufw
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable
useradd --system --home /opt/slopchat --shell /usr/sbin/nologin slopchat
mkdir -p /opt/slopchat /var/lib/slopchat /etc/slopchat
chown slopchat:slopchat /var/lib/slopchat && chmod 700 /var/lib/slopchat
```

3. Code (layout `/opt/slopchat/{slopchat,server,site/dist}`). Build the site on your computer first
   (`npm --prefix site ci && npm --prefix site run build`); the server serves `site/dist` by itself:

```bash
rsync -a --exclude .venv --exclude 'server/data' --exclude workspace --exclude __pycache__ --exclude node_modules \
  --exclude web --exclude design --exclude legacy ./ root@SERVER:/opt/slopchat/
python3 -m venv /opt/slopchat/.venv
/opt/slopchat/.venv/bin/pip install -r /opt/slopchat/server/requirements.txt
chown -R root:root /opt/slopchat   # code is read-only for the service user
```

4. Configuration: `cp /opt/slopchat/server/deploy/.env.example /etc/slopchat/slopchat.env`, `chmod 600`,
   `chown slopchat:slopchat`, fill it in with `DATA_DIR=/var/lib/slopchat` and `TRUST_PROXY_HEADERS=xff` (Caddy on
   loopback replaces any client-sent X-Forwarded-For). Comments must be on their own lines (systemd).
5. Services:

```bash
cp /opt/slopchat/server/deploy/slopchat.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now slopchat
curl -s localhost:8000/api/health

# Caddy (official repo)
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
apt update && apt -y install caddy
cp /opt/slopchat/server/deploy/Caddyfile /etc/caddy/Caddyfile
mkdir -p /var/log/caddy && chown caddy:caddy /var/log/caddy
systemctl reload caddy
```

   Keep `--workers 1`. Scale up with a bigger VPS and a higher `WORKER_CONCURRENCY`.
6. Backups: the built-in nightly backups (section 7) work the same (`/var/lib/slopchat/backups`); restore with
   `systemctl stop slopchat`, `sudo -u slopchat ... scripts/restore_backup.py restore latest`, `systemctl start
   slopchat`. For continuous replication (seconds of data loss instead of up to a day) Litestream can run
   alongside: install it, `cp deploy/litestream.yml /etc/litestream.yml` (set bucket/endpoint), put
   `LITESTREAM_ACCESS_KEY_ID` / `LITESTREAM_SECRET_ACCESS_KEY` in `/etc/default/litestream`,
   `systemctl enable --now litestream`; restore drill: `litestream restore -o /tmp/restore.db /var/lib/slopchat/app.db`.
7. Logs: `journalctl -u slopchat -f`. Update: build the site, rsync the code, `pip install -r requirements.txt`,
   `systemctl restart slopchat`.

## 10. Capacity: the load test, plan size and worker concurrency

`server/scripts/loadtest.py` runs the **real** server (uvicorn, one worker, a scratch `DATA_DIR`, the job worker on)
against `server/scripts/fake_openai.py`, a local stand-in for the OpenAI API, and drives simulated browsers
through the same calls `web/js/app.js` makes. No OpenAI money is spent: the driver refuses any `OPENAI_BASE_URL`
that isn't `http://127.0.0.1`, the server gets a dummy key and a scratch `HOME` (so `~/.openai-key` can't be read),
and no Resend / Stripe keys.

```bash
.venv/bin/python server/scripts/loadtest.py                       # every scenario, ~40 min (report: server/data/loadtest/)
.venv/bin/python server/scripts/loadtest.py --smoke               # ~10 s (also part of the pytest suite)
.venv/bin/python server/scripts/loadtest.py --scenario baseline --users 16 --jobs 1 --worker-concurrency 8 \
    --latency-scale 1 --min-video 300 --max-video 300 --plans creator   # the capacity run below
```

Knobs: `--users --jobs --min-video --max-video --plans --grant-minutes` (the work), `--worker-concurrency`,
`--latency-scale` (x realistic OpenAI latency: vision ~8 s, writer ~10 s, showrunner ~12 s per call; 0 = instant),
`--outage-s`, `--spend-cap`, `--keep-data`. The fake's faults (429 rate / hard per-model cap, insufficient_quota,
500/503, outage, slow answers, dropped connections, truncated bodies, HTML error pages, broken JSON, refusals, a
retired model) are documented at the top of `fake_openai.py`; it can also run on its own for manual testing
(`python server/scripts/fake_openai.py --port 18741 --rate429 0.3`, then `OPENAI_BASE_URL=http://127.0.0.1:18741/v1`).

**Scenarios** (each checks: no `database is locked`, no 500s, no worker crash, nothing stuck, the credits ledger
nets out, a disk audit, and what OpenAI would have billed vs what `spend_daily` recorded):
a baseline (10 users x 2 videos of 2-5 min: upload, analysis, chat, restyle, editor save, window redo),
b ratelimit (30% 429s, then a hard cap of 3 in flight per model), c outage (5 min of 503s mid-run, then one longer than
a shortened retry budget),
d quota (insufficient_quota after the jobs start), e crash (kill -9 mid-analysis, mid-generation and mid-redo),
f spendcap (`DAILY_SPEND_CAP_USD=0.25`), g abuse (35 hostile / broken requests), i disk (retention),
j flaky (a bad network + a retired writer model), k api (8 clients polling with no think time).
h, the ledger audit, runs in every scenario.

**Measured on 2026-11-03** (16-core desktop; the fake at realistic latency unless noted):

| | Result |
|---|---|
| Throughput, `WORKER_CONCURRENCY=8` | 16 x 5-min videos: 3.8 jobs/min = 19 video-minutes per minute; time to chat p50 78 s, p95 98 s |
| Throughput, `WORKER_CONCURRENCY=4` (latency x0.5) | 20 x 2-5 min: 4.3-4.5 jobs/min; time to chat p50 41-43 s, p95 58-67 s; queue wait p95 ~30 s |
| Server CPU | 1.1-1.9 CPU-seconds per 5-min video (analysis + 2 chats + edit + redo), 12 s per 45-min video, 50 s per 3-hour video; average 0.1 core at 8 jobs in parallel, bursts of 5-7 cores for a few seconds when uploads are decoded at once |
| Server memory (RSS, incl. ffmpeg) | ~105 MB idle; +~16 MB per 5-min video in flight (236 MB at 8 in parallel); +~95 MB per 45-min video; +~145 MB for a 3-hour Pro video (a 9,800-message chat) |
| API ceiling | 750 requests/s with 8 busy clients, p95 15 ms, 0 errors (~5.5 ms CPU per request); a tab polls every 1.8 s, so ~1,300 open tabs |
| SQLite | 0 `database is locked` in every scenario; threads <= 110, open files <= 76 |
| OpenAI side | the shared limiter holds every model at <= 32 requests in flight (`OPENAI_MAX_CONCURRENCY`); at 8 jobs vision and the writer both sit at that cap, so more worker slots don't make it faster |
| New OpenAI account (30% 429s) | 10/10 chats, ~3x slower (time to chat p50 120-140 s); 0.4 refused calls per successful one; under a hard cap of 3 in flight per model the limiter converges (19 refusals for 132 successes) |
| OpenAI outage, 5 min (latency x0.5) | before: all 6 running jobs failed (refunded, users re-upload). After: 6/6 waited (minutes held, 0 refunds, "OpenAI is having trouble, we'll retry" on the page) and got their chat about a minute after OpenAI came back (time to chat p50 336 s / p95 360 s, the 300 s outage included). Past a shortened retry budget: 3/3 failed cleanly, refunded, 1 owner alert |
| 3-hour video, transcription only (18 x 10-min segments, realistic latency) | one after another 336 s; 6 at once (`TRANSCRIBE_PARALLEL`) 68 s, 4.9x faster; segment order and offsets unchanged |
| Spend accounting | `spend_daily` = 100% of what OpenAI would bill in normal runs; ~93% on a flaky network and ~82% with 3 kills in 3 minutes (OpenAI bills answers that timed out, were cut off or were in flight at the kill: the server never sees those) |

**Recommended production settings**

- **Railway:** the Hobby plan is enough. Set the service's resource limits to **2 vCPU and 2 GB RAM**: steady use is
  ~0.1 vCPU and 150-300 MB (Railway bills what is used), and the headroom covers decode bursts and long videos.
  Worst case measured: ~110 MB + ~150 MB per 3-hour Pro video in flight, so four at once (`WORKER_CONCURRENCY=4`)
  is ~0.7 GB and eight ~1.3 GB: 2 GB covers both.
- **`WORKER_CONCURRENCY`:** keep the default **4** while the OpenAI account is new (usage tier 1: its rate limits are
  the bottleneck, more slots only mean more 429s and every job slower). Raise it to **8** once the account is on
  tier 2 or higher and the service has >= 2 GB. Above 8 it doesn't help unless `OPENAI_MAX_CONCURRENCY` (32 per
  model) is raised too, and the OpenAI tier allows it.
- **`DAILY_SPEND_CAP_USD`:** measured cost is ~$0.018 per video-minute (analysis + two crowds). A stage already
  running when the cap trips still finishes, so the day can end a little above the cap (+17% at the test's tiny
  $0.25 cap; a few cents at a real one).
- **When to raise them:** the owner panel's **OpenAI rate limits** box. 429s in the last hour mean the OpenAI tier is
  the limit (leave `WORKER_CONCURRENCY` alone); none while jobs queue, or a model at its cap, means there is room.
- Leave `OUTAGE_RETRY_FIRST_S` (60), `OUTAGE_RETRY_MAX_S` (1800) and `TRANSCRIBE_PARALLEL` (6) at their defaults.
- Leave `OPENAI_TIMEOUT_S` (300) and `OPENAI_RATE_LIMIT_PATIENCE_S` (900) alone. Moderation inside a web request
  (a job's context, a restyle, an editor save, a comment) gives up after 10 s (`engine.REQUEST_MODERATION_BUDGET_S`)
  and answers "try again shortly", so an OpenAI outage can't tie up the server's request threads.

**What the load test fixed** (2026-11-03; tests in `server/tests/test_openai_faults.py`, `test_crash_recovery.py`,
`tests/test_rate_limits.py`): a dropped connection, truncated body or HTML error page from OpenAI failed the whole job
instead of being retried; request-path moderation could hold a request ~50 s during an outage (up to 30 min on a
hung connection); an empty OpenAI balance or a revoked key raised no owner alert; an interrupted window redo kept its
minutes held and blocked that user's next redos; a job that crashed the process was re-queued forever (now failed +
refunded after 3 interrupted runs, `worker.MAX_ATTEMPTS`); a half-written `moments.json` counted as a finished
analysis; an upload killed mid-stream leaked its share of the job's byte budget; free editor saves hid failing
jobs from the "many jobs failing" alert; and (`slopchat/generate.py`, `tests/test_handles.py`,
`server/tests/test_long_videos.py`) a long video's drive-by viewers ran out of names: every new one then cost
40,000 tries (minutes of CPU on a 3-hour video) and could repeat an existing chatter's name, so the chat editor
refused to save that chat; and a stage's OpenAI cost reached `spend_daily` only when the stage ended, so the cost of
work interrupted by a crash was never counted toward `DAILY_SPEND_CAP_USD` (now each call is recorded as it
happens: `engine.spend_ledger`).

**Added after that** (2026-11-03, second round; tests in `server/tests/test_outage_retry.py`, `tests/test_rate_limits.py`):
the worker rides out OpenAI outages instead of failing the running jobs (section 5, "OpenAI outages";
`OUTAGE_RETRY_FIRST_S` / `OUTAGE_RETRY_MAX_S`); a long video's audio segments are transcribed in parallel
(`TRANSCRIBE_PARALLEL`, default 6 per job; the shared whisper-1 limiter caps the whole server, each segment keeps its
own retries and its cache, so a retry only sends the missing ones); and the owner panel's **OpenAI rate limits** box
shows, per model, what the shared limiter allows right now against `OPENAI_MAX_CONCURRENCY`, what is in flight, the
last hour's 429s and the time requests were held back, with one line on whether to raise `WORKER_CONCURRENCY` (only
with no 429s, tier 2+) or leave it.

**Not changed, worth knowing:** work interrupted by a crash re-runs from the start of its stage (its finished OpenAI
calls are paid twice; transcription segments are cached, so only vision and writing repeat). During an outage, each
try of a long video's analysis takes several minutes to fail (every vision batch spends its ~50 s of retries first),
so its tries are further apart than 1, 2, 4... min. The limiter numbers are per process and start empty after a
restart.
