"""One fighter (or the referee) for the page: an MPFB2 human built from library assets only, rigged on MPFB's game_engine
skeleton trimmed to the 22 bones the page's ragdoll drives (+ root), face shape keys from MPFB's expression units, fists
and an A-pose applied as the rest pose, one 2048 atlas baked from the library textures, exported as a skinned GLB.
  ./blender.sh -P person.py -- who=haha [stop=lab|fit] [spp=..]
Stages: build (MPFB body, targets, rig, eyes/brows/lashes/teeth/tongue/hair/garments/shoes) -> face keys (units ->
deltas, carried onto every proxy through its .mhclo binding) -> hidden skin removed (MPFB delete groups + skin under the
cloth) -> A-pose and fists by linear blend skinning, applied as rest -> bones trimmed, weights merged, 4 per vertex ->
decimated to budget -> grounded and centred -> atlas UVs, bake (albedo+alpha, normal, AO) -> joined, final materials ->
build/<who>/<who>.blend and build/<who>/<who>.glb (pack.sh compresses it into public/models).
stop=lab renders the face keys on the full-resolution head and stops; stop=fit stops after the pose (a body sheet)."""
import os, sys, re, math, json
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import bpy, bmesh
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree
bpy.ops.wm.read_factory_settings(use_empty=True)
import mh
from mpfb.services.humanservice import HumanService
from mpfb.services.targetservice import TargetService
from mpfb.entities.objectproperties import HumanObjectProperties
from mpfb.entities.clothes.mhclo import Mhclo
from util import args, deselect, activate, tris, gpu
from looks import LOOKS, EXPR
import library as LIB
import stripes as STR
import studio as ST

A = args(); WHO = A.get('who', 'haha'); STOP = A.get('stop', '')
L = LOOKS[WHO]; KEYS = EXPR[WHO]
for role in ('top', 'bottom'):      # trials: top=<asset> bottom=<asset>
    if A.get(role): next(g for g in L['wear'] if g['role'] == role)['asset'] = A[role]
if A.get('shoe'): L['shoes']['asset'] = A['shoe']
OUT = f'{HERE}/build/{WHO}'; TEX = f'{OUT}/tex'; os.makedirs(TEX, exist_ok=True)
D = mh.DATA; TGT = mh.TGT
def log(*a): print('person', WHO, *a, flush=True)
def upd(): bpy.context.view_layer.update()
def lin1(c): return c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4
def hexlin(h): h = h.lstrip('#'); return [lin1(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4)]
def coords(o):
    a = np.empty(len(o.data.vertices) * 3, np.float32); o.data.vertices.foreach_get('co', a); return a.reshape(-1, 3)
def mixco(o):
    k = o.shape_key_add(name='tmpmix', from_mix=True); a = np.empty(len(k.data) * 3, np.float32); k.data.foreach_get('co', a)
    o.shape_key_remove(k); return a.reshape(-1, 3)
def vgw(o, name):
    w = np.zeros(len(o.data.vertices), np.float32); g = o.vertex_groups.get(name)
    if g is None: return w
    gi = g.index
    for v in o.data.vertices:
        for e in v.groups:
            if e.group == gi: w[v.index] = e.weight
    return w
def all_weights(o):
    """{group name: weights array}"""
    n = len(o.data.vertices); names = {g.index: g.name for g in o.vertex_groups}; W = {nm: np.zeros(n, np.float32) for nm in names.values()}
    for v in o.data.vertices:
        for e in v.groups: W[names[e.group]][v.index] = e.weight
    return W
def set_all_coords(o, fn):
    """apply fn(co array) to the mesh and every shape key"""
    me = o.data
    if me.shape_keys:
        for kb in me.shape_keys.key_blocks:
            a = np.empty(len(me.vertices) * 3, np.float32); kb.data.foreach_get('co', a)
            kb.data.foreach_set('co', fn(a.reshape(-1, 3)).astype(np.float32).ravel())
    a = coords(o); me.vertices.foreach_set('co', fn(a).astype(np.float32).ravel()); me.update()

# ---------------------------------------------------------------- body: macros, height, character targets
eth = L['eth']
hum = mh.human(gender=L['g'], years=L['age'], weight=L['w'], muscle=L['m'], height=.5, proportions=L['prop'],
               caucasian=eth[0], african=eth[1], asian=eth[2])
BODYV = vgw(hum, 'body') > 0
def body_height():
    co = mixco(hum)[BODYV]; return float(co[:, 2].max() - co[:, 2].min())
lo, hi = 0.0, 1.0
for it in range(14):
    hv = (lo + hi) / 2; HumanObjectProperties.set_value('height', hv, entity_reference=hum); TargetService.reapply_macro_details(hum)
    hh = body_height()
    if abs(hh - L['h']) < .002: break
    lo, hi = (hv, hi) if hh < L['h'] else (lo, hv)
log('height macro', round(hv, 3), 'height', round(hh, 3), 'target', L['h'])
for t, w in L['face']:
    TargetService.load_target(hum, f'{TGT}/{t}.target.gz', weight=w, name='x_' + t.split('/')[1])
hh = body_height(); log('height with character targets', round(hh, 3))
rig = HumanService.add_builtin_rig(hum, 'game_engine'); upd()
rig.name = WHO; rig.data.name = WHO
assert all(abs(x) < 1e-6 for x in rig.matrix_world.translation) and hum.matrix_world == Matrix.Identity(4)

# ---------------------------------------------------------------- library parts
P = {}
def part(name, rel, kind):
    path = f'{D}/{rel}'; folder = os.path.dirname(path)
    o = HumanService.add_mhclo_asset(path, hum, asset_type=kind, subdiv_levels=0, material_type='MAKESKIN'); o.name = name
    mats = sorted(f for f in os.listdir(folder) if f.endswith('.mhmat'))
    mhmat, z = LIB.mhclo_info(path)
    P[name] = dict(o=o, mhclo=path, mhmat=mhmat or (f'{folder}/{mats[0]}' if mats else None), kind=kind, z=z)
    me = o.data
    if me.uv_layers: me.uv_layers[0].name = 'src'
    for l in list(me.uv_layers)[1:]: me.uv_layers.remove(l)
    o['src'] = path
    return o
