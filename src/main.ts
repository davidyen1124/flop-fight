import './style.css';
import { Vector3 } from 'three';
import { View } from './view';
import { fetchModel, parseCharacter } from './characters';
import { Sound } from './audio';
import { Controls } from './controls';
import type { Game, GameEvents } from './game';
import type { Fighter } from './fighter';

// Start the heavy downloads at once.
const modelBufs = {
  tank: fetchModel(new URL('models/aunt.glb?v=car-1', document.baseURI).href),
  noodle: fetchModel(new URL('models/rider.glb', document.baseURI).href),
  ref: fetchModel(new URL('models/ref.glb', document.baseURI).href),
};
const gameModule = import('./game');
const carModule = import('./set');
const rapierModule = import('@dimforge/rapier3d-compat');

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('stage');
const view = new View(canvas);
const sound = new Sound();
let game: Game | null = null;

if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

function fit() {
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  if (w !== view.width || h !== view.height) view.resize(w, h);
}
fit();
window.addEventListener('resize', fit);
window.visualViewport?.addEventListener('resize', fit);

// ---------- HUD ----------
const callEl = $('call');
const statusEl = $('status');
const bars = {
  tank: document.querySelector('.side.tank .bar') as HTMLElement,
  noodle: document.querySelector('.side.noodle .bar') as HTMLElement,
};
const wins = {
  tank: document.querySelector('.side.tank .wins') as HTMLElement,
  noodle: document.querySelector('.side.noodle .wins') as HTMLElement,
};
const pickEl = $('pick');
const padEl = $('pad');
const quitEl = $('quit');
const rematchEl = $('rematch');
const hayEl = $<HTMLButtonElement>('hay');
const bagEl = $<HTMLButtonElement>('bag');
const passEl = $<HTMLButtonElement>('pass');
const kickEl = $<HTMLButtonElement>('kick');
const replayEl = $('replay');
const soundEl = $('sound');
const musicEl = $('music');
musicEl.addEventListener('click', () => {
  sound.setMusic(!sound.musicEnabled);
  musicEl.setAttribute('aria-pressed', String(sound.musicEnabled));
  musicEl.setAttribute('aria-label', sound.musicEnabled ? '關閉配樂' : '開啟配樂');
});

const skipEl = $('skip');
function call(text: string, tone: 'count' | 'big' | 'win' | 'clear' = 'big') {
  callEl.className = '';
  if (tone === 'clear' || !text) { callEl.textContent = ''; return; }
  void callEl.offsetWidth;
  callEl.textContent = text;
  const who = /博愛座阿姨/.test(text) ? 'tank' : /捷運乘客/.test(text) ? 'noodle' : '';
  callEl.className = `${tone === 'win' ? 'stay' : 'show'} ${tone === 'count' ? 'count' : who || text.length > 9 ? 'small' : ''} ${who}`;
  statusEl.textContent = text;
}

const subtitle = $('subtitle');
let clearLine = 0;
sound.onLine = (clip, seconds) => {
  clearTimeout(clearLine);
  subtitle.textContent = clip.text;
  if (game) game[clip.who].talk = seconds;
  subtitle.className = clip.who;
  clearLine = window.setTimeout(() => { subtitle.textContent = ''; }, Math.max(900, seconds * 1000));
};
function setSoundUI(on: boolean) {
  if (!on) subtitle.textContent = '';
  soundEl.setAttribute('aria-pressed', String(on));
  soundEl.setAttribute('aria-label', on ? '音效已開啟' : '音效已關閉');
}
sound.onState = setSoundUI;
let optedOut = false;
soundEl.addEventListener('click', () => {
  optedOut = sound.ready;
  sound.setOn(!optedOut);
});

// Safari may only grant audio on touchend. Retry there without waiting for
// sound before moving a fighter, or undoing an explicit mute.
function activate(e: Event) {
  if (optedOut || document.hidden || (e.target as Element)?.closest?.('#sound')) return;
  if (!sound.on) sound.setOn(true);
  else sound.unlock();
}
for (const event of ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click']) {
  window.addEventListener(event, activate, { capture: true, passive: true });
}

