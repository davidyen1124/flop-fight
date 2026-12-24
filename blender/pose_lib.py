"""The test pose (the page's hard bends), used by sheet.py: the spine 40 degrees back, the head
thrown back laughing; one arm in guard (upper arm up and forward, elbow 140), the other punching (shoulder up 90,
elbow straight); one knee at 90, the other leg back. Directions are in the armature's own space (the bind pose faces
-Y): a rig turned in the world turns its pose with it. mirror=True swaps the sides (the guard on the right)."""
import math
import bpy
from mathutils import Vector, Matrix

Y = Vector((0, 1, 0))


def test_pose(rig, mirror=False, log=print):
    bpy.ops.object.select_all(action='DESELECT'); rig.select_set(True); bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='POSE'); PB = rig.pose.bones
    def upd(): bpy.context.view_layer.update()
    def rot_about(pb, R, pivot):
        pb.matrix = Matrix.Translation(pivot) @ R.to_4x4() @ Matrix.Translation(-pivot) @ pb.matrix; upd()
    def aim(pb, d):
        cur = (pb.matrix.to_3x3() @ Y).normalized(); rot_about(pb, cur.rotation_difference(d.normalized()).to_matrix(), pb.matrix.translation.copy())
    def bend(pb, deg, axis): rot_about(pb, Matrix.Rotation(math.radians(deg), 3, Vector(axis).normalized()), pb.matrix.translation.copy())
    def bdir(pb): return (pb.matrix.to_3x3() @ Y).normalized()
    g, p = ('r', 'l') if mirror else ('l', 'r'); sx = -1 if mirror else 1   # guard side, punch side, x flip
    for b in ('spine_01', 'spine_02', 'spine_03'): bend(PB[b], -13.3, (1, 0, 0))
    bend(PB['neck_01'], -12, (1, 0, 0)); bend(PB['head'], -14, (1, 0, 0))
    up = bdir(PB[f'upperarm_{g}'])
    aim(PB[f'upperarm_{g}'], Vector((.75 * sx, -.6, .0))); ua = bdir(PB[f'upperarm_{g}'])
    ax = ua.cross(Vector((0, 0, 1))).normalized(); fa = Matrix.Rotation(math.radians(-140), 3, ax) @ ua
    if fa.z < 0: fa = Matrix.Rotation(math.radians(140), 3, ax) @ ua
    aim(PB[f'lowerarm_{g}'], fa); aim(PB[f'hand_{g}'], fa)
    log('guard: shoulder', round(math.degrees(up.angle(ua))), 'elbow', round(math.degrees(ua.angle(bdir(PB[f'lowerarm_{g}'])))))
    up = bdir(PB[f'upperarm_{p}']); d = Vector((-.12 * sx, -1, .04))
    aim(PB[f'upperarm_{p}'], d); aim(PB[f'lowerarm_{p}'], d); aim(PB[f'hand_{p}'], d)
    log('punch: shoulder', round(math.degrees(up.angle(bdir(PB[f'upperarm_{p}'])))))
    bend(PB[f'thigh_{g}'], 50, (1, 0, 0)); bend(PB[f'calf_{g}'], -90, (1, 0, 0))
    log('knee', round(math.degrees(bdir(PB[f'thigh_{g}']).angle(bdir(PB[f'calf_{g}'])))))
    bend(PB[f'thigh_{p}'], -18, (1, 0, 0)); bend(PB[f'calf_{p}'], -12, (1, 0, 0))
    bpy.ops.object.mode_set(mode='OBJECT')
