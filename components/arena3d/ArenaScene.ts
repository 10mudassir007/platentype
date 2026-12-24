import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  NormalBlending,
  OctahedronGeometry,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Quaternion,
  RingGeometry,
  Scene,
  ShaderMaterial,
  ShadowMaterial,
  SkinnedMesh,
  SpotLight,
  Vector3,
  WebGLRenderer,
  type Material,
  type Object3D,
  type Texture,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

import type { FighterHandle, Finisher } from "../Fighter";
import { PoseAnimator } from "./animator";
import type { ArenaLayout } from "./layout";
import { STRIKE } from "./poses";
import { FighterRig } from "./rig";

const MODEL_URL = "/models/fighter.glb";
const FOV = 24;
/** Slightly behind and above, so the word lane runs away from the viewer. */
const AZIMUTH = -0.1;
const ELEVATION = 0.075;
const SHARDS = 140;
const TRAIL_POINTS = 22;

/** Milliseconds from trigger to contact, shared with the 2D feedback timing. */
const CONTACT: Record<Finisher | "jab", number> = {
  jab: 68,
  kick: 235,
  cross: 145,
  slap: 126,
  hook: 150,
  uppercut: 170,
  elbow: 180,
};

const POWER: Record<Finisher | "jab", number> = {
  jab: 0.16,
  slap: 0.6,
  cross: 0.8,
  hook: 0.85,
  elbow: 0.8,
  uppercut: 0.95,
  kick: 1.2,
};

interface Palette {
  accent: Color;
  text: Color;
  stage: Color;
  light: boolean;
}

interface Shard {
  life: number;
  span: number;
  size: number;
  position: Vector3;
  velocity: Vector3;
  spin: Vector3;
  angle: number;
}

function readPalette(): Palette {
  const style = getComputedStyle(document.documentElement);
  const pick = (name: string, fallback: string) =>
    new Color(style.getPropertyValue(name).trim() || fallback);
  return {
    accent: pick("--accent", "#3ddbd9"),
    text: pick("--text", "#e6e9ef"),
    stage: pick("--stage-deep", "#0d0f14"),
    light: document.documentElement.dataset.theme === "light",
  };
}

/** Fades the mirrored copy with depth, like light dying in a polished floor. */
function reflective(material: MeshStandardMaterial, strength: { value: number }) {
  material.transparent = true;
  material.envMapIntensity = 0.5;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.reflectStrength = strength;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vDrop;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvDrop = -(modelMatrix * vec4(transformed, 1.0)).y;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying float vDrop;\nuniform float reflectStrength;",
      )
      .replace(
        "#include <opaque_fragment>",
        "diffuseColor.a = reflectStrength * pow(clamp(1.0 - vDrop / 0.85, 0.0, 1.0), 2.0);\n#include <opaque_fragment>",
      );
  };
  return material;
}

class Contender implements FighterHandle {
  readonly group = new Group();
  readonly animator = new PoseAnimator();
  readonly rig: FighterRig;
  readonly trail: Mesh<BufferGeometry, MeshBasicMaterial>;
  private history: Vector3[] = [];
  private heat = 0;
  private scratch = new Vector3();
  private side = new Vector3();

