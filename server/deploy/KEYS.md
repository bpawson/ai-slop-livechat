# AI Slop Livechat: your keys and setup guide

A friendly checklist to get your site running, one small step at a time. You do not need to be a backend
engineer. Nearly every step is "click, copy, paste".

**How to use this page**

- Tick the boxes as you go. You can stop after any step and pick it up tomorrow.
- Do **Part 1** first. That is everything you need to run the site for your own channel.
- Parts 2 to 4 can wait until you actually want them.
- Menu names change now and then, so **menu names may differ slightly** from what you see. The links get you
  to the right area and the words in **bold** are what to look for.
- Prices are approximate and were checked in November 2026. Every service shows you the exact price before
  you pay, so there are no surprises.
- [DEPLOY.md](DEPLOY.md) is the technical version of this guide. Come back here for the plain words.

| Part | What it gets you | Do it when |
|---|---|---|
| [1. Do these first](#part-1-do-these-first-go-live-for-your-own-channel) | Site live, sign-in emails working, only people you invite can join | Now |
| [2. When you want them](#part-2-when-you-want-them-discord-and-youtube) | Discord commands and YouTube comment import | When creators ask |
| [3. Before you take money](#part-3-before-you-take-money-stripe-and-the-legal-bits) | Payments, plus the legal pages sorted | Before the first dollar |
| [4. Optional](#part-4-optional-backups-monitoring-alerts) | Off-site backups, "is it down?" alerts, weekly summary email, cost alarm and economy mode | When you are ready |
| [5. Where keys go](#part-5-where-keys-go-and-how-to-keep-them-safe) | The safety rules (short, please read once) | Now |
| [6. Check everything](#part-6-check-everything) | Two commands that tell you what is missing or broken | After each part |

**Words you will see**

- **Key** or **secret** = a long password that lets the app use a service. Treat it like your bank PIN.
- **Variable** = one setting, written `NAME=value`. Railway keeps them on its **Variables** tab.
- **Deploy** = Railway restarts your site so it picks up the new settings.

---

## Part 1: Do these first (go live for your own channel)

Eight steps. Most of the waiting is the internet catching up after you add DNS records, so start Step 1 and
carry on with the others while it settles.

### Step 1. Get your domain (Cloudflare)

**Why:** this is your site's address, `aisloplivechat.com`. Cloudflare sells domains at cost with no markup,
and the same account gives you free email forwarding and simple DNS (the "address book" of the internet).
**Cost:** roughly US$10 to US$11 a year for a `.com`. The exact price is shown before you pay.

1. Make a free account at <https://dash.cloudflare.com/sign-up>.
2. Turn on two-step login: top-right profile menu, **Profile**, **Authentication**.
3. Go to **Domain Registration**, **Register Domains** (direct link:
   <https://dash.cloudflare.com/?to=/:account/domains/register>). Search `aisloplivechat.com`, add it to the
   cart and pay.
4. Check **auto-renew** is on for the domain, so you never lose the name by accident.

- [ ] Domain bought
- [ ] Two-step login on for Cloudflare

### Step 2. Free email for support@aisloplivechat.com

**Why:** a proper support address for your customers. Your legal pages already point people to it, so it has
to work. It forwards to your Gmail. Free.

1. In Cloudflare, click your domain, then **Email**, then **Email Routing**. (On newer dashboards it is under
   **Compute**, **Email Service**, **Email Routing**.)
2. Click **Get started** (or **Onboard Domain**) and let Cloudflare add its email records. Say yes.
3. Open **Destination addresses**, add your Gmail address, then open the email Cloudflare sends you and click
   **Verify email address**.
4. Open **Routing rules**, click **Create routing rule** (or **Create address**). Put `support` as the address,
   action **Send to an email**, destination your Gmail. **Save**.
5. Test it: send a message to `support@aisloplivechat.com` from a *different* email account. It can take a few
   minutes, and the first one may land in Spam.

**Optional:** add a second rule for `login@aisloplivechat.com` so replies to sign-in emails do not vanish.
Replies you send from Gmail will show your Gmail address. Gmail's **Send mail as** setting can change that later.

- [ ] support@ forwards to my Gmail

### Step 3. Railway: the service, the volume and the domain

**Why:** Railway is the computer that runs your site 24/7. The **volume** is a small disk that keeps your
accounts and database safe when the site restarts. **Without the volume, your data is wiped on every deploy.**
**Cost:** the Hobby plan is about US$5 a month and includes US$5 of usage, with more billed as you use it.
See <https://railway.com/pricing>.

1. Sign up at <https://railway.com> and pick the **Hobby** plan.
2. Install Railway's helper and sign in (one time), then send the project up. In a terminal:

   ```
   npm i -g @railway/cli && railway login
   cd ~/Desktop/AI_SLOP_LIVECHAT
   railway init
   railway up
   ```

   `railway init` makes a new project (call it `AI Slop Livechat`). `railway up` uploads and builds the site.
   You end up with one **service**. DEPLOY.md section 1.1 has the details.
3. **Add the volume.** In Railway, open the project. Right-click the empty space on the canvas (or press
   `Ctrl+K`), choose **Add Volume**, pick your service and set the **Mount path** to exactly `/data`.
   5 GB is plenty to start, and you can grow it later.
4. Open your service, then **Settings**, and set these (DEPLOY.md section 1.1 has the same list):
   - **Healthcheck path** `/api/health`, timeout 120 seconds
   - **Restart policy** On Failure (10 retries)
   - **Replicas** 1
   - **App sleeping / Serverless** off
   - **Start command** left empty
5. Open the **Variables** tab. **This is the one place every key goes.** Don't add `DATA_DIR` (the image sets
   `/data`, the volume's mount path) or `PORT` (Railway sets it).
6. Point your domain at Railway: **Settings**, **Networking**, **+ Custom Domain**, enter `aisloplivechat.com`.
   Railway shows a **CNAME** (and maybe a **TXT**) record. In Cloudflare, open your domain, **DNS**,
   **Records**, **Add record**, and add what Railway shows. For the CNAME the name is `@`.
7. Wait for the green tick next to the domain in Railway. It is usually quick, but can take hours.

> **Keep the cloud grey.** In Cloudflare, every DNS record for the site must say **DNS only** (grey cloud), not
> **Proxied** (orange cloud). That includes the CNAME above and the email records in Step 5. With the orange
> cloud on, Railway sees Cloudflare's addresses instead of your visitors', everyone shares one rate limit, and
> sign-ins start locking people out.

**Good to know**

- On the **Variables** tab, **New Variable** adds one at a time and **RAW Editor** lets you paste many lines.
- After you change variables, Railway may show "staged changes". If it does, click **Deploy** to apply them.
- A volume means a few seconds of downtime on every deploy. That is normal.
- Shortcut: `npm --prefix .railway install` then `railway config apply` does steps 3, 4 and 6 for you from
  `.railway/railway.ts` (the volume, the settings, one copy, the domain). OWNER.md section 6 uses it.

- [ ] Railway project, service and volume (`/data`) created
- [ ] The volume is mounted at `/data` (the image keeps everything there)
- [ ] Domain shows a green tick in Railway, and the Cloudflare clouds are grey

### Step 4. OpenAI: a separate project with a spending limit

**Why:** OpenAI does the thinking (transcribing, describing frames, writing chat). A separate project means a
separate budget and a key that cannot touch anything else you do on OpenAI.

1. Sign in at <https://platform.openai.com>. If you have not already, add a payment method or prepaid credit
   under **Settings**, **Billing**. The amount is up to you.
2. Make a new project: click the project name at the top of the page, **Create project**, and call it
   `AI Slop Livechat`.
3. Set the budget: in that project, open **Settings**, then **Limits** (the page that talks about budgets and
   spend alerts). Set a **monthly budget** you would be comfortable losing, and add alert emails.
   If you see a **hard limit** option, choose it: OpenAI says a hard limit stops the project's traffic when
   it is reached, while an alert only sends you a message.
4. Still in that project, open **API keys**, **Create new secret key**. Name it `railway-production`.
5. **Copy the key now.** OpenAI only shows it once. Save it in your password manager and paste it into Railway
   as `OPENAI_API_KEY`.

The app also has its own safety net, `DAILY_SPEND_CAP_USD` (default 25 US dollars a day). While you are
invite-only, try a smaller number such as 5. Free generations pause at 60% of it and everything pauses at 100%,
and you get an email each time.

Together, the project budget and the daily cap mean you can't run up a debt. A price rise could still shrink
your margin quietly, so a **cost alarm** is on by default too (nothing to set): see Part 4, 4d.

- [ ] Project "AI Slop Livechat" with a monthly budget
- [ ] Key saved in password manager and in Railway as `OPENAI_API_KEY`

### Step 5. Resend: sign-in emails

**Why:** there are no passwords. People sign in with a link emailed to them. Resend sends those emails from
`login@aisloplivechat.com`.
**Cost:** the free plan allows 3,000 emails a month and 100 a day. The Pro plan is US$20 a month for 50,000
(<https://resend.com/pricing>). The 100-a-day limit is the one to watch when lots of people sign in.

> **Important:** on the real site, sign-in emails need `RESEND_API_KEY`. Without it the sign-in button fails
> with a **503** error and nobody, including you, can get in (the site's `/api/health` page lists
> `resend_api_key_not_set`). The sender is `login@` your domain by itself (it follows `APP_URL`).

1. Sign up at <https://resend.com>.
2. **Domains**, **Add Domain**, type `aisloplivechat.com`.
3. Add the DNS records. Easiest: click **Sign in to Cloudflare** inside Resend and approve. It adds them for
   you. Doing it by hand instead: in Cloudflare **DNS**, **Records**, add what Resend shows (usually an `MX`
   and a `TXT` named `send`, and a `TXT` named `resend._domainkey`). Paste only the short name (`send`), not the
   whole address, and set **Proxy status** to **DNS only** (grey cloud).
4. Back in Resend, click **Verify DNS Records**. It usually turns green within about 15 minutes.
5. **API Keys**, **Create API Key**. Choose **Sending access** and limit it to your domain. Copy the key
   (shown once) into Railway as `RESEND_API_KEY`.
6. Nothing else: sign-in emails come from `AI Slop Livechat <login@aisloplivechat.com>`, your `APP_URL`'s domain.
   Only if you verified a subdomain in Resend instead (it suggests one, like `mail.aisloplivechat.com`), add
   `EMAIL_FROM` = `AI Slop Livechat <login@mail.aisloplivechat.com>`. The preflight check tells you if so.

- [ ] Resend shows the domain as **Verified**
- [ ] `RESEND_API_KEY` is in Railway

### Step 6. APP_SECRET (optional: skip it)

**Why:** `APP_SECRET` is a private random number the app uses to sign sign-in checks and to scramble
visitor addresses. **You can skip this step:** without it the server makes its own on the first start and keeps it
on the `/data` volume. Make one yourself only if you want a copy in your password manager, for the day you move the
site to a new volume or host (without the same secret, people you blocked and free minutes already claimed start
afresh there).

1. Open a terminal and run:

   ```
   python3 -c "import secrets;print(secrets.token_hex(32))"
   ```

2. Copy the long line it prints (64 letters and numbers). Paste it into Railway as `APP_SECRET` and save it in
   your password manager.
3. **Make it once and keep it.** If you change it later, old sign-in links stop working. You would also need the
   same one if you ever move the site to a new host.

- [ ] (optional) `APP_SECRET` in Railway and in the password manager

### Step 7. Who is allowed in (soft launch)

For the first weeks, only people you invite can make an account. That is `SIGNUPS=invite`. Add these to Railway
(the same lines, with comments, are in `.env.example`):

| Variable | Put this | What it does |
|---|---|---|
| `ADMIN_EMAILS` | your own email, e.g. `you@gmail.com` | You are the owner. You can always sign in, you get the owner alert emails, and you can open the owner panel at `/admin/`. Several owners? Separate with commas. |
| `SIGNUPS` | `invite` | Only people in `INVITE_EMAILS` (and you) can create a new account. |
| `INVITE_EMAILS` | `friend1@example.com,friend2@example.com` | Your invite list, separated by commas. Leave it blank for now if you like. |

The three modes, so you know what to switch to later:

| `SIGNUPS` | Who can create a **new** account | Use it |
|---|---|---|
| `invite` | People in `INVITE_EMAILS`, plus you | **Start here** (soft launch) |
| `closed` | Only you | To pause new sign-ups |
| `open` | Anyone | The public launch |

- People who already have an account can always sign in, in every mode.
- **If you forget to set `SIGNUPS`, the site is open to everyone.** So set it before you go live.
- Someone who is not on the list sees "isn't open for new accounts yet" and can join the waitlist. The owner panel
  shows the waitlist and has a **Copy waitlist emails** button, handy for building your invite list.

- [ ] Admin, signups and invite list set

### Step 8. Paste it all in and deploy

In Railway, open **Variables**, then **RAW Editor**, and paste this block. Fill in the blanks from the steps
above (the secrets are the ones you saved in your password manager).

```
APP_URL=https://aisloplivechat.com
OPENAI_API_KEY=
RESEND_API_KEY=
ADMIN_EMAILS=you@gmail.com
LEGAL_NAME=
LEGAL_COUNTRY=AU
LEGAL_STATE=NSW
SIGNUPS=invite
INVITE_EMAILS=
TRUST_PROXY_HEADERS=railway
DAILY_SPEND_CAP_USD=25
WEEKLY_SUMMARY=on
```

`LEGAL_*` is you, for the legal pages (Part 3, step 7): your name or trading name, `AU` or `NZ`, and in Australia
your state. The image sets `APP_ENV=production` and `DATA_DIR=/data` itself. (`railway config apply` already set
`APP_URL`, `SIGNUPS`, `TRUST_PROXY_HEADERS`, `DAILY_SPEND_CAP_USD` and `WEEKLY_SUMMARY`; pasting them again is
harmless.)

`TRUST_PROXY_HEADERS=railway` tells the site to read your visitors' real addresses from Railway. Railway is
detected automatically, so this is belt and braces, and it is recommended. If Railway shows "staged changes",
click **Deploy**.

**Test it:** open <https://aisloplivechat.com>, sign in with the email you put in `ADMIN_EMAILS`, and wait for
the sign-in email. If it arrives and the link works, you are live for your own channel. Then run the checker
in [Part 6](#part-6-check-everything).

- [ ] Variables pasted and deployed
- [ ] I signed in on the real site

---

## Part 2: When you want them (Discord and YouTube)

These show "Not available yet." on the site until you add the keys. Skip this until a creator
asks for them.

### Discord: slash commands in a creator's server

Open <https://discord.com/developers/applications> and click **New Application**. Call it
`AI Slop Livechat` and add an icon. Then collect six things:

| # | What | Where in the Developer Portal | Where it goes |
|---|---|---|---|
| 1 | **Application ID** | **General Information** | Railway: `DISCORD_APP_ID` |
| 2 | **Public Key** | **General Information** | Railway: `DISCORD_PUBLIC_KEY` |
| 3 | **Bot Token** | **Bot**, **Reset Token** (shown once) | **Not** Railway. Only used once in the command in step 3 below. |
| 4 | **Client Secret** | **OAuth2**, **Reset Secret** (shown once) | Railway: `DISCORD_CLIENT_SECRET` |
| 5 | **Interactions Endpoint URL** | Set by the script (or paste it into **General Information**) | `https://aisloplivechat.com/api/integrations/discord/interactions` |
| 6 | **OAuth redirect URL** | **OAuth2**, **Redirects**, **Add Redirect**, then save | `https://aisloplivechat.com/api/integrations/discord/oauth/callback` |

**Steps**

1. Do items 1, 2 and 4 in the table. Paste them into Railway and deploy. Wait until the site is running again,
   because Discord checks your site when you set the URL.
2. Do item 6: add the redirect URL exactly as written, with no extra slash, and save.
3. Do item 3, then run this in a terminal. It registers the commands and sets item 5 for you:

   ```
   cd ~/Desktop/AI_SLOP_LIVECHAT/server
   DISCORD_APP_ID=your-application-id DISCORD_BOT_TOKEN=your-bot-token ../.venv/bin/python scripts/discord_setup.py --endpoint-url https://aisloplivechat.com/api/integrations/discord/interactions
   ```

4. The script prints the **add to server** link and shows the redirect URL again so you can double-check it.
   Want to peek first without changing anything? Add `--dry-run --app-url https://aisloplivechat.com`.
5. Test: use the link to add the app to your own test server. On the site, go to **Dashboard**,
   **Integrations**, make a link code, then in Discord type `/slop-link code:XXXX-XXXX` and then
   `/slop message:hi`.

**The commands:** viewers use `/slop`. Whoever manages the Discord server uses `/slop-link` (connect it),
`/slop-channel` (pick which channel allows `/slop`) and `/slop-unlink` (disconnect it).

The Bot Token is a password. After the script runs, you can forget it. If you lose it, just reset it.
(Typing it into a command saves it in your terminal history. See Part 5 for how to clear that.)

- [ ] Application ID, Public Key and Client Secret in Railway
- [ ] Redirect URL added in the Developer Portal
- [ ] Script ran and `/slop` works in a test server

### YouTube: comment import

**Why:** lets creators pull the comments from one of their own videos. It uses YouTube's official API.
**Cost:** free. Google's default allowance is 10,000 units a day per project, and importing 500 comments costs
about 5 units. (The default can change.)

1. Go to <https://console.cloud.google.com>. Create a **New project** (name it `AI Slop Livechat`).
2. **APIs & Services**, **Library**, search **YouTube Data API v3**, then **Enable**.
3. **APIs & Services**, **Credentials**, **Create credentials**, **API key**.
4. Click the new key to edit it. Under **API restrictions**, choose **Restrict key** and tick only
   **YouTube Data API v3**. Save.
5. Leave the "application restriction" (IP addresses) off. Railway has no fixed outgoing address.
6. Copy the key into Railway as `YOUTUBE_API_KEY` and deploy.

- [ ] Key restricted to YouTube Data API v3 and added to Railway

---

## Part 3: Before you take money (Stripe and the legal bits)

**Rule:** try everything in Stripe's **test mode** first. Test money is pretend, so you cannot break anything.
The legal pages fill themselves in from your details (step 7); there is nothing to edit.

### Step 1. Stripe account (Australia or New Zealand)

1. Sign up at <https://dashboard.stripe.com/register> and choose the country you live and do business in
   (**Australia** or **New Zealand**: the same one as `LEGAL_COUNTRY`).
2. Fill in your business details. Stripe will ask for ID and a bank account for payouts. Only ever type those
   into Stripe's own website.
3. Set your support email to `support@aisloplivechat.com`: **Settings**, **Business details**.

### Step 2. Turn on Managed Payments

**What it does:** Stripe becomes the "merchant of record". It handles sales tax and GST, fraud, disputes and
customer support for buyers around the world. Australia is on Stripe's list of supported business locations.
Stripe does a quick eligibility check first.
**Cost:** Stripe's page says it adds 3.5% per successful transaction on top of the normal card fees. Check your
own Dashboard for the exact rate that applies to you.

1. Open <https://dashboard.stripe.com/settings/managed-payments> (**Settings**, **Managed Payments**) and
   accept the terms.

**In New Zealand, skip this step:** Stripe's list of supported business locations (checked 12 November 2026,
<https://docs.stripe.com/payments/managed-payments/eligibility>) has Australia but not New Zealand. With
`LEGAL_COUNTRY=NZ` the site uses plain Stripe Checkout by itself and you are the seller: the legal pages say so,
Stripe's fee is lower (2.65% + NZ$0.30 for a New Zealand card, 3.5% + NZ$0.30 plus 2% conversion for an overseas
one), and GST is yours once sales pass NZ$60,000 in 12 months (plus overseas buyers' own taxes: COST.md, "Who
sells it"). Talk to an accountant before the first real sale.

### Step 3. Test keys first

1. Switch the Dashboard to your **sandbox** (Stripe's name for test mode).
2. Open <https://dashboard.stripe.com/apikeys> and click **Create secret key**. Name it `slop-test`. Copy it.
   It starts with `sk_test_`.

### Step 4. Let the script create the products

Run this in a terminal, with your test key:

```
cd ~/Desktop/AI_SLOP_LIVECHAT/server
STRIPE_SECRET_KEY=sk_test_your-key ../.venv/bin/python scripts/stripe_setup.py --webhook-url https://aisloplivechat.com/api/webhooks/stripe --return-url https://aisloplivechat.com/account/
```

It creates the three minute packs ($5 for 60, $10 for 150, $25 for 450, paid once, never expire), the customer
portal and the webhook, then prints lines to paste into Railway. Running it again is safe (it will not make
duplicates). The server finds each pack in Stripe by its lookup key (`slopchat_pack_60`, `slopchat_pack_150`,
`slopchat_pack_450`), so there are no price ids to copy. Paste these into Railway and deploy:

| Variable | Comes from |
|---|---|
| `STRIPE_SECRET_KEY` | Your `sk_test_...` key from step 3 |
| `STRIPE_WEBHOOK_SECRET` | Printed by the script (starts with `whsec_`). It is shown **once**. |

Set up before the switch to packs? Delete `STRIPE_PRICE_TOPUP`, `STRIPE_PRICE_PACK`, `PAYG_PACKS` and
`PLAN_LINEUP` from Railway: nothing reads them now. `STRIPE_PRICE_CREATOR` and `STRIPE_PRICE_PRO` only matter if
someone really paid for a subscription before packs (its renewals): never sold one? Delete those two as well.

If you lose the webhook secret: Stripe Dashboard, **Developers**, **Webhooks**, click the endpoint and reveal
its **Signing secret**.

### Step 5. Check the customer portal

Stripe needs a saved default. Go to **Settings**, **Billing**, **Customer portal** and check:

- [ ] A default portal is saved (buyers find their receipts there; there are no subscriptions to change)

### Step 6. Try a pretend purchase and a refund

On your site, buy the $5 pack on Pricing with Stripe's test card `4242 4242 4242 4242`, any future expiry date and
any 3-digit code. Within a minute, Account shows 60 more minutes. Then refund that payment in the Stripe Dashboard
(**Payments**, the payment, **Refund**): the 60 minutes come off again by themselves.

- [ ] Test purchase worked end to end
- [ ] Test refund took the minutes back

### Step 7. Your details for the legal pages

The Terms, Privacy and Refunds pages (`server/legal/`) are finished. The parts that are about you are filled in by
the server from these Railway variables, so there is no file to edit and no date to change:

| Variable | What to put |
|---|---|
| `LEGAL_NAME` | Your own name, or your registered trading or company name. **Required.** |
| `LEGAL_COUNTRY` | `AU` or `NZ`: picks the consumer law, the privacy law and the regulator the pages name, and who sells the packs (Step 2). **Required.** |
| `LEGAL_STATE` | Australia only: your state or territory (`NSW`, `VIC`, `QLD`, `WA`, `SA`, `TAS`, `ACT`, `NT`). The Terms are governed by its laws. **Required in Australia.** |
| `LEGAL_BUSINESS_NUMBER` | Optional: your ABN (Australia) or NZBN (New Zealand). It's checked, so a typo stops the deploy instead of going public. |
| `LEGAL_ADDRESS` | Optional: a postal address for the Terms. Without it they say "based in Victoria, Australia" (or "New Zealand"). It goes on a public page, so a PO box is fine. |

**The live server won't start while a required one is missing**, and its log says which (so a half-filled Terms
page can never go public). The preflight check says the same before you deploy.

Also filled in for you: the support and privacy contact is `support@` your domain (so Step 2 of Part 1 must work),
hosting is Railway in the USA (keep the service's region there), and the off-site backup copy is mentioned only
once all four `BACKUP_S3_*` variables are set (Part 4a).

The pages are plain, standard and honest, and the site runs as they are. A lawyer's read is still worth it once:
the short list of what to ask is in OWNER.md, section 6, "Worth a lawyer's read".

- [ ] `LEGAL_NAME`, `LEGAL_COUNTRY` (and in Australia `LEGAL_STATE`) in Railway

### Step 8. Switch to live

Only when steps 1 to 7 are done:

1. In Stripe, switch from sandbox to **live mode**. Stripe may ask you to finish activating the account first.
2. **Developers**, **API keys**, **Create secret key**, name it `slop-live`. Copy it (starts with `sk_live_`).
3. Run the script from step 4 again, this time with the live key. Live mode has its own products and its own webhook.
4. **Replace both** Stripe variables in Railway, the key *and* the webhook secret. The test run's webhook secret
   will not work in live mode. **Mixing test and live is the most common mistake.**
5. Deploy, then run the checker (Part 6). It checks which mode your Stripe key is in and that each pack's price
   exists in that mode, at the price the site sells it for.
6. Make one small real purchase yourself (the $5 pack), then refund it in the Stripe Dashboard: the 60 minutes
   come off again by themselves.
7. Clear the live key from your terminal history (see Part 5).

- [ ] Both Stripe variables replaced with live ones
- [ ] One real purchase and refund worked

---

## Part 4: Optional (backups, monitoring, alerts)

### 4a. Off-site backups (Cloudflare R2)

**Already happening:** the site backs itself up every night onto the volume (`BACKUPS=on`), keeping 7 daily and
4 weekly copies. The owner panel shows the last backup and has a **Back up now** button.

**Why add R2:** a backup on the same disk does not help if the disk is lost. R2 keeps a second copy somewhere else.
**Cost:** R2's free allowance is 10 GB of storage a month, then about US$0.015 per GB-month, and there are no
download fees (<https://developers.cloudflare.com/r2/pricing/>). Cloudflare may ask for a payment method before
it switches R2 on.

1. Cloudflare dashboard, **Storage & databases**, **R2 object storage**, **Create bucket**. Name it
   `slopchat-backups` and keep the default settings.
2. On the R2 **Overview** page, find **Manage** next to **API Tokens**, then **Create API token**. Give it
   **Object Read & Write** permission, limited to that one bucket. Copy the **Access Key ID** and **Secret
   Access Key** (shown once).
3. Copy your **S3 endpoint** from the same page. It looks like `https://<account-id>.r2.cloudflarestorage.com`.
4. Add these to Railway and deploy:

   | Variable | Put this |
   |---|---|
   | `BACKUP_S3_ENDPOINT` | the endpoint from step 3 |
   | `BACKUP_S3_BUCKET` | `slopchat-backups` |
   | `BACKUP_S3_ACCESS_KEY_ID` | the Access Key ID |
   | `BACKUP_S3_SECRET_ACCESS_KEY` | the Secret Access Key |

   All four together switch the off-site copy on. Two more are optional and already default to the right thing
   for R2: `BACKUP_S3_REGION` (`auto`) and `BACKUP_S3_PREFIX` (the folder name inside the bucket, `slopchat`).
5. After the next nightly backup, look in the bucket. You should see files under `slopchat/daily/`.
   DEPLOY.md section 7 explains how to restore from one, including a 5-minute "restore drill". Try it once, so
   you know it works before you need it.

- [ ] Bucket, token and the four variables set
- [ ] I can see backup files in the bucket

### 4b. "Is my site down?" alerts

**Why:** so you hear about a problem before your users do. Railway only checks the site while it is deploying.
**Cost:** both of these have free plans. UptimeRobot's free plan has 50 monitors checked every 5 minutes
(<https://uptimerobot.com/pricing/>). Better Stack's free plan has 10 monitors (<https://betterstack.com/pricing>).

1. Sign up at <https://uptimerobot.com> (or Better Stack).
2. **Add New Monitor**, type **HTTP(s)**, URL `https://aisloplivechat.com/api/health/live`. This one is cheap and
   answers whenever the site is switched on.
3. Add a second monitor on `https://aisloplivechat.com/api/health`. It goes red when something inside is broken
   (the database, the AI engine, the video tools or the worker).
4. Send alerts to your email, then save.

- [ ] Both monitors are green

### 4c. Owner alerts and the weekly summary

These are built in and arrive by email, through Resend (so Resend must be working from Part 1).

- `ALERTS=on` (the default): the site emails you when something needs you. For example: the daily spend cap was
  hit, the worker stopped, lots of jobs are failing, Stripe webhooks are failing, errors spiked or a backup failed.
  It sends at most one email per kind per hour. They go to `ADMIN_EMAILS`. To send them somewhere else, set
  `ALERT_EMAILS` (separate with commas). `ALERTS=off` silences them, which is not recommended.
- `WEEKLY_SUMMARY=on`: every Monday at 08:00 UTC (Monday evening on Australia's east coast) you get sign-ups,
  active creators, minutes, estimated revenue, AI spend and failures. It is **off unless you set it to `on`**.
  The Step 8 block already does that.

Not sure it works? Open the owner panel at `/admin/` and press **Send test alert**.

- [ ] I received a test alert

### 4d. Margin protection: cost alarm, economy mode, provider hedge

Everything here is optional and already on sensible defaults. Leave it alone unless you want to change it.

- **Cost alarm** (on by default). Every 5 minutes the site divides the last 3 days' OpenAI spend by the
  video-minutes your customers used. Normal is about USD 0.015-0.021 a minute. Above `COST_ALERT_USD_PER_MIN`
  (default `0.04`, about twice normal) you get one email a day with what each plan still earns and what to do. It waits until at
  least `COST_ALERT_MIN_MINUTES` (default 30) minutes were used, so one odd job can't set it off.
  `COST_ALERT_WINDOW_DAYS` (default 3) changes the window. `0` turns the alarm off (preflight warns you).
- **Economy mode.** One switch in `/admin/` (**Kill switches** -> **Economy mode**). New chats are written by
  `ECONOMY_CHAT_MODEL` (default `gpt-5-nano`) instead of the normal `gpt-5.4-nano`: the writer costs about 70%
  less, a video-minute about 25-40% less (transcription and frames cost the same), and the chat reads noticeably
  plainer. `ECONOMY_VISION_MODEL` (empty by default) would make frame descriptions cheaper too, but no cheaper
  vision model is good enough yet (`gpt-5-nano` missed every elimination banner in testing; `gpt-4.1-nano` is
  retired), so leave it empty. `ECONOMY=on` forces it on. `ECONOMY=auto` switches it on by
  itself while the cost alarm is over, and off again below 80% of the alarm level.
- **Provider hedge.** If OpenAI's prices jump, you can point the app at another service that speaks the OpenAI
  API, with no code change:
  - `OPENAI_BASE_URL`: the provider's address, for example `https://api.example.com/v1` (a trailing `/v1` is
    fine). Empty means OpenAI (`https://api.openai.com`).
  - `CHAT_MODEL` and `VISION_MODEL`: that provider's model names. `VISION_MODEL` is also used for the one story
    summary per video. Set `ECONOMY_CHAT_MODEL` to a cheaper model it has too.
  - **It must support all of these**, or jobs fail: structured outputs (`response_format` with `json_schema`)
    on chat completions; image input on the vision model; `/v1/audio/transcriptions` with `whisper-1` and
    segment timestamps (`verbose_json`); and `/v1/moderations`. Many "OpenAI-compatible" services lack one of
    them. A gateway you run yourself can send each one to a different provider.
  - `OPENAI_API_KEY` is sent to that address, so put **that provider's** key in it. Test on a copy of the site
    first, then run preflight: it lists the provider's models and flags any you set that it doesn't have.
  - The cost readout uses OpenAI's prices (`slopchat/openai_api.py`), so with another provider the spend numbers
    and the cost alarm are only estimates. Watch that provider's own usage page.

- [ ] Nothing to do here unless you want to (the alarm is already on)

---

## Part 5: Where keys go (and how to keep them safe)

### The places keys may live

1. **Railway, Variables tab.** This is where the live site reads them. It is the one that matters.
2. **Your password manager** (Bitwarden, 1Password or similar), because most services only show a key once.
3. **Your fill-in file on your own computer**, `AI_SLOP_LIVECHAT/.env`. It already exists: every setting from
   `.env.example`, already locked so only you can read it, with a strong `APP_SECRET` already generated (keep that value
   forever once the site is live). Fill in the blanks as you collect keys, then paste the filled lines into Railway,
   **Variables**, **RAW Editor**. You can check it any time with the checker (Part 6). If you ever recreate it, lock it again:

   ```
   chmod 600 ~/Desktop/AI_SLOP_LIVECHAT/.env
   ```

   (`.env` is excluded by `.gitignore`, `.dockerignore` and `.railwayignore`, so it never gets uploaded by accident.)

### The rules

- **Never** paste a key into a chat (including a chat with an AI assistant), Discord, email, a support ticket or a forum.
- **Never** put a key in a screenshot, a screen recording or a stream. Blur or crop first, or just do not show
  the Variables tab.
- **Never** put a key in the code, in a README, or in a file that is not `.env`.
- **Turn on two-step login** (an authenticator app) for every account in this guide: Cloudflare, Railway,
  OpenAI, Resend, Stripe, Google, Discord and your Gmail.
- Use a **separate key per job** and name it (`railway-production`), so a leak is easy to trace and cancel.
- Stripe test keys (`sk_test_`) are harmless. Live keys (`sk_live_`) are not.
- Commands like `STRIPE_SECRET_KEY=... python ...` save the key in your terminal history. For live keys,
  clear it afterwards: `history clear` (fish) or `history -c` (bash).

### If a key leaks (screenshot, chat, code, anything)

Do not panic and do not wait. It takes five minutes.

1. **Revoke the leaked key first** in the service (table below). Your site may stop working for a few minutes.
   That is fine.
2. **Make a new key** in the same place and copy it.
3. **Paste it into Railway**, replacing the old value, and deploy. Update your private `.env` too, if you keep one.
4. **Check the service's usage page** for anything strange (OpenAI usage, Stripe payments, Resend logs).
5. Ordinary yearly tidy-up (no leak)? Same steps, but make the new key and deploy **before** revoking the old one.

| Key | Where to rotate it |
|---|---|
| `OPENAI_API_KEY` | OpenAI, your project, **API keys**: delete it and create a new one |
| `RESEND_API_KEY` | Resend, **API Keys**: delete and create a new one |
| `STRIPE_SECRET_KEY` | Stripe, **Developers**, **API keys**, the **...** menu next to the key, **Rotate key** |
| `STRIPE_WEBHOOK_SECRET` | Stripe, **Developers**, **Webhooks**, your endpoint: roll the signing secret |
| Discord Bot Token or Client Secret | Developer Portal, **Bot**, **Reset Token** or **OAuth2**, **Reset Secret** |
| `YOUTUBE_API_KEY` | Google Cloud, **APIs & Services**, **Credentials**: create a new key, then delete the old one |
| `BACKUP_S3_*` | Cloudflare, R2, **Manage API Tokens**: delete the token and create a new one |
| `APP_SECRET` | You make it (Part 1, Step 6). Changing it signs everyone out and breaks pending sign-in links, so only do this if it leaked. |

**Emergency brake:** if your OpenAI bill ever looks scary, set `PAUSE_ALL=1` in Railway and deploy (or use the
switches in the owner panel at `/admin/`). New generations stop at once. Set it back to `0` when you are ready.

---

## Part 6: Check everything

There are two "checkers". Run them from the project folder after each part. Neither changes your settings. The
first never prints your secrets. The second sends you one sign-in email.

### The configuration checker

It looks at your settings and tells you what is missing or wrong, in plain words.

```
cd ~/Desktop/AI_SLOP_LIVECHAT
railway run .venv/bin/python server/scripts/preflight.py
```

- `railway run` borrows the variables straight from Railway, so there is nothing to copy. (`.venv/bin/python` is
  the project's own Python, which has everything installed.)
- Prefer a local file, or no Railway helper? Use your private `.env` from Part 5 instead:
  `.venv/bin/python server/scripts/preflight.py --env-file .env`
- Add `--offline` to skip the checks that talk to other services.
- Each line starts with a mark: **✓** fine, **!** worth a look, **✗** fix this. Every problem comes with a
  plain-language fix. Fix, run it again, repeat until there are no **✗**.
- The last line says what is still to do, in plain words (for example "add LEGAL_NAME, LEGAL_STATE").

- [ ] The checker says "0 to fix"

### The live-site check

It visits your real site and checks pages, security settings and the https redirect. With `--email` it also
asks for a sign-in link, so use an owner address (one in `ADMIN_EMAILS`). Run it after every deploy.

```
cd ~/Desktop/AI_SLOP_LIVECHAT
.venv/bin/python server/scripts/smoke_live.py https://aisloplivechat.com --email you@gmail.com
```

- [ ] The live-site check passes

### Stuck? Quick fixes

- **Sign-in says "503" or no email arrives.** Both `RESEND_API_KEY` and `EMAIL_FROM` must be set. Check Resend
  shows the domain as **Verified**, `EMAIL_FROM` ends in your verified domain, and look in Spam. On the free plan
  there is a limit of 100 emails a day.
- **Lots of people get locked out of signing in.** A Cloudflare record is probably orange. Make it grey (**DNS only**).
- **Someone I did not invite got in.** `SIGNUPS` was missing or set to `open`. Set it to `invite` and deploy.
- **Site shows an error right after changing variables.** Did you click **Deploy** if Railway showed staged changes?
- **Domain will not connect in Railway.** The CNAME (and the TXT, if Railway showed one) must be in Cloudflare
  exactly as Railway shows them.
- **My data vanished after a deploy.** The volume is missing, or its mount path is not exactly `/data`, or
  `DATA_DIR` does not match it.
- **Discord says it cannot verify the URL.** Deploy with `DISCORD_PUBLIC_KEY` set first, then run the script.

---

## Cheat sheet: every variable on one page

"Go-live" means Part 1. Anything marked No can wait. Every other setting in `.env.example` has a safe default,
so leave those alone.

| Variable | What it's for | Where to get it | Needed for go-live? |
|---|---|---|---|
| `APP_ENV` | Tells the app it is the real site | The image sets `production`: leave it out | No (set by the image) |
| `APP_URL` | Your site's address (no slash on the end) | Type `https://aisloplivechat.com` | Yes |
| `DATA_DIR` | The folder where data is kept | The image sets `/data` (the volume's mount path): leave it out | No (set by the image) |
| `APP_SECRET` | Signs sign-in checks, scrambles visitor addresses | Optional: the server makes one on the volume (Part 1, Step 6) | No |
| `OPENAI_API_KEY` | Pays for the AI work | OpenAI, project "AI Slop Livechat", **API keys** | Yes |
| `RESEND_API_KEY` | Sends sign-in emails. Missing = sign-in fails with a 503. | Resend, **API Keys** (Sending access) | Yes |
| `EMAIL_FROM` | Who sign-in emails come from | Leave it out: `login@` your `APP_URL` domain. Only for a Resend subdomain. | No |
| `ADMIN_EMAILS` | Who the owner is | Your own email | Yes |
| `LEGAL_NAME` | You, on the legal pages | Your name or trading name (Part 3, step 7) | Yes |
| `LEGAL_COUNTRY` | Which country's laws the pages name | `AU` or `NZ` | Yes |
| `LEGAL_STATE` | The state whose laws govern the Terms | Australia only, e.g. `NSW` | Yes, in Australia |
| `LEGAL_BUSINESS_NUMBER`, `LEGAL_ADDRESS` | Your ABN or NZBN, a postal address | Optional | No |
| `SIGNUPS` | `invite`, `closed` or `open` (missing = open!) | Type `invite` for the soft launch | Yes |
| `INVITE_EMAILS` | Who is invited | Emails, separated by commas | Yes, while `invite` |
| `TRUST_PROXY_HEADERS` | Lets the app see real visitor addresses behind Railway | Type `railway` (picked automatically on Railway) | Recommended |
| `DAILY_SPEND_CAP_USD` | The app's own daily AI spending limit | Type a number (default 25) | Recommended |
| `WEEKLY_SUMMARY` | Monday summary email (off unless `on`) | Type `on` | Recommended |
| `ALERTS` | Emails you when something needs you (default `on`) | Leave it, or `off` to silence | No |
| `ALERT_EMAILS` | Send alerts somewhere other than `ADMIN_EMAILS` | Emails, separated by commas | No |
| `PAUSE_FREE`, `PAUSE_ALL` | Emergency pause switches | Leave at `0`. Set `1` to pause. | No |
| `COST_ALERT_USD_PER_MIN` | Cost alarm level, per video-minute (default `0.04`; `0` = off) | Leave it | No |
| `COST_ALERT_MIN_MINUTES`, `COST_ALERT_WINDOW_DAYS` | Minutes needed before it judges (30), and the window (3 days) | Leave them | No |
| `ECONOMY` | Economy mode: `off` (panel switch only), `on`, or `auto` (follows the cost alarm) | Leave it, or `auto` | No |
| `ECONOMY_CHAT_MODEL`, `ECONOMY_VISION_MODEL` | The cheaper models economy mode uses (`gpt-5-nano`; vision unchanged) | Leave them | No |
| `OPENAI_BASE_URL` | Another OpenAI-compatible provider (empty = OpenAI). Part 4, 4d first | That provider's API address | No |
| `CHAT_MODEL`, `VISION_MODEL` | Server-wide model names (empty = the built-in ones) | That provider's model names | No |
| `DISCORD_APP_ID` | Identifies your Discord app | Developer Portal, **General Information** | No |
| `DISCORD_PUBLIC_KEY` | Lets the site verify Discord's messages | Developer Portal, **General Information** | No |
| `DISCORD_CLIENT_SECRET` | One-click "Add to Discord" | Developer Portal, **OAuth2** | No |
| Discord Bot Token | Registers the slash commands, once | Developer Portal, **Bot**. **Not** a Railway variable. | No |
| `YOUTUBE_API_KEY` | YouTube comment import | Google Cloud, **Credentials** | No |
| `STRIPE_SECRET_KEY` | Takes payments | Stripe, **Developers**, **API keys** | No (before money) |
| `STRIPE_WEBHOOK_SECRET` | Lets Stripe tell the site about payments | Printed by `stripe_setup.py` | No (before money) |
| `STRIPE_MANAGED_PAYMENTS` | Stripe as the seller (tax, disputes) | Leave it out: on in Australia, off in New Zealand (not offered there) | No |
| `BACKUPS` | Nightly backup onto the volume | Default `on`. Leave it. | No (already on) |
| `BACKUP_S3_ENDPOINT` | Off-site backup: where the bucket lives | Cloudflare R2 page, S3 endpoint | No |
| `BACKUP_S3_BUCKET` | Off-site backup: the bucket name | Type `slopchat-backups` | No |
| `BACKUP_S3_ACCESS_KEY_ID` | Off-site backup: the token's ID | Cloudflare R2, **Manage API Tokens** | No |
| `BACKUP_S3_SECRET_ACCESS_KEY` | Off-site backup: the token's secret | Cloudflare R2, **Manage API Tokens** (shown once) | No |
| `BACKUP_S3_REGION`, `BACKUP_S3_PREFIX` | Region (`auto`) and folder (`slopchat`) | Defaults are right for R2. Leave them. | No |

---

## Where this information came from

Prices and menu names were checked against these pages in November 2026. If something looks different,
trust the service's own page.

- Cloudflare: [Registrar](https://www.cloudflare.com/products/registrar/), [Email Routing](https://developers.cloudflare.com/email-routing/get-started/enable-email-routing/), [R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- Railway: [pricing](https://railway.com/pricing), [volumes](https://docs.railway.com/volumes), [variables](https://docs.railway.com/variables), [custom domains](https://docs.railway.com/networking/domains/working-with-domains)
- OpenAI: [production best practices](https://developers.openai.com/api/docs/guides/production-best-practices)
- Resend: [pricing](https://resend.com/pricing), [Cloudflare DNS guide](https://resend.com/docs/guides/dns/cloudflare), [API keys](https://www.resend.com/docs/create-an-api-key)
- Stripe: [Managed Payments](https://docs.stripe.com/payments/managed-payments), [eligibility](https://docs.stripe.com/payments/managed-payments/eligibility), [Australia page](https://stripe.com/au/managed-payments), [API keys](https://docs.stripe.com/keys)
- Google: [YouTube Data API getting started](https://developers.google.com/youtube/v3/getting-started)
- Monitoring: [UptimeRobot pricing](https://uptimerobot.com/pricing/), [Better Stack pricing](https://betterstack.com/pricing)
