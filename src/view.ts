import {
  ACESFilmicToneMapping, BoxGeometry, CapsuleGeometry, Color, DirectionalLight, Fog,
  Group, HemisphereLight, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, Quaternion, Raycaster, Scene, SphereGeometry,
  SRGBColorSpace, Vector3, WebGLRenderer, Shape, ExtrudeGeometry,
  type Material, type BufferGeometry,
} from 'three';
import type { Carriage } from './set';
import type { Fighter } from './fighter';
import type { Game } from './game';
import { PART_NAMES } from './parts';
import type { Part } from './ragdoll';
import type { CharacterAsset } from './characters';
import { ContactShadows } from './shadows';
import { BagView } from './bagView';

const _p = new Vector3();
const _q = new Quaternion();
const _m = new Matrix4();
const _m2 = new Matrix4();
const _s = new Vector3(1, 1, 1);
const HEAD = PART_NAMES.indexOf('head');

export const COLORS = {
  tank: '#d8392b',
  noodle: '#1fa7a0',
  white: '#ece7dc',
};

/** One person on screen: a skinned model driven by the ragdoll, or a stand-in made of the ragdoll's shapes. */
class PersonView {
  group = new Group();
  parts: Mesh[] = [];
  morphMeshes: Mesh[] = [];
  bones: { bone: Object3D; part: number; offset: Matrix4 }[] = [];
  mouth: Mesh | null = null;
  stars = new Stars();
  private headAt = new Vector3();
  private partM = PART_NAMES.map(() => new Matrix4());

  constructor(readonly f: Fighter, readonly index: number, asset: CharacterAsset | null) {
    if (asset) this.fromAsset(asset);
    else this.standin();
  }

  private fromAsset(a: CharacterAsset) {
    this.group.add(a.root);
    a.root.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
        m.frustumCulled = false;
        if (m.morphTargetDictionary) this.morphMeshes.push(m);
      }
    });
    for (const b of a.bones) {
      const pi = PART_NAMES.indexOf(b.part);
      const part = this.f.rd.parts[b.part];
      // offset = inverse(part bind) * bone bind (character frame)
      const partBind = _m.makeTranslation(part.bindPos.x, part.bindPos.y, part.bindPos.z);
      const offset = new Matrix4().copy(partBind).invert().multiply(b.bind);
      b.bone.matrixAutoUpdate = false;
      b.bone.matrixWorldAutoUpdate = false;
      this.bones.push({ bone: b.bone, part: pi, offset });
    }
  }

  private standin() {
    const who = this.f.who;
    const shirt = who === 'tank' ? COLORS.tank : who === 'noodle' ? COLORS.noodle : '#f1f1f1';
    const skin = who === 'tank' ? '#b07a5c' : who === 'noodle' ? '#e2b38f' : '#d6a383';
    const pants = who === 'tank' ? '#1b1b1d' : who === 'noodle' ? '#7c8088' : '#141414';
    const colorOf = (n: string) =>
      n === 'head' || n.startsWith('larm') ? skin
        : n.startsWith('uarm') ? (who === 'tank' ? skin : shirt)
        : n === 'chest' || n === 'belly' ? shirt
        : n.startsWith('foot') ? '#f2f2f2'
        : n.startsWith('shin') ? (who === 'tank' ? skin : pants)
        : pants;
    for (const n of PART_NAMES) {
      const p: Part = this.f.rd.parts[n];
      let geo: BufferGeometry;
      if (p.shape === 'capsule') {
        const len = Math.max(p.len - (n.startsWith('larm') ? 0 : p.radius * 1.2), 0.02);
        geo = new CapsuleGeometry(p.radius, len, 6, 12);
        geo.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), p.axis));
      } else if (p.shape === 'box') geo = new BoxGeometry(p.half.x * 2, p.half.y * 2, p.half.z * 2);
      else geo = new SphereGeometry(p.radius, 24, 16);
      const mat = new MeshStandardMaterial({ color: colorOf(n), roughness: 0.75 });
      const mesh = new Mesh(geo, mat);
      if (p.fist) {
        const fist = new Mesh(new SphereGeometry(p.fist.radius, 16, 12), new MeshStandardMaterial({ color: skin, roughness: 0.7 }));
        fist.position.copy(p.fist.offset);
        fist.castShadow = true;
        mesh.add(fist);
      }
      if (n === 'head') {
        const eyeMat = new MeshBasicMaterial({ color: '#1a1410' });
        for (const sx of [-1, 1]) {
          const eye = new Mesh(new SphereGeometry(p.radius * 0.12, 8, 6), eyeMat);
          eye.position.set(sx * p.radius * 0.36, p.radius * 0.18, p.radius * 0.9);
          mesh.add(eye);
        }
        const mouth = new Mesh(new SphereGeometry(p.radius * 0.38, 16, 8), new MeshBasicMaterial({ color: '#4a1410' }));
        mouth.position.set(0, -p.radius * 0.38, p.radius * 0.82);
        mouth.scale.set(1, 0.25, 0.4);
        mesh.add(mouth);
        this.mouth = mouth;
      }
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.parts.push(mesh);
      this.group.add(mesh);
    }
  }

  update(game: Game, dt: number) {
    const f = this.f;
    if (f.who !== 'ref') {
      game.partTransform(this.index, HEAD, this.headAt, _q);
      this.stars.update(f, this.headAt, dt);
    }
    if (this.bones.length) {
      const partM = this.partM;
      for (let i = 0; i < PART_NAMES.length; i++) {
        game.partTransform(this.index, i, _p, _q);
        partM[i].compose(_p, _q, _s);
      }
      for (const b of this.bones) b.bone.matrixWorld.multiplyMatrices(partM[b.part], b.offset);
      for (const m of this.morphMeshes) {
        const d = m.morphTargetDictionary!;
        const inf = m.morphTargetInfluences!;
        if (d.laugh !== undefined) inf[d.laugh] = f.face.open; // the models' open-mouth shape key
        if (d.grin !== undefined) inf[d.grin] = f.face.grin * (1 - f.face.open) * (1 - f.face.ouch);
        if (d.ouch !== undefined) inf[d.ouch] = f.face.ouch * (1 - f.face.open * 0.6);
        if (d.blink !== undefined) inf[d.blink] = f.face.blink;
        if (d.shout !== undefined) inf[d.shout] = f.face.shout;
      }
      return;
    }
    for (let i = 0; i < PART_NAMES.length; i++) {
      game.partTransform(this.index, i, _p, _q);
      this.parts[i].position.copy(_p);
      this.parts[i].quaternion.copy(_q);
    }
    if (this.mouth) {
      const open = Math.max(f.face.open, f.face.shout);
      this.mouth.scale.set(1, 0.2 + open * 0.95, 0.4);
    }
  }
}

