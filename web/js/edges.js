// Section edges: where two sections meet, the one that arrives draws a chat motif along the boundary, in its own
// colour (css/app.css, "section edges + textures"). Pure decoration: aria-hidden, inside the two sections' padding,
// never behind text. Each entrance runs once, as its edge scrolls into view; an edge on screen at load is simply there,
// and with reduced motion (the OS setting or the site's own switch) nothing moves.
//
// What the edges SAY is the crowd the visitor picked in Home's hero (8 crowds, Brain-rot by default): its own short
// lines, reactions, regulars and questions, from web/assets/edge-lines.json (tools/build_edge_lines.py: real engine
// output and the crowd's own pools, every line checked by slopchat/safety.py at "strict"). Picking a crowd swaps every
// edge on the page (setEdgeCrowd: a quick fade, instant with reduced motion) and is remembered per viewer
// (localStorage "slop_crowd", so every other page's edges speak the same way; without storage it is just this page).
//
//   <section class="band" data-edge="divider" data-edge-text="4 new messages">   the edge along this section's top
//   <section class="band help-hero" data-edge="thread" data-edge-at="foot" ...>   along its foot (what follows is not a band)
//   <body data-foot-edge="names">                                                 the footer's motif (default: bubbles)
//   <main data-edge="pins">                                                       Make: pins on the editor's ruler
//
// Motifs and their data-edge-* options:
//   bubbles  message bubbles standing on the edge, the crowd's lines, one typing  (none; the footer's are lit in all five colours)
//   emotes   reaction pills popping along it                              set="cheer" for the cheering crowd
//   names    name chips: real viewers first in gold, then the crowd's     real="name name" more="name name"
//   thread   a question, and its reply line curling into the section     ask="upload|price|start|discord" (the crowd's
//            question about the section), q="fallback question" who="name crowd" (fallback asker)
//   divider  a chat app's "new messages" line and pill, a line either side text="4 new messages"
//   ticker   a strip of chat lines along the foot of the section above   tag="A beat late" lines="one|two|three" (facts:
//            the crowd answers each one)
//   pins     Make only: the chat's moments on the editor's ruler
// mountEdges() is idempotent: ui.js calls it after the header and the footer go in, and Home (which also ships as a
// standalone bundle without ui.js) calls it itself.

const CROWD = { brainrot: "--crowd-brainrot", dynamic: "--crowd-dynamic", cynical: "--crowd-cynical", devotional: "--crowd-devotional",
  wholesome: "--crowd-wholesome", sportscaster: "--crowd-sportscaster", backseat: "--crowd-backseat", studyhall: "--crowd-studyhall" };
const ORDER = Object.keys(CROWD);
const KEY = "slop_crowd";
// the standalone bundle (tools/build_artifact.py, <html data-bundle>) keeps its files next to the page
const SRC = document.documentElement.hasAttribute("data-bundle") ? "assets/edge-lines.json" : "/assets/edge-lines.json";
// only if edge-lines.json can't load (offline, a blocked request): a crowd-neutral chat, as the edges always had
const FALLBACK = {
  lines: ["W edit", "CLIP IT", "chat is this real", "wait go back", "GG", "run it back", "the lag is the point", "no way", "lowkey goated",
    "W stream", "real", "hi chat"],
  reacts: ["W", "🔥", "GG", "💀", "LETS GO", "😭", "🐐", "+1", "no way", "👀"],
  cheer: ["LETS GO", "🎉", "W", "🔥", "GG", "👏", "W W W", "💯"],
  replies: ["real", "W", "+1", "facts", "fair", "noted"],
  names: ["CrustyGod", "pixel_fox", "nightOwl", "coffee.scholar", "sigma_main", "gentle.giant", "quietcritic", "blessed_beth"],
  ask: {},
};
const FIVE = ["--area-ai", "--area-look", "--area-real", "--area-export", "--area-editor"];
const ARROW = '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 2.5v10M3.5 8.5 8 13l4.5-4.5"/></svg>';

