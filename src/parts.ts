// The ragdoll's body parts (no Rapier here, so the view loads without it).
export type PartName =
  | 'pelvis' | 'belly' | 'chest' | 'head'
  | 'uarm_l' | 'larm_l' | 'uarm_r' | 'larm_r'
  | 'thigh_l' | 'shin_l' | 'foot_l' | 'thigh_r' | 'shin_r' | 'foot_r';

export const PART_NAMES: PartName[] = [
  'pelvis', 'belly', 'chest', 'head', 'uarm_l', 'larm_l', 'uarm_r', 'larm_r',
  'thigh_l', 'shin_l', 'foot_l', 'thigh_r', 'shin_r', 'foot_r',
];
