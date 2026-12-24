"""one quick look at a saved .blend: ./blender.sh -P shot.py -- src=build/haha/haha_fit.blend eye=0,-1.5,1.1 at=0,0,1.0 lens=50 out=build/x.png [key=laugh] [hide=top,bottom] [w=900 h=900 spp=48]"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import bpy
from mathutils import Vector
from util import args
import studio as ST
A = args(); bpy.ops.wm.open_mainfile(filepath=A['src'])
v = lambda s: Vector([float(x) for x in s.split(',')])
for o in bpy.context.scene.objects:
    if o.type == 'MESH':
        o.hide_render = o.name.split('.')[0] in A.get('hide', '').split(',')
        if o.data.shape_keys:
            for kb in o.data.shape_keys.key_blocks[1:]: kb.value = 1.0 if kb.name == A.get('key') else 0.0
ST.studio(centre=(0, 0, 1.0), scale=1.6)
cam = ST.camera('cam_shot', v(A['eye']), v(A['at']), float(A.get('lens', 50)))
ST.render(cam, A['out'], int(A.get('w', 900)), int(A.get('h', 900)), int(A.get('spp', 48)))