  constructor(
    model: Object3D,
    mirrorMaterials: Map<string, Material>,
    private onStrike: (kind: Finisher | "jab") => void,
  ) {
    this.group.add(model);
    this.rig = new FighterRig(model);
    const reflections: SkinnedMesh[] = [];
    model.traverse((node) => {
      const mesh = node as SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      const reflection = new SkinnedMesh(
        mesh.geometry,
        mirrorMaterials.get((mesh.material as Material).name),
      );
      // Detached skinning reads bones in world space, so a flipped model
      // matrix is all a planar reflection needs.
      reflection.bindMode = "detached";
      reflection.bind(mesh.skeleton, new Matrix4().copy(mesh.bindMatrix));
      reflection.bindMatrixInverse.identity();
      reflection.matrixAutoUpdate = false;
      reflection.matrixWorldAutoUpdate = false;
      reflection.matrixWorld.makeScale(1, -1, 1);
      reflection.frustumCulled = false;
      reflection.renderOrder = -2;
      reflections.push(reflection);
    });
    this.reflections = reflections;

    const geometry = new BufferGeometry();
    geometry.setAttribute(
      "position",
      new BufferAttribute(new Float32Array(TRAIL_POINTS * 6), 3).setUsage(DynamicDrawUsage),
    );
    geometry.setAttribute(
      "color",
      new BufferAttribute(new Float32Array(TRAIL_POINTS * 8), 4).setUsage(DynamicDrawUsage),
    );
    const index: number[] = [];
    for (let i = 0; i < TRAIL_POINTS - 1; i += 1) {
      const p = i * 2;
      index.push(p, p + 1, p + 2, p + 1, p + 3, p + 2);
    }
    geometry.setIndex(index);
    this.trail = new Mesh(
      geometry,
      new MeshBasicMaterial({
        transparent: true,
        vertexColors: true,
        depthWrite: false,
        side: DoubleSide,
      }),
    );
    this.trail.frustumCulled = false;
    this.trail.visible = false;
    this.group.add(this.trail);
  }

  readonly reflections: SkinnedMesh[];

  jab() {
    this.animator.jab();
    this.onStrike("jab");
  }

  heavy(kind: Finisher) {
    this.history.length = 0;
    this.animator.heavy(kind);
    this.onStrike(kind);
  }

  hurt() {
    this.animator.hurt();
  }

  reset() {
    this.animator.reset();
    this.history.length = 0;
  }

  paint(palette: Palette) {
    this.trail.material.color.copy(palette.light ? palette.accent : palette.text);
    this.trail.material.blending = palette.light ? NormalBlending : AdditiveBlending;
    this.trail.material.needsUpdate = true;
  }

  update(delta: number, energy: number, still: boolean, eye: Vector3) {
    this.animator.update(delta, energy, still);
    this.rig.apply(this.animator.pose);

    const limb = this.animator.trail;
    if (limb && !still) {
      this.history.unshift(this.rig.tip(limb, new Vector3()));
      if (this.history.length > TRAIL_POINTS) this.history.pop();
      this.heat = Math.min(1, this.heat + delta / 60);
    } else {
      this.heat = Math.max(0, this.heat - delta / 110);
      if (this.history.length) this.history.pop();
    }
    this.trail.visible = this.history.length > 2 && this.heat > 0.02;
    if (!this.trail.visible) return;

    const position = this.trail.geometry.getAttribute("position") as BufferAttribute;
    const color = this.trail.geometry.getAttribute("color") as BufferAttribute;
    const count = this.history.length;
    for (let i = 0; i < TRAIL_POINTS; i += 1) {
      const at = this.history[Math.min(i, count - 1)];
      const next = this.history[Math.min(i + 1, count - 1)];
      const speed = at.distanceTo(next);
      const along = 1 - i / Math.max(1, count - 1);
      this.side
        .copy(at)
        .sub(next)
        .cross(this.scratch.copy(eye).sub(this.group.position).sub(at));
      if (this.side.lengthSq() < 1e-9) this.side.set(0, 1, 0);
      const width = 0.034 * Math.max(0, along);
      this.side.normalize().multiplyScalar(width);
      position.setXYZ(i * 2, at.x + this.side.x, at.y + this.side.y, at.z + this.side.z);
      position.setXYZ(i * 2 + 1, at.x - this.side.x, at.y - this.side.y, at.z - this.side.z);
      // Only fast travel leaves light behind, so the guard stays clean.
      const alpha =
        i >= count - 1 ? 0 : 0.15 * this.heat * along * along * Math.min(1, speed / 0.05);
      color.setXYZW(i * 2, 1, 1, 1, alpha);
      color.setXYZW(i * 2 + 1, 1, 1, 1, alpha);
    }
    position.needsUpdate = true;
    color.needsUpdate = true;
  }