part('eyes', 'eyes/high-poly/high-poly.mhclo', 'Eyes')
part('brows', f'eyebrows/{L["brows"]}/{L["brows"]}.mhclo', 'Eyebrows')
part('lashes', f'eyelashes/{L["lashes"]}/{L["lashes"]}.mhclo', 'Eyelashes')
part('teeth', 'teeth/teeth_base/teeth_base.mhclo', 'Teeth')
part('tongue', 'tongue/tongue01/tongue01.mhclo', 'Tongue')
if L['hair']: part('hair', f'hair/{L["hair"][0]}/{L["hair"][0]}.mhclo', 'Hair')
GAR = []
for g in L['wear']:
    o = part(g['role'], f'clothes/{g["asset"]}/{g["asset"]}.mhclo', 'Clothes'); o['lib'] = g['asset']; GAR.append(o)
part('shoes', f'clothes/{L["shoes"]["asset"]}/{L["shoes"]["asset"]}.mhclo', 'Clothes'); P['shoes']['o']['lib'] = L['shoes']['asset']
hum.data.uv_layers[0].name = 'src'
for l in list(hum.data.uv_layers)[1:]: hum.data.uv_layers.remove(l)
upd()
log('parts', {k: (len(d['o'].data.vertices), tris(d['o'])) for k, d in P.items()})

# ---------------------------------------------------------------- face keys from MPFB's expression units
UNITS = f'{TGT}/expression/units/' + ['caucasian', 'african', 'asian'][int(np.argmax(eth))]
units = {}
for spec in KEYS.values():
    for u in spec:
        if u.startswith('_') or u in units: continue
        kb = TargetService.load_target(hum, f'{UNITS}/{u}.target.gz', weight=0, name='u_' + u); kb.slider_max = 3; units[u] = kb
def set_units(spec):
    for u, kb in units.items(): kb.value = spec.get(u, 0.0)
set_units({}); neutral = mixco(hum); ECO = {}
for e, spec in KEYS.items():
    set_units(spec); d = mixco(hum) - neutral
    if spec.get('_side'):
        # one-sided: the side named keeps the whole move, the other side a tenth, blended over the middle of the face
        x = neutral[:, 0] * spec['_side']; t = np.clip((x + .02) / .05, 0, 1); d = d * (.1 + .9 * (t * t * (3 - 2 * t)))[:, None]
    ECO[e] = d
set_units({})
for kb in list(hum.data.shape_keys.key_blocks):
    if kb.name.startswith('u_'): hum.shape_key_remove(kb)
activate(hum); bpy.ops.object.shape_key_remove(all=True, apply_mix=True)
def add_keys(o, deltas):
    co = coords(o); o.shape_key_add(name='Basis', from_mix=False)
    for e, dl in deltas.items():
        kb = o.shape_key_add(name=e, from_mix=False); kb.data.foreach_set('co', (co + dl).astype(np.float32).ravel())
        kb.slider_max = 1.0; kb.value = 0.0   # Blender 5 adds keys at 1.0; bakes and BVHs must see the rest face
BIND = {}
for k, d in P.items():
    m = Mhclo(); m.load(d['mhclo']); n = len(d['o'].data.vertices); assert len(m.verts) == n, (k, len(m.verts), n)
    idx = np.array([m.verts[i]['verts'] for i in range(n)]); w = np.array([m.verts[i]['weights'] for i in range(n)], np.float32)
    dl = {e: (ECO[e][idx] * w[..., None]).sum(1) for e in KEYS}
    if max(float(np.abs(v).max()) for v in dl.values()) > 2e-4: add_keys(d['o'], dl); BIND[k] = True
add_keys(hum, ECO)
log('face keys', list(KEYS), 'carried onto', list(BIND), 'max move cm', {e: round(float(np.linalg.norm(v, axis=1).max()) * 100, 2) for e, v in ECO.items()})
RW = rig.matrix_world
BH = {b.name: (RW @ b.head_local, RW @ b.tail_local) for b in rig.data.bones}

# ---------------------------------------------------------------- softer joints: the body's weights blended over a few more
# edge rings round the shoulders, elbows and knees (the page bends them to 140 degrees: a hard weight edge balloons the
# back of the elbow), then every garment, the shoes and the hair take their weights from the body through their .mhclo
# binding, as MPFB does, so cloth and skin move as one
BONES = [b.name for b in rig.data.bones]
def set_weights(o, M, names):
    for nm in names:
        g = o.vertex_groups.get(nm)
        if g is not None: o.vertex_groups.remove(g)
    for j, nm in enumerate(names):
        w = M[:, j]
        if not (w > 1e-4).any(): continue
        g = o.vertex_groups.new(name=nm)
        for i in np.nonzero(w > 1e-4)[0]: g.add([int(i)], float(w[i]), 'REPLACE')
def smooth_joints():
    me = hum.data; n = len(me.vertices); co = coords(hum); Wt = all_weights(hum)
    M = np.stack([Wt.get(b, np.zeros(n, np.float32)) for b in BONES], 1).astype(np.float64); E = np.array([e.vertices[:] for e in me.edges])
    R = dict(upperarm=.11, lowerarm=.10, calf=.10, thigh=.10)
    mask = np.zeros(n, bool)
    for b, r in R.items():
        for s_ in 'lr': mask |= np.linalg.norm(co - np.array(BH[f'{b}_{s_}'][0]), axis=1) < r
    mask &= M.sum(1) > 0
    deg = np.bincount(E.ravel(), minlength=n).astype(np.float64)
    for _ in range(int(A.get('smooth', 10))):
        acc = np.zeros_like(M); np.add.at(acc, E[:, 0], M[E[:, 1]]); np.add.at(acc, E[:, 1], M[E[:, 0]])
        avg = acc / np.maximum(deg, 1)[:, None]; M[mask] = M[mask] * .5 + avg[mask] * .5
    M /= np.maximum(M.sum(1), 1e-9)[:, None]; set_weights(hum, M, BONES); log('joint weights smoothed on', int(mask.sum()), 'verts')
    return M
MB_ = smooth_joints()
for k in [k for k in P if k in ('top', 'bottom', 'shoes', 'hair')]:
    m = Mhclo(); m.load(P[k]['mhclo']); o = P[k]['o']; n = len(o.data.vertices)
    idx = np.array([m.verts[i]['verts'] for i in range(n)]); w = np.array([m.verts[i]['weights'] for i in range(n)])
    Mp = (MB_[idx] * w[..., None]).sum(1); Mp /= np.maximum(Mp.sum(1), 1e-9)[:, None]; set_weights(o, Mp, BONES)
log('proxy weights from the body')

# ---------------------------------------------------------------- preview / bake materials from the library textures
def img(path, colour=True):
    im = bpy.data.images.load(path, check_existing=True); im.colorspace_settings.name = 'sRGB' if colour else 'Non-Color'; return im
