# The real cinder block's concrete

`build.py` makes the concrete the site's block is drawn with (`site/src/components/block/gl.js`). It runs in Blender
and rebuilds every file in `site/public/memefx/block/`:

```sh
blender -b --factory-startup -P tools/block3d/build.py              # bake and write (about 10 s)
blender -b --factory-startup -P tools/block3d/build.py -- --reuse   # mix the last bake again (to tune the look)
```

| file | what it is |
|---|---|
| `concrete.webp` | the colour, 640 px, one tile: grey paste, light and dark grit, the gravel showing through, voids, pinholes, dust |
| `height.webp` | the surface's height, 512 px: the shader turns it into the bumps and the light across them |
| `chips.bin` | 2048 bytes: how deep a chip bites at each point along an edge (the runtime cuts them into the real edges) |

How it works: every field is a Blender Noise or Voronoi texture, evaluated on a flat torus in 4D
(`cos u, sin u, cos v, sin v`), so the maps tile with no seam and no stretch. Cycles bakes the fields (emission, six
samples a pixel, at 1024 px), numpy mixes them (`compose()`: the recipe for the look) and box-filters them down,
ffmpeg writes the WebP. Nothing is a photograph and nothing needs a `.blend` file. The baked fields are kept in
`tools/block3d/.bake/` (ignored by git) for `--reuse`.

The shape is not here: it depends on the window, so `site/src/components/block/mesh.js` builds it at runtime (the
walls, the two tapered cores, the chamfers and the chips, from the block's size). The maps are laid on it in world
units, so the concrete is the same size on every face and every screen.

Needs Blender 5.2 (its bundled numpy) and ffmpeg with libwebp.
