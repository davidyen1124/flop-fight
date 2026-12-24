// Bind-pose bone positions from the shipped GLBs, floor at y = 0 (the same rule as src/characters.ts), for the
// headless sim.
import fs from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { Matrix4, Vector3 } from 'three';
import { BONES, type BonePositions } from '../src/skeleton';

export async function glbSkeleton(file: string): Promise<BonePositions | undefined> {
  if (!fs.existsSync(file)) return undefined;
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read(file);
  const skin = doc.getRoot().listSkins()[0];
  if (!skin) return undefined;
  const ibm = skin.getInverseBindMatrices()!;
  const bind = new Map<string, Vector3>();
  skin.listJoints().forEach((j, i) => {
    const m = new Matrix4().fromArray(ibm.getElement(i, new Array(16)) as number[]).invert();
    bind.set(j.getName(), new Vector3().setFromMatrixPosition(m));
  });
  const floorY = bind.get('root')?.y ?? (bind.get('ball_l') ? bind.get('ball_l')!.y - 0.025 : 0);
  const out = {} as BonePositions;
  for (const name of BONES) {
    const p = bind.get(name);
    if (!p) return undefined;
    out[name] = p.clone().setY(p.y - floorY);
  }
  return out;
}
