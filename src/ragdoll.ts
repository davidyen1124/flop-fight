import RAPIER from '@dimforge/rapier3d-compat';
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { BonePositions, Build } from './skeleton';

export { PART_NAMES, type PartName } from './parts';
import { PART_NAMES, type PartName } from './parts';

export interface Part {
  name: PartName;
  body: RAPIER.RigidBody;
  colliders: RAPIER.Collider[];
  mass: number;
  /** Centre at bind, character frame. */
  bindPos: Vector3;
  /** Visual description (character frame). */
  shape: 'capsule' | 'box' | 'ball';
  axis: Vector3;
  len: number;
  radius: number;
  half: Vector3;
  /** Fist ball (forearms only): centre offset in body frame and radius. */
  fist?: { offset: Vector3; radius: number };
  /** Velocity of the part centre before the last physics step. */
  prevVel: Vector3;
}

interface Joint {
  key: PartName;
  child: Part;
  parent: Part;
  stiff: number;
  limit: number;
  /** Ball joints: child rotation in the parent's frame. */
  target: Quaternion;
  /** Hinges: bend angle about the hinge axis. */
  angle: number;
  hinge: boolean;
  joint: RAPIER.ImpulseJoint;
  last: number[];
}

export const GROUP_WORLD = 0x0001;
export const groupFor = (index: number) => 0x0004 << index;
const ALL = 0xffff;
const groups = (member: number, filter: number) => ((member & 0xffff) << 16) | (filter & 0xffff);

const MASS_SHARE: Record<PartName, number> = {
  pelvis: 0.14, belly: 0.14, chest: 0.2, head: 0.08,
  uarm_l: 0.03, larm_l: 0.025, uarm_r: 0.03, larm_r: 0.025,
  thigh_l: 0.1, shin_l: 0.045, foot_l: 0.015, thigh_r: 0.1, shin_r: 0.045, foot_r: 0.015,
};

const JOINTS: { key: PartName; parent: PartName; stiff: number; limit: number }[] = [
  { key: 'belly', parent: 'pelvis', stiff: 1.2, limit: 0.75 },
  { key: 'chest', parent: 'belly', stiff: 1.2, limit: 0.75 },
  { key: 'head', parent: 'chest', stiff: 0.7, limit: 0.95 },
  { key: 'uarm_l', parent: 'chest', stiff: 0.8, limit: 2.7 },
  { key: 'larm_l', parent: 'uarm_l', stiff: 0.6, limit: 2.6 },
  { key: 'uarm_r', parent: 'chest', stiff: 0.8, limit: 2.7 },
  { key: 'larm_r', parent: 'uarm_r', stiff: 0.6, limit: 2.6 },
  { key: 'thigh_l', parent: 'pelvis', stiff: 1.1, limit: 1.9 },
  { key: 'shin_l', parent: 'thigh_l', stiff: 0.9, limit: 2.6 },
  { key: 'foot_l', parent: 'shin_l', stiff: 0.5, limit: 0.8 },
  { key: 'thigh_r', parent: 'pelvis', stiff: 1.1, limit: 1.9 },
  { key: 'shin_r', parent: 'thigh_r', stiff: 0.9, limit: 2.6 },
  { key: 'foot_r', parent: 'shin_r', stiff: 0.5, limit: 0.8 },
];

/** Motor stiffness (1/s², acceleration-based) at joint stiffness 1. */
const KP = 900;
const AXES = [RAPIER.JointAxis.AngX, RAPIER.JointAxis.AngY, RAPIER.JointAxis.AngZ];

const _q1 = new Quaternion();
const _q2 = new Quaternion();
const _v1 = new Vector3();
const _v2 = new Vector3();
const _v3 = new Vector3();
const _m1 = new Matrix4();
const _m2 = new Matrix4();
const Y = new Vector3(0, 1, 0);

export const qOf = (r: RAPIER.Rotation, out = new Quaternion()) => out.set(r.x, r.y, r.z, r.w);
export const vOf = (t: RAPIER.Vector, out = new Vector3()) => out.set(t.x, t.y, t.z);

