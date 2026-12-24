// 3D Renderer v3 — Three.js scene, bloom, enhanced visuals

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SimulationState, Entity } from './simulation';

/** A round stain on the ground. */
interface Splat { x: number; y: number; z: number; size: number; color: THREE.Color; opacity: number }

/** How one instance looks. Anything left out keeps the material's own value. */
interface Look {
  color?: THREE.ColorRepresentation;
  opacity?: number;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  roughness?: number;
  metalness?: number;
}

/**
 * Three.js only varies position and colour per instance. This also lets each
 * instance have its own glow, opacity, roughness and metalness.
 */
function patchInstanceShader(shader: { vertexShader: string; fragmentShader: string }): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute vec4 instanceGlow;
      attribute vec2 instanceSurface;
      varying vec4 vInstanceGlow;
      varying vec2 vInstanceSurface;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vInstanceGlow = instanceGlow;
      vInstanceSurface = instanceSurface;`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      varying vec4 vInstanceGlow;
      varying vec2 vInstanceSurface;`)
    .replace('vec4( diffuse, opacity )', 'vec4( diffuse, vInstanceGlow.a )')
    .replace('totalEmissiveRadiance = emissive;', 'totalEmissiveRadiance = vInstanceGlow.rgb;')
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vInstanceSurface.x;')
    .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vInstanceSurface.y;');
}

type BatchMaterial = THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;

/** Many copies of one shape, drawn in a single draw call. */
class Batch {
  readonly mesh: THREE.InstancedMesh<THREE.BufferGeometry, BatchMaterial>;
  private capacity = 0;
  private glow!: THREE.InstancedBufferAttribute;
  private surface!: THREE.InstancedBufferAttribute;
  private readonly baseColor: THREE.Color;
  private readonly tmp = new THREE.Color();

  constructor(private scene: THREE.Scene, geometry: THREE.BufferGeometry, material: BatchMaterial) {
    this.baseColor = material.color.clone();
    material.color.set(0xffffff); // colour comes from each instance
    material.onBeforeCompile = patchInstanceShader;
    this.mesh = new THREE.InstancedMesh(geometry, material, 0);
    this.mesh.frustumCulled = false; // instances move and cover the whole city
    this.grow(16);
    this.clear();
    scene.add(this.mesh);
  }