def pixels(path):
    im = bpy.data.images.load(path); w, h = im.size; a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a)
    bpy.data.images.remove(im); return a.reshape(h, w, 4)
def srgb2lin(a): return np.where(a <= .04045, a / 12.92, ((a + .055) / 1.055) ** 2.4)
def lin2srgb(a): a = np.clip(a, 0, 1); return np.where(a <= .0031308, a * 12.92, 1.055 * a ** (1 / 2.4) - .055)
def png(path, a):
    h, w = a.shape[:2]
    if a.shape[2] == 3: a = np.concatenate([a, np.ones((h, w, 1), a.dtype)], 2)
    im = bpy.data.images.new('w', w, h, alpha=True); im.pixels.foreach_set(np.clip(a, 0, 1).astype(np.float32).ravel())
    im.filepath_raw = path; im.file_format = 'PNG'; im.save(); bpy.data.images.remove(im)
def mat_tex(mhmat, key):
    if not mhmat: return None
    for ln in open(mhmat, errors='ignore'):
        t = ln.split()
        if len(t) >= 2 and t[0] == key:
            p = os.path.join(os.path.dirname(mhmat), t[1])
            return p if os.path.exists(p) else None
def box(a, r, ax):
    p = [(0, 0)] * a.ndim; p[ax] = (r + 1, r); c = np.cumsum(np.pad(a, p, mode='edge'), axis=ax, dtype=np.float64); n = a.shape[ax]
    return ((np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis=ax) - np.take(c, np.arange(n), axis=ax)) / (2 * r + 1)).astype(np.float32)
def blur(a, r):
    for _ in range(3): a = box(box(a, r, 0), r, 1)
    return a
LUMW = np.array([.2126, .7152, .0722], np.float32)
def sample_lum(o, path):
    """the texture's luminance at the object's UV corners (median: what the recolour divides by)"""
    t = srgb2lin(pixels(path)[..., :3]) @ LUMW; h, w = t.shape
    me = o.data; uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers['src'].data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
    x = np.clip((uv[:, 0] % 1) * (w - 1), 0, w - 1).astype(int); y = np.clip((uv[:, 1] % 1) * (h - 1), 0, h - 1).astype(int)
    return float(np.median(t[y, x]))

def skin_texture():
    """the library skin, toned; HAHA's painted beard and buzz cut darkened (recolour only)"""
    sk = sorted(f for f in os.listdir(f'{D}/skins/{L["skin"]}') if f.lower().endswith('.png'))[0]
    px = pixels(f'{D}/skins/{L["skin"]}/{sk}'); a = srgb2lin(px[..., :3]); sp = L['skinp']
    me = hum.data; uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers['src'].data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
    vi = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', vi); co = coords(hum); hw = vgw(hum, 'head')
    eyez = float(coords(P['eyes']['o'])[:, 2].mean()); cy = float(co[hw > .6][:, 1].mean())
    sel = (hw[vi] > .6) & (co[vi][:, 1] < cy - .03) & (co[vi][:, 2] < eyez + .03) & (co[vi][:, 2] > eyez - .03)
    h_, w_ = a.shape[:2]; fv = a[(uv[sel, 1] % 1 * (h_ - 1)).astype(int), (uv[sel, 0] % 1 * (w_ - 1)).astype(int)]
    lum = fv @ LUMW; fv = fv[lum > np.percentile(lum, 40)]; mean = fv.mean(0)
    if sp.get('tone'): a = a * (np.array(hexlin(sp['tone']), np.float32) / mean)
    if sp.get('beard') or sp.get('buzz'):
        # where the beard and the buzz cut grow is drawn from the face itself (eyes, teeth, nose tip, ears), weighted per
        # vertex, filled into the skin's UV layout; there the painted stubble goes deep brown-black (recolour only: the
        # texture's own hair grain stays, plus a fine stubble grain where it painted none)
        ec = coords(P['eyes']['o']); xc = float(ec[:, 0].mean()); eyez = float(ec[:, 2].mean())
        tc = coords(P['teeth']['o']); zm = float(tc[:, 2].mean()); fr = tc[:, 1] < tc[:, 1].min() + .012
        lw = float(np.abs(tc[fr, 0] - xc).max()) * 1.35
        x_, y_, z_ = co[:, 0], co[:, 1], co[:, 2]; s_ = np.abs(x_ - xc); dz = z_ - zm; hd = hw > .5
        band = hd & (np.abs(z_ - (eyez - .02)) < .02); ear_s = float(s_[band].max()); ear_y = float(y_[band & (s_ > .9 * ear_s)].mean())
        nose = hd & (s_ < .01) & (z_ > zm) & (z_ < eyez); ztip = float(z_[nose][np.argmin(y_[nose])])
        def ss(v, lo, hi): t = np.clip((v - lo) / (hi - lo), 0, 1); return t * t * (3 - 2 * t)
        th = np.arctan2(s_, ear_y - y_)     # round the head from the front (0) to the ear (pi/2)
        # cheek line: the mustache under the nose, a little above the mouth corners, rising to the sideburn at the ear
        top = np.interp(th, [0, .25, .45, .8, 1.15, 1.35], [ztip - .013 - zm, .018, .02, .032, eyez - zm - .035, eyez - zm - .005])
        bot = np.interp(th, [0, .6, 1.0, 1.4], [-.095, -.085, -.062, -.03])
        lip = (s_ / lw) ** 2 + (dz / np.where(dz > 0, .0095, .012)) ** 2
        wb = ss(ear_y + .004 - y_, 0, .012) * ss(top - dz, -.002, .005) * ss(dz - bot, -.02, .02) * ss(lip, 1.0, 1.35)
        rc = sp.get('recede', 0)   # an older hairline: higher at the front, the temples further back
        hl = np.interp(th, [0, .6, 1.2, 1.57, 2.2, 3.15], [eyez + .065 + rc, eyez + .055 + rc * 1.3, eyez + .035, eyez + .02, eyez - .01, zm - .005])
        ear = (s_ > .85 * ear_s) & (np.abs(y_ - ear_y) < .03) & (z_ < eyez + .02)
        ws = ss(z_ - hl, -.005, .012) * ~ear
        wv = np.stack([wb, ws], 1)
        me.calc_loop_triangles(); nt_ = len(me.loop_triangles); lt = np.empty(nt_ * 3, np.int32); me.loop_triangles.foreach_get('loops', lt); lt = lt.reshape(-1, 3)
        keep = (wv[vi[lt]] > 1e-3).any((1, 2)); lt = lt[keep]
        m = np.zeros((h_, w_, 2), np.float32); cov = np.zeros((h_, w_), np.float32)
        P_ = (uv[lt] % 1) * [w_, h_]; V_ = wv[vi[lt]]
        for (p0, p1, p2), (v0, v1, v2) in zip(P_, V_):
            xa, xb = int(max(min(p0[0], p1[0], p2[0]) - 1, 0)), int(min(max(p0[0], p1[0], p2[0]) + 2, w_))
            ya, yb = int(max(min(p0[1], p1[1], p2[1]) - 1, 0)), int(min(max(p0[1], p1[1], p2[1]) + 2, h_))
            d = (p1[1] - p2[1]) * (p0[0] - p2[0]) + (p2[0] - p1[0]) * (p0[1] - p2[1])
            if xb <= xa or yb <= ya or abs(d) < 1e-9: continue
            ys, xs = np.mgrid[ya:yb, xa:xb] + .5
            l0 = ((p1[1] - p2[1]) * (xs - p2[0]) + (p2[0] - p1[0]) * (ys - p2[1])) / d
            l1 = ((p2[1] - p0[1]) * (xs - p2[0]) + (p0[0] - p2[0]) * (ys - p2[1])) / d; l2 = 1 - l0 - l1
            ins = (l0 > -.05) & (l1 > -.05) & (l2 > -.05)
            m[ya:yb, xa:xb][ins] = (l0[..., None] * v0 + l1[..., None] * v1 + l2[..., None] * v2)[ins]; cov[ya:yb, xa:xb][ins] = 1
        # a ragged edge (noise only moves the edge: inside, the field saturates before the strength applies)
        rag = blur(np.random.default_rng(3).normal(0, 1, (h_, w_)).astype(np.float32), 3); rag /= rag.std()
        full = sp.get('beard', 0) >= .6   # a full beard has a crisp, ragged edge; light stubble fades out (at low strength a ragged edge read as dirt)
        def crisp(c): return np.clip((c - .5) * 1.6 + .5 + .15 * rag, 0, 1) * (c > .02)
        mb = blur((crisp(m[..., 0]) if full else m[..., 0]) * sp.get('beard', 0), 1 if full else 6)
        m = np.maximum(mb, blur(crisp(m[..., 1]) * sp.get('buzz', .7), 1)); ext = blur(m * cov, 4) / np.maximum(blur(cov, 4), 1e-4); m = np.clip(np.where(cov > 0, m, ext), 0, 1)
        l_ = a @ LUMW; det = np.clip(l_ / np.maximum(blur(l_, 3), 1e-5), .5, 2.0) ** .6
        g = np.random.default_rng(7).normal(0, 1, (h_, w_)).astype(np.float32); g = np.clip(1 + .3 * g, .4, 1.6)
        col = np.array(hexlin(sp['beard_col']), np.float32) * (det * g)[..., None]
        # mixed in display space, so a part-covered texel looks part-covered (a linear mix toward near-black is all dark)
        a = srgb2lin(lin2srgb(a) * (1 - m[..., None]) + lin2srgb(col) * m[..., None])
        png(f'{TEX}/beardmask.png', np.repeat(m[..., None], 3, 2))
        log('beard: ear', round(ear_s, 3), round(ear_y, 3), 'mouth z', round(zm, 3), 'lip half', round(lw, 3), 'texels', int((m > .5).sum()))
    png(f'{TEX}/skin.png', lin2srgb(a)); return f'{TEX}/skin.png'

