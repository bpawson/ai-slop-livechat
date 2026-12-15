// @ts-check
// The share card for a real viewer whose comment made it into a chat: 1080 x 1350 (4:5 sits in a feed and a story),
// drawn on this device and never uploaded. The block's look: concrete-black ground, "I MADE IT INTO THE CHAT" in
// safety yellow, the six AI lines before theirs and their line (the real renderer), the video and a link that
// opens at that moment. The label always reads AI SLOP LIVECHAT.

const FONT = 'Arial, "Liberation Sans", Helvetica, sans-serif';

/** @param {string} name */
const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/**
 * @param {{ chat: any, overlay?: any, creator?: any }} d  the watch page's data
 * @param {{ t: number, user: string, text: string }} m  the real comment
 * @param {{ msgs: any[], roles: Record<string, string>, title: string, at: string, url: string, ChatOverlay: any }} x
 * @returns {Promise<Blob | null>}
 */
export async function drawCard(d, m, { msgs, roles, title, at, url, ChatOverlay }) {
  const ink = token('--ink') || '#141413', yellow = token('--yellow') || '#f5c400', paint = token('--paint') || '#d8d6d0', dim = token('--chat-dim') || '#9a9892';
  const C = document.createElement('canvas'); C.width = 1080; C.height = 1350;
  const g = /** @type {CanvasRenderingContext2D} */ (C.getContext('2d'));
  g.fillStyle = ink; g.fillRect(0, 0, 1080, 1350);
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  // the label, plainly
  g.font = `700 30px ${FONT}`;
  const lw = g.measureText('AI SLOP LIVECHAT').width + 36;
  g.fillStyle = paint; g.fillRect(70, 64, lw, 52);
  g.fillStyle = ink; g.fillText('AI SLOP LIVECHAT', 88, 101);
  g.fillStyle = yellow; g.font = `700 118px ${FONT}`;
  g.fillText('I MADE IT', 64, 290);
  g.fillText('INTO THE', 64, 410);
  g.fillText('CHAT.', 64, 530);
  // the chat, by the real renderer: the six AI lines before theirs, then theirs
  const i = msgs.indexOf(m);
  const before = msgs.slice(0, Math.max(0, i)).filter((x) => x.kind !== 'real' && roles[x.user] !== 'real').slice(-6);
  const PW = 940, PH = 520, PY = 600;
  const panel = document.createElement('canvas'); panel.width = PW; panel.height = PH;
  const ov = new ChatOverlay({ ...d.chat, messages: [...before, m], pinned: [] }, { ...(d.overlay || {}), label: 'AI SLOP LIVECHAT', layout: 'landscape', side: 'left',
    width: 1, top: 0, bottom: 1, margin: 0, radius: 0, font_scale: 31 * 1080 / (((d.overlay || {}).text_size || 21) * PH), opacity: 1, fade_top: true, animate: false, timestamps: false });
  await ov.ready(); ov.resize(PW, PH, true);
  ov.draw(/** @type {CanvasRenderingContext2D} */ (panel.getContext('2d')), m.t + 2);
  g.drawImage(panel, 70, PY);
  const r = ov._row(ov.msgs.length - 1), ry = PY + ov.areaY1 - r.height;
  g.fillStyle = yellow; g.fillRect(70, ry, 8, r.height);
  // where and who
  const fit = (/** @type {string} */ s, /** @type {number} */ w) => { if (g.measureText(s).width <= w) return s; while (s.length > 3 && g.measureText(`${s}...`).width > w) s = s.slice(0, -1); return `${s}...`; };
  g.fillStyle = paint; g.font = `700 36px ${FONT}`;
  g.fillText(fit(title || 'Watch with AI chat', 940), 70, 1210);
  g.fillStyle = dim; g.font = `400 28px ${FONT}`;
  const handle = d.creator && /^[a-z0-9_-]{3,30}$/.test(d.creator.handle || '') ? `@${d.creator.handle}, ` : '';
  g.fillText(fit(`${handle}at ${at}, ${url.replace(/^https?:\/\//, '')}`, 940), 70, 1258);
  g.font = `400 24px ${FONT}`; g.textAlign = 'right';
  g.fillText('AI chat, real ✅ comment', 1010, 1306);
  ov.destroy?.();
  return new Promise((res) => C.toBlob(res, 'image/png'));
}
