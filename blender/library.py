"""Round 6 amendment (2026-12-16 ~22:10): clothes come only from existing free garments, MPFB's system clothes and the
MakeHuman community asset packs (README: credits). MPFB fits each garment to this body; here only its material
changes: colour, stripes, checks, dots and prints. No garment geometry is written, tailored or reshaped. Faces of an
inner garment that lie hidden under (or poke out through) the garment worn over it are deleted, as MPFB deletes the
skin under clothes.

A look's `wear` is a list of garments, worn from the inside out:
  dict(asset='elvs_male_trouser', role='bottom', paint=dict(main=('#1e1e21', 'flat')))
roles: 'top', 'over' (a jacket worn over the top), 'bottom', 'suit' (one mesh: top and bottom, sometimes shirt and tie).
paint keys, each (hex colour, shade[, roughness]), shade 'flat' (colour, the bake adds the shading), 'lum' (colour
times the garment texture's own light and dark, normalised and clamped, which keeps knit and pleats) or 'denim' (flat
with a clean indigo twill, for garments whose own denim texture is faded or worn):
  main     the garment
  legs     the islands that follow the legs (a suit's trousers)
  light    the light islands of a dark garment (a suit's shirt)
  accent   the small, saturated islands (a suit's tie)
  sleeves  the faces that follow the arms (contrast sleeves)
  vest     the torso of a top outside a V at the neck, the rest staying `main` (a vest over a shirt)
pattern=True puts the look's top stripes, dots, checks or print on the `main` faces.

rider.py sets W (namespace): add, D, hum, BH, SH, GAR, log, hexlin, vgw, point_attr, s3z, nkz."""
import os, math
import bpy, bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

W = None
ARMS = [f'{b}_{s}' for b in ('upperarm', 'lowerarm', 'hand') for s in ('l', 'r')]
LEGS = [f'{b}_{s}' for b in ('thigh', 'calf', 'foot', 'ball') for s in ('l', 'r')]
BUDGET = dict(suit=5200, top=2800, over=2800, bottom=2400)
NAME = dict(over='jacket', bottom='trousers', suit='suit')


def mhclo_info(path):
    """the material file and z_depth named in a .mhclo"""
    mat, z = None, 50
    for ln in open(path, errors='ignore'):
        t = ln.split()
        if len(t) >= 2 and t[0] == 'material': mat = os.path.join(os.path.dirname(path), t[1])
        if len(t) >= 2 and t[0] == 'z_depth': z = int(float(t[1]))
    if not mat or not os.path.exists(mat):
        mats = [f for f in os.listdir(os.path.dirname(path)) if f.endswith('.mhmat')]
        mat = os.path.join(os.path.dirname(path), mats[0]) if mats else None
    return mat, z


def mat_tex(mhmat, key):
    if not mhmat: return None
    for ln in open(mhmat, errors='ignore'):
        t = ln.split()
        if len(t) >= 2 and t[0] == key:
            p = os.path.join(os.path.dirname(mhmat), t[1])
            return p if os.path.exists(p) else None


def pixels(path):
    im = bpy.data.images.load(path); w, h = im.size; a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a)
    bpy.data.images.remove(im); return a.reshape(h, w, 4)


def srgb2lin(a): return np.where(a <= .04045, a / 12.92, ((a + .055) / 1.055) ** 2.4)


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


def face_attr(o, name, vals, typ='FLOAT_COLOR'):
    at = o.data.attributes.get(name) or o.data.attributes.new(name, typ, 'FACE')
    at.data.foreach_set('color' if typ == 'FLOAT_COLOR' else 'value', np.asarray(vals, np.float32 if typ != 'INT' else np.int32).ravel())


def weights(o, names):
    w = np.zeros(len(o.data.vertices))
    for n in names:
        if o.vertex_groups.get(n): w += W.vgw(o, n)
    return w


