import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { buildArena, worldGroups } from './arena';
import { BAG_FRAME } from './bag';
import { CAR, END, walkingWidth } from './cabin';
import { Fighter, type Attack, type FighterHooks, type Line, type Who } from './fighter';
import { GROUP_WORLD, PART_NAMES, Ragdoll, type Part } from './ragdoll';
import type { AttackKind, Stunt } from './moves';
import { BUILDS, standinSkeleton, type BonePositions } from './skeleton';

export type Phase = 'drop' | 'fight' | 'count' | 'ko' | 'replay' | 'result';

export type HitKind = AttackKind | 'slam' | 'floor' | 'land';
export interface GameEvents {
  stunt(f: Fighter, kind: Stunt): void;
  /** Play a voice line; returns its length (s). */
  say(f: Fighter, line: Line): number;
  hit(...args: [...Impact, replay: boolean]): void;
  clang(speed: number, x: number): void;
  whoosh(f: Fighter, kind: AttackKind): void;
  bell(times: number): void;
  ref(line: string): void;
  call(text: string, tone?: 'count' | 'big' | 'win' | 'clear'): void;
  shake(amount: number): void;
  ko(winner: Fighter | null, loser: Fighter): void;
  replay(on: boolean): void;
  result(winner: Fighter | null): void;
  rematch(): void;
  replayVoice(f: Fighter): void;
}

interface Owner { part: Part; fighter: Fighter }

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const H = 1 / 120;
const _v = new Vector3();
const _v2 = new Vector3();
const _v3 = new Vector3();

export const SPAWN: Record<Who, { pos: Vector3; yaw: number }> = {
  tank: { pos: new Vector3(-0.91, 0.02, 0), yaw: Math.PI / 2 },
  noodle: { pos: new Vector3(0.91, 0.02, 0), yaw: -Math.PI / 2 },
  ref: { pos: new Vector3(0, 0.02, -1.6), yaw: 0 },
};

type Impact = [kind: HitKind, strength: number, at: Vector3, victim: Fighter | null];
interface Frame { t: number; bodies: Float32Array; hits?: Impact[] }

export class Game {
  world: RAPIER.World;
  eq = new RAPIER.EventQueue(true);
  private lastClang = -1;
  private bagShape = new RAPIER.Ball(.163);
  private bagRotation = new Quaternion();
  tank!: Fighter;
  noodle!: Fighter;
  ref!: Fighter;
  people: Fighter[] = [];
  owners = new Map<number, Owner>();
  phase: Phase = 'drop';
  phaseT = 0;
  time = 0;
  acc = 0;
  timeScale = 1;
  slowT = 0;
  count = 0;
  countT = 0;
  getUpAt = 0;
  downed: Fighter | null = null;
  winner: Fighter | null = null;
  player: Fighter | null = null;
  attract = true;
  grab: { owner: Owner; body: RAPIER.RigidBody; target: Vector3; local: Vector3; t: number; moved: number; velocity: Vector3 } | null = null;
  frames: Frame[] = [];
  replay: { from: number; to: number; t: number; i: number } | null = null;
  koTime = 0;
  private cues: { when: number; run: () => void }[] = [];
  private later(seconds: number, run: () => void) {
    this.cues.push({ when: this.time + seconds, run });
  }
  lastSlam = 0;
  bellHandle = -1;
  lastBell = -9;
  /** After an accidental bell: both men frozen, then the ref's line. */
  bellFreeze = 0;
  /** The referee flattened: seconds since he went down (-1 = on his feet). */
  refDownT = -1;
  /** The standing man sneaking out of his neutral corner: 0 no, 1 waiting, 2 creeping, 3 sent back, 4 done. */
  sneak = 0;
  sneakT = 0;
  events: GameEvents;
  refLineT = rnd(14, 22);
  /** Kicking is not boxing: the ref says so, often. */
  lastKickNag = -99;
  kicksThisRound = 0;

  constructor(events: GameEvents, skeletons: Partial<Record<Who, BonePositions>>) {
    this.events = events;
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = H;
    this.world.integrationParameters.numSolverIterations = 6;
    buildArena(this.world);
    const hooks: FighterHooks = {
      say: (f, line) => this.events.say(f, line),
      stunt: (f, kind) => this.events.stunt(f, kind),
      attackThrown: (f, a) => this.attackThrown(f, a),
      whiff: (f) => this.whiff(f),
    };
    let index = 0;
    const make = (who: Who) => {
      const bones = skeletons[who] ?? standinSkeleton(BUILDS[who]);
      const s = SPAWN[who];
      // Both fighters stumble as the train sets off.
      const p = s.pos.clone().add(new Vector3(0, who === 'ref' ? 0 : 0.35 + index * 0.13, 0));
      const rd = new Ragdoll(this.world, bones, BUILDS[who], index++, p, s.yaw);
      // Keep hips in the door bay while every joint can still rotate in 3D.
      // The referee stands behind the fight and can be thrown into the aisle.
      if (who !== 'ref') rd.parts.pelvis.body.setEnabledTranslations(true, true, false, true);
      const f = new Fighter(who, rd, hooks);
      for (const n of PART_NAMES) for (const c of rd.parts[n].colliders) this.owners.set(c.handle, { part: rd.parts[n], fighter: f });
      this.people.push(f);
      return f;
    };
    this.tank = make('tank');
    this.noodle = make('noodle');
    this.ref = make('ref');
    this.tank.opp = this.noodle;
    this.noodle.opp = this.tank;
    this.ref.setState('stand');
    this.tank.setState('down');
    this.noodle.setState('down');
    this.tank.rd.strength = 0.1;
    this.noodle.rd.strength = 0.1;
    this.setPhase('drop');
  }

