// @ts-check
// The fixed tables Make is built from: room sizes, chat moments, languages, what each setting does in plain
// words, and the "What is it?" presets. Mirrors slopchat (generate.py AUDIENCE, showrunner.py EVENT_TYPES and
// LANGUAGES) and v1's overlay-presets.js.

import { lock } from '../content/offer.json';

/** What a locked thing says: the offer's one lock line, the words Pricing uses (whether it's locked comes from the
 *  account's own limits). */
export const LOCKED = lock;

/** The five steps, in the order a person thinks of them. */
export const STEP_NAMES = Object.freeze(['Your video', "Who's watching", 'Watch it write', 'Fix anything', 'Get it out']);

/** slopchat/generate.py AUDIENCE: viewers, chatters, and what each size is like */
export const AUDIENCES = Object.freeze([
  { id: 'tiny', name: 'Tiny', viewers: '~8', chatters: 8, eff: 'Calm: chat talks to you by name and notices everyone. No spam walls.' },
  { id: 'small', name: 'Small', viewers: '~40', chatters: 15, eff: 'Chat talks to you and to each other. Hardly any spam.' },
  { id: 'medium', name: 'Medium', viewers: '~200', chatters: 30, eff: 'The classic mix: reactions, replies, a spam wave on big moments.' },
  { id: 'big', name: 'Big', viewers: '~2k', chatters: 45, eff: 'Fast and short: long lines get buried, spam walls on big moments.' },
  { id: 'huge', name: 'Huge', viewers: '~20k', chatters: 60, eff: 'Loud and fast: short lines, and spam walls drown the peaks.' },
]);

/** slopchat/showrunner.py EVENT_TYPES, grouped the way a person thinks of them: [group, [[id, name, example]]] */
export const EVENT_GROUPS = Object.freeze([
  ['Arrivals and goodbyes', [['first', 'First!', '"first", "hi chat" at the start'], ['latecomers', 'Latecomers', '"what did I miss?", and chat fills them in'],
    ['leavers', 'Goodbyes', '"gtg" on the way out']]],
  ['Talking with you', [['questions', 'Your questions', 'chat answers what you ask it'], ['polls', 'Polls and predictions', 'votes and bets that pay off later'],
    ['backseat', 'Backseating', 'calls and tips from the sidelines'], ['settings', 'Setup questions', '"what sens?", and someone answers']]],
  ['Crowd noise', [['clips', 'Clip calls', '"clip that 2:13"'], ['emotes', 'Emote walls', 'on the big moments'],
    ['agree', '"^" chains', 'piling on under a good line'], ['copypasta', 'Copypasta', 'pasted by several people']]],
  ['Between chatters', [['threads', 'Side threads', 'rivals and besties argue'], ['mod', 'The mod', 'calms the spam']]],
]);
export const EVENT_IDS = Object.freeze(EVENT_GROUPS.flatMap(([, items]) => /** @type {string[][]} */ (items).map(([id]) => id)));

/** slopchat/showrunner.py LANGUAGES: Latin-script only (the overlay fonts draw them). [code, native, English] */
export const LANGUAGES = Object.freeze([['en', 'English'], ['es', 'Español', 'Spanish'], ['pt', 'Português', 'Portuguese'], ['fr', 'Français', 'French'],
  ['de', 'Deutsch', 'German'], ['it', 'Italiano', 'Italian'], ['nl', 'Nederlands', 'Dutch'], ['pl', 'Polski', 'Polish'], ['tr', 'Türkçe', 'Turkish'],
  ['id', 'Bahasa Indonesia', 'Indonesian'], ['tl', 'Filipino'], ['sv', 'Svenska', 'Swedish'], ['da', 'Dansk', 'Danish'], ['no', 'Norsk', 'Norwegian'],
  ['fi', 'Suomi', 'Finnish'], ['ro', 'Română', 'Romanian'], ['cs', 'Čeština', 'Czech'], ['hu', 'Magyar', 'Hungarian'], ['vi', 'Tiếng Việt', 'Vietnamese']]);

