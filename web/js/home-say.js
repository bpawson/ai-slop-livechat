// Home, "It lags like a real chat" (#timing): "You're the streamer." The burst card becomes a mic: the visitor types a
// line (or taps one) and the crowd they picked in the hero answers it with the engine's own timing (the moment, about
// 1.4 s to react, then typing at about 7 characters a second, so "W" lands first and long lines land late), drawn by
// the real overlay renderer, each message's lag in the gutter. The real burst after the clip's big moment is the
// card's first state.
//
//   sayCard(document.getElementById("burst"), { data, more, crowd: () => "brainrot" });
//
// Local templates only: nothing is sent anywhere. The visitor's line is cleaned (control characters out, 80 characters
// at most) and only ever drawn as text (canvas fillText, textContent). Before chat repeats it, it goes through a small
// local blocklist (more.json "safe", exported from slopchat/data/safety_terms.json by tools/build_landing_data.py):
// hate, sexual or harassing lines are refused quietly, and with swearing or a link chat answers without quoting it.
// The card's markup goes in at once (so the page doesn't move); the canvas, the overlay and the blocklist wait until
// the card nears the viewport. rAF runs only for the six seconds of a burst, and draws only while the card is on screen.

import { ChatOverlay } from "./chat-overlay.js";

const SPAN = 6, REACT = 1.4, CPS = 7; // the engine's defaults (slopchat settings: reaction delay, typing speed)
const MAX = 80;
const PICKS = ["chat, should I push or wait?", "I'm so hungry", "watch this", "gg"];
const reducedNow = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduce";
const mmss = (t) => `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const cps = (s) => [...s];
const cut = (s, n) => (cps(s).length > n ? cps(s).slice(0, n - 1).join("") + "…" : s);

// ---------- each crowd's voice: a small local bank ({q} = your line, {p} = your line before it) ----------
const B = {
  brainrot: { short: ["💀", "W", "bro 😭", "🗿", "LMAO", "real", "no cap", "+1000 aura", "its so over", "we're so back"],
    echo: ['"{q}" 💀', 'he really said "{q}" 😭', '"{q}" is crazy work', 'nah "{q}" is ohio behavior'],
    yes: ["send it", "full send no cap", "do it bro 😭"], no: ["nah back off 😭", "its a trap 🗿", "dont do it bro"],
    hype: ["LETS GOOO", "BRO IS HIM", "aura farming rn"], fail: ["L 💀", "skill issue fr", "chat we're cooked"],
    greet: ["hi chat", "first", "HIIII", "yo"], food: ["bro is hungry mid game 😭", "eat the chicken 🗿", "snack arc"],
    bye: ["NOOO dont go", "gn chat 💀"], love: ["W streamer", "ily bro 😭"], bet: ["bet he whiffs 😭", "1000 aura says he chokes", "clip it if this works"],
    gen: ["real", "this guy 💀", "chat is this real", "ok and? 😭", "valid"], late: ["what did i miss 😭", "just got here why is chat like this"],
    cb: ['still not over "{p}" 😭', 'first "{p}" now this 💀'] },
  dynamic: { short: ["W", "LOL", "gg", "😂", "ayo", "cracked", "huge"],
    echo: ['"{q}" LOL', 'he said "{q}" with his chest', '"{q}" is going in the clip'],
    yes: ["GO GO GO", "send it!!", "yes do it"], no: ["wait wait wait", "nah reset first", "don't 😂"],
    hype: ["LETS GO", "CRACKED", "W W W"], fail: ["noooo 😂", "unlucky", "gg go next"],
    greet: ["yooo", "hi!!", "we're here"], food: ["food break W", "what are we eating"], bye: ["nooo already?", "gg stream"],
    love: ["W", "love this stream"], bet: ["he's doing it", "clip incoming", "bet he does it"],
    gen: ["LOL", "true", "this stream is a movie", "say less"], late: ["just got here what's happening", "what did i miss"],
    cb: ['"{p}" was better tho', 'ok but "{p}" earlier 😂'] },
  cynical: { short: ["sure", "ok", "lol", "riveting", "😐", "incredible"],
    echo: ['"{q}". bold.', 'he said "{q}" like it means something', '"{q}", famous last words'],
    yes: ["sure, what could go wrong", "go on then"], no: ["statistically, no", "don't. or do. it won't matter"],
    hype: ["fine. that was decent", "grudging W"], fail: ["as predicted", "shocking. truly."], greet: ["oh, he's talking to us now", "hi i guess"],
    food: ["finally a good decision"], bye: ["sad. anyway"], love: ["don't thank us"], bet: ["this won't work", "this will end well"],
    gen: ["noted", "mm", "this will end well", "riveting stuff"], late: ["what did i miss. probably nothing"], cb: ['this is "{p}" all over again'] },
  devotional: { short: ["🙏", "blessed", "amen", "🛐", "faith"],
    echo: ['"{q}". words to live by 🙏', 'he has spoken: "{q}"', 'write it down: "{q}"'],
    yes: ["the chosen one goes 🙏", "go, we believe"], no: ["wait for the sign 🙏", "patience, king"],
    hype: ["THE PROPHECY", "blessed play 🙏"], fail: ["a test of faith", "we still believe 🙏"], greet: ["the king speaks 🙏", "he acknowledged us"],
    food: ["feed the king 🙏"], bye: ["go in peace 🙏"], love: ["no, thank YOU king"], bet: ["he cannot fail 🙏", "faith says yes"],
    gen: ["🙏🙏🙏", "truly blessed stream"], late: ["just arrived, has he spoken?"], cb: ['as foretold in "{p}" 🙏'] },
  wholesome: { short: ["🥰", "aww", "💖", "hehe", "yay", "so cozy"],
    echo: ['"{q}" aww 🥰', 'love that you said "{q}"', '"{q}" is so you'],
    yes: ["you got this!!", "go for it 💖"], no: ["maybe heal first 🥺", "no pressure ok"],
    hype: ["YAYYY", "so proud of you 🥹"], fail: ["it's ok!! 💖", "next one is yours"], greet: ["hiii 👋", "hello friend!"],
    food: ["eat something yummy 🍜", "hydrate too 💧"], bye: ["bye bye!! 💖", "sleep well!"], love: ["thank YOU 🥰"],
    bet: ["manifesting this ✨", "you can do it!!"], gen: ["cozy vibes", "💖💖", "this is nice"], late: ["hi just got here!! what's happening 🥰"],
    cb: ['still smiling about "{p}" 🥰'] },
  sportscaster: { short: ["OH MY", "WHAT A PLAY", "huge", "AND THERE IT IS", "unreal"],
    echo: ['"{q}", says the captain!', 'a bold call from the booth: "{q}"', '"{q}", folks!'],
    yes: ["that's the play call, GO", "full press!"], no: ["hold the line", "protect the lead"],
    hype: ["UNBELIEVABLE", "replay that in slow mo"], fail: ["a costly turnover", "he wants that one back"],
    greet: ["welcome back to the broadcast", "live from the booth"], food: ["halftime snacks!"], bye: ["and that's the final whistle"],
    love: ["a classy move from the captain"], bet: ["the line says he does it", "odds: 3 to 1"], gen: ["the crowd is on its feet", "stat check: 1 for 1"],
    late: ["just tuned in, what's the score"], cb: ['echoes of "{p}" earlier in the game'] },
  backseat: { short: ["bro", "why", "no no no", "ugh", "😩"],
    echo: ['"{q}"?? just play the game', 'instead of "{q}" check your map', '"{q}" while ignoring the obvious'],
    yes: ["go, but crouch first", "push now, swap to shotgun"], no: ["reload first", "back off and heal", "you have no shields bro"],
    hype: ["ok that was right for once", "finally listened"], fail: ["told you", "this is why you reload"], greet: ["hi, turn your sensitivity down"],
    food: ["eat after the game"], bye: ["fix your settings before next time"], love: ["just listen next time"], bet: ["he won't listen", "watch him not reload"],
    gen: ["check the map", "why is your crosshair like that"], late: ["just got here, why is he holding that"], cb: ['same mistake as "{p}"'] },
  studyhall: { short: ["📚", "ok", "nice", "☕", "focus"],
    echo: ['writing down "{q}"', '"{q}", noted', 'good question: "{q}"'],
    yes: ["yes, if you have the angle", "go, but have a plan"], no: ["gather info first", "check the timer first"],
    hype: ["textbook", "clean execution"], fail: ["good learning moment", "review that one later"], greet: ["hi! pomodoro 3 ☕", "hello, back to work"],
    food: ["brain food 🍎", "snack break counts"], bye: ["good session everyone"], love: ["thanks for the study vibes"], bet: ["hypothesis: he does it"],
    gen: ["quiet vibes", "taking notes"], late: ["just joined, what are we on"], cb: ['connecting this to "{p}"'] },
};
const ES = { short: ["JAJAJA", "💀", "nooo", "W", "qué"], echo: ['"{q}" jajaja', 'dijo "{q}" 😭', '"{q}" es real'], yes: ["dale", "vamos!!"],
  no: ["no lo hagas 😭", "espera"], hype: ["VAMOOOS", "QUÉ JUGADA"], fail: ["F", "se acabó 💀"], greet: ["holaaa", "hola chat"], food: ["a comer 🍕"],
  bye: ["noo no te vayas"], love: ["te queremos"], bet: ["apuesto que falla 😭"], gen: ["real", "literal"], late: ["llegué, qué pasó"], cb: ['sigo pensando en "{p}"'] };

// ---------- the visitor's line: cleaned, then checked against the local blocklist ----------
export function clean(text) {
  const s = String(text ?? "").normalize("NFC")
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, " ").replace(/\s+/g, " ").trim();
  return cps(s).slice(0, MAX).join("").trim();
}
const rot13 = (s) => s.replace(/[a-z]/gi, (c) => { const b = c <= "Z" ? 65 : 97; return String.fromCharCode(((c.charCodeAt(0) - b + 13) % 26) + b); });
const CLASSES = { a: "a4@*", b: "b8", c: "c(", e: "e3*", g: "g9", i: "i1!|*", l: "l1|", o: "o0*", s: "s5$z", t: "t7+", u: "uv*" };
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
function termRx(term, embed) { // slopchat/safety.py _term_regex: leetspeak, stretched letters, in-word separators
  term = term.trim().toLowerCase();
  if (/^\d+$/.test(term)) return `(?<![a-z0-9])${term}(?![a-z0-9])`;
  const leet = cps(term).length > 2;
  const body = cps(term).map((ch) => (leet && CLASSES[ch] ? `[${reEsc(CLASSES[ch])}]+` : reEsc(ch) + "+")).join("[._\\-~^']?");
  return embed ? body : `(?<![a-z])${body}(?:e?[s5$z]+)?(?![a-z])`;
}
function alt(parts) {
  const ok = parts.filter((p) => { try { new RegExp(p); return true; } catch { return false; } });
  return ok.length ? new RegExp(ok.map((p) => `(?:${p})`).join("|"), "g") : null;
}
const CONFUSE = { "а": "a", "в": "b", "е": "e", "ё": "e", "к": "k", "м": "m", "н": "h", "о": "o", "р": "p", "с": "c", "т": "t", "у": "y", "х": "x",
  "ѕ": "s", "і": "i", "ј": "j", "α": "a", "β": "b", "ε": "e", "ι": "i", "κ": "k", "ν": "v", "ο": "o", "ρ": "p", "τ": "t", "υ": "u", "χ": "x",
  "ᴀ": "a", "ʙ": "b", "ᴄ": "c", "ᴅ": "d", "ᴇ": "e", "ɢ": "g", "ʜ": "h", "ɪ": "i", "ᴊ": "j", "ᴋ": "k", "ʟ": "l", "ᴍ": "m", "ɴ": "n", "ᴏ": "o",
  "ᴘ": "p", "ʀ": "r", "ꜱ": "s", "ᴛ": "t", "ᴜ": "u", "ᴠ": "v", "ᴡ": "w", "ᴢ": "z", "ı": "i", "ø": "o", "’": "'", "‘": "'", "`": "'" };
