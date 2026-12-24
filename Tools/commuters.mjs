// Run from this checkout with TaipeiWalk's Blender build beside it. No station assets
// or dependencies are needed at runtime. Keep its real bind points, eyelids and speech shapes.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, EXTTextureWebP } from '@gltf-transform/extensions';
import { MeshoptEncoder } from 'meshoptimizer';
import { Matrix4, Quaternion, Vector3 } from 'three';

const game = process.cwd();
const station = resolve(process.argv[2] ?? '../TaipeiWalk');
process.chdir(station); // TaipeiWalk's blender() reads the original packed build by relative path.
const { blender } = await import(resolve(station, 'tools/people/records.mjs'));
const data = readFileSync('public/crowd/RideHands.bytes');
const rig = new Float32Array(data.buffer, data.byteOffset, data.length / 4);
function pivots(model) {
  if (rig[0] !== 20362) throw Error('Unexpected MRT rig version');
  let k = 2;
  for (let i = 0; i < rig[1]; i++) {
    const n = rig[k+2], grips = rig[k+3];
    k += 5;
    if (model === i) return Array.from({length:n}, (_, j) => new Vector3().fromArray(rig, k + 3*j));
    k += 3*n + 2*grips*(4 + 21*7);
  }
  throw Error('Missing bind pose');
}

// Preserve the station's +Z forward. In Flop Fight the +X arm is called left.
// Merge each finger chain into its hand. Rapier drives the forearm and hand together.
const joints = {
  pelvis:0, spine_01:1, spine_02:2, spine_03:3, neck_01:4, head:5,
  clavicle_l:7, upperarm_l:8, lowerarm_l:9, hand_l:10,
  clavicle_r:36, upperarm_r:37, lowerarm_r:38, hand_r:39,
  thigh_l:31, calf_l:32, foot_l:33, ball_l:35,
  thigh_r:60, calf_r:61, foot_r:62, ball_r:64,
};
const indices = Object.values(joints);
function mapJoint(i) {
  if (i === 6) i = 5;
  if (i >= 11 && i <= 30) i = 10;
  if ((i >= 40 && i <= 59) || i === 65) i = 39;
  if (i === 34 || i === 63) i--;
  const index = indices.indexOf(i);
  if (index < 0) throw Error('Unknown bone ' + i);
  return index;
}

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions([EXTTextureWebP, EXTMeshoptCompression])
  .registerDependencies({'meshopt.encoder':MeshoptEncoder});
