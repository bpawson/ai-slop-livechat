// Living style guide (/styleguide.html). Every demo is rendered from the markup string shown under it.
import { renderHeader, footer, h, copyButton, copyText, announce, toast, slopTyping, emptyState } from "./ui.js";
import { icon, iconMarkup, ICONS, ICON_GROUPS, ALIASES } from "./icons.js";
import { illustration, logoMark, ILLUSTRATIONS, checklist, featureCard, stepTrack } from "./visual.js";

renderHeader({ active: "" });
const main = document.getElementById("main");

// ---------- helpers ----------
const html = (s) => { const t = document.createElement("template"); t.innerHTML = s.trim(); return t.content; };
const I = (name, o) => iconMarkup(name, o);                       // icon markup inside demo strings
const P = (name, alt = "", cls = "") => {                          // <picture> markup for an illustration
  const m = ILLUSTRATIONS[name];
  return `<picture class="illo${cls ? " " + cls : ""}"><source srcset="/assets/illustrations/${name}.webp" type="image/webp">`
    + `<img src="/assets/illustrations/${name}.png" width="${m.w}" height="${m.h}" alt="${alt}" loading="lazy" decoding="async"></picture>`;
};
const pretty = (s) => s.trim().replace(/<svg [^>]*class="ico ico-([\w-]+)[^"]*"[^>]*>.*?<\/svg>/g, (_, n) => `<svg class="ico">…${n}…</svg>`);

function band({ id, cls = "", kicker, kickerIcon, title, lead, children }) {
  const inner = h("div.band-inner", {},
    h("header.band-head", {},
      kicker ? h("span.kicker.pill", {}, kickerIcon ? icon(kickerIcon) : null, kicker) : null,
      h("h2", { id: `h-${id}` }, title),
      lead ? h("p", {}, lead) : null),
    ...children);
  return h(`section.band${cls ? "." + cls.split(" ").join(".") : ""}`, { id, "aria-labelledby": `h-${id}` }, inner);
}

function demo({ title, titleIcon, note, markup, js, stage = "", dos, donts }) {
  const box = h("div.sg-demo", {});
  box.append(h("h3", {}, titleIcon ? icon(titleIcon) : null, title));
  if (note) box.append(h("p.sg-note", {}, note));
  const st = h(`div.sg-stage${stage ? "." + stage : ""}`, {});
  st.append(html(markup));
  box.append(st);
  const code = (js ? `// JS helper (import from "/js/ui.js")\n${js.trim()}\n\n<!-- markup -->\n` : "") + pretty(markup);
  const pre = h("pre", { tabindex: "0", role: "region", "aria-label": `${title}: markup` }, h("code", {}, code));
  box.append(h("div.sg-code", {},
    h("details", {}, h("summary", {}, icon("code"), "Markup", js ? " + JS helper" : ""), pre),
    copyButton(() => code, { label: "Copy", ariaLabel: `Copy ${title} markup`, className: "btn sm ghost" })));
  if (dos || donts) {
    box.append(h("div.sg-dodont", {},
      dos ? h("div.do", {}, h("b", {}, icon("check"), "Do"), " ", dos) : null,
      donts ? h("div.dont", {}, h("b", {}, icon("close"), "Don't"), " ", donts) : null));
  }
  return box;
}

// ---------- contrast maths (live, from computed colours) ----------
const probe = h("span", { "aria-hidden": "true", style: { position: "absolute", width: "0", height: "0", overflow: "hidden" } });
document.body.append(probe);
function rgba(colorValue, ctx = probe) {
  ctx.style.color = ""; ctx.style.color = colorValue;
  const m = getComputedStyle(ctx).color.match(/[\d.]+/g).map(Number);
  return [m[0], m[1], m[2], m[3] ?? 1];
}
const over = (f, b) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3])).concat(1);
const lum = (c) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const varIn = (el, name) => getComputedStyle(el).getPropertyValue(name).trim();
const paperCtx = h("div.band-paper", { "aria-hidden": "true", style: { position: "absolute", width: "0", height: "0", overflow: "hidden" } }, h("span"));
document.body.append(paperCtx);
const DARK = ["--bg", "--bg-2", "--panel", "--panel-2", "--panel-3"];
const darkSurf = () => DARK.map((n) => rgba(varIn(document.documentElement, n)));
const paperSurf = () => DARK.map((n) => rgba(varIn(paperCtx, n), paperCtx.firstChild));
const minRatio = (fg, surfaces) => Math.min(...surfaces.map((s) => ratio(over(fg, s), s)));
const ratioTag = (r, need) => h(`span.sg-ratio.${r >= need ? "pass" : "fail"}`, {}, icon(r >= need ? "check" : "warning"),
  `${r.toFixed(2)}:1`, h("span.sr-only", {}, r >= need ? ` passes ${need}:1` : ` fails ${need}:1`));

// ================================================================================================================
// HERO
main.append(h("section.band.band-brand.sg-hero", { "aria-labelledby": "sg-title" },
  h("div.band-inner", {},
    h("div", {},
      h("span.kicker.pill", { style: { color: "#fff" } }, icon("palette"), "Internal · not linked publicly"),
      h("h1", { id: "sg-title" }, "The AI Slop Livechat visual language"),
      h("p", {}, "Colours, bands, icons, illustrations and components for every page. Build with these, keep the rules below, and the site reads as one product that explains itself with pictures, not paragraphs."),
      h("nav.sg-toc", { "aria-label": "Style guide sections" },
        ...[["rules", "Rules"], ["colour", "Colour"], ["bands", "Bands"], ["icons", "Icons"], ["illustrations", "Illustrations"], ["components", "Components"], ["header", "Header & footer"]]
          .map(([id, label]) => h("a", { href: `#${id}` }, label)))),
    illustration("mascot-wave", { decorative: true, eager: true, glow: true, float: true }))));