/** Rotation vector (axis × angle) of q, shortest way round. */
export function rotVec(q: Quaternion, out: Vector3) {
  let { x, y, z, w } = q;
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const s = Math.hypot(x, y, z);
  if (s < 1e-6) return out.set(2 * x, 2 * y, 2 * z);
  const a = 2 * Math.atan2(s, w);
  return out.set((x / s) * a, (y / s) * a, (z / s) * a);
}

export interface LimbBind {
  upper: Vector3; // bind direction of the upper segment
  hinge: Vector3; // bind hinge axis of the lower joint
}

export class Ragdoll {
  parts = {} as Record<PartName, Part>;
  joints: Joint[] = [];
  jointByKey = {} as Record<PartName, Joint>;
  limbs = {} as Record<'armL' | 'armR' | 'legL' | 'legR', LimbBind>;
  totalMass = 0;
  /** 0 = limp, 1 = full muscle. */
  strength = 1;
  limpFloor = 0.05;
  /** Stand height of the pelvis centre. */
  standHeight: number;
  chestHeight: number;
  group: number;
  colliderOwner = new Map<number, Part>();
  spawnYaw: number;

  constructor(
    readonly world: RAPIER.World,
    readonly bones: BonePositions,
    readonly build: Build,
    readonly index: number,
    spawn: Vector3,
    yaw: number,
  ) {
    this.group = groupFor(index);
    this.spawnYaw = yaw;
    const b = bones;
    const s = build.height / 1.75;
    const g = build.girth;
    const qYaw = new Quaternion().setFromAxisAngle(Y, yaw);
    const toWorld = (p: Vector3) => p.clone().applyQuaternion(qYaw).add(spawn);

    const seg = (a: Vector3, c: Vector3) => ({ c: a.clone().add(c).multiplyScalar(0.5), d: c.clone().sub(a), len: a.distanceTo(c) });
    const defs: Record<PartName, { center: Vector3; shape: 'capsule' | 'box' | 'ball'; axis: Vector3; len: number; radius: number; half: Vector3; fist?: { at: Vector3; r: number } }> = {} as never;

    const hipsMid = b.thigh_l.clone().add(b.thigh_r).multiplyScalar(0.5);
    const pelvisC = b.pelvis.clone().add(hipsMid).multiplyScalar(0.5);
    const hipHalf = Math.abs(b.thigh_l.x - b.thigh_r.x) / 2 + 0.075 * g;
    defs.pelvis = { center: pelvisC, shape: 'box', axis: Y.clone(), len: 0.17 * s, radius: 0.03, half: new Vector3(hipHalf, 0.085 * s, 0.1 * Math.max(g, 0.9)) };

    const bs = seg(b.spine_01, b.spine_03);
    const bellyR = build.belly;
    defs.belly = { center: bs.c.clone().add(new Vector3(0, 0, bellyR - 0.13)), shape: 'capsule', axis: bs.d.clone().normalize(), len: Math.max(bs.len - bellyR * 0.6, 0.05), radius: bellyR, half: new Vector3() };

    const cs = seg(b.spine_03, b.neck_01);
    const shoulderHalf = Math.abs(b.upperarm_l.x - b.upperarm_r.x) / 2;
    defs.chest = { center: cs.c.clone().add(new Vector3(0, 0, 0.01)), shape: 'box', axis: Y.clone(), len: cs.len, radius: 0.04, half: new Vector3(shoulderHalf - 0.015, cs.len / 2 + 0.02, 0.11 * Math.max(g, 0.85)) };

    defs.head = { center: b.head.clone().add(new Vector3(0, 0.085 * s, 0.015)), shape: 'ball', axis: Y.clone(), len: 0, radius: build.head, half: new Vector3() };

    for (const k of ['l', 'r'] as const) {
      const ua = seg(b[`upperarm_${k}`], b[`lowerarm_${k}`]);
      defs[`uarm_${k}`] = { center: ua.c, shape: 'capsule', axis: ua.d.clone().normalize(), len: ua.len, radius: 0.05 * g, half: new Vector3() };
      const la = seg(b[`lowerarm_${k}`], b[`hand_${k}`]);
      const dir = la.d.clone().normalize();
      const fistR = 0.05 + 0.012 * g;
      defs[`larm_${k}`] = { center: la.c, shape: 'capsule', axis: dir, len: la.len, radius: 0.042 * g, half: new Vector3(), fist: { at: b[`hand_${k}`].clone().addScaledVector(dir, fistR * 0.95), r: fistR } };
      const th = seg(b[`thigh_${k}`], b[`calf_${k}`]);
      defs[`thigh_${k}`] = { center: th.c, shape: 'capsule', axis: th.d.clone().normalize(), len: th.len, radius: 0.07 * g, half: new Vector3() };
      const sh = seg(b[`calf_${k}`], b[`foot_${k}`]);
      defs[`shin_${k}`] = { center: sh.c, shape: 'capsule', axis: sh.d.clone().normalize(), len: sh.len, radius: 0.05 * g, half: new Vector3() };
      const fc = b[`foot_${k}`].clone().add(b[`ball_${k}`]).multiplyScalar(0.5);
      fc.y = 0.04 * s;
      fc.z += 0.02 * s;
      defs[`foot_${k}`] = { center: fc, shape: 'box', axis: Y.clone(), len: 0.07 * s, radius: 0.015, half: new Vector3(0.05 * s, 0.038 * s, 0.125 * s) };
    }

    // Bodies
    for (const name of PART_NAMES) {
      const d = defs[name];
      const mass = build.mass * MASS_SHARE[name];
      const wp = toWorld(d.center);
      const isLimb = name !== 'pelvis' && name !== 'belly' && name !== 'chest';
      const desc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(wp.x, wp.y, wp.z)
        .setRotation({ x: qYaw.x, y: qYaw.y, z: qYaw.z, w: qYaw.w })
        .setLinearDamping(0.05)
        .setAngularDamping(isLimb ? 1.2 : 0.8)
        .setCanSleep(false)
        .setCcdEnabled(name.startsWith('larm') || name === 'head');
      const body = this.world.createRigidBody(desc);
      const colliders: RAPIER.Collider[] = [];
      const friction = name.startsWith('foot') ? 1.4 : 0.7;
      const ig = groups(this.group, ALL & ~this.group);
      const fistMass = d.fist ? mass * 0.4 : 0;
      let cd: RAPIER.ColliderDesc;
      if (d.shape === 'capsule') {
        const hh = Math.max(d.len / 2 - (name.startsWith('larm') ? 0 : d.radius * 0.6), 0.01);
        cd = RAPIER.ColliderDesc.capsule(hh, d.radius).setRotation(quatTo(_q1.setFromUnitVectors(Y, d.axis)));
      } else if (d.shape === 'box') {
        cd = RAPIER.ColliderDesc.roundCuboid(d.half.x - d.radius, d.half.y - d.radius, d.half.z - d.radius, d.radius);
      } else {
        cd = RAPIER.ColliderDesc.ball(d.radius);
      }
      cd.setMass(mass - fistMass).setFriction(friction).setRestitution(0.05).setCollisionGroups(ig).setSolverGroups(ig)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
      colliders.push(this.world.createCollider(cd, body));
      let fist: Part['fist'];
      if (d.fist) {
        const off = d.fist.at.clone().sub(d.center);
        const fd = RAPIER.ColliderDesc.ball(d.fist.r).setTranslation(off.x, off.y, off.z).setMass(fistMass)
          .setFriction(0.6).setRestitution(0.1).setCollisionGroups(ig).setSolverGroups(ig)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
        colliders.push(this.world.createCollider(fd, body));
        fist = { offset: off, radius: d.fist.r };
      }
      const part: Part = { name, body, colliders, mass, bindPos: d.center.clone(), shape: d.shape, axis: d.axis.clone(), len: d.len, radius: d.radius, half: d.half.clone(), fist, prevVel: new Vector3() };
      for (const c of colliders) this.colliderOwner.set(c.handle, part);
      this.parts[name] = part;
      this.totalMass += mass;
    }

    // Joints
    const anchorOf: Record<PartName, Vector3> = {
      pelvis: b.pelvis, belly: b.spine_01, chest: b.spine_03, head: b.neck_01,
      uarm_l: b.upperarm_l, larm_l: b.lowerarm_l, uarm_r: b.upperarm_r, larm_r: b.lowerarm_r,
      thigh_l: b.thigh_l, shin_l: b.calf_l, foot_l: b.foot_l, thigh_r: b.thigh_r, shin_r: b.calf_r, foot_r: b.foot_r,
    };
    const elbowHinge = (k: 'l' | 'r') => _v1.copy(defs[`uarm_${k}`].axis).cross(new Vector3(0, 0, 1)).normalize().clone();
    const kneeHinge = new Vector3(1, 0, 0);
    this.limbs.armL = { upper: defs.uarm_l.axis.clone(), hinge: elbowHinge('l') };
    this.limbs.armR = { upper: defs.uarm_r.axis.clone(), hinge: elbowHinge('r') };
    const ortho = (u: Vector3, h: Vector3) => h.clone().addScaledVector(u, -h.dot(u)).normalize();
    this.limbs.legL = { upper: defs.thigh_l.axis.clone(), hinge: ortho(defs.thigh_l.axis, kneeHinge) };
    this.limbs.legR = { upper: defs.thigh_r.axis.clone(), hinge: ortho(defs.thigh_r.axis, kneeHinge) };

    for (const j of JOINTS) {
      const child = this.parts[j.key];
      const parent = this.parts[j.parent];
      const a = anchorOf[j.key];
      const a1 = a.clone().sub(parent.bindPos);
      const a2 = a.clone().sub(child.bindPos);
      let data: RAPIER.JointData;
      if (j.key.startsWith('larm') || j.key.startsWith('shin') || j.key.startsWith('foot')) {
        const axis = j.key.startsWith('larm') ? this.limbs[j.key.endsWith('l') ? 'armL' : 'armR'].hinge : kneeHinge;
        data = RAPIER.JointData.revolute(a1, a2, axis);
      } else {
        data = RAPIER.JointData.spherical(a1, a2);
      }
      const joint = this.world.createImpulseJoint(data, parent.body, child.body, true);
      joint.setContactsEnabled(false);
      const hinge = j.key.startsWith('larm') || j.key.startsWith('shin') || j.key.startsWith('foot');
      if (hinge) {
        const rj = joint as RAPIER.RevoluteImpulseJoint;
        if (j.key.startsWith('larm')) rj.setLimits(-0.05, 2.55);
        if (j.key.startsWith('shin')) rj.setLimits(-0.05, 2.5);
        if (j.key.startsWith('foot')) rj.setLimits(-0.7, 0.7);
        rj.configureMotorModel(RAPIER.MotorModel.AccelerationBased);
      } else {
        // Rapier 0.21 returns ball joints as generic joints without the motor methods; call the raw set
        for (const ax of AXES) rawSet(joint).jointConfigureMotorModel(joint.handle, ax as never, RAPIER.MotorModel.AccelerationBased as never);
      }
      const jt: Joint = { key: j.key, child, parent, stiff: j.stiff, limit: j.limit, target: new Quaternion(), angle: 0, hinge, joint, last: [NaN, NaN, NaN, NaN] };
      this.joints.push(jt);
      this.jointByKey[j.key] = jt;
    }
    this.standHeight = pelvisC.y;
    this.chestHeight = defs.chest.center.y;
  }