  private grow(capacity: number): void {
    const resize = (old: THREE.BufferAttribute | null | undefined, size: number) => {
      const array = new Float32Array(capacity * size);
      if (old) array.set(old.array);
      return new THREE.InstancedBufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage);
    };
    // Free the old GPU buffers before replacing them
    this.mesh.dispose();
    this.mesh.geometry.dispose();
    this.mesh.instanceMatrix = resize(this.mesh.instanceMatrix, 16);
    this.mesh.instanceColor = resize(this.mesh.instanceColor, 3);
    this.glow = resize(this.glow, 4);
    this.surface = resize(this.surface, 2);
    this.mesh.geometry.setAttribute('instanceGlow', this.glow);
    this.mesh.geometry.setAttribute('instanceSurface', this.surface);
    this.capacity = capacity;
  }

  clear(): void {
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  /** Add an instance and return its index. */
  add(matrix: THREE.Matrix4, look: Look = {}): number {
    const i = this.mesh.count;
    if (i === this.capacity) this.grow(this.capacity * 2);
    this.mesh.count++;
    this.mesh.visible = true;
    this.set(i, matrix, look);
    return i;
  }

  set(i: number, matrix: THREE.Matrix4, look: Look = {}): void {
    this.mesh.setMatrixAt(i, matrix);
    this.mesh.setColorAt(i, look.color === undefined ? this.baseColor : this.tmp.set(look.color));
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;

    const mat = this.mesh.material;
    if (mat instanceof THREE.MeshStandardMaterial) {
      this.setGlow(i, look.emissive ?? mat.emissive, look.emissiveIntensity ?? mat.emissiveIntensity, look.opacity ?? mat.opacity);
      this.surface.setXY(i, look.roughness ?? mat.roughness, look.metalness ?? mat.metalness);
      this.surface.needsUpdate = true;
    } else {
      this.setGlow(i, 0x000000, 0, look.opacity ?? mat.opacity);
    }
  }

  setGlow(i: number, emissive: THREE.ColorRepresentation, intensity: number, opacity: number): void {
    const c = this.tmp.set(emissive).multiplyScalar(intensity);
    this.glow.setXYZW(i, c.r, c.g, c.b, opacity);
    this.glow.needsUpdate = true;
  }

  hide(i: number): void {
    this.mesh.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.map?.dispose();
    this.mesh.material.dispose();
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const placeMatrix = new THREE.Matrix4();
const placePos = new THREE.Vector3();
const placeRot = new THREE.Quaternion();
const placeScale = new THREE.Vector3();

/** Position, size and turn for one instance. The result is reused by the next call. */
function place(x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, turn = 0): THREE.Matrix4 {
  return placeMatrix.compose(placePos.set(x, y, z), placeRot.setFromAxisAngle(UP, turn), placeScale.set(sx, sy, sz));
}

/** Lay a flat shape on the ground, facing up. */
function flat<T extends THREE.BufferGeometry>(geometry: T): T {
  return geometry.rotateX(-Math.PI / 2);
}

/** A flat quad with its own colour and opacity, for merging several into one shape. */
function tintedQuad(w: number, h: number, y: number, color: number, opacity: number): THREE.BufferGeometry {
  const geom = new THREE.PlaneGeometry(w, h).translate(0, y, 0);
  const c = new THREE.Color(color);
  const rgba = Array.from({ length: geom.attributes.position.count }, () => [c.r, c.g, c.b, opacity]).flat();
  return geom.setAttribute('color', new THREE.Float32BufferAttribute(rgba, 4));
}

/** Zombies swell and shrink slightly. */
function zombieSize(e: Entity, time: number): number {
  return 1 + Math.sin(time * 1.5 + e.id) * 0.04;
}

/** Round badge with a symbol, shown above an entity's head. */
function badgeTexture(symbol: string, background: string, color: string, fontSize: number, y = 34): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = background;
  ctx.beginPath();
  ctx.arc(32, 32, 28, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.font = `bold ${fontSize}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(symbol, 32, y);
  return new THREE.CanvasTexture(canvas);
}

const WINDOW_GLOW = new THREE.Color(0xffcc66); // warm yellow-orange

// Draw order for see-through things. Anything not listed is on the ground and goes first.
const ORDER_WINDOW_FRAME = 1;
const ORDER_WINDOW_PANE = 2;
const ORDER_AIR = 3;     // particles, tracers, night overlay
const ORDER_LABEL = 4;   // badges and occupant counts, always on top

export class Renderer3D {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  composer: EffectComposer;
  container: HTMLElement;

  // Entities drawn last frame, used for clicks and to notice zombie deaths
  private shownEntities: Map<number, { type: Entity['type']; x: number; z: number }> = new Map();

  // City — rebuilt on every reset
  private cityBatches: Batch[] = [];
  private cityLines: THREE.LineSegments[] = [];
  private buildingBodies: Batch | null = null;
  private buildingRoofs: Batch | null = null;
  private windowFrames: Batch | null = null;
  private windowPanes: Batch | null = null;
  // Index is the window's instance in both window batches
  private windows: { index: number; baseEmissive: number; x: number; z: number; buildingId: number }[] = [];
  private specialBuildingLights: THREE.Mesh[] = [];

  // Roof occupant indicators: dots directly on building roof, plus a count above
  private occupantDots: Batch;
  private occupantLabels: Map<number, THREE.Sprite> = new Map();
  private occupantLabelTextures: Map<number, THREE.CanvasTexture> = new Map();

  private ambient: THREE.AmbientLight;
  private directional: THREE.DirectionalLight;
  private hemisphere: THREE.HemisphereLight;

  // Particles
  private particles: THREE.Points;
  private particleGeom: THREE.BufferGeometry;
  private particlePositions: Float32Array;
  private particleColors: Float32Array;
  private particleSizes: Float32Array;
  private particleData: { vx: number; vz: number; life: number; maxLife: number; r: number; g: number; b: number }[] = [];
  private particleIdx = 0;


  // Sky / atmosphere
  private sky: THREE.Mesh;
  private moon: THREE.Mesh;

  // Ground
  private ground: THREE.Mesh;
  private nightOverlay: THREE.Mesh;
  private gridHelper: THREE.GridHelper;

  // Shoot tracer lines with per-tracer fade metadata
  private tracers: THREE.Line[] = [];

  // Blood decals and corpse blood pools share one batch
  private bloodBatch: Batch;
  private bloodDecals: Splat[] = [];
  private decalCount = 0;
  private corpses: (Splat & { timeLeft: number })[] = [];

  // No screen shake (removed for performance)

  // Entities, one batch per type
  private entityBatches: Record<Entity['type'], Batch>;
  // Badges above heads, one batch per symbol
  private badges: Record<'skull' | 'starving' | 'hero' | 'alpha' | 'noAmmo', Batch>;

  // Alert ring visual effects (expanding green ring pulses)
  private alertRings: { mesh: THREE.Mesh; maxRadius: number; life: number; maxLife: number }[] = [];
  // Ring geometry and material cache
  private ringGeom: THREE.RingGeometry;
  private ringMat: THREE.MeshBasicMaterial;

  // Deployment drop effects
  private deployDrops: { mesh: THREE.Mesh; targetY: number; speed: number; life: number }[] = [];

  // Supply crate meshes
  private supplyCrateMeshes: THREE.Object3D[] = [];
  private supplyCrateGlows: THREE.Mesh[] = [];

  // Track last processed event index to avoid re-processing tracers
  private lastProcessedEvents = 0;

  // Horde surge shockwaves (expanding red rings)
  private hordeSurges: { mesh: THREE.Mesh; maxRadius: number; life: number; maxLife: number }[] = [];
  private hordeSurgeGeom: THREE.RingGeometry;
  private hordeSurgeMat: THREE.MeshBasicMaterial;

  // Building fire positions that continuously emit particles
  private buildingFires: { x: number; z: number; buildingId: number; timeLeft: number }[] = [];

  // Helicopter flyover
  private helicopterGroup: THREE.Group | null = null;
  private helicopterActive = false;
  private helicopterSx = 0; private helicopterSz = 0;
  private helicopterEx = 0; private helicopterEz = 0;
  private helicopterX = 0; private helicopterZ = 0;
  private helicopterProgress = 0;
  private helicopterTimer = 40 + Math.random() * 30;
  private helicopterFlightTime = 0;
  private helicopterStartRealTime = 0;
  // Helicopter shadow
  private helicopterShadow: THREE.Mesh | null = null;
  // Helicopter particle trail
  private helicopterTrailActive = false;

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 2.0;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    // Reduced fog density so city stays visible when zoomed out
    this.scene.fog = new THREE.FogExp2(0x0a0a1a, 0.008);

    // Camera
    this.camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 1, 250);
    this.camera.position.set(38, 30, 38);
    this.camera.lookAt(0, 0, 0);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.rotateSpeed = 0.5;
    this.controls.keyPanSpeed = 10;
    this.controls.maxPolarAngle = Math.PI / 2.15;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 150;
    this.controls.target.set(0, 0, 0);

    // ─── Composer with Bloom ───
    this.composer = new EffectComposer(this.renderer);
    const renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(renderPass);

    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(container.clientWidth, container.clientHeight),
      0.6,   // strength — slightly increased for entity glow
      0.3,   // radius — crispier glow
      0.04   // threshold — lower to catch more glow
    );
    this.composer.addPass(bloomPass);

    // ─── Lights ───
    this.hemisphere = new THREE.HemisphereLight(0x87CEEB, 0x3a2a1a, 0.8);
    this.scene.add(this.hemisphere);

    this.ambient = new THREE.AmbientLight(0x404060, 0.8);
    this.scene.add(this.ambient);

    // ─── Fill light from below for drama ───
    const fillLight = new THREE.DirectionalLight(0x446688, 0.4);
    fillLight.position.set(-20, 10, -30);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x8866aa, 0.3);
    rimLight.position.set(-20, 5, 30);
    this.scene.add(rimLight);

    this.directional = new THREE.DirectionalLight(0xffeedd, 1.5);
    this.directional.position.set(30, 50, 20);
    this.directional.castShadow = true;
    this.directional.shadow.mapSize.set(2048, 2048);
    this.directional.shadow.camera.near = 0.5;
    this.directional.shadow.camera.far = 150;
    this.directional.shadow.camera.left = -50;
    this.directional.shadow.camera.right = 50;
    this.directional.shadow.camera.top = 50;
    this.directional.shadow.camera.bottom = -50;
    this.scene.add(this.directional);

    // ─── Sky dome ───
    const skyGeom = new THREE.SphereGeometry(120, 24, 24);
    const skyMat = new THREE.MeshBasicMaterial({
      color: 0x0a0a2a,
      side: THREE.BackSide,
    });
    this.sky = new THREE.Mesh(skyGeom, skyMat);
    this.scene.add(this.sky);

    // ─── Moon ───
    const moonGeom = new THREE.CircleGeometry(1.5, 16);
    const moonMat = new THREE.MeshBasicMaterial({
      color: 0xeeeedd,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
    });
    this.moon = new THREE.Mesh(moonGeom, moonMat);
    this.moon.position.set(25, 65, -20);
    this.scene.add(this.moon);

    // Moon glow ring
    const glowRingGeom = new THREE.RingGeometry(1.6, 2.8, 24);
    const glowRingMat = new THREE.MeshBasicMaterial({
      color: 0xaaccff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
    });
    const glowRing = new THREE.Mesh(glowRingGeom, glowRingMat);
    glowRing.position.copy(this.moon.position);
    glowRing.lookAt(0, 0, 0);
    this.moon.add(glowRing);

    // ─── Ground with higher resolution and subtle vertex color variation ───
    const groundGeom = new THREE.PlaneGeometry(70, 70, 15, 15);
    // Add subtle random tint per vertex for ground texture variation
    const posAttr = groundGeom.attributes.position;
    const colors = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i++) {
      const variation = 0.85 + Math.random() * 0.3;
      colors[i * 3] = 0.1 * variation;
      colors[i * 3 + 1] = 0.16 * variation;
      colors[i * 3 + 2] = 0.1 * variation;
    }
    groundGeom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x1a2a1a,
      roughness: 0.9,
      metalness: 0.0,
      vertexColors: true,
    });
    this.ground = new THREE.Mesh(groundGeom, groundMat);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.1;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);

    // ─── Grid helper ───
    this.gridHelper = new THREE.GridHelper(70, 30, 0x2a4a2a, 0x1a2a1a);
    this.gridHelper.position.y = 0.01;
    this.gridHelper.material.transparent = true;
    this.gridHelper.material.opacity = 0.15;
    this.scene.add(this.gridHelper);

    // ─── Subtle ground grid texture overlay ───
    const gridCanvas = document.createElement('canvas');
    gridCanvas.width = 256;
    gridCanvas.height = 256;
    const gctx = gridCanvas.getContext('2d')!;
    gctx.fillStyle = 'rgba(0,0,0,0)';
    gctx.fillRect(0, 0, 256, 256);
    gctx.strokeStyle = 'rgba(60,100,60,0.15)';
    gctx.lineWidth = 1;
    const gridStep = 16;
    for (let i = 0; i <= 256; i += gridStep) {
      gctx.beginPath(); gctx.moveTo(i, 0); gctx.lineTo(i, 256); gctx.stroke();
      gctx.beginPath(); gctx.moveTo(0, i); gctx.lineTo(256, i); gctx.stroke();
    }
    const gridTex = new THREE.CanvasTexture(gridCanvas);
    gridTex.wrapS = gridTex.wrapT = THREE.RepeatWrapping;
    gridTex.repeat.set(4, 4);
    const gridOverlayMat = new THREE.MeshBasicMaterial({
      map: gridTex,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const gridOverlay = new THREE.Mesh(new THREE.PlaneGeometry(70, 70), gridOverlayMat);
    gridOverlay.rotation.x = -Math.PI / 2;
    gridOverlay.position.y = 0.015;
    this.scene.add(gridOverlay);

    // ─── Night overlay ───
    const overlayGeom = new THREE.PlaneGeometry(140, 140);
    const overlayMat = new THREE.MeshBasicMaterial({
      color: 0x000018,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.nightOverlay = new THREE.Mesh(overlayGeom, overlayMat);
    this.nightOverlay.position.y = 12;
    this.nightOverlay.rotation.x = -Math.PI / 2;
    this.nightOverlay.renderOrder = ORDER_AIR;
    this.scene.add(this.nightOverlay);

    // ─── Entities (low-poly colored spheres) ───
    const entityBatch = (geometry: THREE.BufferGeometry, roughness: number, metalness: number) => {
      const batch = new Batch(this.scene, geometry, new THREE.MeshStandardMaterial({ roughness, metalness }));
      batch.mesh.castShadow = true;
      return batch;
    };
    this.entityBatches = {
      civilian: entityBatch(new THREE.SphereGeometry(0.2, 12, 8).translate(0, 0.2, 0), 0.3, 0.1),
      zombie: entityBatch(new THREE.SphereGeometry(0.22, 10, 8).translate(0, 0.22, 0), 0.3, 0.1),
      military: entityBatch(new THREE.SphereGeometry(0.23, 10, 8).translate(0, 0.23, 0), 0.4, 0.2),
    };

    // ─── Badges above entities ───
    const badgeBatch = (map: THREE.Texture) => {
      const batch = new Batch(this.scene, new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ map, transparent: true, depthTest: false }));
      batch.mesh.renderOrder = ORDER_LABEL;
      return batch;
    };
    this.badges = {
      skull: badgeBatch(badgeTexture('☠', '#aa00ff', '#ffffff', 28)),
      starving: badgeBatch(badgeTexture('!', '#ff0000', '#ffffff', 24, 33)),
      hero: badgeBatch(badgeTexture('★', '#ffd700', '#000000', 30)),
      alpha: badgeBatch(badgeTexture('👑', '#cc0000', '#ffffff', 28)),
      noAmmo: badgeBatch(badgeTexture('⚠', '#ffcc00', '#000000', 26)),
    };

    this.occupantDots = new Batch(this.scene, flat(new THREE.PlaneGeometry(1.0, 1.0)), new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    }));
    this.bloodBatch = new Batch(this.scene, flat(new THREE.CircleGeometry(1, 16)), new THREE.MeshBasicMaterial({
      transparent: true,
      depthWrite: false,
    }));

    // ─── Alert ring geometry ───
    this.ringGeom = new THREE.RingGeometry(0.02, 0.08, 24);
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0x33ff33,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    // ─── Horde surge shockwave geometry ───
    this.hordeSurgeGeom = new THREE.RingGeometry(0.05, 0.18, 32);
    this.hordeSurgeMat = new THREE.MeshBasicMaterial({
      color: 0xff0000,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    // ─── Particle system (effects) ───
    this.particleGeom = new THREE.BufferGeometry();
    const PARTICLE_COUNT = 2000;
    this.particlePositions = new Float32Array(PARTICLE_COUNT * 3);
    this.particleColors = new Float32Array(PARTICLE_COUNT * 3);
    this.particleSizes = new Float32Array(PARTICLE_COUNT);
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      this.particlePositions[i * 3] = 0;
      this.particlePositions[i * 3 + 1] = -10;
      this.particlePositions[i * 3 + 2] = 0;
      this.particleSizes[i] = 0;
      this.particleData.push({ vx: 0, vz: 0, life: 0, maxLife: 0, r: 1, g: 1, b: 1 });
    }
    this.particleGeom.setAttribute('position', new THREE.BufferAttribute(this.particlePositions, 3));
    this.particleGeom.setAttribute('color', new THREE.BufferAttribute(this.particleColors, 3));
    this.particleGeom.setAttribute('size', new THREE.BufferAttribute(this.particleSizes, 1));

    const particleMat = new THREE.PointsMaterial({
      size: 0.3,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      vertexColors: true,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.particles = new THREE.Points(this.particleGeom, particleMat);
    this.particles.renderOrder = ORDER_AIR;
    this.scene.add(this.particles);



    // Resize
    window.addEventListener('resize', () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      this.composer.setSize(w, h);
    });
  }

  buildCity(state: SimulationState): void {
    this.clearMeshes();

    const cityBatch = (geometry: THREE.BufferGeometry, material: BatchMaterial, shadows: { cast?: boolean; receive?: boolean } = {}) => {
      const batch = new Batch(this.scene, geometry, material);
      batch.mesh.castShadow = !!shadows.cast;
      batch.mesh.receiveShadow = !!shadows.receive;
      this.cityBatches.push(batch);
      return batch;
    };
    const cityLines = (points: THREE.Vector3[], material: THREE.LineBasicMaterial) => {
      const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), material);
      this.scene.add(lines);
      this.cityLines.push(lines);
    };

    const roads = cityBatch(flat(new THREE.PlaneGeometry(1, 1)),
      new THREE.MeshStandardMaterial({ color: 0x2a2a3a, roughness: 0.85, metalness: 0.3 }), { receive: true });
    const dashes: THREE.Vector3[] = [];
    const curbs: THREE.Vector3[] = [];
    for (const r of state.map.roads) {
      roads.add(place(r.x, 0.01, r.z, r.w * 0.95, 1, r.d * 0.95));
      if (r.w <= 2.8 && r.d <= 2.8) continue;

      // Points along the road, `across` units from its center line
      const isHorizontal = r.w > r.d;
      const point = (along: number, across: number, y: number) => isHorizontal
        ? new THREE.Vector3(r.x + along, y, r.z + across)
        : new THREE.Vector3(r.x + across, y, r.z + along);
      const len = isHorizontal ? r.w : r.d;

      // Center markings
      const segments = Math.floor(len / 0.5);
      for (let s = 0; s < segments; s += 2) {
        const start = -len / 2 + s * 0.5;
        dashes.push(point(start, 0, 0.03), point(start + 0.3, 0, 0.03));
      }
      // Curbs — thin white lines along both road edges
      for (const across of [-0.4, 0.4]) {
        curbs.push(point(-len / 2, across, 0.025), point(len / 2, across, 0.025));
      }
    }
    cityLines(dashes, new THREE.LineBasicMaterial({ color: 0xffffee, transparent: true, opacity: 0.4 }));
    cityLines(curbs, new THREE.LineBasicMaterial({ color: 0xdddddd, transparent: true, opacity: 0.15 }));

    // Crosswalk markings at intersections (where two major roads cross)
    const crosswalks = cityBatch(flat(new THREE.PlaneGeometry(0.08, 0.35)), new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.15,
      depthWrite: false,
    }));
    // Find intersection points (roads crossing each other)
    for (let i = 0; i < state.map.roads.length; i++) {
      for (let j = i + 1; j < state.map.roads.length; j++) {
        const a = state.map.roads[i];
        const b = state.map.roads[j];
        // Check if they cross (one horizontal, one vertical)
        const aHoriz = a.w > a.d;
        const bHoriz = b.w > b.d;
        if (aHoriz === bHoriz) continue;
        // Check proximity
        const dx = Math.abs(a.x - b.x);
        const dz = Math.abs(a.z - b.z);
        if (dx < 1.5 && dz < 1.5) {
          // Add crosswalk stripes at this intersection
          const at = aHoriz ? a : b;
          for (let s = 0; s < 5; s++) crosswalks.add(place(at.x + (s - 2) * 0.2, 0.04, at.z));
        }
      }
    }

    // Parks
    const parks = cityBatch(flat(new THREE.CircleGeometry(1, 12)),
      new THREE.MeshStandardMaterial({ color: 0x2d5a27, roughness: 1.0 }), { receive: true });
    const trunks = cityBatch(new THREE.CylinderGeometry(0.06, 0.12, 1, 6),
      new THREE.MeshStandardMaterial({ color: 0x4a3520, roughness: 1 }), { cast: true });
    const crowns = cityBatch(new THREE.ConeGeometry(1, 1, 8),
      new THREE.MeshStandardMaterial({ color: 0x2d6a2e, roughness: 0.8 }), { cast: true });
    const bushes = cityBatch(new THREE.SphereGeometry(1, 6, 5),
      new THREE.MeshStandardMaterial({ color: 0x3a8a3b, roughness: 1.0 }), { cast: true });
    for (const p of state.map.parks) {
      parks.add(place(p.x, 0.02, p.z, p.r * 0.8, 1, p.r * 0.8));
      for (let i = 0; i < 3; i++) {
        const tx = p.x + (Math.random() - 0.5) * p.r * 1.5;
        const tz = p.z + (Math.random() - 0.5) * p.r * 1.5;
        trunks.add(place(tx, 0.25, tz, 1, 0.5 + Math.random() * 0.4, 1));

        const crownH = 0.4 + Math.random() * 0.3;
        const crownR = 0.2 + Math.random() * 0.15;
        crowns.add(place(tx, 0.55 + Math.random() * 0.3, tz, crownR, crownH, crownR));
      }
      // Small green bush dots scattered in park
      for (let bi = 0; bi < 8; bi++) {
        const bx = p.x + (Math.random() - 0.5) * p.r * 1.3;
        const bz = p.z + (Math.random() - 0.5) * p.r * 1.3;
        const bushR = 0.06 + Math.random() * 0.08;
        bushes.add(place(bx, 0.06, bz, bushR, bushR, bushR));
      }
    }

    // Buildings
    const bodies = this.buildingBodies = cityBatch(new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial(), { cast: true, receive: true });
    const roofs = this.buildingRoofs = cityBatch(flat(new THREE.PlaneGeometry(1, 1)),
      new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0.1 }));
    // Ground-contact shadow at building base for ambient occlusion
    const contactShadows = cityBatch(flat(new THREE.PlaneGeometry(1, 1)), new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
    }));

    // Windows with glow — casement pairs with sill, warm night glow.
    // Each instance is one whole window: dark sill and frame behind, two panes in front.
    const winW = 0.14;
    const winH = 0.2;
    const gap = 0.02;
    const frames = this.windowFrames = cityBatch(mergeGeometries([
      tintedQuad(winW * 2 + gap + 0.08, 0.03, -winH / 2 - 0.02, 0x4a4a5a, 0.3),
      tintedQuad(winW * 2 + gap + 0.04, winH + 0.04, 0, 0x3a3a4a, 0.4),
    ]), new THREE.MeshBasicMaterial({ transparent: true, vertexColors: true }));
    frames.mesh.renderOrder = ORDER_WINDOW_FRAME;
    const panes = this.windowPanes = cityBatch(mergeGeometries([-1, 1].map(side =>
      new THREE.PlaneGeometry(winW, winH).translate(side * (winW + gap) / 2, 0, 0.001)
    )), new THREE.MeshStandardMaterial({
      color: 0x88aaff,
      emissive: WINDOW_GLOW,
      emissiveIntensity: 0.1,
      transparent: true,
      opacity: 0.25,
    }));
    panes.mesh.renderOrder = ORDER_WINDOW_PANE;

    for (const b of state.buildings) {
      const col = new THREE.Color(b.color);
      // Subtle color variation per building of same type (±10%)
      const variation = 0.9 + Math.random() * 0.2;
      col.r = Math.min(1, col.r * variation);
      col.g = Math.min(1, col.g * variation);
      col.b = Math.min(1, col.b * variation);
      const roughnessVar = 0.5 + Math.random() * 0.5;
      const isPolice = b.type === 'police';
      bodies.add(place(b.x, b.h / 2, b.z, b.w, b.h, b.d), {
        color: col,
        roughness: roughnessVar,
        metalness: isPolice ? 0.4 : 0.1,
        emissive: 0x224466,
        emissiveIntensity: isPolice ? 0.15 : 0,
      });

      // Colored roof by building type (instead of icons)
      const roofColors: Record<string, number> = {
        shop: 0xffdd44,      // Yellow — food
        office: 0xff8844,    // Orange — food (low)
        house: 0xcccccc,     // Light gray — shelter
        warehouse: 0x666666, // Dark gray — ammo + food
        police: 0x2244aa,    // Blue — ammo (high)

      };
      const defaultColor = 0x888888;
      const roofCol = roofColors[b.type] || defaultColor;
      roofs.add(place(b.x, b.h + 0.05, b.z, b.w * 0.95, 1, b.d * 0.95), {
        color: roofCol,
        emissive: roofCol,
        emissiveIntensity: 0.05,
      });

      contactShadows.add(place(b.x, 0.01, b.z, b.w * 1.05, 1, b.d * 1.05));

      // Police station light bar — enhanced with brighter glow
      if (isPolice) {
        for (const [color, w, d] of [[0x0044ff, 0.5, 0.15], [0xff0000, 0.15, 0.5]]) {
          const lightBar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, d),
            new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.0 }));
          lightBar.position.set(b.x, b.h + 0.08, b.z);
          lightBar.userData.buildingId = b.id;
          this.scene.add(lightBar);
          this.specialBuildingLights.push(lightBar);
        }
      }

      if (b.type !== 'warehouse') {
        const winCountX = Math.max(2, Math.floor(b.w / 0.6));
        const winCountZ = Math.max(2, Math.floor(b.d / 0.6));
        const alongX = (i: number) => b.x - b.w / 2 + (i + 0.5) * (b.w / winCountX);
        const alongZ = (i: number) => b.z - b.d / 2 + (i + 0.5) * (b.d / winCountZ);
        const addWindow = (x: number, y: number, z: number, turn: number) => {
          const index = frames.add(place(x, y, z, 1, 1, 1, turn));
          panes.add(placeMatrix);
          this.windows.push({ index, baseEmissive: 0.1 + Math.random() * 0.3, x: b.x, z: b.z, buildingId: b.id });
        };
        for (let wy = 0.4; wy < b.h - 0.2; wy += 0.6) {
          for (let i = 0; i < winCountX; i++) addWindow(alongX(i), wy, b.z + b.d / 2 + 0.02, 0);             // front (+Z)
          for (let i = 0; i < winCountX; i++) addWindow(alongX(i), wy, b.z - b.d / 2 - 0.02, Math.PI);       // back (-Z)
          for (let i = 0; i < winCountZ; i++) addWindow(b.x - b.w / 2 - 0.02, wy, alongZ(i), -Math.PI / 2);  // left (-X)
          for (let i = 0; i < winCountZ; i++) addWindow(b.x + b.w / 2 + 0.02, wy, alongZ(i), Math.PI / 2);   // right (+X)
        }
      }

      if (b.destroyed) this.collapseBuilding(state, b.id);
    }

    // Debris dots scattered on ground near buildings
    const debris = cityBatch(flat(new THREE.CircleGeometry(1, 6)), new THREE.MeshBasicMaterial({
      color: 0x3a3a3a,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    }));
    for (const b of state.buildings) {
      const debrisCount = 3 + Math.floor(Math.random() * 5);
      for (let di = 0; di < debrisCount; di++) {
        const angle = Math.random() * Math.PI * 2;
        const dist = (Math.random() * 0.8 + 0.1);
        const dx = Math.cos(angle) * (b.w / 2 + dist);
        const dz = Math.sin(angle) * (b.d / 2 + dist);
        const r = 0.03 + Math.random() * 0.05;
        debris.add(place(b.x + dx, 0.03, b.z + dz, r, 1, r));
      }
    }

    // Border walls
    const walls = cityBatch(new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: 0x2a2a3a, roughness: 0.9, metalness: 0.3 }), { receive: true });
    const hw = state.map.width / 2;
    const hd = state.map.depth / 2;
    const addWall = (x: number, z: number, w: number, d: number, h: number) => {
      walls.add(place(x, h / 2, z, w, h, d));
    };
    addWall(0, -hd, state.map.width, 0.5, 0.8);
    addWall(0, hd, state.map.width, 0.5, 0.8);
    addWall(-hw, 0, 0.5, state.map.depth, 0.8);
    addWall(hw, 0, 0.5, state.map.depth, 0.8);
  }

  /** Turn a building into a low grey rubble pile. */
  private collapseBuilding(state: SimulationState, buildingId: number): void {
    const i = state.buildings.findIndex(b => b.id === buildingId);
    if (i < 0) return;
    const b = state.buildings[i];
    this.buildingBodies!.set(i, place(b.x, 0.15, b.z, b.w * 0.8, 0.3, b.d * 0.8), {
      color: 0x555555,
      roughness: 1.0,
      metalness: 0.0,
      emissiveIntensity: 0,
    });
    this.buildingRoofs!.hide(i);
    for (const light of this.specialBuildingLights) {
      if (light.userData.buildingId === buildingId) light.visible = false;
    }
    this.windows = this.windows.filter(w => {
      if (w.buildingId !== buildingId) return true;
      this.windowFrames!.hide(w.index);
      this.windowPanes!.hide(w.index);
      return false;
    });
  }

  private clearMeshes(): void {
    for (const batch of this.cityBatches) batch.dispose();
    this.cityBatches = [];
    this.buildingBodies = this.buildingRoofs = this.windowFrames = this.windowPanes = null;
    this.windows = [];

    for (const m of [...this.cityLines, ...this.specialBuildingLights]) {
      this.scene.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.cityLines = [];
    this.specialBuildingLights = [];

    for (const t of this.tracers) {
      this.scene.remove(t);
      t.geometry.dispose();
      (t.material as THREE.Material).dispose();
    }
    this.tracers = [];

    // Clear occupant dots and labels
    this.occupantDots.clear();
    for (const label of this.occupantLabels.values()) this.removeLabel(label);
    this.occupantLabels.clear();
    for (const tex of this.occupantLabelTextures.values()) tex.dispose();
    this.occupantLabelTextures.clear();

    // Clear blood and corpses
    this.bloodBatch.clear();
    this.bloodDecals = [];
    this.corpses = [];
  }

  update(state: SimulationState, dt: number): void {
    const time = state.timeOfDay;
    const isNight = time > 0.65 || time < 0.08;

    // Smoother day/night transition using sinusoidal day factor
    // Maps timeOfDay (0-1) to a smooth 0-1-0 curve
    // Peak daylight at time=0.25, deepest night at time=0.75
    let dayFactor: number;
    // Use a smooth sine wave for lighting: peak at time 0.25, trough at 0.75
    const sunAngle2 = (time - 0.25) * Math.PI * 2;
    dayFactor = (Math.cos(sunAngle2) + 1) * 0.5; // 0 at night, 1 at noon
    dayFactor = Math.max(0.15, Math.min(1, dayFactor)); // Night is dim but visible

    // ─── Night overlay ───
    (this.nightOverlay.material as THREE.MeshBasicMaterial).opacity = (1 - dayFactor) * 0.15;

    // ─── Moon visibility ───
    this.moon.visible = isNight && dayFactor < 0.4;
    if (this.moon.visible) {
      (this.moon.material as THREE.MeshBasicMaterial).opacity = (1 - dayFactor) * 0.6;
      const moonChildren = this.moon.children;
      for (const child of moonChildren) {
        if (child instanceof THREE.Mesh) {
          (child.material as THREE.MeshBasicMaterial).opacity = (1 - dayFactor) * 0.15;
        }
      }
    }

    // ─── Sky color — smooth gradient using dayFactor ───
    // Day: blue (0x6a8aba), sunset: orange, night: deep blue-black
    const dayColor = new THREE.Color(0x6a8aba);
    const sunsetColor = new THREE.Color(0xd47a3a);
    const nightColor = new THREE.Color(0x05051a);
    
    let skyColor: THREE.Color;
    if (dayFactor > 0.6) {
      // Full day
      skyColor = dayColor;
    } else if (dayFactor > 0.3) {
      // Transition between day and sunset/sunrise
      const t = (dayFactor - 0.3) / 0.3;
      skyColor = sunsetColor.clone().lerp(dayColor, t);
    } else {
      // Transition between night and sunset
      const t = dayFactor / 0.3;
      skyColor = nightColor.clone().lerp(sunsetColor, t);
    }
    (this.sky.material as THREE.MeshBasicMaterial).color.lerp(skyColor, 0.03);

    // ─── Dynamic ambient based on camera height ───
    // When camera is high (zoomed out), boost ambient so city stays visible
    const camHeight = this.camera.position.length();
    const heightBoost = Math.max(0, (camHeight - 20) / 60); // 0 at 20 units, 1 at 80 units
    this.ambient.intensity = 0.5 + dayFactor * 0.4 + heightBoost * 0.5;

    // ─── Sun movement ───
    const sunAngle = time * Math.PI * 2;
    this.directional.position.set(Math.cos(sunAngle) * 50, 20 + Math.sin(sunAngle) * 25, Math.sin(sunAngle) * 40);
    this.directional.intensity = dayFactor * 2.0 + 0.1 + heightBoost * 0.4;

    // ─── Fog — dynamic: less fog when zoomed out, more at night ───
    // When camera is high, reduce fog so city is visible
    const fogBase = Math.max(0.004, 0.008 - heightBoost * 0.006);
    const fogNight = (1 - dayFactor) * 0.008;
    const fogChaos = state.stats.zombies > 100 ? 0.003 : 0;
    (this.scene.fog as THREE.FogExp2).density = fogBase + fogNight + fogChaos;

    // ─── Building window glow at night + occupancy ───
    // Track which civilians are inside which buildings for visual effect
    const buildingOccupants = new Map<number, number>();
    for (const e of state.entities) {
      if (e.type === 'civilian' && e.state !== 'dead' && e.buildingId !== null) {
        buildingOccupants.set(e.buildingId, (buildingOccupants.get(e.buildingId) || 0) + 1);
      }
    }

    for (const wg of this.windows) {
      const nightBrightness = (1 - dayFactor);
      // Occupancy bonus: buildings with occupants have brighter windows
      const occupantCount = buildingOccupants.get(wg.buildingId) || 0;
      const occBonus = occupantCount > 0 ? Math.min(0.8, occupantCount * 0.05) : 0;
      // Flicker with more chaos when occupied
      const flicker = Math.sin(state.totalTime * 3 + wg.x * 0.1 + wg.z * 0.1) * 0.1 +
        (occupantCount > 0 ? Math.sin(state.totalTime * 6 + wg.buildingId) * 0.15 : 0);
      const intensity = wg.baseEmissive * (0.2 + nightBrightness * 0.8 + occBonus) + Math.max(0, flicker);
      this.windowPanes!.setGlow(wg.index, WINDOW_GLOW, intensity, 0.2 + nightBrightness * 0.5 + occBonus * 0.3);
    }

    // ─── Building occupant count labels (roof counters) ───
    this.updateOccupantDots(buildingOccupants, state);

    // ─── Police lights flashing ───
    for (let i = 0; i < this.specialBuildingLights.length; i++) {
      const mat = this.specialBuildingLights[i].material as THREE.MeshStandardMaterial;
      const flash = Math.sin(state.totalTime * 4 + i * 2.5) > 0 ? 1 : 0.1;
      mat.emissiveIntensity = flash * 0.5 * (0.5 + (1 - dayFactor) * 0.5);
    }

    // ─── Update entities ───
    this.updateEntities(state, state.totalTime);

    // ─── Update particles ───
    this.updateParticles(dt);

    // ─── Handle shot events (only NEW events since last frame) ───
    const events = state.events;
    for (let i = this.lastProcessedEvents; i < events.length; i++) {
      const ev = events[i];
      if (ev.text.startsWith('SHOT:')) {
        const payload = ev.text.slice(5);
        const colonIdx = payload.indexOf(':');
        if (colonIdx > 0) {
          const hit = payload.slice(0, colonIdx) === 'HIT';
          const parts = payload.slice(colonIdx + 1).split(',').map(Number);
          if (parts.length === 4) {
            this.spawnTracer(parts[0], parts[1], parts[2], parts[3], hit);
          }
        }
      } else if (ev.text.startsWith('CORPSE:')) {
        const parts = ev.text.slice(7).split(',').map(Number);
        if (parts.length === 2) {
          this.createCorpse(parts[0], parts[1]);
        }
      } else if (ev.text.startsWith('ALERT_RING:')) {
        const parts = ev.text.slice(11).split(',').map(Number);
        if (parts.length === 3) {
          this.spawnAlertRing(parts[0], parts[1], parts[2]);
        }
      } else if (ev.text.startsWith('DEPLOY:')) {
        const parts = ev.text.slice(7).split(',').map(Number);
        if (parts.length === 3) {
          this.spawnDeployEffect(parts[0], parts[1], parts[2]);
        }
      } else if (ev.text.startsWith('BREACH_FIRE:')) {
        const parts = ev.text.slice(12).split(',').map(Number);
        if (parts.length === 2) {
          this.spawnBreachFire(parts[0], parts[1]);
        }
      } else if (ev.text.startsWith('HORDE_SURGE:')) {
        const parts = ev.text.slice(12).split(',').map(Number);
        if (parts.length === 3) {
          this.spawnHordeSurge(parts[0], parts[1], parts[2]);
        }
      } else if (ev.text.startsWith('FIRE_START:')) {
        const parts = ev.text.slice(11).split(',').map(Number);
        if (parts.length === 2) {
          // Check if this fire is already tracked
          const existing = this.buildingFires.find(f => Math.abs(f.x - parts[0]) < 0.1 && Math.abs(f.z - parts[1]) < 0.1);
          if (!existing) {
            this.buildingFires.push({ x: parts[0], z: parts[1], buildingId: this.buildingFires.length, timeLeft: 60 });
          }
        }
      } else if (ev.text.startsWith('FIRE_STOP:')) {
        const parts = ev.text.slice(10).split(',').map(Number);
        if (parts.length === 2) {
          this.buildingFires = this.buildingFires.filter(f => !(Math.abs(f.x - parts[0]) < 0.1 && Math.abs(f.z - parts[1]) < 0.1));
        }
      } else if (ev.text.startsWith('HELICOPTER:')) {
        const parts = ev.text.slice(11).split(',').map(Number);
        if (parts.length === 4) {
          this.startHelicopterFlyover(parts[0], parts[1], parts[2], parts[3]);
        }
      } else if (ev.text.startsWith('BUILDING_DESTROYED:')) {
        const bId = parseInt(ev.text.slice(18), 10);
        const b = state.buildings.find(bd => bd.id === bId);
        if (b) {
          this.collapseBuilding(state, bId);
          // Debris cleanup at position
          this.spawnParticleBurst(b.x, b.z, 0x888888, 15);
          this.spawnParticleBurst(b.x, b.z, 0x555555, 10);
        }
      }
    }
    this.lastProcessedEvents = events.length;

    // ─── Helicopter trail particles ───
    if (this.helicopterActive) {
      this.updateHelicopterVisual(dt);
    }

    // ─── Continuous building fire particles ───
    for (const fire of this.buildingFires) {
      fire.timeLeft -= dt;
      if (fire.timeLeft > 0) {
        // Continuous fire/smoke particles
        this.spawnParticleBurst(fire.x, fire.z, 0xff4400, 2);
        this.spawnParticleBurst(fire.x, fire.z, 0x888800, 1);
        this.spawnParticleBurst(fire.x + (Math.random() - 0.5) * 2, fire.z + (Math.random() - 0.5) * 2, 0x333333, 1);
      }
    }

    // ─── Update supply crates ───
    this.updateSupplyCrates(state);

    // ─── Update alert rings ───
    this.updateAlertRings(dt);

    // ─── Update horde surges ───
    this.updateHordeSurges(dt);

    // ─── Update tracers ───
    this.updateTracers(dt);

    // ─── Update blood and corpses ───
    this.updateBlood(dt);

    // ─── Controls ───
    this.controls.update();

    // ─── Badges face the camera, so they follow the controls ───
    this.updateBadges(state, state.totalTime);

    // ─── Render via composer ───
    this.composer.render();
  }

  private updateOccupantDots(buildingOccupants: Map<number, number>, state: SimulationState): void {
    this.occupantDots.clear();
    for (const b of state.buildings) {
      const count = buildingOccupants.get(b.id) || 0;
      let label = this.occupantLabels.get(b.id);
      if (count === 0) {
        if (label) {
          this.removeLabel(label);
          this.occupantLabels.delete(b.id);
        }
        continue;
      }

      // Up to 9 dots in a 3x3 grid
      const spacing = 0.5;
      for (let i = 0; i < Math.min(count, 9); i++) {
        const col = i % 3;
        const row = Math.floor(i / 3);
        this.occupantDots.add(place(b.x + (col - 1) * spacing, b.h + 0.1, b.z + (row - 1) * spacing));
      }

      // Count label above the building
      if (!label) {
        label = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false }));
        label.scale.set(1.5, 0.75, 1);
        label.renderOrder = ORDER_LABEL;
        this.scene.add(label);
        this.occupantLabels.set(b.id, label);
      }
      label.position.set(b.x, b.h + 1.5, b.z);
      label.material.map = this.occupantLabelTexture(count);
    }
  }

  /** Labels showing the same number share a texture. */
  private occupantLabelTexture(count: number): THREE.CanvasTexture {
    let tex = this.occupantLabelTextures.get(count);
    if (!tex) {
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 64;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(0, 0, 128, 64);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 32px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${count}`, 64, 34);
      tex = new THREE.CanvasTexture(canvas);
      this.occupantLabelTextures.set(count, tex);
    }
    return tex;
  }

  private removeLabel(label: THREE.Sprite): void {
    this.scene.remove(label);
    label.material.dispose();
  }

  private updateEntities(state: SimulationState, time: number): void {
    const previous = this.shownEntities;
    this.shownEntities = new Map();
    for (const batch of Object.values(this.entityBatches)) batch.clear();

    for (const e of state.entities) {
      if (e.state === 'dead') continue;
      let { x, z } = e;
      let size = 1;
      const look: Look = { color: e.color };

      if (e.type === 'zombie') {
        // ─── Zombie pulsing green glow ───
        look.emissive = 0x44ff44;
        look.emissiveIntensity = 0.5 + Math.sin(time * 2.5 + e.id * 0.7) * 0.4;
        size = zombieSize(e, time);
      } else if (e.type === 'military') {
        // Red emissive for military
        look.emissive = 0xff3333;
        look.emissiveIntensity = 0.2;
        // Aiming: bright yellow pulse
        if (e.isAiming) {
          look.emissive = 0xffaa00;
          look.emissiveIntensity = 0.5 + Math.sin(time * 8 + e.id * 2) * 0.4;
        }
      } else {
        // ─── Starving civilian shake/vibration ───
        if (e.state === 'starving') {
          const shakeIntensity = 0.03;
          x += Math.sin(time * 15 + e.id * 7) * shakeIntensity;
          z += Math.cos(time * 13 + e.id * 11) * shakeIntensity;
        }
        look.emissive = 0x4499ff;
        look.emissiveIntensity = 0.15;
        if (e.turnTimer > 0) {
          // ─── Turning: colour goes blue → green, with green mist particles ───
          const colorFrac = Math.max(0, Math.min(1, e.turnTimer / 10.0));
          look.color = new THREE.Color(0x4499ff).lerp(new THREE.Color(0x33ff33), 1 - colorFrac);
          this.emitInfectionParticle(e.x, e.z, colorFrac);

          // Pulse speeds up as conversion nears: 3 Hz at start, 15 Hz near end
          const timerFrac = Math.max(0, Math.min(1, e.turnTimer / 4.0));
          const pulseFreq = 3 + (1 - timerFrac) * 12;
          const glowIntensity = 0.2 + (1 - timerFrac) * 1.5;
          look.emissive = 0x33ff33;
          look.emissiveIntensity = Math.max(0.1, glowIntensity * (0.6 + Math.sin(time * pulseFreq + e.id * 2) * 0.4));
        }
        // ─── Civilian sleeping: dimmer ───
        if (e.isAsleep) look.emissiveIntensity = 0.02;
      }

      this.entityBatches[e.type].add(place(x, 0, z, size, size, size), look);
      this.shownEntities.set(e.id, { type: e.type, x, z });
    }

    // Leave a corpse where a zombie was last seen
    for (const [id, last] of previous) {
      if (last.type === 'zombie' && !this.shownEntities.has(id)) this.createCorpse(last.x, last.z);
    }
  }

  /** Symbols above entities: hero, alpha, starving, turning, out of ammo. */
  private updateBadges(state: SimulationState, time: number): void {
    for (const batch of Object.values(this.badges)) batch.clear();
    const show = (kind: keyof Renderer3D['badges'], e: Entity, height: number, size: number, opacity: number, color: THREE.ColorRepresentation = 0xffffff) => {
      const { x, z } = this.shownEntities.get(e.id)!;
      placeMatrix.compose(placePos.set(x, height, z), this.camera.quaternion, placeScale.set(size, size, 1));
      this.badges[kind].add(placeMatrix, { color, opacity });
    };

    for (const e of state.entities) {
      if (e.state === 'dead') continue;
      if (e.type === 'civilian') {
        // ☠ above turning civilians: flashes faster, grows and shifts red → purple as conversion nears
        if (e.turnTimer > 0) {
          const timerFrac = Math.max(0, Math.min(1, e.turnTimer / 4.0));
          const flashSpeed = 4 + (1 - timerFrac) * 8;
          const opacity = Math.max(0.1, 0.4 + Math.sin(time * flashSpeed + e.id * 1.3) * 0.5);
          const color = new THREE.Color(0xff4444).lerp(new THREE.Color(0xaa00ff), 1 - timerFrac);
          show('skull', e, 0.65, 0.45 * (0.8 + (1 - timerFrac) * 0.5), opacity, color);
        }
        // Pulsing red "!" for starving civilians
        if (e.state === 'starving') {
          show('starving', e, 0.45, (0.8 + Math.sin(time * 6 + e.id * 3) * 0.15) * 0.35, 0.5 + Math.sin(time * 5 + e.id * 2) * 0.4);
        }
        // Golden ★ for longest-surviving civilian
        if (state.heroId === e.id) {
          show('hero', e, 0.8, 0.5 + Math.sin(time * 4 + e.id * 2) * 0.05, 0.8 + Math.sin(time * 3 + e.id) * 0.2);
        }
      } else if (e.type === 'zombie') {
        // 👑 for alpha zombie
        if (state.alphaId === e.id) {
          const scale = zombieSize(e, time);
          show('alpha', e, 0.8 * scale, (0.5 + Math.sin(time * 3 + e.id * 1.5) * 0.05) * scale, 0.7 + Math.sin(time * 2.5 + e.id) * 0.3);
        }
      } else if (e.ammoInMag <= 0 && e.ammo <= 0) {
        // Yellow ⚠ for out-of-ammo military
        show('noAmmo', e, 0.5, (0.9 + Math.sin(time * 5 + e.id) * 0.1) * 0.35, 0.3 + Math.sin(time * 5 + e.id) * 0.25);
      }
    }
  }

  /** The entity under the ray, if any. Counts its body and the space where its badge sits. */
  pickEntity(raycaster: THREE.Raycaster): number | null {
    const feet = new THREE.Vector3();
    const head = new THREE.Vector3();
    const hit = new THREE.Vector3();
    let best: number | null = null;
    let bestDist = Infinity;
    for (const [id, { x, z }] of this.shownEntities) {
      feet.set(x, 0.2, z);
      head.set(x, 0.8, z);
      if (raycaster.ray.distanceSqToSegment(feet, head, hit) > 0.23 * 0.23) continue;
      const dist = hit.distanceTo(raycaster.ray.origin);
      if (dist < bestDist) {
        bestDist = dist;
        best = id;
      }
    }
    return best;
  }

  private updateParticles(dt: number): void {
    const pos = this.particlePositions;
    const col = this.particleColors;
    const sizes = this.particleSizes;

    for (let i = 0; i < this.particleData.length; i++) {
      const pd = this.particleData[i];
      if (pd.life > 0) {
        pd.life -= dt;
        pos[i * 3] += pd.vx * dt;
        pos[i * 3 + 2] += pd.vz * dt;
        pos[i * 3 + 1] -= 0.8 * dt + Math.random() * 0.3;

        const lifeFrac = pd.life / pd.maxLife;
        col[i * 3] = pd.r * lifeFrac;
        col[i * 3 + 1] = pd.g * lifeFrac;
        col[i * 3 + 2] = pd.b * lifeFrac;
        sizes[i] = 0.2 + lifeFrac * 0.3;

        if (pd.life <= 0) {
          pos[i * 3 + 1] = -10;
          sizes[i] = 0;
        }
      }
    }
    (this.particles.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.particles.geometry.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    (this.particles.geometry.attributes.size as THREE.BufferAttribute).needsUpdate = true;
  }

    private updateTracers(dt: number): void {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tracer = this.tracers[i];
      const mat = tracer.material as (THREE.LineBasicMaterial | THREE.LineDashedMaterial);
      mat.opacity -= dt * (tracer.userData.fadeRate || 3);
      if (mat.opacity <= 0) {
        this.scene.remove(tracer);
        tracer.geometry.dispose();
        mat.dispose();
        this.tracers.splice(i, 1);
      }
    }
  }

  spawnParticleBurst(x: number, z: number, color: number, count: number = 10): void {
    const col = new THREE.Color(color);
    for (let i = 0; i < count; i++) {
      const idx = this.particleIdx % this.particleData.length;
      this.particlePositions[idx * 3] = x + (Math.random() - 0.5) * 0.3;
      this.particlePositions[idx * 3 + 1] = 0.2 + Math.random() * 0.3;
      this.particlePositions[idx * 3 + 2] = z + (Math.random() - 0.5) * 0.3;
      this.particleData[idx] = {
        vx: (Math.random() - 0.5) * 4,
        vz: (Math.random() - 0.5) * 4,
        life: 0.5 + Math.random() * 1.2,
        maxLife: 1.5,
        r: col.r, g: col.g, b: col.b,
      };
      this.particleIdx++;
    }
  }

  private emitInfectionParticle(x: number, z: number, timerFrac: number): void {
    // Spawn 1-2 small green mist particles per frame around turning civilians
    // Rate increases as conversion nears (more particles when almost turned)
    const count = timerFrac < 0.3 ? 2 : 1;
    const col = new THREE.Color(0x33ff33);
    for (let p = 0; p < count; p++) {
      const idx = this.particleIdx % this.particleData.length;
      this.particlePositions[idx * 3] = x + (Math.random() - 0.5) * 0.6;
      this.particlePositions[idx * 3 + 1] = 0.3 + Math.random() * 0.4;
      this.particlePositions[idx * 3 + 2] = z + (Math.random() - 0.5) * 0.6;
      this.particleData[idx] = {
        vx: (Math.random() - 0.5) * 0.8,
        vz: (Math.random() - 0.5) * 0.8,
        life: 0.8 + Math.random() * 1.0,
        maxLife: 1.5,
        r: col.r * 0.7,
        g: col.g,
        b: col.b * 0.4,
      };
      this.particleIdx++;
    }
  }

  spawnTracer(fromX: number, fromZ: number, toX: number, toZ: number, hit: boolean): void {
    let line: THREE.Line;
    if (hit) {
      // Solid bright red line for HIT — fade over 2 seconds
      const lineMat = new THREE.LineBasicMaterial({
        color: 0xff2222,
        transparent: true,
        opacity: 1.0,
        linewidth: 2,
      });
      const points = [
        new THREE.Vector3(fromX, 0.4, fromZ),
        new THREE.Vector3(toX, 0.1, toZ),
      ];
      const geom = new THREE.BufferGeometry().setFromPoints(points);
      line = new THREE.Line(geom, lineMat);
      line.userData.fadeRate = 0.5; // fade over 2 seconds
      this.addBloodDecal(toX, toZ);
    } else {
      // Dashed lighter red line for MISS — fade over 1.5 seconds
      const lineMat = new THREE.LineDashedMaterial({
        color: 0xff8888,
        transparent: true,
        opacity: 1.0,
        dashSize: 0.5,
        gapSize: 0.3,
        linewidth: 1,
      });
      const points = [
        new THREE.Vector3(fromX, 0.4, fromZ),
        new THREE.Vector3(toX, 0.1, toZ),
      ];
      const geom = new THREE.BufferGeometry().setFromPoints(points);
      line = new THREE.Line(geom, lineMat);
      line.userData.fadeRate = 0.667; // fade over 1.5 seconds
      line.computeLineDistances();
    }
    line.renderOrder = ORDER_AIR;
    this.scene.add(line);
    this.tracers.push(line);
  }

  addBloodDecal(x: number, z: number): void {
    if (this.decalCount > 150) return;
    this.decalCount++;

    this.bloodDecals.push({
      x, y: 0.05, z,
      size: 0.1 + Math.random() * 0.2,
      color: new THREE.Color(0.5 + Math.random() * 0.3, 0.0, 0.0),
      opacity: 0.4 + Math.random() * 0.3,
    });
  }

  /**
   * Create a corpse blood pool at the position where a zombie died.
   * Clean dark red circle on ground that fades over time.
   */
  private createCorpse(x: number, z: number): void {
    const size = 0.2 + Math.random() * 0.15;
    const opacity = 0.5 + Math.random() * 0.3;
    const color = new THREE.Color(0.4 + Math.random() * 0.15, 0.0, 0.0);
    this.corpses.push({ x, y: 0.03, z, size, color, opacity, timeLeft: 18 + Math.random() * 4 }); // 18-22 seconds lifetime
  }

  private updateBlood(dt: number): void {
    if (this.bloodDecals.length > 100) this.bloodDecals.shift();
    for (const c of this.corpses) c.timeLeft -= dt;
    this.corpses = this.corpses.filter(c => c.timeLeft > 0);

    this.bloodBatch.clear();
    for (const c of this.corpses) {
      const lifeFrac = c.timeLeft / 20;
      // Stay opaque for first 70%, then fade. Shrink a little as it decays.
      const size = c.size * (0.7 + lifeFrac * 0.3);
      this.bloodBatch.add(place(c.x, c.y, c.z, size, 1, size), { color: c.color, opacity: Math.min(1, lifeFrac / 0.3) * c.opacity });
    }
    for (const d of this.bloodDecals) {
      this.bloodBatch.add(place(d.x, d.y, d.z, d.size, 1, d.size), { color: d.color, opacity: d.opacity });
    }
  }

  private spawnAlertRing(x: number, z: number, radius: number): void {
    // Create a ring mesh at the alert point that will expand
    const mesh = new THREE.Mesh(this.ringGeom, this.ringMat.clone());
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.15, z);
    mesh.scale.set(0.01, 0.01, 0.01); // start tiny
    mesh.userData.ringX = x;
    mesh.userData.ringZ = z;
    this.scene.add(mesh);
    this.alertRings.push({
      mesh,
      maxRadius: radius,
      life: 1.2,
      maxLife: 1.2,
    });
  }

  private updateSupplyCrates(state: SimulationState): void {
    // Remove old supply crate meshes
    for (const m of this.supplyCrateMeshes) {
      this.scene.remove(m);
      if (m instanceof THREE.Mesh || m instanceof THREE.Line) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    }
    for (const m of this.supplyCrateGlows) {
      this.scene.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.supplyCrateMeshes = [];
    this.supplyCrateGlows = [];

    for (const crate of state.supplyCrates) {
      if (!crate.active) continue;

      // Parachute box - small cube
      const boxMat = new THREE.MeshStandardMaterial({
        color: 0xcc8844,
        roughness: 0.6,
        metalness: 0.3,
        emissive: 0xcc8844,
        emissiveIntensity: 0.3,
      });
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), boxMat);
      box.position.set(crate.x, 0.7, crate.z);
      box.castShadow = true;
      this.scene.add(box);
      this.supplyCrateMeshes.push(box);

      // Orange glow ring on ground
      const glowMat = new THREE.MeshBasicMaterial({
        color: 0xff8800,
        transparent: true,
        opacity: 0.3,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const glow = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.8, 16), glowMat);
      glow.rotation.x = -Math.PI / 2;
      glow.position.set(crate.x, 0.02, crate.z);
      this.scene.add(glow);
      this.supplyCrateGlows.push(glow);

      // Parachute lines (thin lines upward)
      const lineMat = new THREE.LineBasicMaterial({
        color: 0xcccccc,
        transparent: true,
        opacity: 0.4,
      });
      // Four lines from box corners to a point above
      const topY = 2.5;
      const offsets = [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]];
      for (const [ox, oz] of offsets) {
        const pts = [
          new THREE.Vector3(crate.x + ox, 0.5, crate.z + oz),
          new THREE.Vector3(crate.x, topY, crate.z),
        ];
        const g = new THREE.BufferGeometry().setFromPoints(pts);
        const line = new THREE.Line(g, lineMat);
        this.scene.add(line);
        this.supplyCrateMeshes.push(line);
      }

      // Parachute canopy (small dome)
      const canopyMat = new THREE.MeshBasicMaterial({
        color: 0xdddddd,
        transparent: true,
        opacity: 0.5,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const canopy = new THREE.Mesh(
        new THREE.SphereGeometry(0.6, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2),
        canopyMat
      );
      canopy.position.set(crate.x, 2.5, crate.z);
      canopy.rotation.x = Math.PI;
      this.scene.add(canopy);
      this.supplyCrateGlows.push(canopy);
    }
  }

  private updateAlertRings(dt: number): void {
    for (let i = this.alertRings.length - 1; i >= 0; i--) {
      const ring = this.alertRings[i];
      ring.life -= dt;
      if (ring.life <= 0) {
        this.scene.remove(ring.mesh);
        ring.mesh.geometry.dispose();
        (ring.mesh.material as THREE.Material).dispose();
        this.alertRings.splice(i, 1);
        continue;
      }
      // Expand: scale grows from 0 to maxRadius over the ring's lifetime
      const progress = 1 - ring.life / ring.maxLife;
      // Base ring outer radius is 0.08, so scale by maxRadius / 0.08 to reach full size
      const baseOuterRadius = 0.08;
      const scale = progress * (ring.maxRadius / baseOuterRadius);
      // Fade out over second half
      const fadeProgress = Math.max(0, (progress - 0.4) / 0.6);
      const mat = ring.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = (1 - fadeProgress) * 0.6;
      // Slight wobble / throb
      const wobbleScale = 1 + Math.sin(progress * Math.PI * 6) * 0.05;
      ring.mesh.scale.set(scale * wobbleScale, scale * wobbleScale, scale * wobbleScale);
    }
  }

  private spawnDeployEffect(x: number, z: number, count: number): void {
    // Dust/smoke particle burst (brown puffs)
    this.spawnParticleBurst(x, z, 0x8B7355, 15 + count * 5);
    // Also spawn a few white/grey smoke puffs
    this.spawnParticleBurst(x, z, 0xcccccc, 8 + count * 3);
    // For increased drama, spawn a second burst slightly offset
    this.spawnParticleBurst(x + (Math.random() - 0.5) * 2, z + (Math.random() - 0.5) * 2, 0x6B5B45, 5);
  }

  private spawnBreachFire(x: number, z: number): void {
    // Smoke plume from breached building
    this.spawnParticleBurst(x, z, 0x444400, 20); // brown smoke
    this.spawnParticleBurst(x, z, 0x884400, 10); // orange embers
    this.spawnParticleBurst(x + (Math.random() - 0.5) * 3, z + (Math.random() - 0.5) * 3, 0x222222, 8); // dark smoke offset
    // Continuous smoke marker: spawn a static small dark cloud
    this.spawnParticleBurst(x, z, 0x333355, 5); // thin grey wisps
  }

  // ═══════════════════════════════════════════════════════════════════════════
  //  FEATURE: HORDE SURGE SHOCKWAVE
  // ═══════════════════════════════════════════════════════════════════════════

  private spawnHordeSurge(x: number, z: number, radius: number): void {
    const mesh = new THREE.Mesh(this.hordeSurgeGeom, this.hordeSurgeMat.clone());
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.2, z);
    mesh.scale.set(0.01, 0.01, 0.01);
    this.scene.add(mesh);
    this.hordeSurges.push({
      mesh,
      maxRadius: radius,
      life: 2.0,
      maxLife: 2.0,
    });
    // Also emit dramatic red particles at the center
    this.spawnParticleBurst(x, z, 0xff0000, 15);
    this.spawnParticleBurst(x, z, 0xff4400, 10);
  }

  private updateHordeSurges(dt: number): void {
    for (let i = this.hordeSurges.length - 1; i >= 0; i--) {
      const surge = this.hordeSurges[i];
      surge.life -= dt;
      if (surge.life <= 0) {
        this.scene.remove(surge.mesh);
        surge.mesh.geometry.dispose();
        (surge.mesh.material as THREE.Material).dispose();
        this.hordeSurges.splice(i, 1);
        continue;
      }
      const progress = 1 - surge.life / surge.maxLife;
      const baseOuterRadius = 0.18;
      const scale = Math.min(progress * (surge.maxRadius / baseOuterRadius), surge.maxRadius / baseOuterRadius);
      // Fade out over last 40%
      const fadeProgress = Math.max(0, (progress - 0.6) / 0.4);
      const mat = surge.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = (1 - fadeProgress) * 0.8;
      // Throb effect
      const wobbleScale = 1 + Math.sin(progress * Math.PI * 8) * 0.1;
      surge.mesh.scale.set(scale * wobbleScale, scale * wobbleScale, scale * wobbleScale);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  //  FEATURE: HELICOPTER FLYOVER
  // ═══════════════════════════════════════════════════════════════════════════

  private createHelicopter(): THREE.Group {
    const group = new THREE.Group();
    group.userData.isHelicopter = true;

    // Body: dark grey box
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x333344, roughness: 0.6, metalness: 0.5 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.15, 0.4), bodyMat);
    body.castShadow = true;
    group.add(body);

    // Tail: thinner box behind
    const tailMat = new THREE.MeshStandardMaterial({ color: 0x2a2a3a, roughness: 0.6, metalness: 0.4 });
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.08, 0.2), tailMat);
    tail.position.set(-0.5, 0, 0);
    group.add(tail);

    // Main rotor (horizontal blade)
    const rotorMat = new THREE.MeshBasicMaterial({ color: 0x555566, transparent: true, opacity: 0.6 });
    const rotor = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.02, 0.08), rotorMat);
    rotor.position.set(0, 0.2, 0);
    rotor.userData.isRotor = true;
    group.add(rotor);

    // Cockpit window (small translucent blue)
    const cockpitMat = new THREE.MeshBasicMaterial({ color: 0x88ccff, transparent: true, opacity: 0.4 });
    const cockpit = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.08, 0.2), cockpitMat);
    cockpit.position.set(0.35, 0.08, 0);
    group.add(cockpit);

    return group;
  }

  startHelicopterFlyover(sx: number, sz: number, ex: number, ez: number): void {
    if (!this.helicopterGroup) {
      this.helicopterGroup = this.createHelicopter();
      this.scene.add(this.helicopterGroup);

      // Shadow circle on ground
      const shadowMat = new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.15,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.helicopterShadow = new THREE.Mesh(
        new THREE.CircleGeometry(2.5, 16),
        shadowMat
      );
      this.helicopterShadow.rotation.x = -Math.PI / 2;
      this.helicopterShadow.position.y = 0.05;
      this.scene.add(this.helicopterShadow);
    }

    this.helicopterActive = true;
    this.helicopterSx = sx;
    this.helicopterSz = sz;
    this.helicopterEx = ex;
    this.helicopterEz = ez;
    this.helicopterProgress = 0;
    this.helicopterFlightTime = 0;
  }

  private updateHelicopterVisual(dt: number): void {
    if (!this.helicopterGroup || !this.helicopterActive) {
      // Still visible but not flying - hide after timeout
      if (this.helicopterGroup && !this.helicopterActive) {
        this.helicopterTrailActive = false;
        this.helicopterGroup.visible = false;
        if (this.helicopterShadow) this.helicopterShadow.visible = false;
      }
      return;
    }

    this.helicopterFlightTime += dt;
    this.helicopterProgress = Math.min(1, this.helicopterFlightTime / 8);

    // Position
    this.helicopterX = this.helicopterSx + (this.helicopterEx - this.helicopterSx) * this.helicopterProgress;
    this.helicopterZ = this.helicopterSz + (this.helicopterEz - this.helicopterSz) * this.helicopterProgress;

    // Helicopter group position (flying at 4 units height)
    this.helicopterGroup.position.set(this.helicopterX, 4, this.helicopterZ);

    // Face flight direction
    const angle = Math.atan2(this.helicopterEz - this.helicopterSz, this.helicopterEx - this.helicopterSx);
    this.helicopterGroup.rotation.y = -angle + Math.PI / 2;

    // Gentle bobbing
    this.helicopterGroup.position.y += Math.sin(this.helicopterFlightTime * 4) * 0.1;

    // Rotor spinning
    for (const child of this.helicopterGroup.children) {
      if (child.userData.isRotor) {
        child.rotation.x += dt * 30;
      }
    }

    // Shadow
    if (this.helicopterShadow) {
      this.helicopterShadow.position.set(this.helicopterX, 0.05, this.helicopterZ);
      this.helicopterShadow.visible = true;
      // Shadow fades based on progress (stronger at start/end? No, just constant)
      (this.helicopterShadow.material as THREE.MeshBasicMaterial).opacity = 0.15;
    }

    // Particle trail behind helicopter
    if (this.helicopterFlightTime < 7.5) {
      // Spawn a few trail particles behind
      const trailMul = 0.3;
      const tx = this.helicopterSx + (this.helicopterEx - this.helicopterSx) * (this.helicopterProgress - 0.02 * trailMul);
      const tz = this.helicopterSz + (this.helicopterEz - this.helicopterSz) * (this.helicopterProgress - 0.02 * trailMul);
      this.spawnParticleBurst(tx, tz, 0x888899, 1);
      this.spawnParticleBurst(tx, tz, 0xaabbcc, 1);
    }

    // Complete
    if (this.helicopterProgress >= 1) {
      this.helicopterActive = false;
      this.helicopterGroup.visible = false;
      if (this.helicopterShadow) this.helicopterShadow.visible = false;
    }
  }

  reset(): void {
    for (const batch of [...Object.values(this.entityBatches), ...Object.values(this.badges)]) batch.clear();
    this.shownEntities.clear();
    this.lastProcessedEvents = 0;

    this.clearMeshes();

    // Clear supply crate meshes
    for (const m of this.supplyCrateMeshes) {
      this.scene.remove(m);
      if (m instanceof THREE.Mesh || m instanceof THREE.Line) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    }
    this.supplyCrateMeshes = [];
    for (const m of this.supplyCrateGlows) {
      this.scene.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.supplyCrateGlows = [];

    const pos = this.particlePositions;
    for (let i = 0; i < this.particleData.length; i++) {
      pos[i * 3] = 0;
      pos[i * 3 + 1] = -10;
      pos[i * 3 + 2] = 0;
      this.particleData[i] = { vx: 0, vz: 0, life: 0, maxLife: 0, r: 1, g: 1, b: 1 };
    }

    this.decalCount = 0;

    // Clear alert rings
    for (const ring of this.alertRings) {
      this.scene.remove(ring.mesh);
      ring.mesh.geometry.dispose();
      (ring.mesh.material as THREE.Material).dispose();
    }
    this.alertRings = [];

    // Clear horde surges
    for (const surge of this.hordeSurges) {
      this.scene.remove(surge.mesh);
      surge.mesh.geometry.dispose();
      (surge.mesh.material as THREE.Material).dispose();
    }
    this.hordeSurges = [];

    // Clear building fires
    this.buildingFires = [];

    // Clear helicopter
    if (this.helicopterGroup) {
      this.scene.remove(this.helicopterGroup);
      this.helicopterGroup.traverse(child => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose();
          (child.material as THREE.Material).dispose();
        }
      });
      this.helicopterGroup = null;
    }
    if (this.helicopterShadow) {
      this.scene.remove(this.helicopterShadow);
      this.helicopterShadow.geometry.dispose();
      (this.helicopterShadow.material as THREE.Material).dispose();
      this.helicopterShadow = null;
    }
    this.helicopterActive = false;

    // Clear deploy drops
    for (const drop of this.deployDrops) {
      this.scene.remove(drop.mesh);
      drop.mesh.geometry.dispose();
      (drop.mesh.material as THREE.Material).dispose();
    }
    this.deployDrops = [];

    // Clear supply crate meshes
    for (const m of this.supplyCrateMeshes) {
      this.scene.remove(m);
      if (m instanceof THREE.Mesh || m instanceof THREE.Line) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    }
    this.supplyCrateMeshes = [];
    for (const m of this.supplyCrateGlows) {
      this.scene.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.supplyCrateGlows = [];
  }

  dispose(): void {
    this.renderer.dispose();
    this.composer.dispose();
    window.removeEventListener('resize', () => {});
  }
}
