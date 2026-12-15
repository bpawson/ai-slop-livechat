// Help center: client-side search over the articles on the page (matches highlighted, result count announced) and
// over the technical setup's sections (/help/technical/, fetched once on the first search), deep links (#article-id or
// #section-id) that open, scroll to and focus their target, and per-article tools (copy a link to the answer; a
// "did this answer it?" prompt that only points to a human, nothing is recorded).
import { announce, copyText, emptyState } from "./ui.js";

const q = document.getElementById("help-q");
const count = document.getElementById("help-count");
const empty = document.getElementById("help-empty");
const cats = document.getElementById("help-cats");
const tech = document.getElementById("help-tech");
const techList = document.getElementById("help-tech-list");
const sections = [...document.querySelectorAll(".help-sec")];
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduce";
// the summary is a flex row (title + the "+" marker): keep its text in one span so highlights don't split it
document.querySelectorAll(".art > summary").forEach((sum) => {
  const span = document.createElement("span");
  span.append(...sum.childNodes);
  sum.append(span);
});
const articles = [...document.querySelectorAll(".art")].map((el) => ({
  el,
  text: el.textContent.toLowerCase().replace(/\s+/g, " "),
  title: el.querySelector("summary").textContent.toLowerCase(),
  wasOpen: el.open,
}));

// a few words people type that don't appear verbatim in the articles
const SYNONYMS = { password: "magic link", login: "sign in", "log in": "sign in", signup: "sign up", chroma: "green", key: "green",
  obs: "obs", price: "plan", cost: "minute", money: "refund", cancel: "cancel", invoice: "invoice", gdpr: "data", delete: "delete",
  mobile: "phone", iphone: "phone", android: "phone", tiktok: "vertical", shorts: "vertical", reels: "vertical", hud: "placement",
  minimap: "minimap", spam: "spam", email: "email", mail: "email" };

function terms(raw) {
  return raw.toLowerCase().trim().split(/\s+/).filter(Boolean).map((t) => [t, SYNONYMS[t]].filter(Boolean));
}

// ---------------------------------------------------------------- highlighting
function unmark() {
  document.querySelectorAll("mark.hl").forEach((m) => {
    const parent = m.parentNode;
    m.replaceWith(document.createTextNode(m.textContent));
    parent.normalize();
  });
}

function mark(root, words) {
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((a, b) => b.length - a.length).join("|")})`, "gi");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest(".art-tools, mark") || !n.nodeValue.trim() ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const parts = node.nodeValue.split(re);
    if (parts.length < 2) continue;
    const frag = document.createDocumentFragment();
    parts.forEach((part, i) => {
      if (!part) return;
      if (i % 2) { const m = document.createElement("mark"); m.className = "hl"; m.textContent = part; frag.append(m); }
      else frag.append(part);
    });
    node.replaceWith(frag);
  }
}

// ---------------------------------------------------------------- technical setup sections
let techSecs = null;
async function loadTech() {
  if (techSecs) return techSecs;
  try {
    const res = await fetch("/help/technical/", { credentials: "same-origin" });
    const doc = new DOMParser().parseFromString(res.ok ? await res.text() : "", "text/html"); // parsed only: nothing in it runs
    techSecs = [...doc.querySelectorAll(".dx-sec[id]")].map((sec) => ({
      id: sec.id, title: (sec.querySelector("h2")?.textContent || sec.id).trim(), text: sec.textContent.toLowerCase().replace(/\s+/g, " "),
    }));
  } catch { techSecs = []; }
  return techSecs;
}
let techRun = 0;
async function searchTech(tt, shown, n, announceIt) {
  const mine = ++techRun;
  const secs = tt.length ? await loadTech() : [];
  if (mine !== techRun) return; // a newer search started meanwhile
  const inTitle = (sec) => tt.every((alts) => alts.some((t) => sec.title.toLowerCase().includes(t)));
  const hits = (tt.length ? secs.filter((sec) => tt.every((alts) => alts.some((t) => sec.text.includes(t)))) : [])
    .sort((a, b) => inTitle(b) - inTitle(a)); // sections named after the search first
  techList.replaceChildren(...hits.slice(0, 6).map((sec) => {
    const li = document.createElement("li"), a = document.createElement("a");
    a.href = `/help/technical/#${encodeURIComponent(sec.id)}`; a.textContent = sec.title;
    li.append(a); return li;
  }));
  if (hits.length) {
    const li = document.createElement("li"), a = document.createElement("a");
    a.className = "more"; a.href = `/help/technical/?q=${encodeURIComponent(shown)}`; a.textContent = `Search the technical setup for “${shown}”`;
    li.append(a); techList.append(li);
  }
  tech.hidden = !hits.length;
  empty.hidden = n > 0 || hits.length > 0;
  if (!announceIt || !tt.length) return;
  const parts = [n ? `${n} article${n === 1 ? "" : "s"}` : "No articles", hits.length ? ` and ${hits.length} technical section${hits.length === 1 ? "" : "s"}` : ""];
  count.textContent = `${parts.join("")} match “${shown}”`;
}

// ---------------------------------------------------------------- search
// no results: Slop in a well, curious face (the shared empty state), naming what was searched for
function showEmpty(shown) {
  const body = document.createDocumentFragment();
  const a = document.createElement("a"); a.href = "#contact"; a.textContent = "contact us";
  body.append("Try fewer words, or ", a, ".");
  empty.replaceChildren(emptyState({ face: "no-results", title: `No articles match “${shown}”`, body, page: true }));
}