  /** Shoulder/hip + elbow/knee targets from where the upper and lower segment should point (parent frame). */
  aimLimb(limb: 'armL' | 'armR' | 'legL' | 'legR', upper: Vector3, lower: Vector3) {
    const bind = this.limbs[limb];
    const u = _v1.copy(upper).normalize();
    const l = _v2.copy(lower).normalize();
    let theta = Math.acos(Math.min(1, Math.max(-1, u.dot(l))));
    const hinge = _v3.copy(u).cross(l);
    if (hinge.lengthSq() < 1e-5 || theta < 0.03) {
      // straight: carry the bind hinge along the shortest arc
      _q1.setFromUnitVectors(bind.upper, u);
      hinge.copy(bind.hinge).applyQuaternion(_q1);
      hinge.addScaledVector(u, -hinge.dot(u)).normalize();
      theta = 0;
    } else hinge.normalize();
    // basis bind -> basis desired
    const bx = bind.upper, by = bind.hinge;
    const bz = new Vector3().crossVectors(bx, by);
    const dz = new Vector3().crossVectors(u, hinge);
    _m1.makeBasis(bx, by, bz);
    _m2.makeBasis(u, hinge, dz);
    _m2.multiply(_m1.transpose());
    const upperKey: PartName = limb === 'armL' ? 'uarm_l' : limb === 'armR' ? 'uarm_r' : limb === 'legL' ? 'thigh_l' : 'thigh_r';
    const lowerKey: PartName = limb === 'armL' ? 'larm_l' : limb === 'armR' ? 'larm_r' : limb === 'legL' ? 'shin_l' : 'shin_r';
    this.jointByKey[upperKey].target.setFromRotationMatrix(_m2);
    this.jointByKey[lowerKey].angle = theta;
  }

