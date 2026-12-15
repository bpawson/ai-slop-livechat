// Shared shell for content pages (help, technical setup, 404, legal): header with the signed-in state, and the footer.
// <body data-nav="/help/"> marks the active nav item (a page inside a section, like /help/technical/, marks its parent).
import { renderHeader, footer } from "./ui.js";

renderHeader({ active: document.body.dataset.nav || "" });
document.body.append(footer());

// "On this page" table of contents: highlight the section being read
const toc = document.querySelector(".toc");
if (toc && "IntersectionObserver" in window) {
  const links = new Map([...toc.querySelectorAll('a[href^="#"]')].map((a) => [a.getAttribute("href").slice(1), a]));
  const seen = new Set();
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) e.isIntersecting ? seen.add(e.target.id) : seen.delete(e.target.id);
    const first = [...links.keys()].find((id) => seen.has(id));
    // aria-current="location": "you are reading this section" (removed from the others, not set to "false")
    if (first) links.forEach((a, id) => (id === first ? a.setAttribute("aria-current", "location") : a.removeAttribute("aria-current")));
  }, { rootMargin: "-70px 0px -55% 0px" });
  links.forEach((_, id) => { const el = document.getElementById(id); if (el) io.observe(el); });
}

// A link to a collapsed answer (/help/#signin) opens it, so the reader lands on the text, not a summary.
function openTargetDetails() {
  const id = decodeURIComponent(location.hash.slice(1));
  const el = id && document.getElementById(id);
  if (el instanceof HTMLDetailsElement && !el.open) el.open = true;
}
window.addEventListener("hashchange", openTargetDetails);
openTargetDetails();
