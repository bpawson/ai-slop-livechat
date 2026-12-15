// The real cinder block (src/components/block/block3d.js, gl.js, mesh.js) in a real browser: it takes over from the
// CSS block, the face in front stays flat on the screen at rest, it draws only while it moves, it turns at a usable
// frame rate with the CPU slowed 4 times, it follows the window to a phone's size, and the CSS block stays (or comes
// back) without WebGL, with software WebGL, and when the graphics chip drops the context.
//
// The check's browser has no graphics chip (software WebGL), which keeps the CSS block on its own; localStorage
// "block" = "3d" takes the real one anyway, as a visitor's own pick would.

const STAGE = '[data-stage]';
/** Counts the real block's draws (the page's own code is untouched). */
const COUNT_DRAWS = () => {
  const gl = /** @type {any} */ (window).WebGL2RenderingContext?.prototype;
  if (!gl) return;
  const draw = gl.drawElements;
  /** @type {any} */ (window).__draws = 0;
  gl.drawElements = function (...a) { /** @type {any} */ (window).__draws++; return draw.apply(this, a); };
};

/** What the block looks like right now. @param {any} page */
const state = (page) => page.evaluate((sel) => {
  const stage = document.querySelector(sel), face = document.querySelector('#face'), canvas = stage?.querySelector('canvas.real');
  return {
    block: stage?.dataset.block || null,
    canvas: canvas ? { w: canvas.width, h: canvas.height, cw: canvas.clientWidth, ch: canvas.clientHeight } : null,
    stage: { w: stage?.clientWidth, h: stage?.clientHeight },
    flat: !document.querySelector('[data-block]').style.transform && !face.style.transform,
    css: getComputedStyle(face, '::before').opacity,
    draws: /** @type {any} */ (window).__draws ?? null,
    face: face?.dataset.face,
  };
}, STAGE);

/** The middle of the front face's left rim (concrete, not the painted panel): how bright it is on screen. @param {any} page */
async function rimLuma(page) {
  const r = await page.evaluate(() => { const b = document.querySelector('#face').getBoundingClientRect(); return { x: Math.round(b.left + 5), y: Math.round(b.top + b.height / 2) }; });
  const png = await page.screenshot({ clip: { x: r.x, y: r.y, width: 6, height: 40 } });
  // the page decodes the screenshot for us (no image library needed)
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = new OffscreenCanvas(img.width, img.height), g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, img.width, img.height).data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    return Math.round(sum / (px.length / 4));
  }, png.toString('base64'));
}

