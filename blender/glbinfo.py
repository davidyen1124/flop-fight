"""Print a GLB's structure: nodes, skin joints, meshes (primitives, morph target names, attributes), materials, images.
  python3 blender/glbinfo.py public/models/haha.glb"""
import json, struct, sys
for path in sys.argv[1:]:
    b = open(path, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n])
    print(path, len(b), 'bytes')
    for i, nd in enumerate(j['nodes']):
        print(' node', i, nd.get('name'), {k: v for k, v in nd.items() if k in ('children', 'mesh', 'skin', 'translation', 'rotation', 'scale')})
    for s in j.get('skins', []): print(' skin joints', [j['nodes'][k]['name'] for k in s['joints']], 'skeleton', s.get('skeleton'), 'ibm', s.get('inverseBindMatrices'))
    for m in j['meshes']:
        print(' mesh', m['name'], 'targetNames', m.get('extras', {}).get('targetNames'), 'weights', m.get('weights'))
        for p in m['primitives']: print('   prim mat', p.get('material'), 'attrs', sorted(p['attributes']), 'targets', len(p.get('targets', [])), [sorted(t) for t in p.get('targets', [])[:1]])
    for m in j['materials']: print(' material', m['name'], m.get('alphaMode', 'OPAQUE'), 'double' if m.get('doubleSided') else 'single', m.get('pbrMetallicRoughness'))
    print(' images', [(im.get('name'), im.get('mimeType')) for im in j.get('images', [])], 'extensions', j.get('extensionsUsed'))