const controls = new Controls(() => game?.player ?? null, () => play('tank'));
function play(who: 'tank' | 'noodle' | null) {
  if (!game) return;
  controls.clear();
  game.setPlayer(who);
  document.body.classList.toggle('mine-tank', who === 'tank');
  document.body.classList.toggle('mine-noodle', who === 'noodle');
  // Take over the action immediately. A count, replay or opening drop never
  // leaves a new player waiting for the controls to come alive.
  if (who) {
    if (game.phase !== 'fight' || game.bellFreeze > 0 || game[who].hp < 45 || game[who].grabbed || game[who].loose) game.rematch();
    else game[who].resetActions();
    sound.introduce(game[who]);
    statusEl.textContent = `你正在扮演${game[who].name}`;
  }
  hud();
}
$('play-tank').addEventListener('click', () => play('tank'));
$('play-noodle').addEventListener('click', () => play('noodle'));
quitEl.addEventListener('click', () => play(null));
function playAgain() {
  if (!game || game.phase !== 'result') return;
  game.rematch();
  sound.introduce(game.noodle, true);
}
rematchEl.addEventListener('click', playAgain);
skipEl.addEventListener('click', () => game?.skip());
window.addEventListener('keydown', e => {
  if (e.repeat || !game) return;
  if (e.key === 'Escape') play(null);
  if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement)) {
    if (game.phase === 'result') playAgain();
    else if (!skipEl.hidden) game.skip();
  }
});

// ---------- grab, throw, poke, look around ----------
const drag = { id: -1, mode: '' as '' | 'grab' | 'orbit', x: 0, y: 0, t: 0, moved: 0, plane: new Vector3(), normal: new Vector3() };
canvas.addEventListener('pointerdown', (e) => {
  if (!game || drag.id !== -1) return;
  canvas.setPointerCapture(e.pointerId);
  drag.id = e.pointerId;
  drag.x = e.clientX; drag.y = e.clientY; drag.t = performance.now(); drag.moved = 0;
  let r = view.ray(e.clientX, e.clientY);
  // Only the nearest direct hit wins. Try the fingertip margin afterwards.
  const bell = view.bellDistance(r.origin, r.dir);
  let hit = game.replay ? null : game.pick(r.origin, r.dir, false, e.timeStamp, bell);
  if (!hit && bell !== undefined) {
    game.ringBell(true);
    drag.mode = 'orbit';
    return;
  }
  // a fingertip is wider than a forearm: a touch that just misses still catches the man next to it
  for (let i = 0; !hit && !game.replay && e.pointerType !== 'mouse' && i < 16; i++) {
    const a = (i / 8) * Math.PI * 2, rad = i < 8 ? 14 : 28;
    const rr = view.ray(e.clientX + Math.cos(a) * rad, e.clientY + Math.sin(a) * rad);
    hit = game.pick(rr.origin, rr.dir, false, e.timeStamp);
    if (hit) r = rr;
  }
  if (hit) {
    drag.mode = 'grab';
    drag.plane.copy(game.grabPoint()!);
    if (hit.fighter.who === 'ref') drag.normal.copy(r.dir).setY(0).normalize();
    else drag.normal.set(0, 0, 1);
    canvas.classList.add('grabbing');
  } else drag.mode = 'orbit';
});
canvas.addEventListener('pointermove', (e) => {
  if (!game) return;
  if (e.pointerId !== drag.id) {
    if (e.pointerType === 'mouse' && drag.id === -1) hover(e);
    return;
  }
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.moved += Math.abs(dx) + Math.abs(dy);
  drag.x = e.clientX; drag.y = e.clientY;
  if (drag.mode === 'grab') {
    const r = view.ray(e.clientX, e.clientY);
    const denom = r.dir.dot(drag.normal);
    if (Math.abs(denom) > 1e-4) {
      const t = drag.plane.clone().sub(r.origin).dot(drag.normal) / denom;
      if (t > 0) game.moveGrab(r.origin.addScaledVector(r.dir, t), e.timeStamp);
    }
  } else if (drag.mode === 'orbit') {
    view.orbitYaw = Math.max(-.76, Math.min(.76, view.orbitYaw - dx * 0.006));
    view.orbitPitch = Math.max(-.36, Math.min(.36, view.orbitPitch + dy * 0.004));
  }
});
const endDrag = (e: PointerEvent) => {
  if (e.pointerId !== drag.id) return;
  if (drag.mode === 'grab' && game) {
    const tap = e.type === 'pointerup' && drag.moved < 8 && performance.now() - drag.t < 350;
    game.release(tap, e.timeStamp, e.type !== 'pointerup');
  }
  if (drag.mode === 'orbit' && drag.moved < 6 && performance.now() - drag.t < 300) lastTap(e);
  drag.id = -1; drag.mode = '';
  canvas.classList.remove('grabbing');
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('lostpointercapture', endDrag);
window.addEventListener('blur', () => {
  if (drag.mode === 'grab') game?.release(false, performance.now(), true);
  drag.id = -1; drag.mode = '';
  canvas.classList.remove('grabbing');
});
let lastTapAt = 0;
function lastTap(_e: PointerEvent) {
  const now = performance.now();
  if (now - lastTapAt < 380) { view.orbitYaw = 0; view.orbitPitch = 0; }
  lastTapAt = now;
}
let hoverAt = 0;
function hover(e: PointerEvent) {
  const now = performance.now();
  if (now - hoverAt < 60 || !game) return;
  hoverAt = now;
  const r = view.ray(e.clientX, e.clientY);
  const o = game.pick(r.origin, r.dir, true, e.timeStamp, view.bellDistance(r.origin, r.dir));
  canvas.classList.toggle('can-grab', !!o);
}
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());

