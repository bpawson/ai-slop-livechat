# Privacy Policy

Last updated: 12 November 2026

{{owner}} runs AI Slop Livechat. Contact for privacy questions and requests: [{{support_email}}](mailto:{{support_email}}).

## What we collect

**Account holders (creators)**
- Email address (to sign you in with a one-time link; we never store passwords).
- Cookies, all our own, none for ads or tracking:
  - `slop_session` keeps you signed in for up to 30 days. Page scripts can't read it (HttpOnly).
  - `slop_in` holds only "1" while you're signed in, so the menu can say "Account" without asking our server. It
    goes when you sign out.
  - `slop_login` lasts 15 minutes after you ask for a sign-in link. It marks the browser that asked, so the link
    signs you straight in only there.
  - `slop_ref`: see Referrals below.
- What your browser keeps on your device (not sent to us): sound and motion on or off, the crowd and audience you
  picked, Make's work in progress (your last chat, its look and settings, and the video's analysis) so a reload
  doesn't lose it, the chat looks you save while signed out, and a few screen settings (keyboard shortcuts in
  Community, the owner panel's refresh). Clearing this site's data in your browser removes them.
- Usage records: jobs you run, video durations, minutes used and remaining, generation settings.
- Chat looks you save while signed in (up to 12): the name you give each one and its look settings (the look,
  colours, fonts, size and where the chat sits), so they're on any device you sign in on. Kept until you delete
  them or your account. The looks you save while signed out stay in your browser (above) until you choose to keep
  them on your account.
- Billing: {{payment_handlers}} your payment details; we store only your Stripe customer ID and your
  payment events (pack purchases, refunds). We never see your card number.
- Creator page (optional): handle, display name, bio, avatar URL/colour, posts you publish.
- Watch pages (optional): when you publish a chat as a public watch page we keep a copy of that chat (the
  messages, chatter names and colours, including the names of real viewers whose comments you used), the YouTube
  link you gave, the title and the look settings. Anyone with the link can see it.
- Referrals: your referral code, which accounts signed up with it, and the bonus minutes it earned. If you arrive
  through someone's referral link we set a first-party cookie (`slop_ref`, 30 days) holding only their code, and
  when you sign up we record who referred you so both of you can get bonus minutes after your first payment.
