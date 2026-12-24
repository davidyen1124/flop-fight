import { Vector3 } from 'three';
import type { Fighter } from './fighter';

const drop = .285;
const travel = .54;
const offer = .13;
const resting = new Vector3(0, -drop, 0);
export const BAG_FRAME = 7;
// Leave the emergency bell in front of an empty seat on the right.
export const benchZ = (left: boolean) => left ? -1.81 : -2.46;

/** The grip follows a fist or the seated neighbour. The load hangs on a short,
 * inextensible handle. Its actual position drives both contact and replay. */
export class ShoppingBag {
  readonly grip = new Vector3();
  readonly load = new Vector3();
  private readonly velocity = new Vector3();
  private readonly delta = new Vector3();
  private readonly start = new Vector3();
  private readonly seat: Vector3;
  private flight = 0;
  private initialized = false;
  private returnIn = 0;
  away = false;
  get inTransit() { return this.flight > 0; }
  get ready() { return !this.away && !this.inTransit; }
  get canPass() { return !this.inTransit && this.returnIn <= 0; }
  get canBoot() { return this.away && this.canPass; }
  get offering() { return this.away && this.inTransit; }
  get side() { return this.seat.x < 0 ? 'r' : 'l'; }
  get heldBySeat() {
    const progress = this.flight / travel;
    return this.away ? 1 - progress : progress;
  }

  constructor(left: boolean) {
    // Palm centres for the two raised arms in BagView.seat. The simulation
    // can run before the optional passenger meshes have loaded.
    this.seat = left ? new Vector3(-1.391, 1.043, .356) : new Vector3(1.374, 1.086, .407);
    this.seat.z += benchZ(left);
  }

  reset() {
    this.away = this.initialized = false;
    this.flight = this.returnIn = 0;
    this.velocity.set(0, 0, 0);
  }

  pass() {
    this.start.copy(this.grip);
    this.away = !this.away;
    this.flight = travel;
  }

  boot() { this.returnIn = .62; }

  step(f: Fighter, dt: number) {
    if (this.returnIn > 0 && (this.returnIn -= dt) <= 0) this.pass();
    if (this.away) this.grip.copy(this.seat);
    else f.rd.fistPos(this.side, this.grip);
    if (this.flight > 0) {
      this.flight = Math.max(0, this.flight - dt);
      const t = Math.min(1, this.flight / (this.away ? travel - offer : travel));
      if (this.away && t === 1) f.rd.fistPos(this.side, this.start);
      this.grip.lerp(this.start, t*t*(3 - 2*t));
      this.grip.y += 4 * t * (1 - t) * (this.away ? .18 : .35);
      // Pass around the glass divider at the end of the bench.
      this.grip.x *= 1 - .29 * Math.sin(Math.PI * t);
    }

    if (!this.initialized || this.grip.distanceToSquared(this.load) > 1) {
      this.load.copy(this.grip);
      this.load.y -= drop;
      this.velocity.set(0, 0, 0);
      this.initialized = true;
    }
    const offset = this.delta.subVectors(this.load, this.grip);
    const a = f.attack;
    // Swing from behind the hip into the opponent. Gravity takes over on release.
    const swing = a?.kind === 'bag' && !a.hit && this.ready;
    const t = swing ? Math.min(1, a.t / f.windup(a)) : 0;
    this.velocity.y -= 11 * dt;
    if (swing && a.t < f.windup(a) + f.strike(a)) {
      const dir = Math.sin(f.facingYaw);
      this.velocity.x += dt * dir * (t < .55 ? -24 : 65);
      this.velocity.z -= dt * (offset.z + this.grip.z * .65) * 92;
    }
    this.velocity.multiplyScalar(Math.exp(-dt * (this.away ? 9 : 5)));
    offset.addScaledVector(this.velocity, dt);
    if (this.away || (!a && !this.inTransit && !f.loose)) {
      offset.lerp(resting, Math.min(1, dt * (this.away ? 11 : 4)));
    }
    offset.setLength(drop);
    if (this.grip.y + offset.y < .13) offset.y = .13 - this.grip.y;
    const next = offset.add(this.grip);
    this.velocity.subVectors(next, this.load).multiplyScalar(1 / dt).clampLength(0, 10);
    this.load.copy(next);
  }

  write(frame: Float32Array, i: number) {
    this.grip.toArray(frame, i);
    this.load.toArray(frame, i + 3);
    frame[i + 6] = this.heldBySeat;
  }

  get speed() { return this.velocity.length(); }
  rebound() { this.velocity.multiplyScalar(-.38); }
}
