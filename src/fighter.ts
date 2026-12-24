import { Quaternion, Vector3 } from 'three';
import { Ragdoll, type PartName } from './ragdoll';
import { walkingWidth } from './cabin';
import { ShoppingBag } from './bag';
import { moves, type Action, type Stunt, type AttackKind } from './moves';

export type Who = 'tank' | 'noodle' | 'ref';
export type State = 'fight' | 'down' | 'getup' | 'win' | 'lose' | 'stand' | 'count';
/** Voice lines a person can say (see Tools/voices.py). */
export type Line = 'punch' | 'kick' | 'hay' | 'hurt' | 'down' | 'getup' | 'win' | 'taunt' | 'grab' | 'whoa' | 'whiff' | 'poke' | 'pass' | 'bag' | 'boot';

export interface Attack {
  kind: AttackKind;
  /** Which fist or foot. */
  side: 'l' | 'r';
  t: number;
  target: Vector3;
  hit: boolean;
  boot: boolean;
}

export interface FighterHooks {
  /** Play a voice line (if sound is on); returns its length in seconds. */
  say(f: Fighter, line: Line): number;
  stunt(f: Fighter, kind: Stunt): void;
  attackThrown(f: Fighter, a: Attack): void;
  /** A haymaker hit nothing: he spins round and falls over. */
  whiff(f: Fighter): void;
}

const Y = new Vector3(0, 1, 0);
const X = new Vector3(1, 0, 0);
const _v = new Vector3();
const _v2 = new Vector3();
const _v3 = new Vector3();
const _q = new Quaternion();
const _q2 = new Quaternion();

