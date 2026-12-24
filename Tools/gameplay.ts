// Exercise the same controls against the shipped skeletons without a renderer.
// Both inputs are manual so the other boxer can't randomly interrupt a test.
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three';
import { Game, type HitKind } from '../src/game';
import { buildArena } from '../src/arena';
import { CAR } from '../src/cabin';
import type { Action, AttackKind } from '../src/moves';
import { glbSkeleton } from './bones';

await RAPIER.init();
// Check contact heights and the open aisle independently of the ragdolls.
const car = new RAPIER.World({x: 0, y: -9.81, z: 0});
buildArena(car);
car.step();
const distance = (x: number, y: number, z: number, dx: number, dy: number, dz: number, expected: number) => {
  const ray = new RAPIER.Ray({x, y, z}, {x: dx, y: dy, z: dz});
  const hit = car.castRay(ray, 10, true);
  assert.ok(hit && Math.abs(hit.timeOfImpact - expected) < .002, 'car collision at ' + [x,y,z]);
};
distance(0, 1, 0, 0, 1, 0, CAR.roof - 1);
distance(0, 1, 0, 0, -1, 0, 1);
for (const d of [-1, 1]) {
  distance(0, 1, 0, d, 0, 0, CAR.wall);
  distance(d*1.36, 1, -2, 0, -1, 0, 1 - CAR.seat);
  distance(d*1.36, 1, 0, 0, 0, d, CAR.partition - .025);
  distance(0, .25, 2, d, 0, 0, CAR.edge);
}
car.free();
const skeletons = {
  tank: await glbSkeleton('public/models/aunt.glb'),
  noodle: await glbSkeleton('public/models/rider.glb'),
  ref: await glbSkeleton('public/models/ref.glb'),
};
for (const [name, bones] of Object.entries(skeletons)) assert.ok(bones, name + ' needs a valid rig');
const noop = () => {};
const attacks: AttackKind[] = [];
const contacts: HitKind[] = [];
const replays: { kind: HitKind; power: number; x: number; t: number }[] = [];
let hops = 0;
const game = new Game({
  say: () => 0,
  hit: (kind, power, at, _, replay) => {
    if (replay) replays.push({kind, power, x: at.x, t: game.replay!.t});
    else contacts.push(kind);
  },
  clang: noop, whoosh: (_, kind) => attacks.push(kind),
  bell: noop, ref: noop, call: noop, shake: noop, ko: noop, replay: noop,
  stunt: (_, kind) => { if (kind === 'hop') hops++; }, result: noop, rematch: noop, replayVoice: noop,
}, skeletons);
const step = (n: number) => { for (let i = 0; i < n; i++) game.step(1 / 120); };
function setup(distance: number) {
  game.rematch();
  for (const f of game.fighters) {
    f.human = true;
    f.rd.teleport(new Vector3((f === game.tank ? -1 : 1) * distance / 2, 0.02, 0), f.facingYaw);
  }
  step(60);
  attacks.length = contacts.length = hops = 0;
}

