// 下一站，換你坐。 Original 16-bar train pop loop. All instruments are synthesized here.
// Run with node Tools/track.mjs (requires ffmpeg). Tails wrap into the first beat.
import { execFileSync } from 'node:child_process';
const hz = 44100, step = .15, samples = new Float32Array(16 * 16 * step * hz);
const tau = 2 * Math.PI, sin = Math.sin, exp = Math.exp;
let seed = 2184;
const noise = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 2147483648 - 1);
function mix(start, length, voice) {
  const at = Math.round(start * step * hz);
  for (let i = 0; i < length * hz; i++) {
    const t = i / hz;
    samples[(at+i) % samples.length] += voice(t) * Math.min(1, (length - t) * 60);
  }
}
function keys(at, note, gain, length, chime = false) {
  const w = tau * 440 * 2**((note-69)/12);
  mix(at, length, t => {
    const phase = w*t;
    const hammer = sin(phase*2.012) * exp(-17*t);
    return gain * Math.min(1, t*240) * exp(-(chime?4:6)*t) *
      (sin(phase + hammer) + .46*sin(phase*1.004 + .75*hammer) + .22*sin(phase*3.005)*exp(-8*t));
  });
}
function bass(at, note, dur) {
  const w = tau*440*2**((note-69)/12);
  mix(at, dur*step, t => {
    const ph = w*t + 1.4*(1-exp(-96*t));
    return .36 * Math.min(1,t*150) * exp(-2.9*t) *
      Math.tanh(1.6*sin(ph)+.57*sin(2*ph)+.34*sin(3*ph)*exp(-8*t));
  });
}
function kick(at) {
  mix(at,.36,t=>.69*exp(-11*t)*sin(tau*54*t+12*(1-exp(-51*t))) + .13*noise()*exp(-380*t));
}
function clap(at) {
  mix(at,.18,t=>.28*exp(-23*t)*sin(tau*186*t+2*(1-exp(-91*t))));
  for(const off of [0,.071,.147]) {
    let last = 0;
    mix(at+off,.29,t=>{const x=noise();last=.48*last+.52*x;return .38*last*exp(-t*(off>.14?19:90))});
  }
}
function hat(at,level,open=false) {
  let prev=0;
  mix(at,open?.25:.085,t=>{const n=noise(),y=n-prev;prev=n;return level*y*exp(-t*(open?15:62))});
}
const chart = [
 [38,53,57,60,64],[43,53,57,59,62],[34,53,57,60,62],[33,52,55,61,65],
 [38,53,57,60,64],[41,52,57,60,65],[40,55,58,62,65],[33,52,55,61,64],
];
const hook = [
 [[0,74],[2,81],[3,77],[6,76],[10,72],[11,74]],
 [[1,71],[4,74],[6,76],[10,79],[14,76]],
 [[0,77],[3,74],[7,72],[8,69],[12,74]],
 [[2,73],[5,76],[8,67],[10,69]],
];
for (let bar=0; bar<16; bar++) {
  const a=bar*16,[root,...chord]=chart[bar%8];
  const fill = bar%4===3, light = bar>=8 && bar<12;
  for (const k of (fill?[0,6,8,11]:bar%2?[0,3,8,10]:[0,6,10,14])) kick(a+k);
  for (const k of [4,12]) clap(a+k+.06);
  if (bar%8===7) for(const k of [13.5,14.5,15]) hat(a+k,.1);
  for(let k=0;k<16;k+=2) hat(a+k+(k%4?.064:0), k%4?.096:.047,k===14&&!fill);
  for (const [k,n,len] of [[0,0,2.6],[3,12,1],[6,0,1.8],[9,7,1],[10,12,1.6],[13,7,1.4]]) bass(a+k, root+n, len);
  for (const k of (light?[2,10]:[0,3,6,10,13])) {
    chord.forEach((n,i)=>keys(a+k+.035*i,n,.07,k===0?.56:.25));
  }
  for (const [k,n] of hook[bar%4]) {
    if (light && k<8) continue;
    const m=n+(bar%8>=4&&k>=10?-12:0);
    keys(a+k,m,.099,.52,true);
    keys(a+k+3,m,.022,.42,true);
    if (bar>=12) keys(a+k,m-12,.055,.38);
  }
}
for(let i=0;i<samples.length;i++) samples[i]=Math.tanh(samples[i]*1.38)*.85;
execFileSync('ffmpeg',['-v','error','-y','-f','f32le','-ar',String(hz),'-ac','1','-i','-','-codec:a','libmp3lame','-b:a','96k','-metadata','title=下一站，換你坐','public/next-stop.mp3'], {input:Buffer.from(samples.buffer)});
