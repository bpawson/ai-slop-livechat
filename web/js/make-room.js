// "See the room": a small live picture at the top of The room (Chat tab) that answers the main controls before
// anything is spent. Audience -> how many people are typing (dots) and watching (the haze behind them); Regulars ->
// how many are regulars (in colour, linked to their bestie or rival) and how many drive by (grey); Humour -> how many
// running jokes the engine plans for this video, and how hard the sample lines joke; Line length -> how long they run.
// The numbers are the engine's own (engine-sizes.js mirrors slopchat exactly); the lines are a small per-crowd table,
// labelled as samples. All local: no request, it repaints only when a control moves.
import { h } from "./ui.js";
import { reducedMotion } from "./onboarding.js";
import { AUDIENCE, planSizes } from "./engine-sizes.js";

const VIEWERS = { tiny: "~8", small: "~40", medium: "~200", big: "~2k", huge: "~20k" };
const HAZE = { tiny: 0, small: 26, medium: 15, big: 9, huge: 5.5 }; // px between watching specks (0 = nobody lurking)
const lvl = (v) => (v < 0.34 ? 0 : v < 0.67 ? 1 : 2);
// [user, line] per crowd: audience (small room / mid / packed), regulars (strangers / mix / tight), humour (straight /
// some / all jokes). {@you} = "@<what chat calls you>", or "bro".
const LINES = {
  brainrot: {
    aud: [["theDeluluLord", "{@you} only 8 of us here, u can hear me right 😭"], ["sigmaMain420", "that shotgun had aura fr"], ["ratio_demon", "LETS GOOO 🔥🔥🔥"]],
    reg: [["rio_lol", "first time here, is it always this cooked?"], ["sweatyfan", "@mewing.boss told u they'd peek"], ["sweatyfan", "@mewing.boss ur still down 3 aura from last stream"]],
    hum: [["maxx2770", "clean double, good angle"], ["CrustyGod", "clean double but the reload was sus 🗿"], ["tralaleroSlayer67", "+1000 aura, accountant confirmed 💀"]],
  },
  dynamic: {
    aud: [["BeanOwl", "{@you} cozy stream today, how's the new chair?"], ["BeanCat", "ok that chest better be good"], ["blaze_ttv", "W W W"]],
    reg: [["just_passing", "first time here, what game is this?"], ["DustyGamer", "@BeanOwl see? rotate smart"], ["rustylord2009", "@BeanCat “DO IT. EXACT. NOW.” again lmao"]],
    hum: [["NightEnjoyer", "nice shot, good positioning"], ["Pepper_Gamer", "nice shot, the tree was in on it"], ["Pepper_Gamer", "that tree is banned from the lobby"]],
  },
  cynical: {
    aud: [["LateCritic", "{@you} eight viewers and still the wrong door"], ["LateCritic", "launched with zero dignity"], ["mid_enjoyer", "L"]],
    reg: [["drive_by_dan", "first time here. is it always like this. don't answer"], ["dryToast", "@LateCritic called it, sadly"], ["dryToast", "@LateCritic same mistake as Tuesday. we keep notes"]],
    hum: [["seenItAll", "standard rotation, nothing new"], ["seenItAll", "standard rotation, thrilling as a spreadsheet"], ["seenItAll", "the storm has more game sense than this"]],
  },
  devotional: {
    aud: [["humblePilgrim", "{@you} the small congregation is with you"], ["humblePilgrim", "we are blessed to witness this"], ["faithful_one", "AMEN 🙏🙏🙏"]],
    reg: [["newBeliever", "first time here, why is everyone kneeling"], ["choirKid", "@humblePilgrim the prophecy was right"], ["choirKid", "@humblePilgrim chapter 12, verse “the double elim”"]],
    hum: [["humblePilgrim", "a careful, beautiful push"], ["choirKid", "a beautiful push. the loot was a gift"], ["choirKid", "missed on purpose to keep us humble"]],
  },
  wholesome: {
    aud: [["warm.teacup", "{@you} hi!! hope your day is going well"], ["warm.teacup", "hugs for the loot pile 🥰"], ["sunnyside", "💖💖💖"]],
    reg: [["new_friend", "first time here, this chat is so nice??"], ["softpaw", "@warm.teacup you called it!"], ["softpaw", "@warm.teacup our tea-break bet is still on 🍵"]],
    hum: [["softpaw", "great save, proud of you"], ["softpaw", "great save. the bush deserves a hug too"], ["softpaw", "we're adopting that ferris wheel now 🎡"]],
  },
  sportscaster: {
    aud: [["rookiedad", "{@you} AND THE CROWD OF EIGHT GOES WILD"], ["rookiedad", "AND THE ODDS JUST FLIPPED"], ["boothfan", "WHAT A PLAY"]],
    reg: [["nosebleeds", "first game here, who are we rooting for?"], ["colorGuy", "@rookiedad called it from the booth"], ["colorGuy", "@rookiedad third clutch this season, put it in the stats"]],
    hum: [["colorGuy", "clean entry, solid rotation"], ["colorGuy", "clean entry, and the replay ref agrees"], ["colorGuy", "flag on the play: excessive aura"]],
  },
  backseat: {
    aud: [["trade.gm", "{@you} swap to the AR before the next fight"], ["trade.gm", "launch pad = vertical advantage"], ["proPeek", "HIGH GROUND"]],
    reg: [["randomTip", "first time here: why no shotgun swap?"], ["coachDan", "@trade.gm told you they'd hold the rock"], ["coachDan", "@trade.gm same rotation as last stream, still wrong"]],
    hum: [["coachDan", "take the rock, heal, then push left"], ["coachDan", "take the rock. heal. then pray"], ["coachDan", "step 1: high ground. step 2: forget step 1"]],
  },
  studyhall: {
    aud: [["syllabusKeeper", "{@you} quick question, why that loadout?"], ["syllabusKeeper", "shield potions + medkit 📝"], ["frontRow", "notes ✍️✍️✍️"]],
    reg: [["auditing_this", "first class here, is there a reading list?"], ["study_kid420", "@syllabusKeeper add that to the notes"], ["study_kid420", "@syllabusKeeper this is on the midterm, I'm sure"]],
    hum: [["syllabusKeeper", "noted: high ground before the storm moves"], ["syllabusKeeper", "noted: high ground good, ferris wheel unclear"], ["study_kid420", "footnote: the ferris wheel was not peer-reviewed"]],
  },
};
// regulars wear colour; light text on the dark well stays >= 4.5:1 for every name colour here
const PAL = ["#ff85df", "#5fb4ff", "#7be39a", "#ffb347", "#bba9ff", "#3ee0d2", "#ff8a1f", "#f5d0fe", "#a3ff12", "#ffd666", "#ff4fd8", "#8fb4ff"];
const nameCol = (u) => { let x = 0; for (const c of u) x = (x * 31 + c.charCodeAt(0)) >>> 0; return PAL[x % PAL.length]; };
// Line length (chat.wordiness): at the short end most lines are a few words (slopchat shape_ranges: 4-7 for a short
// line), so a sample line is cut at its last natural break inside 5 words; an @reply keeps its @name.
function shorten(text, wordiness) {
  if (wordiness > 0.15) return text;
  const words = text.split(" ");
  if (words.length <= 6) return text;
  const head = words.slice(0, words[0].startsWith("@") ? 6 : 5).join(" ");
  const cut = head.replace(/[,.:;]\s*\S*$/, "");
  return (cut.length > 8 ? cut : head).replace(/[,.:;]+$/, "");
}

