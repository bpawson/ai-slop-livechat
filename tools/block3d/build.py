"""The real cinder block's concrete: a procedural material in Blender, baked into small tileable maps.

  blender -b --factory-startup -P tools/block3d/build.py            bake, compose, write
  blender -b --factory-startup -P tools/block3d/build.py -- --reuse  compose again from the last bake (seconds)

Writes site/public/memefx/block/:
  concrete.webp   the colour (sRGB): grey matrix, light and dark aggregate, voids, dust in the pits
  height.webp     the surface height (grey; the block's shader turns it into a normal and the cavity light)
  chips.bin       2048 bytes: how deep the chips bite along an edge (the runtime cuts them into the real edges)

Every field is Blender's own Noise and Voronoi, evaluated on a flat torus in 4D (cos u, sin u, cos v, sin v), so the
maps tile with no seam and no stretch. Cycles bakes the fields (emission, a few samples a pixel, so no aliasing);
numpy mixes them into the maps; ffmpeg writes the WebP. Nothing here is a photograph.
"""
import math
import os
import subprocess
import sys

import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'site', 'public', 'memefx', 'block')
CACHE = os.path.join(ROOT, 'tools', 'block3d', '.bake')   # the baked fields, for --reuse (gitignored)
ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
BAKE = 1024          # bake size; the maps are written smaller (box filtered)
SIZE = {'concrete': 640, 'height': 512}
QUALITY = {'concrete': 80, 'height': 78}
CHIP_N = 2048        # samples along one chip tile

# ---------- the fields: (name, kind, settings) ----------
# noise: one field. pit (round holes): the distance to the nearest cell point and two cell randoms. grit (angular
# grains): the distance to the cell's edge and two cell randoms. Scale = features across one tile.
FIELDS = [
    ('grain', 'noise', dict(scale=190, detail=3, rough=0.6, off=(0.31, 1.7, 2.9, 0.47))),
    ('sand', 'noise', dict(scale=520, detail=1, rough=0.5, off=(4.1, 0.2, 1.3, 2.2))),
    ('grain2', 'noise', dict(scale=48, detail=4, rough=0.6, off=(2.3, 3.1, 0.7, 1.9))),
    ('mottle', 'noise', dict(scale=3.5, detail=3, rough=0.55, off=(1.1, 0.4, 3.3, 0.9))),
    ('dust', 'noise', dict(scale=14, detail=4, rough=0.6, off=(0.6, 2.6, 1.8, 3.7))),
    ('stone', 'grit', dict(scale=26, off=(0.9, 1.3, 0.2, 2.7))),      # gravel under the paste, 3 to 8 mm
    ('fine', 'grit', dict(scale=95, off=(3.4, 0.6, 2.2, 0.3))),       # sand grains, light and dark, 1 mm
    ('void', 'pit', dict(scale=46, off=(1.9, 2.4, 3.9, 1.2))),        # air voids, 1 to 4 mm
    ('pore', 'pit', dict(scale=170, off=(2.8, 3.6, 0.5, 3.1))),       # pinholes
]


class Graph:
    """A tiny helper over a shader node tree: every method returns an output socket."""

    def __init__(self, nt):
        self.nt = nt

    def node(self, kind, **props):
        n = self.nt.nodes.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def link(self, sock, dst):
        if isinstance(sock, (int, float)):
            dst.default_value = sock
        else:
            self.nt.links.new(sock, dst)

    def math(self, op, a, b=0.0):
        n = self.node('ShaderNodeMath', operation=op)
        self.link(a, n.inputs[0])
        self.link(b, n.inputs[1])
        return n.outputs[0]

    def torus(self, uv_u, uv_v, off):
        """The flat torus with unit circumference: features across the tile = the texture's Scale."""
        k = 1 / (2 * math.pi)
        tau = 2 * math.pi
        cu, su = self.math('COSINE', self.math('MULTIPLY', uv_u, tau)), self.math('SINE', self.math('MULTIPLY', uv_u, tau))
        cv, sv = self.math('COSINE', self.math('MULTIPLY', uv_v, tau)), self.math('SINE', self.math('MULTIPLY', uv_v, tau))
        xyz = self.node('ShaderNodeCombineXYZ')
        for sock, s, o in zip(xyz.inputs, (cu, su, cv), off[:3]):
            self.link(self.math('ADD', self.math('MULTIPLY', s, k), o), sock)
        w = self.math('ADD', self.math('MULTIPLY', sv, k), off[3])
        return xyz.outputs[0], w