  get fighters() { return [this.tank, this.noodle]; }

  setPhase(p: Phase) {
    this.phase = p;
    this.phaseT = 0;
  }

  /** Advance the world by dt seconds of real time. */
  step(dt: number) {
    dt = Math.min(dt, 1 / 20);
    if (this.replay) { this.stepReplay(dt); return; }
    // Only the knockout gets an extended slowdown. A heavy hit has a brief accent.
    const rate = this.slowT <= 0 ? 1 : this.phase === 'fight' ? 0.68 : 0.42;
    this.slowT = Math.max(0, this.slowT - dt);
    this.timeScale += (rate - this.timeScale) * Math.min(1, dt * 22);
    this.acc += dt * this.timeScale;
    // Keep pose, input windows and collision time on the same clock at 30, 60 and 120 Hz.
    while (this.acc >= H) {
      this.acc -= H;
      this.time += H;
      this.phaseT += H;
      for (let i = this.cues.length - 1; i >= 0; i--) {
        if (this.time >= this.cues[i].when) this.cues.splice(i, 1)[0].run();
      }
      this.match(H);
      if (this.replay) return;
      this.refBrain(H);
      for (const f of this.people) f.think(H);
      this.substep();
      this.rescue(H);
    }
    this.record();
  }

  private substep() {
    for (const f of this.people) {
      f.rd.recordVelocities();
      f.substep(H);
    }
    this.holdGrab();
    this.world.step(this.eq);
    for (const f of this.fighters) {
      f.bag.step(f, H);
      if (f.attack?.kind === 'bag') this.bagContact(f, f.attack);
    }
    this.eq.drainCollisionEvents((h1, h2, started) => { if (started) this.collide(h1, h2); });
  }

  private bagContact(f: Fighter, a: Attack) {
    if (a.hit || !f.striking(a) || f.frozen > 0 || this.phase !== 'fight' || !f.bag.ready) return;
    const victim = f.opp!;
    const body = this.world.intersectionWithShape(f.bag.load, this.bagRotation, this.bagShape,
      undefined, (f.rd.group << 16) | victim.rd.group);
    if (!body) return;
    const struck = this.ownerOf(body.handle);
    if (!struck || struck.fighter !== victim) return;
    a.hit = true;
    this.landed(f, a, victim, struck.part, new Vector3(0, 0, 0), f.bag.speed);
    f.bag.rebound();
  }

  private ownerOf(h: number): Owner | null {
    return this.owners.get(h) ?? null;
  }

  /** The red button beside the priority seats also responds to ragdoll hits. */
  addBell(at: Vector3) {
    const c = this.world.createCollider(RAPIER.ColliderDesc.ball(0.09).setTranslation(at.x, at.y, at.z).setRestitution(0.5)
      .setCollisionGroups(worldGroups).setSolverGroups(worldGroups));
    this.bellHandle = c.handle;
  }

  ringBell(tapped: boolean) {
    if (this.replay || this.time - this.lastBell < 0.45) return;
    this.lastBell = this.time;
    this.events.bell(1);
    if (this.phase === 'fight' && this.bellFreeze <= 0) {
      // the bell! both men freeze mid-move, then the ref sorts it out
      for (const f of this.fighters) if (f.conscious) f.frozen = 0.8;
      this.bellFreeze = 0.8;
    } else if (!tapped && Math.random() < 0.5) this.events.ref('what');
  }

  /** The referee is knocked flat during the fight: he counts himself and gets back up. */
  private refDown() {
    if (this.phase !== 'fight' || this.refDownT >= 0 || this.ref.state !== 'stand') return;
    this.ref.setState('down');
    this.refDownT = 0;
    this.events.call('裁判也倒了！', 'big');
  }