// ================================================================================================================
// RULES
const RULES = [
  ["do", "image", "Every section leads with a visual", "An illustration, a media frame, an icon tile or a step number comes first; the words explain it."],
  ["do", "chat", "At most ~2 lines of body text per visual step", "Say the one thing. Details go behind a link, a visual FAQ or the help center."],
  ["do", "palette", "One accent per section", "Pick the area the section is about (.area-export for exports…) and use only that colour in it."],
  ["do", "eye", "Colour is never the only signal", "Pair colour with an icon, a word or a shape: ticks, labels, step numbers."],
  ["do", "layers", "Alternate bands down the page", "Base, then deep or raised, then a tinted band; one paper band per page at most, for a contrast moment."],
  ["do", "sparkle", "Always say it's AI", "The ai-label and the mascot's gold sparkle mean AI. Never make AI chat look like real viewers (real = gold + ✓)."],
  ["dont", "close", "Don't stack walls of text", "If a block runs past 3 lines, split it into steps, a list with icons, or a FAQ."],
  ["dont", "close", "Don't mix accents in one section", "Five colours on one card reads as noise. The area colours are a map, not decoration."],
  ["dont", "close", "Don't put text in images", "Illustrations carry no words; headings and captions stay real, translatable, selectable text."],
];
main.append(band({ id: "rules", kicker: "Principles", kickerIcon: "check-circle", title: "Rules of the road",
  lead: "The owner's brief: easiest possible to understand, accessible, and polished. These rules make that repeatable.",
  children: [h("div.sg-rules", {}, ...RULES.map(([kind, ico, t, d]) => h(`div.sg-rule.${kind}`, {},
    h("span.icon-tile.sm", {}, icon(ico)), h("div", {}, h("b", {}, kind === "dont" ? h("span.sr-only", {}, "Don't: ") : h("span.sr-only", {}, "Do: "), t), h("span", {}, d)))))] }));

// ================================================================================================================
// COLOUR
const AREAS_INFO = [
  ["ai", "Crowds & AI", "sparkle", "Crowds, generating, anything the AI writes. Slime accents on blacklight-indigo surfaces: the slime is only ever the highlight."],
  ["look", "Looks", "palette", "The eight looks (skins), placement, restyling. Hot magenta, the slime's toxic pair."],
  ["real", "Real viewers", "users", "Real comments from the community (Discord, YouTube, the drop page). Gold = a real person."],
  ["export", "Export & video", "export", "Picking a video, MP4, green-screen, Shorts, watch pages, sharing."],
  ["editor", "Editor & setup", "edit", "The chat editor, setup checklists, tips. Hazard orange (the lime it had is now the brand)."],
];
const colourBand = band({ id: "colour", cls: "band-deep", kicker: "Tokens", kickerIcon: "palette", title: "Colour",
  lead: "A near-neutral dark ground with a breath of swamp. Five area colours give each part of the product its own hue, and the slime (a radioactive toxic slime green, OKLCH hue 140) is only ever a highlight: buttons, the label, links and Slop, never a surface. It carries dark text. Every pair below is measured live.",
  children: [] });
const cInner = colourBand.querySelector(".band-inner");

// surfaces + text
// the depth ladder: front is brighter (Slop is the only thing allowed off it)
const SURF = [["--well", "Well: fields, facts in a card"], ["--bg-2", "Deep band"], ["--bg", "Page"], ["--panel", "Card (one clear step up)"], ["--panel-2", "Hover, toast, menu"], ["--panel-3", "Control, selected"], ["--panel-4", "Control hover"]];
const TEXT = [["--text", "Text", 4.5], ["--muted", "Muted", 4.5], ["--faint", "Faint", 4.5], ["--brand-hot", "Link", 4.5], ["--focus", "Focus ring", 3], ["--line-strong", "Control border", 3]];
cInner.append(h("h3", {}, "Surfaces, back to front"),
  h("div.sg-swatches", {}, ...SURF.map(([v, label]) => h("div.sg-swatch", {},
    h("div.chip", { style: { background: `var(${v})`, color: "var(--text)" } }, "Aa"),
    h("div.meta", {}, h("code", {}, v), h("span.val", {}, label), h("span.val.js-val", { "data-var": v }))))),
  h("h3", { style: { marginTop: "22px" } }, "Area ladders: a section carries its own colour"),
  h("p.sg-note", {}, "Give a band, section or card an area class and its surfaces re-map to that area's ladder: the same rungs (band at the page's depth, card +8 L*, well below), in its own hue. Small things (icon tiles, badges, chips) only take the accent."),
  h("div.sg-swatches", {}, ...["ai", "look", "real", "export", "editor"].map((a) => h("div.sg-swatch", {},
    h("div.chip", { style: { background: `linear-gradient(90deg, var(--area-${a}-band) 0 34%, var(--area-${a}-panel) 34% 72%, var(--area-${a}-well) 72%)`, color: "var(--text)" } }, "Aa"),
    h("div.meta", {}, h("code", {}, `.area-${a}`), h("span.val", {}, "band · card · well"))))),
  h("h3", { style: { marginTop: "22px" } }, "Text & UI on dark (lowest ratio across the five surfaces)"),
  h("div.sg-swatches", {}, ...TEXT.map(([v, label, need]) => {
    const r = minRatio(rgba(`var(${v})`), darkSurf());
    return h("div.sg-swatch", {},
      h("div.chip", { style: { background: "var(--panel-2)", color: `var(${v})` } }, need === 3 ? h("span", { style: { width: "60%", height: "6px", borderRadius: "4px", background: `var(${v})` } }) : "Aa text"),
      h("div.meta", {}, h("code", {}, v), h("span.val", {}, label, need === 3 ? " (UI, needs 3:1)" : " (text, needs 4.5:1)"), ratioTag(r, need)));
  })),
  h("h3", { style: { marginTop: "22px" } }, "The slime"),
  h("p.sg-note", {}, "One toxic slime green (OKLCH hue 140, greener than a lime), used only for highlights, always with dark text (--brand-ink). Slop, the logo and the AI SLOP LIVECHAT label on videos are the same slime, and it drips: the big buttons, the label, the hero word, the plan tops and the new-messages line (app.css SLIME). Hot magenta (--toxic-2, the focus ring) is its pair."),
  h("div.sg-swatches", {}, ...[["--brand", "Fills with dark text: buttons, the label, badges"], ["--brand-hover", "Hover: brighter (dark text, so contrast goes up)"], ["--area-ai", "Accent: icons, the headline word, Slop, the logo"]].map(([v, label]) => {
    const r = ratio(rgba("var(--brand-ink)"), rgba(`var(${v})`));
    return h("div.sg-swatch", {},
      h("div.chip", { style: { background: `var(${v})`, color: "var(--brand-ink)" } }, v === "--area-ai" ? "" : "Aa"),
      h("div.meta", {}, h("code", {}, v), h("span.val", {}, label), v === "--area-ai" ? h("span.val.js-val", { "data-var": v }) : ratioTag(r, 4.5)));
  })));