const slack = { head: 0.3, uarm_l: 0.15, uarm_r: 0.15, thigh_l: 0.4, thigh_r: 0.4, belly: 0.55 };
const airborne = { head: 0.55, belly: 0.65, uarm_l: 0.6, uarm_r: 0.6 };
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export class Fighter {
  hp = 100;
  /** Haymaker charge, 0–100, from landed hits. */
  meter = 0;
  knockdowns = 0;
  wins = 0;
  state: State = 'fight';
  stateT = 0;
  opp: Fighter | null = null;
  /** Desired planar velocity in world, m/s. */
  move = new Vector3();
  facingYaw = 0;
  /** Player-controlled? */
  human = false;
  attack: Attack | null = null;
  readonly bag: ShoppingBag;
  private nextKick: 'l' | 'r' = 'l';
  private queued: AttackKind | null = null;
  private queueTime = 0;
  private heldStrikes: AttackKind[] = [];
  private hopBuffer = 0;
  private hopCooldown = 0;
  private flopHeld = false;
  private limpTime = 0;
  private flopCooldown = 0;
  private dive = false;
  private airborne = false;
  private spring = 0;
  private landedAt = -10;
  private lastStunt = -10;
  private lastImpact = -10;
  get loose() { return this.limpTime > 0 || this.flopHeld; }
  get diving() { return this.dive; }
  get landing() { return this.time - this.landedAt < 0.14; }
  get flying() { return this.airborne && !this.loose; }
  /** Seconds of talking left (the mouth flaps). */
  talk = 0;
  /** Seconds of stagger left (muscles weak). */
  stagger = 0;
  staggerDepth = 0;
  /** Seconds of seeing stars. */
  dazed = 0;
  /** Dizzy stars over the head (s): only for the big ones (a haymaker, a whiffed haymaker, getting up off the canvas). */
  stars = 0;
  /** Seconds of showing off (double biceps) while the other man is on the floor. */
  flex = 0;
  /** Seconds left frozen mid-move (the bell rang by accident). */
  frozen = 0;
  grabbed = false;
  thrownAt = -10;
  /** Face expression weights the view reads ("open" drives the models' open-mouth shape: a yell). */
  face = { open: 0, grin: 0.4, ouch: 0, blink: 0, shout: 0 };
  blinkT = rnd(1, 4);
  walkPhase = 0;
  time = 0;
  ai = { range: 0.9, attackCool: 0, think: 0, retreat: 0, sawHay: null as Attack | null };
  /** World position this person wants to stand at (ref, neutral corner). */
  goal: Vector3 | null = null;
  lookAt: Vector3 | null = null;
  pointing = 0;

  constructor(readonly who: Who, readonly rd: Ragdoll, readonly hooks: FighterHooks) {
    this.facingYaw = rd.spawnYaw;
    this.bag = new ShoppingBag(who === 'tank');
  }

  get name() { return this.who === 'tank' ? '博愛座阿姨' : this.who === 'noodle' ? '捷運乘客' : '裁判'; }
  get conscious() { return this.state !== 'down' && this.state !== 'lose'; }
  private get build() { return this.who === 'tank' ? 'tank' : 'noodle'; }

  pelvis(out = new Vector3()) { return this.rd.pos('pelvis', out); }
  head(out = new Vector3()) { return this.rd.pos('head', out); }

  setState(s: State) {
    this.state = s;
    this.stateT = 0;
    this.move.set(0, 0, 0);
    this.resetActions();
    if (s === 'down') this.flex = 0;
  }

  clearInput() {
    this.heldStrikes.length = 0;
    this.queued = null;
    this.hopBuffer = 0;
    this.flopHeld = false;
    this.move.set(0, 0, 0);
  }

  resetActions() {
    this.clearInput();
    this.attack = null;
    this.limpTime = this.hopCooldown = this.flopCooldown = this.spring = 0;
    this.dive = this.airborne = false;
    this.landedAt = -10;
  }

  /** One queued attack, newest tap wins. Stunts are independently composable with strikes. */
  press(action: Action) {
    if (this.state !== 'fight') return;
    // The last held attack repeats. A tap can interrupt it for one move
    // without losing the finger that's still down on the first button.
    if (this.human && (action === 'jab' || action === 'cross' || action === 'kick')) {
      this.release(action);
      this.heldStrikes.push(action);
    }
    if (this.grabbed || this.frozen > 0) return;
    if (action === 'pass') {
      if (!this.bag.canPass || this.loose || this.attack?.kind === 'bag') return;
      if (this.queued === 'bag') this.queued = null;
      this.bag.pass();
      this.hooks.stunt(this, 'pass');
      if (this.bag.away) this.say('pass');
    } else if (action === 'hop') {
      this.hopBuffer = 0.16;
    } else if (action === 'flop') {
      if (this.flopCooldown <= 0 && !this.loose) this.flop();
      if (this.loose) this.flopHeld = true;
    } else {
      if (action === 'hay' && this.meter < 100 || action === 'bag' && !this.bag.ready) return;
      this.queued = action;
      const current = this.attack;
      const remaining = current && current.kind !== 'hay'
        ? this.windup(current) + this.strike(current) + this.recover(current) - current.t : 0;
      const followUp = action === 'kick' && this.bag.offering;
      this.queueTime = Math.max(followUp ? .65 : action === 'hay' ? 0.6 : 0.34, remaining);
    }
  }

  release(action: Action) {
    if (action === 'flop') this.flopHeld = false;
    const i = this.heldStrikes.findIndex(held => held === action);
    if (i !== -1) this.heldStrikes.splice(i, 1);
  }

  private launchDir() {
    return this.move.lengthSq() > 0.09 ? this.move.clone().normalize()
      : new Vector3(Math.sin(this.facingYaw), 0, Math.cos(this.facingYaw));
  }

  /** Throw the shoulders forward off a planted foot. In flight tuck into a roll
   * using opposing impulses on hips and chest, keeping the centre of mass on its arc. */
  private flop() {
    const rd = this.rd;
    const dir = this.launchDir();
    const planted = this.supported() && !this.airborne;
    this.attack = this.queued = null;
    this.limpTime = planted ? 0.68 : 0.56;
    this.flopCooldown = 0.55;
    this.dive = true;
    this.lastStunt = this.time;
    rd.strength = 0;
    if (planted) {
      const speed = rd.comVel(_v).dot(dir);
      rd.impulseAll(dir.clone().multiplyScalar(Math.max(0, 3.35 - speed)).setY(1.5));
    }
    const shove = dir.multiplyScalar(rd.totalMass * (planted ? 0.82 : 1.2));
    rd.parts.chest.body.applyImpulse(shove, true);
    rd.parts.pelvis.body.applyImpulse(shove.negate(), true);
    this.hooks.stunt(this, 'flop');
  }

  /** Ground contact is needed for takeoff. A sprawled fighter can spring up off his back. */
  private supported() {
    return this.rd.lowestFoot() < 0.155 || this.pelvis(_v).y < 0.24 || this.rd.pos('chest', _v).y < 0.25;
  }

  private hop() {
    const rd = this.rd;
    const dir = this.launchDir();
    const speed = rd.comVel(_v).dot(dir);
    const kip = this.loose || this.pelvis(_v).y < 0.6;
    const rise = (kip ? 4.6 : this.who === 'tank' ? 3.55 : 4.0) - rd.comVel(_v).y;
    rd.impulseAll(dir.multiplyScalar(Math.max(0, (this.move.lengthSq() > 0.09 ? 3.1 : 0.82) - speed)).setY(Math.min(5, Math.max(0, rise))));
    this.airborne = true;
    this.dive = this.flopHeld = false;
    this.limpTime = this.hopBuffer = 0;
    this.hopCooldown = 0.39;
    this.lastStunt = this.time;
    this.hooks.stunt(this, 'hop');
  }

  /** Once per real collision, even if a dozen limbs hit the mat in the same frame. */
  impact() {
    if (this.time - this.lastImpact < 0.33) return false;
    this.lastImpact = this.time;
    return true;
  }

  finishDive() { this.dive = false; }

  private actions(dt: number) {
    // Taps expire on the simulation clock, including time spent limp or grabbed.
    if (this.queued && (this.queueTime -= dt) <= 0) this.queued = null;
    if (this.state !== 'fight' || this.who === 'ref' || this.frozen > 0 || this.grabbed) return;
    this.hopCooldown -= dt;
    this.flopCooldown -= dt;
    this.spring -= dt;
    if (this.airborne && this.time - this.lastStunt > 0.18 && this.supported() && this.rd.comVel(_v).y < 0.6) {
      this.airborne = false;
      this.landedAt = this.time;
    }
    const wasLoose = this.loose;
    this.limpTime -= dt;
    if (this.flopHeld && this.limpTime < 0.04) this.limpTime = 0.04;
    if (wasLoose && !this.loose) {
      this.spring = 0.48;
      this.dive = false;
    }
    if (this.hopBuffer > 0 && this.hopCooldown <= 0 && this.supported() && !this.airborne) this.hop();
    this.hopBuffer -= dt;
    if (this.loose) {
      // A new strike after the dive starts brings the guard back early on landing.
      if (this.queued && !this.flopHeld && this.supported() && this.time - this.lastStunt > 0.28) this.limpTime = Math.min(this.limpTime, dt);
      return;
    }

    const next = this.queued ?? this.heldStrikes.at(-1);
    if (!next || this.stagger > (this.human ? 0.38 : 0.15)) return;
    if (next === 'kick' && this.bag.offering) return;
    const a = this.attack;
    if (a) {
      // Opposite hands may chain as soon as the previous fist reaches its target.
      const combo = a.kind === 'jab' && next === 'cross' || a.kind === 'cross' && next === 'jab';
      const delay = this.windup(a) + this.strike(a) + this.recover(a) * (combo ? 0.08 : 0.65);
      if (a.kind === 'hay' || a.t < delay) return;
    }
    this.queued = null;
    if (next === 'hay') {
      if (this.meter < 100) return;
      this.meter = 0;
    }
    this.startAttack(next);
  }

  say(line: Line) {
    this.talk = Math.max(this.talk, this.hooks.say(this, line));
  }

  hurt(dmg: number, stagger: number) {
    if (this.who === 'ref') return;
    this.hp = Math.max(0, this.hp - dmg);
    if (stagger > 0) {
      this.stagger = Math.max(this.stagger, 0.25 + stagger * 0.5);
      this.staggerDepth = Math.max(this.staggerDepth, Math.min(0.75, stagger));
      if (stagger >= 0.7) this.dazed = Math.max(this.dazed, 1.6);
    }
    this.face.ouch = 1;
  }

  /** Attack timings (s). */
  windup(a: Attack) { return a.boot ? .18 : moves[a.kind][this.build][0]; }
  strike(a: Attack) { return a.boot ? .26 : moves[a.kind][this.build][1]; }
  recover(a: Attack) { return moves[a.kind][this.build][2]; }
  /** Is this attack in its striking window (where contact counts)? */
  striking(a: Attack) { return a.t >= this.windup(a) * (a.kind === 'jab' || a.kind === 'cross' ? 0.55 : 0.85) && a.t < this.windup(a) + this.strike(a) + 0.06; }

  /** Update intent and joint targets on the same tick as the solver. */
  think(dt: number) {
    this.time += dt;
    this.stateT += dt;
    const rd = this.rd;

    if (this.stagger > 0) this.stagger -= dt; else this.staggerDepth = 0;
    if (this.frozen > 0) this.frozen -= dt;
    if (this.dazed > 0) this.dazed -= dt;
    if (this.stars > 0) this.stars -= dt;
    if (this.flex > 0) this.flex -= dt;
    if (this.talk > 0) this.talk -= dt;

    this.actions(dt);

    // strength
    let target = 1;
    if (this.state === 'down' || this.state === 'lose' || this.loose) target = 0;
    else if (this.state === 'getup') target = Math.min(1, 0.25 + this.stateT / 1.1);
    if (this.grabbed) target = Math.min(target, 0.4);
    if (this.stagger > 0) target *= 1 - this.staggerDepth;
    const rate = target < rd.strength ? 15 : this.spring > 0 ? 10 : 4;
    rd.strength += (target - rd.strength) * Math.min(1, rate * dt);

    // facing (a haymaker commits: no turning once the swing starts)
    const me = this.pelvis(_v);
    const look = this.lookAt ?? (this.opp ? this.opp.pelvis(_v2) : null);
    if (look && (!this.attack || this.attack.kind !== 'hay' || this.attack.t < this.windup(this.attack))) {
      const dx = look.x - me.x, dz = this.who === 'ref' ? look.z - me.z : 0;
      if (dx * dx + dz * dz > 0.01) this.facingYaw = Math.atan2(dx, dz);
    }

    // brain
    if (!this.human && this.who !== 'ref') this.brain(dt);

    // face
    this.blinkT -= dt;
    if (this.blinkT < 0) { this.face.blink = 1; if (this.blinkT < -0.12) { this.blinkT = rnd(1.5, 4.5); } } else this.face.blink *= 0.5;
    const A = this.attack;
    let open = 0;
    if (this.talk > 0) open = 0.25 + 0.55 * Math.abs(Math.sin(this.time * 17));
    if (A?.kind === 'hay' && A.t < this.windup(A) + this.strike(A)) open = 1;
    if (A?.kind === 'kick' && A.t > this.windup(A) * 0.5 && A.t < this.windup(A) + this.strike(A)) open = Math.max(open, 0.8);
    if (this.state === 'down') open = 0.25;
    if (this.who === 'ref') this.face.shout = this.talk > 0 ? open : 0;
    this.face.open += (open - this.face.open) * Math.min(1, 18 * dt);
    this.face.grin += ((this.flex > 0 || this.state === 'win' ? 1 : this.conscious ? 0.4 : 0.1) - this.face.grin) * Math.min(1, 4 * dt);
    this.face.ouch = Math.max(this.stagger > 0 || this.dazed > 0 ? 0.8 : 0, this.face.ouch - dt * 2);

    this.pose(dt);
  }

  private brain(dt: number) {
    const opp = this.opp;
    if (!opp) return;
    const ai = this.ai;
    const me = this.pelvis(new Vector3());
    const them = opp.pelvis(new Vector3());
    const dist = Math.abs(them.x - me.x);
    const dir = Math.sign(them.x - me.x);
    if (this.state !== 'fight') return; // the game steers him outside the fight (neutral corner, win lap)
    this.move.set(0, 0, 0);
    if (this.grabbed || this.frozen > 0 || this.loose) return;
    const tank = this.who === 'tank';
    ai.think -= dt;
    if (ai.think <= 0) {
      ai.think = rnd(0.4, 1.1);
      ai.range = tank ? rnd(0.75, 1.0) : rnd(0.75, 1.2);
      if (Math.random() < (tank ? 0.1 : 0.22)) ai.retreat = rnd(0.4, 0.9);
    }
    const speed = tank ? 1.45 : 1.9;
    // a haymaker is telegraphed a mile off: often he just steps back and lets it hit the air
    const H = opp.attack?.kind === 'hay' ? opp.attack : null;
    if (H && H !== ai.sawHay) {
      ai.sawHay = H;
      if (Math.random() < (tank ? 0.35 : 0.5)) ai.retreat = opp.windup(H) + opp.strike(H) + 0.1;
    }
    if (ai.retreat > 0) {
      ai.retreat -= dt;
      this.move.x = -dir * speed * (H ? 1.7 : .8);
    } else if (dist > ai.range + .15) this.move.x = dir * speed * Math.min(1, (dist - ai.range) * 1.6 + .3);
    else if (dist < ai.range - .25) this.move.x = -dir * speed * .6;
    if (Math.abs(me.x) > walkingWidth(0)) this.move.x -= Math.sign(me.x) * .8;
    if (this.attack) this.move.multiplyScalar(0.35);
    // Watch mode gets the same moves, with occasional very bad tactical decisions.
    ai.attackCool -= dt;
    if (ai.attackCool > 0 || this.attack || opp.state !== 'fight') return;
    if (dist > 1.25 && dist < 2.4 && this.time - this.lastStunt > 5 && Math.random() < dt * 1.4) {
      const flop = Math.random() < 0.48;
      this.press(flop ? 'flop' : 'hop');
      this.release('flop');
      ai.attackCool = flop ? 1.05 : 0.18;
    } else if (dist < 1.35) {
      const roll = Math.random();
      if (this.bag.ready && roll < .08) {
        this.press('pass');
        ai.attackCool = .75;
        return;
      }
      this.press(this.bag.canBoot ? 'kick' : this.meter >= 100 && Math.random() < 0.68 ? 'hay'
        : roll < (tank ? 0.28 : 0.34) ? 'kick' : this.bag.ready && roll < .46 ? 'bag'
        : roll < .72 ? 'jab' : 'cross');
      ai.attackCool = tank ? rnd(0.38, 0.84) : rnd(0.25, 0.62);
    }
  }

  private aim(opp: Fighter, kind: AttackKind, out?: Vector3) {
    if (kind === 'kick' || kind === 'bag') return opp.rd.pos('belly', out);
    return kind === 'cross' ? opp.rd.pos('chest', out) : opp.head(out);
  }

  private startAttack(kind: AttackKind) {
    const opp = this.opp;
    if (!opp) return;
    const side = kind === 'bag' ? this.bag.side : kind === 'jab' ? 'l' : kind === 'kick' ? this.nextKick : 'r';
    if (kind === 'kick') this.nextKick = side === 'l' ? 'r' : 'l';
    const target = this.aim(opp, kind);
    const boot = kind === 'kick' && this.bag.canBoot;
    this.attack = { kind, side, t: 0, target, hit: false, boot };
    if (boot) this.bag.boot();
    // Step into an out-of-range strike if the player isn't already steering.
    // The step pushes off the canvas. It can't change an airborne trajectory.
    if (this.human && this.move.lengthSq() < 0.01 && kind !== 'hay' && !this.airborne && this.supported()) {
      const gap = this.distTo(opp);
      if (gap > 0.86) this.rd.impulseAll(this.launchDir().multiplyScalar(Math.min(1.65, (gap - 0.86) * 5)));
    }
    if (boot) this.say('boot');
    else if (kind === 'bag' || kind === 'hay' || (kind === 'kick' && this.talk <= 0)) this.say(kind);
    else if (this.talk <= 0 && Math.random() < 0.26) this.say('punch');
    this.hooks.attackThrown(this, this.attack);
  }

  /** Spin round on a missed haymaker and fall over. */
  private whiffed(side: 'l' | 'r') {
    const tank = this.who === 'tank';
    this.stagger = 0.92;
    this.staggerDepth = 0.93;
    this.dazed = Math.max(this.dazed, 2.4);
    this.stars = Math.max(this.stars, 2.4);
    const spin = (side === 'l' ? 1 : -1) * (tank ? 26 : 12);
    this.rd.parts.chest.body.applyTorqueImpulse({ x: 0, y: spin, z: 0 }, true);
    this.rd.parts.pelvis.body.applyTorqueImpulse({ x: 0, y: spin * 0.6, z: 0 }, true);
    this.say('whiff');
    this.hooks.whiff(this);
  }

  /** Joint targets for this frame. */
  private pose(dt: number) {
    const rd = this.rd;
    const t = this.time;
    const isRef = this.who === 'ref';

    // defaults: boxer guard
    let bellyP = 0.06, chestP = 0.1, headP = -0.05, chestYaw = 0, chestRoll = 0, headYaw = 0, headRoll = 0;
    let lean = 0;
    const armL = { u: new Vector3(0.3, -0.62, 0.56), l: new Vector3(-0.22, 0.78, 0.5) };
    const armR = { u: new Vector3(-0.3, -0.62, 0.56), l: new Vector3(0.22, 0.78, 0.5) };
    if (isRef) {
      armL.u.set(0.25, -1, 0.05); armL.l.set(0.1, -1, 0.25);
      armR.u.set(-0.25, -1, 0.05); armR.l.set(-0.1, -1, 0.25);
      chestP = 0.04; bellyP = 0.02;
    }

    // walking: legs step in the direction of travel
    const vel = rd.comVel(_v3);
    vel.y = 0;
    const speed = vel.length();
    this.walkPhase += dt * (speed > 0.15 ? 6 + speed * 3.5 : 3.2);
    const qYawInv = _q.setFromAxisAngle(Y, -this.facingYaw);
    const local = vel.clone().applyQuaternion(qYawInv); // character frame
    const stride = Math.min(0.55, speed * 0.42);
    const m = speed > 0.05 ? local.clone().normalize() : new Vector3(0, 0, 1);
    const swingAxis = new Vector3(-m.z, 0, m.x); // rotates "down" toward m
    const legs: Record<'legL' | 'legR', { u: Vector3; l: Vector3 }> = {} as never;
    for (const [k, phase, sx] of [['legL', 0, 1], ['legR', Math.PI, -1]] as const) {
      const s = Math.sin(this.walkPhase + phase);
      const c = Math.cos(this.walkPhase + phase);
      const swing = stride * s;
      const bounce = speed > 0.15 ? 0 : 0.06 * Math.max(0, Math.sin(this.walkPhase * 2));
      const u = new Vector3(0.09 * sx, -1, 0.03).normalize().applyAxisAngle(swingAxis, swing);
      const knee = 0.22 + bounce + (speed > 0.15 ? Math.max(0, c) * Math.min(1, speed) * 0.9 : 0);
      const l = u.clone().applyAxisAngle(X, -knee); // bend backward
      legs[k] = { u, l };
    }

    // Feet tuck in flight. The landing folds the knees briefly.
    if (this.flying) {
      legs.legL.u.set(0.3, -0.4, 0.95); legs.legL.l.set(0, -0.95, -0.25);
      legs.legR.u.set(-0.3, -0.75, -0.35); legs.legR.l.set(0, -0.35, -1);
      armL.u.set(0.9, 0.5, 0.2); armR.u.set(-0.9, 0.5, 0.2);
      headP -= 0.25;
    } else if (this.landing) {
      bellyP += 0.32;
      for (const leg of [legs.legL, legs.legR]) { leg.u.z += 0.42; leg.l.z -= 0.46; }
    }
    // attacks
    const A = this.attack;
    if (!A && this.bag.inTransit) {
      const arm = this.bag.side === 'l' ? armL : armR;
      const k = Math.sin(Math.PI * this.bag.heldBySeat);
      arm.u.lerp(_v.set(0, -.15, 1), k);
      arm.l.lerp(_v.set(0, .25, 1), k);
    }
    if (A) {
      if (this.frozen <= 0) A.t += dt;
      const wu = this.windup(A), st = this.strike(A), rc = this.recover(A);
      const sgn = A.side === 'l' ? 1 : -1;
      // keep tracking the target a little
      if (this.opp) A.target.lerp(this.aim(this.opp, A.kind, _v), Math.min(1, dt * 6));
      if (A.kind !== 'kick') {
        const arm = A.side === 'l' ? armL : armR;
        const other = A.side === 'l' ? armR : armL;
        if (A.t < wu) {
          const k = A.t / wu;
          if (A.kind === 'bag') {
            arm.u.lerp(_v.set(.8 * sgn, -.34, -.62), k);
            arm.l.lerp(_v.set(.74 * sgn, -.2, -.45), k);
            chestYaw += .85 * sgn * k;
            lean -= .12 * k;
          } else if (A.kind === 'hay') {
            // windmill the arm one and a quarter turns, leaning back, other arm out for balance
            const a = k * Math.PI * 2.5;
            arm.u.set(0.3 * sgn, -Math.cos(a), -Math.sin(a));
            arm.l.copy(arm.u);
            other.u.set(-0.9 * sgn, -0.2, 0.3); other.l.set(-0.9 * sgn, 0.1, 0.4);
            chestYaw += 0.75 * sgn * k;
            chestP -= 0.25 * k; headP -= 0.3 * k;
            lean -= 0.12 * k;
          } else {
            arm.u.lerp(new Vector3(0.4 * sgn, -0.35, -0.25), k);
            arm.l.lerp(new Vector3(0.05 * sgn, 0.6, 0.8), k);
            chestYaw += 0.35 * sgn * k;
          }
        } else if (A.t < wu + st) {
          // aim the whole arm at the target in the chest's frame
          const shoulder = rd.pos(A.side === 'l' ? 'uarm_l' : 'uarm_r', new Vector3());
          const dir = A.target.clone().sub(shoulder).normalize();
          dir.applyQuaternion(rd.rot('chest', _q2).invert());
          if (A.kind === 'bag') {
            const arc = (A.t - wu) / st;
            dir.y -= .86 * (1 - arc);
            dir.x += sgn * (.42 - arc * .75);
            dir.normalize();
          }
          arm.u.copy(dir); arm.l.copy(dir);
          chestYaw -= (A.kind === 'hay' ? 1.2 : A.kind === 'cross' || A.kind === 'bag' ? 0.9 : 0.45) * sgn;
          chestP += A.kind === 'hay' ? 0.3 : 0.12;
          lean += A.kind === 'hay' ? 0.25 : 0.12;
        } else if (A.t < wu + st + rc) {
          chestYaw -= 0.2 * sgn * (1 - (A.t - wu - st) / rc);
        } else {
          this.attack = null;
          if (A.kind === 'hay' && !A.hit && this.conscious) this.whiffed(A.side);
        }
      } else {
        // a front kick: chamber the knee, snap the foot out at his belly, lean back to keep from falling over
        const leg = A.side === 'l' ? legs.legL : legs.legR;
        const stand = A.side === 'l' ? legs.legR : legs.legL;
        stand.u.set(0.06 * -sgn, -1, -0.08); stand.l.copy(stand.u).applyAxisAngle(X, -0.12);
        armL.u.set(0.75, -0.3, 0.35); armL.l.set(0.6, 0.3, 0.5);
        armR.u.set(-0.75, -0.3, 0.35); armR.l.set(-0.6, 0.3, 0.5);
        if (A.boot) {
          const brace = A.side === 'l' ? armR : armL;
          brace.u.set(-.72 * sgn, .24, -.6);
          brace.l.set(-.65 * sgn, .55, -.5);
        }
        if (A.t < wu) {
          const k = A.t / wu;
          leg.u.lerp(_v.set(0.05 * sgn, A.boot ? .24 : -.25, 1), k);
          leg.l.lerp(_v.set(0, -1, A.boot ? -.32 : .15), k);
          lean -= 0.15 * k;
        } else if (A.t < wu + st) {
          const hip = rd.pos(A.side === 'l' ? 'thigh_l' : 'thigh_r', new Vector3());
          const dir = A.target.clone().sub(hip).normalize();
          dir.applyQuaternion(rd.rot('pelvis', _q2).invert());
          leg.u.copy(dir).add(_v.set(0, 0.25, 0)).normalize(); leg.l.copy(dir);
          lean -= A.boot ? 0.5 : 0.3;
          chestP -= 0.2;
        } else if (A.t < wu + st + rc) {
          const k = 1 - (A.t - wu - st) / rc;
          leg.u.lerp(new Vector3(0.05 * sgn, -0.3, 1), k * 0.8);
          leg.l.lerp(new Vector3(0, -1, 0.3), k * 0.8);
          lean -= 0.15 * k;
        } else this.attack = null;
      }
    }

    // seeing stars: a slow, loose wobble
    if (this.dazed > 0 && this.conscious) {
      const k = Math.min(1, this.dazed);
      headRoll += Math.sin(t * 4.2) * 0.25 * k;
      chestRoll += Math.sin(t * 2.9) * 0.1 * k;
      headP += 0.12 * k;
    }

    // celebrate / show off / count
    if (this.state === 'win') {
      const pump = Math.sin(t * 7);
      armL.u.set(0.45, 0.85, 0.1); armL.l.set(0.15 + pump * 0.1, 1, 0.1);
      armR.u.set(-0.45, 0.85, 0.1); armR.l.set(-0.15 - pump * 0.1, 1, 0.1);
      headP = -0.45; chestP = -0.2;
    } else if (this.flex > 0 && this.conscious) {
      // double biceps at the man on the floor
      const squeeze = 0.12 * Math.max(0, Math.sin(t * 5));
      armL.u.set(0.95, 0.25 + squeeze, 0.1); armL.l.set(0.15, 1, 0.1);
      armR.u.set(-0.95, 0.25 + squeeze, 0.1); armR.l.set(-0.15, 1, 0.1);
      headP = -0.2; chestP = -0.18;
    }
    if (this.pointing > 0) {
      // the ref points a man back to his corner
      this.pointing -= dt;
      armR.u.set(-0.15, -0.35, 0.95); armR.l.set(-0.1, -0.45, 0.9);
      headP = Math.min(headP, -0.3);
    }
    if (isRef && this.state === 'count' && this.pointing <= 0) {
      // counting: right arm chops down on each beat
      const beat = (this.stateT % 1);
      const up = beat < 0.45 ? beat / 0.45 : 1 - (beat - 0.45) / 0.15;
      const k = Math.max(0, Math.min(1, up));
      armR.u.set(-0.2, -0.4 + 1.2 * k, 0.8 - 0.5 * k); armR.l.set(-0.05, -0.3 + 1.3 * k, 0.9 - 0.6 * k);
      chestP = 0.35; headP = 0.25;
    }
    if (this.grabbed) {
      // flail
      const f = (o: number) => Math.sin(t * 15 + o);
      armL.u.set(0.6 + 0.3 * f(0), 0.3 * f(1), 0.5 * f(2)); armL.l.set(0.3, 0.6 * f(3), 0.6);
      armR.u.set(-0.6 - 0.3 * f(4), 0.3 * f(5), 0.5 * f(6)); armR.l.set(-0.3, 0.6 * f(7), 0.6);
      legs.legL.u.set(0.2, -1, 0.6 * f(8)); legs.legL.l.set(0.1, -1, -0.5);
      legs.legR.u.set(-0.2, -1, -0.6 * f(8)); legs.legR.l.set(-0.1, -1, -0.5);
    }

    rd.setEuler('belly', bellyP, chestYaw * 0.4, chestRoll * 0.5);
    rd.setEuler('chest', chestP, chestYaw * 0.6, chestRoll * 0.5);
    // Track eye level, including the height difference and forward lean of the two commuters.
    if (this.opp && this.conscious) {
      const hp = rd.pos('head', _v);
      const op = this.opp.head(_v2);
      const qc = rd.rot('chest', _q2).invert();
      const d = op.sub(hp).applyQuaternion(qc);
      if (this.state === 'fight' && !this.loose) {
        const elevation = Math.atan2(d.y, Math.hypot(d.x, d.z));
        headP -= Math.max(-0.18, Math.min(0.66, elevation + 0.23));
      }
      headYaw = Math.max(-0.9, Math.min(0.9, Math.atan2(d.x, d.z)));
    }
    rd.setEuler('head', headP, headYaw, headRoll);
    rd.aimLimb('armL', armL.u, armL.l);
    rd.aimLimb('armR', armR.u, armR.l);
    rd.aimLimb('legL', legs.legL.u, legs.legL.l);
    rd.aimLimb('legR', legs.legR.u, legs.legR.l);
    rd.setHinge('foot_l', 0);
    rd.setHinge('foot_r', 0);
    this.leanP = lean;
  }

  leanP = 0;

  /** Physics substep: muscles, balance, walking, punches and kicks. */
  substep(dt: number) {
    const rd = this.rd;
    rd.drive(this.loose ? slack : this.flying ? airborne : undefined);
    const s = rd.strength;
    const grounded = rd.lowestFoot() < 0.28 || (this.spring > 0 && this.supported());
    const pelvis = rd.pos('pelvis', _v);
    const upright = this.conscious && !this.grabbed && !this.loose && s > 0.05;
    if (upright && grounded) {
      // stand up straight, facing the target
      const qFace = _q.setFromAxisAngle(Y, this.facingYaw);
      const qLean = _q2.setFromAxisAngle(X, this.leanP);
      const qT = qFace.clone().multiply(qLean);
      const gainUp = (this.state === 'getup' ? 1.5 : 1) * s;
      rd.orient('pelvis', qT, 1.6 * gainUp, dt);
      rd.orient('chest', qT, 0.7 * gainUp, dt);
      // puppet strings: hold the pelvis and chest up
      const M = rd.totalMass;
      const g = 9.81;
      const bob = Math.sin(this.walkPhase * 2) * 0.015;
      const hT = rd.standHeight * 0.965 + bob;
      const vy = rd.vel('pelvis', _v2).y;
      const getupBoost = this.state === 'getup' || this.spring > 0 ? 1.6 : 1;
      let fy = M * (g * 0.62 + 140 * (hT - pelvis.y) - 18 * vy) * s;
      fy = Math.max(0, Math.min(fy, M * g * 2.2 * getupBoost));
      rd.force('pelvis', _v3.set(0, fy, 0), dt);
      const chest = rd.pos('chest', _v3);
      const cT = rd.chestHeight * 0.97 + bob;
      const vyc = rd.vel('chest', _v2).y;
      let fc = M * (g * 0.38 + 90 * (cT - chest.y) - 12 * vyc) * s;
      fc = Math.max(0, Math.min(fc, M * g * 1.6 * getupBoost));
      rd.force('chest', _v2.set(0, fc, 0), dt);
      // walk
      const vNow = rd.comVel(_v2);
      const want = (this.state === 'fight' || this.state === 'stand' || this.who === 'ref' || this.state === 'win') && this.frozen <= 0 ? this.move : _v3.set(0, 0, 0);
      const limit = this.human ? 23 : 12;
      const response = this.human ? 16 : 9;
      const ax = Math.max(-limit, Math.min(limit, (want.x - vNow.x) * response)) * s;
      const az = Math.max(-limit, Math.min(limit, (want.z - vNow.z) * response)) * s;
      rd.force('pelvis', _v3.set(ax * M * 0.6, 0, az * M * 0.6), dt);
      rd.force('chest', _v3.set(ax * M * 0.4, 0, az * M * 0.4), dt);
    }
    // strike force: pull the fist (or foot) to the target during the strike
    const A = this.attack;
    if (A && upright && this.frozen <= 0 && A.t > this.windup(A) && A.t < this.windup(A) + this.strike(A)) {
      const tank = this.who === 'tank';
      const kick = A.kind === 'kick';
      const end: PartName = kick ? (A.side === 'l' ? 'foot_l' : 'foot_r') : (A.side === 'l' ? 'larm_l' : 'larm_r');
      const tip = kick ? rd.pos(end, _v) : rd.fistPos(A.side, _v);
      const v = rd.parts[end].body.linvel();
      const d = A.target.clone().sub(tip);
      if (d.length() > 0.02) {
        const k = A.kind === 'hay' ? (tank ? 900 : 760) : kick ? (tank ? 420 : 380) : tank ? 520 : 400;
        const acc = d.multiplyScalar(k).sub(_v2.set(v.x, v.y, v.z).multiplyScalar(14));
        const limb: PartName[] = kick ? (A.side === 'l' ? ['foot_l', 'shin_l'] : ['foot_r', 'shin_r'])
          : [A.side === 'l' ? 'larm_l' : 'larm_r', A.side === 'l' ? 'uarm_l' : 'uarm_r'];
        const mass = limb.reduce((sum, n) => sum + rd.parts[n].mass, 0);
        // The shoulder/hip takes the reaction in flight. Even a wildly out-of-range
        // punch has a finite reach and cannot tow a fighter across the ring.
        acc.clampLength(0, A.kind === 'hay' ? 630 : kick ? 390 : 440).multiplyScalar(mass);
        rd.force(end, acc, dt);
        rd.force(kick ? 'pelvis' : 'chest', acc.multiplyScalar(grounded ? -0.48 : -1), dt);
      }
    }
  }

  /** Planar distance to another fighter. */
  distTo(o: Fighter) {
    const a = this.pelvis(_v), b = o.pelvis(_v2);
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  partOf(name: PartName) { return this.rd.parts[name]; }
}