  private collide(h1: number, h2: number) {
    if (h1 === this.bellHandle || h2 === this.bellHandle) {
      if (this.ownerOf(h1 === this.bellHandle ? h2 : h1)) this.ringBell(false);
      return;
    }
    const a = this.ownerOf(h1);
    const b = this.ownerOf(h2);
    if (a && b) { this.bodyContact(a, b); return; }
    const body = a ?? b;
    if (!body) return;
    const { fighter: f, part } = body;
    const v = part.prevVel.length();
    const down = -part.prevVel.y;
    const at = new Vector3().copy(part.body.translation());
    if (v > 3.6 && at.y > 0.38 && (at.y > CAR.roof - 0.26 || Math.abs(at.x) > CAR.edge - 0.14)
        && this.time - this.lastClang > 0.22) {
      this.events.clang(v, at.x);
      this.lastClang = this.time;
    }
    if (v > 5.5 && this.time - f.thrownAt < 1.6 && f.impact()) {
      if (this.phase === 'fight') f.hurt(Math.min(14, (v - 5) * 2.2), 0.6);
      this.impact('floor', v, at, f);
      this.checkDown();
    } else if (down > 2.4 && (f.loose || !f.conscious || f.stagger > 0 || f.flying || f.landing) && f.impact()) {
      const feet = part.name.startsWith('foot') && (f.flying || f.landing);
      this.impact(feet ? 'land' : 'floor', down, at, f);
      if (!feet && down > 4) this.events.shake(Math.min(0.38, down * 0.045));
    }
  }

  private bodyContact(a: Owner, b: Owner) {
    const fa = a.fighter, fb = b.fighter;
    if (fa === fb) return;
    const pa = a.part, pb = b.part;
    const rel = _v.copy(pa.prevVel).sub(pb.prevVel);
    const speed = rel.length();
    if (this.phase !== 'fight' || this.bellFreeze > 0) return;
    // Rapier can report the two colliders in either order. Always push from striker
    // towards victim, irrespective of who was spawned first.
    for (const [att, hitPart, vic, vicPart] of [[fa, pa, fb, pb], [fb, pb, fa, pa]] as const) {
      const A = att.attack;
      if (!A || A.kind === 'bag' || A.hit || att.frozen > 0 || !att.striking(A) || speed < 1.15) continue;
      const end = hitPart.name;
      if (A.kind === 'kick' ? end !== `foot_${A.side}` && end !== `shin_${A.side}` : end !== `larm_${A.side}`) continue;
      A.hit = true;
      this.landed(att, A, vic, vicPart, att === fa ? rel : rel.negate(), speed);
      return;
    }
    // A diving torso can bowl someone over, but a limp wrist grazing a leg cannot.
    for (const [att, part, vic, target] of [[fa, pa, fb, pb], [fb, pb, fa, pa]] as const) {
      if (!att.diving || !['head', 'chest', 'belly', 'pelvis', 'uarm_l', 'uarm_r'].includes(part.name)) continue;
      const v = att.rd.comVel(_v2).sub(vic.rd.comVel(_v3));
      const towards = vic.pelvis().sub(att.pelvis()).normalize();
      const closing = v.dot(towards);
      if (closing < 1.35 || speed < 1.5) continue;
      att.finishDive();
      const power = Math.min(22, 4 + closing * (att.who === 'tank' ? 4.6 : 3.5));
      const shove = towards.setY(0.28).normalize().multiplyScalar(12 + 3.6 * power);
      vic.rd.parts.chest.body.applyImpulse(shove, true);
      att.rd.parts.pelvis.body.applyImpulse(shove.negate(), true);
      if (vic.who === 'ref') this.refDown();
      else {
        vic.hurt(power, 0.88);
        this.charge(att, vic, power);
        this.checkDown();
      }
      this.impact('slam', power, new Vector3().copy(target.body.translation()), vic);
      this.events.shake(0.48);
      return;
    }
    // bodies slamming together (one thrown into the other)
    if (speed > 4.5 && this.time - this.lastSlam > 0.2) {
      this.lastSlam = this.time;
      const thrown = this.time - fa.thrownAt < 1.6 || this.time - fb.thrownAt < 1.6;
      if (!thrown) return;
      if (fa.who === 'ref' || fb.who === 'ref') {
        // a man thrown into the referee flattens him
        this.impact('slam', speed, new Vector3().copy(pa.body.translation()), fa.who === 'ref' ? fa : fb);
        this.events.shake(0.4);
        this.refDown();
        return;
      }
      const dmg = Math.min(15, (speed - 4) * 3);
      for (const f of [fa, fb]) f.hurt(dmg, 0.7);
      this.impact('slam', speed, new Vector3().copy(pa.body.translation()), fb);
      this.events.shake(0.4);
      this.checkDown();
    }
  }

  private charge(att: Fighter, vic: Fighter, dmg: number) {
    att.meter = Math.min(100, att.meter + dmg * 2.6);
    vic.meter = Math.min(100, vic.meter + dmg * 1.15);
  }

