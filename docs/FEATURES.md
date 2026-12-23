# Feature inventory

Every user-visible feature, control, setting, dialog and shortcut, listed from the first version of the site before it was
rebuilt. `npm run check:features` (in `site/`) fails if one loses its home; where each lives now is in
`site/tests/features.map/`.

Legend: `Make: yes/no` on engine settings says whether the web Make page has a control for that setting.

## Totals

**Overall: 783 features** across 18 sections.

| page | features |
|---|---:|
| Home | 77 |
| Pricing | 16 |
| Help center | 28 |
| Technical setup | 22 |
| Easy setup wizard | 42 |
| Make | 220 |
| Community dashboard | 77 |
| Account | 31 |
| Drop page | 19 |
| Watch page | 26 |
| Owner admin | 16 |
| Shared header, footer and chrome | 71 |
| Sign in | 8 |
| Error page | 6 |
| Small pages and redirects | 6 |
| Engine settings | 85 |
| Server features | 22 |
| CLI | 11 |
| **All** | **783** |

## Home

| feature | what it does |
|---|---|
| Skip to content link | Jumps keyboard focus past the header to main |
| Logo home link | Returns to the home page |
| Features dropdown (nav) | Opens six feature links: crowds, looks, exports, real viewers, Discord and YouTube, chat editor |
| Search button (Ctrl+K) | Opens the command palette search |
| Sign in link | Goes to the sign-in page |
| Try it free (header) | Opens Make in demo mode with the sample clip |
| Mobile menu button | Opens or closes the mobile navigation |
| Hero CTA: Try it free | Opens Make in demo mode with the sample clip |
| Hero CTA: Sign up free | Goes to Easy setup (/start/) |
| "Always labelled AI" list link | Jumps to the labelling section |
| Hero play / pause button | Plays or pauses the sample clip; label switches Play and Pause |
| Deck tab: Crowd | Shows the crowd panel under the hero player |
| Deck tab: Look | Shows the look panel under the hero player |
| Deck tab: Export | Shows the export panel under the hero player |
| Deck tabs arrow-key navigation | Moves between the three deck tabs with arrow keys |
| Chat speed slider (cDensity) | Sets the demo chat's message rate, 20-100% |
| Width slider (cWidth) | Sets the demo chat panel width, 20-45% |
| Text slider (cFont) | Sets the demo chat text size, 1.0-2.2 times |
| Background slider (cBg) | Sets the demo chat panel background opacity, 0-95% |
| Side: Left / Right | Places the demo chat panel on the left or right |
| Animation: On / Off | Turns the demo chat's scroll animation on or off |
| Export chips: MP4, Green screen, Shorts, Watch page, chat.json | Selects which export format the export panel describes |
| "What's in this clip?" disclosure | Expands a description of the sample clip |
| "Every click, in order" link | Goes to the first-chat help article |
| Sign-in help link (note) | Goes to the magic-link help article |
| "What leaves your computer" link | Jumps to the privacy section |
| "Try the crowds" link | Jumps to the crowd deck tab |
| "Every format, by plan" link | Jumps to the export deck tab |
| Open Make with the sample (tour) | Opens Make with the sample clip and starts the tour (?tour=1) |
| Timing chart disclosure | Expands the five-minute chat timing chart |
| Story chips (per theme) | Picks a theme on the story chart; hover or focus also picks it |
| Reset demo button | Clears the real-viewers demo back to its starting state |
| Comment name field | Types the viewer name shown in chat (22 characters max) |
| Comment message box | Types the comment (180 characters max, live count) |
| Send comment button | Submits the demo comment for review |
| Review it in the queue button | Jumps to the review queue after sending |
| Send another button | Clears the form to send another comment |
| Queue rows | Shows demo comments from each source in the queue |
| Show-in-chat log rows | Jumps the demo chat to a logged comment |
| Source: Drop page checkbox | Turns the drop page source on in the demo |
| Source: Paste or CSV checkbox | Turns the paste or CSV source on in the demo |
| Source: Premiere chat replay checkbox | Turns the Premiere chat replay source on in the demo |
| Source: Discord /slop checkbox | Turns the Discord source on in the demo |
| Source: YouTube comments checkbox | Turns the YouTube comments source on in the demo |
| Source: Webhook checkbox | Turns the webhook source on in the demo |
| Source set-up links (six) | Opens the matching technical setup section |
| Plan radios: Free / Creator / Pro | Picks the plan the demo pretends you are on (roving arrow keys) |
| Always-on checkbox (locked) | Shows the always-on source; cannot be unticked |
| Labelling in full link | Goes to the AI labelling help article |
| See every plan link | Goes to the pricing page |
| Video length slider (costLen) | Sets the video length, 1-180 minutes, for the cost estimate |
| Cost segments 0-4 | Picks how many restyles the cost estimate includes |
| Top up 150 min note | Shows the top-up offer and its price |
| FAQ: Is this allowed on YouTube? | Expands the YouTube rules answer |
| FAQ: Does my video get uploaded? | Expands the upload answer |
| FAQ: What videos does it work on? | Expands the supported videos answer |
| FAQ: Can I write my own crowd? | Expands the custom crowd answer |
| FAQ: Do you have a referral program? | Expands the referral answer |
| FAQ: Which browser do I need? | Expands the browser answer |
| Final CTA: Try it free | Opens Make in demo mode with the sample clip |
| Final CTA: Sign up free | Goes to Easy setup (/start/) |
| Footer: Product links | Links to pricing, easy setup and the demo |
| Footer: Help links | Links to the help center, technical setup and contact |
| Footer: Legal links | Links to terms, privacy and refunds |
| Old-anchor redirects (inline script) | Maps old #anchors (for example #crowd, #export) to the new sections or tabs |
| Audience dial (range) | Sets the chat audience size; the room and the stops update |
| Audience stops | Jumps the audience dial to a stop (click) |
| Audience room click | Cycles the audience dial through its three stops |
| Say-it form and input | Types a line that chat answers on the page |
| Say picks | Sends one of the suggested lines to chat |
| Burst replay button | Replays the chat burst |
| Look gallery tiles | Picks one of the chat looks to preview; arrow keys move between tiles |
| Rail and stack scroll | Scrolls the four step cards; the rail button jumps to a step |
| Hover lean on buttons | Tilts the field scene toward a hovered primary button (decorative) |
| Pointer lean on the field | Moves the field scene with the pointer (decorative) |
| Crowd edge colour sync | Recolours the section edge to the crowd picked in another tab |
| Menu toggle and dropdown | Opens the nav menu and the Features dropdown; Escape closes them |

## Pricing