// 60 seats, a jittered grid ordered centre-out: a tiny room is a cluster, a huge one fills the frame
const SEATS = (() => {
  const out = [], cols = 12, rows = 5; let s = 11;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push([(c + 0.5 + (rnd() - 0.5) * 0.7) / cols, (r + 0.5 + (rnd() - 0.5) * 0.6) / rows]);
  return out.sort((a, b) => Math.hypot((a[0] - 0.5) * 1.6, a[1] - 0.5) - Math.hypot((b[0] - 0.5) * 1.6, b[1] - 0.5));
})();

/**
 * read() -> the room as shown ({audience, regulars, humor, wordiness, callbacks, arcs}); crowd() -> the crowd's
 * style name; minutes() -> the video's length; you() -> what chat calls you. Call render() whenever one changes.
 */
export function roomPreview({ read, crowd, minutes, you }) {
  const field = h("div.rp-field", { "aria-hidden": "true" });
  const links = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  links.setAttribute("class", "rp-links"); links.setAttribute("viewBox", "0 0 100 100"); links.setAttribute("preserveAspectRatio", "none");
  const dots = SEATS.map(([x, y]) => h("i.rp-dot", { style: { left: `${x * 100}%`, top: `${y * 100}%` } }));
  field.append(links, ...dots);
  const stage = h("div.rp-stage.ws-well", { "aria-hidden": "true" }, field);
  const caption = h("p.rp-cap", { id: "rp-cap" });
  const rows = ["aud", "reg", "hum"].map((k) => h("li.rp-line", { "data-k": k },
    h("span.rp-msg", {}, h("b"), " ", h("span.rp-t"), " ", h("span.rp-wall")),
    h("small.rp-why", {}, h("span.sr-only", {}, "Set by "), { aud: "Audience", reg: "Regulars", hum: "Humour" }[k])));
  const el = h("div.rp", { role: "group", "aria-label": "Preview of the room", "aria-describedby": "rp-cap" },
    stage, caption, h("ul.rp-chat", { "aria-label": "Sample lines" }, rows),
    h("p.rp-note", {}, "Sample lines. Your chat is written from what happens in your video."));
  let drawn = false;
  function render() {
    const r = read(), a = AUDIENCE[r.audience] || AUDIENCE.medium, chatters = a.chatters, m = Math.max(1, minutes());
    const sz = planSizes(m, r.humor, r.regulars, chatters, { callbacks: r.callbacks !== false, arcs: r.arcs !== false });
    const cast = Math.min(sz.n_cast, chatters), bits = sz.n_bits;
    // the first `chatters` seats are in the room; the first `cast` of those are regulars
    dots.forEach((d, i) => {
      d.className = `rp-dot${i < chatters ? " in" : ""}${i < cast ? " reg" : ""}`;
      d.style.setProperty("--c", i < cast ? PAL[i % PAL.length] : "");
      d.style.transitionDelay = reducedMotion() || !drawn ? "0s" : `${Math.min(i, 40) * 6}ms`;
    });
    // humour: a few of the room laugh out loud (marks sit above their dot, so only dots in the lower half get one)
    const low = SEATS.map((p, i) => [p, i]).filter(([p, i]) => i < chatters && p[1] > 0.42).map(([, i]) => i);
    const laughs = Math.min(low.length, Math.round(r.humor * 5));
    const at = Array.from({ length: laughs }, (_, k) => low[Math.floor(((k + 0.5) * low.length) / laughs)]);
    dots.forEach((d, i) => { const k = at.indexOf(i); d.dataset.laugh = k >= 0 ? ["💀", "lol", "😭", "W", "🗿"][k % 5] : ""; });
    // bestie / rival links between regulars, in pairs (as the showrunner pairs them)
    const half = Math.ceil(cast / 2);
    links.replaceChildren(...Array.from({ length: Math.floor(cast / 2) }, (_, k) => {
      const p = SEATS[k], q = SEATS[k + half], l = document.createElementNS("http://www.w3.org/2000/svg", "line");
      for (const [n, v] of [["x1", p[0] * 100], ["y1", p[1] * 100], ["x2", q[0] * 100], ["y2", q[1] * 100]]) l.setAttribute(n, v);
      l.setAttribute("class", k % 2 ? "rival" : "bestie"); l.setAttribute("vector-effect", "non-scaling-stroke");
      return l;
    }));
    stage.style.setProperty("--haze", `${HAZE[r.audience] || 12}px`);
    field.dataset.haze = HAZE[r.audience] ? "1" : "0";
    caption.replaceChildren(h("b", {}, VIEWERS[r.audience] || "~200"), " watching · ", h("b", {}, String(chatters)), " typing · ",
      h("b.rp-reg", {}, String(cast)), ` regular${cast === 1 ? "" : "s"} · `, h("b", {}, String(bits)), ` running joke${bits === 1 ? "" : "s"}`,
      h("span.sr-only", {}, ` planned for this ${Math.round(m)}-minute video`));
    const table = LINES[crowd()] || LINES.dynamic;
    const pick = { aud: table.aud[r.audience === "tiny" || r.audience === "small" ? 0 : r.audience === "medium" ? 1 : 2], reg: table.reg[lvl(r.regulars)], hum: table.hum[lvl(r.humor)] };
    for (const li of rows) {
      const k = li.dataset.k, [u, t] = pick[k];
      const text = shorten(t.replace("{@you}", you() ? `@${you()}` : "bro"), r.wordiness ?? 0.25);
      const wall = k === "aud" && (r.audience === "big" || r.audience === "huge") ? `×${r.audience === "huge" ? 41 : 17}` : "";
      const key = `${u}|${text}|${wall}`;
      if (li.dataset.key === key) continue;
      li.dataset.key = key;
      const b = li.querySelector("b"); b.textContent = u; b.style.color = nameCol(u);
      li.querySelector(".rp-t").textContent = text;
      li.querySelector(".rp-wall").textContent = wall;
      if (drawn && !reducedMotion()) { li.classList.remove("rp-swap"); void li.offsetWidth; li.classList.add("rp-swap"); }
    }
    el.dataset.audience = r.audience;
    drawn = true;
  }
  return { el, render };
}
