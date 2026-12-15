# memefx

Real meme transitions, recreated as techniques in our own code, with sounds we synthesize
ourselves. Plain ES modules, no dependencies, no globals, no side effects on import.

```js
const { transition, sound } = await import('../effects/memefx/index.js'); // only on pages that use it

await transition('cinderblock', fromEl, toEl, { direction: 'left' });
```

`fromEl` is the screen showing now; `toEl` is the next one (hide it with the `hidden`
attribute). For the run, `toEl` is laid over `fromEl`'s box; when the promise resolves,
`toEl` is showing, `fromEl.hidden === true`, and both elements have their exact original
`style` attribute back. Nothing is left in the DOM.

Screens work best as same-size `position: relative/absolute` blocks (slides, frames,
panels). Screens in normal flow also work: the next one lands where the first one was.

## Options

| option | default | what it does |
|---|---|---|
| `direction` | `'left'` | cinder block only: `'left'` or `'right'` |
| `sound` | `true` | play this run's sound (still only if the visitor switched sound on) |
| `seed` | random | same seed = same stutters, dust and sound (recordings) |
| `speed` | `1` | cinder block only: 0.4 to 3 |
| `text`, `sub`, `masthead` | built in | words for recordscratch, hourslater, sepiafreeze, newspaper |
| `hideFrom` | `true` | set `false` to leave `fromEl` showing afterwards |
| `fixed` | auto | overlay in window coordinates; auto-detected for `position: fixed` screens |
| `holdScroll` | `true` | hold wheel / touch / scroll keys during the run, released after |
| `back` | `true` | dark layer behind the screens (the cinder block's void) |
| `reducedMotion` | from the OS | `true` forces the instant cut, `false` ignores the OS setting |

Calling `transition` on an element that is mid-run finishes the old run first (one still
loading its textures is cut to its end state), and a repeated click is a no-op. Cleanup is
bulletproof: the run sits in try/finally, a watchdog force-cleans at duration + 2 s, and if a
texture fails to load (4 s limit) the call cuts straight to the end state.

`transition('random', a, b, { pool: ['starwipe', 'clockwipe', 'iris'] })` is the roulette: a
random pick from the pool (or from all of them). The promise resolves to `{ name, seed, total }`.

## Sound

Off until the visitor turns it on. Wire a visible button:

```js
button.onclick = () => sound.toggle();     // must come from a click: browsers require it
sound.onChange((on) => { button.textContent = on ? 'Sound: on' : 'Sound: off'; });
sound.on;                                   // current state, remembered in localStorage
```

One shared AudioContext, made on the first click. Every sound peaks at or below -6 dBFS and
lasts under 3 s. Reduced motion means an instant cut and no sound.

## The transitions

`list()` returns `{ id, name, meme, directions }` for each, in this order:

| id | meme |
|---|---|
| `cinderblock` | stone sliding: the screen becomes a concrete block and grinds round |
| `recordscratch` | record scratch, freeze frame, "yep, that's me" (our own line) |
| `hourslater` | "X hours later" time card (our own design) |
| `sepiafreeze` | sepia freeze, "to be continued" (plain words, no anime arrow, our sting) |
| `newspaper` | spinning newspaper headline (our own paper) |
| `starwipe`, `clockwipe`, `iris` | the old editor wipes and the cartoon iris |
| `boompunch` | snap zoom + shake + deep boom (our own boom, not the sample) |
| `hitmarker` | white X marks + dry tick, then cut |
| `ytp` | YouTube Poop stutter, mirror, lurch |
| `vhs` | VHS rewind with REW / PLAY on screen |

## Adding one

One file in `fx/` exporting `id, name, meme, plan({ W, H, dir, r, opts }) -> { total, ... }`,
`build(stage, plan, r)` and optionally `sound(ctx, out, t0, plan)`, `preload()`,
`directions`. Then add it to the list in `index.js`. In `build`, animate only with
`stage.anim(el, keyframes)` (keyframes span the whole run; helpers `sample`, `at`, `steps`
in `core.js`) and `stage.cue(ms, fn)`, so the run stays seekable and cleans up by itself.
Animate transform and opacity (filter / clip-path where a technique needs them).

## Recording and testing

- `clock.manual = true` starts runs paused; `clock.seek(ms)` moves them (frame-exact).
- `renderSound(id, { seed, W, H, lead })` renders the same sound offline to a wav.
- `/dev/memefx-test/` (dev build only) runs them all
  (seeked and live) and checks they finish and leave nothing behind; it sets
  `window.__results` for headless runs.

## Files

```
index.js        public API: transition, list, sound, preload, register, clock, renderSound
core.js         the stage (placement, overlay, back layer, cleanup), clock, keyframe helpers
audio.js        the AudioContext, the sound switch, synth helpers, offline wav render
fx/*.js         one file per transition
../../../public/memefx/concrete-face.webp, concrete-top.webp   our generated concrete
```

## Rights

Every transition is a technique recreated in our own code. Every sound is synthesized in
these files (Web Audio); no recordings, samples or songs. The two concrete textures were
generated for us (gpt-image-2.5-flare, 2026-11-08). Fonts are system fonts.