  private landed(att: Fighter, A: Attack, vic: Fighter, part: Part, rel: Vector3, speed: number) {
    const tank = att.who === 'tank';
    const at = A.kind === 'bag' ? att.bag.load.clone() : new Vector3().copy(part.body.translation());
    const kind = A.kind;
    const power = Math.min(1, Math.max(A.boot ? .85 : .25, (speed - 0.6) / 6));
    const head = part.name === 'head';
    const air = att.flying;
    const [damage, stagger, push, lift] = {
      jab:   [tank ? 10 : 8, 0.3, 21, 4],
      cross: [tank ? 16 : 13, 0.57, 54, 13],
      kick:  A.boot ? [26, .92, 166, 81] : [tank ? 18 : 15, 0.76, 81, 22],
      bag:   [tank ? 17 : 14, .62, 65, 26],
      hay:   [tank ? 33 : 29, 1, 170, 105],
    }[kind];
    const dmg = damage * (kind === 'hay' ? 1 : 0.3 + power * 0.7) * (head ? 1.18 : 1) * (air ? 1.24 : 1);
    const dir = vic.pelvis().sub(att.pelvis()).setY(0).normalize();
    const impulse = rel.normalize().lerp(dir, 0.72).normalize().multiplyScalar(push * (0.6 + power * 0.4) * (tank ? 1.18 : 1));
    impulse.y = lift + Math.max(0, impulse.y) + (air ? 18 : 0);
    // Let the struck part twist without asking a 1 kg foot to absorb an entire haymaker.
    const local = Math.min(0.6, part.mass * 5 / impulse.length());
    part.body.applyImpulse(impulse.clone().multiplyScalar(local), true);
    vic.rd.impulseAll(impulse.clone().multiplyScalar((1 - local) / vic.rd.totalMass));
    att.rd.impulseAll(impulse.multiplyScalar(-(air ? 1 : 0.28) / att.rd.totalMass));
    this.impact(kind, dmg, at, vic);
    if (vic.who === 'ref') {
      if (kind !== 'jab' || speed > 5) { this.events.shake(0.5); this.refDown(); }
      else this.events.ref('ow');
      return;
    }
    vic.hurt(dmg, stagger);
    this.charge(att, vic, dmg);
    if (kind === 'hay' || A.boot || air && kind === 'kick') {
      vic.dazed = vic.stars = kind === 'hay' ? 2.5 : 1.45;
      this.slowT = 0.12;
      this.events.shake(0.92);
    } else this.events.shake(kind === 'jab' ? 0.12 : 0.34);
    if (vic.hp > 0 && vic.talk <= 0 && (kind !== 'jab' || Math.random() < 0.28)) vic.say('hurt');
    this.checkDown();
  }

  private attackThrown(f: Fighter, a: Attack) {
    this.events.whoosh(f, a.kind);
    if (a.kind !== 'kick' || this.phase !== 'fight') return;
    // "That's a kick! This is BOXING!" — first kick of every round, then now and then
    this.kicksThisRound++;
    if (this.kicksThisRound === 1 || (this.time - this.lastKickNag > 7 && Math.random() < 0.5)) {
      this.lastKickNag = this.time;
      this.later(0.4, () => { if (this.phase === 'fight' && this.ref.conscious) this.events.ref('kick'); });
    }
  }

  /** A haymaker hit thin air: he spun round and fell over. */
  private whiff(_f: Fighter) {
    this.events.shake(0.3);
    if (this.phase === 'fight' && this.ref.conscious && Math.random() < 0.6) this.later(0.65, () => { if (this.phase === 'fight') this.events.ref('whiff'); });
  }

  private checkDown() {
    if (this.phase !== 'fight') return;
    // A throw can drop both fighters in the same impact. Count them together,
    // following the one who must stay down longest even if the other gets up.
    const fallen = this.fighters.filter(f => f.hp === 0);
    if (!fallen.length) return;
    for (const fighter of fallen) {
      fighter.setState('down');
      fighter.knockdowns++;
    }
    const f = fallen.find(fighter => fighter.knockdowns >= 2) ?? fallen[0];
    const both = fallen.length === 2;
    this.downed = f;
    this.koTime = this.time;
    this.kdPending = true;
    if (!both) {
      const other = f.opp!;
      other.setState('stand');
      other.flex = 2.4;
      this.later(0.5, () => { if (other.state === 'stand') other.say('taunt'); });
    }
    f.say('down');
    this.count = 0;
    this.countT = -0.18;
    this.getUpAt = fallen.some(fighter => fighter.knockdowns === 1) ? Math.floor(rnd(3, 5.99)) : Infinity;
    this.sneak = !both && this.attract && Math.random() < 0.5 ? 1 : 0;
    this.sneakT = 0;
    this.refDownT = -1;
    this.bellFreeze = 0;
    for (const p of this.people) p.frozen = 0;
    this.setPhase('count');
    this.ref.setState('count');
    this.slowT = 0.28;
    this.events.shake(0.6);
    this.events.call(both ? '雙雙倒地！' : `${f.name}倒地！`, 'big');
  }

