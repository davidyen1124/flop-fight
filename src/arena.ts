import RAPIER from '@dimforge/rapier3d-compat';
import { GROUP_WORLD } from './ragdoll';
import { CAR, BAYS, DISPLAYS, END } from './cabin';

export const worldGroups = ((GROUP_WORLD & 0xffff) << 16) | 0xffff;

export function buildArena(world: RAPIER.World) {
  const fixed = (desc: RAPIER.ColliderDesc) => world.createCollider(desc.setCollisionGroups(worldGroups).setSolverGroups(worldGroups));
  const box = (x: number, y: number, z: number, hx: number, hy: number, hz: number, bounce = 0.23) =>
    fixed(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setRestitution(bounce));
  const { wall, roof, seat, edge, partition } = CAR;
  box(0, -0.25, 0, wall, 0.25, END, 0.05).setFriction(0.9);
  box(0, roof + 0.12, 0, wall, 0.12, END, 0.36);
  for (const z of DISPLAYS) box(0, 2.27, z, .82, .16, .065);
  for (const side of [-1, 1]) {
    box(side * (wall + 0.15), roof / 2, 0, 0.15, roof / 2, END);
    box(0, roof / 2, side * (END + 0.15), wall, roof / 2, 0.15);
    for (const bay of BAYS) for (const dir of [-1, 1]) {
      const z = bay + dir * partition;
      const centre = side * (wall + edge) / 2;
      const width = (wall - edge) / 2;
      // Bench, backrest, safety glass, and the rounded steel grab pole.
      box(centre, seat / 2, z + dir * 0.82, width, seat / 2, 0.82, 0.15);
      box(side * (wall - 0.17), 0.70, z + dir * 0.82, 0.17, 0.26, 0.82);
      box(centre, 1.08, z, width, 0.83, 0.025);
      fixed(RAPIER.ColliderDesc.cylinder(roof / 2, 0.038).setTranslation(side * 0.99, roof / 2, z).setRestitution(0.42));
    }
  }
}
