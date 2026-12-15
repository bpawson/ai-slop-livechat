// @ts-check
// Help's face: search over the answers and the technical sections (search.js, the same index and order as the
// palette's), addresses that open their answer (/help/#green-screen), and under each answer a Copy link button and
// "Did this answer it?".
import { indexFrom, match, words } from '../block/search.js';
import { hashId } from '../../lib/url.js';

/** @param {HTMLElement} el  the Help face */
export function wire(el) {
  const form = /** @type {HTMLFormElement} */ (el.querySelector('[data-search]'));
  const input = /** @type {HTMLInputElement} */ (form.querySelector('input'));
  const count = /** @type {HTMLElement} */ (el.querySelector('[data-count]'));
  const none = /** @type {HTMLElement} */ (el.querySelector('[data-none]'));
  const arts = /** @type {HTMLElement[]} */ ([...el.querySelectorAll('[data-art]')]);
  const groups = /** @type {HTMLElement[]} */ ([...el.querySelectorAll('[data-group]')]);
  const results = /** @type {HTMLOListElement} */ (el.querySelector('[data-results]'));
  const index = indexFrom(el);
  const all = count.textContent;

  /** "4 answers and 1 technical section match.", naming only what there is; nothing at all is the line under it.
   * @param {number} answers @param {number} tech */
  const matched = (answers, tech) => {
    const parts = [answers && `${answers} answer${answers === 1 ? '' : 's'}`, tech && `${tech} technical section${tech === 1 ? '' : 's'}`].filter(Boolean);
    return parts.length ? `${parts.join(' and ')} ${answers + tech === 1 ? 'matches' : 'match'}.` : 'Nothing matches that.';
  };
  /** The matches, best first (the palette's order); the answers below show only those. @returns {HTMLElement[]} */
  function filter() {
    const q = words(input.value);
    const found = match(index, input.value);
    const hits = /** @type {HTMLElement[]} */ (found.map((it) => el.querySelector(`[id="${CSS.escape(it.id)}"]`)).filter(Boolean));
    results.replaceChildren(...(q.length ? found.slice(0, 8) : []).map((it) => {
      const li = document.createElement('li');
      li.append(Object.assign(document.createElement('a'), { href: `#${it.id}`, textContent: it.label }));
      return li;
    }));
    results.hidden = !q.length || !found.length;
    for (const a of arts) a.hidden = q.length > 0 && !hits.includes(a);
    for (const g of groups) g.hidden = q.length > 0 && ![...g.querySelectorAll('[data-art]')].some((a) => !/** @type {HTMLElement} */ (a).hidden);
    const tech = hits.filter((a) => a.tagName === 'SECTION').length, answers = hits.length - tech;
    count.textContent = q.length ? matched(answers, tech) : all;
    none.hidden = !(q.length && !hits.length);
    return hits;
  }
  let timer = 0;
  const onInput = () => { clearTimeout(timer); timer = window.setTimeout(filter, 250); };
  /** @param {SubmitEvent} e */
  const onSubmit = (e) => {
    e.preventDefault(); clearTimeout(timer);
    const first = filter()[0];
    if (first) reveal(first);
  };
  /** @param {KeyboardEvent} e */
  const onKey = (e) => { if (e.key === 'Escape' && input.value) { e.preventDefault(); input.value = ''; filter(); } };
  input.addEventListener('input', onInput);
  input.addEventListener('keydown', onKey);
  form.addEventListener('submit', onSubmit);

  /** Open an answer (or whatever it sits in), bring it into view and put focus on it. @param {Element} target */
  function reveal(target) {
    const art = /** @type {HTMLElement | null} */ (target.closest('[data-art]'));
    if (art instanceof HTMLDetailsElement) art.open = true;
    for (let p = target.parentElement; p && p !== el; p = p.parentElement) if (p instanceof HTMLDetailsElement) p.open = true;
    target.scrollIntoView({ block: 'start' });
    const focusable = /** @type {HTMLElement} */ (target instanceof HTMLDetailsElement ? target.querySelector('summary') : target.querySelector('h2, h3') || target);
    if (!focusable.matches('summary, a, button')) focusable.tabIndex = -1;
    focusable.focus({ preventScroll: true });
  }
  const fromHash = () => {
    const id = hashId(location.hash);
    const t = id && el.querySelector(`[id="${CSS.escape(id)}"]`);
    if (t) reveal(t);
  };
  addEventListener('hashchange', fromHash);

  // under an answer, once it's opened: its address and whether it helped (nothing is sent anywhere)
  /** @param {Event} e */
  const onToggle = (e) => {
    const d = /** @type {HTMLDetailsElement} */ (e.target);
    if (!(d instanceof HTMLDetailsElement) || !d.open || d.querySelector('.art-foot')) return;
    const foot = document.createElement('p');
    foot.className = 'art-foot';
    foot.innerHTML = '<button type="button" data-link>Copy link</button><span>Did this answer it?</span>'
      + '<button type="button" data-fb="yes">Yes</button><button type="button" data-fb="no">No</button><span role="status" data-fb-out></span>';
    d.querySelector('.body')?.append(foot);
  };
  el.addEventListener('toggle', onToggle, true);
  /** @param {MouseEvent} e */
  const onClick = async (e) => {
    const b = /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest('[data-link], [data-fb]'));
    const d = b?.closest('details');
    if (!b || !d) return;
    if (b.dataset.link !== undefined) {
      const url = `${location.origin}/help/#${d.id}`;
      try { await navigator.clipboard.writeText(url); b.textContent = 'Link copied'; } catch { b.textContent = url; }
      return;
    }
    const out = /** @type {HTMLElement} */ (d.querySelector('[data-fb-out]'));
    for (const x of d.querySelectorAll('[data-fb]')) x.remove();
    out.innerHTML = b.dataset.fb === 'yes' ? 'Good. Thanks for saying.' : 'Sorry about that. <a href="#contact-us">Ask a human</a>.';
  };
  el.addEventListener('click', onClick);

  const q = new URLSearchParams(location.search).get('q');
  if (q) { input.value = q; const first = filter()[0]; if (first) reveal(first); }
  fromHash();

  return () => {
    removeEventListener('hashchange', fromHash);
    clearTimeout(timer);
  };
}