const cast = [
  ['aunt','mrt24','Rider24',1.54], ['rider','player','Player',1.68],
  ['seat-left','mrt0','Rider0',1.55], ['seat-right','mrt10','Rider10',1.67],
];
for (const [name, model, atlas, height] of cast) {
  if (process.argv.includes('--seats') && !name.startsWith('seat-')) continue;
  const config = JSON.parse(readFileSync('art/people/blender/build/out/' + model + '/info.json'));
  const bind = pivots(config.rig);
  const {P,N,UV,J,W,B,M,I,n,part} = blender(model,0);
  // The underlying waist is a disconnected skin patch entirely inside
  // the sweater. Omit its faces so twisting the torso cannot expose it.
  const triangles = [];
  const waist = v => part[v] === 1 && Math.abs(P[3*v]) < .205 && Math.abs(P[3*v+1]-bind[0].y) < .162;
  for (let i=0; i<I.length; i+=3) {
    if (name === 'aunt' && waist(I[i]) && waist(I[i+1]) && waist(I[i+2])) continue;
    triangles.push(I[i], I[i+1], I[i+2]);
  }
  const ys = P.filter((_,i) => i%3===1);
  const floor = Math.min(...ys);
  const scale = height/(Math.max(...ys)-floor);
  const fit = v => v.sub(new Vector3(0,floor,0)).multiplyScalar(scale);
  // The passengers' rest elbows are bent to hold a phone. Unbend the skin and wrist
  // around the elbow so zero motor angle means a straight jab on both characters.
  const arms = [9,38].map(e => {
    const elbow = bind[e];
    const fore = bind[e+1].clone().sub(elbow);
    const rot = new Quaternion().setFromUnitVectors(fore.clone().normalize(), elbow.clone().sub(bind[e-1]).normalize());
    bind[e+1].copy(elbow).add(fore.applyQuaternion(rot));
    return {elbow, rot, start:mapJoint(e)};
  });
  for (let i=0; i<n; i++) {
    const weights = new Map();
    for (let k=i*4; k<i*4+4; k++) {
      if (!W[k]) continue;
      const j = mapJoint(J[k]);
      weights.set(j,(weights.get(j)??0)+W[k]);
    }
    J.fill(0,i*4,i*4+4); W.fill(0,i*4,i*4+4);
    let slot = i*4;
    for (const [joint,w] of weights) { J[slot]=joint; W[slot++]=w; }
    const p = new Vector3().fromArray(P,3*i);
    const normal = new Vector3().fromArray(N,3*i);
    for (const {elbow,rot,start} of arms) {
      const weight = (weights.get(start)??0) + (weights.get(start+1)??0);
      if (!weight) continue;
      const q = new Quaternion().slerp(rot,weight);
      p.sub(elbow).applyQuaternion(q).add(elbow);
      normal.applyQuaternion(q);
    }
    // Tuck the waistband just inside the sweater through deep hip bends.
    if (part[i] === 5 && p.y > bind[0].y - .055) {
      const tuck = Math.min(1,(p.y-bind[0].y + .055)/.075);
      p.z += (bind[0].z-p.z)*.21*tuck;
      p.x *= 1-.12*tuck;
    }
    fit(p).toArray(P,3*i);
    normal.normalize().toArray(N,3*i);
    UV[2*i+1]=1-UV[2*i+1];
  }
  const doc = new Document(), buffer = doc.createBuffer(), scene = doc.createScene();
  const attr = (type,array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const root = doc.createNode('root');
  scene.addChild(root);
  const skin = doc.createSkin(name).setSkeleton(root).addJoint(root);
  const inverse = new Matrix4().toArray();
  for (const [key,j] of Object.entries(joints)) {
    const point = fit(bind[j]);
    const bone = doc.createNode(key).setTranslation(point.toArray());
    root.addChild(bone);
    skin.addJoint(bone);
    inverse.push(...new Matrix4().makeTranslation(point).invert().toArray());
  }
  skin.setInverseBindMatrices(attr('MAT4',new Float32Array(inverse)));
  doc.createExtension(EXTTextureWebP).setRequired(true);
  const texture = doc.createTexture(name).setMimeType('image/webp').setImage(new Uint8Array(readFileSync('public/crowd/'+atlas+'.webp')));
  const material = doc.createMaterial(name).setBaseColorTexture(texture).setMetallicFactor(0).setRoughnessFactor(0.81)
    .setDoubleSided(true).setAlphaMode('MASK').setAlphaCutoff(0.29);
  const prim = doc.createPrimitive().setIndices(attr('SCALAR',Uint16Array.from(triangles))).setMaterial(material)
    .setAttribute('POSITION',attr('VEC3',P)).setAttribute('NORMAL',attr('VEC3',N))
    .setAttribute('TEXCOORD_0',attr('VEC2',UV)).setAttribute('WEIGHTS_0',attr('VEC4',W))
    .setAttribute('JOINTS_0',attr('VEC4',J.map((v,i)=>W[i]?v+1:0)));
  // The MRT duel dyes the elder's sweater rose. Keep her skin and grey hair separate
  // and compensate for the carriage lighting on both travellers.
  const colors = new Uint8Array(3*n);
  for (let i = 0; i < n; i++) {
    const tint = part[i] === 4 && name === 'aunt' ? [254,53,85] :
      part[i] === 1 ? [175,177,185] : part[i] === 3 ? [148,148,148] : [255,255,255];
    colors.set(tint, 3*i);
  }
  prim.setAttribute('COLOR_0',attr('VEC3',colors).setNormalized(true));
  for (const delta of [B,M]) {
    prim.addTarget(doc.createPrimitiveTarget().setAttribute('POSITION',attr('VEC3',delta.map(v=>v*scale))));
  }
  const mesh = doc.createMesh(name).addPrimitive(prim).setWeights([0,0]).setExtras({targetNames:['blink','laugh']});
  scene.addChild(doc.createNode(name).setMesh(mesh).setSkin(skin));
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({method:EXTMeshoptCompression.EncoderMethod.QUANTIZE});
  await io.write(resolve(game,'public/models/'+name+'.glb'),doc);
  console.log(name,n,'vertices',triangles.length/3,'triangles');
}
