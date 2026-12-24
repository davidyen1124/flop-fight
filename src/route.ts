// Same playback policy as TaipeiWalk's MobileWeb helper. On older iPhones
// a playing media element selects the media output for the Web Audio mixer.
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let fallback: HTMLAudioElement | undefined;

function silentWav() {
  const u16 = (n: number) => String.fromCharCode(n & 255, (n >>> 8) & 255);
  const u32 = (n: number) => u16(n) + u16(n >>> 16);
  const samples = '\0'.repeat(16000);
  return 'data:audio/wav;base64,' + btoa('RIFF' + u32(36 + samples.length) + 'WAVEfmt ' +
    u32(16) + u16(1) + u16(1) + u32(8000) + u32(16000) + u16(2) + u16(16) +
    'data' + u32(samples.length) + samples);
}

export function route(active: boolean) {
  const type = active ? 'playback' : 'ambient';
  try {
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session && session.type !== type) session.type = type;
    if (session?.type === type) {
      fallback?.pause();
      return;
    }
  } catch { /* Some embedded browsers expose a read-only session. */ }
  if (!active) { fallback?.pause(); return; }
  if (!apple) return;
  if (!fallback) {
    fallback = new Audio(silentWav());
    fallback.loop = true;
    fallback.setAttribute('playsinline', '');
  }
  if (fallback.paused) fallback.play()?.catch(() => {}); // retry on touchend
}