def even_stripes(o, P, guess):
    """the stripe coordinate grows at one rate along the cloth, up the body or up the sleeve. (The height alone gave
    broad swirls on the tops of the shoulders and the collar, where the cloth lies flat: mrt18, 2026-12-17.) Least
    squares over the mesh's edges against the way up along the cloth, held weakly to the height"""
    me = o.data; n = len(P); E = np.array([e.vertices[:] for e in me.edges]); N = np.array([v.normal[:] for v in me.vertices]); up = np.tile([0, 0, 1.0], (n, 1))
    for s in ('l', 'r'):
        wa = weights(o, [f'upperarm_{s}']); wl = weights(o, [f'lowerarm_{s}', f'hand_{s}']); BH = W.BH
        sh_, el, wr = (np.array(BH[f'{b}_{s}'][0]) for b in ('upperarm', 'lowerarm', 'hand')); t = np.clip((wa + wl) * 1.6 - .3, 0, 1)[:, None]
        ax = ((sh_ - el) / np.linalg.norm(sh_ - el)) * wa[:, None] + ((el - wr) / np.linalg.norm(el - wr)) * wl[:, None]
        up = up * (1 - t) + ax / np.maximum(np.linalg.norm(ax, axis=1), 1e-6)[:, None] * t
    tan = up - (up * N).sum(1)[:, None] * N; ln = np.linalg.norm(tan, axis=1); tan /= np.maximum(ln, 1e-6)[:, None]
    i, j = E.T; w_ = np.clip(np.minimum(ln[i], ln[j]), .05, 1); d = P[j] - P[i]; want = ((tan[i] + tan[j]) / 2 * d).sum(1); eps = 2e-3
    A = lambda x: np.bincount(j, w_ * (x[j] - x[i]), n) - np.bincount(i, w_ * (x[j] - x[i]), n) + eps * x
    b = np.bincount(j, w_ * want, n) - np.bincount(i, w_ * want, n) + eps * guess
    x = guess.copy(); r = b - A(x); p = r.copy(); rs = r @ r
    for _ in range(4000):
        q = A(p); a = rs / max(p @ q, 1e-30); x += a * p; r -= a * q; rn = r @ r
        if rn < 1e-14: break
        p = r + rn / rs * p; rs = rn
    W.log('library even stripes', o.name, 'moved up to', round(float(np.abs(x - guess).max()), 3), 'left', f'{rn:.1e}')
    return x


def pattern_coords(o):
    """stripes run round the torso and round the sleeves; (pu, pv) spread the cloth flat (as garments.top)"""
    me = o.data; P = np.array([v.co[:] for v in me.vertices]); BH = W.BH
    stripe = P[:, 2].copy(); pu = np.arctan2(P[:, 0], -(P[:, 1] - BH['spine_02'][0].y)) * .15; pv = P[:, 2].copy()
    for s in ('l', 'r'):
        sh_ = np.array(BH[f'upperarm_{s}'][0]); el = np.array(BH[f'lowerarm_{s}'][0]); wr = np.array(BH[f'hand_{s}'][0])
        wa = weights(o, [f'upperarm_{s}']); wl = weights(o, [f'lowerarm_{s}', f'hand_{s}'])
        ua = (el - sh_) / np.linalg.norm(el - sh_); la = (wr - el) / np.linalg.norm(wr - el)
        su = sh_[2] - (P - sh_) @ ua; sl_ = sh_[2] - np.linalg.norm(el - sh_) - (P - el) @ la
        # (blended by the two weights, and the cuff counted with the forearm: switched at the elbow, the stripes jumped
        # there and read as a tear, and they swirled round the cuff, mrt18 2026-12-17)
        t = np.clip((wa + wl) * 1.6 - .3, 0, 1); armc = (su * wa + sl_ * wl) / np.maximum(wa + wl, 1e-6)
        stripe = stripe * (1 - t) + armc * t
        ref = np.cross(ua, [0, 0, 1.0]); ref /= np.linalg.norm(ref); ref2 = np.cross(ua, ref)
        rel = P - sh_; ang = np.arctan2(rel @ ref2, rel @ ref) * .045
        pu = pu * (1 - t) + (ang + (5 if s == 'l' else 7)) * t; pv = pv * (1 - t) + armc * t
    stripe = even_stripes(o, P, stripe)
    W.point_attr(o, 'pstripe', stripe); W.point_attr(o, 'pu', pu); W.point_attr(o, 'pv', pv)


