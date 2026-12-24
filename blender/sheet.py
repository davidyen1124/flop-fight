"""Review renders of one person (docs/ASSETS.md): full body front / side / three-quarter from the game camera's
distance (8.5 m, 35 mm, cropped round the person), the head close up neutral and with each face key at 1.0, the fist,
and the test pose (one arm in guard with the elbow at 140 degrees, the other punching with the shoulder up 90, the spine
40 degrees back laughing, a knee at 90) from the front and three-quarter. Cycles on the Metal GPU.
  ./blender.sh -P sheet.py -- who=haha [src=../public/models/haha.glb | build/haha/haha_fit.blend] [spp=128] [only=body,face,pose,fist]
-> build/<who>/sheet/*.png; then sheet_compose.py -> .qa/3d/<who>.png"""
import os, sys, math, json
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import bpy
import numpy as np
from mathutils import Vector, Matrix
from bpy_extras.object_utils import world_to_camera_view
from util import args
import studio as ST

A = args(); WHO = A.get('who', 'haha'); SRC = os.path.abspath(A.get('src', f'{HERE}/../public/models/{WHO}.glb'))
ONLY = set(A.get('only', 'body,face,pose,fist').split(',')); SPP = int(A.get('spp', 128))
OUT = f'{HERE}/build/{WHO}/sheet'; os.makedirs(OUT, exist_ok=True)
if SRC.endswith('.glb'):
    # the shipped file itself (meshopt and quantization decoded by Blender's importer): what the page will draw
    bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=SRC)
    for m in bpy.data.materials:
        if m.use_nodes and any(n.type == 'TEX_IMAGE' for n in m.node_tree.nodes):
            for n in m.node_tree.nodes:
                if n.type == 'TEX_IMAGE': n.interpolation = 'Linear'
else: bpy.ops.wm.open_mainfile(filepath=SRC)
sc = bpy.context.scene
def log(*a): print('sheet', WHO, *a, flush=True)
rig = next(o for o in sc.objects if o.type == 'ARMATURE')
meshes = [o for o in sc.objects if o.type == 'MESH' and not o.get('studio')]
for o in meshes:
    o.hide_render = False
    if o.data.shape_keys:
        for kb in o.data.shape_keys.key_blocks[1:]: kb.value = 0
def upd(): bpy.context.view_layer.update()
def bbox():
    dg = bpy.context.evaluated_depsgraph_get(); pts = []
    for o in meshes:
        e = o.evaluated_get(dg); m = e.to_mesh(); a = np.empty(len(m.vertices) * 3, np.float32); m.vertices.foreach_get('co', a)
        pts.append(a.reshape(-1, 3) @ np.array(o.matrix_world)[:3, :3].T + np.array(o.matrix_world)[:3, 3]); e.to_mesh_clear()
    return np.concatenate(pts)
def crop_box(cam, pts, w, h, pad=.08):
    uv = np.array([world_to_camera_view(sc, cam, Vector(p))[:2] for p in pts[::7]])
    x0, y0 = uv.min(0); x1, y1 = uv.max(0); dx, dy = (x1 - x0) * pad + .01, (y1 - y0) * pad + .01
    return [int(max(0, (x0 - dx) * w)), int(max(0, (1 - y1 - dy) * h)), int(min(w, (x1 + dx) * w)), int(min(h, (1 - y0 + dy) * h))]
crops = {}
pts = bbox(); H = float(pts[:, 2].max()); log('height', round(H, 3))
ST.studio(centre=(0, 0, H * .55), scale=1.6)

if 'body' in ONLY:
    for name, ang in (('front', 0), ('side', 90), ('34', 40)):
        a = math.radians(ang); eye = Vector((8.5 * math.sin(a), -8.5 * math.cos(a), 1.55)); tgt = Vector((0, 0, H * .52))
        cam = ST.camera(f'cam_{name}', eye, tgt, 35); w, h = 3840, 2560
        ST.render(cam, f'{OUT}/body_{name}.png', w, h, SPP); crops[f'body_{name}'] = crop_box(cam, pts, w, h)

