// Contact shadows on the car floor: an orthographic camera below the train looks up at the people, draws
// them darker the lower they are, blurs that and lays it on the floor. Shadow maps drew a grey slab (PCF) or
// dotted fringes (VSM) in iPhone Safari's WebGL2; this works everywhere and suits the ceiling lights.
import {
  Group, Mesh, MeshBasicMaterial, MeshDepthMaterial, OrthographicCamera, PlaneGeometry, ShaderMaterial,
  WebGLRenderTarget, type Object3D, type Scene, type WebGLRenderer, Color,
} from 'three';
import { HorizontalBlurShader } from 'three/examples/jsm/shaders/HorizontalBlurShader.js';
import { VerticalBlurShader } from 'three/examples/jsm/shaders/VerticalBlurShader.js';

/** Layer the shadow camera sees: the people. */
export const SHADOW_LAYER = 1;

export class ContactShadows {
  group = new Group();
  private rt: WebGLRenderTarget;
  private rtBlur: WebGLRenderTarget;
  private cam: OrthographicCamera;
  private depth: MeshDepthMaterial;
  private blurPlane: Mesh;
  private hBlur = new ShaderMaterial(HorizontalBlurShader);
  private vBlur = new ShaderMaterial(VerticalBlurShader);
  private plane: Mesh;
  private clear = new Color();

  /** size: the square area (m) centred on the origin; y: height of the surface; reach: how high a caster still darkens. */
  constructor(readonly size: number, y: number, readonly reach = 2.4, readonly res = 512, opacity = 0.85) {
    this.rt = new WebGLRenderTarget(res, res);
    this.rt.texture.generateMipmaps = false;
    this.rtBlur = new WebGLRenderTarget(res, res);
    this.rtBlur.texture.generateMipmaps = false;
    const geo = new PlaneGeometry(size, size).rotateX(Math.PI / 2);
    this.plane = new Mesh(geo, new MeshBasicMaterial({ map: this.rt.texture, opacity, transparent: true, depthWrite: false, toneMapped: false }));
    this.plane.renderOrder = 1;
    this.plane.scale.y = -1;
    this.blurPlane = new Mesh(geo);
    this.blurPlane.visible = false;
    this.blurPlane.layers.set(SHADOW_LAYER);
    this.cam = new OrthographicCamera(-size / 2, size / 2, size / 2, -size / 2, 0, reach);
    this.cam.rotation.x = Math.PI / 2; // look up
    this.cam.layers.set(SHADOW_LAYER);
    this.group.position.y = y;
    this.group.add(this.plane, this.blurPlane, this.cam);
    this.depth = new MeshDepthMaterial();
    this.depth.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        'gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );',
        // dark at the canvas, fading out with height
        'gl_FragColor = vec4( vec3( 0.0 ), pow( 1.0 - fragCoordZ, 1.35 ) * 1.35 );',
      );
    };
    this.depth.depthTest = false;
    this.depth.depthWrite = false;
  }

  static cast(o: Object3D) {
    o.traverse((c) => c.layers.enable(SHADOW_LAYER));
  }

  private blur(renderer: WebGLRenderer, amount: number) {
    this.blurPlane.visible = true;
    this.blurPlane.material = this.hBlur;
    this.hBlur.uniforms.tDiffuse.value = this.rt.texture;
    this.hBlur.uniforms.h.value = amount / 256;
    renderer.setRenderTarget(this.rtBlur);
    renderer.render(this.blurPlane, this.cam);
    this.blurPlane.material = this.vBlur;
    this.vBlur.uniforms.tDiffuse.value = this.rtBlur.texture;
    this.vBlur.uniforms.v.value = amount / 256;
    renderer.setRenderTarget(this.rt);
    renderer.render(this.blurPlane, this.cam);
    this.blurPlane.visible = false;
  }

  update(renderer: WebGLRenderer, scene: Scene) {
    const bg = scene.background;
    const fog = scene.fog;
    scene.background = null;
    scene.fog = null;
    scene.overrideMaterial = this.depth;
    renderer.getClearColor(this.clear);
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    this.plane.visible = false;
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, this.cam);
    scene.overrideMaterial = null;
    this.blur(renderer, 1.6);
    this.blur(renderer, 0.6);
    renderer.setRenderTarget(null);
    renderer.setClearColor(this.clear, alpha);
    this.plane.visible = true;
    scene.background = bg;
    scene.fog = fog;
  }
}
