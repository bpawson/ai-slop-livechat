# Feature inventory: AI Slop Livechat (for the rebuild)

Made 2026-11-08 by the inventory agent. Scope: every page under web/, the JS each page loads, slopchat/settings.py (engine settings) and the README status table (server features and CLI). Read from the code, not from memory. A row is one user-visible feature, control, setting, option, link, dialog, shortcut or query flag. "unclear" means the code did not make it clear.

Legend: `Make: yes/no` on engine settings says whether the web Make page has a control for that setting.

## Totals

**Overall: 783 features** across 18 sections.

| page | features |
|---|---:|
| Home (web/index.html) | 77 |
| Pricing (web/pricing.html) | 16 |
| Help center (web/help/index.html) | 28 |
| Technical setup (web/help/technical/) | 22 |
| Easy setup wizard (web/start/) | 42 |
| Make (web/app.html) | 220 |
| Community dashboard (web/dashboard.html) | 77 |
| Account (web/account/) | 31 |
| Drop page (web/c/) | 19 |
| Watch page (web/w/) | 26 |
| Owner admin (web/admin.html) | 16 |
| Shared header, footer and chrome (web/js/ui.js, palette.js, header-nav.js, a11y.js, toast.js, dialog.js, tooltip.js) | 71 |
| Sign in (web/login.html) | 8 |
| Error page (web/404.html) | 6 |
| Small pages and redirects (web/docs/, web/how-it-works.html, web/legal/, web/styleguide.html) | 6 |
| Engine settings (slopchat/settings.py) | 85 |
| Server features (README status table, server/app/) | 22 |
| CLI (python3 -m slopchat, README.md) | 11 |
| **All** | **783** |

Notes:
- Dev-only test hooks (window.__ws, __lastExport, __watch) are listed for completeness; they are not user features.
- A few items point at server code, since web/ does not hold them. The rows say so.
- Line numbers are the first lines the feature was found on. Where a function is cited as a range, the range is its span.

## Home (web/index.html)

| feature | what it does | file:line |
|---|---|---|
| Skip to content link | Jumps keyboard focus past the header to main | web/index.html:1271 |
| Logo home link | Returns to the home page | web/index.html:1276 |
| Features dropdown (nav) | Opens six feature links: crowds, looks, exports, real viewers, Discord and YouTube, chat editor | web/index.html:1277 |
| Search button (Ctrl+K) | Opens the command palette search | web/index.html:1279 |
| Sign in link | Goes to the sign-in page | web/index.html:1281 |
| Try it free (header) | Opens Make in demo mode with the sample clip | web/index.html:1282 |
| Mobile menu button | Opens or closes the mobile navigation | web/index.html:1284 |
| Hero CTA: Try it free | Opens Make in demo mode with the sample clip | web/index.html:1302 |
| Hero CTA: Sign up free | Goes to Easy setup (/start/) | web/index.html:1303 |
| "Always labelled AI" list link | Jumps to the labelling section | web/index.html:1308 |
| Hero play / pause button | Plays or pauses the sample clip; label switches Play and Pause | web/index.html:1318 (JS 2093-2107) |
| Deck tab: Crowd | Shows the crowd panel under the hero player | web/index.html:1329 |
| Deck tab: Look | Shows the look panel under the hero player | web/index.html:1330 |
| Deck tab: Export | Shows the export panel under the hero player | web/index.html:1331 |
| Deck tabs arrow-key navigation | Moves between the three deck tabs with arrow keys | web/index.html:1970-1971 (JS) |
| Chat speed slider (cDensity) | Sets the demo chat's message rate, 20-100% | web/index.html:1347 |
| Width slider (cWidth) | Sets the demo chat panel width, 20-45% | web/index.html:1348 |
| Text slider (cFont) | Sets the demo chat text size, 1.0-2.2 times | web/index.html:1349 |
| Background slider (cBg) | Sets the demo chat panel background opacity, 0-95% | web/index.html:1350 |
| Side: Left / Right | Places the demo chat panel on the left or right | web/index.html:1352 |
| Animation: On / Off | Turns the demo chat's scroll animation on or off | web/index.html:1354 |
| Export chips: MP4, Green screen, Shorts, Watch page, chat.json | Selects which export format the export panel describes | web/index.html:1360-1364 |
| "What's in this clip?" disclosure | Expands a description of the sample clip | web/index.html:1374-1375 |
| "Every click, in order" link | Goes to the first-chat help article | web/index.html:1392 |
| Sign-in help link (note) | Goes to the magic-link help article | web/index.html:1403 |
| "What leaves your computer" link | Jumps to the privacy section | web/index.html:1417 |
| "Try the crowds" link | Jumps to the crowd deck tab | web/index.html:1427 |
| "Every format, by plan" link | Jumps to the export deck tab | web/index.html:1441 |
| Open Make with the sample (tour) | Opens Make with the sample clip and starts the tour (?tour=1) | web/index.html:1445 |
| Timing chart disclosure | Expands the five-minute chat timing chart | web/index.html:1508-1509 |
| Story chips (per theme) | Picks a theme on the story chart; hover or focus also picks it | web/js/home-story.js:131-133 |
| Reset demo button | Clears the real-viewers demo back to its starting state | web/index.html:1551 (JS web/js/home-realviewers.js:426) |
| Comment name field | Types the viewer name shown in chat (22 characters max) | web/index.html:1570 |
| Comment message box | Types the comment (180 characters max, live count) | web/index.html:1572 |
| Send comment button | Submits the demo comment for review | web/index.html:1573 (JS home-realviewers.js:119) |
| Review it in the queue button | Jumps to the review queue after sending | web/index.html:1580 (JS home-realviewers.js:155) |
| Send another button | Clears the form to send another comment | web/index.html:1581 (JS home-realviewers.js:152) |
| Queue rows | Shows demo comments from each source in the queue | web/index.html:1592-1594 |
| Show-in-chat log rows | Jumps the demo chat to a logged comment | web/index.html:1613 (JS home-realviewers.js:363) |
| Source: Drop page checkbox | Turns the drop page source on in the demo | web/index.html:1625 |
| Source: Paste or CSV checkbox | Turns the paste or CSV source on in the demo | web/index.html:1627 |
| Source: Premiere chat replay checkbox | Turns the Premiere chat replay source on in the demo | web/index.html:1629 |
| Source: Discord /slop checkbox | Turns the Discord source on in the demo | web/index.html:1631 |
| Source: YouTube comments checkbox | Turns the YouTube comments source on in the demo | web/index.html:1633 |
| Source: Webhook checkbox | Turns the webhook source on in the demo | web/index.html:1635 |
| Source set-up links (six) | Opens the matching technical setup section | web/index.html:1626, 1628, 1630, 1632, 1634, 1636 |
| Plan radios: Free / Creator / Pro | Picks the plan the demo pretends you are on (roving arrow keys) | web/index.html:1641-1643 (JS home-realviewers.js:412-426) |
| Always-on checkbox (locked) | Shows the always-on source; cannot be unticked | web/index.html:1649 |
| Labelling in full link | Goes to the AI labelling help article | web/index.html:1682 |
| See every plan link | Goes to the pricing page | web/index.html:1696 |
| Video length slider (costLen) | Sets the video length, 1-180 minutes, for the cost estimate | web/index.html:1710 |
| Cost segments 0-4 | Picks how many restyles the cost estimate includes | web/index.html:1712 |
| Top up 150 min note | Shows the top-up offer and its price | web/index.html:1723 |
| FAQ: Is this allowed on YouTube? | Expands the YouTube rules answer | web/index.html:1735 |
| FAQ: Does my video get uploaded? | Expands the upload answer | web/index.html:1736 |
| FAQ: What videos does it work on? | Expands the supported videos answer | web/index.html:1737 |
| FAQ: Can I write my own crowd? | Expands the custom crowd answer | web/index.html:1738 |
| FAQ: Do you have a referral program? | Expands the referral answer | web/index.html:1739 |
| FAQ: Which browser do I need? | Expands the browser answer | web/index.html:1740 |
| Final CTA: Try it free | Opens Make in demo mode with the sample clip | web/index.html:1757 |
| Final CTA: Sign up free | Goes to Easy setup (/start/) | web/index.html:1758 |
| Footer: Product links | Links to pricing, easy setup and the demo | web/index.html:1769 |
| Footer: Help links | Links to the help center, technical setup and contact | web/index.html:1770 |
| Footer: Legal links | Links to terms, privacy and refunds | web/index.html:1771 |
| Old-anchor redirects (inline script) | Maps old #anchors (for example #crowd, #export) to the new sections or tabs | web/index.html:1775-1803 |
| Audience dial (range) | Sets the chat audience size; the room and the stops update | web/js/home-audience.js:126 |
| Audience stops | Jumps the audience dial to a stop (click) | web/js/home-audience.js:127 |
| Audience room click | Cycles the audience dial through its three stops | web/js/home-audience.js:128 |
| Say-it form and input | Types a line that chat answers on the page | web/js/home-say.js:357-358 |
| Say picks | Sends one of the suggested lines to chat | web/js/home-say.js:359 |
| Burst replay button | Replays the chat burst | web/js/home-say.js:360 |
| Look gallery tiles | Picks one of the chat looks to preview; arrow keys move between tiles | web/js/look-gallery.js:58, 76 |
| Rail and stack scroll | Scrolls the four step cards; the rail button jumps to a step | web/js/home-scroll.js:290 |
| Hover lean on buttons | Tilts the field scene toward a hovered primary button (decorative) | web/js/home-field.js:285-286 |
| Pointer lean on the field | Moves the field scene with the pointer (decorative) | web/js/home-field.js:275-281 |
| Crowd edge colour sync | Recolours the section edge to the crowd picked in another tab | web/js/edges.js:222 |
| Menu toggle and dropdown | Opens the nav menu and the Features dropdown; Escape closes them | web/js/header-nav.js:24-34, 60-78 |

## Pricing (web/pricing.html)

