import {
  BoxGeometry, CanvasTexture, CatmullRomCurve3, Group, Mesh, MeshStandardMaterial,
  Quaternion, SRGBColorSpace, TubeGeometry, Vector3,
} from 'three';
import type { CharacterAsset } from './characters';
import { benchZ } from './bag';
import type { Fighter } from './fighter';
import type { Game } from './game';
import type { BoneName } from './skeleton';

const down = new Vector3(0, -1, 0);
const up = new Vector3(0, 1, 0);
const unit = new Vector3(1, 1, 1);

// One woven market tote and one paper shopping bag with a transit motif.
function fabric(woven: boolean) {
  const c = document.createElement('canvas');
  c.width = 320; c.height = 256;
  const p = c.getContext('2d')!;
  if (woven) {
    const stripes = ['#00634d', '#20b695', '#fff6c6', '#cb182b', '#ff3744', '#0e479e', '#177edd', '#fff6c6'];
    stripes.forEach((color, i) => { p.fillStyle = color; p.fillRect(0, 32*i, 320, 32); });
    p.fillStyle = '#ffffff52';
    for (let i=0; i<320; i+=5) p.fillRect(i, 0, 1, 256);
    p.fillStyle = '#07131d40';
    for (let i=0; i<256; i+=5) p.fillRect(0, i, 320, 1);
    p.fillStyle = '#05694e';
    for (const x of [57, 239]) p.fillRect(x, 0, 24, 256);
  } else {
    p.fillStyle = '#fff6e5'; p.fillRect(0, 0, 320, 256);
    p.lineWidth = 17;
    p.strokeStyle = '#006c73'; p.beginPath(); p.arc(160, 121, 47, 0, Math.PI * 2); p.stroke();
    p.fillStyle = '#006c73'; p.fillRect(80, 112, 160, 18); p.fillRect(0, 223, 320, 33);
    p.fillStyle = '#eb522a'; p.fillRect(0, 207, 320, 8);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

export class BagView {
  readonly group = new Group();
  private load = new Vector3();
  private direction = new Vector3();
  private spin = new Quaternion();
  private reach?: (t: number) => void;

  constructor(readonly owner: Fighter) {
    const market = owner.who === 'tank';
    const body = new BoxGeometry(.36, .27, .14);
    const xyz = body.attributes.position;
    for (let i=0; i<xyz.count; i++) {
      xyz.setX(i, xyz.getX(i) * (1 + xyz.getY(i) * (market ? .88 : .28)));
    }
    const print = new MeshStandardMaterial({map: fabric(market), roughness: .84});
    const edge = new MeshStandardMaterial({color: market ? 0x076552 : 0xe0cab2});
    const cord = new MeshStandardMaterial({color: market ? 0x009265 : 0x16484c});
    const inner = new MeshStandardMaterial({color: 0x503827});
    const sack = new Mesh(body, [edge, edge, inner, edge, print, print]);
    sack.position.y = -.285;
    this.group.add(sack);
    for (const side of [-1, 1]) {
      const z = side * .068;
      const curve = new CatmullRomCurve3([
        new Vector3(-.108, -.16, z), new Vector3(-.078, -.037, z*.65),
        new Vector3(0, .008, z*.3), new Vector3(.078, -.037, z*.65), new Vector3(.108, -.16, z),
      ]);
      this.group.add(new Mesh(new TubeGeometry(curve, 16, market ? .012 : .008, 5), cord));
    }
    this.spin.setFromAxisAngle(up, market ? .31 : -.31);
    this.group.traverse(o => { o.castShadow = o.receiveShadow = true; });
  }

  update(game: Game) {
    const grip = this.group.position;
    const held = game.bagPose(this.owner, grip, this.load);
    this.direction.subVectors(this.load, grip);
    this.group.visible = this.direction.lengthSq() > .001;
    this.group.quaternion.setFromUnitVectors(down, this.direction.normalize()).multiply(this.spin);
    this.reach?.(held);
  }

  /** Fit a station commuter to the bench. Rotate each limb around its own
   * bind joint, keeping the hand on the handle as the passenger reaches out. */
  seat(asset: CharacterAsset) {
    const side = this.owner.who === 'tank' ? -1 : 1;
    const p = asset.positions;
    const yaw = new Quaternion().setFromAxisAngle(up, -side * 1.34);
    const base = new Vector3(side * 1.455, .55, benchZ(side < 0));
    const bones = new Map(asset.bones.map(({bone}) => {
      bone.matrixAutoUpdate = bone.matrixWorldAutoUpdate = false;
      return [bone.name, bone];
    }));
    const put = (key: BoneName, at: Vector3, q: Quaternion) =>
      bones.get(key)!.matrixWorld.compose(at, q, unit);
    const joint = (key: BoneName) => p[key].clone().sub(p.pelvis).applyQuaternion(yaw).add(base);
    const rotate = (from: BoneName, to: BoneName, direction: Vector3) =>
      new Quaternion().setFromUnitVectors(p[to].clone().sub(p[from]).normalize(), direction.normalize()).premultiply(yaw);
    const tip = (from: BoneName, to: BoneName, anchor: Vector3, q: Quaternion) =>
      p[to].clone().sub(p[from]).applyQuaternion(q).add(anchor);
    for (const k of ['pelvis','spine_01','spine_02','spine_03','neck_01','clavicle_l','clavicle_r'] as const) put(k, joint(k), yaw);
    const head = joint('head');
    const turn = new Quaternion().setFromAxisAngle(up, -side * .65);
    put('head', head, turn);
    for (const s of ['l','r'] as const) {
      const sign = s === 'l' ? 1 : -1;
      const thigh = `thigh_${s}` as const, shin = `calf_${s}` as const;
      const foot = `foot_${s}` as const, toe = `ball_${s}` as const;
      const hip = joint(thigh);
      const bend = rotate(thigh, shin, new Vector3(.07*sign, -.09, 1));
      const knee = tip(thigh, shin, hip, bend);
      const leg = rotate(shin, foot, new Vector3(.06*sign, -1, .15));
      const ankle = tip(shin, foot, knee, leg);
      ankle.y = .077;
      put(thigh, hip, bend); put(shin, knee, leg);
      put(foot, ankle, yaw); put(toe, tip(foot, toe, ankle, yaw), yaw);

      const arm = `upperarm_${s}` as const, fore = `lowerarm_${s}` as const, hand = `hand_${s}` as const;
      const shoulder = joint(arm);
      const rest = rotate(arm, fore, new Vector3(.14*sign, -1, .33));
      const wrist = rotate(fore, hand, new Vector3(-.39*sign, -.48, 1));
      const raised = rotate(arm, fore, new Vector3(.16*sign, -.46, 1));
      const lift = rotate(fore, hand, new Vector3(-.45*sign, .56, 1));
      const tucked = rotate(arm, fore, new Vector3(.56*sign, -.9, .51));
      const hold = rotate(fore, hand, new Vector3(.25*sign, .85, .16));
      const q = new Quaternion(), r = new Quaternion();
      let last = -1;
      const pose = (t: number) => {
        if (last === t) return;
        last = t;
        // Reach into the aisle, then pull the handle back over the lap.
        if (t < .7) {
          q.slerpQuaternions(rest, raised, t/.7);
          r.slerpQuaternions(wrist, lift, t/.7);
        } else {
          q.slerpQuaternions(raised, tucked, (t-.7)/.3);
          r.slerpQuaternions(lift, hold, (t-.7)/.3);
        }
        const elbow = tip(arm, fore, shoulder, q);
        put(arm, shoulder, q); put(fore, elbow, r);
        put(hand, tip(fore, hand, elbow, r), r);
      };
      pose(0);
      if (sign === side) this.reach = pose;
    }
    asset.root.traverse(o => { o.frustumCulled = false; o.receiveShadow = true; });
  }
}