| feature | what it does |
|---|---|
| Checkout-cancelled notice | Says "Checkout cancelled. Nothing was charged." after a cancel |
| Plan CTA: Start free / Open the app | Free plan: opens Make if signed in, otherwise Easy setup |
| Plan CTA: Your plan / manage | Current plan: opens the billing portal |
| Plan CTA: Switch to plan | Paid user on another plan: opens the billing portal |
| Plan CTA: Get plan | Buys Creator or Pro through checkout |
| Most creators ribbon | Labels the featured plan |
| Top-up: Buy N min | Buys a one-time minute pack (subscribers) |
| Top-up locked badge | Shows "Subscribers only" when a top-up is not allowed |
| Full comparison table | Shows every plan limit side by side; screen-reader Included or Not included text |
| Comparison table scroll region | Lets keyboard users scroll the table on phones |
| Compare on hash | Opens the comparison when the URL has #compare |
| Minutes explainer | Explains how minutes reset, roll over and refund |
| Help link on minutes | Links to the minutes help article |
| Refund policy link | Links to the refund policy for money back |
| Buy after sign-in (?buy=) | Starts checkout after sign-in when the URL has ?buy=creator or pro |
| Price query (?price=) | Passes a price choice into checkout (unclear: value not read further) |

## Help center

| feature | what it does |
|---|---|
| Help search box | Filters the articles as you type (250 ms delay) |
| Help search form (Enter) | Runs the search and focuses the first match |
| Escape clears search | Clears the search box and shows everything again |
| Search result count | Says how many articles match |
| Search query (?q=) | Opens the help center with a search already run |
| Category tile: Getting started | Jumps to the getting started section |
| Category tile: Crowds and chat settings | Jumps to the crowds section |
| Category tile: Signing in | Jumps to the sign-in section |
| Category tile: Minutes and billing | Jumps to the minutes section |
| Category tile: Exports and editors | Jumps to the exports section |
| Category tile: Editor, Shorts and watch pages | Jumps to the workspace tools section |
| Category tile: Overlay placement | Jumps to the placement section |
| Category tile: Real viewers | Jumps to the real viewers section |
| Category tile: Integrations | Jumps to the integrations section |
| Category tile: Troubleshooting | Jumps to the troubleshooting section |
| Category tile: Privacy and data | Jumps to the privacy section |
| Category tile: Technical setup | Goes to the technical setup page |
| Category tile: Contact | Jumps to the contact section |
| Contact us link (top) | Jumps to the contact section |
| Article disclosures (60 articles) | Each question expands to its answer; deep links open them |
| Article: Copy link | Copies a link to this article to the clipboard |
| Article: Did this answer it? Yes | Shows a thank-you message |
| Article: Did this answer it? No | Shows a message and a Contact us link |
| Deep link (#article-id) | Opens and focuses the article named in the URL hash |
| Technical-setup matches list | Lists matching technical setup sections in search results |
| No-results message | Shows "nothing matches" with a Contact us link |
| Contact card (open by default) | Shows how to reach a human |
| Command palette Help articles | Search entries for each article and section (Ctrl+K) |

## Technical setup

| feature | what it does |
|---|---|
| Technical search box | Hides sections that do not contain every word typed |
| Technical search form (Enter) | Runs the filter and focuses the first matching section |
| Search result count | Says how many sections match |
| Search query (?q=) | Opens with a filter already applied |
| Code block copy buttons | Copies each code example to the clipboard |
| Code block keyboard focus | Makes long code blocks focusable and named for keyboards |
| Wide table scroll region | Makes wide tables scrollable by keyboard |
| On-this-page links (13) | Jump to each technical section |
| How it all fits (data flow) | Diagram of what the browser, server and OpenAI each do |
| Discord section | Install, link codes, commands and troubleshooting for /slop |
| YouTube comment import section | How to import public comments from a video |
| Webhook API section | Request, response, and no-code tool examples |
| Paste and CSV section | Accepted line and CSV formats |
| Premiere chat replay section | yt-dlp command and replay rules |
| Chat settings section | Table of chat settings, audiences, moments and safety levels |
| chat.json format section | Fields in chat.json and its plan |
| Overlay settings section | Overlay keys and sizes |
| Green-screen keying section | How to key the green-screen export |
| Python CLI section | Commands, flags and examples |
| Plan limits section | Per-plan limits table |
| Privacy and data flow section | What leaves the browser and what the server keeps |
| Empty-search message | Says nothing matches and links to Help |

## Easy setup wizard

| feature | what it does |
|---|---|
| Setup JavaScript notice | Says setup needs JavaScript and links the technical setup and Community |
| Step rail links (7 steps) | Jumps to Sign in, What you make, Your channel, Your community, Bio link, First chat, Done |
| Technical setup link (rail) | Opens the full technical setup page |
| Back button | Goes to the previous step |
| Skip button | Skips the current step; it stays in the list to do later |
| Continue button | Saves the step and moves on |
| Sign in or sign up button | Opens the sign-in form on the account step |
| Sign-in form | Email sign-in link for the account step (shared form) |
| Content preset radios (what you make) | Picks the content preset for the first chat |
| Change channel button | Edits the channel choice from the summary |
| Drop page switch (role=switch) | Opens or closes the drop page for comments |
| Add to Discord button | Starts the Discord app install (creator and Pro) |
| Link with a code (Discord) | Opens Community to link Discord with a code |
| Paste or CSV Open link | Opens the paste or CSV import in Community |
| Webhook Open link (Creator and Pro) | Opens the webhook setup in Community |
| Plan lock notice | Says which integrations need Creator or Pro, with See plans |
| Open drop page button | Creates the drop page and goes to the bio link step |
| Choose a different name button | Returns to the channel step to pick another name |
| Drop page link field (read-only) | Shows your drop page link; selects all on focus |
| Open your page link | Opens your drop page in a new tab |
| Save QR button | Downloads the drop page QR code as a PNG |
| First chat card (preset) | Opens Make with the chosen preset and sample or own video |
| Use my own video instead link | Opens Make with your own video (sign-in needed) |
| Sign in to use your own video link | Signs in before using your own video |
| Channel search form (YouTube link or @handle) | Looks up your channel from a link or handle |
| Find my channel button | Submits the channel lookup |
| Type it in by hand link | Switches to typing the channel name manually |
| Look up my channel instead link | Returns to the channel lookup |
| Not you? button | Discards the found channel and asks again |
| Display name field | Sets the display name for the drop page (40 characters) |
| Your page handle field | Sets the drop page handle; alternatives shown as buttons |
| Handle alternative buttons | Picks a suggested handle |
| Import comments from your latest video button | Imports public comments from the latest YouTube video |
| Teaser form: What's your next video? | Posts a teaser for viewers to predict |
| Post it button | Submits the teaser |
| Do it now links (open steps) | Goes straight to each unfinished step |
| Next-step cards | Links to the next suggested Community or Make pages |
| Discord result notice (?discord=) | Shows the result of the Discord install |
| Setup step deep links (#step) | Opens the step named in the URL hash; back and forward work |
| Command palette setup steps | Lists each setup step under Go to (Ctrl+K) |
| Setup nudge (Make and Community) | Shows a dismissible "Finish setup" strip linking back here |
| Setup progress saved per account | Remembers finished and skipped steps on the server |

## Make

| feature | what it does |
|---|---|
| Sign-in gate (signed out) | Shows the sign-in form, Easy setup and the demo instead of Make |
| Loading message | Shows "Loading" while the account is checked |
| Paused-jobs notice | Says new jobs are paused for a moment; previews still work |
| Setup nudge strip | Shows a dismissible Finish setup strip |
| Show me around tour offer | Offers the 6-step tour once: Show me around, or Skip |
| Flow bar: 1 Pick your video | Jumps to the file picker or the file details |
| Flow bar: 2 Crowd and look | Jumps to the Style tab |
| Flow bar: 3 Make the chat | Jumps to the Make the chat panel |
| Flow bar: 4 Edit and export | Jumps to Edit or Export |
| Empty stage: Pick the video button | Opens the file picker |
| Empty stage: Try the sample clip button | Loads the bundled 45-second sample clip with a fixture chat |
| Empty stage: Take the tour button | Starts the 6-step tour |
| Empty stage: Easy setup link | Shown to new accounts that never opened setup |
| Drag and drop a video | Drops a video file anywhere on the page to load it |
| File input (video picker) | Picks a video: MP4, MOV, MKV or WebM |
| Video player | Plays your video with the chat overlay drawn on it |
| Player native controls | Plays, pauses, seeks and sets volume on the video |
| Sample tag | Says "Sample chat" until you make your own |
| Chat note under player | Says your chat appears here after you press Make the chat |
| Timeline strip (canvas slider) | Click or drag to seek; shows chat per moment and real comments |
| Timeline keys (arrows, Home, End) | Moves the playhead from the keyboard |
| Timeline story chips | Jumps to a story beat (bit) on the timeline |
| Timeline legend | Explains chat per moment, real comments, pins and best bit |
| Change video button | Opens the file picker to swap the video |
| Shortcuts button (?) | Opens the keyboard shortcuts dialog |
| Tour button | Replays the 6-step tour |
| Make the chat button | Uploads the video and makes the chat (uses minutes) |
| Cancel upload button | Cancels the upload before it finishes; nothing is charged |
| Restyle as [crowd] button | Writes a new version with the picked crowd; included or paid |
| Publish button (watch page) | Opens the publish dialog for the current version |
| New video button | Starts over with another video |
| Versions chips (#n crowd) | Switches to an earlier or newer version of the chat |
| Versions note | Shows restyles left or the cost of an extra restyle |
| Pipeline message (live progress) | Shows upload progress, time left and what the server is doing |
| Watch it think steps | Shows the six steps of a run as they happen (display only) |
| Chat-ready box: Watch it | Plays the chat from the start |
| Chat-ready box: Edit lines | Opens the Edit tab |
| Chat-ready box: Another crowd | Opens the Style tab |
| Chat-ready box: Make Shorts | Opens the Shorts tab |
| Chat-ready box: Export | Opens the Export tab |
| Chat-ready box: close | Hides the chat-ready box |
| Live start (best bit) | Starts playback at the best moment after the first chat is made |
| Live Play button | Starts playback if the browser blocked autoplay |
| Live From the start button | Restarts the chat from 0:00 |
| Best-bit star marker | Marks the best moment on the timeline |
| Cast sheet: regulars cards | Shows the cast; click one to jump to their moment |
| Meet your regulars (deal) | Deals the cast cards once when the chat is ready |
| Pipeline Make action errors | Shows an error with Try again, Get more minutes, Dismiss, Help |
| Get more minutes link | Goes to Account plan and minutes |
| Quick actions bar (small screens) | Pins the main action and Export to the bottom on phones |
| Tabs: Style | Opens the crowd and content presets |
| Tabs: Chat | Opens the room, chat settings and analysis |
| Tabs: Look | Opens the chat look and placement |
| Tabs: Real | Opens real viewer comments and the replay file |
| Tabs: Edit | Opens the chat editor |
| Tabs: Shorts | Opens the Shorts panel |
| Tabs: Export | Opens the export panel |
| Tabs keyboard | Arrow keys move between tabs (initTabs) |
| What are you making? presets (cards) | Applies a content preset: context, chat spot, crowd and look; undoable |
| Preset undo bar | Undoes the last content preset |
| Who's in chat? crowd grid (radio) | Picks the crowd; eight preset crowds plus custom ones |
| Crowd info tip | Explains that you can restyle a video with another crowd later |
| Custom styles grid | Lists your custom crowds; pick one to use it |
| Edit custom crowd button (per crowd) | Opens the custom style dialog for that crowd |
| New custom style button | Opens the dialog to write a new crowd (Creator and Pro) |
| Custom style dialog: Name | Names the custom crowd (40 characters, required) |
| Custom style dialog: Panel sub-label | Sets the sub-label shown on the panel (required) |
| Custom style dialog: Based on | Picks the preset crowd this one starts from |
| Custom style dialog: Accent colour | Sets the accent colour of the crowd |
| Custom style dialog: Voice | Describes how the crowd talks, 10-800 characters (required) |
| Custom style dialog: Rules | Adds up to eight rules, one per line |
| Custom style dialog: Filler messages | Adds comma-separated filler lines (lol, W) |
| Custom style dialog: Delete | Deletes the custom crowd (edit only) |
| Custom style dialog: Cancel and Save, close X | Closes without saving, or saves the crowd |
| Room: Audience (5 radios) | Sets audience size: Tiny, Small, Medium, Big or Huge |
| Room: Regulars slider | Sets how tight the regulars are, 0-100% |
| Room: Humour slider | Sets how many lines try to be funny, 0-100% |
| Room: Line length slider | Sets how long chat lines are, 0-100% |
| Room from line and Reset | Shows the crowd the room started from; Reset returns to it |
| See the room preview | Shows a sample of the room before you restyle |
| Advanced disclosure | Expands helpfulness, language, safety, names and chat moments |
| Helpfulness slider | Sets how often chat gives real tips, 0-100% |
| Language select | Picks the chat language (auto or 18 languages) |
| Safety radios: Standard, Strict | Picks the safety filter level for the chat |
| Who chat can name (Anyone, Only you) | Keeps other people's names out of the chat when set to Only you |
| Running jokes and lore toggle | Turns running jokes, lore and copypasta on or off (callbacks) |
| Regulars with storylines toggle | Turns regular storylines, bets and rivalries on or off (arcs) |
| Chat moments: All on / All off | Turns every chat moment type on or off |
| Chat moments checkboxes (16 types) | Turns one moment type on or off (first, latecomers, leavers, questions, polls, backseat, settings, clips, emotes, agree, copypasta, threads, mod) |
| Room cost line and Restyle button | Says what a change costs on an analysed video; restyles it |
| Spam waves checkbox | Turns emote spam waves on big moments on or off |
| Chat speed slider (density) | Sets AI message rate, 0.2-3.0 times |
| Filler slider | Sets filler message rate (lol, W, emotes), 0-3 times |
| Reaction delay slider | Sets how long chatters wait before typing, 0-10 s |
| Typing speed slider | Sets typing speed, 2-20 characters per second |
| Stream delay slider | Adds lag like a real stream, 0-10 s |
| What chat calls you (streamer) | Sets the name chat uses for you; blank means "bro" |
| Your pronouns select | Sets pronouns chat may use; blank avoids gendered words |
| Extra instructions textarea | Adds free-text instructions for the chat writer (300 characters) |
| Frame interval slider | Sets seconds between sampled frames, 3-10 s (locked after analysis) |
| What is the video? field | Describes the video for the AI (120 characters, locked after analysis) |
| Reset chat settings button | Returns the chat settings to the crowd's room, with Undo |
| Analysis locked badge | Shows analysis settings are fixed for this video |
| Look: chat look gallery (8 skins) | Picks one of eight looks: replay, purple, bubbles, floating, daylight, terminal, arcade, comic |
| Customise this look (disclosure) | Opens font, colour, animation and option controls |
| Font select | Picks the chat font: Noto, Inter, Nunito, JetBrains Mono, Press Start 2P, Bangers |
| Name colours select | Sets name colours: by role, a colour per chatter, or one colour |
| Name colour picker | Picks the single name colour (shown when One colour is set) |
| Text colour picker | Picks the chat text colour |
| Panel colour picker | Picks the panel background colour |
| Animation select | Sets the animation: smooth scroll, fade in or none |
| Look style sliders (text size, line spacing, corner radius, outline, bubble opacity) | Sets font size, line spacing, corner radius, text outline and bubble opacity |
| Message bubbles checkbox | Puts every message in its own pill |
| name: message checkbox | Shows names as "name: message" |
| Timestamps checkbox | Shows a time before each message |
| Badges checkbox | Shows role badges next to names |
| Fade old lines checkbox | Fades the oldest lines out at the top |
| Placement presets (buttons) | Moves the panel to a placement preset; Undo |
| Side: Left / Right radios | Moves the panel to the left or right side |
| Placement sliders: Width, Top edge, Bottom edge, Edge margin, Text size, Panel opacity | Sizes and places the panel; values are fractions of the video |
| Animation speed slider | Sets animation speed, 0-600 ms |
| Avatars checkbox | Shows or hides chatter avatars |
| Animate checkbox (hidden) | Turns animation on or off; kept for the sync |
| Sub-label field | Sets the sub-label under the title (40 characters); empty uses the crowd name |
| AI SLOP LIVECHAT label (always shown) | Shows the AI label on every overlay; not removable |
| Reset overlay button | Returns the look and placement to the default, with Undo |
| Real: source "All approved, not used yet" | Weaves approved, unused viewer comments into the chat |
| Real: source "From one post" | Weaves approved comments from one of your posts into the chat |
| Real: source "None" | Uses no real viewer comments: pure AI chat |
| Real post select | Picks which post's comments to use (shown for From one post) |
| Review pending comments link | Goes to Community comments to approve or reject |
| Replay file help | Explains how to get the YouTube live chat replay file |
| Replay file picker (.json) | Loads a Premiere or YouTube live chat replay file (20 MB max) |
| Replay offset (seconds) | Shifts the replay in time, in seconds (step 0.5) |
| Remove file button | Removes the replay file |
| Chat editor: search | Finds a message or chatter (60 characters) |
| Chat editor: Found counter | Shows how many messages match the search |
| Chat editor: Follow video checkbox | Keeps the list scrolled to the playhead |
| Chat editor: Undo | Undoes the last edit (Ctrl+Z) |
| Chat editor: Redo | Redoes the last undone edit (Ctrl+Shift+Z or Ctrl+Y) |
| Chat editor: Save edits | Saves the edits as a new version (Ctrl+S) |
| Chat editor: Autosave checkbox | Saves your edits a few seconds after you stop typing |
| Chat editor: Retry (save error) | Tries the save again after a failure |
| Chat editor: Keyboard tips | Lists the list keys: arrows, Enter, Delete, P, brackets |
| Chat editor: Add a message (who + name + text + Add) | Adds a line at the playhead as a chatter or as you (N shortcut) |
| Chat editor: Type as select | Picks which chatter the new line is typed as |
| Chat editor: your name field | Sets your name in chat for the new line (16 characters) |
| Chat editor: Add button | Adds the typed line at the playhead |
| Chat editor: message list | Lists every line; click to select, arrow keys to move |
| Chat editor: line time button | Plays from that line's time |
| Chat editor: Edit line button | Opens the line for text and chatter changes (Enter) |
| Chat editor: Pin line button | Pins the line at the top of the chat (P) |
| Chat editor: Delete line button | Deletes the line (Delete; undoable) |
| Chat editor: edit line save and cancel | Saves the edited line (Enter) or cancels (Escape) |
| Chat editor: chatter select (edit) | Changes which chatter a line belongs to |
| Chat editor: Pinned list | Shows pinned lines and how long each pin shows |
| Chat editor: pin end select | Sets when a pin stops showing (a time or the end) |
| Chat editor: Unpin button | Removes a pin |
| Chat editor: Redo this part (from / to) | Rewrites one stretch with the AI (2 s to 2 min); real comments and your lines stay |
| Chat editor: Playhead plus or minus 15 s | Fills the redo range around the playhead |
| Chat editor: Redo this part button | Runs the redo; shows the cost first (minutes) |
| Chat editor: no-chat empty state | Says pick a video or make the chat first, with the right button |
| Shorts: size select | Picks 1080 x 1920 (Creator and Pro) or 720 x 1280 |
| Shorts: fit radios | Crops to fill or letterboxes the frame |
| Shorts: chat position select | Places the chat high, middle or low |
| Shorts: green-screen checkbox | Exports the chat and caption on green instead of video |
| Shorts: Find moments again | Re-finds suggested moments from chat peaks |
| Shorts: Clip from the playhead (30 s) | Adds a 30-second clip starting at the playhead |
| Shorts: start and end numbers | Sets a clip's start or end in seconds (min length enforced) |
| Shorts: use the playhead buttons | Sets a clip's start or end to the playhead |
| Shorts: crop position slider | Moves the crop window left or right |
| Shorts: hook caption field | Adds a caption at the top (90 characters) |
| Shorts: Export Short / Export green-screen button | Exports the clip as a vertical MP4 |
| Shorts: Play / Pause preview | Previews a clip with the chat |
| Shorts: Remove clip (undoable) | Removes a clip from the list |
| Shorts: Cancel export | Stops a Short export |
| Export: Video with chat (kind radio) | Exports your video with the chat burned in as MP4 |
| Export: Green-screen overlay (kind radio, Creator) | Exports the chat as a green-screen MP4; Creator plan |
| Export: chat.json (kind radio) | Downloads the raw timed messages as a JSON file |
| Export: Resolution select | Picks resolution up to your plan's limit (source, 2160p to 480p) |
| Export: Max fps select | Picks 30 or 60 frames per second (60 needs Creator) |
| Export: Whole video / Custom range | Exports the whole video or a chosen range |
| Export: Start and End (seconds) | Sets the custom range start and end |
| Export: use current time buttons | Sets start or end to the current playhead time |
| Export: solid panel checkbox | Makes the green-screen panel solid (cleaner key) |
| Export MP4 button | Starts the export and downloads it when done |
| Export progress and Cancel | Shows export progress with a Cancel button |
| Export result: Download again | Downloads the finished file again |
| Export: save straight to disk (long exports) | Streams exports over 150 s to a file in Chrome or Edge |
| Export: Try again on failure | Retries a failed export |
| Export support notice | Says why this browser cannot export, or that you need a video |
| Export gate note | Says which resolution and fps your plan allows |
| Publish dialog: YouTube link | Pastes the YouTube link the chat sits beside |
| Publish dialog: Title | Sets the watch page title (100 characters, optional) |
| Publish dialog: Chat offset | Sets where the chat's 0:00 falls in the YouTube video |
| Publish dialog: Layout radios | Places the chat beside the video or over it |
| Publish dialog: Publish or Update page | Creates or updates the watch page |
| Publish dialog: Unpublish | Takes the watch page down after a confirm |
| Publish dialog: Copy link | Copies the watch page link |
| Publish dialog: Close | Closes the dialog |
| Keyboard: Space or K | Plays or pauses the video (when the video is loaded) |
| Keyboard: J and L | Jumps back or forward 5 seconds |
| Keyboard: E | Opens the Edit tab |
| Keyboard: N | Opens the Edit tab and a new message at the playhead |
| Keyboard: P | Pins the selected or current chat message |
| Keyboard: Delete or Backspace | Deletes the selected chat message (undoable) |
| Keyboard: [ and ] | Moves the selected message 0.5 s earlier or later |
| Keyboard: ? | Opens the shortcuts list |
| Keyboard: Ctrl+S | Saves chat edits, not the browser page |
| Keyboard: Ctrl+Z and Ctrl+Shift+Z or Ctrl+Y | Undoes and redoes chat edits |
| Shortcuts dialog | Lists playback, chat editor and anywhere shortcuts |
| Make page query: ?demo=1 | Runs Make with fake data and no server |
| Make page query: ?demo=0 | Leaves demo mode |
| Make page query: ?sample=1 | Loads the sample clip on open |
| Make page query: ?tour=1 | Starts the tour once the sample is in |
| Make page query: ?job=ID | Reopens a saved job |
| Make page query: ?preset=ID | Applies a content preset once (from Easy setup) |
| Make page query: ?video=URL | Loads a video from a URL (local dev server only) |
| Make page query: ?plan=free/creator/pro (demo) | Pretends the demo is on a plan |
| Dev hooks window.__ws, __lastExport | Test hooks, local dev host only (not a user feature) |

## Community dashboard

| feature | what it does |
|---|---|
| Section nav: Comments | Opens the comment queue |
| Section nav: Integrations | Opens comment sources (Discord, YouTube, paste, webhook) |
| Section nav: Drop page | Opens the drop page settings |
| Section nav: Posts | Opens posts that ask viewers for predictions |
| Section nav: Videos | Opens the list of your videos and their chats |
| Section hash routing (#comments, #integrations, #profile, #posts, #jobs) | Routes to a section from the URL hash |
| Keyboard shortcuts button | Opens the comment shortcut list |
| Comment status filter: Pending | Shows comments waiting for review (default) |
| Comment status filter: Approved | Shows approved comments |
| Comment status filter: Rejected | Shows rejected comments |
| Comment status filter: All | Shows every comment |
| Comment search box | Filters comments by name or text; Escape clears, Enter goes to the list |
| Source filter select | Filters comments by source (drop page, paste, Discord, YouTube, webhook, replay) |
| Post filter select | Filters comments by post, or All posts |
| Not used in a video yet checkbox | Shows only approved comments not yet used |
| Clear filters button | Resets source, post, unused and search filters |
| Approved, not used pile | Filters to approved comments not used in a video |
| Select all checkbox | Selects or clears every comment on the page |
| Per-comment select checkbox | Selects one comment; Shift-click selects a range |
| Bulk Approve | Approves the selected comments |
| Bulk Reject | Rejects the selected comments |
| Bulk Delete | Deletes the selected comments (undoable for a few seconds) |
| Clear selection button | Clears the selection |
| Comment Approve button | Approves one comment |
| Comment Reject button | Rejects one comment |
| Comment Delete button | Deletes one comment |
| Comment Block button | Blocks the author: pending rejected, future comments dropped |
| Load more button | Loads the next page of comments |
| Comment keys J / K | Moves to the next or previous comment |
| Comment key X | Selects or unselects the current comment; Shift-X selects a range |
| Comment key A | Approves selected (or current) comment |
| Comment key R | Rejects selected (or current) comment |
| Comment key Delete or # | Deletes selected (or current) comment |
| Comment key U or Ctrl+Z | Undoes the last comment action |
| Comment key / | Focuses the search box |
| Comment key Escape | Clears the selection |
| Comment key ? | Opens the comment shortcut list |
| Single-key shortcuts on checkbox | Turns single-key comment shortcuts on or off; remembered |
| Shortcut list dialog | Lists every comment key, with a Close button |
| Discord: Add to Discord link | Opens Discord's Add app page (demo shows a notice) |
| Discord: Generate code / Get a new code | Makes a link code for /slop-link |
| Discord: Server name save | Saves the server name shown to viewers |
| Discord: Unlink button | Unlinks the Discord server |
| YouTube import: video link field and Import comments | Imports the top public comments from one of your videos or Shorts |
| Paste or CSV: file picker | Picks a .csv or .txt file of comments |
| Paste or CSV: Import button | Imports pasted or picked comments as pending |
| Webhook: Create webhook URL | Creates the webhook URL for Zapier, Make or n8n |
| Webhook: reveal URL toggle | Shows or hides the webhook URL secret |
| Webhook: Make a new URL | Rotates the webhook secret |
| Webhook: Turn off | Turns the webhook off |
| Webhook: hide after copy | Hides the secret again |
| Drop page: view page link | Opens your public drop page in a new tab |
| Drop page: your link field (read-only) | Shows your drop page link |
| Drop page: Copy link | Copies the drop page link |
| Drop page: Handle field | Sets your handle (3-30 letters, digits, _ or -); live check |
| Drop page: Display name | Sets the name shown on the page (40 characters) |
| Drop page: Bio | Writes a bio, 300 characters, with live count |
| Drop page: Avatar image URL | Sets an avatar image link (checked on blur) |
| Drop page: Avatar colour | Sets the avatar colour used when there is no image |
| Drop page: Drop page open checkbox | Opens or closes the drop page to new comments |
| Drop page: Show approved comments checkbox | Shows approved comments on the public page |
| Drop page: Save button | Saves the drop page settings |
| Drop page: Discard changes button | Reverts unsaved changes (appears only when changed) |
| Posts: Title field | Sets the post title (100 characters, required) |
| Posts: Text field | Adds optional text, 1000 characters, with live count |
| Posts: Open for comments checkbox | Opens or closes comments on a new post |
| Posts: Publish post button | Publishes the post to the drop page |
| Posts: Cancel edit button | Stops editing a post |
| Posts: Edit button (per post) | Loads the post into the form |
| Posts: Close comments / Reopen comments (per post) | Closes or reopens comments on one post |
| Posts: Delete (per post) | Deletes a post after a confirm |
| Posts: comment counts link | Opens the comment queue filtered to that post |
| Videos: New video link | Opens Make |
| Videos: sortable column headers | Sorts the video table by a column |
| Videos: Delete button (per video) | Deletes a video and its chats after a confirm |
| Dashboard query: ?status= ?source= ?post= ?unused= ?q= | Opens the comment queue with those filters set |
| Integrations info tips | Explain what viewers are told and what is imported |

## Account

| feature | what it does |
|---|---|
| Account sections nav: Plan and minutes | Jumps to the plan section |
| Account sections nav: Usage | Jumps to the usage table |
| Account sections nav: Watch pages | Jumps to your watch pages |
| Account sections nav: Invite creators | Jumps to the referral card |
| Account sections nav: Your data | Jumps to data export and sign-in |
| Account sections nav: Sign-in | Jumps to sign-out |
| Upgrade to Creator button | Starts Creator checkout ($9 a month) |
| Compare plans link | Opens the pricing page |
| Buy 150 min button | Starts a 150-minute top-up checkout ($10) |
| Manage billing and invoices button | Opens the billing portal |
| Plan limit chips | Shows your plan's limits and minute sources |
| How minutes work link | Opens the minutes help article |
| Usage table: job links | Opens the video in Make for each usage row |
| Watch pages: Open | Opens a watch page in a new tab |
| Watch pages: Copy link | Copies a watch page link |
| Watch pages: Edit in Make | Opens the video in Make |
| Watch pages: Unpublish | Takes a watch page down after a confirm |
| Try again (watch pages load error) | Reloads the watch pages list |
| Referral card: copy link | Copies your referral link |
| Referral card: rewards and stats | Shows what each paying invite earns and how invites are going |
| Download my data button | Downloads everything we hold about you as a file |
| Sign out button | Signs out of this browser |
| Delete my account button | Opens the delete dialog |
| Delete dialog: download your data link | Downloads your data before deleting |
| Delete dialog: type your email to confirm | Requires the exact account email before delete is enabled |
| Delete dialog: Keep my account | Cancels the delete |
| Delete dialog: Delete my account | Deletes the account, cancels any subscription, and signs out |
| Checkout and portal result notices | Shows payment received or demo billing notices |
| Sign-in form (signed out) | Asks for your email to sign in |
| Query: ?checkout= | Shows the checkout result after returning from Stripe |
| Query: ?portal=demo | Shows the demo billing notice |

## Drop page

| feature | what it does |
|---|---|
| Closed drop page notice | Says the page is not taking comments, with a What is AI Slop Livechat link |
| Not found page | Shows "Not found" when the handle does not exist |
| Post picker: General | Sends the comment to no particular post |
| Post picker: one button per open post | Sends the comment as a prediction for that post |
| Up next card: Predict | Opens the form to reply to the newest post |
| Also asking: Reply buttons | Replies to another open post |
| Comment name field | Sets the name shown in chat (22 characters, required) |
| Comment message box | Writes the comment (180 characters, required) |
| Hidden website field (anti-spam) | Hidden honeypot field; humans leave it empty |
| Consent line | Says your name and message may appear in the video, with a check mark |
| Send comment button | Sends the comment for the creator to review |
| Send another button | Clears the form to send another comment |
| Personal-info check | Refuses an email address or phone number in the name or message |
| Rate-limit and busy messages | Says you are sending too quickly, or that the page is full |
| Already in chat list | Shows comments already in chat, general and per post |
| Live chat preview | Shows a sample chat moving alongside the form |
| Made with AI Slop Livechat link | Goes to the home page |
| Privacy and Terms links | Go to the legal pages |
| Handle from the URL (/c/{handle} or ?h=) | Picks which creator's drop page to show |

## Watch page

| feature | what it does |
|---|---|
| Home logo link | Goes to the home page |
| Open on YouTube link | Opens the YouTube video in a new tab (hidden until loaded) |
| Try it free link | Opens Make in demo mode |
| Creator link | Goes to the creator's drop page |
| Want to be in the next video? link | Goes to the creator's drop page to leave a comment |
| Chat over the video checkbox | Switches the chat between beside and over the video |
| Read chat as text (details) | Opens a plain text list of the chat |
| Read new messages aloud checkbox | Makes the text list a polite live region for screen readers (off by default) |
| Chat hype map buttons | Jump to the loudest moments and real comments |
| Hype map keyboard arrows | Moves between hype map moments with arrow keys |
| Hype map click | Seeks the video to the clicked moment |
| Real comment share cards | Opens a share card for a real moment in chat |
| Share card: Share button | Opens the system share sheet with the card |
| Share card: Save image link | Downloads the card PNG |
| Share card: Copy link button | Copies the link that opens the video at that moment |
| Share card: close button | Closes the card |
| Share card: click on backdrop | Closes the card |
| Watch page: video player | Plays the YouTube video with the chat replayed beside it |
| Watch page: player error messages | Explains a blocked, private, removed or non-embeddable video |
| Chat starts when you press play | Holds the chat until the video plays |
| Watch page: layout switch by screen width | Puts the chat below the video on phones |
| Watch page: ?s= or /w/{slug} | Opens the watch page for that slug |
| Watch page: ?demo=1 | Shows the sample watch page with a demo banner |
| Watch page: ?t= | Starts the video at that time |
| Watch page: ?layout=overlay (demo) | Shows the demo with the chat over the video |
| Watch page: ?debug=1 (local dev only) | Exposes a debug handle; not a user feature |

## Owner admin

| feature | what it does |
|---|---|
| Sign in link (signed out) | Goes to sign-in for the owner account |
| Auto-refresh every minute switch | Turns the once-a-minute refresh on or off |
| Refresh now button | Reloads all stats now |
| Pause free generations switch | Blocks new free jobs and restyles (503) until switched off |
| Pause all generations switch (danger) | Blocks every new job and restyle, paid too, after a confirm |
| Economy mode switch | Switches new chats to cheaper models, with margin alarm |
| Send test alert button | Sends a test owner alert email |
| Back up now button | Starts a database backup now |
| Copy waitlist emails button | Copies the waitlist emails to the clipboard |
| Stat cards: users, paying, MRR, revenue, margin, spend, minutes, worker | Shows headline numbers for the business |
| Daily table: sign-ups, jobs, spend, revenue | Shows the last few days of numbers |
| Jobs, costs and sales tables | Shows jobs, costs, invoices and top-ups |
| Comments and watch pages tables | Shows comment counts, watch pages and referrals |
| Errors table (7 days) | Lists errors and when they were last seen |
| Sign-ups, waitlist, backups and alerts status | Shows sign-up mode, backups, off-site copy and owner alerts |
| Access check | Says sign in with the owner account, or not an owner account |

## Shared header, footer and chrome

| feature | what it does |
|---|---|
| Skip to content link | Jumps keyboard focus past the header to main |
| Header logo: AI SLOP LIVECHAT | Goes to the home page |
| Public nav: How it works | Goes to the home page How it works section |
| Public nav: Pricing | Goes to the pricing page |
| Public nav: Help | Goes to the help center |
| Product nav: Make | Goes to Make (signed in) |
| Product nav: Community | Goes to Community (signed in) |
| Product nav: Account | Goes to Account (signed in) |
| Product nav: Help | Goes to the help center (signed in) |
| Features dropdown (six links) | Opens crowds, looks, exports, real viewers, Discord and YouTube, chat editor |
| Features dropdown: Try it free | Opens the demo |
| Features dropdown: Set up your channel | Opens Easy setup |
| Search button (header) | Opens the command palette |
| Sign in button (signed out) | Goes to sign-in with a return link |
| Try it free button | Opens the demo |
| Mobile menu button | Opens the mobile nav (Escape closes) |
| Mobile Search button | Opens the command palette from the menu |
| Mobile Sign in link | Goes to sign-in from the menu |
| Mobile Sign out button | Signs out from the menu |
| Minutes meter | Shows minutes left by plan; opens Account |
| Account menu button | Opens the account menu (Escape closes; click outside closes) |
| Account menu: Account and billing | Goes to Account |
| Account menu: Plans and pricing | Goes to pricing |
| Account menu: Help center | Goes to help |
| Account menu: Sign out | Signs out |
| Demo banner | Says demo mode, nothing leaves the browser |
| Exit demo link | Turns demo mode off (?demo=0) |
| Footer: Product column | Pricing, Easy setup, Try it free |
| Footer: Help column | Help center, technical setup, contact |
| Footer: Legal column | Terms, privacy, refunds |
| Footer nav landmark | Same three links in a footer landmark on every page |
| Command palette (Ctrl+K or Cmd+K) | Opens search for pages, help articles and actions |
| Command palette search box | Filters commands and articles as you type |
| Command palette arrow keys | Moves the highlighted result up or down |
| Command palette Page Up and Page Down | Jumps six results at a time |
| Command palette Enter | Opens the highlighted result |
| Command palette Escape | Closes the palette |
| Palette command: Home | Goes to the home page |
| Palette command: Pricing | Goes to pricing |
| Palette command: Help center | Goes to help |
| Palette command: Help, Technical setup | Goes to technical setup |
| Palette command: Try the demo | Opens the demo |
| Palette commands: Make, Community, Account, Easy setup | Signed-in pages (four commands) |
| Palette commands: Comments, Integrations, Posts, Drop page, Videos | Community sections (five commands) |
| Palette command: Terms, Privacy, Refund policy | Legal pages (three commands) |
| Palette command: Sign out or Sign in | Signs out, or goes to sign-in |
| Palette command: See plans and upgrade | Goes to pricing |
| Palette command: Copy link to this page | Copies the page link |
| Palette command: Turn animations off or on | Reduces motion for this site; remembered |
| Palette command: Back to top of page | Scrolls to the top |
| Palette command: Contact support | Goes to the help contact section |
| Palette command: Exit demo mode | Turns demo mode off (demo only) |
| Palette: help articles and sections | Lists each help article and section |
| Reduce motion (site-wide) | Stills animations for this site; saved in this browser |
| Toast dismiss X | Closes a message |
| Toast action button | Runs the message's action (for example Undo) |
| Toast Escape | Closes the focused message |
| Toast pause on hover or focus | Keeps a message on screen while you read or focus it |
| Dialog close button | Closes the dialog |
| Dialog backdrop click | Closes the dialog (not when data-no-light-dismiss) |
| Dialog Escape | Closes the dialog |
| Dialog action buttons | Confirm or cancel (for example Unpublish, Keep it) |
| Tooltips (data-tip) | Shows a hint on hover or keyboard focus; Escape hides it |
| Form error summary links | Click an error to focus its field |
| Form errors on blur and input | Shows and clears field errors while you type |
| Sign-in form: Email me a sign-in link | Sends a one-time sign-in link to your email |
| Sign-in form: email field | Types your email address (required) |
| Sign-in form: Tell me when it opens | Joins the waitlist when sign-ups are closed |
| Sign-in form: sent state: Resend link | Sends a fresh link (about every 60 seconds) |
| Sign-in form: Use a different email | Returns to the email field |
| Sign-in form: Didn't get it? tips | Lists spam folder, typo and resend tips |

## Sign in

| feature | what it does |
|---|---|
| Easy setup button | Goes to the setup wizard |
| Try the demo link | Opens the demo with no account |
| Sign-in form (shared) | Email field and Email me a sign-in link button |
| Next page after sign-in (?next=) | Returns you to the page you came from |
| Sign-in error from a link (?login_error=) | Explains an expired, used, cut-off or suspended link |
| Signed-out note (?signed_out=) | Says you are signed out on this browser |
| Account deleted note (?deleted=) | Says the account was deleted |
| Other-device Continue step | Help says a Continue button signs in a second device; no web/ code found (unclear, probably server) |

## Error page

| feature | what it does |
|---|---|
| Help search form | Searches help from the 404 page |
| Search button | Runs the help search |
| Home tile | Goes to the home page |
| Try it free tile | Opens the demo |
| Pricing tile | Goes to pricing |
| Help tile | Goes to the help center |

## Small pages and redirects

| feature | what it does |
|---|---|
| /docs/ redirect | Forwards the old docs address to Technical setup |
| /how-it-works.html redirect | Forwards to the home page How it works section |
| Terms of Service page | Shows the terms (text page, built from server/legal) |
| Privacy Policy page | Shows the privacy policy with sections on data use and processors |
| Refund Policy page | Shows the refund rules |
| Style guide page (dev only, noindex) | Living design reference; not linked from public pages |

## Engine settings

Every key in DEFAULTS. "Make: yes" means the web Make page has a control for it; "Make: no" means only the CLI or the server sets it.

| feature | what it does |
|---|---|
| analysis.interval | Seconds between sampled frames (default 4.0). Make: yes |
| analysis.context | What the video is, fed to the vision model. Make: yes |
| analysis.vision_model | Vision model that reads frames (gpt-4.1-mini). Make: no |
| analysis.transcribe_model | Speech model (whisper-1), the only one with timestamps. Make: no |
| analysis.transcribe | Transcribe speech; false for music-only or silent video. Make: no |
| analysis.frame_width | Frame width in px; smaller is cheaper. Make: no |
| analysis.batch_size | Regular frames per vision call. Make: no |
| analysis.skip_static | Reuse a description for near-identical frames (0 is off). Make: no |
| analysis.max_skip | Never skip more than this many frames in a row. Make: no |
| analysis.workers | Parallel vision calls. Make: no |
| analysis.adaptive | Extra frames at sudden loud sounds. Make: no |
| analysis.story | One cheap call for summary, acts, peaks and callbacks. Make: no |
| analysis.story_model | Model for the story call (gpt-5.4-nano). Make: no |
| chat.style | Crowd preset name (brainrot by default). Make: yes (crowd) |
| chat.model | Chat writer model (gpt-5.4-nano). Make: no |
| chat.showrunner_model | Planning model for lore and regulars; blank uses chat.model. Make: no |
| chat.temperature | Writer randomness, 1.0 by default. Make: no |
| chat.audience | Room size: tiny, small, medium, big, huge or a count. Make: yes |
| chat.regulars | 0 strangers to 1 tight community with memory. Make: yes |
| chat.crowd_size | Old chatter count; only fine-tunes audience now. Make: no (migrated) |
| chat.density | Multiplier on AI-written messages. Make: yes (Chat speed) |
| chat.filler | Multiplier on free filler messages. Make: yes |
| chat.callbacks | Lore, running bits, copypasta and flashbacks on or off. Make: yes |
| chat.arcs | Regulars with stances, bets, catchphrases and rivals. Make: yes |
| chat.events | Chat moments: all, none, or a list with minus to remove. Make: yes |
| chat.humor | 0-1 share of lines that try to be funny. Make: yes |
| chat.wordiness | 0-1 line length, from terse chat to roomy jokes. Make: yes |
| chat.helpfulness | 0-1 grounded tips and answers from what is on screen. Make: yes |
| chat.language | Auto or one of 18 Latin-script languages. Make: yes |
| chat.spam_waves | Emote and W spam waves on big moments. Make: yes |
| chat.reaction_delay | Median seconds from event to typing. Make: yes |
| chat.stream_delay | Extra constant lag, like a real stream. Make: yes |
| chat.typing_cps | Median typing speed, characters per second. Make: yes |
| chat.streamer | What chat calls the creator ("bro" if empty). Make: yes |
| chat.pronouns | Pronouns chat may use; empty avoids gendered words. Make: yes |
| chat.extra | Free-text extra instructions for the writer. Make: yes |
| chat.chunk | Moments per generation call (6). Make: no |
| chat.workers | Parallel writer calls, rate-limited per model. Make: no |
| chat.seed | 0 derives a seed from the video so reruns match. Make: no |
| chat.moderate | Run OpenAI moderation over AI messages (free). Make: no |
| chat.safety | Local filter: standard or strict for young audiences. Make: yes |
| chat.names | Anyone, or only you (other names become roles). Make: yes |
| overlay.skin | Look preset from skins.json; overrides below. Make: yes |
| overlay.layout | Auto, landscape or portrait placement. Make: no |
| overlay.side | Chat panel on the right or left. Make: yes |
| overlay.width | Panel width, fraction of video width. Make: yes |
| overlay.top | Top edge, fraction of video height. Make: yes |
| overlay.bottom | Bottom edge, fraction of video height. Make: yes |
| overlay.margin | Edge margin, fraction. Make: yes |
| overlay.font_scale | Multiplier on all text sizes. Make: yes |
| overlay.opacity | Panel background opacity, 0 is no panel. Make: yes |
| overlay.panel_color | Panel background colour. Make: yes |
| overlay.radius | Panel corner radius in px at 1080p. Make: yes |
| overlay.header | Lit header strip on or off. Make: no |
| overlay.font | Font: noto, inter, nunito, mono, pixel or comic. Make: yes |
| overlay.name_weight | Name font weight (500). Make: no |
| overlay.text_weight | Message font weight (400). Make: no |
| overlay.text_size | Text size in px at 1080p. Make: yes |
| overlay.line_height | Line spacing multiplier. Make: yes |
| overlay.text_color | Message text colour. Make: yes |
| overlay.name_colors | Role colours, a colour per chatter, or one #rrggbb. Make: yes |
| overlay.colon | Show "name: message". Make: yes |
| overlay.avatars | Show chatter avatars. Make: yes |
| overlay.badges | Show role badges. Make: yes |
| overlay.timestamps | Show a time before each line. Make: yes |
| overlay.bubbles | Every message in its own pill. Make: yes |
| overlay.bubble_color | Bubble colour. Make: no |
| overlay.bubble_opacity | Bubble opacity. Make: yes |
| overlay.outline | Text outline width in px (0 off). Make: yes |
| overlay.outline_color | Outline colour. Make: no |
| overlay.fade_top | Oldest lines fade out at the top. Make: yes |
| overlay.animate | Animation on or off. Make: yes |
| overlay.anim | Scroll or fade in. Make: yes |
| overlay.anim_ms | Animation duration in ms. Make: yes |
| overlay.label | Always-shown label text (AI SLOP LIVECHAT). Make: fixed, not editable |
| overlay.label_scale | Label size; the Free plan uses a bigger label. Make: no |
| overlay.sublabel | Sub-label; empty uses the style name. Make: yes |
| overlay.fps | Overlay frame rate (30). Make: no |
| eval.judge_model | Model for the blind A/B judge in `slopchat eval`. Make: no |
| eval.judge_windows | Time windows compared per judge run. Make: no |
| eval.judge_both_orders | Judge each window in both orders to cancel bias. Make: no |
| render.encoder | auto, libx264, vaapi or nvenc. Make: no |
| render.preset | Encoder speed preset (veryfast). Make: no |
| render.crf | Quality value (20; lower is better). Make: no |
| render.audio | Copy the source audio or re-encode to AAC. Make: no |

## Server features

| feature | what it does |
|---|---|
| Magic-link sign-in | One-time email sign-in link, no password |
| Minute credits | Video minutes: reserve, settle, refund on failure |
| Stripe billing | Plan subscriptions, top-ups and the billing portal |
| Job worker | Analyses videos and writes chats in the background |
| Community drop box | Public drop page that takes viewer comments |
| Discord /slop command | Viewers type /slop in a linked Discord server |
| YouTube comment import | Imports public comments from one of your videos |
| Paste and CSV import | Adds comments from text or a CSV file |
| Webhook intake | Receives comments by POST from Zapier, Make or n8n |
| Chat editor routes | Saves versions, redoes parts, and autosaves edits |
| Watch pages | Publishes a watch-with-chat page for a YouTube video |
| Referrals | Invite links; bonus minutes when an invite pays |
| Account export and delete | Downloads all your data; deletes the account |
| Admin stats | Owner panel numbers, pause switches, economy mode |
| Nightly backups | Daily database backup, optional off-site copy |
| Owner alerts | Emails the owner when something needs attention |
| Waitlist (module only, not in README status table) | Collects emails while sign-ups are closed |
| Email sign-in rate limit (module only, not in README status table) | Limits sign-in emails per address and per client |
| Engine: 8 crowds and 8 looks | Preset crowds (styles/*.json) and looks (skins.json) |
| Engine: real-comment weaving | Mixes approved viewer comments into the chat with a check mark |
| Engine: Premiere replay import | Reads a YouTube live chat replay file |
| Engine: windowed redo and pins | Rewrites one stretch; pins a line over the video |

## CLI

| feature | what it does |
|---|---|
| analyze | Analyses a video once and caches moments.json |
| sample | Reads the vibe of a stretch as text |
| still | Renders one frame with the overlay |
| render --start --duration | Renders a preview clip of a stretch |
| render --style NAME | Re-runs the chat step with another crowd |
| generate --comments FILE | Weaves in real viewer messages from a file |
| generate --comments-offset | Shifts a Premiere replay, for example minus 120 seconds |
| render --set overlay.* | Any look or placement setting from the command line |
| styles | Lists the crowds |
| settings --style NAME | Prints the effective settings for a crowd |
| --config FILE, --set SECTION.KEY=VALUE, --style NAME | Global flags on every command |
