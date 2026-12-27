import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { CoreState, PersonalityMode } from './types';
import { warmupShaders } from './shaderWarmup';
import { HoloDrone } from './holoDrone';

const PERSONALITY_IDLE_PALETTES: Record<
  PersonalityMode,
  { primary: THREE.Color; secondary: THREE.Color; glow: number }
> = {
  protocol: {
    primary: new THREE.Color('#28d7ff'),
    secondary: new THREE.Color('#3b82f6'),
    glow: 1.0,
  },
  overclocked: {
    primary: new THREE.Color('#ff8c1a'),
    secondary: new THREE.Color('#f43f5e'),
    glow: 1.24,
  },
  analytical: {
    primary: new THREE.Color('#a855f7'),
    secondary: new THREE.Color('#10b981'),
    glow: 1.12,
  },
};

const STATE_COLORS: Record<CoreState, { primary: THREE.Color; secondary: THREE.Color; glow: number }> = {
  idle: {
    primary: new THREE.Color('#28d7ff'),
    secondary: new THREE.Color('#ffaa33'),
    glow: 1.0,
  },
  listening: {
    primary: new THREE.Color('#38e2ff'),
    secondary: new THREE.Color('#7dd3fc'),
    glow: 1.4,
  },
  reasoning: {
    primary: new THREE.Color('#7c3aed'),
    secondary: new THREE.Color('#ffb347'),
    glow: 1.62,
  },
  complete: {
    primary: new THREE.Color('#10b981'),
    secondary: new THREE.Color('#6ee7b7'),
    glow: 1.5,
  },
  approval: {
    primary: new THREE.Color('#ff9800'),
    secondary: new THREE.Color('#f43f5e'),
    glow: 1.35,
  },
};

export interface CoreTransformInfo {
  scale: number;
  rotX: number;
  rotY: number;
  gesturing: boolean;
}

export class CoreScene {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;

  private coreGroup: THREE.Group;
  private ringGroupA: THREE.Group;
  private ringGroupB: THREE.Group;
  private ringGroupC: THREE.Group;
  private waveformGroup: THREE.Group;
  private holoDrone: HoloDrone;

  private coreMaterial: THREE.ShaderMaterial;
  private auraMaterial: THREE.ShaderMaterial;
  private particleMaterial: THREE.ShaderMaterial;
  private amberBurstMaterial: THREE.ShaderMaterial;
  private holoGridMaterial: THREE.ShaderMaterial;
  private waveformMaterials: THREE.ShaderMaterial[] = [];
  private ringMaterials: THREE.MeshBasicMaterial[] = [];
  private lineMaterials: THREE.LineBasicMaterial[] = [];
  private shockwaveMesh: THREE.Mesh;
  private shockwaveMat: THREE.MeshBasicMaterial;
  private shockwaveProgress = 1.0;

  // Holographic gesture scale-telemetry feedback ring
  private gestureRingMesh: THREE.Mesh;
  private gestureRingMat: THREE.MeshBasicMaterial;
  private gestureGlow = 0.0;

  private elapsed = 0;
  private targetState: CoreState = 'idle';
  private personalityMode: PersonalityMode = 'protocol';
  private currentPrimary = new THREE.Color('#28d7ff');
  private currentSecondary = new THREE.Color('#ffaa33');
  private currentGlow = 1.0;
  private waveformMorph = 0.1;
  private targetWaveformMorph = 0.1;
  private voiceEnergy = 0.0;
  private targetVoiceEnergy = 0.0;
  private micSensitivity = 1.0;
  private reasoningMix = 0.0;
  private listeningMix = 0.0;
  private completeMix = 0.0;
  private amberBurstEnergy = 0.0;

  // Spatial gesture system: 3D rotation with momentum/inertia + pinch/wheel scaling
  private pointerX = 0;
  private pointerY = 0;
  private activePointers = new Map<number, { x: number; y: number }>();
  private isDragging = false;
  private lastDragX = 0;
  private lastDragY = 0;
  private lastPinchDist = 0;

  private coreRotX = 0;
  private coreRotY = 0;
  private rotVelX = 0;
  private rotVelY = 0;
  private currentCoreScale = 1.0;
  private targetCoreScale = 1.0;
  private onTransformChangeCb: ((info: CoreTransformInfo) => void) | null = null;

  private onResizeBound: () => void;
  private contextLost = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.renderer.setPixelRatio(dpr);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#030509');
    this.scene.fog = new THREE.FogExp2('#030509', 0.042);

    this.camera = new THREE.PerspectiveCamera(46, window.innerWidth / Math.max(window.innerHeight, 1), 0.1, 100);
    this.camera.position.set(0, 0.16, 8.1);