def paint(o, g, top_spec):
    """per face: colour, roughness, part (4 top cloth, 5 trousers, 0 not dyed), pattern on/off, shade source"""
    me = o.data; nf = len(me.polygons); pt = g['paint']; role = g['role']
    isl = islands(o)
    arm = weights(o, ARMS); leg = weights(o, LEGS); tot = weights(o, [vg.name for vg in o.vertex_groups])
    fv = [list(p.vertices) for p in me.polygons]
    farm = np.array([arm[v].mean() / max(tot[v].mean(), 1e-6) for v in fv]); fleg = np.array([leg[v].mean() / max(tot[v].mean(), 1e-6) for v in fv])
    area = np.array([p.area for p in me.polygons]); cen = np.array([p.center[:] for p in me.polygons])
    dif = o.get('diffuse'); col = np.full((nf, 3), .5, np.float32); lumf = np.full(nf, .5, np.float32)
    if dif:
        tex = srgb2lin(pixels(dif)[..., :3]); h, w = tex.shape[:2]
        uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers['src'].data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
        x = np.clip((uv[:, 0] % 1) * (w - 1), 0, w - 1).astype(int); y = np.clip((uv[:, 1] % 1) * (h - 1), 0, h - 1).astype(int)
        lc = tex[y, x]; fl = np.repeat(np.arange(nf), [p.loop_total for p in me.polygons])
        col = np.zeros((nf, 3), np.float32); np.add.at(col, fl, lc); col /= np.bincount(fl, minlength=nf)[:, None]
        lumf = col @ np.array([.2126, .7152, .0722], np.float32)
    sat = (col.max(1) - col.min(1)) / np.maximum(col.max(1), 1e-4)
    cls = np.array(['main'] * nf, dtype=object)
    ids = np.unique(isl); A = area.sum()
    med = float(np.median(lumf))
    for i in ids:
        m = isl == i; a_ = area[m].sum() or 1e-9
        il = float((lumf[m] * area[m]).sum() / a_); is_ = float((sat[m] * area[m]).sum() / a_)
        if 'legs' in pt and (fleg[m] * area[m]).sum() / a_ > .5: cls[m] = 'legs'
        elif 'accent' in pt and is_ > .3 and a_ < .06 * A and il < .5: cls[m] = 'accent'
        elif 'light' in pt and il > max(.25, 3 * med): cls[m] = 'light'
    # pieces named by where they lie on the garment's own texture sheet (a tie on the shirt's island, the shirt under a
    # jacket): pick=[(class, (u0, v0, u1, v1), darkest only)]
    if g.get('pick'):
        cu = np.zeros((nf, 2)); np.add.at(cu, fl, uv); cu /= np.bincount(fl, minlength=nf)[:, None]
        for k_, (u0, v0, u1, v1), lum_ in g['pick']:
            m = (cu[:, 0] > u0) & (cu[:, 0] < u1) & (cu[:, 1] > v0) & (cu[:, 1] < v1) & (lumf < lum_); cls[m] = k_
            W.log('library picked', k_, int(m.sum()))
    if 'sleeves' in pt:
        # whole UV islands, so the colour change follows the garment's own seams; per face only when the sleeves are
        # cut in one piece with the body (no island is mostly arm)
        sl = [i for i in ids if (cls[isl == i] == 'main').all() and (farm[isl == i] * area[isl == i]).sum() / (area[isl == i].sum() or 1e-9) > .5]
        if sl: cls[np.isin(isl, sl)] = 'sleeves'
        else: cls[(cls == 'main') & (farm > .5)] = 'sleeves'
    if 'vest' in pt:
        # the vest is the torso outside a V from the neck to the chest: the shirt shows in the V and on the arms
        nk = W.BH['neck_01'][0]; zv = W.s3z - .02
        inv = (cen[:, 1] < nk.y) & (cen[:, 2] > zv) & (np.abs(cen[:, 0]) < .02 + (cen[:, 2] - zv) * .45)
        cls[(cls == 'main') & (farm < .35) & ~inv] = 'vest'
    part_main = 5 if role == 'bottom' else 4
    PART = dict(main=part_main, sleeves=part_main, legs=5, light=0, accent=0, vest=4)
    if 'vest' in pt: PART['main'] = PART['sleeves'] = 0
    pc = np.zeros((nf, 4), np.float32); pa = np.zeros((nf, 4), np.float32); pp = np.zeros(nf, np.int32)
    ps = np.zeros((nf, 4), np.float32); son = np.zeros(nf, np.float32)
    for k in set(cls):
        m = cls == k; spec = pt.get(k, pt['main'])
        hexc, mode = spec[0], spec[1] if len(spec) > 1 else 'flat'; rough = spec[2] if len(spec) > 2 else .84
        pc[m] = W.hexlin(hexc) + [1]; pa[m] = (1, rough, 0, 1); pp[m] = PART[k]
        kl = 1 / max(1e-3, float(np.median(lumf[m]))) if mode == 'lum' else 0
        ps[m] = (kl, 1 if mode == 'denim' else 0, 0, 1)
        if k == 'main' and g.get('pattern'): son[m] = 1
    face_attr(o, 'pcol', pc); face_attr(o, 'parm', pa); face_attr(o, 'ppart', pp, 'INT'); face_attr(o, 'pshade', ps)
    face_attr(o, 'pstripe_on', son, 'FLOAT')
    if g.get('pattern'): pattern_coords(o)
    W.log('library paint', o.name, {k: int((cls == k).sum()) for k in set(cls)})
    if role == 'suit' and (cls == 'legs').any() and (cls != 'legs').any():
        # (2026-12-17, mrt2's skirt showed through the back of her jacket in every step) a suit is one mesh, so the
        # top and bottom trim between garments never sees its skirt under its jacket. The trousers or skirt lose the
        # faces the jacket lies over (out within 8 cm) or that come out through it (the jacket inside within 3 cm),
        # looking out from the body's axis; not under a sleeve, as the hands hang by the thighs
        cy = W.BH['spine_02'][0].y; jac = np.nonzero((cls != 'legs') & (farm < .5))[0]
        jt = BVHTree.FromPolygons([v.co.copy() for v in me.vertices], [fv[i] for i in jac])
        # cut only 3 cm and more above the jacket's hem (cut at the hem, the faces left notches in it: mrt0's tee)
        P_ = np.array([v.co[:] for v in me.vertices]); jv = np.unique(np.concatenate([fv[i] for i in jac]))
        bins = ((np.arctan2(P_[jv, 0], P_[jv, 1] - cy) + math.pi) / (2 * math.pi) * 72).astype(int) % 72
        lo = np.full(72, np.inf); np.minimum.at(lo, bins, P_[jv, 2])
        while not np.isfinite(lo).all(): lo = np.where(np.isfinite(lo), lo, np.minimum(np.roll(lo, 1), np.roll(lo, -1)))
        hem = lambda c: lo[int((math.atan2(c[0], c[1] - cy) + math.pi) / (2 * math.pi) * 72) % 72]
        # the skirt's or trousers' waist above the hem goes 4 mm inside the jacket (no more than 2.5 cm in), hidden,
        # as for a top over a bottom: a big face that pokes through just above the hem is not cut out but tucked in
        lv = np.setdiff1d(np.unique(np.concatenate([fv[i] for i in np.nonzero(cls == 'legs')[0]])), jv); moved = 0
        for vi in lv:
            v = me.vertices[int(vi)]; c = v.co.copy()
            if c.z < hem(c) + .002: continue
            r = Vector((c.x, c.y - cy, 0))
            if r.length < 1e-4: continue
            r.normalize()
            hit = jt.ray_cast(c + r * .004, -r, .03)
            if hit[0] is None:
                hit = jt.ray_cast(c, r, .004)
                if hit[0] is None: continue
            to = hit[0] - r * .004
            if (to - c).length < .025: v.co = to; moved += 1
        cen = np.array([p.center[:] for p in me.polygons])
        gone = []
        for i in np.nonzero(cls == 'legs')[0]:
            c = Vector(cen[i]); r = Vector((c.x, c.y - cy, 0))
            if c.z < hem(c) + .03: continue
            if r.length < 1e-4: continue
            r.normalize()
            if jt.ray_cast(c, r, .08)[0] is not None or jt.ray_cast(c + r * .03, -r, .03)[0] is not None: gone.append(i)
        if gone:
            bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
            bmesh.ops.delete(bm, geom=[bm.faces[i] for i in gone], context='FACES')
            bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
            bm.to_mesh(me); bm.free()
        W.log('library suit', o.name, 'skirt or trousers under the jacket', len(gone), 'of', int((cls == 'legs').sum()), 'tucked in', moved)


