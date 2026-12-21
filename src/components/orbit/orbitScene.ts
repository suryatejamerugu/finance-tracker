import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { OrbitKey } from './palette';

export interface SceneDatum {
  key: OrbitKey;
  /** 0..1 — this orbit's value relative to the largest one; drives its trail length. */
  share: number;
  color: string;
}

export interface SceneTheme {
  dark: boolean;
  /** Pearl Glass renders the core as a pearl rather than transmissive glass. */
  pearl: boolean;
  core: { tint: string; glow: string; rim: string };
}

export interface SceneOptions {
  /** Continuous orbital motion (Immersive). Otherwise frames render only while something is settling. */
  animate: boolean;
  onHover: (key: OrbitKey | null) => void;
  onSelect: (key: OrbitKey) => void;
  onContextLost: () => void;
}

interface Ring {
  key: OrbitKey;
  radius: number;
  speed: number;
  pivot: THREE.Group;
  spin: THREE.Group;
  track: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>;
  arc: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>;
  node: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>;
  halo: THREE.Sprite;
  hit: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>;
  share: number;
  emphasis: number;
}

const BASE_RADIUS = 1.7;
const RING_GAP = 0.36;
/** Ring orientations (x tilt, z roll) — varied so the system reads as 3D from a fixed camera. */
/*
 * Chosen so each ring's apparent minor/major axis ratio from the camera is
 * roughly 0.45–0.7 (|ring normal · view direction|), with varied rolls — an
 * open, crossing composition rather than rings seen edge-on.
 */
const TILTS: Array<[number, number]> = [
  [0.62, 0.28],
  [0.84, -0.46],
  [0.55, 0.74],
  [0.92, -0.14],
  [0.7, 1.02],
];

