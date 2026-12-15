// Controls (the broadcast console kit, app.css "CONTROLS"): the one bit of the kit CSS can't do alone.
// Every slider's track is drawn as a level meter lit up to its value, and Chrome and Safari have no way to style "the
// part before the thumb" (Firefox has ::-moz-range-progress). So this writes --fill (0% to 100%) on every
// input[type="range"] and keeps it true: when you drag (input / change), when code sets .value or .valueAsNumber
// (the setters are wrapped once), and for sliders added later (one observer on the document).
// Imported by ui.js (every app page) and by Home's own module (it has no ui.js). Safe to call more than once.
let installed = false;

function sync(el) {
  const min = el.min === "" ? 0 : +el.min, max = el.max === "" ? 100 : +el.max;
  const p = ((+el.value - min) / ((max - min) || 1)) * 100;
  el.style.setProperty("--fill", `${Math.max(0, Math.min(100, p)).toFixed(2)}%`);
}
const syncAll = (root) => root.querySelectorAll?.('input[type="range"]').forEach(sync);

export function initControls(root = document) {
  if (installed) { syncAll(root); return; }
  installed = true;
  const on = (e) => { if (e.target?.type === "range") sync(e.target); };
  document.addEventListener("input", on, true);
  document.addEventListener("change", on, true);
  // code that moves a slider (presets, Reset, undo) sets .value: keep the meter in step
  for (const prop of ["value", "valueAsNumber"]) {
    const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, prop);
    if (!d?.set) continue;
    Object.defineProperty(HTMLInputElement.prototype, prop, { ...d, set(v) { d.set.call(this, v); if (this.type === "range") sync(this); } });
  }
  const start = () => {
    syncAll(document);
    new MutationObserver((ms) => {
      for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches('input[type="range"]')) sync(n); else syncAll(n); }
    }).observe(document.body || document.documentElement, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
}
