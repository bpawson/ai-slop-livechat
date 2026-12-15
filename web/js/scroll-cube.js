// The cube turn (Home: "Label it as AI" into pricing; Pricing: the plans into the fine print). Its CSS is the SCROLL
// MOMENTS block of css/app.css; Home calls cubeTurns() from js/home-scroll.js, Pricing from its own module tag.
//
//   <section class="band" data-turn="cube">   this section and the one before it turn like two faces of a cube
//
// Where the two meet, a zero-height hinge goes in at the top of the arriving section and becomes a view timeline: it
// crosses the window from the foot to the top. Both sections animate on it (transform: perspective and rotateX, and a
// shade layer's opacity): the one you leave tips back around the shared edge and darkens, the next swings up from the
// same angle until it lies flat and lit. Nothing is measured, so there is nothing to redo on resize. Reduced motion
// (the OS setting or the site's own switch): nothing is added.
import { NATIVE, reducedMotion, markFallback, addTimelineScope, scrubber, docTop, afterFocusScroll } from "./scroll-timeline.js";

export function cubeTurns(root = document) {
  if (reducedMotion()) return;
  markFallback();
  const names = [], hinges = [];
  root.querySelectorAll("[data-turn='cube']").forEach((B, i) => {
    const A = B.previousElementSibling;
    if (!A || B.querySelector(":scope > .turn-hinge")) return;
    const name = `--turn-cube${i}`;
    const hinge = document.createElement("i");
    hinge.className = "turn-hinge"; hinge.setAttribute("aria-hidden", "true");
    hinge.style.viewTimelineName = name;
    B.prepend(hinge);
    for (const S of [A, B]) {
      S.classList.add(S === A ? "turn-away" : "turn-come");
      S.style.setProperty("--turn-tl", name);
      const shade = document.createElement("div");
      shade.className = "turn-shade"; shade.setAttribute("aria-hidden", "true");
      S.append(shade);
    }
    names.push(name); hinges.push(hinge);
  });
  if (!names.length) return;
  addTimelineScope(hinges[0].closest("main") || document.body, names);
  // keyboard: a control that takes focus in a face that is part-way through the turn brings that face flat (the
  // arriving face is flat once the hinge is in the top 12% of the window, the leaving one while it is in the bottom 12%)
  hinges.forEach((h) => {
    const B = h.parentElement, A = B.previousElementSibling;
    const settle = (inB) => {
      const y = h.getBoundingClientRect().top, vh = innerHeight, head = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-h")) || 0;
      if (inB && y > vh * 0.1 && y < vh) scrollBy({ top: y - Math.min(vh * 0.1, head), behavior: "instant" });
      else if (!inB && y > 0 && y < vh * 0.9) scrollBy({ top: y - vh * 0.9, behavior: "instant" });
    };
    for (const S of [A, B]) S.addEventListener("focusin", () => afterFocusScroll(() => settle(S === B)));
  });
  if (NATIVE) return;
  // the fallback: each pair's animations take their time from where its hinge sits (the hinge is on the turn's axis,
  // so the turn never moves it)
  hinges.forEach((h) => {
    const B = h.parentElement, A = B.previousElementSibling;
    scrubber(B, [A, B], () => ({ y: docTop(h), vh: innerHeight }),
      (an, m) => (an.animationName?.startsWith("turn-") ? [m.y - m.vh, m.y] : null)); // only the turn's own keyframes
  });
}