function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** A partial torus whose vertices fade from transparent (tail) to opaque (head) — the comet trail. */
function arcGeometry(radius: number, share: number, color: THREE.Color): THREE.TorusGeometry {
  const arc = Math.max(0.14, share * Math.PI * 1.7);
  const tubular = 180;
  const radial = 10;
  const geo = new THREE.TorusGeometry(radius, 0.034, radial, tubular, arc);
  const count = geo.attributes.position.count;
  const colors = new Float32Array(count * 4);
  for (let j = 0; j <= radial; j++) {
    for (let i = 0; i <= tubular; i++) {
      const idx = j * (tubular + 1) + i;
      const t = i / tubular;
      colors[idx * 4] = color.r;
      colors[idx * 4 + 1] = color.g;
      colors[idx * 4 + 2] = color.b;
      colors[idx * 4 + 3] = Math.pow(t, 1.6);
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  return geo;
}

export class OrbitScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
  private root = new THREE.Group();
  private rings: Ring[] = [];
  private inner!: THREE.Mesh;
  private light!: THREE.PointLight;
  private glowTex = glowTexture();
  private envTex: THREE.Texture;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2(10, 10);
  private target = { x: 0, y: 0 };
  private parallax = { x: 0, y: 0 };
  private dolly = 0;
  private hovered: OrbitKey | null = null;
  private external: OrbitKey | null = null;
  private frame = 0;
  private last = 0;
  private time = 0;
  private intro = 0;
  private visible = true;
  private disposed = false;
  private slowFrames = 0;
  private lowRes = false;
  private io: IntersectionObserver;
  private ro: ResizeObserver;
  private container: HTMLElement;
  private opts: SceneOptions;
  private theme: SceneTheme;

  constructor(container: HTMLElement, data: SceneDatum[], theme: SceneTheme, opts: SceneOptions) {
    this.container = container;
    this.opts = opts;
    this.theme = theme;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = theme.dark ? 1.05 : 1.15;
    const canvas = this.renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.setAttribute('aria-hidden', 'true');
    container.appendChild(canvas);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environment = this.envTex;

    this.scene.add(this.root);
    this.buildCore();
    this.buildRings(data);
    this.buildLights();

    canvas.addEventListener('webglcontextlost', this.onContextLost);
    container.addEventListener('pointermove', this.onPointerMove);
    container.addEventListener('pointerleave', this.onPointerLeave);
    container.addEventListener('click', this.onClick);
    document.addEventListener('visibilitychange', this.onVisibility);

    this.io = new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting;
      if (this.visible) this.invalidate();
    });
    this.io.observe(container);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
    this.invalidate();
  }

  /* ------------------------------ Building ------------------------------ */

  private buildCore() {
    const { core, pearl, dark } = this.theme;
    const glass = new THREE.MeshPhysicalMaterial(
      pearl
        ? {
            color: new THREE.Color('#f5f3ff'),
            roughness: 0.18,
            metalness: 0.05,
            clearcoat: 1,
            clearcoatRoughness: 0.06,
            sheen: 1,
            sheenRoughness: 0.35,
            sheenColor: new THREE.Color(core.tint),
            iridescence: 1,
            iridescenceIOR: 1.3,
            iridescenceThicknessRange: [180, 520],
            envMapIntensity: 1.25,
          }
        : {
            color: new THREE.Color(core.tint).lerp(new THREE.Color('#ffffff'), 0.55),
            roughness: 0.06,
            metalness: 0,
            transmission: 1,
            thickness: 1.5,
            ior: 1.45,
            attenuationColor: new THREE.Color(core.tint),
            attenuationDistance: 1.8,
            clearcoat: 1,
            clearcoatRoughness: 0.05,
            iridescence: 0.85,
            iridescenceIOR: 1.25,
            iridescenceThicknessRange: [120, 460],
            specularIntensity: 1,
            envMapIntensity: 1.5,
          },
    );
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), glass);
    this.root.add(sphere);

    this.inner = new THREE.Mesh(
      new THREE.SphereGeometry(0.38, 48, 32),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(core.glow).multiplyScalar(dark ? 1.6 : 1.1), toneMapped: false }),
    );
    if (!pearl) this.root.add(this.inner);

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex,
        color: new THREE.Color(core.glow),
        transparent: true,
        opacity: dark ? 0.55 : 0.35,
        depthWrite: false,
        blending: dark ? THREE.AdditiveBlending : THREE.NormalBlending,
      }),
    );
    halo.scale.setScalar(4.6);
    halo.renderOrder = -1;
    this.root.add(halo);
  }

  private buildRings(data: SceneDatum[]) {
    const blending = this.theme.dark ? THREE.AdditiveBlending : THREE.NormalBlending;
    data.forEach((d, i) => {
      const radius = BASE_RADIUS + i * RING_GAP;
      const color = new THREE.Color(d.color);
      const pivot = new THREE.Group();
      pivot.rotation.set(TILTS[i % TILTS.length][0], 0, TILTS[i % TILTS.length][1]);
      const spin = new THREE.Group();
      spin.rotation.z = i * 1.3;
      pivot.add(spin);

      const track = new THREE.Mesh(
        new THREE.TorusGeometry(radius, 0.009, 6, 220),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: this.theme.dark ? 0.3 : 0.4, depthWrite: false }),
      );
      const arc = new THREE.Mesh(
        arcGeometry(radius, d.share, color),
        new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending, toneMapped: false }),
      );
      const node = new THREE.Mesh(
        new THREE.SphereGeometry(0.1 + d.share * 0.07, 24, 16),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: this.theme.dark ? 1.8 : 0.9, roughness: 0.3, metalness: 0.2 }),
      );
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: this.glowTex, color, transparent: true, opacity: 0.85, depthWrite: false, blending }),
      );
      halo.scale.setScalar(0.8);
      const hit = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.16, 6, 64), new THREE.MeshBasicMaterial({ visible: false }));
      hit.userData.key = d.key;
      node.userData.key = d.key;

      spin.add(track, arc, node, halo, hit);
      this.root.add(pivot);
      const ring: Ring = { key: d.key, radius, speed: 0.22 - i * 0.03, pivot, spin, track, arc, node, halo, hit, share: d.share, emphasis: 1 };
      this.placeNode(ring);
      this.rings.push(ring);
    });
  }

  private placeNode(ring: Ring) {
    const a = Math.max(0.14, ring.share * Math.PI * 1.7);
    const p = new THREE.Vector3(Math.cos(a) * ring.radius, Math.sin(a) * ring.radius, 0);
    ring.node.position.copy(p);
    ring.halo.position.copy(p);
  }

  private buildLights() {
    this.scene.add(new THREE.AmbientLight(0xffffff, this.theme.dark ? 0.25 : 0.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(3, 5, 6);
    this.scene.add(key);
    this.light = new THREE.PointLight(new THREE.Color(this.theme.core.rim), 22, 14, 1.6);
    this.light.position.set(4, 1.5, 2);
    this.scene.add(this.light);
  }

  /* ------------------------------- Public ------------------------------- */

  setData(data: SceneDatum[]) {
    data.forEach((d) => {
      const ring = this.rings.find((r) => r.key === d.key);
      if (!ring || Math.abs(ring.share - d.share) < 1e-4) return;
      ring.share = d.share;
      ring.arc.geometry.dispose();
      ring.arc.geometry = arcGeometry(ring.radius, d.share, new THREE.Color(d.color));
      ring.node.geometry.dispose();
      ring.node.geometry = new THREE.SphereGeometry(0.1 + d.share * 0.07, 24, 16);
      this.placeNode(ring);
    });
    this.invalidate();
  }

  /** Highlight driven from outside (the DOM legend). */
  setActive(key: OrbitKey | null) {
    this.external = key;
    this.invalidate();
  }

  setAnimate(animate: boolean) {
    this.opts.animate = animate;
    this.invalidate();
  }

  dispose() {
    this.disposed = true;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.io.disconnect();
    this.ro.disconnect();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.container.removeEventListener('pointermove', this.onPointerMove);
    this.container.removeEventListener('pointerleave', this.onPointerLeave);
    this.container.removeEventListener('click', this.onClick);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    });
    this.glowTex.dispose();
    this.envTex.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    canvas.remove();
  }

  /* ------------------------------ Internals ----------------------------- */

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  private invalidate = () => {
    if (this.disposed || this.frame || !this.visible || document.hidden) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  };

  private tick = (now: number) => {
    this.frame = 0;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const animate = this.opts.animate;
    if (animate) this.time += dt;
    this.intro = Math.min(1, this.intro + dt / (animate ? 1.6 : 0.001));

    const ease = 1 - Math.exp(-dt * 5);
    this.parallax.x += (this.target.x - this.parallax.x) * ease;
    this.parallax.y += (this.target.y - this.parallax.y) * ease;
    const focus = this.hovered ?? this.external;
    this.dolly += ((focus ? 1 : 0) - this.dolly) * ease;

    // Keep the whole system in frame on narrow cards.
    const fit = Math.max(1, 1.55 / this.camera.aspect);
    const dist = (8.9 - this.dolly * 0.55) * fit;
    this.camera.position.set(this.parallax.x * 1.1, 2.6 + this.parallax.y * 0.7, dist);
    this.camera.lookAt(0, 0, 0);

    const introEase = 1 - Math.pow(1 - this.intro, 3);
    let settled = Math.abs(this.target.x - this.parallax.x) < 0.001 && Math.abs(this.target.y - this.parallax.y) < 0.001 && Math.abs((focus ? 1 : 0) - this.dolly) < 0.002 && this.intro >= 1;

    this.rings.forEach((ring, i) => {
      const goal = focus ? (focus === ring.key ? 1.35 : 0.22) : 1;
      ring.emphasis += (goal - ring.emphasis) * ease;
      if (Math.abs(goal - ring.emphasis) > 0.002) settled = false;
      const e = ring.emphasis;
      if (animate) ring.spin.rotation.z += dt * ring.speed;
      const stagger = Math.min(1, Math.max(0, introEase * 1.4 - i * 0.08));
      ring.pivot.scale.setScalar(0.7 + 0.3 * stagger);
      ring.arc.material.opacity = Math.min(1, 0.9 * e) * stagger;
      ring.track.material.opacity = (this.theme.dark ? 0.28 : 0.38) * Math.min(1.3, e) * stagger;
      const s = focus === ring.key ? 1.55 : 1;
      ring.node.scale.setScalar(ring.node.scale.x + (s - ring.node.scale.x) * ease);
      ring.halo.scale.setScalar(0.8 * ring.node.scale.x * (0.6 + 0.4 * e));
      (ring.halo.material as THREE.SpriteMaterial).opacity = 0.85 * Math.min(1, e) * stagger;
    });

    const t = this.time;
    this.light.position.set(Math.cos(t * 0.35) * 4.5, 1.8 + Math.sin(t * 0.5) * 0.8, Math.sin(t * 0.35) * 4.5);
    this.inner.scale.setScalar(1 + Math.sin(t * 1.5) * 0.05);
    this.root.rotation.y = this.parallax.x * 0.12;

    this.renderer.render(this.scene, this.camera);

    // Adaptive resolution: a device that can't hold ~40fps at this pixel ratio drops to 1x.
    if (animate && !this.lowRes) {
      this.slowFrames = dt > 1 / 40 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
      if (this.slowFrames > 45) {
        this.lowRes = true;
        this.renderer.setPixelRatio(1);
        this.resize();
      }
    }

    if (animate || !settled) this.invalidate();
  };

  private pick(): OrbitKey | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const targets = this.rings.flatMap((r) => [r.node, r.hit]);
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    return (hit?.object.userData.key as OrbitKey | undefined) ?? null;
  }

  private onPointerMove = (e: PointerEvent) => {
    const r = this.container.getBoundingClientRect();
    const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
    const ny = -(((e.clientY - r.top) / r.height) * 2 - 1);
    this.pointer.set(nx, ny);
    this.target = { x: nx, y: ny };
    const key = this.pick();
    if (key !== this.hovered) {
      this.hovered = key;
      this.container.style.cursor = key ? 'pointer' : '';
      this.opts.onHover(key);
    }
    this.invalidate();
  };

  private onPointerLeave = () => {
    this.target = { x: 0, y: 0 };
    this.pointer.set(10, 10);
    if (this.hovered) {
      this.hovered = null;
      this.container.style.cursor = '';
      this.opts.onHover(null);
    }
    this.invalidate();
  };

  private onClick = () => {
    if (this.hovered) this.opts.onSelect(this.hovered);
  };

  private onVisibility = () => {
    if (!document.hidden) this.invalidate();
  };

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.opts.onContextLost();
  };
}
