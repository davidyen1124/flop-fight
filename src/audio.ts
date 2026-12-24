import { route } from './route';
import manifest from './voices.json';
import type { Fighter, Line } from './fighter';
import type { AttackKind, Stunt } from './moves';
import type { HitKind } from './game';

export interface Clip { id: string; who: 'tank' | 'noodle' | 'ref'; kind: string; file: string; len: number; text: string }

type Bag = { items: Clip[]; order: number[]; i: number };

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/** Fighters' and the referee's voices, and synthesised hits, bell, rails and whooshes. */
export class Sound {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  bus: GainNode | null = null;
  verb: ConvolverNode | null = null;
  verbSend: GainNode | null = null;
  on = false;
  clips = manifest.clips as Clip[];
  buffers = new Map<string, AudioBuffer>();
  bags = new Map<string, Bag>();
  private speaking?: AudioBufferSourceNode;
  private pending?: [clip: Clip, x: number, rate: number, volume: number];
  private counts = new Set<AudioBufferSourceNode>();
  noise: AudioBuffer | null = null;
  private audible = false;
  private away = false;
  private timer = 0;
  private lastSample = 0;
  private stalled = 0;
  private rebuilt = false;
  private cue = false;
  private greeting: { fighter: Fighter; until: number; rematch: boolean } | null = null;
  private track?: AudioBuffer;
  private music?: AudioBufferSourceNode;
  private musicGain?: GainNode;
  private dropping = false;
  musicEnabled = true;
  onState: ((on: boolean) => void) | null = null;
  onLine: ((clip: Clip, seconds: number) => void) | null = null;
  private banterUntil = 0;
  private refUntil = 0;
  private loading = false;
  private loadingTrack = false;

  constructor() {
    document.addEventListener('visibilitychange', () => this.visibility());
    window.addEventListener('pagehide', () => { this.away = true; this.pause(); });
    window.addEventListener('pageshow', () => { this.away = false; this.visibility(); });
  }

  private get active() { return this.on && !this.away && !document.hidden; }
  get ready() { return this.active && this.audible && this.ctx?.state === 'running'; }

  private report(playing: boolean) {
    if (playing === this.audible) return;
    this.audible = playing;
    this.onState?.(playing);
    if (playing) {
      if (this.cue) { this.cue = false; this.bell(1); }
      this.greet();
      this.mixMusic();
    }
  }

  private discard() {
    const old = this.ctx;
    this.ctx = null;
    if (old) {
      old.onstatechange = null;
      this.master?.gain.setValueAtTime(0, old.currentTime);
      if (old.state !== 'closed') void old.close().catch(() => {});
    }
    this.speaking = this.pending = undefined;
    this.music = this.musicGain = undefined;
    this.dropping = false;
    this.counts.clear();
    window.clearTimeout(this.timer);
    this.timer = 0;
    this.banterUntil = this.refUntil = this.stalled = 0;
    this.report(false);
  }

  /** Request the media route and resume synchronously in the activating gesture.
   * Safari can leave resume() pending, even across a later successful attempt. */
  unlock(gesture = true) {
    if (!this.active) return;
    route(true);
    if (gesture && this.stalled >= 2) { this.discard(); this.rebuilt = false; }
    if (this.ctx?.state === 'closed') this.discard();
    if (!this.ctx) {
      try { this.build(); }
      catch { this.discard(); route(false); return; }
    }
    const ctx = this.ctx!;
    if (ctx.state !== 'running') void ctx.resume().catch(() => {});
    if (!this.timer) {
      this.lastSample = ctx.currentTime;
      this.timer = window.setTimeout(() => this.check(), 65);
    }
    if (!this.loading && this.buffers.size < this.clips.length) {
      this.loading = true;
      void this.load(ctx).finally(() => { this.loading = false; });
    }
    if (this.musicEnabled && !this.track && !this.loadingTrack) void this.loadTrack(ctx);
  }

