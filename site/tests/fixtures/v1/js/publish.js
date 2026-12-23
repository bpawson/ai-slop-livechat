import { confirmDialog, showModal } from "./ui.js";
// "Publish" for the workspace: turns a finished generation into a watch-with-chat page (/w/{slug}) next to the
// creator's YouTube video. Self-contained (own <dialog>, own fetch helper following api.js conventions), so the
// workspace only needs:
//
//   import { openPublishDialog } from "./publish.js";
//   openPublishDialog({ jobId: S.job.id, generation: S.activeGen, overlay: S.overlay, title: S.job.title });
//
// Everything user-supplied is set with textContent / value, never innerHTML.

class PublishError extends Error {
  constructor(status, detail) { super(detail); this.status = status; }
}

async function req(method, path, json) {
  const init = { method, credentials: "same-origin", headers: {} };
  if (json !== undefined) { init.body = JSON.stringify(json); init.headers["Content-Type"] = "application/json"; }
  let res;
  try { res = await fetch(path, init); } catch { throw new PublishError(0, "Can't reach the server. Check your connection."); }
  let data = null;
  try { data = await res.json(); } catch { /* not json */ }
  if (!res.ok) throw new PublishError(res.status, typeof data?.detail === "string" ? data.detail : `Request failed (${res.status})`);
  return data;
}

export const publishApi = {
  publish: (jobId, body) => req("POST", `/api/jobs/${encodeURIComponent(jobId)}/publish`, body),
  list: () => req("GET", "/api/published"),
  update: (slug, body) => req("PUT", `/api/published/${encodeURIComponent(slug)}`, body),
  unpublish: (slug) => req("DELETE", `/api/published/${encodeURIComponent(slug)}`),
};

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
    else if (k === "class") e.className = v;
    else if (k === "style") Object.assign(e.style, v);
    else if (k in e && typeof v !== "string") e[k] = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k instanceof Node ? k : String(k));
  return e;
}

const YT_HINT = /^(https?:\/\/)?((www|m|music)\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com)\/|^[A-Za-z0-9_-]{11}$/;

// The look settings a page may carry (the server whitelists them again; the label is never sent).
const LOOK_KEYS = ["skin", "layout", "side", "width", "top", "bottom", "margin", "font_scale", "opacity", "panel_color", "radius",
  "header", "font", "name_weight", "text_weight", "text_size", "line_height", "text_color", "name_colors", "colon", "avatars",
  "badges", "timestamps", "bubbles", "bubble_color", "bubble_opacity", "outline", "outline_color", "fade_top", "animate", "anim",
  "anim_ms", "sublabel"];
