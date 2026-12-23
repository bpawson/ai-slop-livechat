// @ts-check
// Ctrl+K (Cmd+K): one box to go anywhere. Every face, every Help answer and technical section (search.js: the same
// index and order as Help's own box), and a few things to do: copy this page's link, sound, animations, back to the top.
// Arrow keys move, Page Up / Page Down jump six, Enter opens, Escape closes.

import { sound } from '../../effects/memefx/audio.js';
import { reduced, motion, setMotion } from './still.js';
import { wanted } from './sound.js';
import { helpIndex, match } from './search.js';

/** @typedef {{ label: string, hint: string, href?: string, run?: () => void }} Item */

/** @type {Item[]} */
const PAGES = [
  ['Home', '/'], ['Make', '/make/'], ['Crowds', '/crowds/'], ['Plugins', '/plugins/'], ['Pricing', '/pricing/'], ['Help', '/help/'],
  ['Help: Technical setup', '/help/#technical'], ['Help: Contact', '/help/#contact'], ['Sign in', '/signin/'],
  ['Community', '/community/'], ['Community: Comments', '/community/#comments'], ['Community: Integrations', '/community/#integrations'],
  ['Community: Drop page', '/community/#profile'], ['Community: Posts', '/community/#posts'], ['Community: Videos', '/community/#jobs'],
  ['Account', '/account/'],
  ['Terms', '/legal/terms/'], ['Privacy', '/legal/privacy/'], ['Refund policy', '/legal/refunds/'],
].map(([label, href]) => ({ label, href, hint: 'page' }));


/** @param {() => HTMLElement} front  the face in front now @param {{ demo?: boolean }} [o]  in demo mode, a way out */
export function palette(front, { demo = false } = {}) {
  const dlg = /** @type {HTMLDialogElement} */ (document.querySelector('[data-palette]'));
  const input = /** @type {HTMLInputElement} */ (dlg.querySelector('input'));
  const list = /** @type {HTMLUListElement} */ (dlg.querySelector('[role="listbox"]'));
  /** @type {Item[]} */ let shown = [];
  let at = 0;

  /** @returns {Item[]} */
  const actions = () => [
    { label: 'Copy link to this page', hint: 'do', run: () => { navigator.clipboard?.writeText(location.href).catch(() => {}); } },
    { label: wanted() ? 'Turn sound off' : 'Turn sound on', hint: 'do', run: () => sound.set(!wanted()) },
    { label: motion() === 'full' ? 'Less motion (short, gentle turns)' : 'Full motion (the whole turn)', hint: 'do', run: () => setMotion(motion() === 'full' ? 'less' : 'full') },
    { label: 'Back to the top of this page', hint: 'do', run: () => front().querySelector('[data-panel]')?.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' }) },
    ...(demo ? [{ label: 'Exit demo mode', hint: 'do', run: () => location.assign(`${location.pathname}?demo=0`) }] : []),
  ];

  async function draw() {
    // the faces and the things to do by name; Help's answers from the one index Help's own box uses, in its order
    const q = input.value;
    shown = [...match([...PAGES, ...actions()], q), ...(q.trim() ? match(await helpIndex(), q) : [])].slice(0, 60);
    at = Math.min(at, Math.max(0, shown.length - 1));
    list.replaceChildren(...shown.map((x, i) => {
      const li = document.createElement('li');
      li.id = `pal-${i}`; li.setAttribute('role', 'option'); li.setAttribute('aria-selected', String(i === at));
      li.append(x.label, Object.assign(document.createElement('span'), { textContent: x.hint, className: 'hint' }));
      li.addEventListener('click', () => { at = i; choose(); });
      return li;
    }));
    if (!shown.length) list.append(Object.assign(document.createElement('li'), { className: 'empty', textContent: 'Nothing matches. Try fewer words.' }));
    input.setAttribute('aria-activedescendant', shown.length ? `pal-${at}` : '');
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }
  /** @param {number} n */
  const move = (n) => { at = Math.max(0, Math.min(shown.length - 1, at + n)); draw(); };

  function choose() {
    const x = shown[at];
    if (!x) return;
    dlg.close();
    if (x.run) { x.run(); return; }
    // a plain link click, so the block turns to it like any other
    const a = Object.assign(document.createElement('a'), { href: x.href || '/' });
    a.hidden = true; document.body.append(a); a.click(); a.remove();
  }

  input.addEventListener('input', () => { at = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 6, PageUp: -6 }[e.key];
    if (step) { e.preventDefault(); move(step); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(); }
  });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });  // the backdrop

  return {
    open() {
      if (dlg.open) return;
      input.value = ''; at = 0;
      dlg.showModal();
      draw();
      helpIndex();
    },
  };
}