def hide_under(inner, outer):
    """delete the faces of an inner garment wherever the outer one is worn over them: looking out from the body's
    axis through the face, the outer garment lies within 6 cm beyond it (covered) or within 3 cm short of it (the
    inner one pokes out through it, as a waistband through a tee's hem)"""
    dg = bpy.context.evaluated_depsgraph_get(); ob = BVHTree.FromObject(outer, dg)
    # (not under a sleeve: the hands hang by the thighs, and the trousers there are in sight)
    aw = weights(outer, ARMS); tw = weights(outer, [vg.name for vg in outer.vertex_groups])
    oarm = np.array([aw[list(p.vertices)].mean() / max(tw[list(p.vertices)].mean(), 1e-6) for p in outer.data.polygons])
    cy = W.BH['spine_02'][0].y
    bm = bmesh.new(); bm.from_mesh(inner.data); bm.faces.ensure_lookup_table(); gone = []
    lo = min(v.co.z for v in outer.data.vertices); hi = max(v.co.z for v in outer.data.vertices)
    for f in bm.faces:
        c = f.calc_center_median()
        if not (lo < c.z < hi): continue
        r = Vector((c.x, c.y - cy, 0))
        if r.length < 1e-4: continue
        r.normalize()
        h = ob.ray_cast(c, r, .06)
        if h[0] is not None and oarm[h[2]] < .3: gone.append(f); continue
        h = ob.ray_cast(c, -r, .03)
        if h[0] is not None and oarm[h[2]] < .3: gone.append(f)
    if gone:
        bmesh.ops.delete(bm, geom=gone, context='FACES')
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bm.to_mesh(inner.data); bm.free(); W.log('library hidden under', outer.name, inner.name, len(gone))


def _azim(P):
    return np.arctan2(P[:, 0], P[:, 1] - W.BH['spine_02'][0].y)


