// Extract the actual TaipeiWalk C321 in metre units. The movable doors are
// closed. Use one set of meshes for all three bays, and new Chinese signs.
import fs from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions([EXTMeshoptCompression])
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const path = resolve(process.argv[2] ?? '../TaipeiWalk', 'public/geo/train3.glb.bin');
const source = await io.readBinary(gunzipSync(fs.readFileSync(path)));
const doc = new Document();
const scene = doc.createScene();
const buf = doc.createBuffer();

function section(name, ids, rail = 0) {
  const points = [], normals = [], colors = [], finishes = [], triangles = [];
  for (const id of ids) {
    const prim = source.getRoot().listMeshes().find(m => m.getName() === 'm'+id).listPrimitives()[0];
    const position = prim.getAttribute('POSITION'), normal = prim.getAttribute('NORMAL');
    const color = prim.getAttribute('COLOR_0'), finish = prim.getAttribute('_FINISH');
    const index = prim.getIndices().getArray();
    const remap = new Map();
    for (let i=0; i<index.length; i+=3) {
      const j = index[i], kind = finish.getElement(j, [])[0];
      // Drop the original bilingual placards and clear the camera lane of
      // centre poles. Side stanchions, bench supports and handles stay.
      if (kind === 13 || kind === 17) continue;
      const [x,y] = position.getElement(j,[]);
      if (id === 124 && (y < 0 || kind === 1 || kind === 40)) continue;
      if ((id === 132 || (id === 134 && kind === 42)) && Math.abs(x - 9.76) < .4) continue;
      // Separate each pair of vertical poles and clamps. A near pole can
      // then fade without changing the lighting of the rest of the car.
      if (id === 132) {
        const z = (position.getElement(j,[])[2] + position.getElement(index[i+1],[])[2] +
          position.getElement(index[i+2],[])[2])/3;
        const fitting = kind !== 27 && Math.abs(Math.abs(z) - 1.19) < .17;
        if ((fitting ? Math.sign(z) : 0) !== rail) continue;
      }
      for (let k=i;k<i+3;k++) {
        const key = index[k];
        if (!remap.has(key)) {
          remap.set(key,points.length/3);
          const [x,y,z] = position.getElement(key,[]);
          points.push(x-9.76,y-.024,z);
          normals.push(...normal.getElement(key,[]));
          colors.push(...color.getElement(key,[]).slice(0,3));
          finishes.push(kind);
        }
        triangles.push(remap.get(key));
      }
    }
  }
  const attr = (type,a) => doc.createAccessor().setType(type).setBuffer(buf).setArray(a);
  if (points.length/3 > 65535) throw new Error('Use 32-bit indices for ' + name);
  const surface = doc.createPrimitive()
    .setAttribute('POSITION',attr('VEC3',Float32Array.from(points)))
    .setAttribute('NORMAL',attr('VEC3',Float32Array.from(normals)))
    .setAttribute('COLOR_0',attr('VEC3',Float32Array.from(colors)))
    .setAttribute('_FINISH',attr('SCALAR',Float32Array.from(finishes)))
    .setIndices(attr('SCALAR',Uint16Array.from(triangles)));
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(surface)));
  console.log(name,points.length/3,triangles.length/3);
}
section('Deck',[124]);
section('Saloon',[125,127,132,134]);
section('RailsFront',[132],1);
section('RailsBack',[132],-1);
section('Windows',[126,128]);
section('Dividers',[133]);
doc.createExtension(EXTMeshoptCompression).setRequired(true)
  .setEncoderOptions({method:EXTMeshoptCompression.EncoderMethod.QUANTIZE});
await io.write('public/models/car.glb',doc);