  setEuler(key: PartName, pitch: number, yaw: number, roll: number) {
    // pitch about +X (forward bend positive), yaw about +Y, roll about +Z
    const t = this.jointByKey[key].target;
    t.setFromAxisAngle(Y, yaw);
    _q1.setFromAxisAngle(_v1.set(1, 0, 0), pitch);
    _q2.setFromAxisAngle(_v1.set(0, 0, 1), roll);
    t.multiply(_q1).multiply(_q2);
  }

  setHinge(key: PartName, angle: number) {
    this.jointByKey[key].angle = angle;
  }

  /** Joint muscles: Rapier motors toward the pose (solved inside the physics step, so they stay stable). */
  drive(stiffScale: Partial<Record<PartName, number>> = {}) {
    const sJ = Math.max(this.strength, this.limpFloor);
    for (const j of this.joints) {
      const k = KP * j.stiff * sJ * (stiffScale[j.key] ?? 1);
      const damp = 2 * 0.9 * Math.sqrt(k);
      if (j.hinge) {
        if (Math.abs(j.last[0] - j.angle) < 1e-3 && Math.abs(j.last[3] - k) < 1e-2) continue;
        j.last[0] = j.angle; j.last[3] = k;
        (j.joint as RAPIER.RevoluteImpulseJoint).configureMotorPosition(j.angle, k, damp);
        continue;
      }
      // a unit quaternion with w ≥ 0 is fixed by its imaginary part; Rapier's angular motors drive
      // each imaginary component of the relative rotation toward sin(target / 2)
      const q = j.target;
      const sg = q.w < 0 ? -1 : 1;
      const im = [q.x * sg, q.y * sg, q.z * sg];
      const raw = rawSet(j.joint);
      for (let a = 0; a < 3; a++) {
        const tgt = 2 * Math.asin(Math.max(-1, Math.min(1, im[a])));
        if (Math.abs(j.last[a] - tgt) < 1e-3 && Math.abs(j.last[3] - k) < 1e-2) continue;
        j.last[a] = tgt;
        raw.jointConfigureMotorPosition(j.joint.handle, AXES[a] as never, tgt, k, damp);
      }
      j.last[3] = k;
    }
  }

