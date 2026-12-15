// "The jokes, on the timeline": the strip under the player shows the plan the engine wrote, not only how busy chat
// is. A lane of the story's acts on top (chat.story.acts), every running bit as one coloured arc hopping from its
// setup to its payoff (chat.plan.bits), lore moments as flags (chat.plan.lore). The chat bars stay on the strip's
// canvas (app.js drawStrip); this lays one row of divs and one SVG (drawn in seconds, so a resize never redraws it)
// over it. Each bit is also a button under the strip: hover or focus lights its arc, press jumps to its next beat.
import { h, fmtTime } from "./ui.js";

const COLORS = ["#89ff6d", "#8fb4ff", "#7be39a", "#ffb347", "#d8b4fe", "#5fe6dc"];
const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
const clean = (s) => String(s || "").replace(/\s*#\d+$/, "");

/**
 * cell: the strip's grid cell (#strip-cell: acts lane, arcs, the canvas); ss: the host for the chips and the beat
 * line (#ss). seek(t) moves the player, now() reads it; announce(text) is the polite live line.
 */
export function storyStrip({ cell, ss, seek, now = () => 0, announce = () => {} }) {
  const acts = cell.querySelector("#ss-acts"), over = cell.querySelector("#ss-over");
  let parts = [];
  function clear() {
    acts.replaceChildren(); over.replaceChildren(); ss.replaceChildren(); ss.hidden = true;
    cell.classList.remove("has-acts", "has-arcs"); parts = [];
  }
  function light(i) {
    for (const x of [ss, over]) x.classList.toggle("is-lit", i !== null);
    parts.forEach((x) => x.classList.toggle("lit", i !== null && +x.dataset.bit === i));
  }
  function render(chat, duration) {
    clear();
    const dur = duration || chat?.duration || 0;
    if (!chat || !(dur > 0)) return;
    const plan = chat.plan || {}, pct = (t) => `${((100 * Math.max(0, Math.min(dur, t))) / dur).toFixed(3)}%`;
    const bits = (plan.bits || []).filter((b) => b?.bit && b.beats?.length).map((b) => ({ ...b, beats: b.beats.filter((x) => Number.isFinite(x.t) && x.t <= dur) })).filter((b) => b.beats.length);
    const lore = (plan.lore || []).filter((l) => Number.isFinite(l.t) && l.t <= dur);
    const story = (chat.story?.acts || []).filter((a) => Number.isFinite(a.t0) && Number.isFinite(a.t1) && a.t1 > a.t0 && a.t0 < dur);
    // the story's acts (a single "whole video" act says nothing)
    if (story.length > 1) {
      acts.append(...story.map((a, i) => h("span.ss-act", { style: { left: pct(a.t0), width: `calc(${pct(Math.min(dur, a.t1) - a.t0)} - 2px)` }, title: `Act ${i + 1}, ${fmtTime(a.t0)}–${fmtTime(a.t1)}: ${a.label}` },
        h("i", {}, String(i + 1)), h("b", {}, a.label))));
      cell.classList.add("has-acts");
    }
    if (!bits.length && !lore.length) return;
    cell.classList.add("has-arcs");
    // one path per bit through all its beats; the hop grows with the gap (capped), so a long callback reads as a long throw
    const layer = svg("svg", { class: "ss-arcs", viewBox: `0 0 ${dur} 40`, preserveAspectRatio: "none" });
    const dots = h("div.ss-dots");
    bits.forEach((b, i) => {
      const ts = b.beats.map((x) => x.t), col = COLORS[i % COLORS.length];
      if (ts.length > 1) {
        let d = `M ${ts[0]} 38`;
        for (let k = 1; k < ts.length; k++) {
          const a = ts[k - 1], c = ts[k], hop = Math.min(33, 9 + ((c - a) / dur) * 90), cy = 38 - hop / 0.75, w = (c - a) * 0.12;
          d += ` C ${a + w} ${cy}, ${c - w} ${cy}, ${c} 38`;
        }
        layer.append(svg("path", { d, class: "ss-arc", "data-bit": i, stroke: col, "vector-effect": "non-scaling-stroke" }));
      }
      b.beats.forEach((x, k) => dots.append(h(`i.ss-beat${k === b.beats.length - 1 && k > 0 ? ".pay" : k === 0 ? ".setup" : ""}`, { "data-bit": i, style: { left: pct(x.t), "--c": col } })));
    });
    lore.forEach((l) => dots.append(h("i.ss-lore", { style: { left: pct(l.t) }, title: `Lore · ${fmtTime(l.t)}: ${l.tag}` })));
    over.append(layer, dots);
    const say = h("p.ss-say"); // shown; the same words are announced once through announce()
    const chips = bits.map((b, i) => {
      let last = null; // the beat this chip last jumped to: pressing again while still there moves on to the next one
      const n = b.beats.length, first = b.beats[0].t, end = b.beats[n - 1].t;
      return h("button.ss-chip", { type: "button", style: { "--c": COLORS[i % COLORS.length] }, "data-bit": i,
        "aria-label": `Running bit: ${b.bit}, ${n === 1 ? `1 beat at ${fmtTime(first)}` : `${n} beats from ${fmtTime(first)} to ${fmtTime(end)}`}. Press to jump to the next beat.`,
        onclick: (e) => {
          const at = now(), k = b.beats.findIndex((x) => x.t > at + 0.6);
          const stay = last !== null && Math.abs(at - Math.max(0, b.beats[last].t - 1.5)) < 1;
          const next = stay ? (last + 1) % n : k === -1 ? 0 : k;
          last = next;
          const beat = b.beats[next];
          seek(Math.max(0, beat.t - 1.5)); // 1.5 s early, so you hear it land
          dots.querySelectorAll(".ss-beat.on").forEach((x) => x.classList.remove("on"));
          dots.querySelectorAll(`.ss-beat[data-bit="${i}"]`)[next]?.classList.add("on");
          say.style.setProperty("--c", COLORS[i % COLORS.length]);
          say.replaceChildren(h("b", {}, b.bit), h("span.ss-k", {}, `beat ${next + 1} of ${n} · ${fmtTime(beat.t)}`), beat.do ? h("span", {}, clean(beat.do)) : "");
          announce(`${b.bit}: beat ${next + 1} of ${n} at ${fmtTime(beat.t)}.${beat.do ? ` ${clean(beat.do)}` : ""}`);
          e.currentTarget.focus();
        },
        onpointerenter: () => light(i), onpointerleave: () => light(null), onfocus: () => light(i), onblur: () => light(null) },
      h("i", { "aria-hidden": "true" }), h("b", {}, b.bit), h("span.ss-n", { "aria-hidden": "true" }, b.beats.map((_, k) => h(`span${k === n - 1 && k > 0 ? ".pay" : ""}`))));
    });
    ss.append(h("div.ss-legend", {},
      bits.length ? h("span.ss-lab", {}, `${bits.length} running bit${bits.length === 1 ? "" : "s"}`) : null, ...chips,
      lore.length ? h("span.ss-lorekey", {}, h("i.ss-lore", { "aria-hidden": "true" }), `${lore.length} lore moment${lore.length === 1 ? "" : "s"}`) : null), say);
    ss.hidden = false;
    parts = [...layer.children, ...dots.querySelectorAll(".ss-beat"), ...chips];
  }
  return { render, clear, light };
}