  dispose() {
    this.trail.geometry.dispose();
    this.trail.material.dispose();
  }
}

export interface ArenaSceneOptions {
  canvas: HTMLCanvasElement;
  layout: () => ArenaLayout | null;
  running: () => boolean;
  onLost: () => void;
}

export class ArenaScene {
  player: Contender | null = null;
  rival: Contender | null = null;

  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(FOV, 1, 0.5, 60);
  private environment: Texture;
  private key = new DirectionalLight(0xffffff, 2.6);
  private fill = new HemisphereLight(0xffffff, 0x20242e, 0.55);
  private rim = new SpotLight(0xffffff, 60, 14, 0.7, 0.8, 1.6);
  private edge = new DirectionalLight(0xffffff, 1.5);
  private flash = new PointLight(0xffffff, 0, 1.3, 2);
  private grid: Mesh<PlaneGeometry, ShaderMaterial>;
  private shade: Mesh<PlaneGeometry, ShadowMaterial>;
  private ring: Mesh<RingGeometry, MeshBasicMaterial>;
  private shardMesh: InstancedMesh<OctahedronGeometry, MeshBasicMaterial>;
  private shards: Shard[] = [];
  private nextShard = 0;
  private materials = new Map<string, MeshStandardMaterial>();
  private rivalTrim = new MeshStandardMaterial({ roughness: 0.5 });
  private mirrors = new Map<string, MeshStandardMaterial>();
  private mirrorStrength = { value: 0.2 };
  private template: Object3D | null = null;
  private pending: { at: number; kind: Finisher | "jab" }[] = [];
  private frame = 0;
  private last = 0;
  private time = 0;
  private energy = 0;
  private ringLife = 0;
  private flashLife = 0;
  private kick = 0;
  private kickVelocity = 0;
  private pointer = { x: 0, y: 0, sx: 0, sy: 0 };
  private applied = "";
  private slowFrames = 0;
  private ratio = 1;
  private wantsRival = false;
  private disposed = false;
  private reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  private observer: MutationObserver;
  private strike = new Vector3(...STRIKE);