for (const who of ['tank', 'noodle'] as const) {
  game.setPlayer(who);
  const me = game[who];
  const tap = (a: Action) => { me.press(a); me.release(a); };
  for (const hz of [30, 60, 120]) {
    setup(3);
    tap('jab');
    game.step(1 / hz);
    assert.deepEqual(attacks, ['jab'], 'jab starts on first update');
    assert.equal(me.attack?.side, 'l');
    tap('cross');
    step(24);
    assert.equal(me.attack?.side, 'r');
    assert.deepEqual(attacks, ['jab', 'cross']);
    step(70);
    assert.equal(contacts.length, 0, 'no phantom hits across the car');
  }
  setup(3);
  tap('hay');
  step(1);
  assert.equal(me.attack, null, 'uncharged haymaker');
  me.meter = 100;
  tap('hay');
  step(1);
  assert.equal(me.meter, 0);
  step(130);
  assert.ok(me.stars > 0, 'missed haymaker overbalances');

  setup(3);
  const standing = me.pelvis().y, headHeight = me.head().y;
  tap('hop');
  step(23);
  assert.ok(me.pelvis().y > standing + 0.41, 'hop raises the hips by at least 41 cm');
  tap('hop');
  step(1);
  assert.equal(hops, 1, 'no double jump');
  const before = me.rd.comVel();
  tap('flop');
  assert.ok(me.rd.comVel().distanceTo(before) < 0.001, 'air roll preserves linear momentum');
  assert.ok(me.loose);
  step(90);
  assert.ok(me.head().y < 1.15, 'the tumble reaches the floor');
  step(190);
  assert.ok(me.head().y > headHeight - 0.09 && !me.loose, 'recovers from tumble');

  setup(3);
  me.press('flop');
  step(175);
  assert.ok(me.loose && me.pelvis().y < 0.55, 'hold to stay floppy');
  tap('hop');
  me.release('flop');
  step(20);
  assert.ok(hops === 1 && !me.loose, 'spring off the floor');

  setup(3);
  me.press('flop');
  step(120);
  tap('kick');
  step(360);
  me.release('flop');
  step(80);
  assert.deepEqual(attacks, [], 'a tap cannot wait indefinitely for a held flop to end');

  setup(3);
  me.press('flop');
  step(120);
  tap('kick');
  me.release('flop');
  step(80);
  assert.deepEqual(attacks, ['kick'], 'a fresh follow-up still works on recovery');

  setup(3);
  me.press('jab');
  step(43);
  me.press('cross');
  step(7);
  me.release('cross');
  step(174);
  assert.equal(attacks.filter(a => a === 'cross').length, 1, 'the second hand strikes once');
  assert.equal(attacks.at(-1), 'jab', 'held jab resumes without another press');
  me.release('jab');
  const released = attacks.length;
  step(90);
  assert.equal(attacks.length, released, 'last lift stops the combo');

  setup(1);
  tap('kick');
  step(60);
  assert.equal(contacts.filter(k => k === 'kick').length, 1, 'one hit for shin and foot');

  setup(1.08);
  tap('bag');
  step(90);
  assert.equal(contacts.filter(k => k === 'bag').length, 1, 'one contact per bag swing');
  assert.ok(me.opp!.hp < 100);
  setup(3);
  tap('bag');
  step(90);
  assert.deepEqual(contacts, [], 'no contact on a missed swing');

  setup(1.13);
  tap('pass');
  tap('pass');
  step(75);
  assert.ok(me.bag.canBoot, 'the neighbour keeps the bag after a double tap');
  tap('bag');
  step(1);
  assert.deepEqual(attacks, [], 'cannot swing a bag held by a neighbour');
  tap('pass');
  step(75);
  assert.ok(me.bag.ready, 'manual return');

  setup(1.13);
  tap('pass');
  tap('kick');
  step(50);
  assert.deepEqual(attacks, [], 'wait for the handover before kicking');
  step(20);
  assert.ok(me.attack?.boot, 'a quick follow-up counts as a powered kick');
  step(190);
  assert.deepEqual(attacks, ['kick']);
  assert.ok(me.opp!.hp <= 77, 'powered kick connects');
  assert.ok(me.bag.ready, 'automatic return after a kick');
  tap('pass');
  step(15);
  setup(3);
  assert.ok(me.bag.ready, 'rematch resets a bag in flight');

  setup(3.2);
  me.press('jab');
  step(85);
  assert.ok(attacks.length >= 2);
  me.clearInput();
  const count = attacks.length;
  step(120);
  assert.equal(attacks.length, count, 'no repeats after input loss');

  const chest = me.rd.pos('chest');
  const ray = new Vector3(0, 0, -1);
  const origin = chest.clone().add(new Vector3(0, 0, 3));
  assert.equal(game.pick(origin, ray, false, 0, 1), null, 'a visible bell blocks a grab behind it');
  assert.equal(game.pick(origin, ray, true, 0, 4)?.fighter, me, 'a fighter blocks a bell behind them');
  assert.ok(game.pick(origin, ray, true));
  assert.equal(game.grab, null, 'hover is read-only');
  assert.equal(game.pick(origin, ray, false, 0)?.fighter, me);
  game.moveGrab(game.grabPoint()!.add(new Vector3(0, .9, -3)), 32);
  assert.equal(game.grab!.velocity.z, 0, 'angled flick stays in the fight plane');
  game.release(false, 35);
  assert.ok(me.rd.comVel().y > 3, 'short flick works between frames');
  step(330);
  assert.ok(Number.isFinite(me.head().y));
  me.rd.parts.chest.body.applyImpulse({x: 0, y: 0, z: -75}, true);
  step(45);
  assert.ok(Math.abs(me.pelvis().z) < .002, 'torso can twist without moving down the aisle');
  console.log(`${who}: control and physics checks passed`);
}
// Throw one fighter into the other with both on their last hit point.
// Swap who has already fallen to catch any dependence on collider order.
for (const skip of [true, false]) {
  for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    setup(1.04);
    const wins = game.fighters.map(f => f.wins);
    game.tank.knockdowns = a;
    game.noodle.knockdowns = b;
    game.tank.hp = game.noodle.hp = 1;
    const origin = game.tank.rd.pos('chest').add(new Vector3(0, 0, 3));
    assert.equal(game.pick(origin, new Vector3(0, 0, -1), false, 0)?.fighter, game.tank);
    game.moveGrab(game.grabPoint()!.add(new Vector3(1, .36, 0)), 32);
    game.release(false, 35);
    step(60);
    assert.ok(contacts.includes('slam'));
    assert.equal(game.phase, 'count');
    assert.deepEqual(game.fighters.map(f => f.knockdowns), [a + 1, b + 1]);
    assert.ok(game.fighters.every(f => f.state === 'down'));
    if (skip) game.skip();
    for (let i = 0; i < 1200 && game.phase === 'count'; i++) step(1);
    if (a || b) {
      assert.equal(game.phase, 'ko');
      if (skip) game.skip();
      else step(1050);
      assert.equal(game.phase, 'result');
    } else assert.equal(game.phase, 'fight');
    assert.deepEqual(game.fighters.map(f => f.hp), [a ? 0 : 45, b ? 0 : 45]);
    assert.equal(game.winner?.who, a === b ? undefined : a ? 'noodle' : 'tank');
    assert.deepEqual(game.fighters.map((f, i) => f.wins - wins[i]), [b > a ? 1 : 0, a > b ? 1 : 0]);
  }
}
console.log('Simultaneous knockdowns, recoveries and draws passed');