  /** World-space upright torque on a part toward rotation q. */
  orient(part: PartName, q: Quaternion, gain: number, dt: number) {
    const p = this.parts[part];
    const qc = qOf(p.body.rotation(), _q1);
    _q2.copy(q).multiply(qc.invert());
    const err = rotVec(_q2, _v1);
    const w = vOf(p.body.angvel(), _v2);
    const kp = 220 * gain;
    const kd = 2 * 0.9 * Math.sqrt(kp);
    const alpha = err.multiplyScalar(kp).addScaledVector(w, -kd);
    const m = alpha.length();
    if (m > 400) alpha.multiplyScalar(400 / m);
    const pi = p.body.principalInertia();
    const I = ((pi.x + pi.y + pi.z) / 3) * 3.5;
    p.body.applyTorqueImpulse(alpha.multiplyScalar(I * dt), true);
  }

  force(part: PartName, f: Vector3, dt: number) {
    this.parts[part].body.applyImpulse({ x: f.x * dt, y: f.y * dt, z: f.z * dt }, true);
  }

  impulseAll(v: Vector3) {
    for (const n of PART_NAMES) {
      const p = this.parts[n];
      p.body.applyImpulse({ x: v.x * p.mass, y: v.y * p.mass, z: v.z * p.mass }, true);
    }
  }