// area table
const tbl = h("table.table.sg-area-table", {},
  h("caption.sr-only", {}, "Area colours with their lowest measured contrast ratios"),
  h("thead", {}, h("tr", {}, ...["Area", "Base (icons, borders) ≥3", "-text on dark & tint ≥4.5", "-ink on -fill ≥4.5", "-paper on paper ≥4.5", "Class"].map((t) => h("th", { scope: "col" }, t)))),
  h("tbody", {}, ...AREAS_INFO.map(([a, name, ico, use]) => {
    const css = (n) => rgba(`var(--area-${a}${n})`);
    const tint = css("-tint");
    const dark = darkSurf();
    const tints = dark.slice(0, 4).map((s) => over(tint, s));
    const base = minRatio(css(""), dark);
    const text = minRatio(css("-text"), dark.concat(tints));
    const ink = ratio(css("-ink"), css("-fill"));
    const pap = minRatio(rgba(`var(--area-${a}-paper)`), paperSurf());
    return h("tr", { class: `area-${a}` },
      h("th", { scope: "row" }, h("span.icon-tile.sm", { style: { marginRight: "8px", verticalAlign: "middle" } }, icon(ico)), name,
        h("div.small.muted", { style: { fontWeight: 400, maxWidth: "32ch" } }, use)),
      h("td", {}, h("span.sw", { style: { background: `var(--area-${a})` } }), ratioTag(base, 3)),
      h("td", {}, h("span.sample", { style: { color: `var(--area-${a}-text)`, background: "var(--accent-tint)" } }, "Aa"), " ", ratioTag(text, 4.5)),
      h("td", {}, h("span.sample", { style: { color: `var(--area-${a}-ink)`, background: `var(--area-${a}-fill)` } }, "Aa"), " ", ratioTag(ink, 4.5)),
      h("td", {}, h("span.sample", { style: { color: `var(--area-${a}-paper)`, background: "#faf6ee" } }, "Aa"), " ", ratioTag(pap, 4.5)),
      h("td", {}, h("code", {}, `.area-${a}`)));
  })));
cInner.append(h("h3", { style: { marginTop: "26px" } }, "Area colours"),
  h("p.muted", {}, "Put ", h("code", {}, ".area-ai | look | real | export | editor"), " on a section or component. Components read ",
    h("code", {}, "--accent, --accent-text, --accent-fill, --accent-ink, --accent-tint"), ", so one class recolours everything inside. Inside the paper band the same classes switch to their -paper variants automatically."),
  h("div.table-wrap", {}, tbl),
  h("h3", { style: { marginTop: "22px" } }, "Crowd colours (decorative: always next to the crowd's name)"),
  h("div.crowd-dots", {}, ...[["brainrot", "Brain-rot"], ["dynamic", "Dynamic"], ["cynical", "Cynical"], ["devotional", "Devotional"], ["wholesome", "Wholesome"], ["sportscaster", "Sports-caster"], ["backseat", "Backseat Pros"], ["studyhall", "Study Hall"]]
    .map(([k, n]) => h("span.badge.crowd", { style: { "--c": `var(--crowd-${k})` } }, n))),
  h("h3", { style: { marginTop: "22px" } }, "Gradients, glows, noise (sparingly)"),
  h("div.sg-swatches", {},
    h("div.sg-swatch", {}, h("div.chip", { style: { background: "var(--grad-brand)", color: "#fff" } }, "Aa"), h("div.meta", {}, h("code", {}, "--grad-brand"), h("span.val", {}, "Brand band + hero moments. White text ≥5.6:1 at every stop."))),
    h("div.sg-swatch", {}, h("div.chip", { style: { background: "var(--grad-brand-soft), var(--panel)" } }, "Aa"), h("div.meta", {}, h("code", {}, "--grad-brand-soft"), h("span.val", {}, "Washes behind cards."))),
    h("div.sg-swatch.area-export", {}, h("div.chip", { style: { background: "var(--glow-accent), var(--bg)" } }, "Aa"), h("div.meta", {}, h("code", {}, "--glow-accent"), h("span.val", {}, "Corner glow in the section's accent (.band-glow)."))),
    h("div.sg-swatch", {}, h("div.chip.has-noise", { style: { background: "var(--panel-3)" } }, "Aa"), h("div.meta", {}, h("code", {}, ".has-noise"), h("span.val", {}, "4.5% film grain overlay. Hero/brand bands only."))),
    h("div.sg-swatch", {}, h("div.chip", { style: { background: "var(--bubbles-pattern) 0 0 / 130px 110px, var(--panel)" } }, "Aa"), h("div.meta", {}, h("code", {}, ".band-bubbles"), h("span.val", {}, "Faint chat-bubble pattern. One band per page."))))
);
main.append(colourBand);
for (const el of document.querySelectorAll(".js-val")) { const c = rgba(`var(${el.dataset.var})`); el.textContent = `rgb(${c.slice(0, 3).map(Math.round).join(", ")})`; }

