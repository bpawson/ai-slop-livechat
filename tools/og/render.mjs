// The share pictures: what a link to the site shows when it's pasted into a chat app. One 1200x630 JPEG per face
// (site/src/content/share.json "pictures"): the face's name on the cinder block, in the site's own concrete, Arial
// and safety yellow, with the AI label. Painted by a real browser from the site's own concrete pictures, so they
// change with them (run it again when site/public/memefx/ changes).
//
//   node tools/og/render.mjs              every picture, into site/public/og/
//   node tools/og/render.mjs make help    just those
//
// It uses the crew's shared browser when one is up (~/.cache/crew/browser.ws), else starts its own. Playwright comes
// from PLAYWRIGHT_MODULE (default: the copy the page checker uses).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SITE = `${ROOT}site/`;
const OUT = `${SITE}public/og/`;
const PLAYWRIGHT = process.env.PLAYWRIGHT_MODULE || 'playwright';
const WS_FILE = process.env.CREW_BROWSER_WS || `${process.env.HOME}/.cache/crew/browser.ws`;
export const W = 1200, H = 630;

const share = JSON.parse(readFileSync(`${SITE}src/content/share.json`, 'utf8'));
const picture = (/** @type {string} */ f) => `data:image/webp;base64,${readFileSync(`${SITE}public/memefx/${f}`).toString('base64')}`;
const esc = (/** @type {string} */ s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The block, seen a little from above and from the left, so its top with the two cores and one end show. */
function page({ big, line }) {
  const BW = 900, BH = 350, BD = 290; // front width and height, depth (px)
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; }
  body { background: radial-gradient(70% 55% at 52% 92%, #34332f 0%, #1d1d1b 60%, #121211 100%); font-family: Arial, "Liberation Sans", Helvetica, sans-serif; color: #141413; }
  .floor { position: absolute; left: 110px; right: 70px; bottom: 18px; height: 80px; border-radius: 50%; background: radial-gradient(closest-side, rgba(0,0,0,.92) 40%, rgba(0,0,0,0)); filter: blur(5px); }
  .scene { position: absolute; inset: 0; perspective: 2000px; perspective-origin: 50% 10%; }
  .block { position: absolute; left: 50%; top: 52%; width: ${BW}px; height: ${BH}px; margin: ${-BH / 2}px 0 0 ${-BW / 2}px; transform-style: preserve-3d; transform: translate(22px, 36px) translateZ(-260px) rotateX(-16deg) rotateY(14deg); }
  .f { position: absolute; left: 0; top: 0; backface-visibility: hidden; }
  .front { width: ${BW}px; height: ${BH}px; transform: translateZ(${BD / 2}px); background: #8d8c88 url("${picture('concrete-face.webp')}") 0 0 / 420px 420px; box-shadow: inset 0 3px 0 rgba(255,255,250,.28), inset 3px 0 0 rgba(255,255,250,.16), inset 0 -4px 0 rgba(0,0,0,.42), inset -3px 0 0 rgba(0,0,0,.3); padding: 22px; }
  .top { width: ${BW}px; height: ${BD}px; transform: rotateX(90deg) translateZ(${BD / 2}px); background: #8d8c88 url("${picture('concrete-top.webp')}") center / 100% 100% no-repeat; filter: brightness(1.12); box-shadow: inset 0 -3px 0 rgba(255,255,250,.3); }
  .end { width: ${BD}px; height: ${BH}px; left: ${(BW - BD) / 2}px; transform: rotateY(-90deg) translateZ(${BW / 2}px); background: #8d8c88 url("${picture('concrete-face.webp')}") 0 0 / 420px 420px; filter: brightness(.6); }
  .panel { width: 100%; height: 100%; background: rgba(217,215,209,.9); box-shadow: 0 0 0 1px rgba(0,0,0,.35); padding: 34px 44px; display: flex; flex-direction: column; justify-content: center; gap: 18px; }
  .label { align-self: flex-start; background: #f5c400; color: #000; font-weight: 700; font-size: 25px; letter-spacing: .02em; padding: 7px 13px 6px; }
  .big { font-weight: 700; line-height: 1.02; letter-spacing: -.01em; margin: 0; text-wrap: balance; white-space: pre-line; }
  .line { font-size: 34px; line-height: 1.2; margin: 0; color: #2c2c2a; }
  </style></head><body>
  <div class="floor"></div>
  <div class="scene"><div class="block">
    <div class="f top"></div><div class="f end"></div>
    <div class="f front"><div class="panel">
      <div class="label">AI SLOP LIVECHAT</div>
      <p class="big">${esc(big)}</p>
      <p class="line">${esc(line)}</p>
    </div></div>
  </div></div>
  </body></html>`;
}

/** The name as big as fits the panel: on one line if it can be big there, else on two even lines. */
async function fit(p) {
  await p.evaluate(() => {
    const big = /** @type {HTMLElement} */ (document.querySelector('.big')), label = /** @type {HTMLElement} */ (document.querySelector('.label'));
    const fits = (/** @type {number} */ px, /** @type {number} */ most) => {
      big.style.fontSize = `${px}px`;
      const lines = Math.round(big.offsetHeight / (px * 1.02));
      // centred in the panel: a label pushed up towards its edge means the words are too tall for it
      return big.scrollWidth <= big.clientWidth && label.offsetTop >= 50 && lines <= most;
    };
    for (let px = 128; px >= 84; px -= 2) if (fits(px, 1)) return;
    for (let px = 96; px > 40; px -= 2) if (fits(px, 2)) return;
  });
}

async function main() {
  const only = process.argv.slice(2);
  const list = Object.entries(share.pictures).filter(([id]) => !only.length || only.includes(id));
  if (!list.length) throw new Error(`no such picture: ${only.join(', ')} (share.json has ${Object.keys(share.pictures).join(', ')})`);
  const { chromium } = await import(PLAYWRIGHT);
  const shared = existsSync(WS_FILE);
  const browser = shared ? await chromium.connect(readFileSync(WS_FILE, 'utf8').trim()) : await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  mkdirSync(OUT, { recursive: true });
  try {
    for (const [id, words] of list) {
      const p = await ctx.newPage();
      await p.setContent(page(/** @type {any} */ (words)), { waitUntil: 'load' });
      await fit(p);
      const jpg = await p.screenshot({ type: 'jpeg', quality: 84 });
      writeFileSync(`${OUT}${id}.jpg`, jpg);
      console.log(`site/public/og/${id}.jpg  ${(jpg.length / 1024).toFixed(0)} KB`);
      await p.close();
    }
  } finally {
    await ctx.close(); // a shared browser belongs to the crew: only the context was ours
    if (!shared) await browser.close();
  }
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