export const SAFETY = Object.freeze({
  standard: 'Some swearing is fine. Hate, threats, sexual stuff, links and personal info never get through.',
  strict: 'No swearing, innuendo, drugs or drinking jokes either. For young audiences.',
});
export const NAMES = Object.freeze({
  anyone: 'Chat can use any name it hears or sees, like a teammate or coach you talk to.',
  creator_only: 'Only you: other people you name (a teammate, a coach) become "your teammate", "the coach" and so on.',
});

/** chat.wordiness -> how long most lines come out (slopchat/generate.py notes: 0 ~24, 0.25 ~30, 1 ~42). @param {number} v */
export const lineChars = (v) => Math.round(v <= 0.25 ? 24 + 24 * v : 30 + 16 * (v - 0.25));
const pct = (/** @type {number} */ v) => `${Math.round(v * 100)}%`;
export { pct };

/** What each room dial does at a value, in one line. */
export const EFFECT = Object.freeze({
  regulars: (/** @type {number} */ v) => (v >= 0.66 ? 'Tight community: regulars know each other by name, with inside jokes and rivalries.'
    : v <= 0.33 ? 'Strangers: one-line drive-bys and "first time here", a few regulars at most.' : 'A core of regulars who know each other, plus drive-by viewers.'),
  humor: (/** @type {number} */ v) => `About ${Math.round(25 + 50 * v)}% of lines try to be funny${v >= 0.7 ? ', with more running bits and "^" chains' : v < 0.3 ? '; the rest react straight' : ''}.`,
  wordiness: (/** @type {number} */ v) => `Most lines are about ${lineChars(v)} characters${v < 0.4 ? ', like a real chat' : v < 0.75 ? ': roomier jokes, a bit longer than a real chat' : ': wittier, but longer than any real chat'}.`,
  helpfulness: (/** @type {number} */ v) => (v < 0.15 ? "Chat isn't here to help: the odd tip is a joke."
    : `About ${Math.round(4 + 30 * v)}% of lines give a real read, tip or answer, only from what's on screen or said.`),
  language: (/** @type {string} */ c) => {
    if (c === 'auto') return "Auto: the language you speak in the video (English if it can't tell).";
    const l = LANGUAGES.find((x) => x[0] === c);
    return l ? `Chat writes in ${l[2] || l[1]}, slang and all. Usernames stay as they are.` : "Not a language the overlay can draw: chat falls back to English.";
  },
});

/** Home's order: the 8 crowds as people meet them. */
export const CROWD_ORDER = Object.freeze(['brainrot', 'dynamic', 'cynical', 'devotional', 'wholesome', 'sportscaster', 'backseat', 'studyhall']);

/**
 * "What is it?": one pick sets what the AI is told it's watching, a chat spot clear of that game's HUD, and a
 * suggested crowd and look (v1 overlay-presets.js; the spots assume a 16:9 recording at the game's default HUD).
 */