// ================================================================================================================
// BANDS
const sample = (extra = "") => `<div class="sg-band-sample">
  <span class="kicker">${I("sparkle")} Kicker</span>
  <h3>Heading in this band</h3>
  <p>Body text, <span class="muted">muted text</span>, <span class="faint">faint text</span> and <a href="#bands">a link</a>.</p>
  <div class="row"><button class="btn primary sm" type="button">Primary</button><button class="btn sm" type="button">Secondary</button><span class="badge tint">Badge</span></div>${extra}
</div>`;
const bandsSec = band({ id: "bands", kicker: "Layout", kickerIcon: "layers", title: "Section bands",
  lead: "Long pages alternate surfaces so each section reads as its own chunk. Bands are full width; put them outside .wrap (or add .bleed inside one).",
  children: [] });
const bInner = bandsSec.querySelector(".band-inner");
const BANDS = [
  ["band", "Base", "The page ground. Use between coloured bands."],
  ["band band-deep", "Deep", "Recessed: lists, logos, fine print, the footer."],
  ["band band-raised", "Raised", "A lit band: pricing, the key feature grid."],
  ["band band-tint area-export band-glow", "Tint (area)", "The section's accent as a wash + corner glow. Any .area-*."],
  ["band band-brand has-noise", "Brand", "The gradient: hero and the final CTA only."],
  ["band band-paper area-real", "Paper", "Light, for one contrast moment (a testimonial, the comparison). Tokens remap: cards, inputs, links and focus all stay AA."],
  ["band band-deep band-bubbles", "Bubbles", "A faint chat-bubble pattern on any band. Once per page."],
];
bInner.append(h("div.sg-band-row", {}, ...BANDS.map(([cls, name, note]) => {
  const markup = `<section class="${cls}">\n  <div class="band-inner">\n    ${sample(cls.includes("paper") ? '\n  <div class="field"><label for="pp-in">Input on paper</label><input id="pp-in" placeholder="Placeholder"></div>' : "").replace(/\n/g, "\n    ")}\n  </div>\n</section>`;
  const d = demo({ title: name, note, markup, stage: "" });
  const stg = d.querySelector(".sg-stage");
  stg.style.padding = "0"; stg.style.background = "none"; stg.classList.add("sg-band-demo");
  return d;
})));
main.append(bandsSec);

// ================================================================================================================
// ICONS
const iconsSec = band({ id: "icons", cls: "band-raised", kicker: `${Object.keys(ICONS).length} icons`, kickerIcon: "star", title: "Icons",
  lead: "Hand-drawn 24px stroke icons, one style. Decorative by default; give a label when the icon alone carries meaning. Click one to copy its JS call.",
  children: [] });
const iInner = iconsSec.querySelector(".band-inner");
const search = h("input", { type: "search", id: "icon-search", placeholder: "Try: export, crowd, minutes…", autocomplete: "off", "aria-describedby": "icon-count" });
const count = h("p.small.muted", { id: "icon-count", role: "status", "aria-live": "polite" }, "");
const stroke = h("select", { id: "icon-stroke" }, ...["2", "1.75", "1.5", "2.25"].map((v) => h("option", { value: v }, v)));
iInner.append(
  h("div.sg-icon-tools", {},
    h("div.field", {}, h("label", { for: "icon-search" }, "Search icons (names and aliases)"), search),
    h("div.field", { style: { flex: "0 0 auto" } }, h("label", { for: "icon-stroke" }, "Stroke width"), stroke)),
  count);
const groupsBox = h("div", {});
iInner.append(groupsBox);
function drawIcons() {
  const q = search.value.trim().toLowerCase();
  const aliasOf = {};
  for (const [a, to] of Object.entries(ALIASES)) (aliasOf[to] ||= []).push(a);
  let shown = 0;
  groupsBox.replaceChildren(...Object.entries(ICON_GROUPS).map(([group, names]) => {
    const hits = names.filter((n) => !q || n.includes(q) || (aliasOf[n] || []).some((a) => a.includes(q)) || group.toLowerCase().includes(q));
    shown += hits.length;
    if (!hits.length) return "";
    return h("div.sg-icon-group", {}, h("h3", {}, group),
      h("div.sg-icons", {}, ...hits.map((n) => h("button.sg-icon", { type: "button", "data-tooltip": aliasOf[n] ? `aliases: ${aliasOf[n].join(", ")}` : null,
        onclick: async () => { const ok = await copyText(`icon("${n}")`); if (ok) { announce(`Copied icon("${n}")`); toast(`Copied icon("${n}")`, "ok", 1800); } } },
        icon(n, { strokeWidth: +stroke.value }), h("span", {}, n), h("span.sr-only", {}, ", copy the code")))));
  }));
  count.textContent = q ? `${shown} icon${shown === 1 ? "" : "s"} match "${search.value.trim()}"` : `${shown} icons`;
}
search.addEventListener("input", drawIcons);
stroke.addEventListener("change", drawIcons);
drawIcons();
iInner.append(h("div", { style: { marginTop: "24px" } },
  demo({ title: "Using icons", titleIcon: "code",
    note: "JS pages: icon(name, { size, label, strokeWidth, className }). Static pages: the sprite at /assets/icons.svg (every name and alias is a symbol, id i-<name>).",
    js: `import { icon } from "/js/ui.js";\nbtn.append(icon("export"), "Export MP4");             // decorative\nstatus.append(icon("warning", { label: "Warning" })); // meaningful: role=img + <title>`,
    markup: `<div class="row">
  <button class="btn primary" type="button">${I("export")} Export MP4</button>
  <button class="btn icon-btn" type="button" aria-label="Copy link">${I("copy")}</button>
  <button class="btn icon-btn round tinted area-real" type="button" aria-label="Pin comment">${I("pin")}</button>
  <button class="btn icon-btn lg tinted area-look" type="button" aria-label="Change look">${I("palette")}</button>
  <span class="badge tint area-export"><svg class="ico" aria-hidden="true"><use href="/assets/icons.svg#i-shorts"></use></svg> Sprite icon</span>
</div>`,
    dos: "Give icon-only buttons an aria-label (or visible text). Use the same icon for the same idea everywhere.",
    donts: "Don't use emoji as UI icons, or an icon without a text label for anything a first-timer must understand." })));
