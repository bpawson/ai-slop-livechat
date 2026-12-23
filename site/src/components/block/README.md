# The block

**How a page uses it.** Every page is one face. Wrap the page's content in `<Block>`; that's the whole layout:

```astro
---
import Block from '../components/block/Block.astro';
---
<Block face="signin" title="Sign in · AI Slop Livechat" description="...">
  <h1>Sign in</h1>        <!-- the face's heading: focus lands here after a turn -->
  ...                     <!-- goes inside the painted panel, which scrolls inside the face -->
</Block>
```

- Props: `face` (the page's name, also `data-face`), `title`, `description`, `label` (screen-reader name if the h1
  isn't enough), `side="bottom"` (tips up from underneath, like Help), `menu={false}` (a small block of its own,
  for the viewers' Drop and Watch pages: no menu, no Try it free, no Sign in).
- Style a face's content with scoped `<style>` in its own component. Colours are tokens in `src/styles/base.css`
  (add one there, never a hex in a component). Shared panel pieces from `block.css`: `.lede`, `.small`, `.go` (black
  button), `.go.yellow` (Try it free / the one next thing), `.pick` (a pressable light button, `aria-pressed`),
  `.fr` (the FREE tag), `.card`.
- The bar has `[data-account-link]` (Sign in, `data-to="signin"`): the accounts script swaps its text and href.
  Faces that aren't in the menu (legal, 404, signin, community, account, admin) sit past the end of the ring: going
  to one turns left, and the arrow keys from one go back to Home.
- **A face's script runs once per face that comes round, not once per page load** (the block fetches the next
  page and puts its face on the side turning in). Use the hook, in a `<script>` in your component:

  ```js
  import { onFace } from '../block/faces.js';
  onFace('signin', (el) => { /* wire up el (this face's <main>) */ return () => { /* stop timers, listeners */ }; });
  ```

  It runs when the face lands in front (or at once on a direct load) and its cleanup runs when the face is
  turned away and thrown out. A script that mounts on any `[data-x]` root appearing in the DOM also works, but it
  must not keep a reference to the old face after it leaves.
- Links: any same-site link to a page with a face turns the block (it fetches the page, adds the styles and
  module scripts it needs, grinds round, pushes the URL, sets the title, focuses the h1). `/api/`, `/c/`, `/w/`,
  files and links with `target`, `download` or `data-reload` are ordinary loads. Arrow keys never fire inside
  inputs, textareas, selects, contenteditable, sliders, tab lists, listboxes, `[data-keys]` or anything that
  scrolls sideways.
- Videos: mark the ones that should play at rest with `data-autoplay` (and `muted playsinline loop`), not
  `autoplay`: they hold still while the block moves and start when their face lands (not with reduced motion).

## The files

| file | job |
|---|---|
| `Block.astro` | the bar, the stage, the block with this page on its front face, the legal links under it |
| `block.css` | the frame's look (bar, block, faces, panel) and the shared panel pieces; the viewers' small block uses it too |
| `block.js` | sizes the block to the window, the resting pose, one turn (the memefx cinder block's timeline and grind), the dust |
| `motion.js` | pure maths: where each face sits and how dark it is at time t, and the same pose and the stage's perspective as matrices for the real block |
| `block3d.js` | whether the real cinder block takes over, and when (after the first paint, when the page is idle) |
| `gl.js` | the real block: WebGL2 and two small shaders, drawn under the DOM faces with the same camera, only while something moves (loaded on its own, about 8 kB gzip) |
| `mesh.js` | the real block's shape for this window: walls, two tapered cores right through, chamfered and chipped edges (pure maths, unit tested closed at every size) |
| `nav.js` | links, Back and Forward, arrow keys and swipes; fetches the next face and hands it to the block |
| `faces.js` | `onFace()`: what a face's script does when its face lands and leaves |
| `palette.js` | Ctrl+K: go to any face or Help answer, copy the link, sound, animations off, back to the top |
| `still.js` | `reduced()`: the system's reduced motion or the palette's "Turn animations off"; use it, not the media query |

Rules the checker holds you to: no inline scripts (the block brings a face's scripts along by their `src`; Astro's
inlining is switched off in `astro.config.mjs`), and every `#fragment` link must name an id on its page.

At rest the face in front has no transform at all (flat on the screen plane, as sharp as a flat page) and a strip
of the top, with its two hollow cores, shows above it. Reduced motion is a plain cut.

**The real cinder block.** The page paints the CSS block first (photographs on the DOM faces, `block.css`). Then,
when the device can take it, `block3d.js` loads `gl.js` and the concrete maps (`public/memefx/block/`, made by
`tools/block3d/build.py` in Blender, about 120 kB) and puts a canvas under the faces: a real block built for this
window by `mesh.js`, lit by the same light as the DOM panels' shade, drawn with the stage's own CSS perspective and the
block's pose from `motion.js`, so the DOM faces sit exactly on it. The CSS concrete then fades off (`data-block="3d"`
on the stage); only the painted panels stay DOM, and text is never in a texture. It draws only while the block moves
or the window changes. It stays CSS with no WebGL2, software WebGL, Save-Data, under 2 GB of memory, a nearly flat
battery, and on the viewers' small block (`menu={false}`: it never turns, so its viewers keep the maps' bytes). A
lost WebGL context brings the CSS block straight back. `localStorage.block` = `css` or `3d` picks either way (the page
checker uses `3d`: its browser has software WebGL). Sound is off until the
visitor switches it on (the bar's Sound button; memefx remembers it).