def edge_loop(o, lowest, dense=False):
    """the garment's hem (lowest=True: a top's lower edge) or waistband (a bottom's upper edge) all round the body, as
    a function of azimuth about the spine: the open boundary loop of the mesh that goes round the body (not a cuff,
    collar piece, button or pocket) and lies lowest / highest, its lowest / highest vertex per 5 degrees. (Not the
    lowest torso vertex: the hands hang by the hips and lend the sides of a top their arm weights.)
    dense: points along the loop's edges too"""
    bm = bmesh.new(); bm.from_mesh(o.data); bm.verts.ensure_lookup_table()
    P = np.array([v.co[:] for v in bm.verts]); th = _azim(P)
    par = {}
    def find(i):
        while par.setdefault(i, i) != i: par[i] = par[par[i]]; i = par[i]
        return i
    E_ = [(e.verts[0].index, e.verts[1].index) for e in bm.edges if e.is_boundary]
    for a, b in E_: par[find(a)] = find(b)
    loops = {}
    for i in list(par): loops.setdefault(find(i), []).append(i)
    bm.free(); best = None
    for vs in loops.values():
        vs = np.array(vs); cover = len(np.unique(((th[vs] + math.pi) / (2 * math.pi) * 36).astype(int) % 36)) / 36
        if cover < .75: continue
        z = P[vs, 2].mean()
        if best is None or (z < best[0] if lowest else z > best[0]): best = (z, vs)
    if best is not None and dense:
        # (an open jacket's hem runs on up its front and round the neck: where the hem had no vertex in a 5 degree step,
        # the neck's was taken for it, and the trousers' belt stood through lib26's top)
        on = set(best[1].tolist()); Q = np.array([P[a] * (1 - f) + P[b] * f for a, b in E_ if a in on for f in np.arange(12) / 12])
        return Q, _azim(Q)
    if best is not None: return P[best[1]], th[best[1]]
    # no open loop round the body (a closed waistband): per 5 degrees the lowest / highest vertex off the sleeves
    aw = weights(o, ARMS); tw = weights(o, [vg.name for vg in o.vertex_groups]); ok = aw / np.maximum(tw, 1e-6) < .3
    b = ((th + math.pi) / (2 * math.pi) * 72).astype(int) % 72; sel = []
    for i in range(72):
        m = np.where(ok & (b == i))[0]
        if len(m): sel.append(m[np.argmin(P[m, 2])] if lowest else m[np.argmax(P[m, 2])])
    W.log('library layers: no hem/waist loop round the body on', o.name, '(per-azimuth extremes)')
    return P[sel], th[sel]


def edge_line(o, lowest, nb=72):
    P, th = edge_loop(o, lowest, dense=True)
    b = ((th + math.pi) / (2 * math.pi) * nb).astype(int) % nb; z = np.full(nb, np.nan)
    for i in range(nb):
        m = b == i
        if m.any(): z[i] = P[m, 2].min() if lowest else P[m, 2].max()
    ok = ~np.isnan(z); c = (np.arange(nb) + .5) / nb * 2 * math.pi - math.pi
    cs = np.concatenate([c[ok] - 2 * math.pi, c[ok], c[ok] + 2 * math.pi]); zs = np.tile(z[ok], 3)
    return lambda t: np.interp(t, cs, zs)


