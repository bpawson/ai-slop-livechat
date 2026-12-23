// @ts-check
// Step 5, the pinned comment: once the chat is written for your video, a ready-made YouTube comment naming every
// real viewer in it with their moment (src/lib/shoutout.js), a Copy button and the one line on pinning it. It
// follows the chat on screen, edits included. Hidden on the crowd's sample chat.

import { S, on } from './store.js';
import { $, h, say, note } from './ui.js';
import { shoutout } from '../lib/shoutout.js';

/** @param {HTMLElement} root */
export function shoutBox(root) {
  const box = $('[data-shout]', root), text = /** @type {HTMLTextAreaElement} */ ($('[data-shout-text]', box));
  const what = $('[data-shout-what]', box), body = $('[data-shout-body]', box);

  function paint() {
    if (!box.isConnected) return; // this face has been turned away
    box.hidden = !S.chat || S.sampleChat;
    if (box.hidden) return;
    const s = shoutout(S.chat);
    body.hidden = !s.lines;
    text.value = s.text; text.rows = Math.max(3, Math.min(8, s.text.split('\n').length));
    what.replaceChildren(...(!s.lines
      ? ['Nobody real is in this chat, so there is nothing to pin. ', h('a', { href: '/community/#comments' }, 'Approved comments'), ' go in the next one.']
      : [`${s.lines + s.more === 1 ? '1 real viewer comment is' : `${s.lines + s.more} real viewer comments are`} in this chat. On YouTube each time becomes a link to its moment.`,
        s.more ? ` YouTube stops at 10,000 characters, so ${s.lines} fit and it ends "and ${s.more} more".` : '']));
  }
  $('[data-shout-copy]', box).addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text.value); say('Comment copied.'); note('Comment copied. Paste it under the video, then Pin it.'); }
    catch { text.focus(); text.select(); say("Couldn't copy by itself: it's selected, press Ctrl+C (or Cmd+C)."); }
  });
  on('chat', paint); on('job', paint);
  paint();
}