const pickLook = (o = {}) => Object.fromEntries(LOOK_KEYS.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

/**
 * Open the publish dialog for one finished generation.
 * @param {{jobId: string, generation: number, overlay?: object, title?: string, onDone?: (page) => void}} opts
 */
export async function openPublishDialog({ jobId, generation, overlay = {}, title = "", onDone } = {}) {
  if (!jobId || !generation) throw new Error("openPublishDialog needs jobId and generation");
  let existing = null, listing = null;
  try {
    listing = await req("GET", "/api/published");
    existing = listing.pages.find((p) => p.job_id === jobId && p.generation === generation) || null;
  } catch (e) {
    if (e.status === 401) { location.href = `/login.html?next=${encodeURIComponent(location.pathname + location.search)}`; return; }
  }

  const err = el("p", { class: "notice bad", role: "alert", hidden: true, style: { margin: "0 0 12px" } });
  const url = el("input", { type: "url", id: "pub-yt", required: true, placeholder: "https://www.youtube.com/watch?v=…", autocomplete: "off",
    value: existing?.youtube_url || "" });
  const ttl = el("input", { type: "text", id: "pub-title", maxLength: 100, placeholder: "Shown on the page and in link previews",
    value: existing?.title ?? (title || "").replace(/\.[a-z0-9]{2,4}$/i, "") });
  const off = el("input", { type: "number", id: "pub-off", step: "0.1", min: "-3600", max: "3600", value: String(existing?.offset_s ?? 0) });
  const lay = (v, label, hint) => el("label", { style: { display: "flex", gap: "8px", alignItems: "flex-start", fontWeight: 400, color: "var(--text)" } },
    el("input", { type: "radio", name: "pub-layout", value: v, checked: (existing?.layout || "side") === v }),
    el("span", {}, el("b", {}, label), el("br"), el("span", { class: "small faint" }, hint)));
  const result = el("div", { hidden: true, class: "notice ok", style: { margin: "0 0 12px", overflowWrap: "anywhere" } });
  const submit = el("button", { class: "btn primary", type: "submit" }, existing ? "Update page" : "Publish");
  const unpub = existing ? el("button", { class: "btn danger", type: "button", onclick: async () => {
    if (!(await confirmDialog("The link stops working and its copy of the chat is deleted.",
      { title: "Unpublish this page?", confirmLabel: "Unpublish", danger: true }))) return;
    try { await publishApi.unpublish(existing.slug); dlg.close(); onDone?.(null); } catch (e) { showErr(e); }
  } }, "Unpublish") : null;
  const limitNote = listing && !existing && listing.limit !== "unlimited"
    ? el("p", { class: "small faint" }, `${listing.used} of ${listing.limit} published page${listing.limit === 1 ? "" : "s"} used on your plan.`) : null;

  const showErr = (e) => { err.textContent = e?.message || String(e); err.hidden = false; };
  const showResult = (page, verb) => {
    result.replaceChildren(el("b", {}, `${verb}: `),
      el("a", { href: page.url, target: "_blank", rel: "noopener" }, page.url), " ",
      el("button", { class: "btn sm", type: "button", onclick: async (ev) => {
        try { await navigator.clipboard.writeText(page.url); ev.target.textContent = "Copied"; } catch { ev.target.textContent = "Copy failed"; }
      } }, "Copy link"));
    result.hidden = false;
  };

  const form = el("form", { method: "dialog", onsubmit: async (ev) => {
    ev.preventDefault();
    err.hidden = true;
    const raw = url.value.trim();
    if (!YT_HINT.test(raw)) return showErr(new Error("Paste the link of the video on YouTube (youtube.com/watch?v=… or youtu.be/…)."));
    const offset = Number(off.value || 0);
    const body = { youtube_url: raw, title: ttl.value.trim(), offset_s: Number.isFinite(offset) ? offset : 0,
      layout: form.querySelector('input[name="pub-layout"]:checked')?.value || "side", overlay: pickLook(overlay) };
    submit.disabled = true;
    try {
      const verb = existing ? "Updated" : "Published";
      const r = existing ? await publishApi.update(existing.slug, { ...body, generation })
        : await publishApi.publish(jobId, { ...body, generation });
      existing = r.page;
      submit.textContent = "Update page";
      showResult(r.page, verb);
      onDone?.(r.page);
    } catch (e) { showErr(e); } finally { submit.disabled = false; }
  } },
    el("h2", { style: { marginTop: 0 } }, existing ? "Your watch page" : "Publish a watch page"),
    el("p", { class: "small muted" }, "Viewers watch your YouTube video with this chat replaying beside it, in sync. Nothing is re-uploaded; the page is clearly labelled AI SLOP LIVECHAT. Upload the video to YouTube first (public or unlisted, embedding allowed)."),
    err, result,
    el("div", { class: "field" }, el("label", { for: "pub-yt" }, "YouTube link"), url),
    el("div", { class: "field" }, el("label", { for: "pub-title" }, "Title ", el("span", { class: "hint" }, "optional")), ttl),
    el("div", { class: "field" }, el("label", { for: "pub-off" }, "Chat offset (seconds) ", el("span", { class: "hint" }, "where the chat's 0:00 is in the YouTube video, e.g. 12 if you added a 12 s intro")), off),
    el("fieldset", { class: "field", style: { border: 0, padding: 0, margin: "0 0 14px" } },
      el("legend", { class: "small muted", style: { fontWeight: 600, marginBottom: "6px" } }, "Layout"),
      lay("side", "Beside the video", "Like a YouTube chat replay column (below the video on phones)."),
      lay("overlay", "Over the video", "Placed like your exported overlay (phones still show it below).")),
    limitNote,
    el("p", { class: "tiny faint" }, "Your page keeps its own copy of this chat (it stays up after the 30-day job retention) until you unpublish it. Real viewer comments in it (✅) are shown with their names."),
    el("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", justifyContent: "flex-end" } },
      unpub, el("button", { class: "btn ghost", type: "button", onclick: () => dlg.close() }, "Close"), submit));

  const dlg = el("dialog", { "aria-label": "Publish a watch page",
    style: { maxWidth: "560px", width: "calc(100vw - 32px)", background: "var(--panel)", color: "var(--text)", border: "1px solid var(--line-2)", borderRadius: "14px", padding: "20px" } }, form);
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  if (existing) showResult(existing, "Live at");
  showModal(dlg, existing ? submit : url); // focus trap, Esc, focus returns to the opener
  return dlg;
}