  /** Match flow. */
  private match(dt: number) {
    const ph = this.phase;
    if (ph === 'drop') {
      // First train jolt, then get up
      if (this.phaseT > 0.46 && this.tank.state === 'down') this.tank.setState('getup');
      if (this.phaseT > 0.55 && this.noodle.state === 'down') this.noodle.setState('getup');
      if (this.phaseT > 1.32) {
        for (const f of this.fighters) f.setState('fight');
        this.setPhase('fight');
        this.events.bell(1);
        this.events.ref('fight');
      }
      return;
    }
    if (this.bellFreeze > 0) {
      const was = this.bellFreeze;
      this.bellFreeze -= dt;
      if (was > 0.42 && this.bellFreeze <= 0.42) this.events.ref('bell');
    }
    if (this.refDownT >= 0) {
      const was = this.refDownT;
      this.refDownT += dt;
      const r = this.ref;
      if (was < 1.4 && this.refDownT >= 1.4 && r.state === 'down') this.events.ref('dazed');
      if (this.refDownT > 5.2 && r.state === 'down') { r.setState('getup'); }
      if (this.refDownT > 6.8) { if (r.state === 'getup') r.setState('stand'); this.refDownT = -1; }
    }
    if (ph === 'fight') {
      for (const f of this.fighters) if (f.state === 'getup' && f.stateT > 1.3) f.setState('fight');
      // the ref tells them off now and then
      this.refLineT -= dt;
      if (this.refLineT < 0) { this.refLineT = rnd(16, 26); this.events.ref('nag'); }
      return;
    }
    if (ph === 'count') {
      const d = this.downed!;
      const final = d.knockdowns >= 2;
      const beat = this.player ? 0.55 : final ? 0.72 : 0.8;
      const other = d === this.tank ? this.noodle : this.tank;
      const recovery = this.player ? 0.88 : 1.3;
      if (final && other.state === 'getup' && other.stateT > recovery) other.setState('stand');
      if (other.state === 'stand') {
        // Retreat towards the door on the standing fighter's own side.
        const dp = d.rd.pos('pelvis', _v);
        const me = other.pelvis(_v2);
        const side = Math.sign(me.x - dp.x) || (other === this.tank ? -1 : 1);
        const to = new Vector3(side * (CAR.wall - .42) - me.x, 0, 0);
        const atCorner = Math.abs(to.x) < .28;
        this.sneakT += dt;
        if (this.sneak === 1 && atCorner && this.sneakT > 1.6) { this.sneak = 2; this.sneakT = 0; }
        if (this.sneak === 2) {
          // one little step at a time toward the man on the floor
          const toD = new Vector3(dp.x - me.x, 0, 0);
          other.move.copy(toD.normalize().multiplyScalar(0.45 + 0.25 * Math.max(0, Math.sin(this.sneakT * 5))));
          if (Math.abs(dp.x - me.x) < 1.3 || this.sneakT > 6) {
            this.sneak = 3;
            this.sneakT = 0;
            this.events.ref('corner');
            this.ref.pointing = 1.6;
          }
        } else {
          other.move.copy(!atCorner ? to.normalize().multiplyScalar(this.sneak === 3 ? 1.5 : 1.1) : to.set(0, 0, 0));
          if (this.sneak === 3 && atCorner) { this.sneak = 4; this.sneakT = 0; }
        }
        other.lookAt = d.rd.pos('chest');
        if (atCorner && other.flex <= 0 && this.sneak !== 2 && Math.random() < dt * 0.5) other.flex = rnd(1.6, 2.6);
        if (other.talk <= 0 && Math.random() < dt * 0.12) other.say('taunt');
      }
      // the referee can't count while he's sending a man back to his corner
      if (this.sneak === 3 && this.sneakT < 7) return;
      this.countT += dt;
      if (d.state === 'down' && this.countT >= beat && this.count < 10) {
        this.countT -= beat;
        this.count++;
        this.events.ref(String(this.count));
        this.events.call('一二三四五六七八九十'[this.count - 1], 'count');
        // Skipping can jump straight to ten. Resolve both recoveries before scoring.
        if (this.count >= this.getUpAt) {
          for (const f of this.fighters) {
            if (f.state !== 'down' || f.knockdowns >= 2) continue;
            f.setState('getup');
            f.hp = 45;
            f.dazed = f.stars = 3;
            if (f === d) this.later(0.5, () => { if (f.state === 'getup' || f.state === 'fight') f.say('getup'); });
          }
        }
        if (this.count === 10) {
          this.winner = other.hp > 0 ? other : null;
          if (this.winner) this.winner.wins++;
          other.setState(this.winner ? 'win' : 'lose');
          other.lookAt = null;
          d.setState('lose');
          this.ref.setState('stand');
          this.setPhase('ko');
          this.events.bell(3);
          this.later(0.62, () => { if (this.phase === 'ko') this.events.ref('out'); });
          this.events.call(this.winner ? '擊倒！' : '平手！', 'big');
          this.events.ko(this.winner, d);
        }
      }
      if (d.state === 'getup' && d.stateT > recovery) {
        d.setState('fight');
        other.setState('fight');
        other.lookAt = null;
        this.ref.setState('stand');
        this.setPhase('fight');
        this.events.ref('box');
        this.events.call('', 'clear');
      }
      return;
    }
    if (ph === 'ko') {
      if (this.phaseT > 1.4 && this.kdFrames.length > 30) { this.startReplay(); return; }
      if (this.phaseT > 1.4) this.finish();
      return;
    }
    if (ph === 'result') {
      if (this.winner && this.winner.talk <= 0 && Math.random() < dt * 0.35) this.winner.say(Math.random() < 0.5 ? 'win' : 'taunt');
      if (this.attract && this.phaseT > 7) this.rematch();
    }
  }