MATS = {}
def principled(name):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree
    p = nt.nodes['Principled BSDF']; uv = nt.nodes.new('ShaderNodeUVMap'); uv.uv_map = 'src'
    return m, nt, p, uv
def texn(nt, uv, path, colour=True):
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = img(path, colour); t.interpolation = 'Cubic'; nt.links.new(uv.outputs[0], t.inputs[0]); return t
def mathn(nt, op, a, b=None, clamp=False):
    n = nt.nodes.new('ShaderNodeMath'); n.operation = op; n.use_clamp = clamp
    for i, x in enumerate((a, b)):
        if x is None: continue
        if isinstance(x, (int, float)): n.inputs[i].default_value = x
        else: nt.links.new(x, n.inputs[i])
    return n.outputs[0]
def mixc(nt, op, a, b, fac=1.0):
    n = nt.nodes.new('ShaderNodeMix'); n.data_type = 'RGBA'; n.blend_type = op; n.clamp_result = False
    if isinstance(fac, (int, float)): n.inputs['Factor'].default_value = fac
    else: nt.links.new(fac, n.inputs['Factor'])
    ia = [i for i in n.inputs if i.type == 'RGBA']; oc = [o for o in n.outputs if o.type == 'RGBA'][0]
    for sock, x in ((ia[0], a), (ia[1], b)):
        if isinstance(x, (tuple, list)): sock.default_value = tuple(x[:3]) + (1,)
        else: nt.links.new(x, sock)
    return oc
def bwn(nt, c):
    n = nt.nodes.new('ShaderNodeRGBToBW'); nt.links.new(c, n.inputs[0]); return n.outputs[0]
def combn(nt, r, g, b):
    n = nt.nodes.new('ShaderNodeCombineColor')
    for i, x in enumerate((r, g, b)):
        if isinstance(x, (int, float)): n.inputs[i].default_value = x
        else: nt.links.new(x, n.inputs[i])
    return n.outputs[0]
def nmapn(nt, uv, path, strength):
    t = texn(nt, uv, path, False); nm = nt.nodes.new('ShaderNodeNormalMap'); nm.uv_map = 'src'; nm.inputs['Strength'].default_value = strength
    nt.links.new(t.outputs[0], nm.inputs['Color']); return nm.outputs[0]
def attrn(nt, name, out='Fac'):
    n = nt.nodes.new('ShaderNodeAttribute'); n.attribute_type = 'GEOMETRY'; n.attribute_name = name; return n.outputs[out]

