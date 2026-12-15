// Scroll moments, the shared part: js/home-scroll.js (Home) and js/scroll-cube.js (Home and Pricing) use it. Their CSS
// is Home's <style> ("scroll moments") and the SCROLL MOMENTS block at the end of css/app.css.
//
// Every moment is CSS keyframes on a scroll timeline (a named view timeline), so the compositor runs it in step with
// the scroll, nothing waits on the main thread, and scrolling back plays it backwards exactly. The modules only
// measure the page and name the timelines. Where view timelines don't exist (Firefox today), <html class="no-stl">
// turns the same keyframes into paused animations and scrubber() sets their time from the scroll position, once a
// frame and only while the moment is on screen. ?noscrolltl=1 forces that path in any browser, to test it.

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduce";

export const NATIVE = !/[?&]noscrolltl=1(?:&|$)/.test(location.search)
  && !!CSS.supports?.("animation-timeline: view()") && !!CSS.supports?.("timeline-scope: --a");

export function markFallback() {
  if (!NATIVE) document.documentElement.classList.add("no-stl");
}

// A named timeline is only seen by its subject's descendants; timeline-scope on a shared ancestor lets a sibling use it.
// Adds the names to what is already scoped there (another moment's), never replaces it.
export function addTimelineScope(el, names) {
  const had = getComputedStyle(el).timelineScope;
  const all = new Set([...(had && had !== "none" ? had.split(/\s*,\s*/) : []), ...names]);
  el.style.timelineScope = [...all].join(", ");
}

// The fallback. watch: the element whose being on screen turns the scroll listener on. roots: where the moment's
// animations live (elements; pseudo-elements' animations come along). measure(): the layout reads for one frame (all
// of them first, so nothing is read after a write). range(animation, m): [from, to] in px of document scroll for that
// animation, or null to leave it alone. Returns update(), to call after a re-measure. Does nothing with view timelines.
export function scrubber(watch, roots, measure, range) {
  if (NATIVE) return () => {};
  let raf = 0, on = false;
  const update = () => {
    raf = 0;
    const m = measure(), y = scrollY;
    const anims = roots.flatMap((r) => r?.getAnimations?.({ subtree: true }) || []);
    for (const an of anims) {
      const r = range(an, m);
      if (!r) continue;
      const [a, b] = r, p = b > a ? Math.min(1, Math.max(0, (y - a) / (b - a))) : Number(y >= a);
      an.currentTime = p * 999.9; // the fallback CSS gives each of these a 1000 ms duration, paused
    }
  };
  const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting === on) return;
    on = e.isIntersecting;
    if (on) { addEventListener("scroll", onScroll, { passive: true }); update(); } else removeEventListener("scroll", onScroll);
  }, { rootMargin: "200px 0px" }).observe(watch);
  addEventListener("resize", onScroll);
  update();
  return update;
}

// Where an element's box starts, in document px. Measure boxes nothing transforms or sticks (a runway, a section, a
// hinge on a turn's axis): getBoundingClientRect() includes both.
export const docTop = (el) => el.getBoundingClientRect().top + scrollY;

// After the browser has scrolled a newly focused element into view (smoothly, on this site), run fn once: a moment
// uses it to put the focused part at rest, so nothing focused is ever left faded, tipped or covered.
export function afterFocusScroll(fn) {
  const y0 = scrollY;
  let done = false, moved = false;
  const run = () => { if (done) return; done = true; removeEventListener("scrollend", run); removeEventListener("scroll", mark); clearTimeout(t); fn(); };
  const mark = () => { moved = true; };
  addEventListener("scroll", mark, { passive: true });
  addEventListener("scrollend", run);
  const t = setTimeout(run, 1200); // a browser without scrollend
  setTimeout(() => { if (!moved && scrollY === y0) run(); }, 160); // nothing scrolled (a smooth scroll starts within ~50 ms)
}