/** @param {any} page */
async function realBlock(page) {
  const problems = [], lines = [];
  // on its own, in a browser with only software WebGL: the CSS block stays
  await page.waitForTimeout(1500);
  const own = await state(page);
  if (own.block || own.canvas) problems.push(`real block: took over on software WebGL (${JSON.stringify(own)})`);
  lines.push(`real block: software WebGL keeps the CSS block (${own.block ? 'NO' : 'yes'})`);

  // picked: it takes over after the first paint, flat at rest, the CSS concrete faded off it, the canvas the stage's size
  await page.addInitScript(COUNT_DRAWS);
  await page.evaluate(() => localStorage.setItem('block', '3d'));
  const t0 = Date.now();
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction((sel) => document.querySelector(sel)?.dataset.block === '3d', STAGE, { timeout: 20_000 });
  const took = Date.now() - t0;
  await page.waitForTimeout(500);   // the CSS concrete's fade
  const at = await state(page);
  const dpr = await page.evaluate(() => Math.min(1.5, devicePixelRatio));
  if (!at.flat) problems.push('real block: the face in front is not flat at rest');
  if (at.css !== '0') problems.push(`real block: the CSS concrete is still showing (opacity ${at.css})`);
  if (!at.canvas || at.canvas.w !== Math.round(at.stage.w * dpr) || at.canvas.cw !== at.stage.w || at.canvas.ch !== at.stage.h) problems.push(`real block: canvas ${JSON.stringify(at.canvas)} for a ${JSON.stringify(at.stage)} stage`);
  const luma = await rimLuma(page);
  if (luma < 70) problems.push(`real block: the rim is ${luma} bright (no concrete drawn?)`);
  lines.push(`real block: took over ${took} ms after the reload (the CSS block until then), flat at rest: ${at.flat}, rim ${luma}/255, canvas ${at.canvas?.w}x${at.canvas?.h}`);

  // nothing drawn at rest
  const d0 = (await state(page)).draws;
  await page.waitForTimeout(1200);
  const d1 = (await state(page)).draws;
  if (d1 !== d0) problems.push(`real block: drew ${d1 - d0} frames at rest`);

  // a turn with the CPU four times slower: every frame drawn, and how long they take
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__gaps = []; let last = 0;
    const tick = (t) => { if (last) w.__gaps.push(t - last); last = t; if (w.__gaps.length < 400 && !w.__stop) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await page.evaluate(() => document.querySelector('[data-menu] a[data-to="pricing"]').click());
  await page.waitForFunction(() => document.querySelectorAll('[data-face]').length === 2, null, { timeout: 15_000 });
  const mid = await page.evaluate(() => { const w = /** @type {any} */ (window); return { draws: w.__draws, ticks: w.__gaps.length }; });
  await page.waitForFunction(() => document.querySelectorAll('[data-face]').length === 1 && document.querySelector('#face')?.dataset.face === 'pricing', null, { timeout: 30_000 });
  const gaps = await page.evaluate(() => { const w = /** @type {any} */ (window); w.__stop = true; return w.__gaps; });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const after = await state(page);
  // every frame of the turn is drawn (how many there are depends on this browser's software WebGL, not the block)
  const drawn = after.draws - mid.draws, frames = gaps.length - mid.ticks;
  const sorted = [...gaps].sort((a, b) => a - b), pct = (/** @type {number} */ p) => Math.round(sorted[Math.floor((sorted.length - 1) * p)] * 10) / 10;
  if (drawn < Math.max(3, frames * 0.8 - 2)) problems.push(`real block: ${drawn} frames drawn over a turn of ${frames}`);
  if (!after.flat) problems.push('real block: not flat after the turn');
  lines.push(`real block: Privacy -> Pricing at 4x CPU: ${drawn} of ${frames} frames drawn, frame gaps median ${pct(0.5)} ms, 95th ${pct(0.95)} ms (software WebGL here: the chip's share is the CPU's too)`);

  // a phone's window: the canvas and the block follow it, the face still flat
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  const phone = await state(page);
  if (!phone.flat || !phone.canvas || phone.canvas.cw !== phone.stage.w || phone.canvas.ch !== phone.stage.h) problems.push(`real block: at 390 x 844 ${JSON.stringify(phone)}`);
  lines.push(`real block: resized to a phone, canvas ${phone.canvas?.cw}x${phone.canvas?.ch} CSS px, flat: ${phone.flat}`);
  await page.setViewportSize({ width: 1440, height: 900 });

  // the graphics chip drops the context: the CSS concrete is back at once, and the block still turns
  await page.evaluate(() => document.querySelector('canvas.real').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
  await page.waitForTimeout(300);
  const lost = await state(page);
  if (lost.block || lost.canvas || lost.css !== '1') problems.push(`real block: after a lost context ${JSON.stringify(lost)}`);
  await page.evaluate(() => document.querySelector('[data-menu] a[data-to="home"]').click());
  await page.waitForFunction(() => document.querySelectorAll('[data-face]').length === 1 && document.querySelector('#face')?.dataset.face === 'home', null, { timeout: 30_000 });
  lines.push(`real block: lost context: back to the CSS block (${lost.block ? 'NO' : 'yes'}), and it still turns`);

  // no WebGL at all: the CSS block, nothing else happens
  const ctx = await page.context().browser().newContext({ viewport: { width: 1024, height: 768 } });
  try {
    await ctx.addInitScript(() => {
      localStorage.setItem('block', '3d');
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...a) { return /webgl/.test(String(type)) ? null : get.call(this, type, ...a); };
    });
    const p2 = await ctx.newPage();
    const errors = [];
    p2.on('pageerror', (e) => errors.push(e.message));
    p2.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await p2.goto(new URL('/legal/privacy/', page.url()).href, { waitUntil: 'load' });
    await p2.waitForTimeout(2500);
    const none = await state(p2);
    if (none.block || none.canvas || none.css !== '1' || errors.length) problems.push(`real block: without WebGL ${JSON.stringify(none)} ${errors.join('; ')}`);
    lines.push(`real block: without WebGL the CSS block stays (${none.block ? 'NO' : 'yes'}), no errors (${errors.length})`);
  } finally { await ctx.close(); }
  await page.evaluate(() => localStorage.removeItem('block'));
  return { lines, problems };
}

export const BLOCK3D_PROBES = {
  '/legal/privacy/': { probe: realBlock },
};
