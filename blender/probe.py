"""print the game_engine rig, the human's groups and modifiers (a look before building)"""
import sys, os
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import bpy
bpy.ops.wm.read_factory_settings(use_empty=True)
import mh, numpy as np
from mpfb.services.humanservice import HumanService
hum = mh.human(gender=1.0, years=45, weight=.9, muscle=.6, height=.9)
rig = HumanService.add_builtin_rig(hum, 'game_engine'); bpy.context.view_layer.update()
for b in rig.data.bones:
    print('BONE', b.name, b.parent.name if b.parent else '-', tuple(round(x,3) for x in b.head_local), tuple(round(x,3) for x in b.tail_local), 'roll?', tuple(round(x,2) for x in b.matrix_local.to_3x3().col[2]))
print('GROUPS', [g.name for g in hum.vertex_groups])
print('MODS', [(m.type, getattr(m,'vertex_group',None)) for m in hum.modifiers])
print('NV', len(hum.data.vertices), 'NF', len(hum.data.polygons))
print('KEYS', [k.name for k in hum.data.shape_keys.key_blocks] if hum.data.shape_keys else None)
print('OBJ', hum.location[:], hum.rotation_euler[:], rig.location[:], rig.rotation_euler[:], hum.parent)