def trim_layers(top, bottom, tucked, band=.02):
    """David 2026-12-17 ("a lot of clothes are ripped"): a top and a bottom worn together overlap round the waist,
    and where the hidden one lies outside the other (and as the hips move in the walk) it showed through in torn
    patches. Only one of them may exist where they overlap. Untucked, the bottom loses every face more than `band`
    above the top's hem, wherever the top is there over it; tucked, the top is cut straight along the waistband's
    plane, 1.5 cm inside it, and loses what lies below (so a top that blouses over the waistband ends in a clean line,
    not the teeth of whole faces). Deleting and cutting away hidden faces only, as MPFB does with the skin under
    clothes, and untucked, the bottom's hidden waist is set just inside the top: nothing seen is reshaped."""
    inner, outer = (top, bottom) if tucked else (bottom, top)
    dg = bpy.context.evaluated_depsgraph_get(); ob = BVHTree.FromObject(outer, dg); cy = W.BH['spine_02'][0].y
    bm = bmesh.new(); bm.from_mesh(inner.data); gone = []
    if tucked:
        Q, _ = edge_loop(outer, lowest=False); A = np.c_[np.ones(len(Q)), Q[:, 0], Q[:, 1]]
        k = np.linalg.lstsq(A, Q[:, 2], rcond=None)[0]; n = Vector((-k[1], -k[2], 1)).normalized()
        co = Vector((0, 0, k[0] - .015 / n.z))
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=co, plane_no=n)
        hidden = lambda c: (c - co).dot(n) < 0
        desc = f'waist plane z {k[0]:.3f} tilt {k[1]:.3f},{k[2]:.3f}'
    else:
        edge = edge_line(outer, lowest=True)
        hidden = lambda c: c.z > float(edge(math.atan2(c.x, c.y - cy))) + band
        desc = 'hem z ' + str([round(float(edge(t)), 3) for t in np.linspace(-math.pi, math.pi, 8, endpoint=False)])
    bm.faces.ensure_lookup_table(); bm.verts.ensure_lookup_table()
    dl = bm.verts.layers.deform.active; arm_ids = {inner.vertex_groups[nm].index for nm in ARMS if inner.vertex_groups.get(nm)}
    def armf(v):
        if dl is None: return 0.0
        d = v[dl]; t = sum(d.values()) or 1e-6
        return sum(w for g, w in d.items() if g in arm_ids) / t
    cand = 0
    for f in bm.faces:
        c = f.calc_center_median()
        if not hidden(c): continue
        cand += 1
        if np.mean([armf(v) for v in f.verts]) > .5: continue        # a tucked top keeps its sleeves
        r = Vector((c.x, c.y - cy, 0))
        if r.length < 1e-4: gone.append(f); continue
        r.normalize()
        # under the outer garment (it lies outside within 8 cm, or inside within 6 cm: the hidden one pokes out)
        if ob.ray_cast(c, r, .08)[0] is not None or ob.ray_cast(c, -r, .06)[0] is not None: gone.append(f)
    cut = {v for f in gone for v in f.verts}
    if gone:
        bmesh.ops.delete(bm, geom=gone, context='FACES')
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    tucked_in = closed = 0; widest = 0.0; why = dict(met=0, miss=0, far=0); lv = []
    if not tucked:
        # (2026-12-17, the knit sweaters on mrt21 and lib35 walked with the trousers' waistband showing through the
        # hem in steps) whole faces left a staircase up to a face's height above the line, and a waistband wider
        # than the hem came out over it. The faces cut across keep their lower part only: their corners above the
        # line come down onto it. Then what is left of the bottom where the top is over it goes 4 mm inside the top
        # (no more than 2.5 cm in). Both only under the top, hidden: nothing seen is reshaped.
        lim = lambda c: float(edge(math.atan2(c.x, c.y - cy))) + band
        for v in [v for v in bm.verts if v in cut and v.is_valid and v.co.z > lim(v.co)]:
            if all(any(u.co.z <= lim(u.co) + 1e-5 for u in f.verts) for f in v.link_faces): v.co.z = lim(v.co)
        # (2026-12-17, a line of skin round the waist of lib27 and mrt3 in close-ups) where the bottom does not reach
        # `band` past the top's hem (2 cm: posed on the station rig, the top rides up off the hips, and 8 mm opened a
        # line of skin on lib27), its top 5 cm are drawn up by what is missing, per 5 degrees round the body, waistband,
        # fold and belt loops together (lib27's trousers have no open edge at the waist to move). Not where the two
        # stand more than 5 cm apart: a top meant to show the midriff (mrt7's tied shirt) keeps it
        V = [v for v in bm.verts if v.is_valid]; P_ = np.array([v.co[:] for v in V]); th_ = _azim(P_)
        # (the top per 5 degrees from points along the edges: a waist of 30 vertices leaves bins with only a leg in them)
        S_ = np.array([(e.verts[0].co * (1 - f_) + e.verts[1].co * f_)[:] for e in bm.edges if e.is_valid
                       for f_ in np.arange(16) / 16]).reshape(-1, 3)   # (a 25 degree waist edge skipped bins at 4)
        b_ = ((_azim(S_) + math.pi) / (2 * math.pi) * 72).astype(int) % 72
        topb = np.full(72, np.nan); np.fmax.at(topb, b_, S_[:, 2])
        c_ = (np.arange(72) + .5) / 72 * 2 * math.pi - math.pi; hem_ = np.array([float(edge(t)) for t in c_]); ok_ = ~np.isnan(topb)
        widest = float(np.max((hem_ - topb)[ok_])) if ok_.any() else 0.0; up = set()
        if ok_.any():
            k_ = int(np.nanargmax(np.where(ok_, hem_ - topb, np.nan)))
            W.log('library layers widest at az', round(math.degrees(c_[k_])), 'hem', round(float(hem_[k_]), 3), 'bottom top', round(float(topb[k_]), 3))
        if ok_.any() and widest < float(outer.get('reach', .05)):
            wrap = lambda c, y: (np.concatenate([c - 2 * math.pi, c, c + 2 * math.pi]), np.tile(y, 3))
            cs_, tz_ = wrap(c_[ok_], topb[ok_])
            need = np.clip(hem_ + band - np.interp(c_, cs_, tz_), 0, None)
            need = np.maximum.reduce([np.roll(need, 1), need, np.roll(need, -1)])
            cn_, nz_ = wrap(c_, need)
            for v, t_ in zip(V, th_):
                d = float(np.interp(t_, cn_, nz_))
                if d < 5e-4: why['met'] += 1; continue
                s = (v.co.z - (float(np.interp(t_, cs_, tz_)) - .05)) / .05
                if s <= 0: continue
                s = min(s, 1.0); v.co.z += d * s * s * (3 - 2 * s); up.add(v); closed += 1
        for v in bm.verts:
            # (only above the hem: moved below it, the waistband in sight opened a gap under a short tank top)
            if v.co.z < lim(v.co) - band + .002: continue
            r = Vector((v.co.x, v.co.y - cy, 0))
            if r.length < 1e-4: continue
            r.normalize()
            hit = ob.ray_cast(v.co + r * .004, -r, .03)
            if hit[0] is None:
                hit = ob.ray_cast(v.co, r, .004)
            if hit[0] is None and v in up:
                # drawn up under a top that hangs off a belly: the top is found from the body's axis out
                hit = ob.ray_cast(Vector((0, cy, v.co.z)), r, .4)
                if hit[0] is None: why['miss'] += 1
            if hit[0] is None: continue
            to = hit[0] - r * .004
            if (to - v.co).length < (.07 if v in up else .025): v.co = to; tucked_in += 1
            elif v in up: why['far'] += 1
    else:
        # (2026-12-17, a line of skin round the waist of mrt16 and mrt19 in close-ups) where a tucked top's lower edge
        # does not reach 1.5 cm under the waistband, it goes on `band` down past it, 4 mm inside the bottom. Only the edge round
        # the body (not a pocket), and not where the two stand more than 5 cm apart
        bm.verts.ensure_lookup_table(); bm.verts.index_update(); par = {}
        def find(i):
            while par.setdefault(i, i) != i: par[i] = par[par[i]]; i = par[i]
            return i
        for e in bm.edges:
            if e.is_boundary: par[find(e.verts[0].index)] = find(e.verts[1].index)
        groups = {}
        for i in list(par): groups.setdefault(find(i), []).append(i)
        loop = None
        for vs in groups.values():
            P_ = np.array([bm.verts[i].co[:] for i in vs]); th_ = _azim(P_)
            if len(np.unique(((th_ + math.pi) / (2 * math.pi) * 36).astype(int) % 36)) / 36 < .75: continue
            z_ = P_[:, 2].mean()
            if loop is None or z_ < loop[0]: loop = (z_, vs)
        meet = edge_line(outer, lowest=False); az = lambda c: math.atan2(c.x, c.y - cy)
        lv = [bm.verts[i] for i in loop[1]] if loop else []
        gap = [v.co.z - float(meet(az(v.co))) for v in lv]
        widest = max(gap) if gap else 0.0
        if lv and widest < .05:
            for v, g_ in zip(lv, gap):
                if g_ <= -.015: why['met'] += 1; continue
                z = float(meet(az(v.co))) - band   # (6 mm left specks of skin at mrt16's waist in the stride)
                r = Vector((v.co.x, v.co.y - cy, 0))
                if r.length < 1e-4: continue
                r.normalize(); hit = ob.ray_cast(Vector((0, cy, z)), r, .4)
                if hit[0] is None: why['miss'] += 1; continue
                to = hit[0] - r * .004
                if (to - v.co).length < .07: v.co = to; closed += 1
                else: why['far'] += 1
    bm.to_mesh(inner.data); bm.free()
    W.log('library layers', 'tucked' if tucked else 'untucked', outer.name, 'over', inner.name, len(gone), 'of', cand, desc,
          'under the hem', tucked_in, 'gap closed', closed, why, 'widest', round(widest, 3),
          'inner z', round(min(v.co.z for v in inner.data.vertices), 3), round(max(v.co.z for v in inner.data.vertices), 3))