  private finish() {
    this.setPhase('result');
    this.events.call(this.winner ? `${this.winner.name}獲勝！` : '平手！', 'win');
    this.events.result(this.winner);
    this.winner?.say('win');
  }

  skip() {
    if (this.phase === 'count' && this.downed && this.downed.state === 'down') {
      this.sneak = 0;
      this.count = (this.downed.knockdowns >= 2 ? 10 : this.getUpAt) - 1;
      this.countT = this.player ? 0.55 : 1;
    } else if (this.phase === 'ko' || this.replay) {
      this.replay = this.replayFrame = null;
      this.events.replay(false);
      this.finish();
    }
  }

  rematch() {
    this.cues.length = this.frames.length = this.kdFrames.length = 0;
    this.pendingHits = undefined;
    this.kdPending = false;
    this.replay = this.replayFrame = null;
    this.events.replay(false);
    this.slowT = this.bellFreeze = 0;
    this.timeScale = 1;
    this.refLineT = rnd(14, 22);
    this.refDownT = -1;
    this.events.call('', 'clear');
    this.kicksThisRound = 0;
    for (const f of this.people) {
      const s = SPAWN[f.who];
      f.rd.teleport(s.pos.clone().multiplyScalar(f.who === 'ref' ? 1 : 0.68), s.yaw);
      f.rd.strength = 1;
      f.facingYaw = s.yaw;
      f.hp = 100;
      f.meter = 0;
      f.knockdowns = 0;
      f.stagger = 0;
      f.dazed = 0;
      f.stars = 0;
      f.flex = 0;
      f.thrownAt = -10;
      f.frozen = f.talk = f.staggerDepth = 0;
      f.ai.retreat = 0;
      f.ai.attackCool = 0.32;
      f.pointing = 0;
      f.grabbed = false;
      f.bag.reset();
      f.lookAt = null;
      f.move.set(0, 0, 0);
      f.setState('stand');
    }
    this.grab = null;
    this.downed = null;
    this.winner = null;
    for (const f of this.fighters) f.setState('fight');
    this.setPhase('fight');
    this.events.bell(1);
    this.later(0.18, () => this.events.ref('box'));
    this.events.rematch();
  }

  /** The referee keeps out of the way, then stands over a downed man to count. */
  private refBrain(_dt: number) {
    const r = this.ref;
    if (!r.conscious) return;
    const me = r.pelvis(new Vector3());
    let goal: Vector3;
    let look: Vector3;
    if (this.phase === 'count' && this.downed) {
      const d = this.downed.rd.pos('chest');
      const cam = new Vector3(0, 0, 6);
      const off = cam.sub(d).setY(0).normalize().multiplyScalar(-0.2);
      goal = d.clone().add(new Vector3(0, 0, -1.05)).add(off);
      const standing = this.downed === this.tank ? this.noodle : this.tank;
      look = this.sneak === 3 ? standing.rd.pos('chest') : d;
    } else {
      const a = this.tank.pelvis(new Vector3()), b = this.noodle.pelvis(new Vector3());
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const axis = b.clone().sub(a).setY(0);
      if (axis.lengthSq() < 1e-4) axis.set(1, 0, 0);
      axis.normalize();
      // stand to the far side (away from the camera), ~1.7 m off the fighting line
      const perp = new Vector3(-axis.z, 0, axis.x);
      if (perp.z > 0) perp.negate();
      goal = mid.clone().addScaledVector(perp, 1.7);
      look = mid;
    }
    goal.z = Math.max(-3.2, Math.min(2.6, goal.z));
    const edge = walkingWidth(goal.z);
    goal.x = Math.max(-edge, Math.min(edge, goal.x));
    r.lookAt = look;
    const to = goal.sub(me).setY(0);
    const d = to.length();
    r.move.copy(d > 0.25 ? to.normalize().multiplyScalar(Math.min(1.3, d * 1.4)) : to.set(0, 0, 0));
  }

  // ---------- grabbing ----------