eyes = next((o for o in meshes if o.name.startswith('eyes')), None)
body = next(o for o in meshes if o.data.shape_keys)
keys = [kb.name for kb in body.data.shape_keys.key_blocks[1:]]
if 'face' in ONLY:
    hb = rig.data.bones['head']; hc = (rig.matrix_world @ hb.head_local + rig.matrix_world @ hb.tail_local) / 2 + Vector((0, -.02, -.01))
    cam = ST.camera('cam_face', hc + Vector((0, -.8, .02)), hc, 85); cam34 = ST.camera('cam_face34', hc + Vector((.48, -.64, .06)), hc, 85)
    far = ST.camera('cam_far', Vector((0, -8.5, 1.55)), Vector((0, 0, H * .52)), 35)
    for e in ['neutral'] + keys:
        for o in meshes:
            if o.data.shape_keys:
                for kb in o.data.shape_keys.key_blocks[1:]: kb.value = 1.0 if kb.name == e else 0.0
        ST.render(cam, f'{OUT}/face_{e}.png', 720, 720, SPP)
        if e in ('neutral', 'laugh', 'grin'): ST.render(cam34, f'{OUT}/face34_{e}.png', 720, 720, SPP)
        ST.render(far, f'{OUT}/far_{e}.png', 1920, 1280, 64)
        # the head as the game camera sees it (8.5 m, 35 mm, 1920 px across): a 64 px crop, shown blown up
        hp = world_to_camera_view(sc, far, hc); crops[f'far_{e}'] = [int(hp.x * 1920) - 40, int((1 - hp.y) * 1280) - 46, int(hp.x * 1920) + 40, int((1 - hp.y) * 1280) + 34]
    for o in meshes:
        if o.data.shape_keys:
            for kb in o.data.shape_keys.key_blocks[1:]: kb.value = 0

PB = rig.pose.bones
Y = Vector((0, 1, 0))
def rot_about(pb, R, pivot):
    pb.matrix = Matrix.Translation(pivot) @ R.to_4x4() @ Matrix.Translation(-pivot) @ pb.matrix; upd()
def aim(pb, d):
    cur = (pb.matrix.to_3x3() @ Y).normalized(); rot_about(pb, cur.rotation_difference(d.normalized()).to_matrix(), pb.matrix.translation.copy())
def bend(pb, deg, axis): rot_about(pb, Matrix.Rotation(math.radians(deg), 3, Vector(axis).normalized()), pb.matrix.translation.copy())
def bdir(pb): return (pb.matrix.to_3x3() @ Y).normalized()
def test_pose():
    import pose_lib; pose_lib.test_pose(rig, log=log)
def activate_pose():
    bpy.ops.object.select_all(action='DESELECT'); rig.select_set(True); bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='POSE')

if 'fist' in ONLY:
    for s, sx in (('l', 1),):
        hp = rig.matrix_world @ rig.data.bones[f'hand_{s}'].head_local; ha = bdir(PB[f'hand_{s}'])
        c = hp + ha * .06
        cam = ST.camera('cam_fist', c + Vector((sx * .18, -.42, .1)), c, 85); ST.render(cam, f'{OUT}/fist.png', 600, 600, SPP)
        cam = ST.camera('cam_fist2', c + Vector((sx * .25, .3, -.2)), c, 85); ST.render(cam, f'{OUT}/fist2.png', 600, 600, SPP)
if 'pose' in ONLY:
    test_pose(); bpy.ops.object.mode_set(mode='OBJECT'); pp = bbox()
    for name, eye in (('front', (0, -3.6, 1.2)), ('34', (2.6, -2.6, 1.6)), ('back34', (-2.4, 2.4, 1.5))):
        cam = ST.camera(f'cam_pose_{name}', Vector(eye), Vector((0, 0, H * .5)), 40); w, h = 1600, 1600
        ST.render(cam, f'{OUT}/pose_{name}.png', w, h, SPP); crops[f'pose_{name}'] = crop_box(cam, pp, w, h, .05)
    # the shoulder and elbow close up (where skinning tears first)
    sh = rig.matrix_world @ rig.data.bones['upperarm_l'].head_local
    pbm = PB['lowerarm_l'].matrix.translation
    cam = ST.camera('cam_elbow', pbm + Vector((.5, -.55, .25)), (pbm + PB['upperarm_l'].matrix.translation) / 2, 50)
    ST.render(cam, f'{OUT}/pose_shoulder.png', 900, 900, SPP)
    cam = ST.camera('cam_knee', PB['calf_l'].matrix.translation + Vector((.9, -.5, .2)), PB['calf_l'].matrix.translation, 50)
    ST.render(cam, f'{OUT}/pose_knee.png', 900, 900, SPP)
json.dump(dict(crops=crops, keys=keys, height=H), open(f'{OUT}/crops.json', 'w'))
log('done')
