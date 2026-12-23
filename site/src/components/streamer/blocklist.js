// The visitor's line, made safe to repeat, on this page only (ported from the site's first version, where
// the mic card and the real-viewers demo used it). clean(): control and direction characters out, 80 characters at
// most. blocklist(safe): a small local filter from slopchat/data/safety_terms.json (exported into safe.json by
// tools/build_landing_data.py, ROT13'd so the file doesn't read as a slur list), matched the way slopchat/safety.py
// matches (leetspeak, stretched letters, look-alike letters, in-word separators). "block": hate, sexual or harassing
// lines, refused quietly. "mild": swearing or a link, answered without being quoted. Nothing is sent anywhere.

export const MAX = 80;
const cps = (s) => [...s];

/** @param {unknown} text @returns {string} */
export function clean(text) {
  const s = String(text ?? "").normalize("NFC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim();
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
  let b = text.normalize("NFKC").replace(/[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff]/g, "")
    .toLowerCase().replace(/[^\x00-\x7f]/g, (c) => CONFUSE[c] ?? c);
  b = b.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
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
/** The filter from the exported terms (safe.json): text -> "block" | "mild" | null. */
export function blocklist(safe) {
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