def materials():
    """Principled materials on the library textures: what the previews show and what the atlas bake reads (base colour,
    alpha, normal). Each records its colour and alpha sockets for the bake."""
    SKIN = skin_texture()
    for k, d in list(P.items()) + [('body', dict(o=hum, kind='Body', mhmat=None))]:
        o = d['o']; m, nt, p, uv = principled(f'm_{k}'); alpha = None; rough = .6; nrm = None
        kind = d['kind']; mp = d.get('mhmat')
        if k == 'body':
            col = texn(nt, uv, SKIN).outputs[0]; rough = .52
            p.inputs['Subsurface Weight'].default_value = .12; p.inputs['Subsurface Radius'].default_value = (1, .35, .2); p.inputs['Subsurface Scale'].default_value = .012
        elif k == 'eyes':
            # (the library eye texture: sclera, iris and pupil; the cornea is glossy)
            t = texn(nt, uv, f'{D}/eyes/materials/{L["eyes"]}_eye.png'); col = t.outputs[0]; alpha = t.outputs['Alpha']; rough = .04
        elif k in ('brows', 'lashes', 'hair'):
            t = texn(nt, uv, mat_tex(mp, 'diffuseTexture')); hc = hexlin(L['hair'][1]) if L['hair'] else [.03, .022, .018]
            if k == 'brows': hc = [c * .8 for c in hc] if L['hair'] and L['age'] < 50 else ([.05, .045, .042] if L['age'] >= 50 else [.025, .018, .015])
            if k == 'lashes': hc = [.02, .015, .012]
            if k == 'hair':
                hk = 1 / max(1e-3, sample_lum(o, mat_tex(mp, 'diffuseTexture')))
                hl = float(np.dot(hc, LUMW))
                l_ = mathn(nt, 'POWER', mathn(nt, 'MULTIPLY', bwn(nt, t.outputs[0]), hk), 1.3 if hl < .1 else .75)
                l_ = mathn(nt, 'MINIMUM', mathn(nt, 'MAXIMUM', l_, .4 + .32 * min(1.0, hl / .2)), 1.9)
                col = mixc(nt, 'MULTIPLY', tuple(hc), combn(nt, l_, l_, l_)); rough = .5
            else:
                n_ = nt.nodes.new('ShaderNodeRGB'); n_.outputs[0].default_value = tuple(hc) + (1,); col = n_.outputs[0]; rough = .7
            alpha = t.outputs['Alpha'] if k != 'lashes' else mathn(nt, 'MULTIPLY', t.outputs['Alpha'], .8)
        elif k in ('teeth', 'tongue'):
            t = texn(nt, uv, mat_tex(mp, 'diffuseTexture')); col = t.outputs[0]; rough = .25 if k == 'teeth' else .35
            if k == 'teeth': col = mixc(nt, 'MIX', mixc(nt, 'MULTIPLY', col, (1.25, 1.22, 1.15)), (.74, .68, .58), .35)
        elif k == 'shoes':
            t = texn(nt, uv, mat_tex(mp, 'diffuseTexture')); col = t.outputs[0]; rough = .5
            if L['shoes'].get('colour'):
                kk = 1 / max(1e-3, sample_lum(o, mat_tex(mp, 'diffuseTexture')))
                l_ = mathn(nt, 'MINIMUM', mathn(nt, 'MAXIMUM', mathn(nt, 'MULTIPLY', bwn(nt, col), kk), .6), 1.6)
                col = mixc(nt, 'MULTIPLY', tuple(hexlin(L['shoes']['colour'])), combn(nt, l_, l_, l_)); rough = .35
            nm = mat_tex(mp, 'normalmapTexture')
            if nm: nrm = nmapn(nt, uv, nm, .8)
        else:   # a garment: its own texture's light and dark (normalised, clamped) times the look's colour
            g = next(g for g in L['wear'] if g['role'] == k); dif = mat_tex(mp, 'diffuseTexture')
            base = tuple(hexlin(g['colour']))
            if g.get('stripes'):
                st = g['stripes']; s = attrn(nt, 'pstripe'); t_ = mathn(nt, 'FRACT', s)
                band = mathn(nt, 'LESS_THAN', t_, st['duty']); base = mixc(nt, 'MIX', base, tuple(hexlin(st['colour'])), band)
            if dif:
                kk = 1 / max(1e-3, sample_lum(o, dif)); l_ = mathn(nt, 'MULTIPLY', bwn(nt, texn(nt, uv, dif).outputs[0]), kk)
                l_ = mathn(nt, 'MINIMUM', mathn(nt, 'MAXIMUM', l_, .78), 1.2)
                col = mixc(nt, 'MULTIPLY', base, combn(nt, l_, l_, l_))
            else:
                n_ = nt.nodes.new('ShaderNodeRGB'); n_.outputs[0].default_value = base + (1,); col = n_.outputs[0]
            rough = g.get('rough', .85); nm = mat_tex(mp, 'normalmapTexture')
            if nm: nrm = nmapn(nt, uv, nm, .7)
        nt.links.new(col, p.inputs['Base Color']); p.inputs['Roughness'].default_value = rough
        if alpha is not None: nt.links.new(alpha, p.inputs['Alpha'])
        if nrm is not None: nt.links.new(nrm, p.inputs['Normal'])
        for sl in o.material_slots: sl.link = 'DATA'
        o.data.materials.clear(); o.data.materials.append(m)
        for sl in o.material_slots: sl.link = 'DATA'; sl.material = m
        MATS[k] = dict(m=m, col=col, alpha=alpha, rough=rough, nrm=nrm)

# ---------------------------------------------------------------- the referee's stripes: a coordinate round the body
def stripe_coords(o, st):
    """vertical stripes, per face corner (stripes.py; bakeout.py writes them again after decimation)"""
    n, dims = STR.write(o, BH); log('stripes on', o.name, 'islands', n, dims)
for g, o in zip(L['wear'], GAR):
    if g.get('stripes'): stripe_coords(o, g['stripes'])

# ---------------------------------------------------------------- lab: the face keys on the full head
if STOP == 'lab':
    materials()
    for o in bpy.data.objects:
        if o.type == 'MESH':
            for md in o.modifiers:
                if md.type == 'MASK': md.show_render = True
    ec = coords(P['eyes']['o']); em = ec.mean(0); hc = Vector((0, em[1], em[2] - .035))
    ST.studio(centre=(0, 0, float(em[2]) - .1), scale=1.0)
    cam = ST.camera('cam_face', hc + Vector((0, -.75, .02)), hc, 85)
    cam34 = ST.camera('cam_face34', hc + Vector((.45, -.6, .05)), hc, 85)
    far = ST.camera('cam_far', Vector((0, -8.5, 1.5)), Vector((0, 0, 1.0)), 35)
    sp = int(A.get('spp', 96)); res = []
    for e in ['neutral'] + list(KEYS):
        for o in bpy.data.objects:
            if o.type == 'MESH' and o.data.shape_keys:
                for kb in o.data.shape_keys.key_blocks[1:]: kb.value = 1.0 if kb.name == e else 0.0
        ST.render(cam, f'{OUT}/lab_{e}.png', 640, 640, sp)
        if e in ('neutral', 'laugh', 'grin'): ST.render(cam34, f'{OUT}/lab34_{e}.png', 640, 640, sp)
        ST.render(far, f'{OUT}/labfar_{e}.png', 1920, 1280, 64)
    log('lab done'); raise SystemExit(0)

