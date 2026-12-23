// @ts-check
// Every control on the Make face that help can point at, by a plain public id. One address: /make/#spot-<id>
// (Help's "Show me in Make", and any face that links here) opens the spot's step, opens the drawer it sits in,
// brings it into view, lights it and focuses it; the next click or key puts the light out. An unknown id does
// nothing. The controls carry data-spot="<id>" in the markup (src/components/make/*.astro); step 0 is the part that
// is always in view (the steps bar, the preview). tests/unit/tool-spots.test.js checks every id is in the markup.

/** @type {Readonly<Record<string, { step: number, what: string }>>} */
export const SPOTS = Object.freeze({
  // always in view
  steps: { step: 0, what: 'the five steps bar' },
  tour: { step: 0, what: 'Show me around (the walk)' },
  shortcuts: { step: 0, what: 'the keyboard shortcuts' },
  preview: { step: 0, what: 'the video with the chat on it' },
  drag: { step: 0, what: 'the chat on the video: drag it, pull an edge to size it' },
  timeline: { step: 0, what: 'the timeline: chat per moment, real viewers, pins, the best bit' },
  // 1 your video
  setup: { step: 1, what: 'the first-run line: Show me around, or Easy setup' },
  source: { step: 1, what: 'which video: our clip or yours' },
  before: { step: 1, what: 'a video you made before' },
  what: { step: 1, what: 'What is it? (the game presets)' },
  'more-1': { step: 1, what: "step 1's More options" },
  describe: { step: 1, what: 'describe it in your own words' },
  interval: { step: 1, what: 'how often it looks at the picture' },
  listen: { step: 1, what: "listen to what's said" },
  // 2 who's watching
  crowds: { step: 2, what: 'the crowd' },
  'own-crowd': { step: 2, what: 'your own crowds' },
  audience: { step: 2, what: 'how many are watching (the slider)' },
  room: { step: 2, what: 'the room, as dots' },
  dials: { step: 2, what: 'regulars, how funny, line length' },
  real: { step: 2, what: 'real people too' },
  'real-pick': { step: 2, what: 'the most-liked first, and how many go in' },
  premiere: { step: 2, what: "a YouTube Premiere's chat" },
  'more-2': { step: 2, what: "step 2's More options" },
  language: { step: 2, what: 'the language chat writes in' },
  safety: { step: 2, what: 'safety' },
  names: { step: 2, what: 'who chat can name' },
  jokes: { step: 2, what: 'running jokes and lore' },
  storylines: { step: 2, what: 'regulars with storylines' },
  moments: { step: 2, what: 'chat moments' },
  pace: { step: 2, what: 'the pace' },
  'about-you': { step: 2, what: 'about you' },
  'room-reset': { step: 2, what: "go back to the crowd's own settings" },
  write: { step: 2, what: 'Write the chat, and what it costs' },
  // 3 watch it write
  signin: { step: 3, what: 'signing in to write a chat' },
  think: { step: 3, what: 'the six steps while it writes' },
  ready: { step: 3, what: 'your chat is ready' },
  versions: { step: 3, what: 'versions' },
  regulars: { step: 3, what: 'meet your regulars' },
  style: { step: 3, what: 'Style the chat: looks, colours, your own looks, where it sits' },
  looks: { step: 3, what: 'pick a look' },
  match: { step: 3, what: 'Match my video: colours from your own frames' },
  'my-looks': { step: 3, what: 'your looks, saved by name' },
  placement: { step: 3, what: 'where it sits' },
  'more-3': { step: 3, what: 'customise every part: size, fonts, colours' },
  label: { step: 3, what: 'the AI SLOP LIVECHAT label' },
  'label-colours': { step: 3, what: "the label's own colours" },
  // 4 fix anything
  save: { step: 4, what: 'undo, redo, save, autosave' },
  find: { step: 4, what: 'find a line, follow the video' },
  keys: { step: 4, what: 'keyboard tips' },
  lines: { step: 4, what: 'every line, with edit, move, pin, delete' },
  'add-line': { step: 4, what: 'add your own line' },
  pins: { step: 4, what: 'pinned lines' },
  rewrite: { step: 4, what: 'have a part rewritten' },
  // 5 get it out
  outs: { step: 5, what: 'What do you want? (the five ways out)' },
  mp4: { step: 5, what: 'size, frames a second, the whole video or a part' },
  green: { step: 5, what: 'a solid panel for the green screen' },
  shorts: { step: 5, what: 'Shorts' },
  watch: { step: 5, what: 'a watch page' },
  shout: { step: 5, what: 'the pinned comment for YouTube' },
  after: { step: 5, what: 'where it goes after this' },
});

/** Is this a spot help can point at? @param {string | null} id @returns {id is string} */
export const isSpot = (id) => !!id && Object.prototype.hasOwnProperty.call(SPOTS, id);
