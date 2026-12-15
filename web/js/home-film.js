// Home, How it works, step 3 ("Pick a crowd, press generate"): the engine as a scroll film. The step's picture
// becomes a small monitor, and scrolling plays one real moment through the four stages its chips already name
// (Listens, Watches, Plans the bits, Writes) while the step rises into place: it is done as the step pins, so the
// next step arrives in the same rhythm as the others (no dwell, 2026-11-04).
//
//   engineFilm(stepLi, data.film);
//
// data.film is real engine output for the sample match (tools/build_landing_data.py): the transcript before 0:18, the
// 512 px snapshot the browser sent at 0:18 and what the analysis read in it, the Brain-rot showrunner's notes that
// point at it, and the chat around it with each line's lag. Scroll is the timeline: every frame is a pure function of
// scroll (nothing runs on a timer), and the scroll listener only exists while the step is on screen. Reduced motion:
// the stages cut (no flash, no typing, no slides). Phones: the card scrolls normally and the film follows its trip up
// the screen.

const STAGES = ["Listens", "Watches", "Plans the bits", "Writes"];
const ROLE = { viewer: "#b0b0b0", member: "#ff85df", mod: "#7896ff", creator: "#76ff54" };
const TAG = { lore: ["ok", "LORE"], bit: ["bit", "RUNNING JOKE"], nickname: ["nick", "NICKNAME"] };
// Slop for each stage (listening, peeking, the showrunner, on the mic); literal paths, so tools/build_artifact.py finds them
const POSES = [["assets/illustrations/mascot-listen.webp", "assets/illustrations/mascot-listen.png"],
  ["assets/illustrations/mascot-curious.webp", "assets/illustrations/mascot-curious.png"],
  ["assets/illustrations/mascot-showrunner.webp", "assets/illustrations/mascot-showrunner.png"],
  ["assets/illustrations/mascot-mic.webp", "assets/illustrations/mascot-mic.png"]];
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const reducedNow = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduce";