# a top and a bottom worn together: only one of them where they overlap (library.trim_layers, TaipeiWalk round 6)
class NS: pass
W = NS(); W.BH = BH; W.vgw = vgw; W.log = log; LIB.W = W
tops = [o for g, o in zip(L['wear'], GAR) if g['role'] == 'top']; bots = [o for g, o in zip(L['wear'], GAR) if g['role'] == 'bottom']
if tops and bots:
    tg = next(g for g in L['wear'] if g['role'] == 'top'); tops[0]['reach'] = .06
    LIB.trim_layers(tops[0], bots[0], bool(tg.get('tuck')), tg.get('band', .02))
# ---------------------------------------------------------------- hidden skin: MPFB's delete groups, then skin under the cloth
me = hum.data; NV = len(me.vertices); keep = np.ones(NV, bool); GW = all_weights(hum)
def cover(cand, reach=.05, inside=.025, band=.015):
    trees, edges = [], []
    for o in GAR:
        bmg = bmesh.new(); bmg.from_mesh(o.data); trees.append(BVHTree.FromBMesh(bmg))
        edges.append(np.array([(e.verts[0].co * (1 - f) + e.verts[1].co * f)[:] for e in bmg.edges if e.is_boundary for f in (0, .25, .5, .75)]).reshape(-1, 3)); bmg.free()
    edge = np.concatenate(edges); kd = KDTree(len(edge))
    for j, c in enumerate(edge): kd.insert(c, j)
    kd.balance(); out = np.zeros(NV, bool); co = coords(hum); nr = np.array([v.normal[:] for v in me.vertices])
    for i in np.nonzero(cand)[0]:
        p_, n_ = Vector(co[i]), Vector(nr[i])
        if not any(t.ray_cast(p_ - n_ * inside, n_, inside + reach)[0] is not None for t in trees): continue
        if kd.find(co[i])[2] < band: continue
        out[i] = True
    return out
HAIRNAME = (L['hair'][0] if L['hair'] else '###').lower()
for md in [m for m in hum.modifiers if m.type == 'MASK']:
    nm = f'{md.name} {md.vertex_group}'.lower()
    # hair deletes the skin it covers; short cuts leave that skin in sight at the nape and temples, so it stays
    if HAIRNAME in nm: log('mask kept (hair)', md.vertex_group); continue
    ing = GW.get(md.vertex_group, np.zeros(NV)) > 0
    lib_ = [o for o in GAR if o['lib'].lower() in nm]
    if lib_ and md.invert_vertex_group:
        # a library garment's delete group can reach past its cloth on this body (HAHA's belly below a tank top's hem):
        # skin goes only where some garment lies over it, and a band along the cloth's edges stays
        ing &= cover(ing)
    keep &= ~ing if md.invert_vertex_group else ing
    log('mask', md.vertex_group, 'inverted' if md.invert_vertex_group else '', int(ing.sum()))
def bvh(o):
    bmg = bmesh.new(); bmg.from_mesh(o.data); t = BVHTree.FromBMesh(bmg)
    e = np.array([(ed.verts[0].co * (1 - f) + ed.verts[1].co * f)[:] for ed in bmg.edges if ed.is_boundary for f in (0, .25, .5, .75)]).reshape(-1, 3)
    bmg.free(); return t, e
CLOTH = GAR + [P['shoes']['o']]
TREES = [bvh(o) for o in CLOTH]; EDGE = np.concatenate([e for t, e in TREES if len(e)])
ENDS = sum(GW.get(g, 0) for g in GW if re.match(r'(head|neck|hand|thumb|index|middle|ring|pinky|foot|ball)', g)) > .3
TORSO = sum(GW.get(g, 0) for g in ('pelvis', 'spine_01', 'spine_02', 'spine_03')) > .6
co_ = coords(hum); nr_ = np.array([v.normal[:] for v in me.vertices])
ekd = KDTree(len(EDGE))
for j, c in enumerate(EDGE): ekd.insert(c, j)
ekd.balance()
gone = 0; SINK = np.zeros(NV)
for i in np.nonzero(keep & ~ENDS)[0]:
    p_, n_ = Vector(co_[i]), Vector(nr_[i])
    # the cloth's surface along the skin normal: dm = nearest cloth distance out (negative: the skin is outside the cloth)
    dm = None; din = .045 if TORSO[i] else .02
    for t, _ in TREES:
        h = t.ray_cast(p_ - n_ * din, n_, din + .03)
        if h[0] is not None:
            d = (h[0] - p_).dot(n_); dm = d if dm is None else min(dm, d)
    if dm is None: continue
    edge_d = ekd.find(co_[i])[2]
    if edge_d > .045 and dm < .025: keep[i] = False; gone += 1; continue      # covered, well inside the cloth's edges
    if dm < .005: SINK[i] = .005 - dm                                           # near an edge: goes 5 mm under the cloth
for _ in range(2):
    nb = np.zeros(NV)
    for e in me.edges: a_, b_ = e.vertices; nb[a_] = max(nb[a_], SINK[b_] * .7); nb[b_] = max(nb[b_], SINK[a_] * .7)
    SINK = np.where(keep & ~ENDS, np.maximum(SINK, nb), SINK)
dv = -nr_ * SINK[:, None]; set_all_coords(hum, lambda a: a + dv)
log('skin under cloth deleted', gone, 'sunk', int((SINK > 0).sum()), 'deepest mm', round(float(SINK.max()) * 1000, 1))
for md in [m for m in hum.modifiers if m.type == 'MASK']: hum.modifiers.remove(md)
bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table()
bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.nonzero(~keep)[0]], context='VERTS'); bm.to_mesh(me); bm.free(); me.update()
log('body after masks', len(me.vertices), 'verts', tris(hum), 'tris')
for o in [d['o'] for d in P.values()]:
    for md in [m for m in o.modifiers if m.type not in ('ARMATURE',)]: o.modifiers.remove(md)