# A shirt's breast pockets are a raised plate on its front; under the station's light, on a man, they read as breasts
# (David 2026-12-17). Vertices of the plates, per asset (the .mhclo order, as MPFB loads it)
POCKETS = {'elvs_male_shirt_untucked_bd1': (3245, 3308)}


def flat_pockets(o, asset):
    """lay the pocket plates back onto the shirt: the plate's rim goes onto the seam it was raised from, the rest is
    spread evenly between (the cloth there is the same cloth, without the box on it)"""
    me = o.data; P = np.array([v.co[:] for v in me.vertices]); a_, z_ = POCKETS[asset]
    bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table(); comp = np.full(len(bm.verts), -1); k = 0
    for v in bm.verts:
        if comp[v.index] >= 0: continue
        st = [v]; comp[v.index] = k
        while st:
            for e in st.pop().link_edges:
                for u in e.verts:
                    if comp[u.index] < 0: comp[u.index] = k; st.append(u)
        k += 1
    main = np.bincount(comp).argmax(); chest = W.BH['spine_03'][0].z; cy = W.BH['spine_02'][0].y; done = 0
    plate = {v for v in bm.verts if comp[v.index] == main and a_ <= v.index <= z_ and v.co.y < cy and abs(v.co.x) < .28 and abs(v.co.z - chest) < .28}
    rim = {}
    for v in plate:
        base = [e.other_vert(v) for e in v.link_edges if e.other_vert(v) not in plate]
        if base: rim[v] = min(base, key=lambda u: (u.co - v.co).length)
    for v, b in rim.items(): v.co = b.co; done += 1
    inner = [v for v in plate if v not in rim]
    for _ in range(200):
        for v in inner: v.co = sum((e.other_vert(v).co for e in v.link_edges), Vector()) / len(v.link_edges)
    bmesh.ops.remove_doubles(bm, verts=list(plate) + list(set(rim.values())), dist=1e-5)
    bm.to_mesh(me); bm.free(); W.log('library pockets laid flat on', o.name, 'plate', len(plate), 'rim', done)