const reducedNow = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduce";
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const tone = (c) => `var(${CROWD[c] || CROWD.cynical})`;
const pict = (t) => /\p{Extended_Pictographic}/u.test(t) && !/[a-z0-9]/i.test(t); // emoji only: drawn a size up

// ---- the crowd: which one, and what it says ----
const stored = () => { try { const c = localStorage.getItem(KEY); return CROWD[c] ? c : null; } catch { return null; } };
let crowdNow = stored() || ORDER[0], db = null, loading = null;
export const edgeCrowd = () => crowdNow;
const voice = () => {
  const c = db?.crowds?.[crowdNow] || {}, v = { ...FALLBACK, ask: c.ask || {} };
  for (const k of ["lines", "reacts", "cheer", "replies", "names"]) if (c[k]?.length) v[k] = c[k];
  return v;
};
function load() {
  return (loading ||= fetch(SRC).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => { db = j?.crowds ? j : null; }));
}
// usernames get a chat's colours (one per name, the way a chat app gives each viewer one), starting with the crowd's own
const nameTone = (i) => tone(ORDER[(ORDER.indexOf(crowdNow) + i) % ORDER.length]);
// each edge takes the next few lines, so no two edges on a page open with the same line
let cursor = 0;
const take = (list, n) => { const out = []; for (let k = 0; k < n && list.length; k++) out.push(list[(cursor + k) % list.length]); cursor += n; return out; };