  // A "running" context may still have a frozen sample clock after a call or
  // a trip to the lock screen. Retry once, then rebuild once per interruption.
  private check() {
    this.timer = 0;
    if (!this.active || !this.ctx) return;
    const ctx = this.ctx;
    if (ctx.state === 'running' && ctx.currentTime > this.lastSample) {
      this.stalled = 0;
      this.rebuilt = false;
      this.report(true);
    } else {
      this.stalled++;
      if (this.stalled >= 2 || ctx.state !== 'running') this.report(false);
      if (this.stalled === 2) {
        route(true);
        if (ctx.state === 'running') void ctx.suspend().catch(() => {});
        void ctx.resume().catch(() => {});
      } else if (this.stalled === 4 && !this.rebuilt) {
        this.rebuilt = true;
        this.discard();
        this.unlock(false);
        return;
      }
    }
    this.lastSample = ctx.currentTime;
    this.timer = window.setTimeout(() => this.check(), this.audible ? 400 : 220);
  }

  setOn(on: boolean) {
    this.on = on;
    this.cue = on;
    if (on) this.unlock();
    else { this.pause(); this.discard(); }
  }

  private pause() {
    window.clearTimeout(this.timer);
    this.timer = this.stalled = 0;
    this.clearQueue();
    this.dropping = false;
    this.speaking?.stop();
    this.speaking = undefined;
    for (const count of this.counts) count.stop();
    this.counts.clear();
    this.banterUntil = this.refUntil = 0;
    this.report(false);
    if (this.ctx) {
      this.master!.gain.value = 0;
      void this.ctx.suspend().catch(() => {});
    }
    route(false);
  }

  private visibility() {
    if (!this.on) return;
    if (!this.active) { this.pause(); return; }
    if (this.master) this.master.gain.value = 1;
    this.unlock(false);
  }

  /** A rematch drops unplayed lines but lets the current line finish. */
  clearQueue() {
    this.greeting = null;
    this.pending = undefined;
  }

  introduce(fighter: Fighter, rematch = false) {
    if (!this.active) return;
    this.clearQueue();
    this.greeting = { fighter, until: performance.now() + (rematch ? 6500 : 2000), rematch };
    this.greet();
  }

  private get waitingForGreeting() {
    return this.greeting !== null && this.greeting.until > performance.now();
  }

  private greet() {
    if (!this.greeting || !this.ready) return;
    const { fighter, until, rematch } = this.greeting;
    if (performance.now() > until) { this.greeting = null; return; }
    const kind = rematch ? 'rematch' : 'taunt';
    if (this.speaking || !this.buffers.has(`mrt-${fighter.who}-${kind}-0`)) return;
    this.greeting = null;
    if (rematch) this.play(this.pick('noodle', kind)!, 0, 1.12, .84);
    else fighter.say('taunt');
  }

  setMusic(enabled: boolean) {
    this.musicEnabled = enabled;
    if (enabled && this.active) this.unlock();
    this.mixMusic();
  }

