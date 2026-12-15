// @ts-check
// The overlay's fonts, served from our own origin (public/fonts, SIL OFL, licence next to each file).
// They're registered with the FontFace API, so nothing downloads until a skin actually draws with one.
// The Latin files are Google Fonts' own Latin subsets; Press Start 2P has a Reserved Font Name, so it ships
// unmodified (the same file the Python renderer uses).

export const EMOJI_FALLBACK = '"Noto Color Emoji", "Apple Color Emoji", "Segoe UI Emoji"';
/** The AI SLOP LIVECHAT label's face: Arial, as on the site (Liberation Sans and Arimo have its metrics). */
export const LABEL_FONT = 'Arial, "Liberation Sans", Arimo, sans-serif';
/** skin font id -> CSS family */
export const FAMILIES = Object.freeze({
  noto: '"Noto Sans"', inter: '"Inter"', nunito: '"Nunito"', mono: '"JetBrains Mono"',
  pixel: '"Press Start 2P"', comic: '"Bangers"',
});
const LATIN = 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, ' +
  'U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';
/** [family, file, weight range, unicode range] */
const FACES = [
  ['Noto Sans', 'noto-sans-latin.woff2', '400 700', LATIN],
  ['Inter', 'inter-latin.woff2', '400 800', LATIN],
  ['Nunito', 'nunito-latin.woff2', '400 900', LATIN],
  ['JetBrains Mono', 'jetbrains-mono-latin.woff2', '400 800', LATIN],
  ['Press Start 2P', 'press-start-2p.woff2', '400', ''],
  ['Bangers', 'bangers-latin.woff2', '400', LATIN],
];

/** The CSS font stack for a skin font id. @param {string} f */
export const fam = (f) => `${/** @type {Record<string, string>} */ (FAMILIES)[f] || FAMILIES.noto}, ${EMOJI_FALLBACK}, system-ui, sans-serif`;

let added = false;
/**
 * Registers the faces once per document (idempotent; a no-op outside a browser).
 * @param {string} [base] where the font files are served
 */
export function ensureFonts(base = '/fonts/') {
  if (added || typeof document === 'undefined' || typeof FontFace === 'undefined') return;
  added = true;
  for (const [family, file, weight, unicodeRange] of FACES) {
    const format = file.endsWith('.woff2') ? 'woff2' : 'truetype';
    const face = new FontFace(family, `url(${base}${file}) format('${format}')`,
      { weight, display: 'swap', ...(unicodeRange ? { unicodeRange } : {}) });
    document.fonts.add(face);
  }
}
