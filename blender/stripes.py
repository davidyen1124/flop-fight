"""The referee's vertical stripes: a stripe coordinate per face corner ('pstripe'), read by the garment material as
FRACT(pstripe) < duty. person.py writes it on the fitted shirt; bakeout.py writes it again after decimating the shirt,
because a collapse decimation carries corner values off their own positions and every stripe jogs sideways.

Round the torso: the elliptical angle about the chest centre (x / half width, y / half depth), which spaces stripes
evenly along the cloth (the polar angle about the spine squeezed them at the front and stretched them at the sides),
a whole number of stripes so the back seam meets. Round each sleeve: the angle about the upper arm. Chosen per UV
island, so the switch follows the garment's own seams. Each face is unwrapped across the angle's jump (a face
spanning it would squeeze every stripe into one thin band at the back)."""
import math
import bmesh
import numpy as np


def islands(o):
    bm = bmesh.new(); bm.from_mesh(o.data); uvl = bm.loops.layers.uv.active; bm.faces.ensure_lookup_table()
    par = list(range(len(bm.faces)))
    def find(i):
        while par[i] != i: par[i] = par[par[i]]; i = par[i]
        return i
    for e in bm.edges:
        if len(e.link_faces) != 2: continue
        f0, f1 = e.link_faces; ok = True
        for v in e.verts:
            u0 = [l[uvl].uv for l in f0.loops if l.vert == v][0]; u1 = [l[uvl].uv for l in f1.loops if l.vert == v][0]
            if (u0 - u1).length > 1e-5: ok = False
        if ok: par[find(f0.index)] = find(f1.index)
    isl = np.array([find(i) for i in range(len(bm.faces))]); bm.free(); return isl


def weights(o):
    n = len(o.data.vertices); names = {g.index: g.name for g in o.vertex_groups}; W = {}
    for v in o.data.vertices:
        for e in v.groups: W.setdefault(names[e.group], np.zeros(n, np.float32))[v.index] = e.weight
    return W


def write(o, BH, ntor=22, narm=8):
    """BH: bone name -> (head, tail) in the mesh's space. Returns how many islands went to the torso and each sleeve."""
    me = o.data; co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    isl = islands(o); W = weights(o); zero = np.zeros(len(co), np.float32)
    tot = sum(W.values()) if W else zero + 1
    arm = {s: W.get(f'upperarm_{s}', zero) + W.get(f'lowerarm_{s}', zero) for s in 'lr'}
    fv = [list(p.vertices) for p in me.polygons]; vs_isl = {}
    for f, i in enumerate(isl): vs_isl.setdefault(i, set()).update(fv[f])
    which = {}
    for i, vs in vs_isl.items():
        vs = np.array(sorted(vs)); which[i] = 't'
        for side in 'lr':
            if arm[side][vs].sum() / max(tot[vs].sum(), 1e-6) > .5: which[i] = side
    tv = np.zeros(len(co), bool)
    for i, vs in vs_isl.items():
        if which[i] == 't': tv[list(vs)] = True
    zc = float(BH['spine_03'][0][2]); band = tv & (np.abs(co[:, 2] - zc) < .05)
    if band.sum() < 20: band = tv
    ys = co[band, 1]; cy = float(ys.min() + ys.max()) / 2; b = float(ys.max() - ys.min()) / 2
    a = float(np.percentile(np.abs(co[band, 0]), 98))
    SYS = {'t': (np.arctan2(co[:, 0] / a, -(co[:, 1] - cy) / b) / (2 * math.pi) * ntor, ntor)}
    for side in 'lr':
        h, t = np.array(BH[f'upperarm_{side}'][0]), np.array(BH[f'upperarm_{side}'][1]); ax = (t - h) / np.linalg.norm(t - h)
        ref = np.cross(ax, [0, 0, 1.0]); ref /= np.linalg.norm(ref); ref2 = np.cross(ax, ref); rel = co - h
        SYS[side] = (np.arctan2(rel @ ref2, rel @ ref) / (2 * math.pi) * narm, narm)
    val = np.zeros(len(me.loops), np.float32)
    for f, p in enumerate(me.polygons):
        sv, n = SYS[which[isl[f]]]; c = np.array([sv[v] for v in p.vertices])
        if c.max() - c.min() > n / 2: c = np.where(c < (c.max() + c.min()) / 2, c + n, c)
        val[list(p.loop_indices)] = c
    if 'pstripe' in me.attributes: me.attributes.remove(me.attributes['pstripe'])
    at = me.attributes.new('pstripe', 'FLOAT', 'CORNER'); at.data.foreach_set('value', val)
    return {k: sum(1 for w in which.values() if w == k) for k in 'tlr'}, dict(half_w=round(a, 3), half_d=round(b, 3), cy=round(cy, 3))
