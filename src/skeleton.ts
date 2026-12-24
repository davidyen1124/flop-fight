import { Vector3 } from 'three';

/** Bone names the page drives (MPFB game_engine rig, trimmed). */
export const BONES = [
  'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head',
  'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
  'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
  'thigh_l', 'calf_l', 'foot_l', 'ball_l',
  'thigh_r', 'calf_r', 'foot_r', 'ball_r',
] as const;
export type BoneName = (typeof BONES)[number];
export type BonePositions = Record<BoneName, Vector3>;

export const BONE_PARENT: Record<BoneName, BoneName | null> = {
  pelvis: null, spine_01: 'pelvis', spine_02: 'spine_01', spine_03: 'spine_02', neck_01: 'spine_03', head: 'neck_01',
  clavicle_l: 'spine_03', upperarm_l: 'clavicle_l', lowerarm_l: 'upperarm_l', hand_l: 'lowerarm_l',
  clavicle_r: 'spine_03', upperarm_r: 'clavicle_r', lowerarm_r: 'upperarm_r', hand_r: 'lowerarm_r',
  thigh_l: 'pelvis', calf_l: 'thigh_l', foot_l: 'calf_l', ball_l: 'foot_l',
  thigh_r: 'pelvis', calf_r: 'thigh_r', foot_r: 'calf_r', ball_r: 'foot_r',
};

/** Build proportions for a person. Character frame: faces +Z, left is +X, feet on y = 0. */
export interface Build {
  height: number;
  /** Shoulder/hip width multiplier. */
  width: number;
  /** Limb thickness multiplier. */
  girth: number;
  /** Belly radius in metres. */
  belly: number;
  /** Head radius in metres. */
  head: number;
  /** Total mass in kg. */
  mass: number;
}

const ARM_DOWN = (40 * Math.PI) / 180;

/** A stand-in skeleton in the A-pose the GLBs use (arms 40° below horizontal). */
export function standinSkeleton(b: Build): BonePositions {
  const s = b.height / 1.75;
  const w = b.width;
  const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
  const p: Partial<BonePositions> = {
    pelvis: v(0, 0.98 * s, 0),
    spine_01: v(0, 1.06 * s, -0.01 * s),
    spine_02: v(0, 1.19 * s, -0.015 * s),
    spine_03: v(0, 1.32 * s, -0.02 * s),
    neck_01: v(0, 1.49 * s, -0.02 * s),
    head: v(0, 1.57 * s, 0),
  };
  for (const side of [1, -1] as const) {
    const k = side === 1 ? 'l' : 'r';
    const d = v(side * Math.cos(ARM_DOWN), -Math.sin(ARM_DOWN), 0);
    const sh = v(side * 0.19 * s * w, 1.445 * s, -0.025 * s);
    const el = sh.clone().addScaledVector(d, 0.29 * s);
    const wr = el.clone().addScaledVector(d, 0.255 * s);
    p[`clavicle_${k}`] = v(side * 0.03 * s, 1.45 * s, 0.01 * s);
    p[`upperarm_${k}`] = sh;
    p[`lowerarm_${k}`] = el;
    p[`hand_${k}`] = wr;
    const hip = v(side * 0.095 * s * w, 0.93 * s, 0);
    p[`thigh_${k}`] = hip;
    p[`calf_${k}`] = v(side * 0.1 * s * w, 0.5 * s, 0.01 * s);
    p[`foot_${k}`] = v(side * 0.1 * s * w, 0.085 * s, -0.025 * s);
    p[`ball_${k}`] = v(side * 0.105 * s * w, 0.025 * s, 0.12 * s);
  }
  return p as BonePositions;
}

export const BUILDS: Record<'tank' | 'noodle' | 'ref', Build> = {
  tank: { height: 1.54, width: 0.92, girth: 1.06, belly: 0.153, head: 0.112, mass: 78 },
  noodle: { height: 1.68, width: 1.03, girth: 0.96, belly: 0.13, head: 0.112, mass: 64 },
  ref: { height: 1.75, width: 1.02, girth: 1.0, belly: 0.15, head: 0.112, mass: 80 },
};
