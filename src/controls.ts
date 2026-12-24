import type { Fighter } from './fighter';
import { keys, type Action } from './moves';

const walk = ['a', 'd', 'arrowleft', 'arrowright'];

/** Keyboard and captured touches share the same press/release path.
 * Each finger owns its action until lift, even if it slides outside the key. */
export class Controls {
  private stick = document.getElementById('stick')!;
  private knob = this.stick.querySelector('i')!;
  private stickId = -1;
  private x = 0;
  private held = new Map<string | number, Action>();
  private walking = new Set<string>();

  constructor(private player: () => Fighter | null, join: () => void) {
    for (const button of document.querySelectorAll<HTMLButtonElement>('.act')) {
      const action = button.id as Action;
      button.addEventListener('pointerdown', e => {
        if (e.button !== 0 || button.disabled) return;
        e.preventDefault();
        button.setPointerCapture(e.pointerId);
        this.down(e.pointerId, action);
      });
      for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
        button.addEventListener(name, e => this.up(e.pointerId));
      }
      button.addEventListener('click', e => {
        // Keyboard or assistive activation. Pointer clicks already fired on contact.
        if (e.detail === 0) { this.down('activate', action); this.up('activate'); }
      });
    }
    window.addEventListener('keydown', e => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const key = e.key.toLowerCase();
      if (key === ' ' && e.target instanceof HTMLButtonElement) return;
      if (!walk.includes(key) && !Object.hasOwn(keys, key)) return;
      e.preventDefault();
      if (e.repeat) return;
      if (!this.player()) join();
      if (!this.player()) return;
      if (walk.includes(key)) this.walking.add(key);
      else this.down(key, keys[key]);
    });
    window.addEventListener('keyup', e => {
      const key = e.key.toLowerCase();
      this.walking.delete(key);
      this.up(key);
    });
    this.stick.addEventListener('pointerdown', e => {
      if (this.stickId !== -1) return;
      e.preventDefault();
      this.stick.setPointerCapture(e.pointerId);
      this.stickId = e.pointerId;
      this.move(e);
    });
    this.stick.addEventListener('pointermove', e => {
      if (e.pointerId === this.stickId) this.move(e);
    });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      this.stick.addEventListener(name, e => { if (this.stickId === e.pointerId) this.center(); });
    }
    window.addEventListener('blur', () => this.clear());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.clear(); });
  }

  private down(id: string | number, action: Action) {
    const me = this.player();
    if (!me || me.state !== 'fight' || action === 'hay' && me.meter < 100) return;
    if (action === 'bag' && !me.bag.ready || action === 'pass' && !me.bag.canPass) return;
    this.held.set(id, action);
    document.getElementById(action)!.classList.add('down');
    this.steer();
    me.press(action);
  }

  private up(id: string | number) {
    const action = this.held.get(id);
    if (!action) return;
    this.held.delete(id);
    for (const other of this.held.values()) if (action === other) return;
    document.getElementById(action)!.classList.remove('down');
    this.player()?.release(action);
  }

  private move(e: PointerEvent) {
    const r = this.stick.getBoundingClientRect();
    const radius = r.width / 2;
    const x = (e.clientX - r.left - radius) / (radius * 0.78);
    this.x = Math.max(-1, Math.min(1, x));
    this.knob.style.transform = `translateX(${this.x * radius * .54}px)`;
  }

  private center() {
    this.stickId = -1;
    this.x = 0;
    this.knob.style.transform = '';
  }

  clear() {
    this.center();
    this.walking.clear();
    for (const id of this.held.keys()) this.up(id);
    this.player()?.clearInput();
  }

  steer() {
    const me = this.player();
    if (me?.state !== 'fight') return;
    const k = this.walking;
    const x = this.x + Number(k.has('d') || k.has('arrowright')) - Number(k.has('a') || k.has('arrowleft'));
    const speed = me.who === 'tank' ? 2.65 : 3.3;
    me.move.set(Math.max(-1, Math.min(1, x)) * speed, 0, 0);
  }
}