| feature | what it does | file:line |
|---|---|---|
| Checkout-cancelled notice | Says "Checkout cancelled. Nothing was charged." after a cancel | web/js/pricing.js:49 |
| Plan CTA: Start free / Open the app | Free plan: opens Make if signed in, otherwise Easy setup | web/js/pricing.js:57 |
| Plan CTA: Your plan / manage | Current plan: opens the billing portal | web/js/pricing.js:58 |
| Plan CTA: Switch to plan | Paid user on another plan: opens the billing portal | web/js/pricing.js:59 |
| Plan CTA: Get plan | Buys Creator or Pro through checkout | web/js/pricing.js:60 |
| Most creators ribbon | Labels the featured plan | web/js/pricing.js:64 |
| Top-up: Buy N min | Buys a one-time minute pack (subscribers) | web/js/pricing.js:79 |
| Top-up locked badge | Shows "Subscribers only" when a top-up is not allowed | web/js/pricing.js:80 |
| Full comparison table | Shows every plan limit side by side; screen-reader Included or Not included text | web/js/pricing.js:84-106 |
| Comparison table scroll region | Lets keyboard users scroll the table on phones | web/pricing.html:111 |
| Compare on hash | Opens the comparison when the URL has #compare | web/js/pricing.js:106 |
| Minutes explainer | Explains how minutes reset, roll over and refund | web/pricing.html:120-126 |
| Help link on minutes | Links to the minutes help article | web/pricing.html:120 |
| Refund policy link | Links to the refund policy for money back | web/pricing.html:126 |
| Buy after sign-in (?buy=) | Starts checkout after sign-in when the URL has ?buy=creator or pro | web/js/pricing.js:111-112 |
| Price query (?price=) | Passes a price choice into checkout (unclear: value not read further) | web/js/pricing.js:50 |

## Help center (web/help/index.html)

