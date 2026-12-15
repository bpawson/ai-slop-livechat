// The header's behaviour, shared by ui.js renderHeader() and Home's static header copy (web/index.html; the standalone
// bundle keeps that copy and has no ui.js): the phone Menu, the Features disclosure in the centre nav, and fitNav (the
// width tiers in app.css). No imports, so tools/build_artifact.py can inline it into the bundle.

// a control that is actually on screen (the CSS tiers hide some header items at some widths)
const shown = (el) => !!el && el.getClientRects().length > 0;

// Menu (phones, and the folded nav on wider screens): a disclosure. Opening moves focus to the first link on screen (the
// links sit before the button in the DOM), Esc / a click outside / tabbing away / following a link closes it, and focus
// comes back to the button when closed from inside.
export function wireMenu(menu, nav) {
  if (!menu || !nav || menu.dataset.wired) return;
  menu.dataset.wired = "1";
  const isOpen = () => nav.classList.contains("open");
  const set = (open, { focusButton = false } = {}) => {
    nav.classList.toggle("open", open);
    menu.setAttribute("aria-expanded", String(open));
    if (open) [...nav.querySelectorAll("a, button")].find(shown)?.focus();
    else {
      closeDrops(nav);
      if (focusButton) menu.focus();
    }
  };
  menu.addEventListener("click", () => set(!isOpen()));
  nav.addEventListener("keydown", (e) => { if (e.key === "Escape" && isOpen()) { e.preventDefault(); set(false, { focusButton: true }); } });
  menu.addEventListener("keydown", (e) => { if (e.key === "Escape" && isOpen()) { e.preventDefault(); set(false); } });
  // a link in the Menu that stays on this page (How it works, the Features anchors on Home): close it, or it covers
  // the section it just scrolled to
  nav.addEventListener("click", (e) => { if (isOpen() && e.target instanceof Element && e.target.closest("a[href]")) set(false); });
  document.addEventListener("pointerdown", (e) => { if (isOpen() && !nav.contains(e.target) && !menu.contains(e.target)) set(false); });
  nav.addEventListener("focusout", (e) => {
    if (isOpen() && e.relatedTarget && !nav.contains(e.relatedTarget) && !menu.contains(e.relatedTarget)) set(false);
  });
  try { matchMedia("(min-width: 761px)").addEventListener("change", (m) => { if (m.matches) set(false); }); } catch { /* old Safari */ }
}

// Features (signed out): a disclosure button (aria-expanded) and the panel right after it in the DOM, so Tab walks
// into it. Wider screens: the panel floats under the bar, and Esc, a click outside or tabbing away closes it. Inside
// the Menu it opens in place (an accordion): tabbing on through the Menu leaves it open, and Esc closes it first, then
// the Menu. Arrow keys: Down on the button opens it at the first link; Up / Down / Home / End move through the links.
export function wireDrops(root) {
  for (const wrap of root.querySelectorAll(".nav-drop")) wireDrop(wrap);
}
const drops = new Set();
function closeDrops(root) { for (const d of drops) if (root.contains(d.wrap)) d.set(false); }
export function wireDrop(wrap) {
  const btn = wrap.querySelector(".nav-drop-btn"), pop = wrap.querySelector(".nav-pop");
  if (!btn || !pop || wrap.dataset.wired) return;
  wrap.dataset.wired = "1";
  const floating = () => getComputedStyle(pop).position === "absolute";
  const links = () => [...pop.querySelectorAll("a[href]")].filter(shown);
  const set = (open, { focusButton = false, focusFirst = false } = {}) => {
    pop.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    if (open && focusFirst) links()[0]?.focus();
    if (!open && focusButton) btn.focus();
  };
  const d = { wrap, set };
  drops.add(d);
  btn.addEventListener("click", () => set(pop.hidden));
  btn.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); set(true, { focusFirst: true }); }
  });
  wrap.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !pop.hidden) { e.preventDefault(); e.stopPropagation(); set(false, { focusButton: true }); return; }
    if (pop.hidden || !pop.contains(e.target) || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const all = links(), i = all.indexOf(e.target);
    if (i < 0) return;
    e.preventDefault();
    const next = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length;
    all[next].focus();
  });
  wrap.addEventListener("focusout", (e) => {
    if (!pop.hidden && floating() && e.relatedTarget && !wrap.contains(e.relatedTarget)) set(false);
  });
  // following a link closes it (on Home most of these stay on the page)
  pop.addEventListener("click", (e) => { if (e.target instanceof Element && e.target.closest("a[href]")) set(false); });
  document.addEventListener("pointerdown", (e) => {
    if (!wrap.isConnected) { drops.delete(d); return; }
    if (!pop.hidden && floating() && !wrap.contains(e.target)) set(false);
  });
}