/** Cartoon stars circling a dazed boxer's head. */
class Stars {
  group = new Group();
  private stars: Mesh[] = [];
  private spin = Math.random() * 6;
  private shown = 0;
  constructor() {
    const shape = new Shape();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
      const r = i % 2 ? 0.024 : 0.055;
      if (i) shape.lineTo(Math.cos(a) * r, Math.sin(a) * r); else shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    const geo = new ExtrudeGeometry(shape, { depth: 0.014, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 1 });
    geo.center();
    const mat = new MeshStandardMaterial({ color: '#ffd23a', emissive: '#ffb400', emissiveIntensity: 0.55, roughness: 0.35 });
    for (let i = 0; i < 5; i++) {
      const m = new Mesh(geo, mat);
      this.stars.push(m);
      this.group.add(m);
    }
    this.group.visible = false;
  }
  update(f: Fighter, head: Vector3, dt: number) {
    const want = f.stars > 0 && f.conscious ? Math.min(1, f.stars * 1.5) : 0;
    this.shown += (want - this.shown) * Math.min(1, dt * 10);
    this.group.visible = this.shown > 0.02;
    if (!this.group.visible) return;
    this.spin += dt * 4.2;
    const n = this.stars.length;
    for (let i = 0; i < n; i++) {
      const a = this.spin + (i / n) * Math.PI * 2;
      const m = this.stars[i];
      m.position.set(head.x + Math.cos(a) * 0.2, head.y + 0.19 + Math.sin(a * 2 + i) * 0.025, head.z + Math.sin(a) * 0.2);
      m.rotation.set(0, -a + Math.PI / 2, Math.sin(this.spin * 3 + i) * 0.4);
      m.scale.setScalar(this.shown * (0.85 + 0.15 * Math.sin(this.spin * 5 + i * 2)));
    }
  }
}