main.append(iconsSec);

// ================================================================================================================
// ILLUSTRATIONS
const illoSec = band({ id: "illustrations", cls: "band-tint area-ai band-bubbles", kicker: `${Object.keys(ILLUSTRATIONS).length} illustrations`, kickerIcon: "image",
  title: "Illustrations", lead: "Slop, the chat-bubble mascot, in ten poses (the mic, listening, showrunner and trophy poses are the newest), and six product scenes. One style, transparent backgrounds, no text. WebP with a PNG fallback, all under 50 KB.",
  children: [] });
const lInner = illoSec.querySelector(".band-inner");
lInner.append(h("div.sg-illos", {}, ...Object.entries(ILLUSTRATIONS).map(([name, m]) => h("figure.sg-illo", {},
  illustration(name, { decorative: true }),
  h("figcaption", {}, h("code", {}, name), h("span", {}, `${m.w}×${m.h}`), h("span", {}, h("b", {}, "Alt: "), m.alt))))));
lInner.append(h("div", { style: { marginTop: "24px" } }, demo({ title: "Using illustrations", titleIcon: "code",
  note: "Decorative (alt=\"\") when the heading or caption next to it says the same thing, which is most of the time. Use the manifest alt when the picture itself carries the message.",
  js: `import { illustration } from "/js/ui.js";\nhero.append(illustration("crowd-watches", { size: "lg", glow: true }));   // alt from the manifest\nstep.append(illustration("pick-video", { decorative: true }));            // alt=""`,
  markup: `<div class="row" style="gap:24px">
  ${P("crowd-watches", "", "md glow")}
  ${P("mascot-celebrate", "", "sm float")}
</div>`,
  dos: "Size by slot: sm 120, md 200, lg 300, xl 400 px. One illustration per section; lead with it.",
  donts: "Don't crop, recolour or put text over the art. Don't regenerate one piece alone: use tools/gen_illustrations.py so the set stays one style." })));
main.append(illoSec);

// ================================================================================================================
// COMPONENTS
const compSec = band({ id: "components", kicker: "Building blocks", kickerIcon: "layers", title: "Components",
  lead: "Small, visual, accessible. Each one has a JS helper in ui.js and plain markup that works without JS.", children: [] });
const cpInner = compSec.querySelector(".band-inner");

cpInner.append(demo({ title: "Feature card", titleIcon: "star",
  note: "Visual first (icon tile or illustration), a short heading, one line. With a link, the whole card is clickable through one real link (a.stretched).",
  js: `featureCard({ area: "export", illo: "export-share", title: "Export anywhere", body: "MP4, green-screen or Shorts.", href: "/help/#exports", linkText: "See exports" })`,
  markup: `<div class="feature-grid">
  <article class="feature-card area-ai">
    <span class="icon-tile">${I("crowd")}</span>
    <h3>Pick a crowd</h3>
    <p>Eight crowds, from brain-rot to study hall.</p>
  </article>
  <article class="feature-card area-look tinted">
    <span class="icon-tile">${I("palette")}</span>
    <h3>Choose a look</h3>
    <p>Eight looks. Restyle any time, free.</p>
  </article>
  <article class="feature-card area-export">
    ${P("export-share")}
    <h3><a class="stretched" href="#components">Export anywhere</a></h3>
    <p>MP4, green-screen or Shorts.</p>
    <span class="more">See exports ${I("arrow-right")}</span>
  </article>
</div>`,
  dos: "Keep body to one line. Use a different area per card only when the cards are about different areas.",
  donts: "Don't put buttons inside a stretched-link card (they'd be covered); use a plain card instead." }));

cpInner.append(demo({ title: "Step track", titleIcon: "arrow-right",
  note: "Numbered visual steps. An ordered list, so screen readers announce the count and order. .connected adds arrows on wide screens; .vertical makes a timeline.",
  js: `stepTrack([\n  { illo: "pick-video", title: "Pick a video", body: "It stays on your computer.", area: "export" },\n  { illo: "crowd-watches", title: "The crowd watches", body: "About a minute for five minutes of video.", area: "ai" },\n], { connected: true })`,
  markup: `<ol class="step-track connected">
  <li class="area-export"><span class="step-visual">${P("pick-video")}</span><h3>Pick a video</h3><p>It stays on your computer.</p><span class="step-meta">${I("lock")} never uploaded</span></li>
  <li class="area-ai"><span class="step-visual">${P("crowd-watches")}</span><h3>The crowd watches</h3><p>About a minute for a five-minute video.</p><span class="step-meta">${I("clock")} ~1 min</span></li>
  <li class="area-export"><span class="step-visual">${P("export-share")}</span><h3>Export &amp; share</h3><p>MP4, green-screen or Shorts.</p><span class="step-meta">${I("download")} free to re-export</span></li>
</ol>`,
  dos: "Max ~2 lines of body per step. 3 to 5 steps.", donts: "Don't number with text inside the heading as well; the badge is the number." }));

cpInner.append(demo({ title: "Step track: vertical timeline", titleIcon: "clock",
  markup: `<ol class="step-track vertical area-editor">
  <li><span class="step-visual"><span class="icon-tile">${I("mail")}</span></span><h3>Sign in with your email</h3><p>We send a one-time link. No password.</p></li>
  <li><span class="step-visual"><span class="icon-tile">${I("pick")}</span></span><h3>Pick a video</h3><p>MP4, MOV, MKV or WebM.</p></li>
  <li><span class="step-visual"><span class="icon-tile">${I("sparkle")}</span></span><h3>Generate</h3><p>Pick a crowd and press Generate.</p></li>
</ol>` }));

