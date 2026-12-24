// Headless match: runs the real game rules and physics in Node and prints how the fight went.
// npm run sim [seconds]
import RAPIER from '@dimforge/rapier3d-compat';
import { CAR, END } from '../src/cabin';
import { Vector3 } from 'three';
import { Game } from '../src/game';
import { glbSkeleton } from './bones';

const secs = Number(process.argv[2] ?? 90);
const check = process.argv.includes('check');
await RAPIER.init();
const log: string[] = [];
const refLines: Record<string, number> = {};
const thrown = { jab: 0, cross: 0, kick: 0, hay: 0, bag: 0 }, landed = { ...thrown };
let whiffs = 0, hits = 0, results = 0, maxOut = 0, leftN = 0, leftOk = 0, overlap = 0, cornerN = 0, cornerOk = 0;
const skeletons = {
  tank: await glbSkeleton('public/models/aunt.glb'),
  noodle: await glbSkeleton('public/models/rider.glb'),
  ref: await glbSkeleton('public/models/ref.glb'),
};
console.log('skeletons', Object.entries(skeletons).map(([name, rig]) => name + (rig ? ' GLB' : ' stand-in')));
const game = new Game({
  say: (_f, line) => { if (line === 'whiff') whiffs++; return line === 'hay' ? 1.1 : 0.7; },
  hit: (kind, s, _at, v, replay) => {
    if (replay) return;
    if (kind === 'jab' || kind === 'cross' || kind === 'kick' || kind === 'hay' || kind === 'bag') { hits++; if (v?.who !== 'ref') landed[kind]++; }
    if ((kind === 'kick' || kind === 'hay' || s > 12) && kind !== 'slam' && kind !== 'floor') log.push(`${game.time.toFixed(1)} ${kind} ${s.toFixed(1)} on ${v?.name}`);
  },
  clang: () => {}, whoosh: (_f, kind) => { thrown[kind]++; }, bell: (n) => log.push(`${game.time.toFixed(1)} bell x${n}`),
  ref: (l) => { refLines[l] = (refLines[l] ?? 0) + 1; if (!/^\d+$/.test(l)) log.push(`${game.time.toFixed(1)} ref: ${l}`); }, call: (t) => { if (t && !/^\d+$/.test(t)) log.push(`${game.time.toFixed(1)} call: ${t}`); },
  shake: () => {}, stunt: () => {},
  ko: (w) => log.push(`${game.time.toFixed(1)} KO ${w ? 'winner ' + w.name : '平手'}`), replay: (on) => log.push(`${game.time.toFixed(1)} replay ${on}`),
  result: (w) => { results++; log.push(`${game.time.toFixed(1)} result ${w?.name ?? '平手'}`); }, rematch: () => log.push(`${game.time.toFixed(1)} rematch`), replayVoice: () => {},
}, skeletons);
const dt = 1 / 60;
const stats = { tank: { up: 0, n: 0, minY: 9, nan: 0 }, noodle: { up: 0, n: 0, minY: 9, nan: 0 }, ref: { up: 0, n: 0, minY: 9, nan: 0 } };
let wall = 0, depth = 0;
const t0 = performance.now();
for (let i = 0; i < secs * 60; i++) {
  game.step(dt);
  for (const f of game.people) {
    const p = f.rd.pos('pelvis', new Vector3());
    const h = f.rd.pos('head', new Vector3());
    const s = stats[f.who];
    if (!Number.isFinite(p.x + p.y + p.z)) s.nan++;
    if (f.who !== 'ref') depth = Math.max(depth, Math.abs(p.z));
    maxOut = Math.max(maxOut, Math.abs(p.x)-CAR.wall, Math.abs(p.z)-END, -p.y, p.y-CAR.roof);
    if (f.conscious && game.phase === 'fight') { s.n++; if (h.y > p.y + 0.35 && p.y > 0.65) s.up++; s.minY = Math.min(s.minY, p.y); }
  }
  if (game.phase === 'count' && game.downed && game.phaseT > 3) {
    const o = game.downed === game.tank ? game.noodle : game.tank;
    if (o.state === 'stand') { cornerN++; if (o.distTo(game.downed) > 2.2) cornerOk++; }
  }
  if (game.phase === 'fight') {
    const a = game.tank.rd.pos('pelvis', new Vector3()), b = game.noodle.rd.pos('pelvis', new Vector3());
    leftN++; if (a.x < b.x) leftOk++;
    if (Math.abs(a.x - b.x) < 0.35 * Math.abs(a.z - b.z)) overlap++;
  }
  if (i % 600 === 0) log.push(`${game.time.toFixed(1)} phase=${game.phase} hp ${game.tank.hp.toFixed(0)}/${game.noodle.hp.toFixed(0)} dist=${game.tank.distTo(game.noodle).toFixed(2)} tankY=${game.tank.rd.pos('pelvis').y.toFixed(2)} noodleY=${game.noodle.rd.pos('pelvis').y.toFixed(2)} refY=${game.ref.rd.pos('pelvis').y.toFixed(2)}`);
}
wall = performance.now() - t0;
console.log(log.join('\n'));
for (const [k, s] of Object.entries(stats)) console.log(`${k}: upright ${(100 * s.up / Math.max(1, s.n)).toFixed(0)}% of fight frames, min pelvis ${s.minY.toFixed(2)}, NaN ${s.nan}`);
console.log(`博愛座阿姨 left of 捷運乘客 ${(100 * leftOk / Math.max(1, leftN)).toFixed(0)}% of fight frames, lined up front-to-back ${(100 * overlap / Math.max(1, leftN)).toFixed(0)}%`);
console.log(`Peak fighter depth from the door plane: ${depth.toFixed(5)} m`);
console.log(`standing man away from the downed one (>2.2 m) ${(100 * cornerOk / Math.max(1, cornerN)).toFixed(0)}% of count frames after 3 s`);
console.log(`ref lines ${JSON.stringify(refLines)}`);
console.log(`thrown ${JSON.stringify(thrown)}, landed ${JSON.stringify(landed)}, haymaker whiffs ${whiffs}, wins 博愛座阿姨 ${game.tank.wins} 捷運乘客 ${game.noodle.wins}`);
console.log(`sim ${secs}s took ${(wall / 1000).toFixed(1)}s wall (${(wall / (secs * 60)).toFixed(2)} ms/frame)`);

if (check) {
  const fails: string[] = [];
  for (const [k, s] of Object.entries(stats)) {
    if (s.nan) fails.push(`${k} went NaN`);
    if (s.up / Math.max(1, s.n) < 0.6) fails.push(`${k} upright under 60%`);
  }
  if (depth > .002) fails.push('fighter drifted down the aisle');
  if (maxOut > .1) fails.push(`someone flew ${maxOut.toFixed(1)} m outside the train`);
  if (!results) fails.push('no KO and result');
  if (!landed.jab && !landed.cross) fails.push('no punch landed');
  if (!landed.kick) fails.push('no kick landed');
  if (!thrown.hay) fails.push('no haymaker thrown');
  console.log(fails.length ? `CHECK FAILED: ${fails.join('; ')}` : 'CHECK OK');
  process.exit(fails.length ? 1 : 0);
}
