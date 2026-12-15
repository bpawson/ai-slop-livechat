// Help › Technical setup (/help/technical/, formerly /docs/): copy buttons on code blocks and a live filter over the sections.
// (Header, footer and the "On this page" highlight come from /js/page.js.)
import { copyButton, h } from "/js/ui.js";

// ---- code blocks: a copy button each; long lines scroll, so the block is focusable for keyboard users
document.querySelectorAll(".dx-body pre").forEach((pre, i) => {
  const wrap = h("div.dx-code");
  pre.replaceWith(wrap);
  const heading = pre.closest("section")?.querySelector("h2")?.textContent?.trim() || "Code";
  pre.tabIndex = 0;
  pre.setAttribute("role", "region");
  pre.setAttribute("aria-label", `${heading}: code example ${i + 1}`);
  wrap.append(pre, copyButton(() => pre.innerText.replace(/\n$/, ""), { label: "Copy", className: "btn sm", ariaLabel: `Copy ${heading} code example` }));
});

// ---- tables: wide ones scroll sideways on phones, so each is a focusable region named by its caption (like the
// tables that already say so in the HTML); otherwise keyboard users can't scroll them (axe scrollable-region-focusable)
document.querySelectorAll(".dx-body .table-wrap:not([tabindex])").forEach((wrap) => {
  wrap.tabIndex = 0;
  wrap.setAttribute("role", "region");
  wrap.setAttribute("aria-label", wrap.querySelector("caption")?.textContent?.trim() || "Table");
});

// ---- search: hide sections (and their contents links) that don't mention every word typed
const input = document.getElementById("dx-q");
const count = document.getElementById("dx-count");
const empty = document.getElementById("dx-empty");
const sections = [...document.querySelectorAll(".dx-sec")];
const tocLinks = new Map([...document.querySelectorAll('.toc a[href^="#"]')].map((a) => [a.getAttribute("href").slice(1), a]));
const text = new Map(sections.map((s) => [s, s.textContent.toLowerCase().replace(/\s+/g, " ")]));
let timer = 0;

function filter() {
  const words = input.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  let shown = 0;
  for (const s of sections) {
    const hit = !words.length || words.every((w) => text.get(s).includes(w));
    s.classList.toggle("dx-hidden", !hit);
    tocLinks.get(s.id)?.classList.toggle("dx-hidden", !hit);
    if (hit) shown++;
  }
  empty.hidden = shown > 0;
  count.textContent = words.length ? (shown ? `${shown} of ${sections.length} sections match.` : "No sections match.") : "";
}
input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(filter, 120); });
document.getElementById("dx-search-form").addEventListener("submit", (e) => {
  e.preventDefault();
  filter();
  const first = sections.find((s) => !s.classList.contains("dx-hidden"));
  if (first && input.value.trim()) { first.querySelector("h2").setAttribute("tabindex", "-1"); first.querySelector("h2").focus(); }
});
const q = new URLSearchParams(location.search).get("q");
if (q) { input.value = q.slice(0, 80); filter(); }

// deep links (/help/technical/#discord, old /docs/#webhook links after the redirect): the header and the code-block
// wrappers above are added after the browser's own jump to the fragment, so land on it again once they're in
function landOnHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  const el = id && document.getElementById(id);
  if (!el) return;
  if (el.classList.contains("dx-hidden")) { input.value = ""; filter(); }
  el.scrollIntoView({ block: "start", behavior: "instant" });
}
if (location.hash && !q) {
  if (document.readyState === "complete") setTimeout(landOnHash, 0);
  else addEventListener("load", () => setTimeout(landOnHash, 0), { once: true });
}