cpInner.append(demo({ title: "Callouts", titleIcon: "info",
  note: "An aside with an icon and an accent. role=\"note\". One per section; bold the first few words so it scans.",
  js: `callout({ area: "real", icon: "users", title: "Real viewers are gold.", body: "Their comments carry a ✓ so nobody mistakes AI for a person." })\ncallout({ tone: "warn", title: "Keep this tab open", body: "until the upload finishes." })`,
  markup: `<div class="callout area-real" role="note"><span class="callout-ico">${I("users")}</span><div><span class="callout-title">Real viewers are gold.</span><p>Their comments carry a ✓ so nobody mistakes AI for a person.</p></div></div>
<div class="callout area-export" role="note"><span class="callout-ico">${I("shield")}</span><div><span class="callout-title">Your video never uploads.</span><p>Only small snapshots and a low-quality audio track leave your browser.</p></div></div>
<div class="callout tone-tip" role="note"><span class="callout-ico">${I("sparkle")}</span><div><span class="callout-title">Tip</span><p>Tell it what the video is, like "Fortnite duos".</p></div></div>
<div class="callout tone-warn" role="note"><span class="callout-ico">${I("warning")}</span><div><span class="callout-title">Keep this tab open</span><p>until the upload finishes.</p></div></div>
<div class="callout tone-danger" role="note"><span class="callout-ico">${I("warning")}</span><div><span class="callout-title">This can't be undone.</span><p>The chat and its exports are deleted.</p></div></div>` }));

cpInner.append(demo({ title: "Stat chips", titleIcon: "coins", note: "A number + what it means, with an icon. Value first, label second.",
  js: `statChip({ icon: "coins", value: "10 min", label: "free to start", area: "real", big: true })`,
  markup: `<div class="stat-chips">
  <div class="stat-chip big area-real"><span class="icon-tile">${I("coins")}</span><div><b>10 min</b><span>free to start</span></div></div>
  <div class="stat-chip area-ai"><span class="icon-tile">${I("crowd")}</span><div><b>6</b><span>crowds</span></div></div>
  <div class="stat-chip area-look"><span class="icon-tile">${I("palette")}</span><div><b>8</b><span>looks</span></div></div>
  <div class="stat-chip area-export"><span class="icon-tile">${I("lock")}</span><div><b>0 bytes</b><span>of your video uploaded</span></div></div>
</div>` }));

cpInner.append(demo({ title: "Badges", titleIcon: "star",
  js: `badge("Real viewer", { area: "real", variant: "accent", icon: "check" })`,
  markup: `<div class="row">
  <span class="ai-label">${I("sparkle")} AI slop livechat</span>
  <span class="badge accent area-ai">${I("sparkle")} AI</span>
  <span class="badge accent area-real">${I("check")} Real viewer</span>
  <span class="badge tint area-export">MP4</span>
  <span class="badge tint area-look">8 looks</span>
  <span class="badge tint area-editor">Editor</span>
  <span class="badge outline">Outline</span>
  <span class="badge dot area-export">Ready</span>
  <span class="badge live bad">Live</span>
  <span class="badge crowd" style="--c: var(--crowd-brainrot)">Brain-rot</span>
  <span class="badge crowd" style="--c: var(--crowd-wholesome)">Wholesome</span>
</div>`, donts: "Don't use .badge for actions; badges are labels. Keep them to 1-2 words." }));

cpInner.append(demo({ title: "Chat bubbles (the motif)", titleIcon: "chat",
  note: "Speech-bubble shapes: .chat-bubble for sample chat, .bubble-shape to give any card the tail corner. Sample chat is decorative: aria-hidden, with a real text alternative nearby.",
  js: `chatBubble("W streamer, actually cracked", { who: "pixelgoblin", area: "ai" })`,
  markup: `<div aria-hidden="true" style="display:grid;gap:6px;justify-items:start;max-width:420px">
  <span class="chat-bubble area-ai"><span class="who">pixelgoblin</span>W streamer, actually cracked</span>
  <span class="chat-bubble accent area-ai">chat is NOT real, it's AI ✨</span>
  <span class="chat-bubble right area-real" style="justify-self:end"><span class="who">sam_irl ✓</span>real viewer here, hi!</span>
  <span class="chat-bubble"><span class="typing-dots"><i></i><i></i><i></i></span></span>
</div>
<p class="sr-only">Sample chat: two AI messages and one from a real viewer.</p>
<article class="feature-card bubble-shape area-look" style="max-width:320px;margin-top:16px"><span class="icon-tile bubble">${I("chat")}</span><h3>Bubble-shaped card</h3><p>Add .bubble-shape to any card.</p></article>` }));

cpInner.append(demo({ title: "Slop is typing (every wait)", titleIcon: "clock",
  note: "One loading shape everywhere: Slop's slime chat bubble with the typing dots, the words beside it. role=\"status\": a screen reader hears the words once; the bubble is hidden from it. With motion off the dots brighten in turn instead of rising. Shimmer bars (skeleton()) stay for list-shaped placeholders; a spinner only ever sits inside a button.",
  js: `host.replaceChildren(slopTyping("Loading your videos…", { block: true })); // a whole panel waiting\nrow.append(slopTyping("Counting your comments…"));                          // a line in a card`,
  stage: "on-panel",
  markup: `${slopTyping("Loading your videos…", { block: true }).outerHTML}
${slopTyping("Counting your approved comments…").outerHTML}`,
  donts: "Don't put a spinner and words in a dashed box, or invent a new loading look for one page." }));

cpInner.append(demo({ title: "Empty state: Slop in a well", titleIcon: "chat",
  note: "One empty shape everywhere: a well (a hole where the content will go) holding Slop, one bold line, one muted line, at most one action. Slop's face says which empty it is: nothing yet (empty-chat), no results (curious), all done (celebrating), could not load (lost). 128px in a card, 200px for a whole page (page: true).",
  js: `emptyState({ face: "nothing-yet", title: "No watch pages yet", body: "Make a chat, then press Publish next to it.", action: openMakeLink })\nemptyState({ face: "no-results", title: "No articles match “zzzz”", body: "Try fewer words.", page: true })\nemptyState({ face: "could-not-load", title: "Couldn't load your comments", body: err.friendly, action: tryAgainButton })\n// faces: "nothing-yet" | "no-results" | "all-done" | "could-not-load" | any illustration name | null`,
  stage: "on-panel",
  markup: `<div class="feature-grid">
${emptyState({ face: "nothing-yet", title: "No watch pages yet", body: "Make a chat, then press Publish next to it.", action: h("a.btn.sm", { href: "#components" }, "Open Make") }).outerHTML}
${emptyState({ face: "no-results", title: "No comments match that", body: "Clear the search to see them all." }).outerHTML}
${emptyState({ face: "all-done", title: "All caught up", body: "Every comment has been reviewed." }).outerHTML}
${emptyState({ face: "could-not-load", title: "Couldn't load your videos", body: "Check your connection.", action: h("button.btn.sm", { type: "button" }, "Try again") }).outerHTML}
</div>`,
  dos: "Name the thing that is missing, and offer the one next step.", donts: "Don't use an emoji tile, a lone grey line, or more than one action." }));