  pos(part: PartName, out = new Vector3()) {
    return vOf(this.parts[part].body.translation(), out);
  }
  vel(part: PartName, out = new Vector3()) {
    return vOf(this.parts[part].body.linvel(), out);
  }
  rot(part: PartName, out = new Quaternion()) {
    return qOf(this.parts[part].body.rotation(), out);
  }

  /** World position of a forearm's fist. */
  fistPos(side: 'l' | 'r', out = new Vector3()) {
    const p = this.parts[`larm_${side}`];
    return out.copy(p.fist!.offset).applyQuaternion(qOf(p.body.rotation(), _q1)).add(vOf(p.body.translation(), _v1));
  }

  /** Mouth in world space: front of the head. */
  mouth(out = new Vector3()) {
    const h = this.parts.head;
    const q = qOf(h.body.rotation(), _q1);
    return out.set(0, -0.035, h.radius * 0.95).applyQuaternion(q).add(vOf(h.body.translation(), _v1));
  }

  forward(part: PartName = 'chest', out = new Vector3()) {
    return out.set(0, 0, 1).applyQuaternion(this.rot(part, _q1));
  }

  com(out = new Vector3()) {
    out.set(0, 0, 0);
    for (const n of PART_NAMES) {
      const p = this.parts[n];
      const t = p.body.translation();
      out.x += t.x * p.mass; out.y += t.y * p.mass; out.z += t.z * p.mass;
    }
    return out.multiplyScalar(1 / this.totalMass);
  }

  comVel(out = new Vector3()) {
    out.set(0, 0, 0);
    for (const n of PART_NAMES) {
      const p = this.parts[n];
      const t = p.body.linvel();
      out.x += t.x * p.mass; out.y += t.y * p.mass; out.z += t.z * p.mass;
    }
    return out.multiplyScalar(1 / this.totalMass);
  }

  lowestFoot() {
    return Math.min(this.parts.foot_l.body.translation().y, this.parts.foot_r.body.translation().y);
  }

  recordVelocities() {
    for (const n of PART_NAMES) vOf(this.parts[n].body.linvel(), this.parts[n].prevVel);
  }

  /** Move the whole body rigidly (keeps pose), e.g. to reset a round. */
  teleport(spawn: Vector3, yaw: number) {
    const qYaw = new Quaternion().setFromAxisAngle(Y, yaw);
    for (const n of PART_NAMES) {
      const p = this.parts[n];
      const wp = p.bindPos.clone().applyQuaternion(qYaw).add(spawn);
      p.body.setTranslation(wp, true);
      p.body.setRotation(qYaw, true);
      p.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      p.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
  }

  dispose() {
    for (const n of PART_NAMES) this.world.removeRigidBody(this.parts[n].body);
  }
}

interface RawJoints {
  jointConfigureMotorModel(h: number, axis: never, model: never): void;
  jointConfigureMotorPosition(h: number, axis: never, target: number, stiffness: number, damping: number): void;
}
const rawSet = (j: RAPIER.ImpulseJoint) => (j as unknown as { rawSet: RawJoints }).rawSet;

function quatTo(q: Quaternion) {
  return { x: q.x, y: q.y, z: q.z, w: q.w };
}
