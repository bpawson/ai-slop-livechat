// @ts-check
// Integrations: where viewers' comments come in from besides the drop page. Discord (/slop in your server),
// YouTube comments (import from one of your videos), paste (lines, or rows straight from a spreadsheet, shown
// before they're sent) and a webhook (Zapier, Make, n8n, a form). Everything lands in the same queue as pending.

import { ApiError } from '../../lib/api.js';
import { parsePaste, PASTE_MAX_LINES } from '../../lib/paste.js';
import offer from '../../content/offer.json';
import { h, $, fill, announce, confirmBox, copyButton, say, why, busy, timeEl, plural } from '../account/ui.js';

const NAMES = /** @type {Record<string, string>} */ ({ discord: 'Discord', youtube: 'YouTube import', paste: 'Paste import', webhook: 'The webhook' });
const TEXT_MAX = 180;

/** @param {HTMLElement} root @param {import('./community.js').Shared} S */
export function integrations(root, S) {
  const { api, demo } = S;
  const grid = $(root, '[data-cards]');
  /** @type {any} */ let st = null;
  /** @type {any} */ let info = null;
  /** @type {any} */ let code = null;
  let codeTimer = 0, pollTimer = 0, secret = '', reveal = false;
  /** @type {Record<string, any>} */ const results = {};
  const paste = { text: '', format: 'auto' }; // kept while you look at another tab

  const status = (/** @type {string} */ state, /** @type {string} */ text) => h('p', { class: 'state', dataset: { state } }, h('span', { class: 'vh' }, 'Status: '), text);
  const head = (/** @type {string} */ id, /** @type {string} */ title, /** @type {HTMLElement} */ s) => h('div', { class: 'ihead' }, h('h2', { id }, title), s);
  /** The film and the steps for this one, on the Plugins face (the how lives there, once). @param {string} key */
  const how = (key) => h('p', { class: 'how' }, h('a', { href: `/plugins/#${key}` }, 'How it works: the film and the steps'));
  const locked = (/** @type {string} */ key) => h('p', { class: 'note' }, `${NAMES[key]} comes ${offer.lock}. `, h('a', { href: '/pricing/' }, 'Pricing'));
  const postPick = (/** @type {string} */ id, value = '') => h('div', { class: 'field' }, h('label', { for: id }, 'Tag them with a post ', h('span', { class: 'hint' }, 'optional')),
    h('select', { id }, h('option', { value: '' }, 'General (no post)'), S.posts.map((p) => h('option', { value: String(p.id), selected: String(p.id) === value }, p.title))));
  /** What an import did. @param {any} r */
  const summary = (r) => !r ? null : h('div', { class: 'stack' },
    h('ul', { class: 'sum', 'aria-label': 'What was imported' }, [['imported', r.imported], ['skipped', r.skipped], ['flagged', r.flagged], ...(r.duplicates ? [['already imported', r.duplicates]] : [])]
      .map(([k, v]) => h('li', {}, h('b', {}, String(v ?? 0)), ` ${k}`))),
    r.note ? h('p', { class: 'small' }, r.note) : null,
    r.imported ? h('button', { type: 'button', class: 'pick', onclick: () => S.goQueue({ status: 'pending', source: r.source }) }, 'Review them in the comment queue') : null);
  /** @param {any} r */
  const skipNote = (r) => {
    const w = r.skip_reasons || {}, out = [];
    if (w.too_long) out.push(`${w.too_long} longer than ${TEXT_MAX} characters`);
    if (w.empty) out.push(`${w.empty} empty`);
    if (w.queue_full) out.push(`${w.queue_full} didn't fit (your pending queue is full: review some first)`);
    if (w.blocked_author) out.push(`${w.blocked_author} from blocked people`);
    if (w.over_line_cap) out.push(`${w.over_line_cap} past the ${PASTE_MAX_LINES}-line limit`);
    return out.length ? `Skipped: ${out.join(', ')}.` : '';
  };
  /** @param {HTMLInputElement | HTMLTextAreaElement} input @param {string} msg */
  const fieldErr = (input, msg) => {
    let e = /** @type {HTMLElement | null} */ (input.parentElement?.querySelector('.err') || null);
    if (!e) { e = h('p', { class: 'err', id: `${input.id}-err` }); input.after(e); input.setAttribute('aria-describedby', e.id); }
    e.textContent = msg; e.hidden = !msg;
    if (msg) { input.setAttribute('aria-invalid', 'true'); input.focus(); } else input.removeAttribute('aria-invalid');
  };

  async function load() {
    if (!st) fill(grid, h('p', { class: 'small', role: 'status' }, 'Loading integrations...'));
    try {
      const [s, i] = await Promise.all([api.integrations(), info ? info : api.discordInfo().catch(() => null)]);
      st = S.integrations = s; info = i;
      draw();
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 405)) fill(grid, h('p', { class: 'note' }, "Integrations aren't available yet."));
      else fill(grid, h('div', { class: 'note bad', role: 'alert' }, `Couldn't load integrations. ${why(e)} `, h('button', { type: 'button', class: 'pick', onclick: load }, 'Try again')));
    }
  }
  function draw() {
    const focus = document.activeElement?.id;
    fill(grid, discord(), youtube(), pasteCard(), webhook());
    if (focus) document.getElementById(focus)?.focus();
    const b = $(root, '[data-blocked]');
    b.hidden = !st.blocked_authors;
    fill(b, h('p', { class: 'small' }, `${plural(st.blocked_authors || 0, 'person', 'people')} blocked (Discord or YouTube). `),
      h('button', { type: 'button', class: 'pick', onclick: async () => {
        if (!(await confirmBox({ title: 'Unblock everyone?', body: 'Their future comments reach your queue again. Comments rejected when you blocked them stay rejected.', yes: 'Unblock all' }))) return;
        try { await api.clearBlocks(); say(S.status, 'Everyone unblocked.'); load(); } catch (e) { say(S.status, why(e), { kind: 'bad' }); }
      } }, 'Unblock all'));
  }

  // ---- Discord
  function discord() {
    const d = st.discord || {}, allowed = st.allowed?.discord, configured = d.configured !== false && info?.configured !== false;
    const card = h('article', { class: 'card icard', 'aria-labelledby': 'int-discord' },
      head('int-discord', 'Discord', !allowed ? status('locked', `Needs ${offer.tag}`) : !configured ? status('na', 'Not set up yet') : d.linked ? status('on', 'Connected') : status('off', code ? 'Waiting for you' : 'Not connected')),
      h('p', {}, 'Viewers type ', h('code', {}, '/slop'), ' in your server. They’re told it may appear in your videos with their display name and a ✅.'), how('discord'));
    if (!allowed) { card.append(locked('discord')); return card; }
    if (!configured) { card.append(h('p', { class: 'note' }, 'Not available yet.')); return card; }
    if (d.linked) {
      clearInterval(codeTimer); clearInterval(pollTimer); code = null;
      const label = /** @type {HTMLInputElement} */ (h('input', { type: 'text', id: 'dc-label', maxLength: 40, value: d.label || '', placeholder: 'e.g. Slop Squad' }));
      const restrict = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', id: 'dc-restrict', checked: !!d.restrict_channel, disabled: !d.channel_name }));
      restrict.addEventListener('change', async () => {
        try { const r = await api.discordSettings({ restrict_channel: restrict.checked }); st.discord = { ...st.discord, ...r.discord }; say(S.status, restrict.checked ? `/slop now only works in #${d.channel_name}.` : '/slop now works in every channel.'); }
        catch (e) { restrict.checked = !restrict.checked; say(S.status, why(e), { kind: 'bad' }); }
      });
      const save = /** @type {HTMLButtonElement} */ (h('button', { type: 'submit', class: 'pick' }, 'Save name'));
      card.append(
        h('dl', { class: 'kv' }, h('dt', {}, 'Server'), h('dd', {}, h('b', {}, d.label || 'Discord server'), ` (ID ${d.guild_id_hint || '...'})`),
          h('dt', {}, 'Linked'), h('dd', {}, timeEl(d.linked_at), d.channel_name ? ` from #${d.channel_name}` : '')),
        h('label', { class: 'check' }, restrict, d.channel_name ? `Only take /slop in #${d.channel_name}` : 'Only take /slop in one channel'),
        h('p', { class: 'small' }, 'To pick another channel, run ', h('code', {}, '/slop-channel where:Only this channel'), ' in it (needs Manage Server).'),
        h('form', { class: 'field', onsubmit: async (/** @type {Event} */ e) => {
          e.preventDefault();
          await busy(save, 'Saving...', async () => {
            try { const r = await api.discordSettings({ label: label.value }); st.discord = { ...st.discord, ...r.discord }; draw(); say(S.status, 'Server name saved.'); } catch (err) { say(S.status, why(err), { kind: 'bad' }); }
          });
        } }, h('label', { for: 'dc-label' }, 'Name in Community ', h('span', { class: 'hint' }, 'only you see it')), h('div', { class: 'copyrow' }, label, save)),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'pick danger', id: 'dc-unlink', onclick: async () => {
          if (!(await confirmBox({ title: 'Unlink this Discord server?', body: '/slop there stops sending you comments. Comments already in your queue stay. You can link it again later with a new code.', yes: 'Unlink server' }))) return;
          try { await api.discordUnlink(); say(S.status, 'Discord unlinked.'); await load(); document.getElementById('dc-gen')?.focus(); } catch (e) { say(S.status, why(e), { kind: 'bad' }); }
        } }, 'Unlink server')),
        commands() || '');
      return card;
    }
    // the controls only: the how (the steps, the film) is on Plugins, behind the How link above
    const box = h('div', { id: 'dc-code' }), invite = info?.invite_url;
    card.append(h('div', { class: 'row' },
      invite ? h('a', { class: 'go', href: invite, target: '_blank', rel: 'noopener noreferrer',
        onclick: (/** @type {Event} */ e) => { if (demo) { e.preventDefault(); say(S.status, "Demo: this opens Discord's Add app screen."); } } }, 'Add to Discord', h('span', { class: 'vh' }, ' (opens in a new tab)'))
        : h('span', { class: 'small' }, 'Invite link unavailable.'),
      h('button', { type: 'button', class: 'pick', id: 'dc-gen', onclick: (/** @type {Event} */ e) => linkCode(/** @type {HTMLButtonElement} */ (e.currentTarget)) }, code ? 'Get a new code' : 'Generate code')),
    box, code ? h('p', { class: 'small', role: 'status' }, 'Paste it in any channel of your server. Waiting for it in Discord...') : null,
    commands() || '');
    if (code) showCode(box);
    return card;
  }
  const commands = () => {
    const cmds = info?.commands || [];
    return cmds.length ? h('details', {}, h('summary', {}, 'Commands in your server'),
      h('ul', { class: 'small' }, cmds.map((/** @type {any} */ c) => h('li', {}, h('code', {}, `/${c.name}`), ` ${c.description}${c.managers_only ? ' (server managers)' : ''}`)))) : null;
  };
  /** @param {HTMLButtonElement} btn */
  async function linkCode(btn) {
    await busy(btn, 'Generating...', async () => {
      try {
        code = await api.discordLinkCode();
        clearInterval(pollTimer); pollTimer = window.setInterval(pollLinked, 4000);
        draw(); document.getElementById('dc-cmd')?.focus();
        announce(`Link code ready: ${code.code}. Copy the command and paste it in your Discord server. It runs out in 10 minutes.`);
      } catch (e) { say(S.status, why(e), { kind: 'bad' }); }
    });
  }
  /** @param {HTMLElement} box */
  function showCode(box) {
    const field = /** @type {HTMLInputElement} */ (h('input', { type: 'text', id: 'dc-cmd', readOnly: true, value: code.command, 'aria-label': 'Link command for Discord', onfocus: () => field.select() }));
    const left = h('p', { class: 'small' });
    fill(box, h('div', { class: 'copyrow' }, field, copyButton(() => code.command, { label: 'Copy command', field, what: 'link command' })), left);
    const tick = () => {
      const s = Math.max(0, code.expires_at - Math.floor(Date.now() / 1000));
      left.textContent = s ? `Code ${code.code}, runs out in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : 'This code ran out. Generate a new one.';
      if (!s) { clearInterval(codeTimer); clearInterval(pollTimer); announce('The link code ran out. Generate a new one.'); }
    };
    clearInterval(codeTimer); tick(); codeTimer = window.setInterval(tick, 1000);
  }
  async function pollLinked() {
    if (root.hidden || !code) { clearInterval(pollTimer); return; }
    try { const s = await api.integrations(); if (s.discord?.linked) { st = s; code = null; clearInterval(pollTimer); draw(); say(S.status, 'Discord linked. Comments sent with /slop land in your queue.'); } } catch { /* keep waiting */ }
  }

  // ---- YouTube
  function youtube() {
    const y = st.youtube || {}, allowed = st.allowed?.youtube;
    const card = h('article', { class: 'card icard', 'aria-labelledby': 'int-youtube' },
      head('int-youtube', 'YouTube comments', !allowed ? status('locked', `Needs ${offer.tag}`) : !y.configured ? status('na', 'Not set up yet') : y.available === false ? status('off', 'Daily limit reached') : status('on', 'Ready')),
      h('p', {}, `Import public comments from one of your videos or Shorts: the top ${y.max_comments || 500} by relevance, names and text only. They arrive as pending.`), how('youtube'));
    if (!allowed) { card.append(locked('youtube')); return card; }
    if (!y.configured) { card.append(h('p', { class: 'note' }, 'Not available yet.')); return card; }
    const url = /** @type {HTMLInputElement} */ (h('input', { type: 'url', id: 'yt-url', placeholder: 'https://youtube.com/watch?v=... or /shorts/...', autocomplete: 'off', spellcheck: 'false', inputMode: 'url' }));
    const go = /** @type {HTMLButtonElement} */ (h('button', { type: 'submit', class: 'go', disabled: y.available === false }, 'Import comments'));
    const out = h('div', { role: 'status' }, summary(results.youtube));
    card.append(h('form', { class: 'stack', novalidate: true, onsubmit: async (/** @type {Event} */ e) => {
      e.preventDefault();
      const v = url.value.trim();
      if (!v) return fieldErr(url, 'Paste a YouTube video or Short link.');
      if (!/^(https?:\/\/)?([\w-]+\.)?(youtube\.com|youtu\.be)\//i.test(v) && !/^[\w-]{11}$/.test(v)) return fieldErr(url, "That doesn't look like a YouTube link. It starts with https://youtube.com/ or https://youtu.be/.");
      fieldErr(url, '');
      await busy(go, 'Importing...', async () => {
        try {
          const r = await api.youtubeImport({ url: v, post_id: +(/** @type {HTMLSelectElement} */ ($(card, '#yt-post')).value) || null });
          results.youtube = { ...r, source: 'youtube', note: [r.more_available ? `That video has more comments; this took the top ${r.fetched}.` : '', skipNote(r), r.flagged ? `${r.flagged} didn't pass moderation.` : ''].filter(Boolean).join(' ') };
          fill(out, summary(results.youtube));
          if (r.imported) S.imported();
          say(S.status, r.imported ? `${plural(r.imported, 'YouTube comment')} added to your queue.` : 'No new comments to add.');
        } catch (err) { if (err instanceof ApiError && err.status === 422) fieldErr(url, err.friendly); else say(S.status, why(err), { kind: 'bad' }); }
      });
    } }, h('div', { class: 'field' }, h('label', { for: 'yt-url' }, 'Video or Short link'), url), postPick('yt-post'),
      h('div', { class: 'row' }, go, y.available === false ? h('span', { class: 'small' }, "Today's YouTube import limit is used up; try again tomorrow.") : null)), out);
    return card;
  }

  // ---- Paste (and rows from a spreadsheet), with what will be imported shown first
  function pasteCard() {
    const allowed = st.allowed?.paste !== false, max = st.paste?.max_lines || PASTE_MAX_LINES;
    const card = h('article', { class: 'card icard wide', 'aria-labelledby': 'int-paste' },
      head('int-paste', 'Paste or spreadsheet', allowed ? status('on', 'Ready') : status('locked', `Needs ${offer.tag}`)),
      h('p', {}, 'Comments from anywhere: one per line as ', h('code', {}, 'name: message'), ', just the message, or rows copied straight from a spreadsheet (a name column, then a message column; a likes column comes too). ',
        `Up to ${max} lines. Everything is moderated and lands as pending.`), how('paste'));
    if (!allowed) { card.append(locked('paste')); return card; }
    const ta = /** @type {HTMLTextAreaElement} */ (h('textarea', { id: 'pa-text', maxLength: 200_000, spellcheck: 'false', value: paste.text,
      placeholder: 'alice: you’re gonna miss that jump\nfirst!!\nbob\tthe boss has a second phase', 'aria-describedby': 'pa-preview-h' }));
    const file = /** @type {HTMLInputElement} */ (h('input', { type: 'file', id: 'pa-file', accept: '.csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain' }));
    const fmt = /** @type {HTMLSelectElement} */ (h('select', { id: 'pa-format' }, [['auto', 'Work it out'], ['lines', 'One per line'], ['csv', 'CSV']].map(([v, t]) => h('option', { value: v, selected: v === paste.format }, t))));
    const go = /** @type {HTMLButtonElement} */ (h('button', { type: 'submit', class: 'go yellow' }, 'Import'));
    const preview = h('div', { class: 'preview', id: 'pa-preview' });
    const out = h('div', { role: 'status' }, summary(results.paste));
    const show = () => {
      paste.text = ta.value; paste.format = fmt.value;
      const { rows, extra } = parsePaste(ta.value, /** @type {any} */ (fmt.value));
      const ok = rows.filter(([, m]) => m.trim() && m.trim().length <= TEXT_MAX).length;
      go.textContent = ok ? `Import ${plural(ok, 'comment')}` : 'Import';
      go.disabled = !ok;
      if (!rows.length) { fill(preview, h('p', { class: 'small', id: 'pa-preview-h' }, 'Paste something and you’ll see here what will be imported.')); return; }
      const liked = rows.some((r) => r.length > 2);
      fill(preview,
        h('p', { class: 'lbl', id: 'pa-preview-h' }, `${plural(ok, 'comment')} will be imported${rows.length - ok ? `, ${rows.length - ok} skipped` : ''}${extra ? `, ${extra} past the ${max}-line limit` : ''}.`),
        h('div', { class: 'tablewrap' }, h('table', { class: 't' }, h('caption', { class: 'vh' }, 'What will be imported'),
          h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Name'), h('th', { scope: 'col' }, 'Message'), liked ? h('th', { scope: 'col', class: 'n' }, 'Likes') : null, h('th', { scope: 'col' }, h('span', { class: 'vh' }, 'Note')))),
          h('tbody', {}, rows.slice(0, 8).map(([n, m, likes]) => {
            const t = m.trim(), skip = !t ? 'empty, skipped' : t.length > TEXT_MAX ? `over ${TEXT_MAX} characters, skipped` : '';
            return h('tr', { class: skip ? 'skipped' : null }, h('td', {}, n), h('td', {}, t ? (t.length > 140 ? `${t.slice(0, 140)}...` : t) : '–'),
              liked ? h('td', { class: 'n' }, likes == null ? '–' : likes.toLocaleString('en')) : null, h('td', { class: 'small' }, skip));
          })))),
        rows.length > 8 ? h('p', { class: 'small' }, `and ${rows.length - 8} more.`) : null);
    };
    ta.addEventListener('input', () => { if (ta.getAttribute('aria-invalid')) fieldErr(ta, ''); show(); });
    fmt.addEventListener('change', show);
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      if (!f) return;
      if (f.size > 200_000) { fieldErr(file, 'That file is too big (200 KB at most). Split it up.'); file.value = ''; return; }
      fieldErr(file, '');
      ta.value = await f.text();
      if (/\.csv$/i.test(f.name)) fmt.value = 'auto';
      show();
      announce(`Loaded ${f.name}. Check what will be imported, then import.`);
    });
    card.append(h('form', { class: 'stack', novalidate: true, onsubmit: async (/** @type {Event} */ e) => {
      e.preventDefault();
      if (!ta.value.trim()) return fieldErr(ta, 'Paste some comments, or load a file.');
      await busy(go, 'Importing...', async () => {
        try {
          const r = await api.pasteImport({ text: ta.value, format: fmt.value, post_id: +(/** @type {HTMLSelectElement} */ ($(card, '#pa-post')).value) || null });
          results.paste = { ...r, source: 'paste', note: [r.truncated ? `Only the first ${max} lines were read.` : '', skipNote(r), r.flagged ? `${r.flagged} didn't pass moderation.` : ''].filter(Boolean).join(' ') };
          if (r.imported) { ta.value = ''; paste.text = ''; S.imported(); }
          fill(out, summary(results.paste));
          say(S.status, `${plural(r.imported, 'comment')} added to your queue.`);
        } catch (err) { if (err instanceof ApiError && err.status === 422) fieldErr(ta, err.friendly); else say(S.status, why(err), { kind: 'bad' }); }
      });
      show();   // after busy() puts the button back: it says what the box holds now
    } },
    h('div', { class: 'pastegrid' },
      h('div', { class: 'stack' }, h('div', { class: 'field' }, h('label', { for: 'pa-text' }, 'Comments'), ta),
        h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', { for: 'pa-file' }, 'Or load a .csv, .tsv or .txt file'), file),
          h('div', { class: 'field' }, h('label', { for: 'pa-format' }, 'Read it as'), fmt)), postPick('pa-post')),
      h('div', { class: 'stack' }, preview, h('div', { class: 'row' }, go), out))));
    show();
    return card;
  }

  // ---- Webhook
  const mask = (/** @type {string} */ u) => u.replace(/([^/]{0,7})([^/]*)([^/]{4})$/, (_, a, mid, z) => `${a}${'•'.repeat(Math.min(16, Math.max(6, mid.length)))}${z}`);
  function webhook() {
    const w = st.webhook || {}, allowed = st.allowed?.webhook;
    const card = h('article', { class: 'card icard', 'aria-labelledby': 'int-webhook' },
      head('int-webhook', 'Webhook', !allowed ? status('locked', `Needs ${offer.tag}`) : w.active ? status('on', 'On') : status('off', 'Off')),
      h('p', {}, 'Zapier, Make, n8n or a form on your site POST ', h('code', {}, '{"name", "text"}'), ' to your secret URL: one comment or a list of up to 50. They’re moderated and land as pending; your drop page has to be open.'), how('webhook'));
    if (!allowed) { card.append(locked('webhook')); return card; }
    const create = async (/** @type {HTMLButtonElement} */ btn, /** @type {boolean} */ rotate) => {
      if (rotate && !(await confirmBox({ title: 'Make a new webhook URL?', body: 'The current URL stops working straight away. Put the new one in your Zapier, Make or n8n steps.', yes: 'Make a new URL' }))) return;
      await busy(btn, 'Working...', async () => {
        try { const r = await api.webhookCreate(); secret = r.url; reveal = false; st.webhook = { active: true, hint: r.hint, created_at: r.created_at, last_used_at: r.last_used_at }; draw(); document.getElementById('wh-secret-h')?.focus(); }
        catch (e) { say(S.status, why(e), { kind: 'bad' }); }
      });
    };
    if (secret) {
      const field = /** @type {HTMLInputElement} */ (h('input', { type: 'text', id: 'wh-url', readOnly: true, value: reveal ? secret : mask(secret), 'aria-label': reveal ? 'Webhook URL' : 'Webhook URL (hidden)', spellcheck: 'false', onfocus: () => field.select() }));
      const show = h('button', { type: 'button', class: 'pick', 'aria-pressed': String(reveal), 'aria-controls': 'wh-url', onclick: () => {
        reveal = !reveal; field.value = reveal ? secret : mask(secret); field.setAttribute('aria-label', reveal ? 'Webhook URL' : 'Webhook URL (hidden)');
        show.setAttribute('aria-pressed', String(reveal)); show.textContent = reveal ? 'Hide' : 'Show'; announce(reveal ? 'Webhook URL shown.' : 'Webhook URL hidden.');
      } }, reveal ? 'Hide' : 'Show');
      card.append(h('div', { class: 'secret', role: 'region', 'aria-labelledby': 'wh-secret-h' },
        h('h3', { id: 'wh-secret-h', tabindex: '-1' }, 'Copy your webhook URL now'),
        h('p', {}, "It's shown only this once. It works like a password: anyone with it can post comments into your queue. Lost it? Make a new one."),
        h('div', { class: 'copyrow' }, field, show, copyButton(() => secret, { label: 'Copy URL', field, what: 'webhook URL', cls: 'go' })),
        h('button', { type: 'button', class: 'pick', onclick: () => { secret = ''; reveal = false; draw(); announce('Webhook URL hidden for good.'); } }, "I've saved it, hide it")));
    }
    if (w.active) {
      card.append(h('dl', { class: 'kv' }, h('dt', {}, 'URL'), h('dd', {}, h('code', {}, `...${w.hint}`), ' (the rest is secret)'),
        h('dt', {}, 'Made'), h('dd', {}, timeEl(w.created_at)), h('dt', {}, 'Last used'), h('dd', {}, w.last_used_at ? timeEl(w.last_used_at) : 'not used yet')),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'pick', id: 'wh-rotate', onclick: (/** @type {Event} */ e) => create(/** @type {HTMLButtonElement} */ (e.currentTarget), true) }, 'Make a new URL'),
        h('button', { type: 'button', class: 'pick danger', id: 'wh-off', onclick: async () => {
          if (!(await confirmBox({ title: 'Turn the webhook off?', body: 'The URL stops working straight away and your automations will get errors. You can make a new URL any time.', yes: 'Turn off' }))) return;
          try { await api.webhookRevoke(); secret = ''; st.webhook = { active: false }; draw(); say(S.status, 'Webhook turned off.'); document.getElementById('wh-create')?.focus(); } catch (e) { say(S.status, why(e), { kind: 'bad' }); }
        } }, 'Turn off')));
    } else card.append(h('div', { class: 'row' }, h('button', { type: 'button', class: 'go', id: 'wh-create', onclick: (/** @type {Event} */ e) => create(/** @type {HTMLButtonElement} */ (e.currentTarget), false) }, 'Make a webhook URL')));
    const example = secret && reveal ? secret : w.active ? `<your webhook URL ending in ...${w.hint}>` : '<your webhook URL>';
    card.append(h('details', {}, h('summary', {}, 'Example request'),
      h('pre', { tabindex: '0', 'aria-label': 'Example curl request' }, `curl -X POST '${example}' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"name": "viewer123", "text": "you will fall off the bridge"}'`),
      h('p', { class: 'small' }, 'Optional per comment: ', h('code', {}, 'post_id'), ' (one of your posts) and ', h('code', {}, 'id'), " (your own id, so a retried step isn't imported twice).")));
    return card;
  }

  return { open: load, stop: () => { clearInterval(codeTimer); clearInterval(pollTimer); } };
}