def build_fields(g, u, v):
    """Every field as a socket, by name."""
    out = {}
    for name, kind, s in FIELDS:
        vec, w = g.torus(u, v, s['off'])
        if kind == 'noise':
            n = g.node('ShaderNodeTexNoise', noise_dimensions='4D', normalize=True)
            n.inputs['Scale'].default_value = s['scale']
            n.inputs['Detail'].default_value = s['detail']
            n.inputs['Roughness'].default_value = s['rough']
            g.link(vec, n.inputs['Vector'])
            g.link(w, n.inputs['W'])
            out[name] = n.outputs['Factor']
        else:
            cell = g.node('ShaderNodeTexVoronoi', voronoi_dimensions='4D', feature='F1', distance='EUCLIDEAN')
            nodes = [cell]
            if kind == 'grit':
                nodes.append(g.node('ShaderNodeTexVoronoi', voronoi_dimensions='4D', feature='DISTANCE_TO_EDGE', distance='EUCLIDEAN'))
            for n in nodes:
                n.inputs['Scale'].default_value = s['scale']
                n.inputs['Randomness'].default_value = 1.0
                g.link(vec, n.inputs['Vector'])
                g.link(w, n.inputs['W'])
            sep = g.node('ShaderNodeSeparateColor')
            g.link(cell.outputs['Color'], sep.inputs[0])
            out[name + '.d'] = nodes[-1].outputs['Distance']
            out[name + '.a'] = sep.outputs[0]
            out[name + '.b'] = sep.outputs[1]
    return out


def chip_fields(g, u):
    """Along an edge (one tile = u from 0 to 1): Voronoi on a circle, so the chips tile too."""
    k = 1 / (2 * math.pi)
    cu = g.math('MULTIPLY', g.math('COSINE', g.math('MULTIPLY', u, 2 * math.pi)), k)
    su = g.math('MULTIPLY', g.math('SINE', g.math('MULTIPLY', u, 2 * math.pi)), k)
    xyz = g.node('ShaderNodeCombineXYZ')
    g.link(cu, xyz.inputs[0]); g.link(su, xyz.inputs[1]); g.link(0.37, xyz.inputs[2])
    vor = g.node('ShaderNodeTexVoronoi', voronoi_dimensions='3D', feature='F1', distance='EUCLIDEAN')
    vor.inputs['Scale'].default_value = 34
    g.link(xyz.outputs[0], vor.inputs['Vector'])
    sep = g.node('ShaderNodeSeparateColor')
    g.link(vor.outputs['Color'], sep.inputs[0])
    jag = g.node('ShaderNodeTexNoise', noise_dimensions='3D', normalize=True)
    jag.inputs['Scale'].default_value = 260
    jag.inputs['Detail'].default_value = 3
    g.link(xyz.outputs[0], jag.inputs['Vector'])
    return {'chip.d': vor.outputs['Distance'], 'chip.a': sep.outputs[0], 'chip.b': sep.outputs[1], 'chip.j': jag.outputs['Factor']}


def bake(fields, w, h):
    """Bakes the named fields three at a time (emission RGB) into float arrays [h, w]."""
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 6
    scene.render.bake.margin = 0
    obj = bpy.context.active_object
    nt = obj.active_material.node_tree
    img = bpy.data.images.new('bake', w, h, float_buffer=True, alpha=False)
    img.colorspace_settings.name = 'Non-Color'
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = img
    nt.nodes.active = tex
    emit = nt.nodes.new('ShaderNodeEmission')
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    nt.links.new(emit.outputs[0], out.inputs['Surface'])
    out.is_active_output = True
    comb = nt.nodes.new('ShaderNodeCombineColor')
    nt.links.new(comb.outputs[0], emit.inputs['Color'])
    keys, res = list(fields), {}
    for i in range(0, len(keys), 3):
        group = keys[i:i + 3]
        for j, sock in enumerate(comb.inputs):
            for l in list(sock.links):
                nt.links.remove(l)
            if j < len(group):
                nt.links.new(fields[group[j]], sock)
            else:
                sock.default_value = 0.0
        print(f'baking {", ".join(group)} at {w}x{h}', flush=True)
        bpy.ops.object.bake(type='EMIT')
        px = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        px = px.reshape(h, w, 4)
        for j, name in enumerate(group):
            res[name] = px[:, :, j].copy()
    return res