    // Post-processing pipeline (single composer for all renderers, half-res bloom)
    this.composer = new EffectComposer(this.renderer);
    const renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, window.innerWidth / 2), Math.max(1, window.innerHeight / 2)),
      0.38,
      0.46,
      0.83
    );
    const outputPass = new OutputPass();
    this.composer.addPass(renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(outputPass);

    // Root groups
    this.coreGroup = new THREE.Group();
    this.ringGroupA = new THREE.Group();
    this.ringGroupB = new THREE.Group();
    this.ringGroupC = new THREE.Group();
    this.waveformGroup = new THREE.Group();
    this.coreGroup.add(this.ringGroupA, this.ringGroupB, this.ringGroupC);
    this.scene.add(this.coreGroup);
    this.scene.add(this.waveformGroup);

    // 1. Incandescent Plasma Nucleus
    this.coreMaterial = this.createPlasmaCoreMaterial();
    const coreGeo = new THREE.IcosahedronGeometry(0.95, 5);
    const coreMesh = new THREE.Mesh(coreGeo, this.coreMaterial);
    this.coreGroup.add(coreMesh);

    // 1b. Volumetric Reactive Fresnel Aura Shell (cyan idle -> deep violet + amber calculation)
    this.auraMaterial = this.createAuraShellMaterial();
    const auraGeo = new THREE.SphereGeometry(1.56, 40, 28);
    const auraMesh = new THREE.Mesh(auraGeo, this.auraMaterial);
    this.coreGroup.add(auraMesh);

    // Inner bright filament wireframe shell
    const innerCageGeo = new THREE.IcosahedronGeometry(1.18, 2);
    const innerCageMat = new THREE.MeshBasicMaterial({
      color: '#38e2ff',
      wireframe: true,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.ringMaterials.push(innerCageMat);
    this.ringGroupA.add(new THREE.Mesh(innerCageGeo, innerCageMat));

    // 2. Intricate Concentric HUD Rings & Radial Ticks
    this.buildHudRings();

    // 2b. Holographic Gesture Scale Feedback Ring
    const gestureGeo = new THREE.RingGeometry(2.82, 2.91, 96);
    this.gestureRingMat = new THREE.MeshBasicMaterial({
      color: '#38e2ff',
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.gestureRingMesh = new THREE.Mesh(gestureGeo, this.gestureRingMat);
    this.coreGroup.add(this.gestureRingMesh);

    // 3. Orbital Kinetic Particle Field (2,200 glowing GPU particles)
    this.particleMaterial = this.createParticleField();

    // 3b. Reactive Amber Particle Bursts & Calculation Aura (650 GPU-driven amber sparks)
    this.amberBurstMaterial = this.createAmberBurstField();

    // 4. Multi-Colored Spectrum Waveform Ribbons (with reactive deep violet + amber calculation shift)
    this.buildSpectrumWaveforms();

    // 5. Shockwave Lock-In Ring
    const shockGeo = new THREE.RingGeometry(1.0, 1.08, 96);
    this.shockwaveMat = new THREE.MeshBasicMaterial({
      color: '#10b981',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.shockwaveMesh = new THREE.Mesh(shockGeo, this.shockwaveMat);
    this.scene.add(this.shockwaveMesh);

    // 6. Holographic Workspace Projection Grid & Emitter Deck
    this.holoGridMaterial = this.buildHoloProjectionGrid();

    // 7. Hovering Holographic Assistant Drone
    this.holoDrone = new HoloDrone();
    this.scene.add(this.holoDrone.root);

    // 8. Subtle Ambient Starfield / Spatial Depth Dust
    this.buildBackdropDust();

    // Resize & Input Listeners
    this.onResizeBound = () => this.resize();
    window.addEventListener('resize', this.onResizeBound);
    this.bindGestureInteractions();

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.resize();
    });

    this.resize();
  }

  public async warmup(): Promise<void> {
    await warmupShaders({
      renderer: this.renderer,
      scene: this.scene,
      camera: this.camera,
      composer: this.composer,
    });
  }

  private createPlasmaCoreMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uPrimary: { value: new THREE.Color('#28d7ff') },
        uSecondary: { value: new THREE.Color('#ffaa33') },
        uReasoning: { value: 0 },
        uVoice: { value: 0 },
        uBurst: { value: 0 },
        uGlow: { value: 1.0 },
      },
      vertexShader: `
        uniform float uTime;
        uniform float uVoice;
        uniform float uReasoning;
        uniform float uBurst;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vPos;

        float waveNoise(vec3 p) {
          return sin(p.x * 3.1 + uTime * 1.6) * cos(p.y * 3.4 - uTime * 1.4) * sin(p.z * 3.2 + uTime * 1.8);
        }

        void main() {
          vPos = position;
          float idlePulse = sin(uTime * 1.8) * 0.02;
          float voiceDisp = min(uVoice, 1.15);
          float amp = 0.045 + voiceDisp * 0.11 + uReasoning * 0.09 + uBurst * 0.05;
          float disp = waveNoise(position * (2.2 + uReasoning * 1.1)) * amp + idlePulse;
          vec3 displaced = position + normal * disp;
          vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uPrimary;
        uniform vec3 uSecondary;
        uniform float uReasoning;
        uniform float uVoice;
        uniform float uBurst;
        uniform float uGlow;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vPos;

        void main() {
          float ndotv = clamp(dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0);
          float fresnel = pow(1.0 - ndotv, 2.3);

          float swirl = sin(vPos.x * 7.5 + uTime * (2.2 + uReasoning * 2.0)) *
                        cos(vPos.y * 6.8 - uTime * (1.8 + uReasoning * 1.6)) +
                        sin(vPos.z * 8.2 + uTime * 2.6) * 0.55;
          float filament = smoothstep(0.14, 0.92, abs(swirl));

          vec3 deepViolet = vec3(0.46, 0.12, 0.98);
          vec3 amberFlare = vec3(1.0, 0.72, 0.24);
          vec3 hotCore = mix(vec3(0.75, 0.96, 1.0), amberFlare, clamp(uReasoning * 0.85 + uBurst * 0.5, 0.0, 1.0));

          vec3 col = mix(uPrimary, uSecondary, clamp(fresnel * 0.58 + filament * 0.35, 0.0, 1.0));
          // Deep violet plasma shift during voice calculation & reasoning
          col = mix(col, deepViolet, uReasoning * (0.68 - filament * 0.25));
          // Incandescent amber core veins during calculation
          col = mix(col, amberFlare, (uReasoning * 0.55 + uBurst * 0.45) * smoothstep(0.45, 0.95, filament));
          col = mix(col * 0.72, hotCore, filament * 0.48 + pow(ndotv, 3.6) * (0.42 + uVoice * 0.28 + uBurst * 0.22));

          float calmPulse = 0.92 + 0.08 * sin(uTime * 2.1);
          float alpha = clamp(0.2 + fresnel * 0.62 + filament * 0.32, 0.0, 0.88);
          gl_FragColor = vec4(col * (0.86 * uGlow * calmPulse), alpha);
        }
      `,
    });
  }

  private createAuraShellMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.FrontSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uPrimary: { value: new THREE.Color('#28d7ff') },
        uReasoning: { value: 0 },
        uVoice: { value: 0 },
        uBurst: { value: 0 },
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vPos;
        void main() {
          vPos = position;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uPrimary;
        uniform float uReasoning;
        uniform float uVoice;
        uniform float uBurst;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vPos;

        void main() {
          float ndotv = clamp(dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0);
          float rim = pow(1.0 - ndotv, 3.2);
          float shimmer = 0.5 + 0.5 * sin(vPos.y * 5.0 - uTime * 3.4 + vPos.x * 3.5);

          vec3 violetAura = vec3(0.54, 0.18, 1.0);
          vec3 amberAura = vec3(1.0, 0.68, 0.18);
          vec3 baseCol = mix(uPrimary, violetAura, uReasoning * 0.85);
          vec3 col = mix(baseCol, amberAura, clamp((uReasoning * 0.45 + uBurst * 0.65) * shimmer, 0.0, 1.0));

          float intensity = 0.16 + uVoice * 0.22 + uReasoning * 0.34 + uBurst * 0.32;
          gl_FragColor = vec4(col * 1.15, rim * intensity);
        }
      `,
    });
  }

  private buildHudRings(): void {
    const addArcRing = (
      parent: THREE.Group,
      innerR: number,
      outerR: number,
      arcCount: number,
      gapRatio: number,
      opacity: number,
      tiltX: number,
      tiltY: number
    ) => {
      const subGroup = new THREE.Group();
      subGroup.rotation.set(tiltX, tiltY, 0);
      const step = (Math.PI * 2) / arcCount;
      const mat = new THREE.MeshBasicMaterial({
        color: '#28d7ff',
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.ringMaterials.push(mat);

      for (let i = 0; i < arcCount; i++) {
        const thetaLength = step * (1 - gapRatio);
        const geo = new THREE.RingGeometry(innerR, outerR, 28, 1, i * step, thetaLength);
        const mesh = new THREE.Mesh(geo, mat);
        subGroup.add(mesh);
      }
      parent.add(subGroup);
    };

    // Segmented concentric holographic arcs
    addArcRing(this.ringGroupA, 1.48, 1.56, 6, 0.24, 0.72, 0.12, -0.08);
    addArcRing(this.ringGroupA, 1.66, 1.70, 12, 0.35, 0.48, 0.12, -0.08);
    addArcRing(this.ringGroupB, 1.92, 2.02, 4, 0.32, 0.65, -0.22, 0.18);
    addArcRing(this.ringGroupB, 2.15, 2.21, 8, 0.42, 0.42, 0.35, -0.25);
    addArcRing(this.ringGroupC, 2.42, 2.48, 3, 0.38, 0.54, 0.08, 0.05);
    addArcRing(this.ringGroupC, 2.66, 2.70, 16, 0.55, 0.36, -0.06, 0.12);

    // Radial telemetry ticks around radius 1.76 and 2.26
    const tickPositions: number[] = [];
    const buildTicks = (radius: number, count: number, len: number, zSpread: number) => {
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2;
        const longTick = i % 6 === 0 ? len * 2.1 : len;
        const z = (i % 2 === 0 ? 1 : -1) * zSpread;
        tickPositions.push(
          Math.cos(a) * radius,
          Math.sin(a) * radius,
          z,
          Math.cos(a) * (radius + longTick),
          Math.sin(a) * (radius + longTick),
          z
        );
      }
    };
    buildTicks(1.76, 72, 0.07, 0.04);
    buildTicks(2.26, 96, 0.09, 0.08);

    const tickGeo = new THREE.BufferGeometry();
    tickGeo.setAttribute('position', new THREE.Float32BufferAttribute(tickPositions, 3));
    const tickMat = new THREE.LineBasicMaterial({
      color: '#ffcc66',
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.lineMaterials.push(tickMat);
    this.ringGroupB.add(new THREE.LineSegments(tickGeo, tickMat));

    // Tilted 3D gyroscopic orbital ellipses
    const orbitRadii = [1.58, 2.05, 2.52];
    orbitRadii.forEach((r, idx) => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 96; i++) {
        const a = (i / 96) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: idx === 1 ? '#38e2ff' : '#ffb84d',
        transparent: true,
        opacity: idx === 1 ? 0.36 : 0.44,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.lineMaterials.push(mat);
      const line = new THREE.Line(geo, mat);
      line.rotation.set(0.55 * (idx + 1), 0.72 * (idx - 1), 0.3 * idx);
      (idx % 2 === 0 ? this.ringGroupA : this.ringGroupC).add(line);
    });
  }

  private createParticleField(): THREE.ShaderMaterial {
    const count = 2200;
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      const band = i % 3;
      const radius =
        band === 0
          ? 1.05 + Math.random() * 0.55
          : band === 1
            ? 1.62 + Math.random() * 0.78
            : 2.35 + Math.random() * 0.65;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const flatten = band === 2 ? 0.42 : 0.88;

      positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = radius * Math.sin(phi) * Math.sin(theta);
      positions[i * 3 + 2] = radius * Math.cos(phi) * flatten;

      seeds[i * 3] = Math.random();
      seeds[i * 3 + 1] = 0.5 + Math.random() * 1.5;
      seeds[i * 3 + 2] = Math.random() * Math.PI * 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uPrimary: { value: new THREE.Color('#28d7ff') },
        uSecondary: { value: new THREE.Color('#ffb338') },
        uReasoning: { value: 0 },
        uVoice: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
      },
      vertexShader: `
        attribute vec3 aSeed;
        uniform float uTime;
        uniform float uReasoning;
        uniform float uVoice;
        uniform float uPixelRatio;
        varying float vSeed;
        varying float vAlpha;

        void main() {
          vSeed = aSeed.x;
          float speed = (0.28 + aSeed.y * 0.25) * (1.0 + uReasoning * 2.5 + uVoice * 0.85);
          float angle = uTime * speed + aSeed.z;
          float c = cos(angle * 0.45);
          float s = sin(angle * 0.45);

          vec3 p = position;
          vec2 rot = mat2(c, -s, s, c) * p.xy;
          p.xy = rot;
          p.z += sin(uTime * 1.6 + aSeed.z) * (0.08 + uVoice * 0.24 + uReasoning * 0.12);

          float expand = 1.0 + uVoice * 0.25 + uReasoning * 0.14 * sin(uTime * 4.2 + aSeed.z);
          p *= expand;

          vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          float ptSize = (12.0 + aSeed.y * 14.0) * (1.0 + uVoice * 0.35 + uReasoning * 0.25) * uPixelRatio / max(-mvPosition.z, 1.0);
          gl_PointSize = clamp(ptSize, 1.5, 16.0);
          vAlpha = 0.45 + 0.55 * sin(uTime * 2.4 + aSeed.z);
        }
      `,
      fragmentShader: `
        uniform vec3 uPrimary;
        uniform vec3 uSecondary;
        uniform float uReasoning;
        varying float vSeed;
        varying float vAlpha;

        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float d = length(uv);
          if (d > 0.5) discard;
          float soft = pow(1.0 - d * 2.0, 2.2);

          vec3 deepViolet = vec3(0.56, 0.20, 1.0);
          vec3 warmAmber = vec3(1.0, 0.72, 0.22);
          vec3 col = mix(uPrimary, uSecondary, smoothstep(0.25, 0.85, vSeed));
          // During calculation: deep violet orbital particles with bright amber edge sparks
          vec3 calcCol = mix(deepViolet, warmAmber, smoothstep(0.62, 0.94, vSeed));
          col = mix(col, calcCol, uReasoning * 0.9);

          gl_FragColor = vec4(col * 1.4, soft * vAlpha * 0.9);
        }
      `,
    });

    const points = new THREE.Points(geo, mat);
    this.coreGroup.add(points);
    return mat;
  }

  private createAmberBurstField(): THREE.ShaderMaterial {
    const count = 650;
    const dirs = new Float32Array(count * 3);
    const meta = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      dirs[i * 3] = Math.sin(phi) * Math.cos(theta);
      dirs[i * 3 + 1] = Math.sin(phi) * Math.sin(theta);
      dirs[i * 3 + 2] = Math.cos(phi) * 0.75;

      meta[i * 3] = Math.random(); // radial phase offset
      meta[i * 3 + 1] = 0.6 + Math.random() * 1.4; // speed / size
      meta[i * 3 + 2] = Math.random() * Math.PI * 2; // swirl angle
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(dirs, 3));
    geo.setAttribute('aMeta', new THREE.BufferAttribute(meta, 3));

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uReasoning: { value: 0 },
        uBurst: { value: 0 },
        uVoice: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
      },
      vertexShader: `
        attribute vec3 aMeta;
        uniform float uTime;
        uniform float uReasoning;
        uniform float uBurst;
        uniform float uVoice;
        uniform float uPixelRatio;
        varying float vLife;
        varying float vHot;

        void main() {
          float burstAmt = clamp(uReasoning * 0.95 + uBurst * 1.1 + uVoice * 0.25, 0.0, 1.25);
          float cycle = fract(uTime * (0.48 + aMeta.y * 0.35) + aMeta.x);
          vLife = cycle;
          vHot = aMeta.y * 0.5;

          // Radial amber burst expanding from the core shell outward
          float radius = 1.02 + cycle * (1.85 + uBurst * 0.95 + uReasoning * 0.55);
          float swirl = uTime * (0.9 + aMeta.y * 0.5) + aMeta.z;
          float c = cos(swirl * 0.35);
          float s = sin(swirl * 0.35);

          vec3 p = normalize(position) * radius;
          p.xy = mat2(c, -s, s, c) * p.xy;

          vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mvPos;

          float fade = sin(cycle * 3.14159);
          float size = (10.0 + aMeta.y * 12.0) * fade * burstAmt * uPixelRatio / max(-mvPos.z, 1.0);
          gl_PointSize = clamp(size, 0.0, 20.0);
        }
      `,
      fragmentShader: `
        uniform float uReasoning;
        uniform float uBurst;
        uniform float uVoice;
        varying float vLife;
        varying float vHot;

        void main() {
          float burstAmt = clamp(uReasoning * 0.95 + uBurst * 1.15 + uVoice * 0.2, 0.0, 1.0);
          if (burstAmt < 0.02) discard;

          vec2 uv = gl_PointCoord - 0.5;
          float d = length(uv);
          if (d > 0.5) discard;
          float core = pow(1.0 - d * 2.0, 2.0);

          vec3 amberDeep = vec3(1.0, 0.56, 0.10);
          vec3 amberGold = vec3(1.0, 0.84, 0.42);
          vec3 col = mix(amberDeep, amberGold, clamp(core * 0.75 + vHot * 0.25, 0.0, 1.0));

          float lifeAlpha = sin(vLife * 3.14159);
          gl_FragColor = vec4(col * 1.65, core * lifeAlpha * burstAmt * 0.92);
        }
      `,
    });

    const points = new THREE.Points(geo, mat);
    this.coreGroup.add(points);
    return mat;
  }

  private buildSpectrumWaveforms(): void {
    const ribbonCount = 16;
    const segments = 128;

    for (let r = 0; r < ribbonCount; r++) {
      const ratio = r / (ribbonCount - 1);
      const geo = new THREE.PlaneGeometry(7.6, 0.045 + (1 - Math.abs(ratio - 0.5) * 2) * 0.035, segments, 1);

      const mat = new THREE.ShaderMaterial({
        transparent: true,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        uniforms: {
          uTime: { value: 0 },
          uMorph: { value: 0.1 },
          uVoice: { value: 0 },
          uReasoning: { value: 0 },
          uComplete: { value: 0 },
          uRibbonIndex: { value: ratio },
        },
        vertexShader: `
          uniform float uTime;
          uniform float uMorph;
          uniform float uVoice;
          uniform float uReasoning;
          uniform float uRibbonIndex;
          varying vec2 vUv;
          varying float vEnv;

          void main() {
            vUv = uv;
            vec3 pos = position;
            float xNorm = (uv.x - 0.5) * 2.0;
            float envelope = exp(-xNorm * xNorm * 2.6);
            vEnv = envelope;

            float phase = uRibbonIndex * 3.8;
            float freq1 = 3.2 + uRibbonIndex * 1.6 + uReasoning * 1.4;
            float freq2 = 6.5 - uRibbonIndex * 2.1 + uReasoning * 2.2;

            float amp = (0.14 + uMorph * 0.92 + uVoice * 0.72 + uReasoning * 0.35) * envelope;
            float speedBoost = 1.0 + uReasoning * 0.65;
            float yWave =
              sin(xNorm * freq1 - uTime * (2.6 + uRibbonIndex * 0.6) * speedBoost + phase) * 0.65 +
              sin(xNorm * freq2 + uTime * 3.8 * speedBoost + phase * 1.4) * 0.35;

            pos.y += yWave * amp;
            pos.z += (uRibbonIndex - 0.5) * 0.95 + cos(xNorm * 4.0 + uTime * 2.2 + phase) * 0.28 * envelope * uMorph;

            gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uMorph;
          uniform float uVoice;
          uniform float uReasoning;
          uniform float uComplete;
          uniform float uRibbonIndex;
          varying vec2 vUv;
          varying float vEnv;

          vec3 spectrumColor(float t) {
            vec3 cBlue = vec3(0.08, 0.32, 1.0);
            vec3 cCyan = vec3(0.12, 0.92, 1.0);
            vec3 cGreen = vec3(0.14, 0.96, 0.56);
            vec3 cAmber = vec3(1.0, 0.68, 0.16);
            vec3 cOrange = vec3(1.0, 0.34, 0.12);
            vec3 cViolet = vec3(0.58, 0.24, 1.0);

            if (t < 0.22) return mix(cBlue, cCyan, t / 0.22);
            if (t < 0.45) return mix(cCyan, cGreen, (t - 0.22) / 0.23);
            if (t < 0.68) return mix(cGreen, cAmber, (t - 0.45) / 0.23);
            if (t < 0.86) return mix(cAmber, cOrange, (t - 0.68) / 0.18);
            return mix(cOrange, cViolet, (t - 0.86) / 0.14);
          }

          void main() {
            float edgeY = 1.0 - abs(vUv.y - 0.5) * 2.0;
            float coreLine = pow(max(edgeY, 0.0), 1.9);
            float xFade = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);

            float t = fract(uRibbonIndex * 0.92 + vUv.x * 0.48);
            vec3 col = spectrumColor(t);

            // Reactive deep violet + amber calculation shift
            vec3 deepViolet = vec3(0.48, 0.14, 1.0);
            vec3 brightViolet = vec3(0.76, 0.36, 1.0);
            vec3 amberGlow = vec3(1.0, 0.72, 0.22);
            vec3 calcRibbon = mix(deepViolet, brightViolet, sin(vUv.x * 3.14159));
            calcRibbon = mix(calcRibbon, amberGlow, smoothstep(0.55, 0.95, fract(uRibbonIndex * 2.0 + vUv.x * 0.65)) * 0.72);

            col = mix(col, calcRibbon, uReasoning * 0.88);
            col = mix(col, vec3(0.12, 0.92, 0.58), uComplete * 0.75);
            col = mix(col, vec3(1.0, 0.96, 0.88), vEnv * coreLine * 0.16 * uMorph);

            float alpha = coreLine * xFade * (0.09 + uMorph * 0.38 + uVoice * 0.15 + uReasoning * 0.16);
            gl_FragColor = vec4(col * (0.98 + uMorph * 0.38 + uReasoning * 0.22), clamp(alpha, 0.0, 0.82));
          }
        `,
      });

      this.waveformMaterials.push(mat);
      const mesh = new THREE.Mesh(geo, mat);
      this.waveformGroup.add(mesh);
    }
  }

  private buildHoloProjectionGrid(): THREE.ShaderMaterial {
    const gridGeo = new THREE.PlaneGeometry(24, 24, 1, 1);
    gridGeo.rotateX(-Math.PI / 2);

    const gridMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uPrimary: { value: new THREE.Color('#28d7ff') },
        uSecondary: { value: new THREE.Color('#a855f7') },
        uVoice: { value: 0 },
        uReasoning: { value: 0 },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uPrimary;
        uniform vec3 uSecondary;
        uniform float uVoice;
        uniform float uReasoning;
        varying vec3 vWorldPos;

        void main() {
          vec2 p = vWorldPos.xz;
          float dist = length(p);
          float radialFade = exp(-dist * dist * 0.028);

          // Crisp holographic cartesian grid
          vec2 g = abs(fract(p * 1.15 - 0.5) - 0.5) / max(fwidth(p * 1.15), 0.001);
          float line = 1.0 - min(min(g.x, g.y), 1.0);

          // Polar emitter rings centered beneath the Knull core
          float polar = abs(sin(dist * 3.14159 - uTime * (1.2 + uReasoning * 1.6)));
          float ring = smoothstep(0.965, 0.998, polar) * exp(-dist * 0.16);

          // Sweeping holographic telemetry scan wave
          float scanWave = exp(-pow(dist - mod(uTime * (2.1 + uReasoning * 1.4), 10.5), 2.0) * 1.8);

          vec3 col = mix(uPrimary, uSecondary, clamp(uReasoning * 0.72 + scanWave * 0.45, 0.0, 1.0));
          float alpha = (line * 0.15 + ring * 0.34 + scanWave * (0.22 + uVoice * 0.18)) * radialFade;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(col * (1.05 + uVoice * 0.3), clamp(alpha, 0.0, 0.55));
        }
      `,
    });

    const gridMesh = new THREE.Mesh(gridGeo, gridMat);
    gridMesh.position.y = -2.42;
    this.scene.add(gridMesh);

    // Subtle holographic emitter base ring directly below core
    const emitterGeo = new THREE.RingGeometry(1.35, 1.44, 64);
    emitterGeo.rotateX(-Math.PI / 2);
    const emitterMat = new THREE.MeshBasicMaterial({
      color: '#38e2ff',
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.ringMaterials.push(emitterMat);
    const emitterMesh = new THREE.Mesh(emitterGeo, emitterMat);
    emitterMesh.position.y = -2.4;
    this.scene.add(emitterMesh);

    return gridMat;
  }

  private buildBackdropDust(): void {
    const count = 420;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 24;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 14;
      pos[i * 3 + 2] = -4 - Math.random() * 14;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: '#6b8bbd',
      size: 0.055,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
    this.scene.add(new THREE.Points(geo, mat));
  }

  private getPinchDistance(): number {
    const pts = Array.from(this.activePointers.values());
    if (pts.length < 2) return 0;
    const dx = pts[0].x - pts[1].x;
    const dy = pts[0].y - pts[1].y;
    return Math.hypot(dx, dy);
  }

  private emitTransformChange(gesturing: boolean): void {
    if (this.onTransformChangeCb) {
      this.onTransformChangeCb({
        scale: this.targetCoreScale,
        rotX: this.coreRotX,
        rotY: this.coreRotY,
        gesturing,
      });
    }
  }

  private bindGestureInteractions(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.activePointers.size === 1) {
        this.isDragging = true;
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
        this.rotVelX = 0;
        this.rotVelY = 0;
        this.gestureGlow = Math.max(this.gestureGlow, 0.55);
      } else if (this.activePointers.size === 2) {
        // Switch cleanly into two-finger pinch resize mode
        this.isDragging = false;
        this.lastPinchDist = this.getPinchDistance();
        this.gestureGlow = 1.0;
      }
      this.emitTransformChange(true);
    });

    window.addEventListener('pointermove', (e) => {
      const nx = (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
      const ny = (e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1;
      this.pointerX = nx;
      this.pointerY = ny;

      if (this.activePointers.has(e.pointerId)) {
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      // Two-finger touch pinch to resize core
      if (this.activePointers.size >= 2) {
        const dist = this.getPinchDistance();
        if (this.lastPinchDist > 8 && dist > 8) {
          const ratio = dist / this.lastPinchDist;
          this.targetCoreScale = THREE.MathUtils.clamp(this.targetCoreScale * ratio, 0.5, 2.0);
          this.gestureGlow = 1.0;
          this.emitTransformChange(true);
        }
        this.lastPinchDist = dist;
        return;
      }

      // Single-pointer drag to rotate core freely in 3D space with momentum
      if (this.isDragging && this.activePointers.has(e.pointerId)) {
        const dx = e.clientX - this.lastDragX;
        const dy = e.clientY - this.lastDragY;
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;

        const deltaY = dx * 0.0085;
        const deltaX = dy * 0.0085;
        this.coreRotY += deltaY;
        this.coreRotX = THREE.MathUtils.clamp(this.coreRotX + deltaX, -1.35, 1.35);

        // Smooth angular velocity for silky momentum/inertia on release
        this.rotVelY = THREE.MathUtils.lerp(this.rotVelY, deltaY * 42, 0.55);
        this.rotVelX = THREE.MathUtils.lerp(this.rotVelX, deltaX * 42, 0.55);
        this.gestureGlow = Math.max(this.gestureGlow, 0.72);
        this.emitTransformChange(true);
      }
    });

    const endPointer = (e: PointerEvent) => {
      if (!this.activePointers.has(e.pointerId)) return;
      this.activePointers.delete(e.pointerId);

      if (this.activePointers.size === 1) {
        const remaining = Array.from(this.activePointers.values())[0];
        this.isDragging = true;
        this.lastDragX = remaining.x;
        this.lastDragY = remaining.y;
        this.lastPinchDist = 0;
      } else if (this.activePointers.size === 0) {
        this.isDragging = false;
        this.lastPinchDist = 0;
        this.emitTransformChange(false);
      }
    };

    window.addEventListener('pointerup', endPointer);
    window.addEventListener('pointercancel', endPointer);

    // Mouse wheel & trackpad pinch-to-zoom on canvas to resize the 3D core
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        // Trackpad pinch sets ctrlKey=true with smaller deltaY; mouse wheel has larger deltaY
        const sensitivity = e.ctrlKey ? 0.008 : 0.0014;
        const delta = -e.deltaY * sensitivity;
        this.targetCoreScale = THREE.MathUtils.clamp(this.targetCoreScale + delta, 0.5, 2.0);
        this.gestureGlow = 1.0;
        this.emitTransformChange(true);
      },
      { passive: false }
    );
  }

  public setOnTransformChange(cb: (info: CoreTransformInfo) => void): void {
    this.onTransformChangeCb = cb;
  }

  public setMicSensitivity(value: number): void {
    this.micSensitivity = THREE.MathUtils.clamp(value, 0.1, 3.0);
  }

  public setCoreScale(scale: number): number {
    this.targetCoreScale = THREE.MathUtils.clamp(Math.round(scale * 100) / 100, 0.5, 2.0);
    this.gestureGlow = 0.95;
    this.emitTransformChange(false);
    return this.targetCoreScale;
  }

  public adjustCoreScale(delta: number): number {
    return this.setCoreScale(this.targetCoreScale + delta);
  }

  public getCoreScale(): number {
    return Number(this.targetCoreScale.toFixed(2));
  }

  public setCoreRotation(rotX: number, rotY: number): void {
    this.coreRotX = THREE.MathUtils.clamp(rotX, -1.35, 1.35);
    this.coreRotY = rotY;
    this.rotVelX = 0;
    this.rotVelY = 0;
    this.gestureGlow = 0.85;
    this.emitTransformChange(false);
  }

  public applyHandRotation(deltaY: number, deltaX: number): void {
    this.coreRotY += deltaY;
    this.coreRotX = THREE.MathUtils.clamp(this.coreRotX + deltaX, -1.35, 1.35);
    this.rotVelY = THREE.MathUtils.lerp(this.rotVelY, deltaY * 14, 0.4);
    this.rotVelX = THREE.MathUtils.lerp(this.rotVelX, deltaX * 14, 0.4);
    this.gestureGlow = Math.max(this.gestureGlow, 0.9);
    this.emitTransformChange(true);
  }

  public setPersonalityMode(mode: PersonalityMode): void {
    if (this.personalityMode !== mode) {
      this.personalityMode = mode;
      const pal = PERSONALITY_IDLE_PALETTES[mode];
      this.triggerShockwave(`#${pal.primary.getHexString()}`);
      if (mode === 'overclocked') {
        this.triggerAmberBurst(1.1);
      }
    }
  }

  public getCoreRotation(): { x: number; y: number } {
    return {
      x: Number(this.coreRotX.toFixed(3)),
      y: Number(this.coreRotY.toFixed(3)),
    };
  }

  public resetCoreTransform(): void {
    this.targetCoreScale = 1.0;
    this.coreRotX = 0;
    this.coreRotY = 0;
    this.rotVelX = 0;
    this.rotVelY = 0;
    this.gestureGlow = 0.9;
    this.triggerShockwave('#38e2ff');
    this.emitTransformChange(false);
  }

  public getDronePosition(): { x: number; y: number; z: number } {
    return this.holoDrone.getPosition();
  }

  public setCoreState(state: CoreState): void {
    if (this.targetState !== state) {
      this.targetState = state;
      if (state === 'complete') {
        this.triggerShockwave('#10b981');
      } else if (state === 'listening') {
        this.triggerShockwave('#38e2ff');
      } else if (state === 'reasoning') {
        this.triggerAmberBurst(1.0);
        this.triggerShockwave('#a855f7');
      } else if (state === 'approval') {
        this.triggerAmberBurst(0.75);
      }
    }
  }

  public triggerAmberBurst(intensity = 1.0): void {
    this.amberBurstEnergy = Math.min(1.4, Math.max(this.amberBurstEnergy, intensity));
  }

  public setVoiceEnergy(level: number, morphActive: boolean): void {
    this.targetVoiceEnergy = THREE.MathUtils.clamp(level, 0, 1.9);
    // Keep subtle audio-wave visibility proportional to mic sensitivity even in idle
    const sensFloor = THREE.MathUtils.clamp((this.micSensitivity - 0.1) * 0.14, 0.04, 0.42);
    this.targetWaveformMorph = morphActive ? Math.min(1.35, 0.72 + this.micSensitivity * 0.24) : sensFloor;
  }

  public triggerShockwave(hexColor: string): void {
    this.shockwaveProgress = 0.0;
    this.shockwaveMat.color.set(hexColor);
  }

  public resize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.position.z = w < h ? 9.6 : 8.1;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(Math.max(1, Math.floor(w / 2)), Math.max(1, Math.floor(h / 2)));
  }

  public update(dt: number): void {
    this.elapsed += dt;

    const basePalette =
      this.targetState === 'idle'
        ? PERSONALITY_IDLE_PALETTES[this.personalityMode]
        : STATE_COLORS[this.targetState];
    const modeBias = PERSONALITY_IDLE_PALETTES[this.personalityMode];
    const lerpSpeed = Math.min(1, dt * 4.4);
    const targetPrimary =
      this.targetState === 'idle'
        ? modeBias.primary
        : basePalette.primary.clone().lerp(modeBias.primary, 0.25);
    const targetSecondary =
      this.targetState === 'idle'
        ? modeBias.secondary
        : basePalette.secondary.clone().lerp(modeBias.secondary, 0.25);

    this.currentPrimary.lerp(targetPrimary, lerpSpeed);
    this.currentSecondary.lerp(targetSecondary, lerpSpeed);
    this.currentGlow = THREE.MathUtils.lerp(this.currentGlow, basePalette.glow, lerpSpeed);

    const targetReasoning = this.targetState === 'reasoning' ? 1.0 : 0.0;
    const targetListening = this.targetState === 'listening' ? 1.0 : 0.0;
    const targetComplete = this.targetState === 'complete' ? 1.0 : 0.0;
    this.reasoningMix = THREE.MathUtils.lerp(this.reasoningMix, targetReasoning, lerpSpeed);
    this.listeningMix = THREE.MathUtils.lerp(this.listeningMix, targetListening, lerpSpeed);
    this.completeMix = THREE.MathUtils.lerp(this.completeMix, targetComplete, lerpSpeed);

    // Decay transient amber burst smoothly while sustaining warm glow during reasoning
    this.amberBurstEnergy = Math.max(0, this.amberBurstEnergy - dt * 0.95);
    const effectiveBurst = Math.min(1.4, this.amberBurstEnergy + this.reasoningMix * 0.42);

    const effectiveMorphTarget =
      this.targetState === 'listening'
        ? Math.max(this.targetWaveformMorph, 0.8 + this.micSensitivity * 0.16)
        : this.targetState === 'reasoning'
          ? Math.max(this.targetWaveformMorph, 0.78 + this.micSensitivity * 0.12)
          : this.targetWaveformMorph;

    this.waveformMorph = THREE.MathUtils.lerp(this.waveformMorph, effectiveMorphTarget, Math.min(1, dt * 5.0));
    this.voiceEnergy = THREE.MathUtils.lerp(this.voiceEnergy, this.targetVoiceEnergy, Math.min(1, dt * 10.0));

    // Sensitivity-amplified audio wave energy for orb, rings, and particles
    const reactiveVoice = this.voiceEnergy * (0.55 + this.micSensitivity * 0.45);

    // Update plasma core uniforms
    this.coreMaterial.uniforms.uTime.value = this.elapsed;
    this.coreMaterial.uniforms.uPrimary.value.copy(this.currentPrimary);
    this.coreMaterial.uniforms.uSecondary.value.copy(this.currentSecondary);
    this.coreMaterial.uniforms.uReasoning.value = this.reasoningMix;
    this.coreMaterial.uniforms.uVoice.value = reactiveVoice;
    this.coreMaterial.uniforms.uBurst.value = effectiveBurst;
    this.coreMaterial.uniforms.uGlow.value = this.currentGlow;

    // Update volumetric Fresnel aura uniforms
    this.auraMaterial.uniforms.uTime.value = this.elapsed;
    this.auraMaterial.uniforms.uPrimary.value.copy(this.currentPrimary);
    this.auraMaterial.uniforms.uReasoning.value = this.reasoningMix;
    this.auraMaterial.uniforms.uVoice.value = reactiveVoice;
    this.auraMaterial.uniforms.uBurst.value = effectiveBurst;

    // Update orbital particle field uniforms
    this.particleMaterial.uniforms.uTime.value = this.elapsed;
    this.particleMaterial.uniforms.uPrimary.value.copy(this.currentPrimary);
    this.particleMaterial.uniforms.uSecondary.value.copy(this.currentSecondary);
    this.particleMaterial.uniforms.uReasoning.value = this.reasoningMix;
    this.particleMaterial.uniforms.uVoice.value = reactiveVoice;

    // Update amber calculation burst field uniforms
    this.amberBurstMaterial.uniforms.uTime.value = this.elapsed;
    this.amberBurstMaterial.uniforms.uReasoning.value = this.reasoningMix;
    this.amberBurstMaterial.uniforms.uBurst.value = effectiveBurst;
    this.amberBurstMaterial.uniforms.uVoice.value = reactiveVoice;

    // Update holographic workspace projection grid uniforms
    this.holoGridMaterial.uniforms.uTime.value = this.elapsed;
    this.holoGridMaterial.uniforms.uPrimary.value.copy(this.currentPrimary);
    this.holoGridMaterial.uniforms.uSecondary.value.copy(this.currentSecondary);
    this.holoGridMaterial.uniforms.uVoice.value = reactiveVoice;
    this.holoGridMaterial.uniforms.uReasoning.value = this.reasoningMix;

    // Update spectrum waveforms
    for (const mat of this.waveformMaterials) {
      mat.uniforms.uTime.value = this.elapsed;
      mat.uniforms.uMorph.value = this.waveformMorph;
      mat.uniforms.uVoice.value = reactiveVoice;
      mat.uniforms.uReasoning.value = this.reasoningMix;
      mat.uniforms.uComplete.value = this.completeMix;
    }

    // Tint HUD rings smoothly
    for (let i = 0; i < this.ringMaterials.length; i++) {
      this.ringMaterials[i].color.copy(i % 2 === 0 ? this.currentPrimary : this.currentSecondary);
    }
    for (let i = 0; i < this.lineMaterials.length; i++) {
      this.lineMaterials[i].color.copy(i % 2 === 0 ? this.currentPrimary : this.currentSecondary);
    }

    // Ring rotations accelerate during reasoning/listening & higher mic sensitivity
    const spinMult = 1.0 + this.reasoningMix * 2.8 + reactiveVoice * 1.1;
    this.ringGroupA.rotation.z += dt * 0.24 * spinMult;
    this.ringGroupA.rotation.x = Math.sin(this.elapsed * 0.4) * 0.16;
    this.ringGroupB.rotation.z -= dt * 0.17 * spinMult;
    this.ringGroupB.rotation.y = Math.cos(this.elapsed * 0.35) * 0.22;
    this.ringGroupC.rotation.z += dt * 0.11 * spinMult;

    // Expanding audio-reactive concentric rings driven by listening + mic sensitivity
    const listenWave = Math.sin(this.elapsed * 5.6) * (0.03 + reactiveVoice * 0.045) * (0.35 + this.listeningMix * 0.65);
    const ringScaleA = 1.0 + this.listeningMix * 0.08 + reactiveVoice * 0.13 + listenWave;
    const ringScaleB = 1.0 + this.listeningMix * 0.14 + reactiveVoice * 0.17 - listenWave * 0.8;
    const ringScaleC = 1.0 + this.listeningMix * 0.2 + reactiveVoice * 0.21 + listenWave * 0.6;
    this.ringGroupA.scale.setScalar(ringScaleA);
    this.ringGroupB.scale.setScalar(ringScaleB);
    this.ringGroupC.scale.setScalar(ringScaleC);

    // Smooth core scale interpolation (spatial gesture resize * audio breathing)
    this.currentCoreScale = THREE.MathUtils.lerp(this.currentCoreScale, this.targetCoreScale, Math.min(1, dt * 8.5));
    const idleBreath = Math.sin(this.elapsed * 1.8) * 0.018 * (1.0 - this.reasoningMix);
    const dynamicPulse = 1.0 + idleBreath + this.waveformMorph * 0.09 + reactiveVoice * 0.065;
    this.coreGroup.scale.setScalar(this.currentCoreScale * dynamicPulse);
    this.waveformGroup.scale.setScalar(0.65 + this.currentCoreScale * 0.35);

    // Apply momentum / inertia to spatial 3D rotation when not dragging
    if (!this.isDragging) {
      this.coreRotY += this.rotVelY * dt;
      this.coreRotX = THREE.MathUtils.clamp(this.coreRotX + this.rotVelX * dt, -1.35, 1.35);
      const damping = Math.exp(-3.2 * dt);
      this.rotVelY *= damping;
      this.rotVelX *= damping;
      if (Math.abs(this.rotVelY) < 0.001) this.rotVelY = 0;
      if (Math.abs(this.rotVelX) < 0.001) this.rotVelX = 0;
    }

    const targetRotY = this.coreRotY + this.pointerX * 0.14;
    const targetRotX = this.coreRotX + this.pointerY * 0.09;
    this.coreGroup.rotation.y = THREE.MathUtils.lerp(this.coreGroup.rotation.y, targetRotY, Math.min(1, dt * 11));
    this.coreGroup.rotation.x = THREE.MathUtils.lerp(this.coreGroup.rotation.x, targetRotX, Math.min(1, dt * 11));
    this.waveformGroup.rotation.y = this.coreGroup.rotation.y * 0.48;
    this.waveformGroup.rotation.x = this.coreGroup.rotation.x * 0.42;

    // Holographic gesture feedback ring fade
    this.gestureGlow = Math.max(0, this.gestureGlow - dt * 1.6);
    this.gestureRingMat.opacity = this.gestureGlow * 0.52;
    this.gestureRingMat.color.copy(this.currentPrimary);
    this.gestureRingMesh.rotation.z -= dt * 0.8;

    // Update Hovering Holographic Assistant Drone
    this.holoDrone.update(dt, this.targetState, reactiveVoice, this.currentCoreScale);

    // Shockwave ring expansion
    if (this.shockwaveProgress < 1.0) {
      this.shockwaveProgress = Math.min(1.0, this.shockwaveProgress + dt * 1.25);
      const s = (1.0 + this.shockwaveProgress * 3.4) * this.currentCoreScale;
      this.shockwaveMesh.scale.setScalar(s);
      this.shockwaveMat.opacity = (1.0 - this.shockwaveProgress) * 0.74;
    } else {
      this.shockwaveMat.opacity = 0;
    }
  }

  public render(): void {
    if (this.contextLost) return;
    this.composer.render();
  }

  public dispose(): void {
    window.removeEventListener('resize', this.onResizeBound);
    this.renderer.dispose();
  }
}