  /** Ray in world space; returns what was picked. */
  pick(origin: Vector3, dir: Vector3, hover = false, now = performance.now(), maxDistance = 40): Owner | null {
    const ray = new RAPIER.Ray(origin, dir);
    const filter = ((0xffff) << 16) | (0xffff & ~GROUP_WORLD);
    const hit = this.world.castRay(ray, maxDistance, true, undefined, filter);
    if (!hit) return null;
    const o = this.ownerOf(hit.collider.handle);
    if (!o) return null;
    if (hover) return o;
    const toi = (hit as unknown as { timeOfImpact?: number; toi?: number }).timeOfImpact ?? (hit as unknown as { toi: number }).toi;
    const p = origin.clone().addScaledVector(dir, toi);
    const body = o.part.body;
    const t = body.translation(), r = body.rotation();
    const local = p.clone().sub(_v.set(t.x, t.y, t.z)).applyQuaternion(new Quaternion(r.x, r.y, r.z, r.w).invert());
    this.grab = { owner: o, body, target: p.clone(), local, t: now, moved: 0, velocity: new Vector3() };
    o.fighter.grabbed = true;
    if (o.fighter.conscious && o.fighter.talk <= 0) o.fighter.say('grab');
    return o;
  }

  grabPoint() {
    if (!this.grab) return null;
    const b = this.grab.body;
    const t = b.translation(), r = b.rotation();
    return this.grab.local.clone().applyQuaternion(new Quaternion(r.x, r.y, r.z, r.w)).add(_v.set(t.x, t.y, t.z));
  }

  moveGrab(p: Vector3, now = performance.now()) {
    if (!this.grab) return;
    p.y = Math.min(4.6, Math.max(p.y, -0.6));
    p.x = Math.max(-10, Math.min(10, p.x));
    const g = this.grab;
    p.z = g.owner.fighter.who === 'ref' ? Math.max(-END, Math.min(END, p.z)) : g.target.z;
    const elapsed = Math.max(8, now - g.t);
    const delta = _v.copy(p).sub(g.target);
    g.moved += delta.length();
    g.velocity.lerp(delta.multiplyScalar(1000 / elapsed).clampLength(0, 11), 1 - Math.exp(-elapsed / 19));
    g.t = now;
    g.target.copy(p);
  }

  release(tap: boolean, now = performance.now(), cancelled = false) {
    const g = this.grab;
    if (!g) return;
    this.grab = null;
    const f = g.owner.fighter;
    f.grabbed = false;
    if (cancelled) return;
    if (!tap && g.moved > 0.08) {
      f.thrownAt = this.time;
      // Even a flick completed between two animation frames transfers momentum.
      // Let a held drag decay and never boost someone already moving faster.
      const speed = g.velocity.length() * Math.exp(-Math.max(0, now - g.t - 20) / 42);
      if (speed > 1.4) {
        const dir = g.velocity.normalize();
        const boost = Math.max(0, speed * 0.82 - f.rd.comVel(_v).dot(dir));
        f.rd.impulseAll(dir.multiplyScalar(Math.min(6.8, boost)));
        f.stagger = Math.max(f.stagger, 0.45);
        f.staggerDepth = Math.max(f.staggerDepth, 0.78);
        if (f.conscious && f.talk <= 0) f.say('whoa');
      }
    }
    if (tap) {
      // a poke: he flinches, hops and complains
      f.stagger = Math.max(f.stagger, 0.4);
      f.staggerDepth = Math.max(f.staggerDepth, 0.45);
      g.body.applyImpulse({ x: 0, y: 6, z: -4 }, true);
      if (f.conscious) f.say('poke');
    }
  }

  private holdGrab() {
    const g = this.grab;
    if (!g) return;
    const b = g.body;
    const p = this.grabPoint()!;
    const v = b.linvel();
    const mass = g.owner.fighter.rd.totalMass * 0.55;
    const ax = (g.target.x - p.x) * 172 - v.x * 18;
    const ay = (g.target.y - p.y) * 172 - v.y * 18 + 9.81 * 1.65;
    const az = (g.target.z - p.z) * 172 - v.z * 18;
    const a = Math.hypot(ax, ay, az);
    const k = a > 90 ? 90 / a : 1;
    b.applyImpulseAtPoint({ x: ax * k * mass * H, y: ay * k * mass * H, z: az * k * mass * H }, p, true);
  }

  // ---------- keep things in play ----------

  private rescue(dt: number) {
    for (const f of this.people) {
      const p = f.rd.pos('pelvis', _v);
      if (!Number.isFinite(p.x + p.y + p.z) || p.y < -0.5 || p.y > CAR.roof + 0.5 ||
          Math.abs(p.x) > CAR.wall + 0.3 || Math.abs(p.z) > END) {
        const s = SPAWN[f.who];
        f.rd.teleport(s.pos, s.yaw);
        continue;
      }
      // Let a thrown referee drift down the aisle, then bring him back.
      if (f.who === 'ref' && Math.abs(p.z) > 3 && this.grab?.owner.fighter !== f) {
        const excess = p.z - Math.sign(p.z) * 3;
        const acceleration = -12 * excess - 2 * f.rd.comVel(_v2).z;
        f.rd.impulseAll(_v3.set(0, 0, dt * acceleration));
      }
    }
  }