setup(1.08);
replays.length = 0;
game.noodle.hp = 1;
game.noodle.knockdowns = 1;
game.tank.press('bag');
game.tank.release('bag');
for (let i = 0; i < 1500 && !game.replay; i++) step(1);
assert.ok(game.replay, 'bag finish reaches replay');
const load = new Vector3();
for (let i = 0; i < 1050 && game.replay; i++) {
  step(1);
  if (replays.at(-1)?.kind === 'bag' && !load.lengthSq()) {
    game.bagPose(game.tank, new Vector3(), load);
    assert.ok(Math.abs(load.x - replays.at(-1)!.x) < .04, 'replay renders the bag at contact');
  }
}
assert.equal(replays.filter(hit => hit.kind === 'bag').length, 1);
console.log('Shopping bag handoff, kick and replay passed');

// A finishing kick must sound on the matching replay frame, once at both
// high and low frame rates. A skip cannot fire a delayed or duplicate hit.
for (const hz of [24, 120, 60]) {
  setup(1);
  replays.length = 0;
  const victim = game.tank, winner = game.noodle;
  const wins = winner.wins;
  victim.hp = 1;
  victim.knockdowns = 1;
  winner.press('kick');
  winner.release('kick');
  for (let i = 0; i < 1500 && !game.replay; i++) step(1);
  assert.ok(game.replay, 'finishing kick reaches replay');
  const frame = game.kdFrames.find(f => f.hits?.some(h => h[0] === 'kick'))!;
  const [,power,where] = frame.hits!.find(h => h[0] === 'kick')!;
  if (hz === 60) game.skip();
  for (let i = 0; i < 8*hz && game.replay; i++) game.step(1 / hz);
  assert.equal(game.phase, 'result');
  const kicks = replays.filter(hit => hit.kind === 'kick');
  assert.equal(kicks.length, hz === 60 ? 0 : 1);
  for (const hit of kicks) {
    assert.equal(hit.power, power);
    assert.equal(hit.x, where.x);
    assert.ok(hit.t >= frame.t && hit.t - frame.t <= 1 / hz);
  }
  assert.equal(winner.wins, wins + 1);
  assert.equal(game.fighters.every(f => Math.abs(f.pelvis().z) < .002), true);
}
console.log('KO replay timing, skip and door plane checks passed');
game.eq.free();
game.world.free();