def scene_with_plane():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.mesh.primitive_plane_add(size=2)
    obj = bpy.context.active_object
    mat = bpy.data.materials.new('concrete')
    obj.data.materials.append(mat)
    obj.active_material = mat
    nt = mat.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    g = Graph(nt)
    uv = g.node('ShaderNodeTexCoord')
    sep = g.node('ShaderNodeSeparateXYZ')
    nt.links.new(uv.outputs['UV'], sep.inputs[0])
    return g, sep.outputs[0], sep.outputs[1]


# ---------- composing the maps (numpy) ----------
def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def blur(a, r):
    """A wrapped box blur, three passes (close to a Gaussian), so the result still tiles."""
    for _ in range(3):
        for axis in (0, 1):
            acc = np.zeros_like(a)
            for k in range(-r, r + 1):
                acc += np.roll(a, k, axis=axis)
            a = acc / (2 * r + 1)
    return a


def holes(d, a, b, share, cover):
    """Round holes: a `share` of the cells have one, sized so they cover about `cover` of the tile. Returns the
    mask (soft edged) and the bowl (1 at the bottom, 0 at the rim)."""
    on = b < share
    r = np.quantile(d[on], cover / share) * (0.55 + 0.9 * a)
    bowl = np.clip(1 - (d / np.maximum(r, 1e-4)) ** 2, 0, 1) * on
    return smoothstep(r * 1.08, r * 0.8, d) * on, bowl


def grains(e, a, b, share, gap):
    """Angular grains: a `share` of the cells are a grain, inset from the cell edge by `gap` (in cell units)."""
    on = b < share
    return smoothstep(gap, gap + 0.05, e) * on


def compose(f):
    stone = grains(f['stone.d'], f['stone.a'], f['stone.b'], 0.45, 0.05)
    light = grains(f['fine.d'], f['fine.a'], f['fine.b'], 0.22, 0.12)
    dark = grains(f['fine.d'], f['fine.a'], 1 - f['fine.b'], 0.18, 0.14)
    void, void_bowl = holes(f['void.d'], f['void.a'], f['void.b'], 0.45, 0.016)
    pore, pore_bowl = holes(f['pore.d'], f['pore.a'], f['pore.b'], 0.5, 0.04)

    # height: the sandy paste, the grains standing a little proud, the voids and pinholes going deep
    h = (0.6 + 0.07 * (f['grain'] - 0.5) + 0.06 * (f['grain2'] - 0.5) + 0.06 * (f['sand'] - 0.5)
         + 0.04 * stone * (f['stone.a'] - 0.3) + 0.04 * light + 0.02 * dark
         - 0.5 * void_bowl ** 0.5 - 0.3 * pore_bowl ** 0.6)
    h = np.clip(h, 0, 1)

    # colour (display values): the paste, the gravel showing through as patches, the grains, then the holes
    m = (0.5 + 0.1 * (f['grain'] - 0.5) * 2 + 0.07 * (f['grain2'] - 0.5) * 2 + 0.11 * (f['sand'] - 0.5) * 2
         + 0.035 * (f['mottle'] - 0.5) * 2)
    m = m + stone * 0.09 * (f['stone.a'] - 0.5)
    c = np.stack([m * 1.01, m, m * 0.97], -1)
    warm = np.stack([1.0 + 0.06 * (f['fine.a'] - 0.5), np.ones_like(m), 1.0 - 0.08 * (f['fine.a'] - 0.5)], -1)
    c = c * (1 - 0.5 * light[..., None]) + 0.5 * light[..., None] * (0.64 + 0.22 * f['fine.a'])[..., None] * warm
    c = c * (1 - 0.55 * dark[..., None]) + 0.55 * dark[..., None] * (0.26 + 0.2 * f['fine.a'])[..., None] * warm
    # the cavity: anything lower than its neighbourhood is darker, the bottom of a void nearly black
    cav = np.clip(blur(h, 2) - h, 0, None)
    shade = np.clip(1 - 2.2 * cav, 0.25, 1) * (1 - 0.7 * void_bowl ** 0.7) * (1 - 0.5 * pore_bowl ** 0.8)
    c = c * shade[..., None]
    # dust: a pale lift on the high sandy parts
    dust = smoothstep(0.5, 0.75, f['dust']) * np.clip(1 - 8 * cav, 0, 1) * 0.07
    c = c + dust[..., None] * np.array([0.98, 0.97, 0.93])
    # the whole tile's average set to the block's grey (#8d8c88), so it sits with the CSS block it takes over from
    target = np.array([0x8d, 0x8c, 0x88]) / 255
    c = c * (target / c.reshape(-1, 3).mean(0))
    return np.clip(c, 0, 1), h