/** Sweat drops flying off hits. */
class Drops {
  mesh: InstancedMesh;
  pos: Vector3[] = [];
  vel: Vector3[] = [];
  life: number[] = [];
  next = 0;
  constructor(n = 90) {
    this.mesh = new InstancedMesh(new SphereGeometry(0.012, 6, 4), new MeshStandardMaterial({ color: '#dfeef5', roughness: 0.05, metalness: 0, transparent: true, opacity: 0.85 }), n);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < n; i++) { this.pos.push(new Vector3()); this.vel.push(new Vector3()); this.life.push(0); this.mesh.setMatrixAt(i, _m.makeScale(0, 0, 0)); }
  }
  burst(at: Vector3, n: number, power: number) {
    for (let k = 0; k < n; k++) {
      const i = this.next = (this.next + 1) % this.life.length;
      this.pos[i].copy(at);
      this.vel[i].set((Math.random() - 0.5) * 3, Math.random() * 2.5 + 0.5, (Math.random() - 0.5) * 3).multiplyScalar(power);
      this.life[i] = 0.5 + Math.random() * 0.5;
    }
  }
  update(dt: number) {
    for (let i = 0; i < this.life.length; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      this.vel[i].y -= 9.81 * dt;
      this.pos[i].addScaledVector(this.vel[i], dt);
      if (this.pos[i].y < 0.01) this.life[i] = 0;
      const s = this.life[i] > 0 ? 1 : 0;
      this.mesh.setMatrixAt(i, _m.compose(this.pos[i], _q.identity(), _s.setScalar(s)));
    }
    _s.set(1, 1, 1);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export class View {
  renderer: WebGLRenderer;
  scene = new Scene();
  camera = new PerspectiveCamera(53, 1, 0.04, 32);
  people: PersonView[] = [];
  private bags: BagView[] = [];
  private car?: Carriage;
  drops = new Drops();
  contact = new ContactShadows(13, 0.008, 2.4, 512, 0.73);
  camPos = new Vector3(0, 3.2, 10);
  camTarget = new Vector3(0, 1, 0);
  orbitYaw = 0;
  private camDist = 0;
  private reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  orbitPitch = 0;
  shakeAmt = 0;
  width = 1;
  height = 1;
  dpr = 1;
  maxDpr = 2;
  bell: Object3D | null = null;
  private bellT = 9;
  private bellRest = new Quaternion();
  private raycaster = new Raycaster();

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = false; // contact shadows instead (see shadows.ts)
    const bg = new Color('#120f0c');
    this.scene.background = bg;
    this.scene.fog = new Fog(bg, 16, 34);
    this.scene.environment = this.studioEnv();

    const sky = new HemisphereLight('#ecf7ff', '#c6bfb3', 1.42);
    const key = new DirectionalLight('#fff4e6', 2.25); key.position.set(-2, 5, 4);
    const rim = new DirectionalLight('#d6f3ff', 2.1); rim.position.set(1, 3, -4);
    this.scene.add(sky, key, rim, this.contact.group, this.drops.mesh);
  }

  /** A bright-lamps-over-dark-room environment for reflections (RoomEnvironment reads grey). */
  private studioEnv() {
    const env = new Scene();
    env.background = new Color('#0d0b09');
    const lamp = new MeshBasicMaterial({ color: new Color(4.7, 4.9, 5) });
    for (const [x, z] of [[-1.2, -1.2], [1.2, -1.2], [-1.2, 1.2], [1.2, 1.2]]) {
      const m = new Mesh(new BoxGeometry(.32, 0.1, 2.4), lamp);
      m.position.set(x, 4, z);
      env.add(m);
    }
    const wall = new MeshBasicMaterial({ color: new Color(0.17, 0.20, 0.23) });
    const room = new Mesh(new BoxGeometry(20, 10, 20), wall);
    (room.material as MeshBasicMaterial).side = 1;
    env.add(room);
    const floor = new Mesh(new PlaneGeometry(8, 8), new MeshBasicMaterial({ color: new Color(0.55, 0.5, 0.45) }));
    floor.rotation.x = -Math.PI / 2;
    env.add(floor);
    const win = new MeshBasicMaterial({ color: new Color(0.3, 0.45, 0.9) });
    const w = new Mesh(new PlaneGeometry(6, 1.2), win);
    w.position.set(0, 5, -9.9);
    env.add(w);
    const pm = new PMREMGenerator(this.renderer);
    const rt = pm.fromScene(env, 0.02);
    pm.dispose();
    return rt.texture;
  }

  useCarriage(car: Carriage) {
    this.car = car;
    this.bell = car.bell;
    this.scene.add(car.root);
  }

  bellDistance(origin: Vector3, dir: Vector3) {
    if (!this.bell) return;
    this.raycaster.set(origin, dir);
    return this.raycaster.intersectObject(this.bell, true)[0]?.distance;
  }

  /** The bell jumps when it rings. */
  wobbleBell() { this.bellT = 0; }

  private updateBell(dt: number) {
    if (!this.bell || this.bellT > 1.2) return;
    this.bellT += dt;
    const a = Math.sin(this.bellT * 38) * Math.exp(-this.bellT * 4.5) * 0.12;
    this.bell.quaternion.copy(this.bellRest).multiply(_q.setFromAxisAngle(_p.set(1, 0, 0.4).normalize(), a));
  }

  addPerson(f: Fighter, index: number, asset: CharacterAsset | null) {
    const pv = new PersonView(f, index, asset);
    this.people.push(pv);
    ContactShadows.cast(pv.group);
    this.scene.add(pv.group, pv.stars.group);
    if (f.who !== 'ref') {
      const bag = new BagView(f);
      this.bags.push(bag);
      ContactShadows.cast(bag.group);
      this.scene.add(bag.group);
    }
  }

  addNeighbour(index: number, asset: CharacterAsset | null) {
    if (!asset) return;
    this.bags[index].seat(asset);
    this.scene.add(asset.root);
  }

  resize(w: number, h: number) {
    this.width = w;
    this.height = h;
    this.dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    // cap ~6 MP
    const mp = (w * h * this.dpr * this.dpr) / 1e6;
    if (mp > 6) this.dpr *= Math.sqrt(6 / mp);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // tall screens get a wider lens so the camera can come in close and look down at the floor, not the wall
    const tall = this.tall();
    this.camDist = 0;
    this.camera.fov = 53 + 24 * tall;
    // and a lens shift that lifts the fight above the pad: more floor, less wall, camera still under the light rig
    if (tall > 0) this.camera.setViewOffset(w, h, 0, h * 0.066 * tall, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  /** 0 on landscape and square screens, 1 on a phone held upright; blends in between so a turn doesn't jump. */
  private tall() {
    return Math.max(0, Math.min(1, (0.95 - this.width / this.height) / 0.4));
  }

  shake(a: number) { if (this.reduceMotion.matches) return; this.shakeAmt = Math.min(1.2, this.shakeAmt + a); }

  /** Where the camera wants to be. */
  private frame(game: Game, dt: number) {
    const a = game.drawnChest(game.tank);
    const b = game.drawnChest(game.noodle);
    let focus = a.clone().add(b).multiplyScalar(0.5);
    if (game.phase === 'count' && game.downed) {
      const d = game.drawnChest(game.downed);
      focus = d.lerp(focus, 0.92);
    }
    if ((game.phase === 'result' || game.phase === 'ko') && game.winner) {
      focus = game.drawnChest(game.winner).lerp(focus, 0.3);
    }
    const clamp = (n: number, max: number) => Math.max(-max, Math.min(max, n));
    focus.y = .98 + clamp((focus.y - 1) * .38, .32);
    focus.x = clamp(focus.x, 1.52);
    focus.z = 0;
    const tall = this.tall();
    const gap = _p.subVectors(a, b);
    const t = Math.tan(this.camera.fov * Math.PI / 360);
    const spread = game.winner && (game.phase === 'result' || game.phase === 'ko') ? .68 : 1;
    const width = Math.abs(gap.x)*spread + 1.16;
    const height = 2.78 + 1.26*tall + Math.max(0, Math.abs(gap.y)-.5)*.45;
    const target = Math.max(height, width / this.camera.aspect)/(2*t);
    if (!this.camDist || !dt) this.camDist = target;
    this.camDist += (target-this.camDist) * Math.min(1, dt * (target > this.camDist ? 12 : 2.7));
    // Frame the distance between them across the car. A twisting torso or
    // a fall towards the camera should never move it down the aisle.
    const pos = new Vector3(clamp(.48*focus.x + this.orbitYaw, .76),
      1.39 + .18*tall + clamp(this.orbitPitch, .36), Math.min(8.2, this.camDist));
    const k = dt === 0 ? 1 : Math.min(1, dt * 8);
    this.camPos.lerp(pos, k);
    this.camTarget.lerp(focus, k);
  }

  render(game: Game, dt: number) {
    for (const p of this.people) p.update(game, dt);
    for (const bag of this.bags) bag.update(game);
    this.drops.update(dt);
    this.updateBell(dt);
    this.frame(game, dt);
    this.car?.update(this.reduceMotion.matches ? 0 : dt, this.camTarget.z);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);
    if (this.shakeAmt > 0.001) {
      const s = this.shakeAmt * 0.06;
      this.camera.position.add(new Vector3((Math.random() - 0.5) * s, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s));
      this.camera.rotation.z += (Math.random() - 0.5) * s * 0.4;
      this.shakeAmt *= Math.exp(-dt * 7);
    }
    this.contact.update(this.renderer, this.scene);
    this.renderer.render(this.scene, this.camera);
  }

  /** Screen point → world ray. */
  ray(x: number, y: number) {
    const ndc = new Vector3((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1, 0.5);
    ndc.unproject(this.camera);
    const dir = ndc.sub(this.camera.position).normalize();
    return { origin: this.camera.position.clone(), dir };
  }

  dispose() {
    this.renderer.dispose();
    this.scene.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) { m.geometry.dispose(); (m.material as Material).dispose?.(); }
    });
  }
}

export { _m2 };