function run({ announceIt = true } = {}) {
  unmark();
  const tt = terms(q.value);
  if (!tt.length) {
    articles.forEach((a) => { a.el.hidden = false; a.el.open = a.wasOpen; });
    sections.forEach((s) => (s.hidden = false));
    cats.hidden = false; empty.hidden = true; count.textContent = "";
    tech.hidden = true; techRun++;
    return;
  }
  let n = 0;
  const hits = [];
  for (const a of articles) {
    const ok = tt.every((alts) => alts.some((t) => a.text.includes(t)));
    a.el.hidden = !ok;
    if (ok) { n++; hits.push(a); }
  }
  // open the matches when there are few of them, title matches first
  const titleHits = hits.filter((a) => tt.every((alts) => alts.some((t) => a.title.includes(t))));
  hits.forEach((a) => { a.el.open = n <= 3 || titleHits.includes(a); });
  sections.forEach((s) => (s.hidden = !s.querySelector(".art:not([hidden])")));
  const words = [...new Set(tt.flat())];
  hits.forEach((a) => mark(a.el, words));
  cats.hidden = true;
  const shown = q.value.trim();
  if (!n) showEmpty(shown);
  empty.hidden = n > 0;
  // the count is a polite live region: it's read once typing pauses, never per keystroke (and once more if the
  // technical setup adds matches)
  if (announceIt) count.textContent = n ? `${n} article${n === 1 ? "" : "s"} match “${shown}”` : `No articles match “${shown}”`;
  searchTech(tt, shown, n, announceIt);
}

let t = 0;
q.addEventListener("input", () => { clearTimeout(t); t = setTimeout(run, 250); });
q.addEventListener("keydown", (e) => { if (e.key === "Escape" && q.value) { e.preventDefault(); q.value = ""; run(); } });
document.getElementById("help-search-form").addEventListener("submit", (e) => {
  e.preventDefault();
  run();
  // Enter jumps to the first result
  const first = document.querySelector(".art:not([hidden]) > summary");
  if (first && q.value.trim()) first.focus();
});

// ---------------------------------------------------------------- deep links
function openHash({ focus = true, smooth = true } = {}) {
  const id = decodeURIComponent(location.hash.slice(1));
  if (!id) return;
  let el = document.getElementById(id);
  if (!el) return;
  if (el.classList.contains("anchor-alias")) el = el.nextElementSibling || el; // an old section id that now points at its first article
  if (q.value) { q.value = ""; run({ announceIt: false }); }
  let target = el;
  if (el.classList.contains("art")) { el.open = true; target = el.querySelector("summary"); }
  else if (el.classList.contains("help-sec")) {
    const first = el.querySelector(".art"); if (first) first.open = true;
    target = el.querySelector("h2");
    target.tabIndex = -1;
  }
  el.scrollIntoView({ block: "start", behavior: smooth && !reduced() ? "smooth" : "instant" }); // "auto" would inherit html{scroll-behavior:smooth}
  if (focus) target.focus({ preventScroll: true });
}
window.addEventListener("hashchange", () => openHash());

// ---------------------------------------------------------------- per-article tools
for (const { el } of articles) {
  const body = el.querySelector(".art-body");
  if (!body || !el.id) continue;
  const title = el.querySelector("summary").textContent.trim();
  const tools = document.createElement("div");
  tools.className = "art-tools";
  const copy = document.createElement("button");
  copy.type = "button"; copy.className = "btn ghost sm"; copy.textContent = "Copy link";
  copy.setAttribute("aria-label", `Copy link to “${title}”`); // starts with the visible words (WCAG 2.5.3)
  copy.addEventListener("click", async () => {
    const url = `${location.origin}${location.pathname}#${el.id}`;
    const ok = await copyText(url).then((r) => r !== false, () => false);
    announce(ok ? "Link copied." : "Couldn't copy. The link is in the address bar.");
    if (!ok) history.replaceState(null, "", `#${el.id}`);
  });
  const sp = document.createElement("span"); sp.className = "sp";
  const ask = document.createElement("span"); ask.className = "ask";
  const qid = `${el.id}-q`;
  const label = document.createElement("span"); label.id = qid; label.textContent = "Did this answer it?";
  const group = document.createElement("span"); group.setAttribute("role", "group"); group.setAttribute("aria-labelledby", qid);
  group.style.display = "inline-flex"; group.style.gap = "6px";
  const reply = document.createElement("span"); reply.className = "thanks"; reply.setAttribute("role", "status");
  const btn = (txt, onClick) => { const b = document.createElement("button"); b.type = "button"; b.className = "btn ghost sm"; b.textContent = txt; b.addEventListener("click", onClick); return b; };
  const done = (node) => { ask.replaceChildren(reply); reply.append(node); reply.tabIndex = -1; reply.focus(); };
  group.append(
    btn("Yes", () => done("Glad it helped.")),
    btn("No", () => {
      const frag = document.createDocumentFragment();
      const a = document.createElement("a"); a.href = "#contact"; a.textContent = "Contact us";
      frag.append("Sorry about that. ", a, " and a human will help.");
      done(frag);
    }));
  ask.append(label, " ", group);
  tools.append(copy, sp, ask);
  if (el.id !== "contact-us") body.append(tools);
}

const initial = new URLSearchParams(location.search).get("q");
if (initial) { q.value = initial.slice(0, 80); run(); }
else if (location.hash) {
  // after the browser's own jump to the fragment, so our scroll + focus win
  const go = () => setTimeout(() => openHash({ smooth: false }), 0);
  if (document.readyState === "complete") go(); else addEventListener("load", go, { once: true });
}