// ---------- game events ----------
function x(f: Fighter) { return f.rd.pos('chest').x; }

function makeEvents(): GameEvents {
  return {
    say: (f, line) => sound.say(f, line, x(f)),
    hit: (kind, strength, at, victim, replay) => {
      sound.hit(kind, strength, at.x, victim?.who === 'noodle', replay);
      if (kind === 'land') return;
      const heavy = kind === 'hay' || kind === 'slam';
      view.drops.burst(at, heavy ? 28 : kind === 'jab' ? 6 : 12, heavy ? 1.6 : 1);
    },
    clang: (speed, px) => sound.clang(speed, px),
    whoosh: (f, kind) => sound.swing(kind, x(f), f.attack ? f.windup(f.attack) : 0),
    stunt: (f, kind) => sound.stunt(kind, x(f)),
    bell: n => { sound.bell(n); view.wobbleBell(); },
    ref: line => {
      const len = sound.refLine(line);
      if (game && len > 0) game.ref.talk = len;
    },
    call,
    shake: a => view.shake(a),
    ko: w => { statusEl.textContent = w ? `${w.name}擊倒對手獲勝` : '雙方同時倒地，平手！'; },
    replay: on => { replayEl.hidden = !on; if (on) call('', 'clear'); },
    result: updateWins,
    rematch: () => { controls.clear(); sound.clearQueue(); call('', 'clear'); },
    replayVoice: f => sound.slowGroan(f),
  };
}

function updateWins() {
  if (!game) return;
  wins.tank.textContent = game.tank.wins ? `${game.tank.wins} 勝` : '';
  wins.noodle.textContent = game.noodle.wins ? `${game.noodle.wins} 勝` : '';
}