def compose_chips(f):
    """Depth of the bite at each point along an edge, 0 to 1: about half the cells are chips, each a scallop
    with a jagged floor."""
    rad = 0.3 + 0.32 * f['chip.a']
    on = (f['chip.b'] > 0.45).astype(np.float32)
    bite = np.clip(1 - f['chip.d'] / rad, 0, 1) ** 0.6 * (0.35 + 0.65 * f['chip.a'])
    d = on * bite * (0.8 + 0.4 * (f['chip.j'] - 0.5))
    return np.clip(d.mean(0), 0, 1)


def shrink(a, n):
    """Area resample to n x n: each output pixel is the mean of the input it covers."""
    h = a.shape[0]
    edges = np.arange(n + 1) * h / n
    m = np.zeros((n, h), dtype=np.float64)
    for i in range(n):
        lo, hi = edges[i], edges[i + 1]
        for j in range(int(lo), min(h, int(math.ceil(hi)))):
            m[i, j] = min(hi, j + 1) - max(lo, j)
    m /= m.sum(1, keepdims=True)
    if a.ndim == 2:
        return m @ a @ m.T
    return np.stack([m @ a[..., c] @ m.T for c in range(a.shape[2])], -1)


def write_webp(name, a, quality):
    """numpy (0..1, HxW or HxWx3) -> PPM/PGM -> ffmpeg -> WebP."""
    os.makedirs(OUT, exist_ok=True)
    b = (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)
    gray = b.ndim == 2
    tmp = os.path.join(CACHE, name + ('.pgm' if gray else '.ppm'))
    with open(tmp, 'wb') as fh:
        fh.write(f"{'P5' if gray else 'P6'}\n{b.shape[1]} {b.shape[0]}\n255\n".encode())
        fh.write(b.tobytes())
    dst = os.path.join(OUT, name + '.webp')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', tmp, '-c:v', 'libwebp', '-quality', str(quality),
                    '-compression_level', '6', '-preset', 'photo', '-pix_fmt', 'yuv420p', dst], check=True)
    print(f'wrote {os.path.relpath(dst, ROOT)} {b.shape[1]}x{b.shape[0]} {os.path.getsize(dst) / 1024:.1f} KB', flush=True)


def main():
    os.makedirs(CACHE, exist_ok=True)
    cache = os.path.join(CACHE, 'fields.npz')
    if '--reuse' in ARGS and os.path.exists(cache):
        f = dict(np.load(cache))
    else:
        g, u, v = scene_with_plane()
        f = bake(build_fields(g, u, v), BAKE, BAKE)
        g, u, v = scene_with_plane()
        f.update(bake(chip_fields(g, u), CHIP_N, 4))
        np.savez(cache, **f)
    color, height = compose(f)
    write_webp('concrete', shrink(color, SIZE['concrete']), QUALITY['concrete'])
    write_webp('height', shrink(height, SIZE['height']), QUALITY['height'])
    chips = compose_chips(f)
    with open(os.path.join(OUT, 'chips.bin'), 'wb') as fh:
        fh.write((chips * 255 + 0.5).astype(np.uint8).tobytes())
    print(f'wrote site/public/memefx/block/chips.bin {CHIP_N} bytes, {np.mean(chips > 0.05) * 100:.0f}% of the edge chipped', flush=True)


main()