if L['hair']:
    # the scalp stays under the hair, and the skull and hair follow the head bone alone (TaipeiWalk rider.py)
    ho = P['hair']['o']; hb = BVHTree.FromPolygons([v.co[:] for v in ho.data.vertices], [list(p.vertices) for p in ho.data.polygons])
    ec = coords(P['eyes']['o']); ez, ey = float(ec[:, 2].mean()), float(ec[:, 1].min()); hw = vgw(hum, 'head'); n_ = len(me.vertices); dp = np.zeros(n_)
    for v in me.vertices:
        if hw[v.index] < .5 or v.co.z < ez + .015 or v.co.y < ey + .015: continue
        u = hb.ray_cast(v.co - v.normal * 1e-4, v.normal, .04)
        if u[0] is not None:
            if u[3] < .003: dp[v.index] = .003 - u[3]
            continue
        h = hb.ray_cast(v.co - v.normal * 1e-4, -v.normal, .010)
        if h[0] is not None: dp[v.index] = h[3] + .003
    d_ = -np.array([v.normal[:] for v in me.vertices]) * dp[:, None]; set_all_coords(hum, lambda a: a + d_)
    log('scalp put under the hair', int((dp > 0).sum()))
    for o in (hum, ho):
        hg = o.vertex_groups.get('head')
        if hg is None: continue
        for v in o.data.vertices:
            t_ = min(1.0, max(0.0, (v.co.z - ez + .03) / .04)); ws = {g.group: g.weight for g in v.groups}; tot_ = sum(ws.values())
            if t_ <= 0 or tot_ <= 0 or (o is hum and ws.get(hg.index, 0) < .5 * tot_): continue
            for g in [g for g in ws if g != hg.index and ws[g] > 0]: o.vertex_groups[g].add([v.index], ws[g] / tot_ * (1 - t_), 'REPLACE')
            hg.add([v.index], ws.get(hg.index, 0) / tot_ * (1 - t_) + t_, 'REPLACE')

# ---------------------------------------------------------------- A-pose and fists, applied as the rest pose
MESHES = [hum] + [d['o'] for d in P.values()]
for o in MESHES:
    for md in o.modifiers:
        if md.type == 'ARMATURE': md.use_deform_preserve_volume = False      # linear blend skinning, as three.js
activate(rig); bpy.ops.object.mode_set(mode='POSE'); PB = rig.pose.bones
Y = Vector((0, 1, 0))
def rot_about(pb, R, pivot):
    pb.matrix = Matrix.Translation(pivot) @ R.to_4x4() @ Matrix.Translation(-pivot) @ pb.matrix; upd()
def aim(pb, d):
    cur = (pb.matrix.to_3x3() @ Y).normalized(); rot_about(pb, cur.rotation_difference(d.normalized()).to_matrix(), pb.matrix.translation.copy())
def bdir(pb): return (pb.matrix.to_3x3() @ Y).normalized()
FING = ('index', 'middle', 'ring', 'pinky')
def hinge(pb): return (pb.matrix.to_3x3() @ Vector((1, 0, 0))).normalized()
def zax(pb): return (pb.matrix.to_3x3() @ Vector((0, 0, 1))).normalized()
FC = [float(x) for x in A.get('fc', '95,110,75').split(',')]; TH = [float(x) for x in A.get('th', '40,30,40,45').split(',')]
def curl(f, s, sg):
    """a finger curls about each bone's own X axis (MPFB's game_engine rolls finger bones so X is the knuckle's hinge)"""
    for k in (1, 2, 3):
        pb = PB[f'{f}_0{k}_{s}']; rot_about(pb, Matrix.Rotation(math.radians(FC[k - 1]) * sg, 3, hinge(pb)), pb.head.copy())
def palm_centre(s): return (PB[f'hand_{s}'].head + PB[f'middle_01_{s}'].head) / 2
SGN, NL = {}, {}
for s in 'lr':
    # MPFB's game_engine finger bones: X is the knuckle's hinge and +Z the palm side, so +angle about X closes the fist.
    # (Measured by eye on the fist renders, 2026-12-19: a test by the index tip's distance to the palm picked the wrong
    # way, as the back of the hand is as close to the bone line as the palm.)
    SGN[s] = int(A.get('hs', 1))
    pz = sum((zax(PB[f'{f}_01_{s}']) for f in FING), Vector()).normalized() * SGN[s]
    NL[s] = PB[f'hand_{s}'].matrix.to_3x3().inverted() @ pz
ANG = math.radians(float(A.get('arm', 40)))
for s, sx in (('l', 1), ('r', -1)):
    a = Vector((sx * math.cos(ANG), 0, -math.sin(ANG)))
    for b in ('upperarm', 'lowerarm', 'hand'): aim(PB[f'{b}_{s}'], a)
    # palms toward the thighs: in the frontal plane, square to the arm, toward the body
    want = Vector((-sx * math.sin(ANG), 0, -math.cos(ANG)))
    n = PB[f'hand_{s}'].matrix.to_3x3() @ NL[s]; n = (n - a * n.dot(a)).normalized()
    th = math.atan2(a.dot(n.cross(want)), n.dot(want))
    if A.get('noroll'): th = 0.0
    rot_about(PB[f'upperarm_{s}'], Matrix.Rotation(th * .5, 3, a), PB[f'upperarm_{s}'].head.copy())
    rot_about(PB[f'lowerarm_{s}'], Matrix.Rotation(th * .5, 3, a), PB[f'lowerarm_{s}'].head.copy())
    log('arm', s, 'palm roll deg', round(math.degrees(th), 1))
    # fists: the fingers together (MakeHuman's rest hand spreads them: each turns in the palm's plane most of the way
    # to the middle finger), each curled joint by joint, then the thumb folded across the front of the index and middle
    # fingers' middle bones (each of its turns takes the sign that brings its tip closer to them)
    p_ = PB[f'hand_{s}'].matrix.to_3x3() @ NL[s]; dmid = bdir(PB[f'middle_01_{s}']); dmid = (dmid - p_ * dmid.dot(p_)).normalized()
    for f in ('index', 'ring', 'pinky'):
        pb = PB[f'{f}_01_{s}']; d = bdir(pb); d = (d - p_ * d.dot(p_)).normalized()
        ang = math.atan2(p_.dot(d.cross(dmid)), d.dot(dmid)); rot_about(pb, Matrix.Rotation(ang * .75, 3, p_), pb.head.copy())
    for f in FING: curl(f, s, SGN[s])
    p_ = PB[f'hand_{s}'].matrix.to_3x3() @ NL[s]
    mid = lambda b: (PB[b].head + PB[b].tail) / 2
    goal = (mid(f'index_02_{s}') + mid(f'middle_02_{s}')) / 2 + p_ * .016
    def tip(): return PB[f'thumb_03_{s}'].tail.copy()
    # the thumb: a small search over its three bones' turns (01 about its X and Z, 02 and 03 about X) for the pose that
    # lays its tip on the fingers' middle bones
    def turn(pb, ax, deg): rot_about(pb, Matrix.Rotation(math.radians(deg), 3, ax), pb.head.copy())
    t1, t2, t3 = (PB[f'thumb_0{k}_{s}'] for k in (1, 2, 3)); m1 = t1.matrix.copy()
    best = None
    for ax_ in range(-60, 61, 10):
        for az_ in range(-60, 61, 10):
            t1.matrix = m1; upd(); turn(t1, hinge(t1), ax_); turn(t1, zax(t1), az_)
            m2 = t2.matrix.copy()
            for b2 in range(0, 81, 20):
                t2.matrix = m2; upd(); turn(t2, hinge(t2), b2 * SGN[s]); m3 = t3.matrix.copy()
                for b3 in (20, 50, 80):
                    t3.matrix = m3; upd(); turn(t3, hinge(t3), b3 * SGN[s]); dd = (tip() - goal).length
                    if best is None or dd < best[0]: best = (dd, ax_, az_, b2, b3)
                t3.matrix = m3; upd()
            t2.matrix = m2; upd()
    t1.matrix = m1; upd(); dd, ax_, az_, b2, b3 = best
    turn(t1, hinge(t1), ax_); turn(t1, zax(t1), az_); turn(t2, hinge(t2), b2 * SGN[s]); turn(t3, hinge(t3), b3 * SGN[s])
    log('thumb', s, 'turns', best[1:])
    log('fist', s, 'thumb tip to the fingers cm', round((tip() - goal).length * 100, 1),
        'index tip to the palm cm', round((PB[f'index_03_{s}'].tail - palm_centre(s)).length * 100, 1))
