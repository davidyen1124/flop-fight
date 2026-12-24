import {
  BoxGeometry, CanvasTexture, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, PlaneGeometry, ShaderMaterial, SRGBColorSpace,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { BAYS, CAR, DISPLAYS, END } from './cabin';

// TaipeiWalk's train is vertex painted in display RGB. Keep the original
// finish codes so windows, moulded seats and brushed metal share geometry.
function paint(time: { value: number }, glass = false, opacity = {value: 1}) {
  return new ShaderMaterial({
    side: DoubleSide, uniforms: { time, opacity }, transparent: glass || opacity.value < 1, depthWrite: !glass && opacity.value === 1,
    vertexShader: `
      attribute float _finish;
      attribute vec3 color;
      uniform float time;
      varying vec3 p, n, rgb;
      varying float kind;
      void main() {
        vec3 v = position;
        if (_finish == 42.) {
          float lever = max(0., 2.12 - v.y);
          v.z += lever * (.14 * sin(time*2.8 + position.z*.5) + .04 * sin(time*4.));
          v.x += lever * .05 * sin(time*2.4 + position.z);
        }
        kind = _finish;
        rgb = color;
        p = (modelMatrix * vec4(v, 1.)).xyz;
        n = mat3(modelMatrix) * normal;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
      }`,
    fragmentShader: `
      uniform float time, opacity;
      varying vec3 p, n, rgb;
      varying float kind;
      float band(float d, float w) { return 1.-smoothstep(0.,w,abs(d)); }
      void main() {
        vec3 N = normalize(n);
        vec3 V = normalize(cameraPosition - p);
        vec3 R = reflect(-V, N);
        float x = abs(p.x);
        float z = abs(mod(p.z + 2.9375, 5.875) - 2.9375);
        float bay = smoothstep(.88,1.40,z);
        float k = floor(kind + .5);
        vec3 c = rgb;
        float alpha = 1.;
        if (k == 10.) {
          #ifdef SCREEN
            c = vec3(.48,.79,.87) + .22*band(R.x-.4,.24);
            alpha = .14 + .25*pow(1.-abs(dot(V,N)),3.);
          #else
            // Tunnel cables and fluorescent service lamps pass behind the glass.
            float lamp = mod(p.z - time*8.4 + R.z*.8, 6.);
            c = vec3(.075,.14,.21) + .08*p.y;
            c += vec3(.46,.65,.68)*band(p.y-1.68,.10)*band(lamp-3.,1.3);
            c += .11*band(lamp-3.,1.8);
            c -= .06*band(mod(p.y,.18)-.09,.018);
            c += vec3(.13,.15,.18)*band(R.y-.15,.09);
          #endif
        } else if (k == 26.) {
          float edge = smoothstep(.5,1.22,x)*bay;
          float fleck = fract(52.982*fract(dot(floor(p.xz*700.),vec2(.06711,.00584))));
          c = vec3(.57,.64,.68) + .045*fleck + .07*band(x-.52,.43);
          c += .12*band(abs((p.x+cameraPosition.x)*.5)-.56,.16);
          c *= 1.-.43*edge-.16*smoothstep(1.68,2.,x);
        } else if (k == 30. || k == 36. || k == 39. || k == 40.) {
          float gloss = .14*sin(R.y*12.+R.z*3.)+.2*band(R.y-.45,.24)+.37*band(abs(R.x)-.5,.12);
          c *= vec3(.92,.97,1.) * (.82 + (k==30. ? 1.25 : .48)*gloss + .09*N.y);
          c += .09 * max(0., R.y);
        } else if (k == 27.) {
          c *= (.79+.18*N.y+.09*N.z);
          c += .25*band(R.y-.74,.18) + .12*pow(1.-abs(dot(V,N)),3.);
        } else if (k != 4.) {
          c *= (.93+.10*N.y+.065*N.z);
          if (k == 37.) c *= vec3(.96,.995,1.045);
          if (k == 42.) c *= .98;
        }
        if (k != 26.) c *= .78+.22*smoothstep(0.,.68,p.y);
        c = mix(c, vec3(.26,.39,.47), smoothstep(4.,16.,length(cameraPosition-p))*.42);
        gl_FragColor = vec4(c, alpha * opacity);
      }`,
    defines: glass ? { SCREEN: 1 } : {},
  });
}

type Brush = CanvasRenderingContext2D;
function print(w: number, h: number, draw: (c: Brush) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d')!;
  c.textBaseline = 'middle';
  c.textAlign = 'center';
  draw(c);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  return new MeshBasicMaterial({ map, toneMapped: false, transparent: true });
}
function label(c: Brush, text: string, x: number, y: number, px: number, color = '#fff') {
  c.fillStyle = color;
  c.font = '900 ' + px + 'px "PingFang TC", "Noto Sans TC", sans-serif';
  c.fillText(text, x, y);
}
function fixtures(root: Group) {
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, color: string) => {
    const obj = new Mesh(new BoxGeometry(w,h,d), new MeshBasicMaterial({color, toneMapped: false}));
    obj.position.set(x,y,z);
    root.add(obj);
    return obj;
  };
  const panel = (m: MeshBasicMaterial, w: number, h: number, x: number, y: number, z: number, yaw = 0) => {
    const obj = new Mesh(new PlaneGeometry(w,h), m);
    obj.position.set(x,y,z);
    obj.rotation.y = yaw;
    root.add(obj);
    return obj;
  };
  const signs: Mesh<PlaneGeometry, MeshBasicMaterial>[] = [];
  const priority = print(480,180,c => {
    c.fillStyle = '#fff';
    c.beginPath(); c.roundRect(0,0,480,180,24); c.fill();
    c.fillStyle = '#103993';
    c.beginPath(); c.roundRect(7,7,466,166,19); c.fill();
    label(c,'博愛座',295,97,99);
    c.strokeStyle = c.fillStyle = '#fff';
    c.lineWidth = 14; c.lineCap = 'round';
    c.beginPath(); c.arc(65,43,16,0,Math.PI*2); c.fill();
    c.beginPath(); c.moveTo(62,72); c.lineTo(68,104); c.lineTo(106,104); c.lineTo(120,138);
    c.moveTo(34,78); c.lineTo(42,132); c.lineTo(83,132); c.stroke();
  });
  const route = print(1024,128,c => {
    c.fillStyle = '#fffef8'; c.fillRect(0,0,1024,128);
    c.fillStyle = '#0965ae'; c.fillRect(0,78,1024,16);
    ['龍山寺','西門','台北車站','善導寺','忠孝新生'].forEach((name,i) => {
      const x = 102+i*205;
      label(c,name,x,36,37,'#0b3655');
      c.strokeStyle = '#12528d'; c.lineWidth = 6;
      c.fillStyle = i===2?'#ffc700':'white'; c.beginPath(); c.arc(x,86,16,0,Math.PI*2); c.fill(); c.stroke();
    });
  });
  const station = print(1280,176,c => {
    c.fillStyle = '#101b23'; c.fillRect(0,0,1280,176);
    label(c,'下一站',170,93,80,'#6cf6bd');
    label(c,'台北車站',630,93,124,'#ffcd46');
    c.fillStyle = '#1862ac'; c.fillRect(956,19,312,138);
    label(c,'板南線',1113,93,76);
    c.fillStyle = '#0218253b';
    for (let y=0;y<176;y+=5) c.fillRect(0,y,950,1);
  });

  for (const side of [-1,1]) {
    for (const bay of BAYS) {
      panel(route,1.55,.192,side*1.947,2.225,bay,-side*Math.PI/2);
      // Only navy seats are priority seats. The other bank is turquoise.
      if (side === -1) signs.push(panel(priority.clone(),.62,.234,-1.43,1.55,bay-CAR.partition+.055));
      box(side*1.86,.006,bay,.034,.008,1.57,'#ffc527');
    }
    // End vestibule with two sliding doors.
    box(0,1.27,side*END,4.2,2.55,.08,'#bec9cf');
    box(0,1.09,side*(END-.08),1.80,2.18,.10,'#344956');
    for (const d of [-1,1]) {
      box(d*.432,1.065,side*(END-.145),.84,2.10,.04,'#98abb4');
      box(d*.432,1.42,side*(END-.18),.65,.94,.04,'#152735');
      box(d*1.55,1.13,side*(END-.08),1.33,.12,.04,'#0a62ab');
    }
  }
  for (const z of DISPLAYS) {
    box(0,2.27,z,1.64,.32,.13,'#495960');
    panel(station,1.59,.227,0,2.27,z+.068);
  }
  const bell = new Group();
  const base = new Mesh(new CylinderGeometry(.104,.104,.045,32),new MeshStandardMaterial({color:'#f6c430'}));
  const cap = new Mesh(new CylinderGeometry(.069,.072,.07,32),new MeshStandardMaterial({color:'#ec231e',roughness:.24}));
  base.rotation.x = cap.rotation.x = Math.PI/2;
  cap.position.z = .025;
  bell.add(base,cap);
  bell.position.set(1.26,1.21,-CAR.partition+.075);
  root.add(bell);
  return {bell, signs};
}