function build(kind, edge, o, host) {
  let seed = 7 + (host.id || "").length * 13; // a fixed scatter per edge, the same picture for everyone
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const v = voice();
  if (kind === "bubbles") {
    // the crowd's lines as message bubbles standing on the edge (r = a reply on the right, one typing every so often)
    const row = el("div", "eb-row"), W = Math.max(host.getBoundingClientRect().width, window.screen?.width || 0, 1600) + 160;
    const lines = take(v.lines, 14);
    let x = 0, i = 0;
    while (x < W && i < 60) {
      const typing = i % 7 === 3, t = typing ? "" : lines[i % lines.length];
      const b = el("i", "eb" + (typing ? " typing" : i % 4 === 2 ? " r" : ""));
      b.style.cssText = `--i:${i};--h:${[22, 24, 22, 26, 22, 24][i % 6]}px`; // a ragged skyline, like a real chat column
      if (typing) b.innerHTML = "<s></s><s></s><s></s>";
      else b.innerHTML = pict(t) ? `<span class="em">${esc(t)}</span>` : esc(t);
      const w = typing ? 44 : 20 + [...t].length * (pict(t) ? 15 : 6.6); // estimated: the row only needs to reach past the edge
      if (o.five) b.style.setProperty("--c", `var(${FIVE[Math.min(4, Math.floor(((x + w / 2) / Math.max(1, Math.min(W - 160, innerWidth))) * 5))]})`);
      row.append(b); x += w + 10; i++;
    }
    edge.append(row);
  } else if (kind === "emotes") {
    // the crowd's reactions, reshuffled each time round so the row never repeats in step
    const base = o.set === "cheer" ? v.cheer : v.reacts, list = [];
    while (list.length < 24) {
      const round = [...base].sort(() => rnd() - 0.5);
      if (round[0] === list.at(-1)) round.push(round.shift());
      list.push(...round);
    }
    list.length = 24;
    const order = list.map((_, i) => i).sort(() => rnd() - 0.5), row = el("div", "ee-row");
    list.forEach((t, i) => {
      const p = el("i", "ee" + (i % 5 === 2 ? " big" : ""), pict(t) ? `<span class="em">${esc(t)}</span>` : esc(t));
      p.style.cssText = `--gap:${Math.round(10 + rnd() * 34)}px;--dy:${Math.round((rnd() - 0.5) * 8)}px;--r:${Math.round((rnd() - 0.5) * 14)}deg;--o:${order[i]}`;
      row.append(p);
    });
    edge.append(row);
  } else if (kind === "names") {
    const row = el("div", "en-row"), list = (o.real || "realSara").split(/\s+/).filter(Boolean).map((n) => [n, true]);
    const more = (o.more || "").split(/\s+/).filter(Boolean); let k = 0;
    v.names.forEach((n, i) => { list.push([n, false]); if (i % 3 === 1 && k < more.length) list.push([more[k++], true]); });
    let ai = 0;
    list.forEach(([n, real], i) => {
      const chip = el("i", "en" + (real ? " real" : ""), real ? `${esc(n)} ✅` : esc(n));
      if (!real) chip.style.setProperty("--n", nameTone(ai++));
      chip.style.setProperty("--i", i); row.append(chip);
    });
    edge.append(row);
  } else if (kind === "thread") {
    // the crowd asks about the section below; a regular asks it (or, without the crowd's lines, the page's own question)
    const ask = v.ask?.[o.ask], [who0, c0] = (o.who || "nightOwl backseat").split(/\s+/);
    const who = ask ? v.names[[...(o.ask || "")].reduce((a, ch) => a + ch.charCodeAt(0), 0) % v.names.length] : who0;
    const q = el("i", "et-q", `<span class="av">${esc([...who][0].toUpperCase())}</span><span class="who">${esc(who)}</span><span class="tx">${esc(ask || o.q || "wait, how does this work?")}</span>`);
    q.style.setProperty("--n", ask ? tone(crowdNow) : tone(c0));
    const NS = "http://www.w3.org/2000/svg", s = document.createElementNS(NS, "svg"), p = document.createElementNS(NS, "path");
    s.setAttribute("class", "et-line"); s.setAttribute("viewBox", "0 0 48 36"); s.setAttribute("focusable", "false");
    p.setAttribute("d", "M1 0 V20 Q1 33 14 33 H47"); p.style.strokeDasharray = "80"; s.append(p);
    edge.append(s, q, el("i", "et-a", "<s></s><s></s><s></s>"));
  } else if (kind === "divider") {
    // the pill, with a chat line either side of it (wide screens: css hides them where they'd crowd the pill)
    const [a, b] = take(v.lines, 2), [na, nb] = [v.names[cursor % v.names.length], v.names[(cursor + 5) % v.names.length]];
    const m = (n, t, i) => `<span class="ed-m" style="--n:${nameTone(i)}"><b>${esc(n)}</b>${esc(t)}</span>`;
    edge.append(el("div", "ed", `${m(na, a, 0)}<span class="ed-pill">${esc(o.text || "New messages")}${ARROW}</span>${m(nb, b, 3)}`));
  } else if (kind === "ticker") {
    const k = el("div", "ek"), t = el("div", "ek-track");
    k.append(el("span", "ek-tag", esc(o.tag || "Live chat")));
    // the page's own lines (facts), each answered by the crowd; or the crowd's lines
    const facts = o.lines ? o.lines.split("|").map((l) => l.trim()).filter(Boolean) : null;
    const said = facts ? facts.flatMap((f, i) => [f, v.replies[(cursor + i) % v.replies.length]]) : take(v.lines, 12);
    if (facts) cursor += facts.length;
    said.forEach((l, i) => {
      const m = el("span", "", `<b>${esc(v.names[(i * 5 + 1) % v.names.length])}</b>${esc(l)}`);
      m.firstChild.style.setProperty("--n", nameTone(i)); t.append(m);
    });
    k.append(t); edge.append(k);
  } else if (kind === "pins") {
    const cs = ORDER; let x = 64 + Math.round(rnd() * 30);
    while (x < 2600) { const p = el("i", "ep"); p.style.cssText = `--x:${x}px;--n:${tone(cs[Math.floor(rnd() * cs.length)])}`; edge.append(p); x += 40 * (1 + Math.floor(rnd() * 4)); }
  } else return false;
  return true;
}