// Wider screens (>760px): the links sit at the bar's true centre. The side columns only grow to their own content
// (max-content), so with a wide account side (signed in: Search, the minutes meter, the account menu) they come out
// unequal and the links drift off centre: --bar-side gives both side columns the width of the wider side. If that
// doesn't fit, the bar tightens (.bar-snug: Search shrinks to its icon, the meter to its number, narrower gaps), and
// only if it still doesn't fit do the links fold into the Menu (.nav-collapsed). Phones: the CSS tiers (app.css) cover
// the usual widths; if the bar still overflows, Sign in goes (.bar-tight), then Search (.bar-tighter), then the logo
// mark (.bar-tightest). Everything that goes is also in the Menu; Try it free always stays.
// Measured, not guessed: signed-in headers carry a minutes meter + more buttons than signed-out ones.
// Returns the refit function (a short timer, so it can be called freely).
const PHONE_TIERS = ["bar-tight", "bar-tighter", "bar-tightest"];
export function fitNav(bar, nav, menu) {
  let timer = 0;
  const overflows = () => bar.scrollWidth > bar.clientWidth + 1;
  const logo = bar.querySelector(".logo"), end = bar.querySelector(".topbar-end");
  // also when the actions only eat into the bar's right padding (scrollWidth doesn't count that), which would pull
  // the links off centre by half as much
  const intoPadding = () => !!end && end.getBoundingClientRect().right >
    bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight) - bar.clientLeft + 1;
  const tooWide = () => overflows() || nav.scrollWidth > nav.clientWidth + 1 || intoPadding();
  const centre = () => {
    bar.style.removeProperty("--bar-side");
    if (!logo || !end) return;
    const side = Math.max(logo.getBoundingClientRect().width, end.getBoundingClientRect().width);
    bar.style.setProperty("--bar-side", `${Math.ceil(side)}px`);
  };
  const fit = () => {
    // an open Features panel hangs out of the nav on both sides: measure the bar without it (no paint in between)
    const open = [...nav.querySelectorAll(".nav-pop:not([hidden])")];
    open.forEach((p) => { p.hidden = true; });
    try { measure(); } finally { open.forEach((p) => { p.hidden = false; }); }
  };
  const measure = () => {
    bar.dataset.fit = ""; // measured: app.css drops its first-paint guess
    if (innerWidth <= 760) {
      bar.classList.remove("nav-collapsed", "bar-snug", ...PHONE_TIERS);
      bar.style.removeProperty("--bar-side");
      for (const tier of PHONE_TIERS) { if (!overflows()) break; bar.classList.add(tier); }
      return;
    }
    bar.classList.remove("bar-snug", ...PHONE_TIERS);
    const wasOpen = nav.classList.contains("open");
    bar.classList.remove("nav-collapsed");
    centre();
    if (tooWide()) { bar.classList.add("bar-snug"); centre(); }
    const over = tooWide();
    if (over) { // fold the links; with nothing left to centre, the actions get their full size back if they fit
      bar.style.removeProperty("--bar-side");
      bar.classList.remove("bar-snug"); bar.classList.add("nav-collapsed");
      if (overflows() || intoPadding()) bar.classList.add("bar-snug");
    } else bar.classList.remove("nav-collapsed");
    if (!over && wasOpen) { nav.classList.remove("open"); menu?.setAttribute("aria-expanded", "false"); }
  };
  // a short timer, not requestAnimationFrame: rAF never fires in background tabs / hidden frames
  const refit = () => { clearTimeout(timer); timer = setTimeout(fit, 30); };
  addEventListener("resize", refit);
  document.fonts?.ready?.then(refit);
  // the sides changing width on their own (the account controls arriving, a longer meter label): centre again
  if ("ResizeObserver" in window) { const ro = new ResizeObserver(refit); if (logo) ro.observe(logo); if (end) ro.observe(end); }
  fit();
  return refit;
}