export const CONTENT_PRESETS = Object.freeze([
  { id: 'fortnite', name: 'Fortnite', context: 'Fortnite battle royale gameplay (third-person shooter with building)', style: 'brainrot', skin: 'purple',
    overlay: { side: 'right', width: 0.23, top: 0.29, bottom: 0.80, margin: 0.012, font_scale: 1, opacity: 0.72 } },
  { id: 'minecraft', name: 'Minecraft', context: 'Minecraft gameplay (first-person block building and survival)', style: 'wholesome', skin: 'arcade',
    overlay: { side: 'right', width: 0.24, top: 0.06, bottom: 0.72, margin: 0.012, font_scale: 1, opacity: 0.7 } },
  { id: 'valorant', name: 'Valorant', context: 'Valorant gameplay (tactical first-person shooter, 5v5 rounds)', style: 'cynical', skin: 'replay',
    overlay: { side: 'right', width: 0.22, top: 0.32, bottom: 0.80, margin: 0.012, font_scale: 0.95, opacity: 0.7 } },
  { id: 'cs2', name: 'Counter-Strike 2', context: 'Counter-Strike 2 gameplay (tactical first-person shooter, bomb defusal rounds)', style: 'cynical', skin: 'terminal',
    overlay: { side: 'right', width: 0.22, top: 0.30, bottom: 0.82, margin: 0.012, font_scale: 0.95, opacity: 0.72 } },
  { id: 'apex', name: 'Apex Legends', context: 'Apex Legends gameplay (battle royale hero shooter, squads)', style: 'dynamic', skin: 'replay',
    overlay: { side: 'right', width: 0.22, top: 0.28, bottom: 0.74, margin: 0.012, font_scale: 0.95, opacity: 0.72 } },
  { id: 'rocketleague', name: 'Rocket League', context: 'Rocket League gameplay (car soccer)', style: 'sportscaster', skin: 'purple',
    overlay: { side: 'left', width: 0.22, top: 0.16, bottom: 0.82, margin: 0.012, font_scale: 1, opacity: 0.7 } },
  { id: 'lol', name: 'League of Legends', context: 'League of Legends gameplay (top-down MOBA, 5v5)', style: 'cynical', skin: 'replay',
    overlay: { side: 'right', width: 0.21, top: 0.11, bottom: 0.66, margin: 0.01, font_scale: 0.9, opacity: 0.75 } },
  { id: 'gtarp', name: 'GTA RP', context: 'GTA V roleplay server gameplay (open-world city, characters talking)', style: 'dynamic', skin: 'bubbles',
    overlay: { side: 'right', width: 0.23, top: 0.20, bottom: 0.80, margin: 0.012, font_scale: 1, opacity: 0.72 } },
  { id: 'chatting', name: 'Just Chatting', context: 'Just Chatting stream (streamer talking to camera)', style: 'dynamic', skin: 'purple',
    overlay: { side: 'right', width: 0.25, top: 0.04, bottom: 0.96, margin: 0.015, font_scale: 1.05, opacity: 0.78 } },
  { id: 'irl', name: 'IRL', context: 'IRL stream (handheld camera, walking around outside talking)', style: 'wholesome', skin: 'floating',
    overlay: { side: 'left', width: 0.28, top: 0.44, bottom: 0.94, margin: 0.015, font_scale: 1, opacity: 0.5 } },
  { id: 'reaction', name: 'Podcast / Reaction', context: 'Podcast or reaction video (people talking and reacting to clips)', style: 'dynamic', skin: 'bubbles',
    overlay: { side: 'right', width: 0.22, top: 0.05, bottom: 0.95, margin: 0.012, font_scale: 1, opacity: 0.78 } },
  { id: 'shorts', name: 'Vertical / Shorts', context: 'vertical short-form gameplay clip', style: 'brainrot', skin: 'bubbles', portrait: true,
    overlay: { side: 'left', width: 0.74, top: 0.50, bottom: 0.76, margin: 0.04, font_scale: 0.62, opacity: 0.66 } },
]);

/** "Where it sits": placement only, your look and colours stay. */
export const PLACEMENTS = Object.freeze([
  { id: 'right', name: 'Right side', o: CONTENT_PRESETS[0].overlay },
  { id: 'left', name: 'Left side', o: { side: 'left', width: 0.23, top: 0.30, bottom: 0.82, margin: 0.012, font_scale: 1, opacity: 0.72 } },
  { id: 'tall', name: 'Tall, like a stream', o: CONTENT_PRESETS[8].overlay },
  { id: 'upright', name: 'Upright video', o: CONTENT_PRESETS[11].overlay },
]);

/** The fonts the renderer has (slopchat/settings.py overlay.font). */
export const FONTS = Object.freeze([['noto', 'Noto Sans'], ['inter', 'Inter'], ['nunito', 'Nunito'], ['mono', 'JetBrains Mono'], ['pixel', 'Press Start 2P'], ['comic', 'Bangers']]);