export function engineFilm(li, F) {
  const card = li?.querySelector(".stack-card"), illo = card?.querySelector(".illo");
  if (!F || !illo) return null;
  const chips = [...card.querySelectorAll(".stat-chips > .stat-chip")];
  li.classList.add("film-li"); card.classList.add("film-card");

  // what chat wrote, with the words it took from the snapshot lit
  const words = new RegExp(`\\b(${(F.words || []).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") || "\\u0000"})\\b`, "gi");
  const lit = (s) => esc(s).replace(words, "<em>$1</em>");
  const heard = F.heard.at(-1), first = F.chat.find((c) => c[0] > 0), lore = F.plan.find((p) => p.tag === "lore");
  const summary = `One real moment through the engine, at ${mmss(F.t)} of the sample match. It hears “${heard?.[1] || ""}” ` +
    `It sees ${F.seen.text || "the moment"} on screen: ${F.seen.event.replace(/\.$/, "")}, hype ${F.seen.hype} of 10. ` +
    (lore ? `The showrunner saves it as a running bit of lore, “${lore.text}”${lore.back ? `, and chat brings it back at ${mmss(lore.back[0])}` : ""}. ` : "") +
    (first ? `Chat writes “${first[3]}” ${first[0].toFixed(1)} seconds later.` : "");
  const waveH = Array.from({ length: 34 }, (_, i) => (0.25 + 0.75 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.45))).toFixed(2));
  const planLine = (p) => {
    const [cls, tag] = TAG[p.tag] || ["bit", p.tag.toUpperCase()];
    const body = p.tag === "lore" ? `<q>${esc(p.text)}</q>${p.back ? `: chat brings it back at ${mmss(p.back[0])}` : ""}`
      : p.tag === "bit" ? `<q>${esc(p.text)}</q> starts at ${mmss(p.t)}, with this moment's energy`
      : `chat calls you <q>${esc(p.text)}</q>`;
    return `<div class="film-line plan"><span><span class="film-tag ${cls}">${tag}</span>${body}</span></div>`;
  };
  const film = document.createElement("div");
  film.className = "film"; film.dataset.stage = "0";
  film.setAttribute("role", "img"); film.setAttribute("aria-label", summary);
  film.innerHTML = `
  <div class="film-slop" aria-hidden="true">${POSES.map(([webp, png], i) => `<picture data-s="${i}"><source srcset="${webp}" type="image/webp"><img src="${png}" alt="" loading="lazy" decoding="async"></picture>`).join("")}</div>
  <div class="film-mon lp-screen" aria-hidden="true">
    <div class="film-top"><span>Engine · ${mmss(F.t)}</span><span><b class="film-n">1</b> / 4</span></div>
    <div class="film-frame"><img src="${esc(F.frame)}" alt="" width="512" height="288" loading="lazy" decoding="async"><span class="film-stamp">snapshot · 512 px</span>
      ${F.boxes.map((b) => `<span class="film-box${b.r ? " r" : ""}${b.b ? " b" : ""}" style="--x:${b.x}%;--y:${b.y}%;--w:${b.w}%;--hh:${b.h}%"><span>${esc(b.label)}</span></span>`).join("")}
      <div class="film-wave">${waveH.map((h) => `<i style="--h:${h}"></i>`).join("")}</div>
      <span class="film-flash"></span></div>
    <div class="film-cap">
      <div class="film-pane" data-s="0"><span class="film-h">heard, timestamped</span>
        ${F.heard.map(([t, s]) => `<div class="film-line"><span class="t">${mmss(t)}</span><q data-full="${esc(s)}">${esc(s)}</q></div>`).join("")}</div>
      <div class="film-pane" data-s="1"><span class="film-h">seen in the snapshot</span>
        ${[["text", F.seen.text], ["event", F.seen.event.replace(/^Player /, "").replace(/\.$/, "")], ["hype", `${F.seen.hype} of 10, mood: ${F.seen.mood}`]]
          .filter(([, v]) => v).map(([k, v]) => `<div class="film-line"><span class="t">${k}</span><span>${esc(v)}</span></div>`).join("")}</div>
      <div class="film-pane" data-s="2"><span class="film-h">the showrunner's plan</span>${F.plan.map(planLine).join("")}</div>
      <div class="film-pane" data-s="3"><span class="film-h">chat, a beat late</span>
        ${F.chat.map(([t, u, r, s]) => `<div class="film-line late"><span class="t">${t < 0 ? "−" + (-t).toFixed(1) : "+" + t.toFixed(1)}s</span><span><b style="color:${ROLE[r] || ROLE.viewer}">${esc(u)}</b>${lit(s)}</span></div>`).join("")}</div>
    </div>
    <div class="film-bar">${STAGES.map(() => "<i></i>").join("")}</div>
  </div>`;
  illo.replaceWith(film);
  const $$ = (s) => [...film.querySelectorAll(s)];
  const bars = $$(".film-bar i"), waves = $$(".film-wave i"), boxes = $$(".film-box"), n = film.querySelector(".film-n");
  const panes = $$(".film-pane").map((p) => [...p.querySelectorAll(".film-line")]);
  const quotes = $$(".film-pane[data-s='0'] q");
  const lagSpan = Math.max(6, ...F.chat.map((c) => c[0] + 1.6));

  // p in 0..1 -> the whole film. Each stage is a quarter; q is the progress inside it.
  let shown = -1;
  function render(p) {
    const st = Math.min(3, Math.floor(p * 4)), q = Math.min(1, p * 4 - st), still = reducedNow();
    if (st !== shown) {
      shown = st; film.dataset.stage = String(st); n.textContent = st + 1;
      chips.forEach((c, i) => { c.classList.toggle("live", i === st); c.classList.toggle("done", i < st); });
    }
    bars.forEach((b, i) => b.style.setProperty("--f", i < st ? 1 : i === st ? q.toFixed(3) : 0));
    // Listens: the waveform scans and the words type out as they are heard
    waves.forEach((w, i) => w.classList.toggle("on", st > 0 || still || i / waves.length < q));
    panes[0].forEach((l, i) => {
      const a = i / panes[0].length, on = st > 0 || still || q > a;
      l.classList.toggle("on", on);
      const el = quotes[i], full = el.dataset.full, k = st > 0 || still ? 1 : Math.max(0, Math.min(1, (q - a) * panes[0].length));
      el.textContent = on ? [...full].slice(0, Math.ceil([...full].length * k)).join("") : full;
    });
    // Watches: the snapshot lands with a flash, then what it read is boxed
    film.style.setProperty("--flash", st === 1 && !still ? Math.max(0, 1 - q * 7).toFixed(3) : 0);
    boxes.forEach((b, i) => b.classList.toggle("on", st > 1 || (st === 1 && (still || q > 0.12 + i * 0.18))));
    panes[1].forEach((l, i) => l.classList.toggle("on", st > 1 || (st === 1 && (still || q > 0.2 + i * 0.22))));
    // Plans the bits: the showrunner's notes, one by one
    panes[2].forEach((l, i) => l.classList.toggle("on", st > 2 || (st === 2 && (still || q > 0.1 + i * 0.28))));
    // Writes: each line lands at its real lag
    panes[3].forEach((l, i) => l.classList.toggle("on", st === 3 && (still || q > (F.chat[i][0] + 2.2) / lagSpan)));
  }

  // scroll -> p: the monitor's own trip up the screen. Pinned (a laptop): from its top at 85% of the window to where it
  // stops when the step pins, so the film is done the moment the step pins and the next step's arrival isn't held up.
  // Not pinned (phones, short screens): over 70% of the window's height.
  function progress() {
    const cs = getComputedStyle(li), fr = film.getBoundingClientRect();
    if (cs.position === "sticky") {
      const pinned = parseFloat(cs.top) + (fr.top - card.getBoundingClientRect().top); // where the monitor stops
      return (innerHeight * 0.85 - fr.top) / Math.max(1, innerHeight * 0.85 - pinned);
    }
    return (innerHeight * 0.85 - fr.top) / (innerHeight * 0.7);
  }
  let raf = 0;
  const tick = () => { raf = 0; render(Math.max(0, Math.min(1, progress()))); };
  const onScroll = () => { if (!raf) raf = requestAnimationFrame(tick); };
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting) { addEventListener("scroll", onScroll, { passive: true }); addEventListener("resize", onScroll); tick(); }
    else { removeEventListener("scroll", onScroll); removeEventListener("resize", onScroll); }
  }, { rootMargin: "100px 0px" }).observe(li);
  render(0);
  return { render, li };
}
