"""From a person's fit (person.py stop=fit: posed, trimmed skeleton, preview materials on the library textures) to the
GLB the page loads: the parts brought to budget, laid out in one 2048 atlas, the atlas baked (colour, card alpha, AO on
the clothes), four plain materials on it, everything joined into one skinned mesh with the face keys, exported
(WebP inside), then meshopt-packed into public/models/<who>.glb.
  ./blender.sh -P bakeout.py -- who=haha [src=build/haha/haha_fit.blend]
-> build/<who>/<who>_raw.glb, build/<who>/atlas.png, build/<who>/<who>.blend; pack.sh does the meshopt step.
Atlas helpers (to_region, pack_keep, pack_region, mouth faces) after TaipeiWalk/art/people/blender/rider.py."""
import os, sys, math, json
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import bpy, bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from util import args, deselect, activate, tris, gpu

A = args(); WHO = A.get('who', 'haha'); B = f'{HERE}/build/{WHO}'; SRC = A.get('src', f'{B}/{WHO}_fit.blend')
bpy.ops.wm.open_mainfile(filepath=SRC)
sc = bpy.context.scene
def log(*a): print('bakeout', WHO, *a, flush=True)
rig = next(o for o in sc.objects if o.type == 'ARMATURE')
hum = bpy.data.objects['Human']
PARTS = {o.name: o for o in sc.objects if o.type == 'MESH' and o.parent == rig}
GAR = [PARTS[k] for k in ('top', 'bottom', 'top2') if k in PARTS]
CARDS = [PARTS[k] for k in ('brows', 'lashes', 'hair') if k in PARTS]
def coords(o): a = np.empty(len(o.data.vertices) * 3, np.float32); o.data.vertices.foreach_get('co', a); return a.reshape(-1, 3)
def vgw(o, name):
    g = o.vertex_groups.get(name); w = np.zeros(len(o.data.vertices), np.float32)
    if g is None: return w
    for v in o.data.vertices:
        for e in v.groups:
            if e.group == g.index: w[v.index] = e.weight
    return w
def principled(m): return next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
log('tris in', {k: tris(o) for k, o in PARTS.items()}, 'total', sum(tris(o) for o in PARTS.values()))

# ---------------------------------------------------------------- the eyes: the cornea shell goes (alpha 0 in the eye texture; the
# page draws no glass), the eyeball stays
eyes = PARTS['eyes']; et = next(n for n in eyes.active_material.node_tree.nodes if n.type == 'TEX_IMAGE').image
ew, eh = et.size; epx = np.empty(ew * eh * 4, np.float32); et.pixels.foreach_get(epx); epx = epx.reshape(eh, ew, 4)
me = eyes.data; uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers['src'].data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
al = epx[np.clip((uv[:, 1] % 1 * eh).astype(int), 0, eh - 1), np.clip((uv[:, 0] % 1 * ew).astype(int), 0, ew - 1), 3]
bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
gone = [f for f in bm.faces if np.mean([al[l.index] for l in f.loops]) < .5]
bmesh.ops.delete(bm, geom=gone, context='FACES'); bm.to_mesh(me); bm.free(); log('cornea faces removed', len(gone))