export async function loadCar() {
  const model = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('/models/car.glb');
  const root = new Group();
  const time = { value: 0 };
  const enamel = paint(time), glass = paint(time,true);
  const rails: { mesh: Mesh; z: number; faded: ShaderMaterial; opacity: {value: number} }[] = [];
  for (const object of model.scene.children) {
    const mesh = object as Mesh;
    mesh.material = mesh.name === 'Dividers' ? glass : enamel;
    for (const z of mesh.name === 'Deck' ? [0] : BAYS) {
      const section = mesh.clone();
      section.scale.set(CAR.stretch,CAR.height,1);
      section.position.z = z;
      if (mesh.name.startsWith('Rails')) {
        const opacity = {value: 0};
        const offset = mesh.name === 'RailsFront' ? CAR.partition : -CAR.partition;
        rails.push({mesh: section, z: z+offset, faded: paint(time, false, opacity), opacity});
      }
      root.add(section);
    }
  }
  const {bell, signs} = fixtures(root);
  return {
    root, bell,
    update(dt: number, focus: number) {
      time.value += dt;
      // The matching Rapier colliders stay active throughout the fade.
      const fade = (z: number) => Math.max(0, Math.min(1, (focus + .52 - z)*2.5));
      for (const rail of rails) {
        rail.opacity.value = fade(rail.z);
        rail.mesh.visible = rail.opacity.value > 0;
        rail.mesh.material = rail.opacity.value === 1 ? enamel : rail.faded;
      }
      for (const sign of signs) sign.material.opacity = fade(sign.position.z);
    },
  };
}
export type Carriage = Awaited<ReturnType<typeof loadCar>>;