| feature | what it does | file:line |
|---|---|---|
| Help search box | Filters the articles as you type (250 ms delay) | web/help/index.html:44 ; web/js/help.js:148 |
| Help search form (Enter) | Runs the search and focuses the first match | web/js/help.js:150-154 |
| Escape clears search | Clears the search box and shows everything again | web/js/help.js:149 |
| Search result count | Says how many articles match | web/help/index.html:46 |
| Search query (?q=) | Opens the help center with a search already run | web/js/help.js:216-217 |
| Category tile: Getting started | Jumps to the getting started section | web/help/index.html:57-75 |
| Category tile: Crowds and chat settings | Jumps to the crowds section | web/help/index.html:57-75 |
| Category tile: Signing in | Jumps to the sign-in section | web/help/index.html:57-75 |
| Category tile: Minutes and billing | Jumps to the minutes section | web/help/index.html:57-75 |
| Category tile: Exports and editors | Jumps to the exports section | web/help/index.html:57-75 |
| Category tile: Editor, Shorts and watch pages | Jumps to the workspace tools section | web/help/index.html:57-75 |
| Category tile: Overlay placement | Jumps to the placement section | web/help/index.html:57-75 |
| Category tile: Real viewers | Jumps to the real viewers section | web/help/index.html:57-75 |
| Category tile: Integrations | Jumps to the integrations section | web/help/index.html:57-75 |
| Category tile: Troubleshooting | Jumps to the troubleshooting section | web/help/index.html:57-75 |
| Category tile: Privacy and data | Jumps to the privacy section | web/help/index.html:57-75 |
| Category tile: Technical setup | Goes to the technical setup page | web/help/index.html:57-75 |
| Category tile: Contact | Jumps to the contact section | web/help/index.html:57-75 |
| Contact us link (top) | Jumps to the contact section | web/help/index.html:50 |
| Article disclosures (60 articles) | Each question expands to its answer; deep links open them | web/help/index.html:80-476 |
| Article: Copy link | Copies a link to this article to the clipboard | web/js/help.js:188-190 |
| Article: Did this answer it? Yes | Shows a thank-you message | web/js/help.js:201-204 |
| Article: Did this answer it? No | Shows a message and a Contact us link | web/js/help.js:205-210 |
| Deep link (#article-id) | Opens and focuses the article named in the URL hash | web/js/help.js:159-176 |
| Technical-setup matches list | Lists matching technical setup sections in search results | web/help/index.html:484-486 (JS) |
| No-results message | Shows "nothing matches" with a Contact us link | web/help/index.html:489-493 |
| Contact card (open by default) | Shows how to reach a human | web/help/index.html:475-481 |
| Command palette Help articles | Search entries for each article and section (Ctrl+K) | web/js/palette.js:96-102 |

## Technical setup (web/help/technical/)

| feature | what it does | file:line |
|---|---|---|
| Technical search box | Hides sections that do not contain every word typed | web/help/technical/index.html:43, web/help/technical/technical.js:46-65 |
| Technical search form (Enter) | Runs the filter and focuses the first matching section | web/help/technical/technical.js:61-63 |
| Search result count | Says how many sections match | web/help/technical/index.html:45 |
| Search query (?q=) | Opens with a filter already applied | web/help/technical/technical.js:65-66 |
| Code block copy buttons | Copies each code example to the clipboard | web/help/technical/technical.js:9-16 |
| Code block keyboard focus | Makes long code blocks focusable and named for keyboards | web/help/technical/technical.js:11-14 |
| Wide table scroll region | Makes wide tables scrollable by keyboard | web/help/technical/technical.js:19-24 |
| On-this-page links (13) | Jump to each technical section | web/help/technical/index.html:53-65 |
| How it all fits (data flow) | Diagram of what the browser, server and OpenAI each do | web/help/technical/index.html:71-120 |
| Discord section | Install, link codes, commands and troubleshooting for /slop | web/help/technical/index.html:121-176 |
| YouTube comment import section | How to import public comments from a video | web/help/technical/index.html:177-201 |
| Webhook API section | Request, response, and no-code tool examples | web/help/technical/index.html:202-243 |
| Paste and CSV section | Accepted line and CSV formats | web/help/technical/index.html:244-257 |
| Premiere chat replay section | yt-dlp command and replay rules | web/help/technical/index.html:258-271 |
| Chat settings section | Table of chat settings, audiences, moments and safety levels | web/help/technical/index.html:272-372 |
| chat.json format section | Fields in chat.json and its plan | web/help/technical/index.html:373-439 |
| Overlay settings section | Overlay keys and sizes | web/help/technical/index.html:440-491 |
| Green-screen keying section | How to key the green-screen export | web/help/technical/index.html:492-498 |
| Python CLI section | Commands, flags and examples | web/help/technical/index.html:499-528 |
| Plan limits section | Per-plan limits table | web/help/technical/index.html:529-534 |
| Privacy and data flow section | What leaves the browser and what the server keeps | web/help/technical/index.html:535-556 |
| Empty-search message | Says nothing matches and links to Help | web/help/technical/index.html:557 |

## Easy setup wizard (web/start/)

| feature | what it does | file:line |
|---|---|---|
| Setup JavaScript notice | Says setup needs JavaScript and links the technical setup and Community | web/start/index.html:32 |
| Step rail links (7 steps) | Jumps to Sign in, What you make, Your channel, Your community, Bio link, First chat, Done | web/js/start.js:16-24, 144-150 |
| Technical setup link (rail) | Opens the full technical setup page | web/js/start.js:138 |
| Back button | Goes to the previous step | web/js/start.js:187 |
| Skip button | Skips the current step; it stays in the list to do later | web/js/start.js:190-191 |
| Continue button | Saves the step and moves on | web/js/start.js:196-210 |
| Sign in or sign up button | Opens the sign-in form on the account step | web/js/start.js:220 |
| Sign-in form | Email sign-in link for the account step (shared form) | web/js/ui.js:430-545 |
| Content preset radios (what you make) | Picks the content preset for the first chat | web/js/start.js:268-275 |
| Change channel button | Edits the channel choice from the summary | web/js/start.js:299 |
| Drop page switch (role=switch) | Opens or closes the drop page for comments | web/js/start.js:312-316 |
| Add to Discord button | Starts the Discord app install (creator and Pro) | web/js/start.js:325 |
| Link with a code (Discord) | Opens Community to link Discord with a code | web/js/start.js:326 |
| Paste or CSV Open link | Opens the paste or CSV import in Community | web/js/start.js:330 |
| Webhook Open link (Creator and Pro) | Opens the webhook setup in Community | web/js/start.js:331 |
| Plan lock notice | Says which integrations need Creator or Pro, with See plans | web/js/start.js:335 |
| Open drop page button | Creates the drop page and goes to the bio link step | web/js/start.js:348 |
| Choose a different name button | Returns to the channel step to pick another name | web/js/start.js:349 |
| Drop page link field (read-only) | Shows your drop page link; selects all on focus | web/js/start.js:354 |
| Open your page link | Opens your drop page in a new tab | web/js/start.js:366 |
| Save QR button | Downloads the drop page QR code as a PNG | web/js/start.js:370, 510 |
| First chat card (preset) | Opens Make with the chosen preset and sample or own video | web/js/start.js:383 |
| Use my own video instead link | Opens Make with your own video (sign-in needed) | web/js/start.js:391-392 |
| Sign in to use your own video link | Signs in before using your own video | web/js/start.js:392 |
| Channel search form (YouTube link or @handle) | Looks up your channel from a link or handle | web/js/start.js:564-572 |
| Find my channel button | Submits the channel lookup | web/js/start.js:565 |
| Type it in by hand link | Switches to typing the channel name manually | web/js/start.js:585 |
| Look up my channel instead link | Returns to the channel lookup | web/js/start.js:600 |
| Not you? button | Discards the found channel and asks again | web/js/start.js:596 |
| Display name field | Sets the display name for the drop page (40 characters) | web/js/start.js:531, 598 |
| Your page handle field | Sets the drop page handle; alternatives shown as buttons | web/js/start.js:529-556 |
| Handle alternative buttons | Picks a suggested handle | web/js/start.js:550 |
| Import comments from your latest video button | Imports public comments from the latest YouTube video | web/js/start.js:630-631 |
| Teaser form: What's your next video? | Posts a teaser for viewers to predict | web/js/start.js:474-480 |
| Post it button | Submits the teaser | web/js/start.js:477 |
| Do it now links (open steps) | Goes straight to each unfinished step | web/js/start.js:401-407 |
| Next-step cards | Links to the next suggested Community or Make pages | web/js/start.js:423 |
| Discord result notice (?discord=) | Shows the result of the Discord install | web/js/start.js:645-647 |
| Setup step deep links (#step) | Opens the step named in the URL hash; back and forward work | web/js/start.js:667-668 |
| Command palette setup steps | Lists each setup step under Go to (Ctrl+K) | web/js/start.js:669 |
| Setup nudge (Make and Community) | Shows a dismissible "Finish setup" strip linking back here | web/js/onboarding.js:153-196 |
| Setup progress saved per account | Remembers finished and skipped steps on the server | web/js/start.js:103 |

## Make (web/app.html)

| feature | what it does | file:line |
|---|---|---|
| Sign-in gate (signed out) | Shows the sign-in form, Easy setup and the demo instead of Make | web/js/app.js:81-119 (boot) |
| Loading message | Shows "Loading" while the account is checked | web/app.html:18 |
| Paused-jobs notice | Says new jobs are paused for a moment; previews still work | web/app.html:32 |
| Setup nudge strip | Shows a dismissible Finish setup strip | web/app.html:27 (JS web/js/onboarding.js:153-196) |
| Show me around tour offer | Offers the 6-step tour once: Show me around, or Skip | web/app.html:30 (JS web/js/make-tour.js:276-285) |
| Flow bar: 1 Pick your video | Jumps to the file picker or the file details | web/js/onboarding.js:96 ; web/js/app.js:1055-1064 (wireFlow) |
| Flow bar: 2 Crowd and look | Jumps to the Style tab | web/js/onboarding.js:97 ; web/js/app.js:1055-1064 |
| Flow bar: 3 Make the chat | Jumps to the Make the chat panel | web/js/onboarding.js:98 ; web/js/app.js:1055-1064 |
| Flow bar: 4 Edit and export | Jumps to Edit or Export | web/js/onboarding.js:99 ; web/js/app.js:1055-1064 |
| Empty stage: Pick the video button | Opens the file picker | web/js/onboarding.js:110 |
| Empty stage: Try the sample clip button | Loads the bundled 45-second sample clip with a fixture chat | web/js/onboarding.js:111 |
| Empty stage: Take the tour button | Starts the 6-step tour | web/js/app.js:131-132 |
| Empty stage: Easy setup link | Shown to new accounts that never opened setup | web/js/app.js:141-147 (setupNudge) |
| Drag and drop a video | Drops a video file anywhere on the page to load it | web/js/app.js:454-460 |
| File input (video picker) | Picks a video: MP4, MOV, MKV or WebM | web/app.html:39 |
| Video player | Plays your video with the chat overlay drawn on it | web/app.html:41-44 |
| Player native controls | Plays, pauses, seeks and sets volume on the video | web/app.html:41 |
| Sample tag | Says "Sample chat" until you make your own | web/app.html:44 |
| Chat note under player | Says your chat appears here after you press Make the chat | web/app.html:46 |
| Timeline strip (canvas slider) | Click or drag to seek; shows chat per moment and real comments | web/app.html:56 (JS web/js/app.js:589-592) |
| Timeline keys (arrows, Home, End) | Moves the playhead from the keyboard | web/js/app.js:592-603 |
| Timeline story chips | Jumps to a story beat (bit) on the timeline | web/js/make-timeline.js:65-67 |
| Timeline legend | Explains chat per moment, real comments, pins and best bit | web/app.html:60 |
| Change video button | Opens the file picker to swap the video | web/app.html:64 (JS web/js/app.js:447) |
| Shortcuts button (?) | Opens the keyboard shortcuts dialog | web/app.html:65 (JS web/js/app.js:604) |
| Tour button | Replays the 6-step tour | web/app.html:66 (JS web/js/app.js:130) |
| Make the chat button | Uploads the video and makes the chat (uses minutes) | web/js/app.js:1365 (runNew 1433-1543) |
| Cancel upload button | Cancels the upload before it finishes; nothing is charged | web/js/app.js:1345 |
| Restyle as [crowd] button | Writes a new version with the picked crowd; included or paid | web/js/app.js:1385 (restyle 1630-1647) |
| Publish button (watch page) | Opens the publish dialog for the current version | web/js/app.js:1388 (openPublish 1181-1188) |
| New video button | Starts over with another video | web/js/app.js:1389 |
| Versions chips (#n crowd) | Switches to an earlier or newer version of the chat | web/js/app.js:1415 |
| Versions note | Shows restyles left or the cost of an extra restyle | web/js/app.js:1404-1424 (renderGens) |
| Pipeline message (live progress) | Shows upload progress, time left and what the server is doing | web/js/app.js:1677-1685 (live) |
| Watch it think steps | Shows the six steps of a run as they happen (display only) | web/js/make-think.js:1-15 |
| Chat-ready box: Watch it | Plays the chat from the start | web/js/app.js:1214-1241 (showSuccess) |
| Chat-ready box: Edit lines | Opens the Edit tab | web/js/app.js:1214-1241 (showSuccess) |
| Chat-ready box: Another crowd | Opens the Style tab | web/js/app.js:1214-1241 (showSuccess) |
| Chat-ready box: Make Shorts | Opens the Shorts tab | web/js/app.js:1214-1241 (showSuccess) |
| Chat-ready box: Export | Opens the Export tab | web/js/app.js:1214-1241 (showSuccess) |
| Chat-ready box: close | Hides the chat-ready box | web/js/app.js:1214-1241 (showSuccess) |
| Live start (best bit) | Starts playback at the best moment after the first chat is made | web/js/make-live.js:50-64 |
| Live Play button | Starts playback if the browser blocked autoplay | web/js/make-live.js:51 |
| Live From the start button | Restarts the chat from 0:00 | web/js/make-live.js:54 |
| Best-bit star marker | Marks the best moment on the timeline | web/js/app.js:1202-1213 (startLive) |
| Cast sheet: regulars cards | Shows the cast; click one to jump to their moment | web/js/make-regulars.js:40-41 |
| Meet your regulars (deal) | Deals the cast cards once when the chat is ready | web/js/app.js:1189-1201 (renderCast, deal) |
| Pipeline Make action errors | Shows an error with Try again, Get more minutes, Dismiss, Help | web/js/app.js:1648-1665 |
| Get more minutes link | Goes to Account plan and minutes | web/js/app.js:1336-1393 (renderPipelineInner) |
| Quick actions bar (small screens) | Pins the main action and Export to the bottom on phones | web/app.html:253 (JS web/js/app.js:1304-1314) |
| Tabs: Style | Opens the crowd and content presets | web/app.html:90 |
| Tabs: Chat | Opens the room, chat settings and analysis | web/app.html:91 |
| Tabs: Look | Opens the chat look and placement | web/app.html:92 |
| Tabs: Real | Opens real viewer comments and the replay file | web/app.html:93 |
| Tabs: Edit | Opens the chat editor | web/app.html:94 |
| Tabs: Shorts | Opens the Shorts panel | web/app.html:95 |
| Tabs: Export | Opens the export panel | web/app.html:96 |
| Tabs keyboard | Arrow keys move between tabs (initTabs) | web/js/app.js:99 (initTabs in web/js/ui.js) |
| What are you making? presets (cards) | Applies a content preset: context, chat spot, crowd and look; undoable | web/app.html:103 (JS web/js/app.js:1007-1038) |
| Preset undo bar | Undoes the last content preset | web/app.html:104 (JS web/js/app.js:1039-1053) |
| Who's in chat? crowd grid (radio) | Picks the crowd; eight preset crowds plus custom ones | web/app.html:106 (JS web/js/app.js:224-257) |
| Crowd info tip | Explains that you can restyle a video with another crowd later | web/app.html:105 |
| Custom styles grid | Lists your custom crowds; pick one to use it | web/app.html:108 (JS web/js/app.js:224-257) |
| Edit custom crowd button (per crowd) | Opens the custom style dialog for that crowd | web/js/app.js:249 |
| New custom style button | Opens the dialog to write a new crowd (Creator and Pro) | web/js/app.js:254 |
| Custom style dialog: Name | Names the custom crowd (40 characters, required) | web/app.html:261 |
| Custom style dialog: Panel sub-label | Sets the sub-label shown on the panel (required) | web/app.html:262 |
| Custom style dialog: Based on | Picks the preset crowd this one starts from | web/app.html:265 |
| Custom style dialog: Accent colour | Sets the accent colour of the crowd | web/app.html:266 |
| Custom style dialog: Voice | Describes how the crowd talks, 10-800 characters (required) | web/app.html:268 |
| Custom style dialog: Rules | Adds up to eight rules, one per line | web/app.html:269 |
| Custom style dialog: Filler messages | Adds comma-separated filler lines (lol, W) | web/app.html:270 |
| Custom style dialog: Delete | Deletes the custom crowd (edit only) | web/app.html:273 (JS web/js/app.js:296) |
| Custom style dialog: Cancel and Save, close X | Closes without saving, or saves the crowd | web/app.html:257-273 (JS web/js/app.js:276-290) |
| Room: Audience (5 radios) | Sets audience size: Tiny, Small, Medium, Big or Huge | web/js/app.js:795 (wireRoom 788-860) |
| Room: Regulars slider | Sets how tight the regulars are, 0-100% | web/js/app.js:801 |
| Room: Humour slider | Sets how many lines try to be funny, 0-100% | web/js/app.js:803 |
| Room: Line length slider | Sets how long chat lines are, 0-100% | web/js/app.js:806 |
| Room from line and Reset | Shows the crowd the room started from; Reset returns to it | web/app.html:117 ; web/js/app.js:770-778 (resetRoom); 861-894 (syncRoom) |
| See the room preview | Shows a sample of the room before you restyle | web/js/make-room.js:1-97 (display; roomPreview in web/js/app.js:857) |
| Advanced disclosure | Expands helpfulness, language, safety, names and chat moments | web/app.html:119-121 |
| Helpfulness slider | Sets how often chat gives real tips, 0-100% | web/js/app.js:811 |
| Language select | Picks the chat language (auto or 18 languages) | web/js/app.js:814 |
| Safety radios: Standard, Strict | Picks the safety filter level for the chat | web/js/app.js:819 |
| Who chat can name (Anyone, Only you) | Keeps other people's names out of the chat when set to Only you | web/js/app.js:826 |
| Running jokes and lore toggle | Turns running jokes, lore and copypasta on or off (callbacks) | web/js/app.js:836 |
| Regulars with storylines toggle | Turns regular storylines, bets and rivalries on or off (arcs) | web/js/app.js:836 |
| Chat moments: All on / All off | Turns every chat moment type on or off | web/js/app.js:842-843 |
| Chat moments checkboxes (16 types) | Turns one moment type on or off (first, latecomers, leavers, questions, polls, backseat, settings, clips, emotes, agree, copypasta, threads, mod) | web/js/app.js:689-697, 845 |
| Room cost line and Restyle button | Says what a change costs on an analysed video; restyles it | web/app.html:123 ; web/js/app.js:895-906 (renderRoomCost) |
| Spam waves checkbox | Turns emote spam waves on big moments on or off | web/app.html:126 (JS web/js/app.js:668-669) |
| Chat speed slider (density) | Sets AI message rate, 0.2-3.0 times | web/js/app.js:656-661 (defs) |
| Filler slider | Sets filler message rate (lol, W, emotes), 0-3 times | web/js/app.js:656-661 |
| Reaction delay slider | Sets how long chatters wait before typing, 0-10 s | web/js/app.js:656-661 |
| Typing speed slider | Sets typing speed, 2-20 characters per second | web/js/app.js:656-661 |
| Stream delay slider | Adds lag like a real stream, 0-10 s | web/js/app.js:656-661 |
| What chat calls you (streamer) | Sets the name chat uses for you; blank means "bro" | web/app.html:128 (JS web/js/app.js:856) |
| Your pronouns select | Sets pronouns chat may use; blank avoids gendered words | web/app.html:130 |
| Extra instructions textarea | Adds free-text instructions for the chat writer (300 characters) | web/app.html:131 |
| Frame interval slider | Sets seconds between sampled frames, 3-10 s (locked after analysis) | web/js/app.js:670 |
| What is the video? field | Describes the video for the AI (120 characters, locked after analysis) | web/app.html:133 |
| Reset chat settings button | Returns the chat settings to the crowd's room, with Undo | web/app.html:135 (JS web/js/app.js:672-688) |
| Analysis locked badge | Shows analysis settings are fixed for this video | web/app.html:132 |
| Look: chat look gallery (8 skins) | Picks one of eight looks: replay, purple, bubbles, floating, daylight, terminal, arcade, comic | web/app.html:142 (JS web/js/app.js:981-1006 (wireSkins)) |
| Customise this look (disclosure) | Opens font, colour, animation and option controls | web/app.html:143-144 |
| Font select | Picks the chat font: Noto, Inter, Nunito, JetBrains Mono, Press Start 2P, Bangers | web/app.html:147 (JS web/js/app.js:996) |
| Name colours select | Sets name colours: by role, a colour per chatter, or one colour | web/app.html:149 (JS web/js/app.js:1000) |
| Name colour picker | Picks the single name colour (shown when One colour is set) | web/app.html:150 (JS web/js/app.js:999) |
| Text colour picker | Picks the chat text colour | web/app.html:151 (JS web/js/app.js:997) |
| Panel colour picker | Picks the panel background colour | web/app.html:152 (JS web/js/app.js:998) |
| Animation select | Sets the animation: smooth scroll, fade in or none | web/app.html:154 (JS web/js/app.js:1001) |
| Look style sliders (text size, line spacing, corner radius, outline, bubble opacity) | Sets font size, line spacing, corner radius, text outline and bubble opacity | web/js/app.js:915-954 (wireOverlay) |
| Message bubbles checkbox | Puts every message in its own pill | web/app.html:158 (JS web/js/app.js:1003) |
| name: message checkbox | Shows names as "name: message" | web/app.html:159 |
| Timestamps checkbox | Shows a time before each message | web/app.html:160 |
| Badges checkbox | Shows role badges next to names | web/app.html:161 |
| Fade old lines checkbox | Fades the oldest lines out at the top | web/app.html:162 |
| Placement presets (buttons) | Moves the panel to a placement preset; Undo | web/app.html:166 (JS web/js/app.js:947-951) |
| Side: Left / Right radios | Moves the panel to the left or right side | web/app.html:169 (JS web/js/app.js:937) |
| Placement sliders: Width, Top edge, Bottom edge, Edge margin, Text size, Panel opacity | Sizes and places the panel; values are fractions of the video | web/js/app.js:917-926 |
| Animation speed slider | Sets animation speed, 0-600 ms | web/js/app.js:927 |
| Avatars checkbox | Shows or hides chatter avatars | web/app.html:171 (JS web/js/app.js:939) |
| Animate checkbox (hidden) | Turns animation on or off; kept for the sync | web/app.html:172 (JS web/js/app.js:940) |
| Sub-label field | Sets the sub-label under the title (40 characters); empty uses the crowd name | web/app.html:176 (JS web/js/app.js:941) |
| AI SLOP LIVECHAT label (always shown) | Shows the AI label on every overlay; not removable | web/app.html:175 |
| Reset overlay button | Returns the look and placement to the default, with Undo | web/app.html:177 (JS web/js/app.js:942-946) |
| Real: source "All approved, not used yet" | Weaves approved, unused viewer comments into the chat | web/app.html:189 (JS web/js/app.js:1243-1246) |
| Real: source "From one post" | Weaves approved comments from one of your posts into the chat | web/app.html:190 |
| Real: source "None" | Uses no real viewer comments: pure AI chat | web/app.html:191 |
| Real post select | Picks which post's comments to use (shown for From one post) | web/app.html:194 (JS web/js/app.js:1246) |
| Review pending comments link | Goes to Community comments to approve or reject | web/app.html:195 |
| Replay file help | Explains how to get the YouTube live chat replay file | web/app.html:198 |
| Replay file picker (.json) | Loads a Premiere or YouTube live chat replay file (20 MB max) | web/app.html:201 (JS web/js/app.js:1247-1256) |
| Replay offset (seconds) | Shifts the replay in time, in seconds (step 0.5) | web/app.html:203 |
| Remove file button | Removes the replay file | web/app.html:204 (JS web/js/app.js:1257) |
| Chat editor: search | Finds a message or chatter (60 characters) | web/js/chat-editor.js:273-275 |
| Chat editor: Found counter | Shows how many messages match the search | web/js/chat-editor.js:307 |
| Chat editor: Follow video checkbox | Keeps the list scrolled to the playhead | web/js/chat-editor.js:277 |
| Chat editor: Undo | Undoes the last edit (Ctrl+Z) | web/js/chat-editor.js:268 |
| Chat editor: Redo | Redoes the last undone edit (Ctrl+Shift+Z or Ctrl+Y) | web/js/chat-editor.js:269 |
| Chat editor: Save edits | Saves the edits as a new version (Ctrl+S) | web/js/chat-editor.js:270, 430-432 |
| Chat editor: Autosave checkbox | Saves your edits a few seconds after you stop typing | web/js/chat-editor.js:271-272 |
| Chat editor: Retry (save error) | Tries the save again after a failure | web/js/chat-editor.js:427 |
| Chat editor: Keyboard tips | Lists the list keys: arrows, Enter, Delete, P, brackets | web/js/chat-editor.js:308-309 |
| Chat editor: Add a message (who + name + text + Add) | Adds a line at the playhead as a chatter or as you (N shortcut) | web/js/chat-editor.js:283-288, 311-313 |
| Chat editor: Type as select | Picks which chatter the new line is typed as | web/js/chat-editor.js:283 |
| Chat editor: your name field | Sets your name in chat for the new line (16 characters) | web/js/chat-editor.js:284 |
| Chat editor: Add button | Adds the typed line at the playhead | web/js/chat-editor.js:288 |
| Chat editor: message list | Lists every line; click to select, arrow keys to move | web/js/chat-editor.js:278, 323-324, 556-565 |
| Chat editor: line time button | Plays from that line's time | web/js/chat-editor.js:528 |
| Chat editor: Edit line button | Opens the line for text and chatter changes (Enter) | web/js/chat-editor.js:535 |
| Chat editor: Pin line button | Pins the line at the top of the chat (P) | web/js/chat-editor.js:538 |
| Chat editor: Delete line button | Deletes the line (Delete; undoable) | web/js/chat-editor.js:539 |
| Chat editor: edit line save and cancel | Saves the edited line (Enter) or cancels (Escape) | web/js/chat-editor.js:509-520 |
| Chat editor: chatter select (edit) | Changes which chatter a line belongs to | web/js/chat-editor.js:506 |
| Chat editor: Pinned list | Shows pinned lines and how long each pin shows | web/js/chat-editor.js:574-587 |
| Chat editor: pin end select | Sets when a pin stops showing (a time or the end) | web/js/chat-editor.js:580 |
| Chat editor: Unpin button | Removes a pin | web/js/chat-editor.js:587 |
| Chat editor: Redo this part (from / to) | Rewrites one stretch with the AI (2 s to 2 min); real comments and your lines stay | web/js/chat-editor.js:316-320, 295-298 |
| Chat editor: Playhead plus or minus 15 s | Fills the redo range around the playhead | web/js/chat-editor.js:320 |
| Chat editor: Redo this part button | Runs the redo; shows the cost first (minutes) | web/js/chat-editor.js:298 |
| Chat editor: no-chat empty state | Says pick a video or make the chat first, with the right button | web/js/app.js:1079-1101 (wireEditor) |
| Shorts: size select | Picks 1080 x 1920 (Creator and Pro) or 720 x 1280 | web/js/shorts.js:115, 172 |
| Shorts: fit radios | Crops to fill or letterboxes the frame | web/js/shorts.js:117-118 |
| Shorts: chat position select | Places the chat high, middle or low | web/js/shorts.js:121-122 |
| Shorts: green-screen checkbox | Exports the chat and caption on green instead of video | web/js/shorts.js:123-124 |
| Shorts: Find moments again | Re-finds suggested moments from chat peaks | web/js/shorts.js:141 |
| Shorts: Clip from the playhead (30 s) | Adds a 30-second clip starting at the playhead | web/js/shorts.js:189 |
| Shorts: start and end numbers | Sets a clip's start or end in seconds (min length enforced) | web/js/shorts.js:233-239 |
| Shorts: use the playhead buttons | Sets a clip's start or end to the playhead | web/js/shorts.js:237-238 |
| Shorts: crop position slider | Moves the crop window left or right | web/js/shorts.js:242-243 |
| Shorts: hook caption field | Adds a caption at the top (90 characters) | web/js/shorts.js:245-246 |
| Shorts: Export Short / Export green-screen button | Exports the clip as a vertical MP4 | web/js/shorts.js:250 |
| Shorts: Play / Pause preview | Previews a clip with the chat | web/js/shorts.js:251 |
| Shorts: Remove clip (undoable) | Removes a clip from the list | web/js/shorts.js:252 |
| Shorts: Cancel export | Stops a Short export | web/js/shorts.js:385 |
| Export: Video with chat (kind radio) | Exports your video with the chat burned in as MP4 | web/app.html:222 |
| Export: Green-screen overlay (kind radio, Creator) | Exports the chat as a green-screen MP4; Creator plan | web/app.html:223 (JS web/js/export.js) |
| Export: chat.json (kind radio) | Downloads the raw timed messages as a JSON file | web/app.html:224 |
| Export: Resolution select | Picks resolution up to your plan's limit (source, 2160p to 480p) | web/app.html:229 (JS web/js/app.js:1769-1801 (refreshExportUI)) |
| Export: Max fps select | Picks 30 or 60 frames per second (60 needs Creator) | web/app.html:230 |
| Export: Whole video / Custom range | Exports the whole video or a chosen range | web/app.html:234 |
| Export: Start and End (seconds) | Sets the custom range start and end | web/app.html:236-237 |
| Export: use current time buttons | Sets start or end to the current playhead time | web/app.html:236-237 (JS web/js/app.js:1738) |
| Export: solid panel checkbox | Makes the green-screen panel solid (cleaner key) | web/app.html:240 |
| Export MP4 button | Starts the export and downloads it when done | web/app.html:242 (JS web/js/app.js:1740) |
| Export progress and Cancel | Shows export progress with a Cancel button | web/app.html:243-245 (JS web/js/app.js:1741) |
| Export result: Download again | Downloads the finished file again | web/js/app.js:1802-1866 (runExport) |
| Export: save straight to disk (long exports) | Streams exports over 150 s to a file in Chrome or Edge | web/js/app.js:1802-1830 (runExport) |
| Export: Try again on failure | Retries a failed export | web/js/app.js:1866-1867 |
| Export support notice | Says why this browser cannot export, or that you need a video | web/app.html:218 |
| Export gate note | Says which resolution and fps your plan allows | web/app.html:232 (JS web/js/app.js:1769-1801) |
| Publish dialog: YouTube link | Pastes the YouTube link the chat sits beside | web/js/publish.js:121 |
| Publish dialog: Title | Sets the watch page title (100 characters, optional) | web/js/publish.js:122 |
| Publish dialog: Chat offset | Sets where the chat's 0:00 falls in the YouTube video | web/js/publish.js:123 |
| Publish dialog: Layout radios | Places the chat beside the video or over it | web/js/publish.js:125-127 |
| Publish dialog: Publish or Update page | Creates or updates the watch page | web/js/publish.js:80, 109 |
| Publish dialog: Unpublish | Takes the watch page down after a confirm | web/js/publish.js:81-85 |
| Publish dialog: Copy link | Copies the watch page link | web/js/publish.js:94-95 |
| Publish dialog: Close | Closes the dialog | web/js/publish.js:131 |
| Keyboard: Space or K | Plays or pauses the video (when the video is loaded) | web/js/app.js:602-634 (wireKeys) |
| Keyboard: J and L | Jumps back or forward 5 seconds | web/js/app.js:602-634 (wireKeys) |
| Keyboard: E | Opens the Edit tab | web/js/app.js:602-634 (wireKeys) |
| Keyboard: N | Opens the Edit tab and a new message at the playhead | web/js/app.js:602-634 (wireKeys) |
| Keyboard: P | Pins the selected or current chat message | web/js/app.js:602-634 (wireKeys) |
| Keyboard: Delete or Backspace | Deletes the selected chat message (undoable) | web/js/app.js:602-634 (wireKeys) |
| Keyboard: [ and ] | Moves the selected message 0.5 s earlier or later | web/js/app.js:602-634 (wireKeys) |
| Keyboard: ? | Opens the shortcuts list | web/js/app.js:602-634 (wireKeys) |
| Keyboard: Ctrl+S | Saves chat edits, not the browser page | web/js/app.js:602-634 (wireKeys) |
| Keyboard: Ctrl+Z and Ctrl+Shift+Z or Ctrl+Y | Undoes and redoes chat edits | web/js/app.js:602-634 (wireKeys) |
| Shortcuts dialog | Lists playback, chat editor and anywhere shortcuts | web/js/onboarding.js:226-240 |
| Make page query: ?demo=1 | Runs Make with fake data and no server | web/js/api.js:9-12 |
| Make page query: ?demo=0 | Leaves demo mode | web/js/api.js:9-10 |
| Make page query: ?sample=1 | Loads the sample clip on open | web/js/app.js:112-113 |
| Make page query: ?tour=1 | Starts the tour once the sample is in | web/js/app.js:133-136 |
| Make page query: ?job=ID | Reopens a saved job | web/js/app.js:109-110, 153 |
| Make page query: ?preset=ID | Applies a content preset once (from Easy setup) | web/js/app.js:149-151 |
| Make page query: ?video=URL | Loads a video from a URL (local dev server only) | web/js/app.js:471-473 |
| Make page query: ?plan=free/creator/pro (demo) | Pretends the demo is on a plan | web/js/api.js:160-166 |
| Dev hooks window.__ws, __lastExport | Test hooks, local dev host only (not a user feature) | web/js/app.js:105, 1860-1864 |

## Community dashboard (web/dashboard.html)

| feature | what it does | file:line |
|---|---|---|
| Section nav: Comments | Opens the comment queue | web/dashboard.html:22 |
| Section nav: Integrations | Opens comment sources (Discord, YouTube, paste, webhook) | web/dashboard.html:23 |
| Section nav: Drop page | Opens the drop page settings | web/dashboard.html:24 |
| Section nav: Posts | Opens posts that ask viewers for predictions | web/dashboard.html:25 |
| Section nav: Videos | Opens the list of your videos and their chats | web/dashboard.html:26 |
| Section hash routing (#comments, #integrations, #profile, #posts, #jobs) | Routes to a section from the URL hash | web/js/dashboard.js:62 |
| Keyboard shortcuts button | Opens the comment shortcut list | web/dashboard.html:36 (JS web/js/dashboard.js:136) |
| Comment status filter: Pending | Shows comments waiting for review (default) | web/dashboard.html:43 (JS 179) |
| Comment status filter: Approved | Shows approved comments | web/dashboard.html:44 (JS 179) |
| Comment status filter: Rejected | Shows rejected comments | web/dashboard.html:45 (JS 179) |
| Comment status filter: All | Shows every comment | web/dashboard.html:46 (JS 179) |
| Comment search box | Filters comments by name or text; Escape clears, Enter goes to the list | web/dashboard.html:51 (JS 184-191) |
| Source filter select | Filters comments by source (drop page, paste, Discord, YouTube, webhook, replay) | web/dashboard.html:55 (JS 180) |
| Post filter select | Filters comments by post, or All posts | web/dashboard.html:62 (JS 181) |
| Not used in a video yet checkbox | Shows only approved comments not yet used | web/dashboard.html:64 (JS 182) |
| Clear filters button | Resets source, post, unused and search filters | web/dashboard.html:65 (JS 192) |
| Approved, not used pile | Filters to approved comments not used in a video | web/js/dashboard.js:312-313 |
| Select all checkbox | Selects or clears every comment on the page | web/dashboard.html:71 (JS 193-198) |
| Per-comment select checkbox | Selects one comment; Shift-click selects a range | web/js/dashboard.js:547-553 |
| Bulk Approve | Approves the selected comments | web/dashboard.html:75 (JS 200) |
| Bulk Reject | Rejects the selected comments | web/dashboard.html:76 (JS 200) |
| Bulk Delete | Deletes the selected comments (undoable for a few seconds) | web/dashboard.html:77 (JS 200) |
| Clear selection button | Clears the selection | web/dashboard.html:78 (JS 199) |
| Comment Approve button | Approves one comment | web/js/dashboard.js:565 |
| Comment Reject button | Rejects one comment | web/js/dashboard.js:566 |
| Comment Delete button | Deletes one comment | web/js/dashboard.js:567 |
| Comment Block button | Blocks the author: pending rejected, future comments dropped | web/js/dashboard.js:568 |
| Load more button | Loads the next page of comments | web/dashboard.html:84 (JS 201) |
| Comment keys J / K | Moves to the next or previous comment | web/js/dashboard.js:720-725 |
| Comment key X | Selects or unselects the current comment; Shift-X selects a range | web/js/dashboard.js:732-740 |
| Comment key A | Approves selected (or current) comment | web/js/dashboard.js:741 |
| Comment key R | Rejects selected (or current) comment | web/js/dashboard.js:742 |
| Comment key Delete or # | Deletes selected (or current) comment | web/js/dashboard.js:743 |
| Comment key U or Ctrl+Z | Undoes the last comment action | web/js/dashboard.js:744 |
| Comment key / | Focuses the search box | web/js/dashboard.js:745 |
| Comment key Escape | Clears the selection | web/js/dashboard.js:746 |
| Comment key ? | Opens the comment shortcut list | web/js/dashboard.js:705 |
| Single-key shortcuts on checkbox | Turns single-key comment shortcuts on or off; remembered | web/dashboard.html:209 (JS 133) |
| Shortcut list dialog | Lists every comment key, with a Close button | web/dashboard.html:189-211 |
| Discord: Add to Discord link | Opens Discord's Add app page (demo shows a notice) | web/js/dashboard.js:1015 |
| Discord: Generate code / Get a new code | Makes a link code for /slop-link | web/js/dashboard.js:1018 |
| Discord: Server name save | Saves the server name shown to viewers | web/js/dashboard.js:982-998 |
| Discord: Unlink button | Unlinks the Discord server | web/js/dashboard.js:999 |
| YouTube import: video link field and Import comments | Imports the top public comments from one of your videos or Shorts | web/js/dashboard.js:1100 |
| Paste or CSV: file picker | Picks a .csv or .txt file of comments | web/js/dashboard.js:1111 |
| Paste or CSV: Import button | Imports pasted or picked comments as pending | web/js/dashboard.js:1147 |
| Webhook: Create webhook URL | Creates the webhook URL for Zapier, Make or n8n | web/js/dashboard.js:1210 |
| Webhook: reveal URL toggle | Shows or hides the webhook URL secret | web/js/dashboard.js:1184 |
| Webhook: Make a new URL | Rotates the webhook secret | web/js/dashboard.js:1203 |
| Webhook: Turn off | Turns the webhook off | web/js/dashboard.js:1204 |
| Webhook: hide after copy | Hides the secret again | web/js/dashboard.js:1195 |
| Drop page: view page link | Opens your public drop page in a new tab | web/dashboard.html:99 |
| Drop page: your link field (read-only) | Shows your drop page link | web/dashboard.html:105 |
| Drop page: Copy link | Copies the drop page link | web/dashboard.html:106 |
| Drop page: Handle field | Sets your handle (3-30 letters, digits, _ or -); live check | web/dashboard.html:112 (JS 1341-1347) |
| Drop page: Display name | Sets the name shown on the page (40 characters) | web/dashboard.html:118 |
| Drop page: Bio | Writes a bio, 300 characters, with live count | web/dashboard.html:123 (JS 1340) |
| Drop page: Avatar image URL | Sets an avatar image link (checked on blur) | web/dashboard.html:129 (JS 1348-1349) |
| Drop page: Avatar colour | Sets the avatar colour used when there is no image | web/dashboard.html:135 |
| Drop page: Drop page open checkbox | Opens or closes the drop page to new comments | web/dashboard.html:140 |
| Drop page: Show approved comments checkbox | Shows approved comments on the public page | web/dashboard.html:141 |
| Drop page: Save button | Saves the drop page settings | web/dashboard.html:144 (JS 1354) |
| Drop page: Discard changes button | Reverts unsaved changes (appears only when changed) | web/dashboard.html:145 (JS 1353) |
| Posts: Title field | Sets the post title (100 characters, required) | web/dashboard.html:159 (JS 1247) |
| Posts: Text field | Adds optional text, 1000 characters, with live count | web/dashboard.html:164 |
| Posts: Open for comments checkbox | Opens or closes comments on a new post | web/dashboard.html:167 |
| Posts: Publish post button | Publishes the post to the drop page | web/dashboard.html:169 (JS 1249) |
| Posts: Cancel edit button | Stops editing a post | web/dashboard.html:170 (JS 1266) |
| Posts: Edit button (per post) | Loads the post into the form | web/js/dashboard.js:1295 |
| Posts: Close comments / Reopen comments (per post) | Closes or reopens comments on one post | web/js/dashboard.js:1296 |
| Posts: Delete (per post) | Deletes a post after a confirm | web/js/dashboard.js:1301 |
| Posts: comment counts link | Opens the comment queue filtered to that post | web/js/dashboard.js:1291 |
| Videos: New video link | Opens Make | web/dashboard.html:180 |
| Videos: sortable column headers | Sorts the video table by a column | web/js/dashboard.js:1425-1426 |
| Videos: Delete button (per video) | Deletes a video and its chats after a confirm | web/js/dashboard.js:1483 |
| Dashboard query: ?status= ?source= ?post= ?unused= ?q= | Opens the comment queue with those filters set | web/js/dashboard.js:152-156 |
| Integrations info tips | Explain what viewers are told and what is imported | web/js/dashboard.js:975, 1074, 1125, 1163 |

## Account (web/account/)

| feature | what it does | file:line |
|---|---|---|
| Account sections nav: Plan and minutes | Jumps to the plan section | web/account/index.html:59 |
| Account sections nav: Usage | Jumps to the usage table | web/account/index.html:60 |
| Account sections nav: Watch pages | Jumps to your watch pages | web/account/index.html:61 |
| Account sections nav: Invite creators | Jumps to the referral card | web/account/index.html:62 |
| Account sections nav: Your data | Jumps to data export and sign-in | web/account/index.html:63 |
| Account sections nav: Sign-in | Jumps to sign-out | web/account/index.html:64 |
| Upgrade to Creator button | Starts Creator checkout ($9 a month) | web/js/account.js:116 |
| Compare plans link | Opens the pricing page | web/js/account.js:117, 121 |
| Buy 150 min button | Starts a 150-minute top-up checkout ($10) | web/js/account.js:119 |
| Manage billing and invoices button | Opens the billing portal | web/js/account.js:120 |
| Plan limit chips | Shows your plan's limits and minute sources | web/js/account.js:127-136 |
| How minutes work link | Opens the minutes help article | web/js/account.js:142-143 |
| Usage table: job links | Opens the video in Make for each usage row | web/js/account.js:157-161 |
| Watch pages: Open | Opens a watch page in a new tab | web/js/account.js:194 |
| Watch pages: Copy link | Copies a watch page link | web/js/account.js:195 |
| Watch pages: Edit in Make | Opens the video in Make | web/js/account.js:196 |
| Watch pages: Unpublish | Takes a watch page down after a confirm | web/js/account.js:197, 203-207 |
| Try again (watch pages load error) | Reloads the watch pages list | web/js/account.js:175 |
| Referral card: copy link | Copies your referral link | web/js/referral.js:36-40 |
| Referral card: rewards and stats | Shows what each paying invite earns and how invites are going | web/js/referral.js:48-53 |
| Download my data button | Downloads everything we hold about you as a file | web/account/index.html:93 (JS 234, 219-229) |
| Sign out button | Signs out of this browser | web/account/index.html:101 (JS 233) |
| Delete my account button | Opens the delete dialog | web/account/index.html:108 (JS 239) |
| Delete dialog: download your data link | Downloads your data before deleting | web/account/index.html:125 (JS 235) |
| Delete dialog: type your email to confirm | Requires the exact account email before delete is enabled | web/account/index.html:126-127 (JS 240-248) |
| Delete dialog: Keep my account | Cancels the delete | web/account/index.html:130 |
| Delete dialog: Delete my account | Deletes the account, cancels any subscription, and signs out | web/account/index.html:130 (JS 244-259) |
| Checkout and portal result notices | Shows payment received or demo billing notices | web/js/account.js:87-103 |
| Sign-in form (signed out) | Asks for your email to sign in | web/js/account.js:57 (shared form, web/js/ui.js:430) |
| Query: ?checkout= | Shows the checkout result after returning from Stripe | web/js/account.js:88 |
| Query: ?portal=demo | Shows the demo billing notice | web/js/account.js:87 |

## Drop page (web/c/)

| feature | what it does | file:line |
|---|---|---|
| Closed drop page notice | Says the page is not taking comments, with a What is AI Slop Livechat link | web/js/drop.js:50 ; web/c/index.html:94 |
| Not found page | Shows "Not found" when the handle does not exist | web/js/drop.js:62 |
| Post picker: General | Sends the comment to no particular post | web/js/drop.js:70-75 |
| Post picker: one button per open post | Sends the comment as a prediction for that post | web/js/drop.js:70-75 |
| Up next card: Predict | Opens the form to reply to the newest post | web/js/drop.js:124 |
| Also asking: Reply buttons | Replies to another open post | web/js/drop.js:131 |
| Comment name field | Sets the name shown in chat (22 characters, required) | web/c/index.html:122 (JS 326-327) |
| Comment message box | Writes the comment (180 characters, required) | web/c/index.html:128 (JS 328-329) |
| Hidden website field (anti-spam) | Hidden honeypot field; humans leave it empty | web/c/index.html:132 |
| Consent line | Says your name and message may appear in the video, with a check mark | web/c/index.html:128-130 |
| Send comment button | Sends the comment for the creator to review | web/c/index.html:135 (JS web/js/drop.js:313, 333-355) |
| Send another button | Clears the form to send another comment | web/c/index.html:143 (JS 314-322) |
| Personal-info check | Refuses an email address or phone number in the name or message | web/js/drop.js:326-329 |
| Rate-limit and busy messages | Says you are sending too quickly, or that the page is full | web/js/drop.js:349-351 |
| Already in chat list | Shows comments already in chat, general and per post | web/js/drop.js:151 |
| Live chat preview | Shows a sample chat moving alongside the form | web/js/drop.js:169-204 |
| Made with AI Slop Livechat link | Goes to the home page | web/c/index.html:156 |
| Privacy and Terms links | Go to the legal pages | web/c/index.html:157 |
| Handle from the URL (/c/{handle} or ?h=) | Picks which creator's drop page to show | web/js/drop.js:8-12 |

## Watch page (web/w/)

| feature | what it does | file:line |
|---|---|---|
| Home logo link | Goes to the home page | web/w/index.html:208 |
| Open on YouTube link | Opens the YouTube video in a new tab (hidden until loaded) | web/w/index.html:211 (JS web/js/watch.js:687) |
| Try it free link | Opens Make in demo mode | web/w/index.html:212 |
| Creator link | Goes to the creator's drop page | web/w/index.html:244 |
| Want to be in the next video? link | Goes to the creator's drop page to leave a comment | web/w/index.html:248 |
| Chat over the video checkbox | Switches the chat between beside and over the video | web/w/index.html:252 (JS web/js/watch.js:134) |
| Read chat as text (details) | Opens a plain text list of the chat | web/w/index.html:255-258 (JS web/js/watch.js:270) |
| Read new messages aloud checkbox | Makes the text list a polite live region for screen readers (off by default) | web/w/index.html:259 (JS web/js/watch.js:271) |
| Chat hype map buttons | Jump to the loudest moments and real comments | web/js/watch.js:355-380 |
| Hype map keyboard arrows | Moves between hype map moments with arrow keys | web/js/watch.js:392-400 |
| Hype map click | Seeks the video to the clicked moment | web/js/watch.js:401-402 |
| Real comment share cards | Opens a share card for a real moment in chat | web/js/watch.js:471-497 |
| Share card: Share button | Opens the system share sheet with the card | web/w/index.html:277 (JS web/js/watch.js:557-561) |
| Share card: Save image link | Downloads the card PNG | web/w/index.html:278 (JS web/js/watch.js:563) |
| Share card: Copy link button | Copies the link that opens the video at that moment | web/w/index.html:279 (JS web/js/watch.js:564-565) |
| Share card: close button | Closes the card | web/w/index.html:270 (JS web/js/watch.js:506) |
| Share card: click on backdrop | Closes the card | web/js/watch.js:507 |
| Watch page: video player | Plays the YouTube video with the chat replayed beside it | web/js/watch.js:600-700 |
| Watch page: player error messages | Explains a blocked, private, removed or non-embeddable video | web/js/watch.js:671-674 |
| Chat starts when you press play | Holds the chat until the video plays | web/js/watch.js:251-252 |
| Watch page: layout switch by screen width | Puts the chat below the video on phones | web/js/watch.js:135 |
| Watch page: ?s= or /w/{slug} | Opens the watch page for that slug | web/js/watch.js:25-28 |
| Watch page: ?demo=1 | Shows the sample watch page with a demo banner | web/js/watch.js:29, 72-77 |
| Watch page: ?t= | Starts the video at that time | web/js/watch.js:45 |
| Watch page: ?layout=overlay (demo) | Shows the demo with the chat over the video | web/js/watch.js:73 |
| Watch page: ?debug=1 (local dev only) | Exposes a debug handle; not a user feature | web/js/watch.js:53 |

## Owner admin (web/admin.html)

| feature | what it does | file:line |
|---|---|---|
| Sign in link (signed out) | Goes to sign-in for the owner account | web/admin.html:134 |
| Auto-refresh every minute switch | Turns the once-a-minute refresh on or off | web/admin.html:120 (JS web/js/admin.js:78-80) |
| Refresh now button | Reloads all stats now | web/admin.html:121 (JS web/js/admin.js:65) |
| Pause free generations switch | Blocks new free jobs and restyles (503) until switched off | web/admin.html:152 (JS web/js/admin.js:70) |
| Pause all generations switch (danger) | Blocks every new job and restyle, paid too, after a confirm | web/admin.html:157 (JS web/js/admin.js:71, 152-153) |
| Economy mode switch | Switches new chats to cheaper models, with margin alarm | web/admin.html:163 (JS web/js/admin.js:72) |
| Send test alert button | Sends a test owner alert email | web/admin.html:173 (JS web/js/admin.js:73) |
| Back up now button | Starts a database backup now | web/admin.html:174 (JS web/js/admin.js:74) |
| Copy waitlist emails button | Copies the waitlist emails to the clipboard | web/admin.html:175 (JS web/js/admin.js:75) |
| Stat cards: users, paying, MRR, revenue, margin, spend, minutes, worker | Shows headline numbers for the business | web/js/admin.js:189-198 |
| Daily table: sign-ups, jobs, spend, revenue | Shows the last few days of numbers | web/js/admin.js:207-208 |
| Jobs, costs and sales tables | Shows jobs, costs, invoices and top-ups | web/js/admin.js:229-239 |
| Comments and watch pages tables | Shows comment counts, watch pages and referrals | web/js/admin.js:248-252 |
| Errors table (7 days) | Lists errors and when they were last seen | web/js/admin.js:258-261 |
| Sign-ups, waitlist, backups and alerts status | Shows sign-up mode, backups, off-site copy and owner alerts | web/js/admin.js:275-301 |
| Access check | Says sign in with the owner account, or not an owner account | web/js/admin.js:68-69 |

## Shared header, footer and chrome (web/js/ui.js, palette.js, header-nav.js, a11y.js, toast.js, dialog.js, tooltip.js)

| feature | what it does | file:line |
|---|---|---|
| Skip to content link | Jumps keyboard focus past the header to main | web/js/ui.js:151-152 |
| Header logo: AI SLOP LIVECHAT | Goes to the home page | web/js/ui.js:259 |
| Public nav: How it works | Goes to the home page How it works section | web/js/ui.js:89 |
| Public nav: Pricing | Goes to the pricing page | web/js/ui.js:89 |
| Public nav: Help | Goes to the help center | web/js/ui.js:89 |
| Product nav: Make | Goes to Make (signed in) | web/js/ui.js:90 |
| Product nav: Community | Goes to Community (signed in) | web/js/ui.js:90 |
| Product nav: Account | Goes to Account (signed in) | web/js/ui.js:90 |
| Product nav: Help | Goes to the help center (signed in) | web/js/ui.js:90 |
| Features dropdown (six links) | Opens crowds, looks, exports, real viewers, Discord and YouTube, chat editor | web/js/ui.js:95-100, 178-184 |
| Features dropdown: Try it free | Opens the demo | web/js/ui.js:187 |
| Features dropdown: Set up your channel | Opens Easy setup | web/js/ui.js:188 |
| Search button (header) | Opens the command palette | web/js/palette.js:355-357 |
| Sign in button (signed out) | Goes to sign-in with a return link | web/js/ui.js:353 |
| Try it free button | Opens the demo | web/js/ui.js:356 |
| Mobile menu button | Opens the mobile nav (Escape closes) | web/js/ui.js:252 ; web/js/header-nav.js:24-30 |
| Mobile Search button | Opens the command palette from the menu | web/js/ui.js:350 |
| Mobile Sign in link | Goes to sign-in from the menu | web/js/ui.js:354 |
| Mobile Sign out button | Signs out from the menu | web/js/ui.js:360 |
| Minutes meter | Shows minutes left by plan; opens Account | web/js/ui.js:286-293 |
| Account menu button | Opens the account menu (Escape closes; click outside closes) | web/js/ui.js:304-325 |
| Account menu: Account and billing | Goes to Account | web/js/ui.js:312 |
| Account menu: Plans and pricing | Goes to pricing | web/js/ui.js:313 |
| Account menu: Help center | Goes to help | web/js/ui.js:314 |
| Account menu: Sign out | Signs out | web/js/ui.js:315 |
| Demo banner | Says demo mode, nothing leaves the browser | web/js/ui.js:261 |
| Exit demo link | Turns demo mode off (?demo=0) | web/js/ui.js:262 |
| Footer: Product column | Pricing, Easy setup, Try it free | web/js/ui.js:569 |
| Footer: Help column | Help center, technical setup, contact | web/js/ui.js:570 |
| Footer: Legal column | Terms, privacy, refunds | web/js/ui.js:571 |
| Footer nav landmark | Same three links in a footer landmark on every page | web/js/ui.js:581-587 |
| Command palette (Ctrl+K or Cmd+K) | Opens search for pages, help articles and actions | web/js/palette.js:340-357 |
| Command palette search box | Filters commands and articles as you type | web/js/palette.js:157 |
| Command palette arrow keys | Moves the highlighted result up or down | web/js/palette.js:273-274 |
| Command palette Page Up and Page Down | Jumps six results at a time | web/js/palette.js:275-276 |
| Command palette Enter | Opens the highlighted result | web/js/palette.js:277 |
| Command palette Escape | Closes the palette | web/js/palette.js:183 |
| Palette command: Home | Goes to the home page | web/js/palette.js:40 |
| Palette command: Pricing | Goes to pricing | web/js/palette.js:41 |
| Palette command: Help center | Goes to help | web/js/palette.js:42 |
| Palette command: Help, Technical setup | Goes to technical setup | web/js/palette.js:43 |
| Palette command: Try the demo | Opens the demo | web/js/palette.js:44 |
| Palette commands: Make, Community, Account, Easy setup | Signed-in pages (four commands) | web/js/palette.js:46-49 |
| Palette commands: Comments, Integrations, Posts, Drop page, Videos | Community sections (five commands) | web/js/palette.js:50-54 |
| Palette command: Terms, Privacy, Refund policy | Legal pages (three commands) | web/js/palette.js:56-58 |
| Palette command: Sign out or Sign in | Signs out, or goes to sign-in | web/js/palette.js:60-62 |
| Palette command: See plans and upgrade | Goes to pricing | web/js/palette.js:63 |
| Palette command: Copy link to this page | Copies the page link | web/js/palette.js:64 |
| Palette command: Turn animations off or on | Reduces motion for this site; remembered | web/js/palette.js:65-74 |
| Palette command: Back to top of page | Scrolls to the top | web/js/palette.js:75-78 |
| Palette command: Contact support | Goes to the help contact section | web/js/palette.js:79 |
| Palette command: Exit demo mode | Turns demo mode off (demo only) | web/js/palette.js:81-82 |
| Palette: help articles and sections | Lists each help article and section | web/js/palette.js:96-102 |
| Reduce motion (site-wide) | Stills animations for this site; saved in this browser | web/js/a11y.js:10-24 |
| Toast dismiss X | Closes a message | web/js/toast.js:115 |
| Toast action button | Runs the message's action (for example Undo) | web/js/toast.js:105-111 |
| Toast Escape | Closes the focused message | web/js/toast.js:117 |
| Toast pause on hover or focus | Keeps a message on screen while you read or focus it | web/js/toast.js:122-125 |
| Dialog close button | Closes the dialog | web/js/dialog.js:94 |
| Dialog backdrop click | Closes the dialog (not when data-no-light-dismiss) | web/js/dialog.js:46-47 |
| Dialog Escape | Closes the dialog | web/js/dialog.js:34-36 |
| Dialog action buttons | Confirm or cancel (for example Unpublish, Keep it) | web/js/dialog.js:115 |
| Tooltips (data-tip) | Shows a hint on hover or keyboard focus; Escape hides it | web/js/tooltip.js:81-95 |
| Form error summary links | Click an error to focus its field | web/js/form-errors.js:58 |
| Form errors on blur and input | Shows and clears field errors while you type | web/js/form-errors.js:72-79 |
| Sign-in form: Email me a sign-in link | Sends a one-time sign-in link to your email | web/js/ui.js:439-441, 493-500 |
| Sign-in form: email field | Types your email address (required) | web/js/ui.js:439 |
| Sign-in form: Tell me when it opens | Joins the waitlist when sign-ups are closed | web/js/ui.js:469-471 |
| Sign-in form: sent state: Resend link | Sends a fresh link (about every 60 seconds) | web/js/ui.js:519-531 |
| Sign-in form: Use a different email | Returns to the email field | web/js/ui.js:541 |
| Sign-in form: Didn't get it? tips | Lists spam folder, typo and resend tips | web/js/ui.js:544-550 |

## Sign in (web/login.html)

| feature | what it does | file:line |
|---|---|---|
| Easy setup button | Goes to the setup wizard | web/login.html:50 |
| Try the demo link | Opens the demo with no account | web/login.html:52 |
| Sign-in form (shared) | Email field and Email me a sign-in link button | web/js/login.js:37 (form in web/js/ui.js:430-545) |
| Next page after sign-in (?next=) | Returns you to the page you came from | web/js/login.js:6 |
| Sign-in error from a link (?login_error=) | Explains an expired, used, cut-off or suspended link | web/js/login.js:13-27 |
| Signed-out note (?signed_out=) | Says you are signed out on this browser | web/js/login.js:34 |
| Account deleted note (?deleted=) | Says the account was deleted | web/js/login.js:35 |
| Other-device Continue step | Help says a Continue button signs in a second device; no web/ code found (unclear, probably server) | web/help/index.html:201-204 (unclear) |

## Error page (web/404.html)

| feature | what it does | file:line |
|---|---|---|
| Help search form | Searches help from the 404 page | web/404.html:30-33 |
| Search button | Runs the help search | web/404.html:33 |
| Home tile | Goes to the home page | web/404.html:39 |
| Try it free tile | Opens the demo | web/404.html:40 |
| Pricing tile | Goes to pricing | web/404.html:41 |
| Help tile | Goes to the help center | web/404.html:42 |

## Small pages and redirects (web/docs/, web/how-it-works.html, web/legal/, web/styleguide.html)

| feature | what it does | file:line |
|---|---|---|
| /docs/ redirect | Forwards the old docs address to Technical setup | web/docs/index.html:9-10 |
| /how-it-works.html redirect | Forwards to the home page How it works section | web/how-it-works.html:9-10 |
| Terms of Service page | Shows the terms (text page, built from server/legal) | web/legal/terms.html:1 |
| Privacy Policy page | Shows the privacy policy with sections on data use and processors | web/legal/privacy.html:1 |
| Refund Policy page | Shows the refund rules | web/legal/refunds.html:1 |
| Style guide page (dev only, noindex) | Living design reference; not linked from public pages | web/styleguide.html:1 |

## Engine settings (slopchat/settings.py)

Every key in DEFAULTS. "Make: yes" means the web Make page has a control for it (checked in web/js/app.js); "Make: no" means only the CLI or the server sets it.

| feature | what it does | file:line |
|---|---|---|
| analysis.interval | Seconds between sampled frames (default 4.0). Make: yes | slopchat/settings.py:25 |
| analysis.context | What the video is, fed to the vision model. Make: yes | slopchat/settings.py:26 |
| analysis.vision_model | Vision model that reads frames (gpt-4.1-mini). Make: no | slopchat/settings.py:27 |
| analysis.transcribe_model | Speech model (whisper-1), the only one with timestamps. Make: no | slopchat/settings.py:28 |
| analysis.transcribe | Transcribe speech; false for music-only or silent video. Make: no | slopchat/settings.py:29 |
| analysis.frame_width | Frame width in px; smaller is cheaper. Make: no | slopchat/settings.py:30 |
| analysis.batch_size | Regular frames per vision call. Make: no | slopchat/settings.py:31 |
| analysis.skip_static | Reuse a description for near-identical frames (0 is off). Make: no | slopchat/settings.py:32 |
| analysis.max_skip | Never skip more than this many frames in a row. Make: no | slopchat/settings.py:33 |
| analysis.workers | Parallel vision calls. Make: no | slopchat/settings.py:34 |
| analysis.adaptive | Extra frames at sudden loud sounds. Make: no | slopchat/settings.py:36 |
| analysis.story | One cheap call for summary, acts, peaks and callbacks. Make: no | slopchat/settings.py:37 |
| analysis.story_model | Model for the story call (gpt-5.4-nano). Make: no | slopchat/settings.py:38 |
| chat.style | Crowd preset name (brainrot by default). Make: yes (crowd) | slopchat/settings.py:41 |
| chat.model | Chat writer model (gpt-5.4-nano). Make: no | slopchat/settings.py:42 |
| chat.showrunner_model | Planning model for lore and regulars; blank uses chat.model. Make: no | slopchat/settings.py:44 |
| chat.temperature | Writer randomness, 1.0 by default. Make: no | slopchat/settings.py:46 |
| chat.audience | Room size: tiny, small, medium, big, huge or a count. Make: yes | slopchat/settings.py:52 |
| chat.regulars | 0 strangers to 1 tight community with memory. Make: yes | slopchat/settings.py:53 |
| chat.crowd_size | Old chatter count; only fine-tunes audience now. Make: no (migrated) | slopchat/settings.py:55 |
| chat.density | Multiplier on AI-written messages. Make: yes (Chat speed) | slopchat/settings.py:56 |
| chat.filler | Multiplier on free filler messages. Make: yes | slopchat/settings.py:57 |
| chat.callbacks | Lore, running bits, copypasta and flashbacks on or off. Make: yes | slopchat/settings.py:59 |
| chat.arcs | Regulars with stances, bets, catchphrases and rivals. Make: yes | slopchat/settings.py:60 |
| chat.events | Chat moments: all, none, or a list with minus to remove. Make: yes | slopchat/settings.py:61 |
| chat.humor | 0-1 share of lines that try to be funny. Make: yes | slopchat/settings.py:64 |
| chat.wordiness | 0-1 line length, from terse chat to roomy jokes. Make: yes | slopchat/settings.py:65 |
| chat.helpfulness | 0-1 grounded tips and answers from what is on screen. Make: yes | slopchat/settings.py:69 |
| chat.language | Auto or one of 18 Latin-script languages. Make: yes | slopchat/settings.py:70 |
| chat.spam_waves | Emote and W spam waves on big moments. Make: yes | slopchat/settings.py:72 |
| chat.reaction_delay | Median seconds from event to typing. Make: yes | slopchat/settings.py:73 |
| chat.stream_delay | Extra constant lag, like a real stream. Make: yes | slopchat/settings.py:74 |
| chat.typing_cps | Median typing speed, characters per second. Make: yes | slopchat/settings.py:75 |
| chat.streamer | What chat calls the creator ("bro" if empty). Make: yes | slopchat/settings.py:76 |
| chat.pronouns | Pronouns chat may use; empty avoids gendered words. Make: yes | slopchat/settings.py:77 |
| chat.extra | Free-text extra instructions for the writer. Make: yes | slopchat/settings.py:78 |
| chat.chunk | Moments per generation call (6). Make: no | slopchat/settings.py:79 |
| chat.workers | Parallel writer calls, rate-limited per model. Make: no | slopchat/settings.py:80 |
| chat.seed | 0 derives a seed from the video so reruns match. Make: no | slopchat/settings.py:82 |
| chat.moderate | Run OpenAI moderation over AI messages (free). Make: no | slopchat/settings.py:83 |
| chat.safety | Local filter: standard or strict for young audiences. Make: yes | slopchat/settings.py:84 |
| chat.names | Anyone, or only you (other names become roles). Make: yes | slopchat/settings.py:85 |
| overlay.skin | Look preset from skins.json; overrides below. Make: yes | slopchat/settings.py:89 |
| overlay.layout | Auto, landscape or portrait placement. Make: no | slopchat/settings.py:90 |
| overlay.side | Chat panel on the right or left. Make: yes | slopchat/settings.py:91 |
| overlay.width | Panel width, fraction of video width. Make: yes | slopchat/settings.py:92 |
| overlay.top | Top edge, fraction of video height. Make: yes | slopchat/settings.py:93 |
| overlay.bottom | Bottom edge, fraction of video height. Make: yes | slopchat/settings.py:94 |
| overlay.margin | Edge margin, fraction. Make: yes | slopchat/settings.py:95 |
| overlay.font_scale | Multiplier on all text sizes. Make: yes | slopchat/settings.py:96 |
| overlay.opacity | Panel background opacity, 0 is no panel. Make: yes | slopchat/settings.py:97 |
| overlay.panel_color | Panel background colour. Make: yes | slopchat/settings.py:98 |
| overlay.radius | Panel corner radius in px at 1080p. Make: yes | slopchat/settings.py:99 |
| overlay.header | Lit header strip on or off. Make: no | slopchat/settings.py:100 |
| overlay.font | Font: noto, inter, nunito, mono, pixel or comic. Make: yes | slopchat/settings.py:101 |
| overlay.name_weight | Name font weight (500). Make: no | slopchat/settings.py:102 |
| overlay.text_weight | Message font weight (400). Make: no | slopchat/settings.py:103 |
| overlay.text_size | Text size in px at 1080p. Make: yes | slopchat/settings.py:104 |
| overlay.line_height | Line spacing multiplier. Make: yes | slopchat/settings.py:105 |
| overlay.text_color | Message text colour. Make: yes | slopchat/settings.py:106 |
| overlay.name_colors | Role colours, a colour per chatter, or one #rrggbb. Make: yes | slopchat/settings.py:107 |
| overlay.colon | Show "name: message". Make: yes | slopchat/settings.py:108 |
| overlay.avatars | Show chatter avatars. Make: yes | slopchat/settings.py:109 |
| overlay.badges | Show role badges. Make: yes | slopchat/settings.py:110 |
| overlay.timestamps | Show a time before each line. Make: yes | slopchat/settings.py:111 |
| overlay.bubbles | Every message in its own pill. Make: yes | slopchat/settings.py:112 |
| overlay.bubble_color | Bubble colour. Make: no | slopchat/settings.py:113 |
| overlay.bubble_opacity | Bubble opacity. Make: yes | slopchat/settings.py:114 |
| overlay.outline | Text outline width in px (0 off). Make: yes | slopchat/settings.py:115 |
| overlay.outline_color | Outline colour. Make: no | slopchat/settings.py:116 |
| overlay.fade_top | Oldest lines fade out at the top. Make: yes | slopchat/settings.py:117 |
| overlay.animate | Animation on or off. Make: yes | slopchat/settings.py:118 |
| overlay.anim | Scroll or fade in. Make: yes | slopchat/settings.py:119 |
| overlay.anim_ms | Animation duration in ms. Make: yes | slopchat/settings.py:120 |
| overlay.label | Always-shown label text (AI SLOP LIVECHAT). Make: fixed, not editable | slopchat/settings.py:121 |
| overlay.label_scale | Label size; the Free plan uses a bigger label. Make: no | slopchat/settings.py:122 |
| overlay.sublabel | Sub-label; empty uses the style name. Make: yes | slopchat/settings.py:123 |
| overlay.fps | Overlay frame rate (30). Make: no | slopchat/settings.py:124 |
| eval.judge_model | Model for the blind A/B judge in `slopchat eval`. Make: no | slopchat/settings.py:127 |
| eval.judge_windows | Time windows compared per judge run. Make: no | slopchat/settings.py:128 |
| eval.judge_both_orders | Judge each window in both orders to cancel bias. Make: no | slopchat/settings.py:129 |
| render.encoder | auto, libx264, vaapi or nvenc. Make: no | slopchat/settings.py:132 |
| render.preset | Encoder speed preset (veryfast). Make: no | slopchat/settings.py:133 |
| render.crf | Quality value (20; lower is better). Make: no | slopchat/settings.py:134 |
| render.audio | Copy the source audio or re-encode to AAC. Make: no | slopchat/settings.py:135 |

## Server features (README status table, server/app/)

| feature | what it does | file:line |
|---|---|---|
| Magic-link sign-in | One-time email sign-in link, no password | README.md:97 (server/app/auth.py) |
| Minute credits | Video minutes: reserve, settle, refund on failure | README.md:97 (server/app/credits.py) |
| Stripe billing | Plan subscriptions, top-ups and the billing portal | README.md:97 (server/app/billing.py) |
| Job worker | Analyses videos and writes chats in the background | README.md:97 (server/app/worker.py, jobs.py) |
| Community drop box | Public drop page that takes viewer comments | README.md:97 (server/app/community.py) |
| Discord /slop command | Viewers type /slop in a linked Discord server | README.md:97 (server/app/discord.py, discord_oauth.py) |
| YouTube comment import | Imports public comments from one of your videos | README.md:97 (server/app/youtube.py) |
| Paste and CSV import | Adds comments from text or a CSV file | README.md:97 (server/app/integrations.py) |
| Webhook intake | Receives comments by POST from Zapier, Make or n8n | README.md:97 (server/app/integrations.py) |
| Chat editor routes | Saves versions, redoes parts, and autosaves edits | README.md:97 (server/app/editor.py) |
| Watch pages | Publishes a watch-with-chat page for a YouTube video | README.md:97 (server/app/watch.py) |
| Referrals | Invite links; bonus minutes when an invite pays | README.md:97 (server/app/referrals.py) |
| Account export and delete | Downloads all your data; deletes the account | README.md:97 (server/app/account.py) |
| Admin stats | Owner panel numbers, pause switches, economy mode | README.md:97 (server/app/admin.py, admin_stats.py) |
| Nightly backups | Daily database backup, optional off-site copy | README.md:97 (server/app/backup.py) |
| Owner alerts | Emails the owner when something needs attention | README.md:97 (server/app/alerts.py) |
| Waitlist (module only, not in README status table) | Collects emails while sign-ups are closed | server/app/waitlist.py (no README row) |
| Email sign-in rate limit (module only, not in README status table) | Limits sign-in emails per address and per client | server/app/ratelimit.py (no README row) |
| Engine: 8 crowds and 8 looks | Preset crowds (styles/*.json) and looks (skins.json) | README.md:96 |
| Engine: real-comment weaving | Mixes approved viewer comments into the chat with a check mark | README.md:96 |
| Engine: Premiere replay import | Reads a YouTube live chat replay file | README.md:96 |
| Engine: windowed redo and pins | Rewrites one stretch; pins a line over the video | README.md:96 |

## CLI (python3 -m slopchat, README.md)

| feature | what it does | file:line |
|---|---|---|
| analyze | Analyses a video once and caches moments.json | README.md:30 |
| sample | Reads the vibe of a stretch as text | README.md:31 |
| still | Renders one frame with the overlay | README.md:32 |
| render --start --duration | Renders a preview clip of a stretch | README.md:33 |
| render --style NAME | Re-runs the chat step with another crowd | README.md:34 |
| generate --comments FILE | Weaves in real viewer messages from a file | README.md:35 |
| generate --comments-offset | Shifts a Premiere replay, for example minus 120 seconds | README.md:36 |
| render --set overlay.* | Any look or placement setting from the command line | README.md:37 |
| styles | Lists the crowds | README.md:38 |
| settings --style NAME | Prints the effective settings for a crowd | README.md:39 |
| --config FILE, --set SECTION.KEY=VALUE, --style NAME | Global flags on every command | web/help/technical/index.html:525 |