let lastHp = { tank: -1, noodle: -1 };
let lastMeter = { tank: -1, noodle: -1 };
let lastMode = '';
let lastCharge = -1;
function label(button: HTMLButtonElement, text: string) {
  if (button.getAttribute('aria-label') === text) return;
  button.setAttribute('aria-label', text);
  button.querySelector('span')!.textContent = text;
}
function hud() {
  if (!game) return;
  const { player, phase } = game;
  const mode = `${player?.who}-${phase}-${game.downed?.state}`;
  if (mode !== lastMode) {
    lastMode = mode;
    const result = phase === 'result';
    padEl.hidden = !player || phase !== 'fight';
    pickEl.hidden = !!player && !result;
    quitEl.hidden = !player;
    rematchEl.hidden = !result;
    skipEl.hidden = !player || !(phase === 'ko' || phase === 'replay' || phase === 'count' && game.downed?.state === 'down');
    if (padEl.hidden) controls.clear();
  }
  for (const who of ['tank', 'noodle'] as const) {
    const f = game[who];
    const hp = f.hp > 0 ? Math.max(1, Math.round(f.hp)) : 0;
    if (hp !== lastHp[who]) {
      lastHp[who] = hp;
      (bars[who].firstElementChild as HTMLElement).style.transform = `scaleX(${Math.max(0, hp) / 100})`;
      bars[who].setAttribute('aria-valuenow', String(hp));
    }
    const m = Math.floor(f.meter);
    if (m !== lastMeter[who]) {
      lastMeter[who] = m;
      (bars[who].lastElementChild as HTMLElement).style.transform = `scaleX(${m / 100})`;
      bars[who].classList.toggle('full', m >= 100);
    }
  }
  if (player && phase === 'fight') {
    const bag = player.bag;
    const canPass = bag.canPass && !player.loose && player.attack?.kind !== 'bag';
    if (bagEl.disabled === bag.ready) bagEl.disabled = !bag.ready;
    if (passEl.disabled === canPass) passEl.disabled = !canPass;
    passEl.classList.toggle('return', bag.away);
    const powered = bag.canBoot || bag.offering;
    kickEl.classList.toggle('boot', powered);
    label(passEl, bag.away ? '拿回' : '交袋');
    label(kickEl, powered ? '神踹' : '飛踢');
  }
  if (player && lastCharge !== Math.floor(player.meter)) {
    lastCharge = Math.floor(player.meter);
    hayEl.disabled = lastCharge < 100;
    hayEl.style.setProperty('--charge', lastCharge + '%');
    hayEl.setAttribute('aria-label', lastCharge === 100 ? '重拳準備好了' : `重拳已蓄力 ${lastCharge}%`);
  }
}

// ---------- loop ----------
let last = performance.now();
let frames = 0;
let checkT = 0;
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  fit();
  if (game) {
    controls.steer();
    game.step(dt);
    hud();
  }
  if (game) view.render(game, dt);
  else view.renderer.render(view.scene, view.camera);
  // A fixed count of slow frames misses the slowest devices entirely.
  if (game) {
    checkT += dt;
    frames++;
    if (checkT >= 1.2) {
      if (frames / checkT < 43 && view.dpr > 1) {
        view.maxDpr = Math.max(1, view.dpr - 0.25);
        view.resize(view.width, view.height);
      }
      frames = checkT = 0;
    }
  }
  requestAnimationFrame(frame);
}
view.camera.position.set(0, 3.2, 10);
view.camera.lookAt(0, 1, 0);
requestAnimationFrame(frame);

// Recover from a lost GPU or a tab Safari restored from memory.
canvas.addEventListener('webglcontextlost', e => {
  e.preventDefault();
  sound.setOn(false);
  controls.clear();
  document.body.classList.remove('ready');
  $('loading').hidden = false;
  $('loading').querySelector('span')!.textContent = '畫面中斷了，請重新載入。';
  $('retry').hidden = false;
});
canvas.addEventListener('webglcontextrestored', () => location.reload());

// ---------- boot ----------
(async () => {
  const physics = rapierModule.then(async (m) => { await m.default.init(); });
  const carReady = carModule.then((m) => m.loadCar());
  const optional = <T>(job: Promise<T | null>) => Promise.race([job, new Promise<null>(resolve => setTimeout(resolve, 12000, null))]);
  const [tank, noodle, ref, car, {Game}] = await Promise.all([
    optional(modelBufs.tank.then(parseCharacter)), optional(modelBufs.noodle.then(parseCharacter)),
    optional(modelBufs.ref.then(parseCharacter)), carReady, gameModule, physics,
  ]);
  view.useCarriage(car);
  game = new Game(makeEvents(), { tank: tank?.positions, noodle: noodle?.positions, ref: ref?.positions });
  game.addBell(car.bell.position);
  view.addPerson(game.tank, 0, tank);
  view.addPerson(game.noodle, 1, noodle);
  view.addPerson(game.ref, 2, ref);
  // The bystanders can arrive after the player takes control.
  for (const [i, side] of ['left', 'right'].entries()) {
    void fetchModel(`/models/seat-${side}.glb`).then(parseCharacter).then(asset => view.addNeighbour(i, asset));
  }
  view.render(game, 0);
  hud();
  $('loading').hidden = true;
  document.body.classList.add('ready');
})();