const LEET = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", 8: "b", 9: "g", "@": "a", $: "s", "!": "i", "|": "l", "+": "t" };
function views(text) {
  let b = text.normalize("NFKC").replace(/[­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿]/g, "")
    .toLowerCase().replace(/[^\x00-\x7f]/g, (c) => CONFUSE[c] ?? c);
  b = b.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
  const terms = b.replace(/(?<![\w@])@[\w.-]{3,}/g, " ").replace(/ +/g, " ").trim();
  const joined = terms.replace(/(?<![^\W_])(?:[^\W_][\s._\-*]{1,3}){2,}[^\W_](?![^\W_])/g, (m) => m.replace(/[\s._\-*]+/g, ""));
  const leet = (s) => s.replace(/[a-z0-9@$!|+*]*[a-z][a-z0-9@$!|+*]*|[a-z0-9@$!|+*]+[a-z]/g, (tok) => {
    const core = tok.replace(/[!|+*]+$/, "");
    return /[a-z]/.test(core) ? [...core].map((c) => LEET[c] ?? c).join("").replace(/\*/g, "") + tok.slice(core.length) : tok;
  });
  const phrase = (s) => leet(s).replace(/'/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/ +/g, " ").replace(/([a-z])\1+/g, "$1").trim();
  return { raw: text, terms: joined !== terms ? [terms, joined] : [terms], nospace: terms.replace(/[^a-z0-9@$!|+*]+/g, ""),
    phrases: joined !== terms ? [phrase(terms), phrase(joined)] : [phrase(terms)] };
}
const letterHit = (rx, s) => { if (!rx) return false; rx.lastIndex = 0; for (const m of s.matchAll(rx)) if (/[a-z]/.test(m[0])) return true; return false; };
export function blocklist(safe) { // also the real-viewers demo's filter (js/home-realviewers.js)
  if (!safe?.block) return null;
  const un = (v) => (safe.rot13 ? (Array.isArray(v) ? v.map(rot13) : rot13(v)) : v);
  const k = Object.fromEntries(Object.entries(safe.block).map(([key, v]) => [key, un(v)]));
  const m = Object.fromEntries(Object.entries(safe.mild || {}).map(([key, v]) => [key, un(v)]));
  const terms = alt([...(k.words || []).map((w) => termRx(w, false)), ...(k.embed || []).map((w) => termRx(w, true))]);
  const nospace = alt((k.nospace || []).map((w) => termRx(w, true)));
  const masked = alt(k.masked || []), phrases = alt(k.phrases || []);
  const mild = alt([...(m.words || []).map((w) => termRx(w, false)), ...(m.embed || []).map((w) => termRx(w, true))]);
  const emoji = k.emoji || [];
  return (text) => {
    const v = views(text);
    if (v.terms.some((t) => letterHit(terms, t)) || letterHit(nospace, v.nospace)) return "block";
    if (masked && v.terms.some((t) => { masked.lastIndex = 0; return masked.test(t); })) return "block";
    if (phrases && v.phrases.some((p) => { phrases.lastIndex = 0; return phrases.test(p); })) return "block";
    if (emoji.some((e) => text.includes(e))) return "block";
    if (v.terms.some((t) => letterHit(mild, t))) return "mild";
    if (/(?:https?:\/\/|www\.)\S|\b[a-z0-9-]{2,}\.(?:com|net|org|gg|tv|io|co|me|xyz|ly|app|dev)\b|@\w{3,}/i.test(text)) return "mild";
    return null;
  };
}

// ---------- reading the line: what kind of thing did the streamer just say ----------
function read(text) {
  const s = text.toLowerCase(), has = (re) => re.test(s);
  const or = s.match(/(?:should i|do i|shall i)\s+(.+?)\s+or\s+(.+?)[?.!]*$/);
  const should = s.match(/(?:should i|do i|can i)\s+(.{2,24}?)[?.!]*$/);
  return {
    es: has(/\b(hola|qué|jaja|vamos|gracias|chicos|tengo|hambre|mira)\b/),
    ask: /\?\s*$/.test(s) || /^(chat[, ]+)?(should|can|do|does|is|are|what|how|who|why|which|where|will)\b/.test(s),
    or: or ? [or[1], or[2]] : null, verb: should ? should[1] : null,
    greet: has(/^(hi|hey|hello|yo|sup|what'?s up|good morning|hola)\b/), bye: has(/\b(bye|gn|good ?night|end(ing)? (the )?stream|gotta go)\b/),
    food: has(/\b(hungry|eat|food|pizza|snack|dinner|lunch|hambre)\b/), love: has(/\b(thank|thanks|love you|ily|gracias)\b/),
    hype: has(/\b(let'?s go|gg|won|win|clutch|got (him|them)|w|easy|ez)\b/), fail: has(/\b(died|dead|lost|miss(ed)?|rip|choked|lag)\b/),
    bet: has(/\b(watch this|bet|i'?m gonna|i will|trust me|mira esto)\b/),
  };
}
// a seeded shuffle, so the same line gets the same chat
function rng(str) {
  let h = 2166136261;
  for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}

// the crowd answers: who says what, and when it lands (reaction delay, then typing time)
export function answer(text, style, people, said = [], quote = true) {
  const r = rng(style + "|" + text + "|" + said.length), seen = new Set();
  const pick = (a) => { let v; for (let i = 0; i < 8; i++) { v = a[Math.floor(r() * a.length)]; if (!seen.has(v)) break; } seen.add(v); return v; };
  const k = read(text), V = k.es ? ES : B[style] || B.brainrot;
  const used = new Set(), who = () => { let u; for (let i = 0; i < 12; i++) { u = people[Math.floor(r() * people.length)]; if (!used.has(u)) break; } used.add(u); return u; };
  const q = text.split(" ").reduce((a, w) => (cps((a + " " + w).trim()).length <= 28 ? (a + " " + w).trim() : a), "") || cut(text, 28);
  const ql = style === "brainrot" || style === "dynamic" ? q.toLowerCase() : q;
  const fill = (tpl) => tpl.replace(/\{q\}/g, ql).replace(/\{p\}/g, said.at(-1) || ql);
  const out = [];
  const at = (txt, extra = 0) => Math.min(SPAN - 0.2, REACT * (0.75 + r() * 0.5) + extra + cps(txt).length / CPS * (0.45 + r() * 0.35));
  const say = (txt, o = {}) => out.push({ t: +at(txt, o.extra || 0).toFixed(2), user: o.user || who(), text: txt, kind: o.kind || "ai", ...(o.tag ? { tag: o.tag } : {}) });
  say(pick(V.short), { kind: "filler" }); say(pick(V.short), { kind: "filler", extra: 0.3 });
  if (k.or) { // a vote: chat picks a side, loudly
    const [a, b] = k.or.map((x) => x.split(" ").slice(0, 2).join(" ").toUpperCase());
    [a, a, b, a, b].forEach((v, i) => out.push({ t: +(1.5 + i * 0.22 + r() * 0.15).toFixed(2), user: who(), text: v, kind: "spam", tag: "vote" }));
  } else if (k.ask && k.verb) {
    let v = "";
    for (const w of k.verb.split(" ")) { if ((v + " " + w).trim().length > 16) break; v = (v + " " + w).trim(); }
    v = v.replace(/\s+(the|a|an|for|to|of|my|it|at|on|in)$/i, "");
    if (v) say(`${v.toUpperCase()} ${style === "brainrot" ? "🔥" : ""}`.trim(), { tag: "vote" });
    say(pick(V.yes), { tag: "vote" }); say(pick(V.no), { tag: "vote", extra: 0.5 });
  } else if (k.ask) { say(pick(V.yes), { tag: "answer" }); say(pick(V.no), { tag: "answer", extra: 0.4 }); }
  for (const key of ["greet", "bye", "food", "love", "hype", "fail", "bet"]) if (k[key]) { say(pick(V[key]), { tag: key === "bet" ? "prediction" : undefined }); say(pick(V[key]), { extra: 0.6 }); break; }
  if (quote) say(fill(pick(V.echo)), { extra: 0.4 }); // somebody quotes you back
  if (quote && !k.ask && text.split(" ").length <= 4) { // short lines get chanted
    const c = cut(k.es ? text : text.toUpperCase(), 24), t0 = 2.1 + r() * 0.4;
    for (let i = 0; i < 4; i++) out.push({ t: +(t0 + i * (0.12 + r() * 0.1)).toFixed(2), user: who(), text: c, kind: "spam", tag: "copypasta" });
  }
  if (said.length) say(fill(pick(V.cb)), { tag: "callback", extra: 1.2 }); // and chat remembers what you said before
  else say(pick(V.gen), { extra: 0.8 });
  out.push({ t: +(4.6 + r() * 1).toFixed(2), user: who(), text: pick(V.late), kind: "filler", tag: "latecomer" });
  return { msgs: out.sort((a, b) => a.t - b.t), q };
}

// ---------- the card ----------
export function sayCard(box, { data, more, crowd }) {
  const T = data.timing, clip = data.clip;
  const hypeAt = (t) => (T.hype.find((h) => h[0] === t) || [t, 0])[1];
  const bigT = T.events.map((e) => e[0]).filter((t) => t > clip.start && t < clip.start + clip.len - 8)
    .reduce((best, t) => (best === undefined || hypeAt(t) > hypeAt(best) ? t : best), undefined); // the clip's biggest moment
  const style = () => (data.styles[crowd?.()] ? crowd() : "brainrot");
  const eq = [...(box.closest("section") || document).querySelectorAll(".lag-eq li")];

  box.classList.add("say-card");
  box.innerHTML = `
  <div class="say-head"><picture class="say-slop" aria-hidden="true"><source srcset="assets/illustrations/mascot-mic.webp" type="image/webp"><img src="assets/illustrations/mascot-mic.png" width="240" height="232" alt="" loading="lazy" decoding="async"></picture>
    <h3 class="say-h">You're the streamer.</h3>
    <p>Say something and watch chat answer, a beat late. It runs on this page: nothing is sent.</p>
    <p class="try-line"><span class="try-tag"><svg class="ico" aria-hidden="true"><use href="assets/icons.svg#i-zap"/></svg>Try it</span><span><b>Type a line, or tap one under the box.</b></span></p></div>
  <form class="say" autocomplete="off" novalidate>
    <label class="sr-only" for="sayIn">Say something to chat, as the streamer</label>
    <span class="say-mic" aria-hidden="true"><svg class="ico"><use href="assets/icons.svg#i-mic"/></svg></span>
    <input id="sayIn" type="text" maxlength="${MAX}" placeholder="Say something to chat…" enterkeyhint="send" spellcheck="false" aria-describedby="sayNote">
    <button class="btn primary sm" type="submit">Say it</button>
  </form>
  <p class="say-note" id="sayNote"></p>
  <div class="say-picks" role="group" aria-labelledby="sayTry"><span id="sayTry">Try</span></div>
  <div class="burst-top"><h4 id="sayTitle"></h4>
    <button class="btn sm" type="button" id="burstReplay"><svg class="ico" aria-hidden="true"><use href="assets/icons.svg#i-refresh"/></svg>Replay</button></div>
  <div class="burst-track" aria-hidden="true"><span class="moment"></span><span class="head"></span><span class="scale s0"></span><span class="scale s1">+${SPAN} s</span></div>
  <div class="say-screen lp-screen" aria-hidden="true"><canvas></canvas></div>
  <ol class="sr-only" id="sayList" aria-label="What chat said, with how late each message landed"></ol>
  <p class="sr-only" id="sayLive" aria-live="polite"></p>`;
  const $ = (sel) => box.querySelector(sel);
  const form = $(".say"), input = $("#sayIn"), note = $("#sayNote"), title = $("#sayTitle"), list = $("#sayList"), live = $("#sayLive");
  const track = $(".burst-track"), head = track.querySelector(".head"), zero = track.querySelector(".s0");
  const canvas = $("canvas"), g = canvas.getContext("2d");
  for (const p of PICKS) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "chip say-pick"; b.textContent = p;
    $(".say-picks").append(b);
  }

  let checking = null, said = [], burst = null, ov = null, GUT = 0, t0 = 0, raf = 0, onScreen = false, ready = false, timers = [], headAnim = null;
  const clock = () => (performance.now() - t0) / 1000;
  const real = () => {
    const s = style(), rel = bigT - clip.start;
    return { style: s, title: `What landed after the ${mmss(bigT)} elimination`, zero: "the kill", real: true,
      msgs: data.styles[s].hero.messages.filter((m) => m.t >= rel && m.t < rel + SPAN).slice(0, 8).map((m) => ({ ...m, t: +(m.t - rel).toFixed(2) })) };
  };
  function yours(text, quote) {
    const s = style(), hero = data.styles[s].hero;
    const people = hero.crowd.filter((u) => u.role !== "creator").map((u) => u.name);
    const { msgs, q } = answer(text, s, people.length ? people : ["viewer"], said, quote);
    if (quote) said.push(q);
    return { style: s, title: `What landed after you said “${cut(text, 34)}”`, zero: "you said it",
      msgs: [{ t: 0, user: "you", text, kind: "ai", zero: true }, ...msgs] };
  }

  // ---- drawing: the real overlay renderer, plus each row's lag in a gutter on its left ----
  function size() { // device pixels; text about 14.5 css px (13.5 on phones) whatever the card's width
    const dpr = Math.min(2, devicePixelRatio || 1), r = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(r.width * dpr)); canvas.height = Math.max(1, Math.round(r.height * dpr));
    GUT = Math.round(54 * dpr);
    const px = r.width < 420 ? 13.5 : 14.5; // phones: a touch smaller, so the panel's label and most lines fit
    return (px * dpr / 21) / (Math.min(canvas.width - GUT, canvas.height) / 1080);
  }
  function build() {
    if (!ready || !burst) return;
    const fs = size(), st = data.styles[burst.style];
    const crowdList = [...st.hero.crowd, { name: "you", role: "creator", avatar: "#5bfd28" }];
    ov = new ChatOverlay({ style: burst.style, label: st.label, accent: st.accent, crowd: crowdList, messages: burst.msgs },
      { skin: "replay", side: "right", top: 0, bottom: 1, margin: 0, animate: !reducedNow(), fade_top: true,
        width: (canvas.width - GUT) / canvas.width, font_scale: fs });
    ov.resize(canvas.width, canvas.height);
    const o = ov;
    ov.ready().then(() => { if (o === ov) draw(burst.done ? SPAN : Math.min(clock(), SPAN)); });
    draw(burst.done ? SPAN : Math.min(clock(), SPAN));
  }
  function gutter(t) {
    const n = ov.count(t), ah = ov.areaY1 - ov.areaY0, [off] = ov._anim(t, n);
    g.font = `600 ${Math.round(ov.textPx * 0.78)}px "JetBrains Mono", monospace`; g.textAlign = "right"; g.textBaseline = "middle";
    let y = ah + off;
    for (let k = n - 1; k >= 0 && y > 0; k--) {
      const row = ov._row(k), m = ov.msgs[k];
      y -= row.height;
      if (y >= ah) continue;
      const cy = ov.py + ov.areaY0 + y + ov.padY + ov.lineH / 2;
      g.globalAlpha = Math.max(0, Math.min(1, (y + row.height * 0.5) / (ov.fadeH || 1)));
      g.fillStyle = m.zero ? "#89ff6d" : "#ffcf5d";
      g.fillText(m.zero ? "0.0s" : `+${m.t.toFixed(1)}s`, GUT - 10, cy);
    }
    g.globalAlpha = 1; g.textAlign = "left";
  }
  function draw(t) {
    if (!ov) return;
    g.clearRect(0, 0, canvas.width, canvas.height);
    ov.draw(g, t); gutter(t);
  }
  function loop() {
    raf = 0;
    const t = clock();
    if (onScreen) draw(Math.min(t, SPAN));
    if (t < SPAN + 0.3) raf = requestAnimationFrame(loop); // a loop only for the six seconds of a burst
  }

  // ---- a burst: marks on the track, the equation beside the card lighting up, the list for screen readers ----
  const lit = (i) => eq.forEach((li, j) => li.classList.toggle("say-on", j === i));
  function show(b, play) {
    burst = { ...b, done: !play };
    title.textContent = b.title; zero.textContent = b.zero;
    track.querySelectorAll(".mk").forEach((m) => m.remove());
    const marks = b.msgs.filter((m) => !m.zero).map((m) => {
      const el = document.createElement("span");
      el.className = "mk" + (play ? "" : " on"); el.style.left = `${Math.min(100, m.t / SPAN * 100).toFixed(1)}%`;
      track.append(el); return [m.t, el];
    });
    list.replaceChildren(...b.msgs.map((m) => {
      const li = document.createElement("li");
      li.textContent = `${m.zero ? "0 seconds, you" : `${m.t.toFixed(1)} seconds later, ${m.user}`}: ${m.text}`;
      return li;
    }));
    timers.forEach(clearTimeout); timers = []; headAnim?.cancel(); lit(-1);
    build();
    if (!play) return;
    t0 = performance.now();
    const still = reducedNow();
    if (!still) headAnim = head.animate([{ left: "0%", opacity: 1 }, { left: "100%", opacity: 1 }], { duration: SPAN * 1000, easing: "linear" });
    // the messages still land at their real times when motion is reduced: the timing is the content
    marks.forEach(([t, el]) => timers.push(setTimeout(() => el.classList.add("on"), t * 1000)));
    lit(0); timers.push(setTimeout(() => lit(1), 250), setTimeout(() => lit(2), REACT * 1000), setTimeout(() => lit(-1), SPAN * 1000));
    const answers = b.msgs.filter((m) => !m.zero);
    timers.push(setTimeout(() => {
      burst.done = true;
      if (!b.auto) live.textContent = answers.length ? `Chat answered with ${answers.length} messages: the first ${answers[0].t.toFixed(1)} seconds later, ` +
        `the last ${answers.at(-1).t.toFixed(1)} seconds later. The list of messages is below.` : "";
    }, SPAN * 1000));
    if (!raf) raf = requestAnimationFrame(loop);
  }
  async function say(raw, typed) {
    const text = clean(raw);
    if (!text) { input.focus(); return; }
    go();
    // no blocklist (more.json didn't load): chat still answers, but never quotes the line back
    const c = await checking, verdict = c ? c(text) : "mild";
    if (verdict === "block") { // refused quietly: no burst, nothing repeated
      note.textContent = "Chat won't repeat that one. Try another line.";
      live.textContent = note.textContent;
      if (typed) input.select();
      return;
    }
    note.textContent = "";
    if (typed) input.value = "";
    show(yours(text, verdict !== "mild"), true);
  }
  form.addEventListener("submit", (e) => { e.preventDefault(); say(input.value, true); });
  input.addEventListener("input", () => { if (note.textContent) note.textContent = ""; });
  $(".say-picks").addEventListener("click", (e) => { const b = e.target.closest(".say-pick"); if (b) say(b.textContent); });
  $("#burstReplay").addEventListener("click", () => show(burst?.real || !burst ? real() : burst, true));

  // ---- lazy: the canvas, the overlay and the blocklist wait until the card nears the viewport ----
  const go = () => {
    if (ready) return;
    ready = true;
    checking = Promise.resolve(more?.()).then((m) => blocklist(m?.safe)).catch(() => null);
    show(real(), false);
    let rw = 0;
    new ResizeObserver(() => { const w = canvas.getBoundingClientRect().width; if (w && Math.abs(w - rw) > 1) { rw = w; build(); } }).observe(canvas);
  };
  // the heading has its words from the start (the real burst's, which show() sets again once the card is near)
  title.textContent = bigT ? real().title : "Say something to chat";
  if ("IntersectionObserver" in window) {
    const near = new IntersectionObserver(([e]) => { if (e.isIntersecting) { near.disconnect(); go(); } }, { rootMargin: "600px 0px" });
    near.observe(box);
    new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; if (onScreen && raf === 0 && burst && !burst.done) raf = requestAnimationFrame(loop); }).observe(box);
    // the real burst plays once, the first time the card is well in view (not when motion is reduced)
    const once = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting || !ready) return;
      once.disconnect();
      if (!reducedNow() && burst?.real && burst.done) show({ ...real(), auto: true }, true);
    }, { threshold: 0.6 });
    once.observe(box);
  } else { go(); onScreen = true; }
  // input focus before the card was near (a skip link, a find-in-page): wake up at once
  box.addEventListener("focusin", go, { once: true });
  return { say, show, real, get burst() { return burst; }, check: async (t) => { go(); const c = await checking; return c ? c(clean(t)) : "mild"; } };
}
