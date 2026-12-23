// @ts-check
// Swiping a comment on a touch screen: right approves, left rejects. The row slides with the finger and marks which
// way it's going; past a third of its width, letting go decides. Vertical scrolling stays the browser's (touch-action:
// pan-y on the rows), and the buttons and the A / R keys stay the way to do it without a gesture.

/**
 * @param {HTMLElement} body  holds the .clist
 * @param {(id: number) => string | undefined} statusOf
 * @param {(id: number, action: 'approve' | 'reject') => void} decide
 */
export function swipe(body, statusOf, decide) {
  /** @type {{ el: HTMLElement, id: number, x: number, y: number, dx: number, on: boolean, w: number } | null} */
  let sw = null, eat = false;
  body.addEventListener('pointerdown', (e) => {
    const t = /** @type {Element} */ (e.target), el = /** @type {HTMLElement | null} */ (t.closest('.clist > li'));
    if (e.pointerType !== 'touch' || !e.isPrimary || !el || t.closest('button, a, input, label')) return;
    sw = { el, id: +(el.dataset.id || 0), x: e.clientX, y: e.clientY, dx: 0, on: false, w: el.offsetWidth };
  });
  body.addEventListener('pointermove', (e) => {
    if (!sw || !e.isPrimary) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
    if (!sw.on) { if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { sw = null; return; } if (Math.abs(dx) < 12) return; sw.on = true; }
    const st = statusOf(sw.id), stuck = (dx > 0 && st === 'approved') || (dx < 0 && st === 'rejected'); // nothing to do that way
    sw.dx = stuck ? 0 : dx;
    sw.el.style.transform = `translateX(${Math.round(stuck ? dx / 5 : dx)}px)`;
    sw.el.dataset.swipe = dx > 0 ? 'approve' : 'reject';
  });
  const up = (/** @type {boolean} */ cancel) => {
    if (!sw) return;
    const { el, id, dx, w, on } = sw;
    sw = null;
    if (!on) return;
    eat = true; setTimeout(() => { eat = false; }, 400);
    el.style.transform = ''; delete el.dataset.swipe;
    if (!cancel && Math.abs(dx) > w * 0.32) decide(id, dx > 0 ? 'approve' : 'reject');
  };
  body.addEventListener('pointerup', () => up(false));
  body.addEventListener('pointercancel', () => up(true));
  body.addEventListener('click', (e) => { if (eat) { eat = false; e.stopPropagation(); e.preventDefault(); } }, true); // the tap that ends a swipe
}
