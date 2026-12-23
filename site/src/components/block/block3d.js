// @ts-check
// When the real cinder block takes over from the CSS one. The CSS block is what the page paints first and what it
// keeps when the device shouldn't spend the effort: no WebGL2, software WebGL, Save-Data on, a phone with very
// little memory, a battery nearly flat. Otherwise, once the page has loaded and gone quiet, gl.js (about 8 kB) and
// the concrete's maps (about 130 kB) come in and the real block is put under the faces.
//
// localStorage "block" can pick: "css" keeps the CSS block, "3d" takes the real one even with software WebGL (the
// page checker's browser has no graphics chip).

/** @typedef {{ saveData?: boolean } | undefined} Connection */

/**
 * Whether to try at all, from what can be known at once. `pick` is the "block" setting.
 * @param {{ pick: string | null, saveData: boolean, memory: number | undefined, small: boolean }} d
 */
export function worthTrying({ pick, saveData, memory, small }) {
  if (pick === 'css' || small) return false;
  if (pick === '3d') return true;
  return !saveData && !(memory !== undefined && memory < 2);
}

/** A battery that's low and not charging keeps the CSS block (where the browser says). */
async function batteryLow() {
  try {
    const b = await /** @type {any} */ (navigator).getBattery?.();
    return !!b && !b.charging && b.level < 0.2;
  } catch { return false; }
}

/**
 * @param {HTMLElement} stage
 * @param {{ attach: (r: import('./gl.js').Real) => void, detach: () => void }} block
 */
export function upgrade(stage, block) {
  let pick = null;
  try { pick = localStorage.getItem('block'); } catch { /* blocked storage: no pick */ }
  const ok = worthTrying({
    pick,
    saveData: /** @type {any} */ (navigator).connection?.saveData === true,
    memory: /** @type {any} */ (navigator).deviceMemory,
    small: stage.dataset.real === undefined,      // the viewers' small block stays CSS (see Block.astro)
  });
  if (!ok) return;
  const go = async () => {
    if (pick !== '3d' && await batteryLow()) return;
    const { createReal } = await import('./gl.js');
    const real = await createReal({ force: pick === '3d', onLost: () => block.detach() });
    if (real) block.attach(real);
  };
  // after the first paint and the page's own work: when the browser is idle, or a second after load at the latest
  const later = () => ('requestIdleCallback' in window ? requestIdleCallback(() => go(), { timeout: 1000 }) : setTimeout(go, 200));
  if (document.readyState === 'complete') later();
  else addEventListener('load', later, { once: true });
}
