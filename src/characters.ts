import { Matrix4, Object3D, SkinnedMesh, Vector3, type Bone } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { BONES, type BoneName, type BonePositions } from './skeleton';
import type { PartName } from './parts';

/** Which ragdoll part drives each bone. */
export const BONE_PART: Record<BoneName, PartName> = {
  pelvis: 'pelvis', spine_01: 'belly', spine_02: 'belly', spine_03: 'chest', neck_01: 'head', head: 'head',
  clavicle_l: 'chest', upperarm_l: 'uarm_l', lowerarm_l: 'larm_l', hand_l: 'larm_l',
  clavicle_r: 'chest', upperarm_r: 'uarm_r', lowerarm_r: 'larm_r', hand_r: 'larm_r',
  thigh_l: 'thigh_l', calf_l: 'shin_l', foot_l: 'foot_l', ball_l: 'foot_l',
  thigh_r: 'thigh_r', calf_r: 'shin_r', foot_r: 'foot_r', ball_r: 'foot_r',
};

export interface CharacterAsset {
  root: Object3D;
  bones: { bone: Bone; part: PartName; bind: Matrix4 }[];
  positions: BonePositions;
}

let loader: GLTFLoader | null = null;

/** Start the download right away (WebKit didn't reuse preloads); parse later. */
export function fetchModel(url: string): Promise<ArrayBuffer | null> {
  return fetch(url).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
}

export async function parseCharacter(buf: ArrayBuffer | null): Promise<CharacterAsset | null> {
  if (!buf) return null;
  try {
    loader ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.parseAsync(buf, './');
    const root = gltf.scene;
    root.updateMatrixWorld(true);
    let skinned: SkinnedMesh | null = null;
    root.traverse((o) => { if ((o as SkinnedMesh).isSkinnedMesh && !skinned) skinned = o as SkinnedMesh; });
    if (!skinned) return null;
    const sk = (skinned as SkinnedMesh).skeleton;
    const bones: CharacterAsset['bones'] = [];
    const positions = {} as BonePositions;
    // The bind space can sit anywhere; the ragdoll wants the floor at y = 0. The root bone stands on the floor,
    // otherwise the balls of the feet are about 2.5 cm above it.
    const bindOf = (name: string) => {
      const i = sk.bones.findIndex((b) => b.name === name);
      return i < 0 ? null : new Matrix4().copy(sk.boneInverses[i]).invert();
    };
    const rootBind = bindOf('root');
    const ballBind = bindOf('ball_l');
    const floorY = rootBind ? new Vector3().setFromMatrixPosition(rootBind).y : ballBind ? new Vector3().setFromMatrixPosition(ballBind).y - 0.025 : 0;
    const lift = new Matrix4().makeTranslation(0, -floorY, 0);
    for (const name of BONES) {
      const i = sk.bones.findIndex((b) => b.name === name);
      if (i < 0) return null;
      // the bone's world transform in the bind pose, floor at y = 0
      const bind = lift.clone().multiply(new Matrix4().copy(sk.boneInverses[i]).invert());
      positions[name] = new Vector3().setFromMatrixPosition(bind);
      bones.push({ bone: sk.bones[i], part: BONE_PART[name], bind });
    }
    // bones the page doesn't drive (root etc.) stay where they are
    for (const b of sk.bones) if (!BONES.includes(b.name as BoneName)) { b.matrixAutoUpdate = false; b.matrixWorldAutoUpdate = false; }
    return { root, bones, positions };
  } catch {
    return null;
  }
}
