// Home, hero, Crowd tab: the Audience slider. One native range input under the crowd chips (three stops: a room of ~8
// regulars, the crowd's own room, ~20k drive-bys) redraws the same 45 s of the sample clip with the real engine's chat
// for that room. A row of heads shows how many people talk (one per person), and in the big room a pill counts the spam
// wave rolling through right now.
//
//   const dial = audienceDial(chipsRow, { data, more, now, video, onChange });
//   dial.setStyle("brainrot");          // the crowd chips call this
//   dial.chat("brainrot")               // the chat the player should draw (null = the crowd's usual hero chat)
//
// data.styles[s].rooms holds each room's numbers (tools/build_landing_data.py); the tiny and huge rooms' chats are in
// more.json, fetched the first time a reader reaches for the deck (more() is the page's shared, memoised fetch).
// Without rooms in data.json (an older cached copy) nothing is inserted. The heads and stop labels are aria-hidden
// mouse shortcuts: the slider is the one tab stop, with arrow keys, Home and End, and an aria-valuetext.

const VIEWERS = { tiny: "~8", small: "~40", medium: "~200", big: "~2k", huge: "~20k" };
const SPOKEN = { tiny: "8", small: "40", medium: "200", big: "2 thousand", huge: "20 thousand" };
const KEYS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const STOP = ["tiny", "mid", "huge"];
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const reducedNow = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduce";