  private async loadTrack(ctx: AudioContext) {
    this.loadingTrack = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch('/next-stop.mp3', {signal: controller.signal});
      if (!response.ok) return;
      this.track = await (this.ctx ?? ctx).decodeAudioData(await response.arrayBuffer());
      this.mixMusic();
    } catch {
      // Retry on the next gesture. Speech and hits can play independently.
    } finally {
      clearTimeout(timeout);
      this.loadingTrack = false;
    }
  }

  // One loop per mixer. Leave room for dialogue and bring the downbeat
  // back from the start after the passenger finishes the rematch line.
  private mixMusic() {
    const ctx = this.ctx;
    if (!this.ready || !ctx || !this.track || !this.musicGain) return;
    if (!this.music && this.musicEnabled && !this.dropping) {
      this.music = ctx.createBufferSource();
      this.music.buffer = this.track;
      this.music.loop = true;
      this.music.loopEnd = Math.min(38.4, this.track.duration);
      this.music.connect(this.musicGain);
      this.music.start();
    }
    const level = !this.musicEnabled || this.dropping ? 0 : this.speaking || this.counts.size ? .055 : .16;
    this.musicGain.gain.setTargetAtTime(level, ctx.currentTime, level ? .06 : .012);
  }

  private build() {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC({ latencyHint: 'interactive' });
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    const trim = ctx.createGain();
    trim.gain.value = 0.66; // the compressor adds make-up gain
    this.master = ctx.createGain();
    this.master.gain.value = this.on ? 1 : 0;
    this.bus = ctx.createGain();
    this.bus.connect(comp).connect(trim).connect(this.master).connect(ctx.destination);
    // Short reflections from the steel car
    this.verb = ctx.createConvolver();
    this.verb.buffer = this.impulse(ctx, 0.44);
    this.verbSend = ctx.createGain();
    this.verbSend.gain.value = 0.087;
    this.verbSend.connect(this.verb).connect(this.bus);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 1, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.startRails();
    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = 0;
    this.musicGain.connect(this.bus);
    ctx.onstatechange = () => {
      if (this.ctx !== ctx || !this.active || ctx.state === 'running') return;
      this.report(false);
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    };
  }

  private impulse(ctx: AudioContext, secs: number) {
    const n = Math.floor(ctx.sampleRate * secs);
    const b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < n; i++) {
        const t = i / ctx.sampleRate;
        const early = t < 0.09 && Math.random() < 0.012 ? 2.5 : 1;
        d[i] = (Math.random() * 2 - 1) * Math.exp(-t * 4.2) * early * (t < 0.012 ? t / 0.012 : 1);
      }
    }
    return b;
  }

  private startRails() {
    // A low rolling bed with pairs of wheel impacts over the track joints.
    // Generate once so this follows the same mute and recovery path as voices.
    const ctx = this.ctx!;
    const loop = ctx.createBuffer(1, ctx.sampleRate * 5, ctx.sampleRate);
    const d = loop.getChannelData(0);
    const filter = 1 - Math.exp(-2 * Math.PI * 225 / ctx.sampleRate);
    let low = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / ctx.sampleRate;
      const wheel = t % 1.25;
      const tick = Math.exp(-wheel*29) + .78*Math.exp(-((wheel+1.06)%1.25)*32);
      const white = Math.random()*2 - 1;
      low += (white-low)*filter;
      d[i] = low*(.103 + tick*.25) + white*(.003 + tick*.016) +
        (.002 + tick*.012)*Math.sin(2*Math.PI*117*t);
    }
    const src = ctx.createBufferSource();
    src.buffer = loop;
    src.loop = true;
    src.connect(this.bus!);
    src.start();
  }

  private async load(ctx: AudioContext) {
    // The small manifest ships in the game bundle. Load one of each frequent
    // event before variations. Decoded AudioBuffers survive a mixer restart.
    const priority = (c: Clip) => c.kind === 'rematch' ? -1 : (c.id.endsWith('-0') ? 0 : 2)
      + (['taunt', 'fight', 'punch', 'kick', 'hurt', 'hay'].includes(c.kind) ? 0 : 1);
    const queue = this.clips.filter(c => !this.buffers.has(c.id)).sort((a, b) => priority(a) - priority(b));
    const retry = new Set<Clip>();
    const worker = async () => {
      for (let c; (c = queue.shift());) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const r = await fetch(`/audio/${c.file}`, { signal: controller.signal });
          if (!r.ok) throw Error('Missing line');
          const buf = await (this.ctx ?? ctx).decodeAudioData(await r.arrayBuffer());
          this.buffers.set(c.id, buf);
          if (c.kind === 'taunt' || c.kind === 'rematch') this.greet();
        } catch {
          if (!retry.has(c)) { retry.add(c); queue.push(c); }
        } finally { clearTimeout(timer); }
      }
    };
    await Promise.all(Array.from({length: 5}, worker));
  }

  private pick(who: string, kind: string): Clip | null {
    const key = `${who}:${kind}`;
    let bag = this.bags.get(key);
    if (!bag) {
      const items = this.clips.filter((c) => c.who === who && c.kind === kind);
      if (!items.length) return null;
      bag = { items, order: [], i: 0 };
      this.bags.set(key, bag);
    }
    if (bag.i >= bag.order.length) {
      const last = bag.order[bag.order.length - 1];
      bag.order = bag.items.map((_, i) => i).sort(() => Math.random() - 0.5);
      if (bag.order.length > 1 && bag.order[0] === last) bag.order.push(bag.order.shift()!);
      bag.i = 0;
    }
    const selected = bag.items[bag.order[bag.i++]];
    return this.buffers.has(selected.id) ? selected : bag.items.find(c => this.buffers.has(c.id)) ?? selected;
  }

  /** A voice line for a fighter: plays it (if sound is on) and returns its length (s). */
  say(f: Fighter, line: Line, x: number): number {
    const t = this.ctx?.currentTime ?? 0;
    const optional = line === 'punch' || line === 'hurt' || line === 'kick' || line === 'taunt' || line === 'bag';
    if (optional && (this.waitingForGreeting || t < this.banterUntil || t < this.refUntil || this.speaking)) return 0;
    if ((line === 'hay' || line === 'whiff') && (t < this.refUntil || t < this.banterUntil)) return 0;
    const fallbacks: Partial<Record<Line, Line[]>> = {
      whoa: ['whoa', 'grab'], poke: ['poke', 'hurt'], getup: ['getup', 'taunt'], whiff: ['whiff', 'hurt'],
      down: ['down', 'hurt'], hay: ['hay', 'kick'],
    };
    let clip: Clip | null = null;
    for (const k of fallbacks[line] ?? [line]) { clip = this.pick(f.who, k); if (clip) break; }
    if (!clip) return 0.5;
    const rate = f.who === 'noodle' ? rnd(0.98, 1.06) : rnd(0.95, 1.03);
    if (!this.ready || !this.buffers.has(clip.id)) return clip.len / rate;
    // A fast kick often lands before the request to hold the bag has ended.
    // Let the punchline follow it without displacing a knockdown or win.
    const wait = line === 'down' || line === 'getup' || line === 'win'
      || (!this.pending && (line === 'pass' || line === 'boot'));
    return this.play(clip, x, rate, optional ? .71 : .79, wait);
  }

  // Number calls follow the simulation clock on their own channel. They
  // never take ownership of the fighter's audio or subtitle.
  private play(clip: Clip, x: number, rate: number, volume: number, wait = false) {
    const buf = this.buffers.get(clip.id);
    if (!this.ready || !buf) return 0;
    const count = clip.who === 'ref' && /^\d+$/.test(clip.kind);
    if (!count && this.speaking) {
      // Keep the most recent essential reaction without building up a
      // backlog of chatter during a rapid combo.
      if (wait) this.pending = [clip, x, rate, volume];
      return 0;
    }
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = count && this.speaking ? .44 : volume;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-.7, Math.min(.7, x / 4.5));
    src.connect(g).connect(pan).connect(this.bus!);
    pan.connect(this.verbSend!);
    const duration = buf.duration / rate;
    if (clip.who === 'ref') this.refUntil = ctx.currentTime + duration;
    else this.banterUntil = ctx.currentTime + duration + .09;
    if (count) {
      this.counts.add(src);
      src.onended = () => { this.counts.delete(src); this.mixMusic(); };
    } else {
      this.speaking = src;
      this.dropping = clip.kind === 'rematch';
      src.onended = () => {
        if (this.speaking !== src) return;
        this.speaking = undefined;
        if (this.dropping) {
          this.music?.stop();
          this.music = undefined;
          this.dropping = false;
        }
        if (this.greeting?.rematch) this.greet();
        if (this.speaking) return;
        const next = this.pending;
        this.pending = undefined;
        if (next) this.play(...next);
        else this.greet();
        this.mixMusic();
      };
      if (rate > .7) this.onLine?.(clip, duration);
    }
    this.mixMusic();
    src.start();
    return duration;
  }

  refLine(line: string) {
    const clip = this.pick('ref', line);
    if (!clip || !this.ready || !this.buffers.has(clip.id)) return clip ? clip.len : .6;
    const count = /^\d+$/.test(line);
    if (!count && this.waitingForGreeting) return 0;
    return this.play(clip, count ? .72 : 0, count ? 1.16 : 1, count ? .69 : .78);
  }

  /** Leave the impact transient clear and finish the groan before the result. */
  slowGroan(f: Fighter) {
    const clip = this.clips.find(c => c.who === f.who && c.kind === 'hurt' && c.len < 1 && this.buffers.has(c.id));
    if (clip) this.play(clip, 0, .6, .78);
  }

  // ---------- synthesised effects ----------

  private env(g: GainNode, t: number, peak: number, attack: number, decay: number) {
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  private out(x: number, wet = 0.3) {
    const ctx = this.ctx!;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-0.7, Math.min(0.7, x / 4.5));
    pan.connect(this.bus!);
    const send = ctx.createGain();
    send.gain.value = wet;
    pan.connect(send).connect(this.verbSend!);
    return pan;
  }

  private tone(out: AudioNode, t: number, from: number, to: number, level: number, decay: number, wave: OscillatorType = 'sine') {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = wave;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + decay * 0.72);
    const amp = ctx.createGain();
    this.env(amp, t, level, 0.003, decay);
    o.connect(amp).connect(out);
    o.start(t);
    o.stop(t + decay + 0.01);
  }

  private air(out: AudioNode, t: number, from: number, to: number, level: number, rise: number, decay: number, q = 0.85) {
    const ctx = this.ctx!;
    const noise = ctx.createBufferSource();
    noise.buffer = this.noise;
    noise.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = q;
    bp.frequency.setValueAtTime(from, t);
    bp.frequency.exponentialRampToValueAtTime(to, t + rise + decay * 0.35);
    const amp = ctx.createGain();
    this.env(amp, t, level, rise, decay);
    noise.connect(bp).connect(amp).connect(out);
    noise.start(t, Math.random() * 0.5);
    noise.stop(t + rise + decay + 0.01);
  }

  hit(kind: HitKind, power: number, x: number, light: boolean, replay = false) {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    const out = this.out(x, 0.48);
    const scale = (light ? 1.08 : .92) * (replay ? .78 : rnd(.94, 1.06));
    const stretch = replay ? 1.55 : 1;
    const level = Math.min(1, 0.47 + power / 25);
    if (kind === 'floor' || kind === 'land') {
      // Floor thump and delayed scuff. A belly landing has a second, lower bounce.
      const feet = kind === 'land';
      const amp = feet ? 0.32 : 0.65;
      this.tone(out, t, 183 * scale, 66, amp, .29 * stretch);
      this.air(out, t, 1550, 470, amp, 0.002, 0.16);
      this.tone(out, t + 0.066, feet ? 840 : 126, feet ? 490 : 74, amp * 0.36, 0.14);
      this.air(out, t + 0.055, 380, 1090, amp * 0.4, 0.014, 0.11);
      return;
    }
    // Keep a pitched midrange knock above the bass for small phone speakers.
    const [pitch, snap, decay] = {
      jab: [325, 3900, 0.12], cross: [242, 2350, 0.18], kick: [194, 1600, 0.24],
      hay: [168, 2600, 0.33], slam: [158, 1100, 0.29], bag: [228, 3100, .21],
    }[kind];
    const length = decay * stretch;
    const f = pitch * scale;
    this.tone(out, t, f, f * 0.33, 0.73 * level, length);
    this.tone(out, t + 0.004, f * 2.1, f * 0.81, 0.32 * level, length * 0.78, 'triangle');
    this.air(out, t, snap * scale, 650, 0.95 * level, 0.001, .083 * stretch);
    this.air(out, t + 0.017, 1260, 540, 0.54 * level, 0.002, length * 0.7);
    if (kind === 'kick') this.air(out, t + 0.035, 3200, 790, 0.67, 0.004, 0.13);
    if (kind === 'bag') {
      this.rustle(out, t);
      this.tone(out, t + .045, 480, 88, .27, .19, 'triangle');
    }
    if (kind === 'hay' || kind === 'slam') {
      this.tone(out, t + 0.055, 238, 56, 0.63, 0.34);
      this.air(out, t + 0.046, 530, 147, 0.93, 0.009, 0.4);
      // A single cartoon ear-ring on the big one.
      if (kind === 'hay') {
        this.tone(out, t + 0.085, 1390, 1280, 0.086, 0.6);
        this.tone(out, t + 0.085, 1397, 1288, 0.062, 0.57);
      }
    }
  }

  private rustle(out: AudioNode, t: number) {
    for (let i = 0; i < 7; i++) {
      this.air(out, t + i * .027, rnd(2200, 6500), rnd(500, 2500), rnd(.13, .26), .005, .042);
    }
  }

  swing(kind: AttackKind, x: number, wind: number) {
    if (!this.ready) return;
    const out = this.out(x, 0.18);
    const t = this.ctx!.currentTime;
    if (kind === 'bag') {
      this.rustle(out, t);
      this.air(out, t, 400, 2300, .43, wind, .14);
    } else if (kind === 'hay') {
      for (let i = 0; i < 3; i++) this.air(out, t + wind * i / 3, 340, 1100 + i * 480, 0.22 + i * 0.075, 0.068, 0.13);
    } else {
      const high = kind === 'jab' ? 2350 : kind === 'cross' ? 1670 : 1100;
      this.air(out, t, high * 0.3, high, 0.29, wind + 0.012, 0.105);
    }
  }

  stunt(kind: Stunt, x: number) {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    const out = this.out(x);
    if (kind === 'pass') {
      this.rustle(out, t);
      this.tone(out, t, 415, 886, .095, .16);
      this.tone(out, t + .38, 932, 740, .12, .14);
    } else if (kind === 'hop') {
      this.air(out, t, 1000, 2800, 0.22, 0.008, 0.1);
      this.tone(out, t, 189, 806, 0.27, 0.21, 'triangle');
      this.tone(out, t + 0.052, 365, 990, 0.095, 0.16);
    } else {
      const f = rnd(670, 850);
      this.tone(out, t, f, 112, 0.185, 0.56, 'triangle');
      this.tone(out, t + 0.07, f * 0.74, 100, 0.091, 0.47);
      this.air(out, t, 1490, 350, 0.28, 0.09, 0.29);
    }
  }

  bell(times: number) {
    if (!this.ready) return;
    const out = this.out(-1.3, 0.65);
    for (let k = 0; k < times; k++) {
      const t = this.ctx!.currentTime + k * 0.37;
      this.air(out, t, 2700, 1200, 0.32, 0.001, 0.04);
      for (const [f, a, d] of [[782, 0.17, 1.4], [786, 0.09, 1], [1816, 0.09, 0.78], [2598, 0.05, 0.54], [3740, 0.035, 0.33]]) {
        this.tone(out, t, f, f * 0.998, a, d);
      }
    }
  }

  clang(speed: number, x: number) {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    const out = this.out(x);
    const amp = Math.min(0.33, speed / 24);
    this.tone(out, t, 191, 172, amp*.71, .19, 'triangle');
    this.tone(out, t, 824, 812, amp*.29, .24);
    this.tone(out, t, 1350, 1332, amp*.12, .16);
    this.air(out, t, 840, 320, 0.27, 0.002, 0.08);
  }
}