- Technical: IP address in short-lived server memory for rate limiting, and in access logs for up to 30 days.
- Free-tier abuse prevention: when you claim the free minutes we keep a one-way keyed hash of your normalised
  email address (so the same inbox can't claim them twice) and, for 8 days, a one-way hash of your network
  address (to cap free sign-ups per network). Neither can be turned back into your email or IP address.

**People who join the waitlist** (while new accounts are paused)
- Only the email address you enter (normalised to lower case) and when you joined. We use it once, to tell you
  when you can create an account. It is removed when you sign up, when you ask us, or after 12 months.

**Your video material**
- Still frames (small JPEGs) and audio extracted by your browser. The video file itself never leaves your device.
- A transcript and text description of the video ("analysis") and the generated chat files.
- Custom chat styles and instructions you write.

**Viewers who leave a comment on a creator page**
- Only the display name and message they type, the time, and which page/post it was for.
- **No account, no email address.** Their IP address is stored only as a one-way keyed hash (to stop spam),
  and even that hash is removed after 30 days.
- Your browser remembers the name you typed, on your device only, for next time.
- Please don't put personal information in a comment. The service is aimed at a general audience including
  young people, so we deliberately collect as little as possible.

**People who watch a watch page**
- No account and no cookies from us (unless they arrived through a referral link, see above). The player
  remembers its size in the browser, on the device only.
- The video is YouTube's embedded player in privacy-enhanced mode (youtube-nocookie.com); when they play it, YouTube/Google
  processes data under its own privacy policy (policies.google.com/privacy). Thumbnails come from i.ytimg.com.

**Bring your community: comments from Discord, YouTube, a paste or a webhook**

Creators can also bring comments in from other places. They all go into the same review queue as drop-page
comments, are checked by the same moderation, and are kept for the same time (see the table below).
- **Discord** (`/slop` command in a server the creator linked): the message text and the person's Discord
  display name or server nickname. Their Discord user ID is stored only as a one-way keyed hash, used to rate-limit
  and to let the creator block someone; we don't store their username, avatar or any other profile data. The
  `/slop` command and its reply tell the person that their message and display name may appear in the creator's
  videos with a ✅ badge. The ID of the Discord server that was linked is kept while it stays linked.
- **YouTube** (a creator imports the public comments on one of their own videos through the official YouTube
  API): the commenter's public display name and comment text. The commenter's channel ID and the comment ID are
  stored only as one-way keyed hashes (to skip comments already imported and to let the creator block someone).
  We don't store profile pictures, channel links or anything else. Our use of YouTube data is also subject to
  the YouTube Terms of Service and Google's Privacy Policy (policies.google.com/privacy).
- **Paste / CSV and webhook**: whatever name and message text the creator (or their own automation) sends us.
  Creators must only send comments they are allowed to use.

## How we use it

To provide the Service (analysis, chat generation, exports), to sign you in, to bill you, to prevent abuse
and fraud (rate limits, moderation, spend limits), to support you, and to meet legal obligations.
We do not sell personal information and we don't use your content to train AI models.

## Who we share it with (processors)

- **OpenAI** (USA): transcription, frame description, chat writing and content moderation. API data is not
  used to train OpenAI's models and may be kept by OpenAI for up to 30 days for abuse monitoring before deletion.
- {{payment_processors}}
- **Resend**: sending sign-in emails (and the service's own operational emails to its owner).
- **Google (YouTube embedded player)**: on public watch pages, the creator's video plays in YouTube's player.
- **Discord** and **Google (YouTube Data API)**: only when a creator uses those integrations: we answer Discord
  commands and fetch public YouTube comments; we don't send them your personal information.
- **Railway** (Railway Corporation, USA; servers in the USA): hosting the website, the database, its nightly
  backups and job files; **Cloudflare** (USA): DNS.{{offsite_backups}}

Some of these providers are outside {{country}} (USA, EU). We take reasonable steps to make sure they protect
your information {{overseas_safeguard}}.

Viewer comments that a creator approves and uses become part of that creator's video, which the creator
publishes; once published on third-party platforms we can't remove them from there, but the creator can stop
using them in future exports. If a creator publishes a watch page with a chat that contains them, the name and
message stay on that page until the creator unpublishes it (or asks us to remove it).

## How long we keep it

| Data | Kept for |
| --- | --- |
| Uploaded frames and audio | Deleted right after analysis; at most 24 hours if processing fails |
| Video analysis (transcript, descriptions) and generated chat files | 30 days, then deleted |
| YouTube chat replays you upload | With the job: 30 days |
| Comments imported from YouTube (Data API) | 30 days from import, whatever their status (YouTube API policy) |
| Published watch pages (their own copy of the chat, YouTube link, title, look) | until you unpublish the page or delete your account; not affected by the 30-day limit above |
| Referral code and referral records (which account referred which, rewards) | while the account exists; the records keep only account numbers after deletion (for billing) |
| Referral cookie (`slop_ref`, in your browser) | 30 days |
| Referral code remembered with a sign-in link | deleted when the link is used, at most a day |
| Viewer comments, rejected | 30 days after rejection |
| Viewer comments, used in a generation | 90 days after use |
| Viewer comments, pending or approved but unused | up to 90 days (pending) / 12 months (approved) |
| Viewer comment IP hash | 30 days |
| Discord / YouTube comments | same as viewer comments above; the hashed Discord user / YouTube channel ID is removed once the comment has been reviewed and is 30 days old |
| Hashes of imported YouTube comment IDs (to avoid importing the same comment twice) | 12 months |
| People a creator blocked (hashed ID only) | until the creator unblocks them or deletes their account |
| Discord server link, one-time link codes | while linked / codes expire after 10 minutes and are deleted within a day |
| Free-minutes email hash (abuse prevention) | indefinitely, also after account deletion, so the free tier can't be re-claimed |
| Free sign-up network hash | 8 days |
| Sign-in links | 15 minutes validity, records deleted within a day |
| Waitlist email address | until you sign up, ask us to remove it, or 12 months, whichever comes first |
| Database backups (everything in the database: accounts, ledger, comments, pages, waitlist) | nightly copies kept 7 days, weekly copies 4 weeks, then deleted; so deleted data can remain in a backup for up to 5 weeks |
| Sessions | up to 30 days |
| Account, usage ledger, billing records | while the account exists, and as required by tax law (generally 5-7 years for billing) |
| After you delete your account | content and email address deleted immediately (and from backups as they expire, at most 5 weeks); anonymised payment and usage records kept as tax law requires (generally 5-7 years) |

## Your rights

You can ask to access, correct or delete your personal information, or export your data, at [{{support_email}}](mailto:{{support_email}}).
You can also do the two most common requests yourself on your **Account** page:

- **Download my data** gives you a JSON file with everything we hold about your account: profile, sign-in
  sessions, minutes and usage history, job details and settings, custom styles, your creator page, posts and the
  viewer comments sent to you. It never contains passwords (there are none), sign-in tokens or internal hashes.
- **Delete my account** (you confirm by typing your email address) takes effect immediately: you are signed out
  everywhere, and we delete your job files, video analyses and chats, custom styles,
  creator page, posts, viewer comments, published watch pages, connected integrations (Discord link, webhook) and
  any waitlist entry. Unused minutes are forfeited. Copies in our database backups expire within 5 weeks. We keep,
  without your email address, only
  what billing and tax law require: payment and usage records (dates, minutes, amounts) and the Stripe customer
  reference. The free-minutes email hash described above is also kept, so the free minutes can't be claimed again
  with the same inbox. Your creator handle stays reserved for 90 days so nobody can impersonate you with it.

Viewers can ask for a comment to be removed by emailing [{{support_email}}](mailto:{{support_email}}) with the creator page, display name
and message text. If you're unhappy with our response you can complain to {{regulator}}, or, if you live
elsewhere, to the data protection authority where you live.

## Security

HTTPS everywhere, sign-in tokens stored only as hashes and valid once, HttpOnly session cookies, least
data collected, automatic deletion as above, and nightly database backups{{backup_security}}.

## Children

Accounts are for people 18 and over. Viewers of any age may leave a comment on a creator page; we don't ask
for or store their contact details, and we ask them not to share personal information.

## Changes

We'll post updates here with a new date and email account holders about material changes.