# ---------------------------------------------------------------- budget (the face keys stay; the head keeps MPFB's mesh)
def dec_edit(o, ratio, protect=None):
    activate(o); o.active_shape_key_index = 0
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_mode(type='FACE'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.object.mode_set(mode='OBJECT')
    if protect is not None:
        for p in o.data.polygons: p.select = not all(protect[v] for v in p.vertices)
        for v in o.data.vertices: v.select = False
        for e in o.data.edges: e.select = False
        for p in o.data.polygons:
            if p.select:
                for v in p.vertices: o.data.vertices[v].select = True
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.decimate(ratio=ratio, use_symmetry=True, symmetry_axis='X')
    bpy.ops.object.mode_set(mode='OBJECT')
def dec_mod(o, target):
    t0 = tris(o)
    if t0 <= target: return
    md = o.modifiers.new('dec', 'DECIMATE'); md.ratio = target / t0; md.use_symmetry = True; md.symmetry_axis = 'X'
    activate(o); bpy.ops.object.modifier_move_to_index(modifier='dec', index=0); bpy.ops.object.modifier_apply(modifier='dec')
BUDGET = dict(body=12400, teeth=1000, tongue=260, eyes=1000, top=3000, bottom=2200, top2=1800, shoes=1800, hair=2600)
prot = vgw(hum, 'head') > .35
kg = hum.vertex_groups.new(name='keepface'); kg.add([int(i) for i in np.nonzero(prot)[0]], 1.0, 'REPLACE')
ptris = sum(len(p.vertices) - 2 for p in hum.data.polygons if all(prot[v] for v in p.vertices)); rest = tris(hum) - ptris
r = max(.2, min(1.0, (BUDGET['body'] - ptris) / max(1, rest))); log('body: head tris', ptris, 'rest', rest, 'ratio', round(r, 3))
if r < 1: dec_edit(hum, r, prot)
kw = vgw(hum, 'keepface'); hum.vertex_groups.remove(hum.vertex_groups['keepface'])
kb = hum.data.shape_keys.key_blocks; base = np.empty(len(hum.data.vertices) * 3, np.float32); kb[0].data.foreach_get('co', base); b3 = base.reshape(-1, 3)
for k in kb[1:]:
    a = np.empty_like(base); k.data.foreach_get('co', a); a = a.reshape(-1, 3); a[kw < .999] = b3[kw < .999]; k.data.foreach_set('co', a.ravel())
for k in ('teeth', 'tongue'):
    if tris(PARTS[k]) > BUDGET[k]: dec_edit(PARTS[k], BUDGET[k] / tris(PARTS[k]))
for k in ('eyes', 'shoes', 'hair', 'top', 'bottom', 'top2'):
    if k not in PARTS or tris(PARTS[k]) <= BUDGET[k]: continue
    if PARTS[k].data.shape_keys: dec_edit(PARTS[k], BUDGET[k] / tris(PARTS[k]))   # (the hair carries the brow keys' forehead)
    else: dec_mod(PARTS[k], BUDGET[k])
# a collapse decimation moves corner values off their positions: the stripes are written again on what is left
import stripes as STR
RW = rig.matrix_world; BH = {b.name: (RW @ b.head_local, RW @ b.tail_local) for b in rig.data.bones}
for o in GAR:
    if 'pstripe' in o.data.attributes: log('stripes again on', o.name, *STR.write(o, BH))
log('tris after', {k: tris(o) for k, o in PARTS.items()}, 'total', sum(tris(o) for o in PARTS.values()))

# ---------------------------------------------------------------- atlas layout (2048): skin with the head islands grown, clothes,
# shoes, hair, the small parts, and a corner of their own for the faces inside the mouth
REG = {'skin': (0, 0, .5, .5), 'cloth': (.5, 0, .5, .5), 'hair': (0, .5, .25, .25), 'shoes': (.25, .5, .25, .25),
       'mouth': (.5, .5, .125, .125), 'cloth2': (.75, .5, .25, .25), 'brows': (0, .75, .25, .125), 'lashes': (0, .875, .25, .125),
       'eyes': (.25, .75, .125, .125), 'teeth': (.375, .75, .125, .125), 'tongue': (.25, .875, .125, .125)}
N = 2048; PAD = 2 / N
def new_layer(o):
    me = o.data
    for l in list(me.uv_layers):
        if l.name != 'src': me.uv_layers.remove(l)
    me.uv_layers.active = me.uv_layers['src']; nl = me.uv_layers.new(name='UVMap', do_init=True); me.uv_layers.active = nl; nl.active_render = True
    return nl
def into(o, reg, bounds=None):
    nl = o.data.uv_layers['UVMap']; a = np.empty(len(o.data.loops) * 2, np.float32); nl.data.foreach_get('uv', a); a = a.reshape(-1, 2)
    lo_, hi_ = (a.min(0), a.max(0)) if bounds is None else bounds
    a = (a - lo_) / np.maximum(hi_ - lo_, 1e-6) if bounds is not None else a
    x, y, w, h = reg; a[:, 0] = x + PAD + a[:, 0] * (w - 2 * PAD); a[:, 1] = y + PAD + a[:, 1] * (h - 2 * PAD); nl.data.foreach_set('uv', a.ravel())
def to_region(o, reg):
    """the texture's own layout, as one block (the parts that sample a texture as drawn: eyes, teeth, brows, hair)"""
    new_layer(o); nl = o.data.uv_layers['UVMap']; a = np.empty(len(o.data.loops) * 2, np.float32); nl.data.foreach_get('uv', a); a = a.reshape(-1, 2)
    lo_, hi_ = a.min(0), a.max(0)
    if lo_.min() >= -.001 and hi_.max() <= 1.001: lo_, hi_ = np.zeros(2, np.float32), np.ones(2, np.float32)
    into(o, reg, (lo_, hi_))
def pack(objs, reg, margin=.012, head=1.0):
    """the parts' own UV islands, one texel density across them, packed into the region (islands the source stacks,
    like mirrored sleeves or the two shoes, come apart: no texel is baked twice). head > 1 grows the head's islands
    first (MakeHuman's layout gives the face a corner)"""
    deselect()
    for o in objs:
        new_layer(o); o.select_set(True)
        if head != 1.0:
            me = o.data; bm_ = bmesh.new(); bm_.from_mesh(me); uvl = bm_.loops.layers.uv['UVMap']; bm_.faces.ensure_lookup_table()
            hw_ = vgw(o, 'head'); par = list(range(len(bm_.faces)))
            def find(i):
                while par[i] != i: par[i] = par[par[i]]; i = par[i]
                return i
            for e in bm_.edges:
                if len(e.link_faces) != 2: continue
                f0, f1 = e.link_faces
                if all(([l[uvl].uv for l in f0.loops if l.vert == v][0] - [l[uvl].uv for l in f1.loops if l.vert == v][0]).length < 1e-5 for v in e.verts):
                    par[find(f0.index)] = find(f1.index)
            isl = np.array([find(i) for i in range(len(bm_.faces))]); grown = 0
            for i in np.unique(isl):
                fs = [bm_.faces[k] for k in np.nonzero(isl == i)[0]]
                if np.mean([hw_[v.index] for f in fs for v in f.verts]) < .5: continue
                cu = sum((l[uvl].uv for f in fs for l in f.loops), Vector((0, 0))) / sum(len(f.loops) for f in fs)
                for f in fs:
                    for l in f.loops: l[uvl].uv = cu + (l[uvl].uv - cu) * head
                grown += len(fs)
            bm_.to_mesh(me); bm_.free(); log('head islands grown', head, 'faces', grown)
    bpy.context.view_layer.objects.active = objs[0]; sc.tool_settings.use_uv_select_sync = True
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT')
    if head == 1.0: bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(rotate=True, margin=margin)
    bpy.ops.uv.select_all(action='DESELECT'); bpy.ops.uv.select_overlap()
    nsel = sum(sum(f.select for f in bmesh.from_edit_mesh(o.data).faces) for o in objs)
    if nsel:
        log('uv overlap faces', nsel, 'projected again')
        bpy.ops.uv.smart_project(angle_limit=math.radians(30), island_margin=margin, area_weight=1.0)
        bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.uv.pack_islands(rotate=True, margin=margin)
    bpy.ops.object.mode_set(mode='OBJECT')
    for o in objs: into(o, reg)
pack([hum], REG['skin'], .006, head=1.8)
pack(GAR, REG['cloth'])
pack([PARTS['shoes']], REG['shoes'])
for k in ('eyes', 'teeth', 'tongue', 'brows', 'lashes', 'hair'):
    if k in PARTS: to_region(PARTS[k], REG[k])
# the faces inside the mouth (MPFB lays the inner lips and the mouth bag over the face in UV): their own corner, dark
me = hum.data; tc = coords(PARTS['teeth']); lc = Vector((float(tc[:, 0].mean()), float(tc[:, 1].min()), float(tc[:, 2].mean())))
bvh = BVHTree.FromPolygons([v.co for v in me.vertices], [p.vertices[:] for p in me.polygons])
dirs = [Vector(d).normalized() for d in ((0, -1, 0), (.5, -1, 0), (-.5, -1, 0), (0, -1, .5), (0, -1, -.5), (.35, -1, .35), (-.35, -1, .35))]
inside = []
for p in me.polygons:
    c = p.center
    if abs(c.x - lc.x) > .045 or abs(c.z - lc.z) > .035 or c.y < lc.y - .03 or c.y > lc.y + .07: continue
    o_ = c + p.normal * .0004; shut = True
    for d in dirs:
        h = bvh.ray_cast(o_ + d * .0002, d, .08)
        if h[0] is None or h[2] == p.index: shut = False; break
    if shut: inside.append(p.index)
if inside:
    ul = me.uv_layers['UVMap']; li = [l for i in inside for l in me.polygons[i].loop_indices]
    a = np.array([ul.data[l].uv[:] for l in li]); lo_, hi_ = a.min(0), a.max(0); side = float((hi_ - lo_).max()) or 1
    x, y, w, h = REG['mouth']; b = (a - lo_) / side
    for l, q in zip(li, b): ul.data[l].uv = (x + PAD * 4 + q[0] * (w - 8 * PAD), y + PAD * 4 + q[1] * (h - 8 * PAD))
log('faces inside the mouth', len(inside))

# ---------------------------------------------------------------- bake: per-corner shade (1 = as drawn): the mouth's inside dark,
# teeth and tongue darker toward the throat (no light reaches there in the page either)
def shade_attr(o, val):
    me = o.data; at = me.attributes.get('pshade') or me.attributes.new('pshade', 'FLOAT', 'CORNER'); at.data.foreach_set('value', np.asarray(val, np.float32))
for o in PARTS.values(): shade_attr(o, np.ones(len(o.data.loops)))
sv = np.ones(len(hum.data.loops), np.float32)
for i in inside:
    for l in hum.data.polygons[i].loop_indices: sv[l] = .16
shade_attr(hum, sv)
for k, lo, hi in (('teeth', .85, .22), ('tongue', .55, .18)):
    o = PARTS[k]; c = coords(o); vi = np.empty(len(o.data.loops), np.int32); o.data.loops.foreach_get('vertex_index', vi)
    y0 = float(c[:, 1].min()); t = np.clip((c[vi, 1] - y0) / .035, 0, 1); shade_attr(o, lo + (hi - lo) * t)
gpu(sc, 8, 0, False); sc.cycles.max_bounces = 0
sc.render.bake.margin = 0; sc.render.bake.target = 'IMAGE_TEXTURES'
if not sc.world: sc.world = bpy.data.worlds.new('w')
sc.world.use_nodes = True; bg = sc.world.node_tree.nodes.get('Background')
if bg: bg.inputs[0].default_value = (1, 1, 1, 1); bg.inputs[1].default_value = 1.0
sc.world.light_settings.distance = .09
for o in sc.objects: o.hide_render = not (o.type == 'MESH' and o.parent == rig)
PASS = {}
for o in PARTS.values():
    for s in o.material_slots:
        m = s.material; nt = m.node_tree; p = principled(m)
        def src(name, default):
            i = p.inputs[name]
            return i.links[0].from_socket if i.links else default
        out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'); em = nt.nodes.new('ShaderNodeEmission')
        at = nt.nodes.new('ShaderNodeAttribute'); at.attribute_type = 'GEOMETRY'; at.attribute_name = 'pshade'
        mul = nt.nodes.new('ShaderNodeMix'); mul.data_type = 'RGBA'; mul.blend_type = 'MULTIPLY'; mul.inputs['Factor'].default_value = 1
        ia = [i for i in mul.inputs if i.type == 'RGBA']; c = src('Base Color', None)
        if c is None: ia[0].default_value = tuple(p.inputs['Base Color'].default_value)
        else: nt.links.new(c, ia[0])
        cm = nt.nodes.new('ShaderNodeCombineColor')
        for j in range(3): nt.links.new(at.outputs['Fac'], cm.inputs[j])
        nt.links.new(cm.outputs[0], ia[1]); col = [o_ for o_ in mul.outputs if o_.type == 'RGBA'][0]
        al_ = src('Alpha', None); acm = nt.nodes.new('ShaderNodeCombineColor')
        if al_ is None:
            for j in range(3): acm.inputs[j].default_value = p.inputs['Alpha'].default_value
        else:
            for j in range(3): nt.links.new(al_, acm.inputs[j])
        tg = nt.nodes.new('ShaderNodeTexImage'); tg.name = 'TARGET'
        PASS[m.name] = (nt, out, em, col, acm.outputs[0], p)
RES = {}
def bake(name, typ, objs):
    im = bpy.data.images.new(f'bake_{name}', N, N, alpha=False, float_buffer=True)
    for mn, (nt, out, em, col, alc, p) in PASS.items():
        nt.nodes['TARGET'].image = im; nt.nodes.active = nt.nodes['TARGET']
        if typ == 'EMIT':
            nt.links.new(col if name == 'col' else alc, em.inputs['Color']); nt.links.new(em.outputs[0], out.inputs['Surface'])
        else: nt.links.new(p.outputs[0], out.inputs['Surface'])
    deselect()
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if typ == 'AO':
        sc.cycles.samples = 96
        for o in CARDS: o.hide_render = True
        bpy.ops.object.bake(type='AO', use_clear=True)
        for o in CARDS: o.hide_render = False
        sc.cycles.samples = 8
    else: bpy.ops.object.bake(type='EMIT', use_clear=True)
    a = np.empty(N * N * 4, np.float32); im.pixels.foreach_get(a); RES[name] = a.reshape(N, N, 4)[..., :3].copy(); bpy.data.images.remove(im)
    log('baked', name)
ALL = list(PARTS.values())
bake('col', 'EMIT', ALL); bake('alpha', 'EMIT', ALL)
bake('ao', 'AO', GAR + [PARTS['shoes']])
cover = (RES['col'].sum(-1) > 1e-6) | (RES['alpha'][..., 0] > 1e-6)
def fill(a, m):
    """push-pull: every empty texel takes the colour of the nearest islands (mips and filtering never see black)"""
    if m.all() or a.shape[0] <= 1: return a
    h, w = m.shape; mw = m.astype(np.float32)
    s = (a * mw[..., None]).reshape(h // 2, 2, w // 2, 2, -1).sum((1, 3)); c = mw.reshape(h // 2, 2, w // 2, 2).sum((1, 3))
    small = np.where(c[..., None] > 0, s / np.maximum(c, 1e-6)[..., None], 0); small = fill(small, c > 0)
    up = np.repeat(np.repeat(small, 2, 0), 2, 1); return np.where(m[..., None], a, up)
col = fill(RES['col'], cover); ao = fill(RES['ao'], cover)[..., 0]
def regm(name):
    x, y, w, h = REG[name]; m = np.zeros((N, N), bool); m[int(y * N):int((y + h) * N), int(x * N):int((x + w) * N)] = True; return m
aom = np.ones((N, N), np.float32)
clothm = regm('cloth') | regm('cloth2') | regm('shoes')
aom = np.where(clothm, .45 + .55 * np.clip(ao, 0, 1) ** .8, 1.0)   # (inner hems face the body at 1 cm: never full black)
col = col * aom[..., None]
alpha = RES['alpha'][..., 0]
cardm = regm('brows') | regm('lashes') | regm('hair')
alpha = np.where(cardm, alpha, 1.0)
def lin2srgb(a): a = np.clip(a, 0, 1); return np.where(a <= .0031308, a * 12.92, 1.055 * a ** (1 / 2.4) - .055)
rgba = np.concatenate([lin2srgb(col), alpha[..., None]], 2).astype(np.float32)
im = bpy.data.images.new('atlas', N, N, alpha=True); im.pixels.foreach_set(rgba.ravel()); im.filepath_raw = f'{B}/atlas.png'; im.file_format = 'PNG'; im.save()
bpy.data.images.remove(im); log('atlas written; covered', round(float(cover.mean()), 3))

# ---------------------------------------------------------------- final materials: one atlas, four looks (skin, cloth, eyes, hair cards)
atlas = bpy.data.images.load(f'{B}/atlas.png'); atlas.colorspace_settings.name = 'sRGB'; atlas.alpha_mode = 'STRAIGHT'
def final(name, rough, cards=False, spec=.5, double=False):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; p = principled(m)
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = atlas; t.interpolation = 'Linear'
    uvn = nt.nodes.new('ShaderNodeUVMap'); uvn.uv_map = 'UVMap'; nt.links.new(uvn.outputs[0], t.inputs[0])
    nt.links.new(t.outputs['Color'], p.inputs['Base Color']); p.inputs['Roughness'].default_value = rough
    p.inputs['Specular IOR Level'].default_value = spec; m.use_backface_culling = not (cards or double)   # (clothes: their inside shows at the hems and armholes)
    if cards:
        r_ = nt.nodes.new('ShaderNodeMath'); r_.operation = 'ROUND'; nt.links.new(t.outputs['Alpha'], r_.inputs[0]); nt.links.new(r_.outputs[0], p.inputs['Alpha'])
    return m
MAT = dict(skin=final(f'{WHO}_skin', .55), cloth=final(f'{WHO}_cloth', .85, spec=.3, double=True), eyes=final(f'{WHO}_eyes', .12),
           hair=final(f'{WHO}_hair', .6, cards=True, spec=.3))
KIND = dict(Human='skin', teeth='skin', tongue='skin', eyes='eyes', brows='hair', lashes='hair', hair='hair', shoes='cloth', top='cloth', bottom='cloth', top2='cloth')
for k, o in PARTS.items():
    o.data.materials.clear(); o.data.materials.append(MAT[KIND[k]])
    for p in o.data.polygons: p.use_smooth = True
    if 'src' in o.data.uv_layers: o.data.uv_layers.remove(o.data.uv_layers['src'])
    if 'pshade' in o.data.attributes: o.data.attributes.remove(o.data.attributes['pshade'])

# ---------------------------------------------------------------- one skinned mesh, the keys kept, then the GLB
deselect()
for o in PARTS.values(): o.select_set(True)
bpy.context.view_layer.objects.active = hum; bpy.ops.object.join()
body = hum; body.name = 'body'; body.data.name = f'{WHO}_body'
for md in list(body.modifiers):
    if md.type != 'ARMATURE': body.modifiers.remove(md)
am = next(md for md in body.modifiers if md.type == 'ARMATURE'); am.use_deform_preserve_volume = False
keys = [k.name for k in body.data.shape_keys.key_blocks[1:]]
for kb_ in body.data.shape_keys.key_blocks: kb_.value = 0
rig.name = WHO; rig.data.pose_position = 'REST'; rig.data.pose_position = 'POSE'
for pb in rig.pose.bones: pb.matrix_basis.identity()
log('body tris', tris(body), 'verts', len(body.data.vertices), 'keys', keys, 'bones', [b.name for b in rig.data.bones],
    'materials', [m.name for m in body.data.materials])
for o in list(sc.objects):
    if o not in (rig, body): bpy.data.objects.remove(o)
bpy.ops.wm.save_as_mainfile(filepath=f'{B}/{WHO}.blend')
deselect(); rig.select_set(True); body.select_set(True); bpy.context.view_layer.objects.active = rig
bpy.ops.export_scene.gltf(filepath=f'{B}/{WHO}_raw.glb', export_format='GLB', use_selection=True, export_apply=False,
                          export_yup=True, export_texcoords=True, export_normals=True, export_tangents=False,
                          export_materials='EXPORT', export_image_format='WEBP', export_image_quality=88,
                          export_skins=True, export_influence_nb=4, export_all_influences=False, export_def_bones=False,
                          export_morph=True, export_morph_normal=True, export_morph_tangent=False,
                          export_animations=False, export_lights=False, export_cameras=False, export_extras=False)
log('exported', f'{B}/{WHO}_raw.glb', round(os.path.getsize(f'{B}/{WHO}_raw.glb') / 1e6, 2), 'MB')
json.dump(dict(who=WHO, tris=tris(body), verts=len(body.data.vertices), keys=keys, bones=[b.name for b in rig.data.bones],
               materials=[m.name for m in body.data.materials], height=float(max((rig.matrix_world @ v.co).z for v in body.data.vertices))),
          open(f'{B}/info.json', 'w'), indent=1)