export function audienceDial(after, { data, more, now, video, onChange }) {
  const styles = data.styles || {};
  if (!Object.values(styles).some((s) => s.rooms)) return null;
  const palette = data.palette || [];
  let style = "brainrot", stop = 1, rooms = null; // rooms: more.json's tiny/huge chats, once loaded

  const box = el("div", "aud");
  box.dataset.stop = "1";
  const top = el("div", "aud-top");
  const lab = el("label", null, "Audience"); lab.htmlFor = "audDial";
  const big = el("span", "aud-n"); big.setAttribute("aria-hidden", "true");
  const bigN = el("span", null, "~200"), bigU = el("small", null, "viewers");
  big.append(bigN, bigU); top.append(lab, big);
  const room = el("div", "aud-room"); room.setAttribute("aria-hidden", "true");
  const most = Math.max(...Object.values(styles).flatMap((s) => (s.rooms ? Object.values(s.rooms).map((r) => r.people) : [0])));
  const heads = Array.from({ length: Math.min(most, 260) }, (_, k) => { const i = el("i"); i.style.setProperty("--k", k % 60); room.append(i); return i; });
  const wave = el("span", "wave"); wave.hidden = true; room.append(wave);
  const dial = el("input"); Object.assign(dial, { id: "audDial", type: "range", min: 0, max: 2, step: 1, value: 1 });
  dial.setAttribute("aria-describedby", "audWhy");
  const stops = el("div", "aud-stops"); stops.setAttribute("aria-hidden", "true");
  const stopEls = [0, 1, 2].map((i) => { const s = el("span"); s.dataset.i = i; s.append(el("b"), document.createTextNode("")); stops.append(s); return s; });
  const why = el("p", "aud-why"); why.id = "audWhy";
  box.append(top, room, dial, stops, why);
  after.after(box);

  const R = () => styles[style].rooms;
  const viewers = (i) => (i === 0 ? "tiny" : i === 2 ? "huge" : styles[style].room?.audience || "medium");
  const kind = (r) => (r >= 0.66 ? ["mostly regulars", "mostly regulars"] : r <= 0.33 ? ["mostly drive-bys", "mostly drive-bys"] : ["regulars + drive-bys", "regulars and drive-bys"]);
  function label(i) {
    const midKind = kind(styles[style].room?.regulars ?? 0.5);
    const short = i === 0 ? "tight regulars" : i === 2 ? "drive-bys, spam waves" : midKind[0];
    const spoken = i === 0 ? "tight regulars" : i === 2 ? "drive-bys and spam waves" : midKind[1];
    return { n: VIEWERS[viewers(i)], short, text: `about ${SPOKEN[viewers(i)]} viewers, ${spoken}` };
  }
  function caption(i) { // the real numbers for this room, from the chat itself
    const r = R()[STOP[i]], n = VIEWERS[viewers(i)], reg = styles[style].room?.regulars ?? 0.5;
    const quote = (t) => `“${t}”`;
    const head = i === 0 ? `A room of ${n}.` : `${n} viewers.`;
    const body = i === 0 ? ` The same ${r.people} regulars do all the talking: longer lines, inside jokes, @replies.`
      : i === 2 ? ` ${r.people} people talk, ${r.once >= 0.5 ? "most" : "many"} of them once.` +
        (r.waves?.length ? ` ${r.waves.map(quote).join(" and ")} waves.` : "")
      : ` ${r.people} people talk${reg >= 0.66 ? ", mostly regulars with running bits" : reg <= 0.33 ? ", mostly drive-bys" : ": regulars with running bits, plus drive-bys"}.`;
    return [head, `${body} ${r.rate} messages a minute.`];
  }

  // the big room's spam wave: whatever chat is spamming right now (counted from the chat itself, the last 6 s)
  function waveText() {
    const chat = stop === 2 && rooms?.[style]?.huge;
    let txt = "";
    if (chat) {
      const t = now(), n = {};
      for (const m of chat.messages) if (m.kind === "spam" && m.t <= t && m.t > t - 6) n[m.text] = (n[m.text] || 0) + 1;
      const best = Object.entries(n).sort((a, b) => b[1] - a[1])[0];
      if (best && best[1] > 2) txt = `${[...best[0]].length > 14 ? [...best[0]].slice(0, 13).join("") + "…" : best[0]} ×${best[1]}`;
    }
    if (wave.textContent !== txt) wave.textContent = txt;
    wave.hidden = !txt;
  }
  video?.addEventListener("timeupdate", () => { if (stop === 2) waveText(); });
  video?.addEventListener("seeked", waveText);

  function paint(animate) {
    const r = R()[STOP[stop]];
    box.dataset.stop = String(stop);
    box.classList.toggle("still", !animate || reducedNow());
    const l = label(stop);
    bigN.textContent = l.n;
    dial.value = String(stop);
    dial.setAttribute("aria-valuetext", l.text);
    stopEls.forEach((s, i) => {
      const li = label(i);
      s.firstChild.textContent = li.n; s.lastChild.textContent = li.short;
      s.classList.toggle("on", i === stop);
    });
    heads.forEach((h, k) => {
      const on = k < r.people;
      h.classList.toggle("on", on);
      h.style.setProperty("--c", on ? palette[KEYS.indexOf(r.heads[k])] || "#607d8b" : "transparent");
      h.textContent = stop === 0 && on ? r.initials?.[k] || "" : "";
    });
    const [b, rest] = caption(stop);
    why.replaceChildren(el("b", null, b), document.createTextNode(rest));
    waveText();
  }
  function set(i, animate = true) {
    i = Math.max(0, Math.min(2, i));
    if (i === stop) return;
    stop = i; paint(animate);
    if (i !== 1 && !rooms) load(); // a reader got here before more.json: the chat follows as soon as it arrives
    onChange?.(stop);
  }
  let loading = null;
  function load() {
    loading ||= Promise.resolve(more()).then((m) => {
      if (!m?.rooms) return;
      rooms = m.rooms;
      if (stop !== 1) { waveText(); onChange?.(stop); }
    });
    return loading;
  }
  // reaching for the deck is the hint: fetch the rooms before the slider moves
  const panel = after.closest(".deck-panel") || box;
  for (const ev of ["pointerenter", "focusin", "touchstart"]) panel.addEventListener(ev, load, { once: true, passive: true });

  dial.addEventListener("input", () => set(+dial.value));
  stops.addEventListener("click", (e) => { const s = e.target.closest("[data-i]"); if (s) { set(+s.dataset.i); dial.focus(); } });
  room.addEventListener("click", () => { set((stop + 1) % 3); dial.focus(); });

  paint(false);
  return {
    get stop() { return stop; },
    setStyle(s) { if (!styles[s]?.rooms) return; style = s; paint(false); },
    chat(s) { return stop === 1 ? null : rooms?.[s]?.[STOP[stop]] || null; },
    set, load,
  };
}
