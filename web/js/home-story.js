// Home, "It lags like a real chat" > "See the whole match": the match as a story. The chart of messages per 2 s gets
// story lanes above its bars, from the Brain-rot showrunner's own plan for this video: each running joke and every
// time it came back, every bet and whether it paid off, who arrived late and who left, every "clip it". Pick a thread
// (hover, tap or Tab to its chip) to read the real lines next to the plan note that set them up.
//
//   matchStory(chartEl, { timing: data.timing, story: data.story });
//
// data.story is built by tools/build_landing_data.py. Built on the disclosure's first opening; nothing animates but
// opacity. The big moments keep their labels on a band of their own, each on the first row where it clears the others
// and flipped to the left of its line where it would run off the chart.

const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const short = (n) => { n = n.split(" / ")[0]; return n.length > 19 ? n.split(" ").slice(0, 2).join(" ") : n; };
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function matchStory(chart, { timing: T, story: S }) {
  if (!chart || !S?.bits) return null;
  // every colour is a page token where the chart sits: its well, lines and words on the area's ladder, the area accents
  const cs = getComputedStyle(chart), tok = (n, d) => cs.getPropertyValue(n).trim() || d;
  const COL = { bit: [tok("--area-look", "#b085ff"), tok("--area-ai-text", "#89ff6d"), tok("--area-editor", "#a6ff41"), tok("--crowd-studyhall", "#ffb347")],
    ok: tok("--ok-text", "#7be39a"), no: tok("--bad-text", "#ff8a8a"), who: tok("--area-real", "#ffd666"), clip: tok("--area-export", "#3ee0d2") };
  const G = { grid: tok("--line-2", "#3c3e43"), lane: tok("--line", "#2b2c31"), text: tok("--muted", "#b3b5bf"), faint: tok("--faint", "#9598a4"),
    ink: tok("--text", "#f3f3f8"), well: tok("--well", "#060709"), bar: tok("--area-ai", "#5bfd28"), hype: tok("--area-real", "#ffcf5d") };
  const DUR = S.dur || T.counts.length * T.bin;
  const threads = [];
  const add = (it) => { it.id = `th${threads.length}`; threads.push(it); return it; };
  const bits = S.bits.map((b, i) => add({ kind: "bit", c: COL.bit[i % 4], ...b }));
  const bets = S.bets.map((b) => add({ kind: "bet", c: b.right ? COL.ok : COL.no, ...b }));
  const who = S.who.length ? add({ kind: "who", c: COL.who, items: S.who }) : null;
  const clips = S.clips.length ? add({ kind: "clip", c: COL.clip, items: S.clips }) : null;
  const lanes = [...bits.map((b) => ({ label: short(b.name), items: [b] })), { label: "bets", items: bets },
    ...(who ? [{ label: "came and went", items: [who] }] : []), ...(clips ? [{ label: "clip it", items: [clips] }] : [])];

  // ---- geometry: story lanes, then the big moments' labels, then the bars ----
  const CW = 760, L = 132, R = 24, LANE = 21, TOP = 12;
  const x = (t) => L + (t / DUR) * (CW - L - R);
  const ev = T.events.reduce((kept, e) => (!kept.length || e[0] - kept.at(-1)[0] > 40 ? [...kept, e] : kept), []).slice(0, 3);
  const labelRows = [], labels = ev.map(([t, txt]) => {
    const label = `${mmss(t)} ${txt.split(/[,;]/)[0].slice(0, 28)}…`, w = label.length * 6.2;
    const right = x(t) + 4 + w <= CW - R, x0 = right ? x(t) + 4 : x(t) - 4 - w;
    let row = labelRows.findIndex((r) => r.every(([a, b]) => x0 + w + 8 < a || x0 > b + 8));
    if (row < 0) row = labelRows.push([]) - 1;
    labelRows[row].push([x0, x0 + w]);
    return { t, label, right, row };
  });
  const EV0 = TOP + lanes.length * LANE + 8, EVH = Math.max(1, labelRows.length) * 13 + 6;
  const BAR0 = EV0 + EVH, BARH = 92, CH = BAR0 + BARH + 28;
  const n = T.counts.length, max = Math.max(...T.counts), bw = (CW - L - R) / n;
  const y = (v) => BAR0 + BARH - (v / max) * BARH, yh = (h) => BAR0 + BARH - (h / 10) * BARH;

  const ran = (b) => b.beats.filter((x) => x.m).length;
  const title = `The five-minute match as a story: ${bits.length} running jokes (${bits.map((b) => `${b.name}, planned ${b.beats.length} times`).join("; ")}), ` +
    `${bets.length} bets (${bets.filter((b) => b.right).length} paid off), ${S.who.length} people who came and went, ${S.clips.length} clip calls, ` +
    `over the chat's messages per two seconds, peaking at ${max}.`;
  let s = `<svg viewBox="0 0 ${CW} ${CH}" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="storyT" font-family="JetBrains Mono, monospace" font-size="10">` +
    `<title id="storyT">${esc(title)}</title>`;
  for (let t = 0; t <= DUR; t += 60) s += `<line x1="${x(t)}" x2="${x(t)}" y1="${TOP - 4}" y2="${BAR0 + BARH}" stroke="${G.grid}" stroke-dasharray="2 4"/>`;
  lanes.forEach((ln, i) => {
    const cy = TOP + i * LANE + LANE / 2;
    s += `<text x="${L - 10}" y="${cy + 3.5}" text-anchor="end" fill="${G.text}">${esc(ln.label)}</text>`;
    s += `<line x1="${L}" x2="${CW - R}" y1="${cy}" y2="${cy}" stroke="${G.lane}"/>`;
    for (const it of ln.items) {
      const c = it.c;
      if (it.kind === "bit") { // the joke's line, one numbered beat each time the plan brings it back (hollow: chat moved on)
        const xs = it.beats.map((b) => x(b.t));
        s += `<g class="th" data-th="${it.id}" style="--c:${c}"><path d="M${xs.map((v) => `${v.toFixed(1)},${cy}`).join(" L")}" stroke="${c}" stroke-width="2.5" fill="none" stroke-linecap="round"/>` +
          it.beats.map((b, k) => `<circle cx="${xs[k].toFixed(1)}" cy="${cy}" r="5.5" fill="${b.m ? c : G.well}" stroke="${b.m ? G.well : c}" stroke-width="2"/>` +
            `<text x="${xs[k].toFixed(1)}" y="${cy + 3}" text-anchor="middle" font-size="7.5" font-weight="700" fill="${b.m ? G.well : c}">${k + 1}</text>`).join("") + `</g>`;
      } else if (it.kind === "bet") { // placed, then the arc to when it was settled: a tick or a cross
        const a = x(it.t), b = Math.max(a + 6, x(it.rt));
        s += `<g class="th" data-th="${it.id}" style="--c:${c}"><path d="M${a.toFixed(1)},${cy + 4} Q${((a + b) / 2).toFixed(1)},${cy - 12} ${b.toFixed(1)},${cy + 2}" stroke="${c}" stroke-width="2" fill="none"/>` +
          `<circle cx="${a.toFixed(1)}" cy="${cy + 4}" r="2.5" fill="${c}"/><circle cx="${b.toFixed(1)}" cy="${cy + 2}" r="6" fill="${c}" stroke=G.well stroke-width="2"/>` +
          `<text x="${b.toFixed(1)}" y="${cy + 5}" text-anchor="middle" font-size="8" font-weight="800" fill=G.well>${it.right ? "✓" : "✗"}</text></g>`;
      } else { // arrivals (→) and exits (←), and clip calls
        s += `<g class="th" data-th="${it.id}" style="--c:${c}">` + it.items.map((p) => {
          const t = it.kind === "who" ? p.m[0] : p[0], a = x(t);
          return `<rect x="${(a - 5).toFixed(1)}" y="${cy - 5}" width="10" height="10" rx="${it.kind === "clip" ? 2 : 5}" fill="${c}" stroke=G.well stroke-width="2"/>` +
            (it.kind === "who" ? `<text x="${a.toFixed(1)}" y="${cy + 3}" text-anchor="middle" font-size="8" font-weight="800" fill=G.well>${p.out ? "←" : "→"}</text>` : "");
        }).join("") + `</g>`;
      }
    }
  });
  for (const v of [0, max]) s += `<text x="${L - 10}" y="${y(v) + 3}" text-anchor="end" fill="${G.faint}">${v}</text>`;
  T.counts.forEach((c, i) => { s += `<rect x="${(L + i * bw).toFixed(1)}" y="${y(c).toFixed(1)}" width="${Math.max(1, bw - 0.6).toFixed(1)}" height="${(BAR0 + BARH - y(c)).toFixed(1)}" fill="${G.bar}" fill-opacity="0.8"/>`; });
  s += `<polyline fill="none" stroke="${G.hype}" stroke-width="1.6" points="${T.hype.map(([t, h]) => `${x(t).toFixed(1)},${yh(h).toFixed(1)}`).join(" ")}"/>`;
  s += `<text x="${L - 10}" y="${BAR0 + BARH / 2 + 3}" text-anchor="end" fill="${G.text}">chat</text>`;
  for (const l of labels) {
    s += `<line x1="${x(l.t)}" x2="${x(l.t)}" y1="${EV0}" y2="${BAR0 + BARH}" stroke="${G.ink}" stroke-dasharray="3 3" stroke-opacity="0.5"/>`;
    s += `<text x="${l.right ? x(l.t) + 4 : x(l.t) - 4}" y="${EV0 + 10 + l.row * 13}"${l.right ? "" : ' text-anchor="end"'} fill="${G.ink}">${esc(l.label)}</text>`;
  }
  if (labels.length) s += `<text x="${L - 10}" y="${EV0 + 10}" text-anchor="end" fill="${G.text}">big moments</text>`;
  for (let t = 0; t <= DUR; t += 60) s += `<text x="${x(t)}" y="${CH - 10}" text-anchor="middle" fill="${G.faint}">${mmss(t)}</text>`;
  s += `</svg>`;
  chart.classList.add("story");
  chart.setAttribute("aria-label", "Chart: the match as a story, its running jokes, bets, who came and went and clip calls, over chat messages per two seconds");
  chart.innerHTML = s;

  // ---- the threads as chips you can Tab through; picking one lights it and shows its real lines ----
  const line = (t, m, plan, tag) => `<li><span class="t">${mmss(m ? m[0] : t)}</span>` +
    (m ? `<b>${esc(m[1])}${tag ? ` <i>${tag}</i>` : ""}</b><span>${esc(m[2])}</span>` : `<b>chat</b><span><i>(only in the plan)</i></span>`) +
    (plan ? `<small>plan: ${esc(plan)}</small>` : "") + `</li>`;
  const DETAIL = {
    bit: (it) => [`<b>${esc(it.name)}</b> · a running joke: the showrunner planned it ${it.beats.length} times, and chat ran it ${ran(it) === it.beats.length ? "every time" : `${ran(it)} of them`}`,
      it.beats.map((b) => line(b.t, b.m, b.plan)).join("")],
    bet: (it) => [`<b>${esc(it.user)}</b> bets, and ${it.right ? "<span class='ok'>✓ it pays off</span>" : "<span class='no'>✗ it loses</span>"}`,
      line(it.t, it.said || [it.t, it.user, it.text], it.said ? "" : "the bet, as planned") + (it.paid ? line(it.rt, it.paid, "", "settles it") : "")],
    who: (it) => [`<b>${it.items.length} people</b> came and went`, it.items.map((p) => line(0, p.m, "", p.out ? "leaves" : "arrives")).join("")],
    clip: (it) => [`Chat called for a clip <b>${it.items.length} times</b>`, it.items.map((m) => line(0, m)).join("")],
  };
  const chipText = (it) => (it.kind === "bit" ? short(it.name) : it.kind === "bet" ? `bet: ${clip(it.text, 26)}` : it.kind === "who" ? "came and went" : "clip it");
  const box = document.createElement("div");
  box.className = "story-ui";
  box.innerHTML = `<div class="story-chips" role="group" aria-label="Threads in this match">` +
    threads.map((it) => `<button type="button" class="chip story-chip" data-th="${it.id}" aria-pressed="false" style="--c:${it.c}"><i aria-hidden="true"></i>` +
      `${it.kind === "bet" ? (it.right ? "✓ " : "✗ ") : ""}${esc(chipText(it))}</button>`).join("") +
    `</div><div class="story-detail lp-screen" id="storyDetail" aria-live="polite"></div>`;
  chart.after(box);
  const detail = box.querySelector(".story-detail");
  let cur = null;
  function show(id) {
    const it = threads.find((q) => q.id === id);
    if (!it || cur === id) return;
    cur = id;
    chart.classList.add("has-pick");
    chart.querySelectorAll(".th").forEach((g) => g.classList.toggle("on", g.dataset.th === id));
    box.querySelectorAll(".story-chip").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.th === id)));
    const [h, body] = DETAIL[it.kind](it);
    detail.innerHTML = `<p>${h}</p><ol>${body}</ol>`;
  }
  box.addEventListener("click", (e) => { const b = e.target.closest(".story-chip"); if (b) show(b.dataset.th); });
  box.addEventListener("focusin", (e) => { const b = e.target.closest(".story-chip"); if (b) show(b.dataset.th); });
  chart.querySelectorAll(".th").forEach((g) => g.addEventListener("pointerenter", () => show(g.dataset.th)));
  show(threads[0].id);
  return { show, threads };
}