def keep_part(o, only=None, drop_uv=None):
    """a garment out of a set: the top or the trousers of a suit whose two pieces are separate meshes (only), or a dress
    without the islands of its skirt (drop_uv, a box on the garment's own texture sheet). Whole pieces, never a cut"""
    me = o.data; nf = len(me.polygons); gone = np.zeros(nf, bool); fv = [list(p.vertices) for p in me.polygons]
    if only:
        leg = weights(o, LEGS + ['pelvis']); tot = weights(o, [vg.name for vg in o.vertex_groups]); par = list(range(len(me.vertices)))
        thigh = weights(o, LEGS)
        def find(i):
            while par[i] != i: par[i] = par[par[i]]; i = par[i]
            return i
        for q in fv:
            for v in q[1:]: par[find(q[0])] = find(v)
        root = np.array([find(q[0]) for q in fv])
        for r in np.unique(root):
            vs = np.unique(np.concatenate([fv[i] for i in np.nonzero(root == r)[0]])); legs = thigh[vs].sum() / max(tot[vs].sum(), 1e-6) > .4
            if legs == (only == 'top'): gone |= root == r
    if drop_uv:
        uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers['src'].data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
        lw = weights(o, LEGS) / np.maximum(weights(o, [vg.name for vg in o.vertex_groups]), 1e-6)
        x0, y0, x1, y1 = drop_uv; isl = islands(o); c = np.array([uv[list(p.loop_indices)].mean(0) for p in me.polygons])
        for i in np.unique(isl):
            m = isl == i; u, v = c[m].mean(0)
            if x0 < u < x1 and y0 < v < y1: gone |= m
            elif lw[np.unique(np.concatenate([fv[k] for k in np.nonzero(m)[0]]))].mean() > .4: gone |= m      # (its stripes down the legs)
    bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.faces[int(i)] for i in np.nonzero(gone)[0]], context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bm.to_mesh(me); bm.free(); W.log('library part of', o.name, only, drop_uv, 'faces left out', int(gone.sum()), 'of', nf)


def build(wear, top_spec):
    objs = []
    for g in wear:
        rel = f'clothes/{g["asset"]}/{g["asset"]}.mhclo'; path = f'{W.D}/{rel}'
        mhmat, zd = mhclo_info(path)
        o = W.add(rel, 'Clothes')
        # (wear.py finds the top by name: a suit with a jacket is named 'jacket' in its look, so badges land on it)
        name = g.get('name') or (NAME[g['role']] if g['role'] in ('over', 'bottom') else {'blouse': 'shirt'}.get(top_spec['kind'], top_spec['kind']))
        o.name = name; o['lib'] = g['asset']; o['src'] = path; o['zdepth'] = zd; o['budget'] = g.get('budget', BUDGET[g['role']]); o['reach'] = g.get('reach', .05)
        o['part'] = 5 if g['role'] == 'bottom' else 4
        me = o.data; me.uv_layers[0].name = 'src'
        for l in list(me.uv_layers)[1:]: me.uv_layers.remove(l)
        for key, akey in (('diffuseTexture', 'diffuse'), ('normalmapTexture', 'normal'), ('bumpmapTexture', 'bump')):
            p = mat_tex(mhmat, key)
            if p: o[akey] = p
        bpy.context.view_layer.update()
        if g['asset'] in POCKETS: flat_pockets(o, g['asset'])
        if g.get('only') or g.get('drop_uv'): keep_part(o, g.get('only'), g.get('drop_uv'))
        for p in me.polygons: p.use_smooth = True
        objs.append((g, o))
    bpy.context.view_layer.update()
    # a top and a bottom: the outfit says which is outside (tuck=True on the top: the bottom), not the z_depth
    tops = [t for t in objs if t[0]['role'] == 'top']; bots = [t for t in objs if t[0]['role'] == 'bottom']
    paired = set()
    if len(tops) == 1 and len(bots) == 1:
        trim_layers(tops[0][1], bots[0][1], bool(tops[0][0].get('tuck')), tops[0][0].get('band', .02)); paired = {id(tops[0][1]), id(bots[0][1])}
    # other layers (a jacket over a top): inner garments lose what the outer ones hide (lower z_depth inside)
    order = sorted(objs, key=lambda t: t[1]['zdepth'])
    for i, (g, o) in enumerate(order):
        for g2, o2 in order[i + 1:]:
            if o2['zdepth'] > o['zdepth'] and not (id(o) in paired and id(o2) in paired): hide_under(o, o2)
    for g, o in objs:
        paint(o, g, top_spec)
        if g.get('pattern') and top_spec.get('print'): o['print'] = top_spec['print']
        W.GAR.append(o)
    W.log('library garments', [(o.name, g['asset'], o['zdepth'], len(o.data.polygons)) for g, o in objs])
    return [o for g, o in objs]