for s, sx in (('l', 1), ('r', -1)):
    hip = PB[f'thigh_{s}'].head.copy(); ank = PB[f'foot_{s}'].head.copy(); frot = PB[f'foot_{s}'].matrix.to_3x3().copy()
    to = Vector((hip.x + sx * float(A.get('stance', .035)), hip.y + .005, ank.z)) - hip
    aim(PB[f'thigh_{s}'], to); aim(PB[f'calf_{s}'], to)
    pb = PB[f'foot_{s}']; rot_about(pb, frot @ pb.matrix.to_3x3().inverted(), pb.head.copy())
DM = {pb.name: np.array(pb.matrix @ rig.data.bones[pb.name].matrix_local.inverted())[:3] for pb in PB}
def lbs(o):
    gi = {g.index: g.name for g in o.vertex_groups}; n = len(o.data.vertices); M = np.zeros((n, 3, 4)); tot = np.zeros(n)
    for v in o.data.vertices:
        for e in v.groups:
            nm = gi[e.group]
            if nm in DM and e.weight > 0: M[v.index] += e.weight * DM[nm]; tot[v.index] += e.weight
    ok = tot > 1e-6; M[ok] /= tot[ok][:, None, None]; M[~ok] = np.eye(3, 4)
    set_all_coords(o, lambda c: np.einsum('vij,vj->vi', M[:, :, :3], c) + M[:, :, 3])
    return int((~ok).sum())
for o in MESHES:
    nz = lbs(o)
    if nz: log('unweighted verts', o.name, nz)
bpy.ops.pose.armature_apply(selected=False); bpy.ops.object.mode_set(mode='OBJECT'); upd()

# ---------------------------------------------------------------- the 22 bones (+ root): finger weights into the hand, 4 per vertex
KEEP = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head'] + \
       [f'{b}_{s}' for s in 'lr' for b in ('clavicle', 'upperarm', 'lowerarm', 'hand')] + \
       [f'{b}_{s}' for s in 'lr' for b in ('thigh', 'calf', 'foot', 'ball')]
def parent_kept(name):
    b = rig.data.bones[name]
    while b is not None and b.name not in KEEP: b = b.parent
    return b.name if b is not None else 'pelvis'
MERGE = {b.name: parent_kept(b.name) for b in rig.data.bones if b.name not in KEEP and b.name != 'Root'}
for o in MESHES:
    Wt = all_weights(o)
    for src, dst in MERGE.items():
        if src in Wt and Wt[src].any():
            acc = Wt.get(dst, np.zeros(len(o.data.vertices), np.float32)) + Wt[src]; Wt[dst] = acc
    for g in list(o.vertex_groups): o.vertex_groups.remove(g)
    for nm in KEEP:
        w = Wt.get(nm)
        if w is None or not w.any(): continue
        g = o.vertex_groups.new(name=nm)
        for i in np.nonzero(w > 1e-4)[0]: g.add([int(i)], float(w[i]), 'REPLACE')
    activate(o)
    if o.vertex_groups:
        bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
        bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
activate(rig); bpy.ops.object.mode_set(mode='EDIT')
for eb in list(rig.data.edit_bones):
    if eb.name not in KEEP and eb.name != 'Root': rig.data.edit_bones.remove(eb)
bpy.ops.object.mode_set(mode='OBJECT'); rig.data.bones['Root'].name = 'root'
log('bones', [b.name for b in rig.data.bones])

# ---------------------------------------------------------------- grounded on z = 0, centred on the pelvis
zmin = min(float(coords(o)[:, 2].min()) for o in MESHES); pel = rig.data.bones['pelvis'].head_local.copy()
off = np.array([-pel.x, -pel.y, -zmin], np.float32)
for o in MESHES: set_all_coords(o, lambda a: a + off)
activate(rig); bpy.ops.object.mode_set(mode='EDIT')
for eb in rig.data.edit_bones: eb.head += Vector(off); eb.tail += Vector(off)
bpy.ops.object.mode_set(mode='OBJECT'); upd()
RW = rig.matrix_world; BH = {b.name: (RW @ b.head_local, RW @ b.tail_local) for b in rig.data.bones}; W.BH = BH
log('grounded: moved', [round(float(x), 4) for x in off], 'top of head', round(float(coords(hum)[:, 2].max()), 3))
if STOP == 'fit':
    materials(); bpy.ops.wm.save_as_mainfile(filepath=f'{OUT}/{WHO}_fit.blend'); log('fit saved'); raise SystemExit(0)