  constructor(private options: ArenaSceneOptions) {
    this.renderer = new WebGLRenderer({
      canvas: options.canvas,
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.ratio = Math.min(window.devicePixelRatio || 1, 2);

    const pmrem = new PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environment = pmrem.fromScene(room, 0.05).texture;
    room.dispose();
    pmrem.dispose();
    this.scene.environment = this.environment;

    this.key.position.set(3.1, 4.0, 2.3);
    this.key.target.position.set(0.1, 0.85, 0);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.radius = 5;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.018;
    const shadowCamera = this.key.shadow.camera;
    shadowCamera.left = -2.6;
    shadowCamera.right = 2.2;
    shadowCamera.top = 2.2;
    shadowCamera.bottom = -2.2;
    shadowCamera.near = 1;
    shadowCamera.far = 10;
    this.rim.position.set(-2.6, 2.5, -2.4);
    this.rim.target.position.set(0, 1.1, 0);
    this.edge.position.set(1.2, 2.4, -3.4);
    this.edge.target.position.set(0, 1, 0);
    this.flash.position.copy(this.strike).add(new Vector3(-0.05, 0, 0.28));
    this.scene.add(
      this.key, this.key.target, this.fill, this.rim, this.rim.target,
      this.edge, this.edge.target, this.flash,
    );

    const floor = new PlaneGeometry(26, 14);
    floor.rotateX(-Math.PI / 2);
    this.shade = new Mesh(floor, new ShadowMaterial({ opacity: 0.5, depthWrite: false }));
    this.shade.receiveShadow = true;
    this.shade.renderOrder = -1;
    this.grid = new Mesh(
      floor,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: {
          line: { value: new Color() },
          accent: { value: new Color() },
          strength: { value: 0.16 },
          strikeX: { value: STRIKE[0] },
          pulse: { value: 0 },
        },
        vertexShader: `
          varying vec3 vWorld;
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.0);
            vWorld = world.xyz;
            gl_Position = projectionMatrix * viewMatrix * world;
          }`,
        fragmentShader: `
          varying vec3 vWorld;
          uniform vec3 line;
          uniform vec3 accent;
          uniform float strength;
          uniform float strikeX;
          uniform float pulse;
          float wire(float v, float width) {
            float w = fwidth(v);
            float d = abs(fract(v - 0.5) - 0.5);
            return 1.0 - smoothstep(width * w, (width + 1.0) * w, d);
          }
          void main() {
            vec2 cell = vec2(vWorld.x - strikeX, vWorld.z) / 0.62;
            float g = max(wire(cell.x, 0.35), wire(cell.y, 0.35));
            float reach = length(vec2((vWorld.x - 0.6) * 0.32, vWorld.z * 0.42));
            float fade = smoothstep(1.35, 0.1, reach);
            float lane = 1.0 - smoothstep(0.004, 0.012, abs(vWorld.x - strikeX));
            float wave = pulse * exp(-pow((length(vWorld.xz - vec2(strikeX, 0.0)) - (1.0 - pulse) * 2.6) * 5.0, 2.0));
            vec3 color = mix(line, accent, clamp(lane + wave, 0.0, 1.0));
            float alpha = (g * strength + lane * 0.5 + wave * 0.28) * fade;
            gl_FragColor = vec4(color, alpha);
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.grid.renderOrder = -1;
    this.scene.add(this.shade, this.grid);

    this.ring = new Mesh(
      new RingGeometry(0.93, 1, 72),
      new MeshBasicMaterial({ transparent: true, depthWrite: false, side: DoubleSide }),
    );
    this.ring.position.copy(this.strike);
    this.ring.rotation.y = Math.PI / 2.7;
    this.ring.visible = false;
    this.shardMesh = new InstancedMesh(
      new OctahedronGeometry(1, 0),
      new MeshBasicMaterial({ transparent: true, depthWrite: false }),
      SHARDS,
    );
    this.shardMesh.frustumCulled = false;
    const hidden = new Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < SHARDS; i += 1) {
      this.shardMesh.setMatrixAt(i, hidden);
      this.shardMesh.setColorAt(i, new Color(1, 1, 1));
      this.shards.push({
        life: 0, span: 1, size: 0,
        position: new Vector3(), velocity: new Vector3(), spin: new Vector3(1, 0, 0), angle: 0,
      });
    }
    this.scene.add(this.ring, this.shardMesh);

    this.makeMaterials();
    this.repaint();
    this.observer = new MutationObserver(() => this.repaint());
    this.observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-scheme"],
    });
    window.addEventListener("pointermove", this.onPointer, { passive: true });
    document.addEventListener("visibilitychange", this.onVisibility);
    options.canvas.addEventListener("webglcontextlost", this.onLost);
  }

  async load() {
    const gltf = await new GLTFLoader().loadAsync(MODEL_URL);
    if (this.disposed) return;
    gltf.scene.traverse((node) => {
      const mesh = node as Mesh;
      if (!mesh.isMesh) return;
      const original = mesh.material as Material;
      mesh.material = this.materials.get(original.name) ?? original;
    });
    this.template = gltf.scene;
    this.player = this.addContender(0, 0, true);
    if (this.wantsRival) this.setRival(true);
    await this.renderer.compileAsync(this.scene, this.camera);
    if (this.disposed) return;
    this.warmUp();
    this.last = performance.now();
    if (!document.hidden) this.start();
  }

  /**
   * Drivers finish building a shader the first time it is drawn, which can take
   * seconds on a cold cache. One frame with every effect switched on, drawn while
   * the canvas is still hidden, keeps that cost out of the first strike.
   */
  private warmUp() {
    this.ring.visible = true;
    this.player!.trail.visible = true;
    this.renderer.render(this.scene, this.camera);
    const gl = this.renderer.getContext();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    this.ring.visible = false;
    this.player!.trail.visible = false;
  }

  /** The opponent fights in their own lane, one step back from the player. */
  setRival(on: boolean) {
    this.wantsRival = on;
    if (!this.template) return;
    if (on && !this.rival) {
      this.rival = this.addContender(-1.02, -1.5, false);
    } else if (!on && this.rival) {
      this.scene.remove(this.rival.group, ...this.rival.reflections);
      this.rival.dispose();
      this.rival = null;
    }
  }

  private addContender(x: number, z: number, isPlayer: boolean) {
    const contender = new Contender(
      cloneSkinned(this.template!),
      this.mirrors,
      isPlayer ? (kind) => this.queue(kind) : () => {},
    );
    if (!isPlayer) {
      // The rival wears neutral trim, so the accent always means "you".
      contender.group.traverse((node) => {
        const mesh = node as Mesh;
        if (mesh.isMesh && mesh.material === this.materials.get("trim")) {
          mesh.material = this.rivalTrim;
        }
      });
    }
    contender.group.position.set(x, 0, z);
    contender.paint(readPalette());
    this.scene.add(contender.group, ...contender.reflections);
    return contender;
  }

  private makeMaterials() {
    const add = (name: string, material: MeshStandardMaterial) => {
      material.name = name;
      this.materials.set(name, material);
      const mirror = reflective(new MeshStandardMaterial(), this.mirrorStrength);
      mirror.name = name;
      this.mirrors.set(name, mirror);
    };
    add("skin", new MeshPhysicalMaterial({ roughness: 0.62, sheen: 0.25, sheenRoughness: 0.6 }));
    add("shorts", new MeshStandardMaterial({ roughness: 0.74, side: DoubleSide }));
    add("boots", new MeshStandardMaterial({ roughness: 0.5 }));
    add("gloves", new MeshPhysicalMaterial({ roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.34 }));
    add("trim", new MeshStandardMaterial({ roughness: 0.46 }));
  }

  private repaint() {
    const palette = readPalette();
    const { accent, text, stage, light } = palette;
    const leather = new Color(light ? "#f2f3f6" : "#e6e8ec");
    const tones: Record<string, Color> = {
      skin: new Color(light ? "#e4e6ea" : "#d3d6dc"),
      gloves: leather,
      boots: new Color(light ? "#dcdfe4" : "#c6cad2"),
      shorts: light
        ? new Color("#22262f").lerp(accent, 0.1)
        : stage.clone().lerp(text, 0.025),
      trim: accent.clone(),
    };
    for (const [name, tone] of Object.entries(tones)) {
      this.materials.get(name)?.color.copy(tone);
      this.mirrors.get(name)?.color.copy(tone);
    }
    this.rivalTrim.color.copy(stage).lerp(text, light ? 0.55 : 0.4);
    this.scene.environmentIntensity = light ? 0.42 : 0.15;
    this.key.intensity = light ? 2.1 : 1.75;
    this.fill.intensity = light ? 0.6 : 0.16;
    this.fill.groundColor.copy(stage);
    this.rim.color.copy(accent);
    this.rim.intensity = light ? 12 : 30;
    this.edge.intensity = light ? 0.4 : 0.8;
    this.flash.color.copy(accent);
    this.shade.material.opacity = light ? 0.2 : 0.55;
    this.grid.material.uniforms.line.value.copy(text);
    this.grid.material.uniforms.accent.value.copy(accent);
    this.grid.material.uniforms.strength.value = light ? 0.13 : 0.1;
    this.mirrorStrength.value = light ? 0.13 : 0.2;
    this.ring.material.color.copy(accent);
    this.shardMesh.material.blending = light ? NormalBlending : AdditiveBlending;
    this.shardMesh.material.needsUpdate = true;
    const color = new Color();
    for (let i = 0; i < SHARDS; i += 1) {
      this.shardMesh.setColorAt(i, color.copy(accent).lerp(text, (i % 5) / 6));
    }
    if (this.shardMesh.instanceColor) this.shardMesh.instanceColor.needsUpdate = true;
    this.player?.paint(palette);
    this.rival?.paint(palette);
  }

  private onPointer = (event: PointerEvent) => {
    this.pointer.x = event.clientX / window.innerWidth - 0.5;
    this.pointer.y = event.clientY / window.innerHeight - 0.5;
  };

  private onVisibility = () => {
    if (document.hidden) this.stop();
    else if (this.template) this.start();
  };

  private onLost = (event: Event) => {
    event.preventDefault();
    this.stop();
    if (!this.disposed) this.options.onLost();
  };

  private queue(kind: Finisher | "jab") {
    this.pending.push({ at: this.time + CONTACT[kind], kind });
  }

  private impact(kind: Finisher | "jab") {
    const power = POWER[kind];
    if (this.reduced.matches) return;
    const count = kind === "jab" ? 4 : Math.round(16 + power * 20);
    for (let i = 0; i < count; i += 1) {
      const shard = this.shards[this.nextShard];
      this.nextShard = (this.nextShard + 1) % SHARDS;
      const angle = Math.random() * Math.PI * 2;
      const spread = Math.random() * (kind === "jab" ? 0.8 : 1.7);
      shard.position.copy(this.strike);
      shard.velocity.set(
        (1.1 + Math.random() * 2.6) * (0.55 + power),
        Math.sin(angle) * spread + (kind === "uppercut" ? 2.2 : 0.7),
        Math.cos(angle) * spread * 0.8 + 0.3,
      );
      shard.spin.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      shard.size = (0.004 + Math.random() * 0.009) * (kind === "jab" ? 0.8 : 1);
      shard.span = shard.life = 260 + Math.random() * (kind === "jab" ? 160 : 420);
    }
    this.flashLife = Math.max(this.flashLife, kind === "jab" ? 0.22 : 1);
    if (kind === "jab") return;
    this.ringLife = 1;
    this.kickVelocity += power * 0.0065;
  }

  start() {
    if (this.frame || this.disposed || document.hidden) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  stop() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private applyLayout() {
    const layout = this.options.layout();
    if (!layout || layout.width < 2 || layout.height < 2) return false;
    const key = `${layout.width}|${layout.height}|${layout.strikeX}|${layout.strikeY}|${layout.scale}|${this.ratio}`;
    if (key !== this.applied) {
      this.applied = key;
      this.renderer.setPixelRatio(this.ratio);
      this.renderer.setSize(layout.width, layout.height, false);
      this.camera.aspect = layout.width / layout.height;
      // The camera always looks at the strike point; shifting the view, not
      // the camera, parks that point on the caret without skewing the figure.
      this.camera.setViewOffset(
        layout.width,
        layout.height,
        layout.width / 2 - layout.strikeX,
        layout.height / 2 - layout.strikeY,
        layout.width,
        layout.height,
      );
    }
    const distance =
      layout.height / (2 * Math.tan((FOV * Math.PI) / 360) * layout.scale);
    const drift = this.reduced.matches ? 0 : Math.sin(this.time / 5200) * 0.022;
    const azimuth = AZIMUTH + drift + this.pointer.sx * 0.13 - this.kick * 2.2;
    const elevation = ELEVATION + this.pointer.sy * 0.07 + this.kick * 0.7;
    this.camera.position.set(
      Math.sin(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
      Math.cos(azimuth) * Math.cos(elevation),
    );
    this.camera.position
      .multiplyScalar(distance)
      .add(this.strike);
    this.camera.lookAt(this.strike);
    return true;
  }

  private tick = (now: number) => {
    this.frame = requestAnimationFrame(this.tick);
    const raw = now - this.last;
    this.last = now;
    const delta = Math.min(raw, 50);
    this.time += delta;
    this.advance(delta);
    this.adapt(raw);
    if (this.applyLayout()) this.renderer.render(this.scene, this.camera);
  };

  /** Trade resolution for frame rate on weak GPUs instead of dropping keys. */
  private adapt(raw: number) {
    if (raw > 26 && raw < 200) this.slowFrames += 1;
    else this.slowFrames = Math.max(0, this.slowFrames - 0.5);
    if (this.slowFrames < 45) return;
    this.slowFrames = 0;
    if (this.ratio > 1) this.ratio = Math.max(1, this.ratio - 0.35);
    else if (this.key.shadow.mapSize.x > 1024) {
      this.key.shadow.mapSize.set(1024, 1024);
      this.key.shadow.map?.dispose();
      this.key.shadow.map = null;
    }
  }

  private quaternion = new Quaternion();
  private scale = new Vector3();
  private matrix = new Matrix4();

  private advance(delta: number) {
    const still = this.reduced.matches;
    this.energy += ((this.options.running() ? 1 : 0) - this.energy) * Math.min(1, delta / 420);
    const ease = Math.min(1, delta / 260);
    this.pointer.sx += ((still ? 0 : this.pointer.x) - this.pointer.sx) * ease;
    this.pointer.sy += ((still ? 0 : this.pointer.y) - this.pointer.sy) * ease;

    // A damped spring gives heavy strikes a camera kick that settles itself.
    const step = delta / 16.7;
    this.kickVelocity += (-this.kick * 0.09 - this.kickVelocity * 0.24) * step;
    this.kick += this.kickVelocity * step;

    this.player?.update(delta, this.energy, still, this.camera.position);
    this.rival?.update(delta, this.energy, still, this.camera.position);

    while (this.pending.length && this.pending[0].at <= this.time) {
      this.impact(this.pending.shift()!.kind);
    }

    this.flashLife = Math.max(0, this.flashLife - delta / 170);
    this.flash.intensity = this.flashLife ** 2 * 0.3;
    this.ringLife = Math.max(0, this.ringLife - delta / 380);
    const spread = 1 - this.ringLife;
    this.ring.visible = this.ringLife > 0;
    this.ring.scale.setScalar(0.05 + (1 - (1 - spread) ** 3) * 0.34);
    this.ring.material.opacity = this.ringLife ** 2 * 0.6;
    this.grid.material.uniforms.pulse.value = this.ringLife;

    for (let i = 0; i < SHARDS; i += 1) {
      const shard = this.shards[i];
      if (shard.life <= 0) continue;
      shard.life -= delta;
      const seconds = delta / 1000;
      shard.velocity.y -= 5.6 * seconds;
      shard.velocity.multiplyScalar(Math.exp(-2.4 * seconds));
      shard.position.addScaledVector(shard.velocity, seconds);
      shard.angle += seconds * 14;
      const t = Math.max(0, shard.life / shard.span);
      this.scale.set(shard.size * t * 2.4, shard.size * t * 0.7, shard.size * t);
      this.matrix.compose(
        shard.position,
        this.quaternion.setFromAxisAngle(shard.spin, shard.angle),
        this.scale,
      );
      this.shardMesh.setMatrixAt(i, this.matrix);
    }
    this.shardMesh.instanceMatrix.needsUpdate = true;
  }

  /** Test hook: how far the striking surface is from the strike point. */
  probe(limb: "leadHand" | "rearHand" | "rearFoot") {
    const tip = this.player?.rig.tip(limb, new Vector3());
    return tip ? tip.sub(this.strike).toArray() : null;
  }

  dispose() {
    this.disposed = true;
    this.stop();
    this.observer.disconnect();
    window.removeEventListener("pointermove", this.onPointer);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.options.canvas.removeEventListener("webglcontextlost", this.onLost);
    this.player?.dispose();
    this.rival?.dispose();
    this.template?.traverse((node) => (node as Mesh).geometry?.dispose());
    for (const material of [...this.materials.values(), ...this.mirrors.values()]) {
      material.dispose();
    }
    this.rivalTrim.dispose();
    this.grid.geometry.dispose();
    this.grid.material.dispose();
    this.shade.material.dispose();
    this.ring.geometry.dispose();
    this.ring.material.dispose();
    this.shardMesh.geometry.dispose();
    this.shardMesh.material.dispose();
    this.shardMesh.dispose();
    this.environment.dispose();
    this.key.shadow.map?.dispose();
    this.renderer.dispose();
  }
}