  // ---------- replay ----------

  /** Frames around the last knockdown blow, kept for the KO replay. */
  kdFrames: Frame[] = [];
  private kdPending = false;

  private pendingHits?: Impact[];

  // Attach contacts to the first pose that includes them. A single screen
  // frame can contain several physics steps, or no contact at all.
  private impact(...hit: Impact) {
    (this.pendingHits ??= []).push(hit);
    this.events.hit(...hit, false);
  }

  private record() {
    const bodies = new Float32Array(this.people.length * PART_NAMES.length * 7 + 2 * BAG_FRAME);
    let i = 0;
    for (const f of this.people) for (const n of PART_NAMES) {
      const b = f.rd.parts[n].body;
      const t = b.translation(), r = b.rotation();
      bodies[i++] = t.x; bodies[i++] = t.y; bodies[i++] = t.z; bodies[i++] = r.x; bodies[i++] = r.y; bodies[i++] = r.z; bodies[i++] = r.w;
    }
    this.tank.bag.write(bodies, i);
    this.noodle.bag.write(bodies, i + BAG_FRAME);
    this.frames.push({ t: this.time, bodies, hits: this.pendingHits });
    this.pendingHits = undefined;
    while (this.frames.length && this.frames[0].t < this.time - 4.5) this.frames.shift();
    if (this.kdPending && this.time >= this.koTime + 1.3) {
      this.kdPending = false;
      this.kdFrames = this.frames.filter((f) => f.t >= this.koTime - 2.2);
    }
  }

  private startReplay() {
    const fr = this.kdFrames;
    const from = Math.max(fr[0].t, this.koTime - 1.8);
    const to = Math.min(fr[fr.length - 1].t, this.koTime + 1.1);
    this.setPhase('replay');
    const i = fr.findIndex(frame => frame.t >= from) - 1;
    this.replay = { from, to, t: from, i };
    this.replayFrame = fr[Math.max(i, 0)];
    this.events.replay(true);
    this.voiceAt = this.koTime + 0.09;
    this.voiced = false;
  }

  voiceAt = 0;
  voiced = false;

  /** Pose to show (a recorded frame) while replaying; null when live. */
  replayFrame: Frame | null = null;

  private stepReplay(dt: number) {
    const R = this.replay!;
    const fr = this.kdFrames;
    R.t = Math.min(R.t + dt * .56, R.to);
    // Emit each recorded impact just once, even across skipped or repeated
    // frames. Never run the collision or damage code during playback.
    while (R.i + 1 < fr.length && fr[R.i + 1].t <= R.t) {
      this.replayFrame = fr[++R.i];
      const hits = this.replayFrame.hits;
      if (hits) for (const hit of hits) this.events.hit(...hit, true);
    }
    if (!this.voiced && R.t >= this.voiceAt) {
      this.voiced = true;
      this.events.replayVoice(this.downed ?? this.tank);
    }
    if (R.t >= R.to) {
      this.replay = null;
      this.replayFrame = null;
      this.events.replay(false);
      this.finish();
    }
  }

  /** Where a man's chest is drawn: the replayed pose during the replay, else the live body. */
  drawnChest(f: Fighter) {
    const v = new Vector3();
    this.partTransform(this.people.indexOf(f), PART_NAMES.indexOf('chest'), v, new Quaternion());
    return v;
  }

  bagPose(f: Fighter, grip: Vector3, load: Vector3) {
    const frame = this.replayFrame?.bodies;
    if (!frame) {
      grip.copy(f.bag.grip);
      load.copy(f.bag.load);
      return f.bag.heldBySeat;
    }
    const i = frame.length - (f === this.tank ? 2 : 1) * BAG_FRAME;
    grip.fromArray(frame, i);
    load.fromArray(frame, i + 3);
    return frame[i + 6];
  }

  /** Transform of a part for drawing (live or replay). */
  partTransform(fi: number, pi: number, pos: Vector3, quat: Quaternion) {
    const fr = this.replayFrame;
    if (fr) {
      const o = (fi * PART_NAMES.length + pi) * 7;
      const b = fr.bodies;
      pos.set(b[o], b[o + 1], b[o + 2]);
      quat.set(b[o + 3], b[o + 4], b[o + 5], b[o + 6]);
      return;
    }
    const body = this.people[fi].rd.parts[PART_NAMES[pi]].body;
    const t = body.translation(), r = body.rotation();
    pos.set(t.x, t.y, t.z);
    quat.set(r.x, r.y, r.z, r.w);
  }

  // ---------- player ----------

  setPlayer(who: 'tank' | 'noodle' | null) {
    for (const f of this.fighters) { f.human = false; f.clearInput(); }
    this.player = who ? this[who] : null;
    if (this.player) this.player.human = true;
    this.attract = !who;
  }
}