cpInner.append(demo({ title: "Motion: lift, dip, spring back", titleIcon: "zap",
  note: "One motion language from app.css tokens: curves --ease-out (arrive), --ease-in (leave), --ease-lift, --ease-spring, --ease-sweep; durations --dur-press 70ms, --dur-state 120ms, --dur-move 200ms, --dur-exit 160ms, --dur-enter 280ms, --dur-spring 520ms, --dur-carry 420ms; lifts --lift-1/2/3 with --shadow-lift-1/2/3. Hover a button: it comes up 2px with its own colour falling under it; hold it: down 1px and 4% smaller; let go: it springs back. Cards you can press lift 4px and catch your light (class catch-light; Help topic cards have it built in). Dialogs rise in and leave faster. With motion off nothing moves; colour and shadow still change.",
  markup: `<div class="row"><button class="btn primary" type="button">Try it free</button><button class="btn" type="button">Sign up free</button><button class="btn lime" type="button">Buy 150 min</button></div>
<ul class="topic-tiles" style="margin-top:16px;max-width:560px">
  <li><a class="topic-tile area-editor" href="#components"><span class="icon-tile">${I("mail")}</span><b>Signing in</b><span class="sub">Email links, other devices</span></a></li>
  <li><a class="topic-tile area-real" href="#components"><span class="icon-tile">${I("coins")}</span><b>Minutes &amp; billing</b><span class="sub">Plans, refunds</span></a></li>
</ul>`,
  dos: "Animate transform and opacity only, and only in answer to something the reader did.", donts: "Don't add ambient motion, or a timing that isn't one of the tokens." }));

cpInner.append(demo({ title: "Before / after", titleIcon: "refresh",
  note: "Two sides and an arrow. The after side gets the accent glow. On phones the arrow turns downward.",
  markup: `<div class="ba-compare area-ai">
  <div class="ba-side ba-before"><span class="ba-label">${I("video")} Before</span><h3>A quiet VOD</h3><p>Nobody in chat. It feels empty.</p></div>
  <div class="ba-arrow">${I("arrow-right", { label: "becomes" })}</div>
  <div class="ba-side ba-after"><span class="ba-label">${I("sparkle")} After</span><h3>A live-feeling replay</h3><p>A crowd that reacts a beat late, like real chat.</p></div>
</div>` }));

cpInner.append(demo({ title: "Media frame", titleIcon: "watch",
  note: "A video/device frame with the overlay look (sample chat is aria-hidden; the image alt describes the whole picture). Variants: .phone, .green.",
  js: `mediaFrame({ src: "/assets/landing/poster.jpg", alt: "A gaming clip with AI chat down the right side", chat: [{ who: "zoomer42", text: "NO WAY", color: "#a3ff12" }, { who: "sam ✓", text: "gg!", real: true }] })`,
  markup: `<div class="split-visual">
<figure class="media-frame" style="margin:0">
  <div class="mf-bar" aria-hidden="true"><i></i><i></i><i></i></div>
  <div class="mf-screen">
    <img src="/assets/landing/poster.jpg" alt="A gaming clip with an AI chat replay down the right side" loading="lazy">
    <div class="mf-chat" aria-hidden="true">
      <p><b style="--c:#a3ff12">zoomer42</b>NO WAY he hit that</p>
      <p><b style="--c:#ff4fd8">vibecheck</b>chat we are SO back</p>
      <p class="real"><b>sam_irl</b>gg from the real chat</p>
      <p><b style="--c:#5ab0ff">lurker_9</b>clip it clip it</p>
    </div>
    <span class="ai-label" aria-hidden="true">${I("sparkle")} AI slop livechat</span>
  </div>
</figure>
<figure class="media-frame phone green" style="margin:0 auto">
  <div class="mf-screen" role="img" aria-label="A vertical Short with the chat over a green-screen background">
    <div class="mf-chat" aria-hidden="true"><p><b>chatter</b>green-screen ready</p><p><b style="--c:#ffd36e">fan01</b>key me out 🟩</p></div>
  </div>
</figure>
</div>` }));

cpInner.append(demo({ title: "Visual FAQ", titleIcon: "help",
  note: "Native details/summary with an icon per question: works without JS, keyboard and screen-reader friendly. Answers stay short; link out for more.",
  js: `faqVisual([{ q: "Does my video upload?", a: "No. Only snapshots and low-quality audio.", icon: "shield", area: "export" }])`,
  markup: `<div class="faq-visual">
  <details class="area-export"><summary><span class="icon-tile">${I("shield")}</span><span>Does my video upload?</span></summary><div class="faq-a"><p>No. Your browser sends small snapshots and a low-quality audio track, never the file.</p></div></details>
  <details class="area-real" open><summary><span class="icon-tile">${I("coins")}</span><span>What does it cost?</span></summary><div class="faq-a"><p>10 free minutes to start. Changing the look or exporting again is always free.</p></div></details>
  <details class="area-ai"><summary><span class="icon-tile">${I("sparkle")}</span><span>Is it obvious the chat is AI?</span></summary><div class="faq-a"><p>Yes. Every overlay carries the AI SLOP LIVECHAT label.</p></div></details>
</div>` }));