const specs = new Map(); // edge element -> how to draw it again (a crowd swap)
function add(host, kind, o, foot) {
  if (!host || host.querySelector(":scope > .edge")) return null;
  const edge = el("div", `edge edge--${kind}${foot ? " at-foot" : ""}`);
  edge.setAttribute("aria-hidden", "true");
  if (!build(kind, edge, o, host)) return null;
  specs.set(edge, { kind, o, host });
  foot ? host.append(edge) : host.prepend(edge);
  return edge;
}

let io = null;
function mountNow() {
  const made = [];
  for (const host of document.querySelectorAll("[data-edge]")) {
    const d = host.dataset;
    made.push(add(host, d.edge, { text: d.edgeText, q: d.edgeQ, ask: d.edgeAsk, who: d.edgeWho, tag: d.edgeTag, lines: d.edgeLines, set: d.edgeSet,
      real: d.edgeReal, more: d.edgeMore }, d.edgeAt === "foot"));
  }
  const foot = document.querySelector(".site-footer"), b = document.body.dataset;
  if (foot) made.push(add(foot, b.footEdge || "bubbles", { five: !b.footEdge, real: b.footReal, more: b.footMore }, false));
  const fresh = made.filter(Boolean);
  if (!fresh.length || reducedNow() || !("IntersectionObserver" in window)) return;
  io ||= new IntersectionObserver((es) => {
    for (const x of es) if (x.isIntersecting) { x.target.classList.replace("is-pre", "is-in"); io.unobserve(x.target); }
  }, { rootMargin: "0px 0px -12% 0px" });
  for (const e of fresh) {
    if (e.getBoundingClientRect().top < innerHeight * 0.88) continue; // on screen at load: already there
    e.classList.add("is-pre"); io.observe(e);
  }
}
// the crowd's lines first (a small file, usually cached), then the edges; without it, the neutral fallback
export function mountEdges() { load().then(mountNow); }

// ---- the crowd swap ----
function redraw(edge) {
  const s = specs.get(edge);
  if (!s || !edge.isConnected) { specs.delete(edge); return; }
  edge.replaceChildren(); build(s.kind, edge, s.o, s.host);
}
let swapGen = 0;
// Every edge on the page speaks for `style` from now on. A user's pick (save) is remembered for the other pages; the
// edges on screen fade across (instant with reduced motion), the rest just change.
export function setEdgeCrowd(style, { save = true } = {}) {
  if (!CROWD[style]) return;
  if (save) try { localStorage.setItem(KEY, style); } catch { /* no storage: this page only */ }
  if (style === crowdNow && db) return;
  crowdNow = style;
  const gen = ++swapGen;
  load().then(() => {
    if (gen !== swapGen) return; // a newer pick won (arrowing through the chips)
    cursor = 0;
    const still = reducedNow();
    for (const edge of specs.keys()) {
      const r = edge.getBoundingClientRect(), seen = !still && r.bottom > 0 && r.top < innerHeight && !edge.classList.contains("is-pre");
      if (!seen) { redraw(edge); continue; }
      const outs = [...edge.children].map((c) => c.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 110, easing: "ease-in", fill: "forwards" })).filter(Boolean);
      const swap = () => {
        if (gen !== swapGen) return;
        redraw(edge);
        edge.classList.remove("is-swap"); void edge.offsetWidth; edge.classList.add("is-swap");
        setTimeout(() => edge.classList.remove("is-swap"), 900);
      };
      outs.length ? Promise.all(outs.map((a) => a.finished)).then(swap, swap) : swap();
    }
  });
}
// another tab picked a crowd: follow it
addEventListener("storage", (e) => { if (e.key === KEY && CROWD[e.newValue]) setEdgeCrowd(e.newValue, { save: false }); });