const clDemo = demo({ title: "Checklist (setup progress)", titleIcon: "check-circle",
  note: "Progress you can see and hear: a progress bar with a text value, a tick per item and the state in words for screen readers (Done / Next / To do). Lime by default.",
  js: `const list = checklist([\n  { label: "Sign in", state: "done" },\n  { label: "Pick a video", hint: "MP4, MOV, MKV or WebM", state: "current" },\n  { label: "Generate a chat", state: "todo" },\n], { title: "Get set up" });\n// later: list.update(newItems)`,
  markup: `<div class="checklist-wrap">
  <div class="checklist-head"><h3 style="margin:0">Get set up</h3><span class="small muted">1 of 3 done</span>
    <div class="progress" role="progressbar" aria-label="Get set up progress" aria-valuemin="0" aria-valuemax="3" aria-valuenow="1" aria-valuetext="1 of 3 done"><i style="width:33%"></i></div></div>
  <ol class="checklist">
    <li data-state="done"><span class="cl-mark">${I("check")}</span><div><b><span class="sr-only">Done: </span>Sign in</b></div></li>
    <li data-state="current" aria-current="step"><span class="cl-mark">${I("arrow-right")}</span><div><b><span class="sr-only">Next: </span>Pick a video</b><span class="cl-hint">MP4, MOV, MKV or WebM</span></div><a class="btn sm accent" href="#components">Pick</a></li>
    <li data-state="todo"><span class="cl-mark">${I("check")}</span><div><b><span class="sr-only">To do: </span>Generate a chat</b></div></li>
  </ol>
</div>` });
cpInner.append(clDemo);

cpInner.append(demo({ title: "QR code frame", titleIcon: "qr",
  note: "Puts any QR (svg/img/canvas) on white with a quiet zone, whatever the band, plus a caption that says what scanning does. The demo uses the qr icon as a stand-in: the site has no QR encoder yet.",
  js: `qrFrame({ code: qrSvgNode, title: "Scan to open on your phone", caption: "aisloplivechat.com/c/yourname", area: "real" })`,
  markup: `<figure class="qr-frame area-real">
  <div class="qr-code">${I("qr", { size: 140, strokeWidth: 1.5, label: "QR code placeholder" })}</div>
  <figcaption class="qr-caption"><b>Scan to open on your phone</b>aisloplivechat.com/c/yourname</figcaption>
</figure>`, dos: "Always print the URL under the code too." }));

cpInner.append(demo({ title: "Icon list + split layout", titleIcon: "layers",
  note: "For a short list that would otherwise be a paragraph. .split-visual puts a visual beside it (.flip swaps sides).",
  markup: `<div class="split-visual area-export">
  <ul class="icon-list">
    <li><span class="icon-tile">${I("download")}</span><div><b>MP4 with the chat burned in</b><span>Post it anywhere.</span></div></li>
    <li><span class="icon-tile">${I("green-screen")}</span><div><b>Green-screen overlay</b><span>Key it in your editor.</span></div></li>
    <li><span class="icon-tile">${I("shorts")}</span><div><b>Shorts</b><span>Vertical clips with chat.</span></div></li>
  </ul>
  ${P("export-share", "", "lg glow")}
</div>` }));
main.append(compSec);

// paper demo of components: proves the tokens remap
main.append(band({ id: "paper-demo", cls: "band-paper area-real", kicker: "Paper band", kickerIcon: "eye", title: "Same components on paper",
  lead: "Nothing special to do: inside .band-paper the tokens remap, area colours switch to their -paper variants, and the focus ring turns dark blue.",
  children: [
    h("div.feature-grid", {},
      featureCard({ area: "real", illo: "real-viewers", title: "Real viewers join in", body: "Gold bubbles with a ✓ are real people." }),
      featureCard({ area: "export", icon: "export", title: "Export anywhere", body: "MP4, green-screen or Shorts.", href: "#components", linkText: "See exports" }),
      (() => { const c = checklist([{ label: "Connect a server", state: "done" }, { label: "Pick comments", state: "current", hint: "Tap to pin" }, { label: "Export", state: "todo" }], { title: "Community setup" }); c.classList.add("card"); return c; })()),
    h("div", { style: { marginTop: "20px" } }, stepTrack([
      { icon: "server", title: "Connect", body: "Your community server or video comments.", area: "real" },
      { icon: "pin", title: "Pin the best", body: "Pick which real comments appear.", area: "real" },
      { icon: "check-circle", title: "Done", body: "They show up gold, with a ✓.", area: "editor" }], { connected: true })),
  ] }));

// ================================================================================================================
// HEADER & FOOTER
main.append(band({ id: "header", cls: "band-deep", kicker: "Shell", kickerIcon: "menu", title: "Header & footer",
  lead: "Shared on every page via ui.js renderHeader() and footer() (the home page ships a static copy of both, kept in sync). Header: logo left, links centred (signed out: Features, a disclosure with six features in their area colours and a demo card, then How it works · Pricing · Help; signed in: Make · Community · Account · Help), Search, then Sign in + Try it free (on screen at every width, down to 320px) or the minutes meter + account menu; phones fold the links into one Menu, where Features opens in place. The mark is the mascot's head; a hairline of the five area colours runs under the header. Footer: one calm band on the deep ground: the logo and one-line tagline, one \"Footer\" nav of three short columns (Product, Help, Legal) with plain text links and small uppercase headings, no area colours or icons, then a hairline and the fine print.",
  children: [
    demo({ title: "Logo mark", titleIcon: "sparkle", js: `logo.prepend(logoMark()); // aria-hidden; the link carries the name`,
      markup: `<div class="row" style="gap:20px">
  <a class="logo" href="#header" aria-label="AI Slop Livechat home">${logoMark().outerHTML}<span class="pill">AI SLOP LIVECHAT</span></a>
  <img src="/assets/logo-mark.svg" width="64" height="64" alt="AI Slop Livechat logo">
</div>`, dos: "Static file for emails/OG: /assets/logo-mark.svg." }),
  ] }));

document.body.append(footer());
if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
