import * as THREE from 'three';
import type { CoreState } from './types';

interface DronePalette {
  hull: THREE.Color;
  accent: THREE.Color;
  beam: THREE.Color;
  orbitSpeed: number;
  bobAmp: number;
  beamOpacity: number;
}

const DRONE_PALETTES: Record<CoreState, DronePalette> = {
  idle: {
    hull: new THREE.Color('#38e2ff'),
    accent: new THREE.Color('#7dd3fc'),
    beam: new THREE.Color('#28d7ff'),
    orbitSpeed: 0.42,
    bobAmp: 0.16,
    beamOpacity: 0.18,
  },
  listening: {
    hull: new THREE.Color('#67e8f9'),
    accent: new THREE.Color('#e0f2fe'),
    beam: new THREE.Color('#38e2ff'),
    orbitSpeed: 0.65,
    bobAmp: 0.11,
    beamOpacity: 0.36,
  },
  reasoning: {
    hull: new THREE.Color('#a855f7'),
    accent: new THREE.Color('#ffb347'),
    beam: new THREE.Color('#c084fc'),
    orbitSpeed: 1.18,
    bobAmp: 0.22,
    beamOpacity: 0.56,
  },
  approval: {
    hull: new THREE.Color('#ffb347'),
    accent: new THREE.Color('#fb7185'),
    beam: new THREE.Color('#ff9800'),
    orbitSpeed: 0.34,
    bobAmp: 0.12,
    beamOpacity: 0.44,
  },
  complete: {
    hull: new THREE.Color('#10b981'),
    accent: new THREE.Color('#6ee7b7'),
    beam: new THREE.Color('#34d399'),
    orbitSpeed: 0.55,
    bobAmp: 0.18,
    beamOpacity: 0.32,
  },
};

export class HoloDrone {
  public readonly root: THREE.Group;

  private bodyGroup: THREE.Group;
  private thrusterRingA: THREE.Mesh;
  private thrusterRingB: THREE.Mesh;
  private eyeMesh: THREE.Mesh;
  private wingLeft: THREE.Mesh;
  private wingRight: THREE.Mesh;
  private beamMesh: THREE.Mesh;
  private trailPoints: THREE.Points;

  private hullMat: THREE.ShaderMaterial;
  private wireMat: THREE.MeshBasicMaterial;
  private ringMat: THREE.MeshBasicMaterial;
  private eyeMat: THREE.MeshBasicMaterial;
  private beamMat: THREE.ShaderMaterial;
  private trailMat: THREE.PointsMaterial;

  private orbitAngle = 0.85;
  private elapsed = 0;
  private currentHull = new THREE.Color('#38e2ff');
  private currentAccent = new THREE.Color('#7dd3fc');
  private currentBeam = new THREE.Color('#28d7ff');
  private currentOrbitSpeed = 0.42;
  private currentBeamOpacity = 0.18;
  private completePulse = 0;
  private lastState: CoreState = 'idle';

  private prevPos = new THREE.Vector3(3.1, 0.7, 1.2);
  private targetPos = new THREE.Vector3(3.1, 0.7, 1.2);
  private coreOrigin = new THREE.Vector3(0, 0, 0);
  private upVec = new THREE.Vector3(0, 1, 0);

  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'HoloAssistantDrone';

    this.bodyGroup = new THREE.Group();
    this.root.add(this.bodyGroup);

    // 1. Holographic Fresnel + Scanline Hull Material
    this.hullMat = new THREE.ShaderMaterial({
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color('#38e2ff') },
        uAccent: { value: new THREE.Color('#7dd3fc') },
        uEnergy: { value: 0 },
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = position;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColor;
        uniform vec3 uAccent;
        uniform float uEnergy;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;

        void main() {
          float ndotv = clamp(abs(dot(normalize(vNormal), normalize(vViewDir))), 0.0, 1.0);
          float fresnel = pow(1.0 - ndotv, 2.2);
          float scan = 0.5 + 0.5 * sin(vLocalPos.y * 42.0 - uTime * 7.5);
          float band = smoothstep(0.65, 0.98, scan);

          vec3 col = mix(uColor, uAccent, fresnel * 0.65 + band * 0.35);
          float alpha = clamp(0.18 + fresnel * 0.68 + band * 0.16 + uEnergy * 0.14, 0.0, 0.92);
          gl_FragColor = vec4(col * (1.15 + uEnergy * 0.45), alpha);
        }
      `,
    });

    // Sleek central chassis (faceted octa-shell stretched forward)
    const hullGeo = new THREE.OctahedronGeometry(0.28, 1);
    hullGeo.scale(1.12, 0.72, 1.38);
    const hullMesh = new THREE.Mesh(hullGeo, this.hullMat);
    this.bodyGroup.add(hullMesh);

    // Wireframe holographic lattice overlay
    this.wireMat = new THREE.MeshBasicMaterial({
      color: '#7dd3fc',
      wireframe: true,
      transparent: true,
      opacity: 0.38,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const wireMesh = new THREE.Mesh(hullGeo, this.wireMat);
    wireMesh.scale.setScalar(1.03);
    this.bodyGroup.add(wireMesh);

    // Inner glowing optical lens / core visor
    this.eyeMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const eyeGeo = new THREE.SphereGeometry(0.105, 16, 12);
    this.eyeMesh = new THREE.Mesh(eyeGeo, this.eyeMat);
    this.eyeMesh.position.set(0, 0.01, 0.31);
    this.bodyGroup.add(this.eyeMesh);

    // Sleek holographic side winglet fins
    const wingGeo = new THREE.ConeGeometry(0.11, 0.42, 4);
    wingGeo.rotateZ(Math.PI / 2);
    wingGeo.scale(1.0, 0.32, 1.15);

    this.wingLeft = new THREE.Mesh(wingGeo, this.hullMat);
    this.wingLeft.position.set(-0.36, 0.02, -0.04);
    this.wingLeft.rotation.y = 0.25;
    this.bodyGroup.add(this.wingLeft);

    this.wingRight = new THREE.Mesh(wingGeo, this.hullMat);
    this.wingRight.position.set(0.36, 0.02, -0.04);
    this.wingRight.rotation.z = Math.PI;
    this.wingRight.rotation.y = -0.25;
    this.bodyGroup.add(this.wingRight);

    // Counter-rotating gyroscopic thruster rings
    this.ringMat = new THREE.MeshBasicMaterial({
      color: '#38e2ff',
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringGeoA = new THREE.TorusGeometry(0.42, 0.012, 8, 48);
    this.thrusterRingA = new THREE.Mesh(ringGeoA, this.ringMat);
    this.thrusterRingA.rotation.x = Math.PI * 0.42;
    this.bodyGroup.add(this.thrusterRingA);

    const ringGeoB = new THREE.TorusGeometry(0.52, 0.008, 8, 48);
    this.thrusterRingB = new THREE.Mesh(ringGeoB, this.ringMat);
    this.thrusterRingB.rotation.x = -Math.PI * 0.36;
    this.thrusterRingB.rotation.y = 0.4;
    this.bodyGroup.add(this.thrusterRingB);

    // 2. Volumetric Holographic Projection Beam (points from drone eye to Knull Core)
    // Unit-length open cone along +Z, scaled dynamically to exact distance to core
    const beamGeo = new THREE.CylinderGeometry(0.03, 0.46, 1.0, 24, 1, true);
    beamGeo.translate(0, -0.5, 0);
    beamGeo.rotateX(-Math.PI / 2); // now tip is at z=0, wide base at z=+1

    this.beamMat = new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color('#28d7ff') },
        uOpacity: { value: 0.2 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;

        void main() {
          // vUv.y runs from 1 at drone tip to 0 at core base
          float along = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.85, vUv.y);
          float pulse = 0.65 + 0.35 * sin(vUv.y * 22.0 + uTime * 8.0);
          float stripes = 0.72 + 0.28 * sin(vUv.x * 37.699 + uTime * 2.4);
          float alpha = along * pulse * stripes * uOpacity;
          gl_FragColor = vec4(uColor * 1.25, alpha);
        }
      `,
    });

    this.beamMesh = new THREE.Mesh(beamGeo, this.beamMat);
    this.beamMesh.position.set(0, 0, 0.32);
    this.bodyGroup.add(this.beamMesh);

    // 3. Subtle orbiting holographic spark trail around drone
    const trailCount = 28;
    const trailPos = new Float32Array(trailCount * 3);
    for (let i = 0; i < trailCount; i++) {
      const a = (i / trailCount) * Math.PI * 2;
      const r = 0.46 + (i % 3) * 0.08;
      trailPos[i * 3] = Math.cos(a) * r;
      trailPos[i * 3 + 1] = ((i % 5) - 2) * 0.06;
      trailPos[i * 3 + 2] = Math.sin(a) * r;
    }
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
    this.trailMat = new THREE.PointsMaterial({
      color: '#67e8f9',
      size: 0.055,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.trailPoints = new THREE.Points(trailGeo, this.trailMat);
    this.bodyGroup.add(this.trailPoints);

    this.root.position.copy(this.targetPos);
  }

  public update(dt: number, state: CoreState, voiceEnergy: number, coreScale: number): void {
    this.elapsed += dt;
    const palette = DRONE_PALETTES[state];
    const lerp = Math.min(1, dt * 4.5);

    if (state !== this.lastState) {
      if (state === 'complete') {
        this.completePulse = 1.0;
      }
      this.lastState = state;
    }
    this.completePulse = Math.max(0, this.completePulse - dt * 1.4);

    this.currentHull.lerp(palette.hull, lerp);
    this.currentAccent.lerp(palette.accent, lerp);
    this.currentBeam.lerp(palette.beam, lerp);
    this.currentOrbitSpeed = THREE.MathUtils.lerp(this.currentOrbitSpeed, palette.orbitSpeed, lerp);
    this.currentBeamOpacity = THREE.MathUtils.lerp(this.currentBeamOpacity, palette.beamOpacity, lerp);

    // Advance orbital angle around central Knull core
    const speedBoost = 1.0 + voiceEnergy * 0.45;
    this.orbitAngle += dt * this.currentOrbitSpeed * speedBoost;

    // Adapt orbital radius smoothly so drone never clips into a scaled-up Knull core
    const baseRadius = 2.65 + coreScale * 0.72;
    const listenPull = state === 'listening' ? -0.25 : 0;
    const radiusX = baseRadius + listenPull;
    const radiusZ = (baseRadius + listenPull) * 0.64;

    const bob = Math.sin(this.elapsed * 2.6) * palette.bobAmp + this.completePulse * 0.35;
    const verticalOrbit = Math.sin(this.orbitAngle * 1.5) * 0.62 + 0.42;

    this.prevPos.copy(this.root.position);
    this.targetPos.set(
      Math.cos(this.orbitAngle) * radiusX,
      verticalOrbit + bob,
      Math.sin(this.orbitAngle) * radiusZ
    );
    this.root.position.lerp(this.targetPos, Math.min(1, dt * 6.0));

    // Aim the drone's front visor & holographic projection beam at the central Knull Core
    this.bodyGroup.lookAt(this.coreOrigin);

    // Subtle banking roll based on tangential horizontal motion
    const velX = (this.root.position.x - this.prevPos.x) / Math.max(dt, 0.001);
    const bankAngle = THREE.MathUtils.clamp(-velX * 0.09, -0.35, 0.35);
    this.bodyGroup.rotateZ(bankAngle);

    // Winglet hover flutter
    const wingFlutter = Math.sin(this.elapsed * 4.8) * 0.08 + voiceEnergy * 0.14;
    this.wingLeft.rotation.x = wingFlutter;
    this.wingRight.rotation.x = -wingFlutter;

    // Counter-rotating thruster rings
    const ringSpin = 1.6 + (state === 'reasoning' ? 3.2 : 0) + voiceEnergy * 2.2;
    this.thrusterRingA.rotation.z += dt * ringSpin;
    this.thrusterRingB.rotation.z -= dt * ringSpin * 0.78;
    this.trailPoints.rotation.y += dt * (0.9 + voiceEnergy * 1.4);

    // Scale optical eye pulse
    const eyeScale = 1.0 + Math.sin(this.elapsed * 6.0) * 0.12 + voiceEnergy * 0.32 + this.completePulse * 0.4;
    this.eyeMesh.scale.setScalar(eyeScale);

    // Update projection beam length to reach the Knull core surface smoothly
    const distToCore = this.root.position.length();
    const beamLen = Math.max(0.4, distToCore - 0.35 - coreScale * 0.62);
    this.beamMesh.scale.set(1.0 + voiceEnergy * 0.28, 1.0 + voiceEnergy * 0.28, beamLen);

    // Sync shader & material colors
    this.hullMat.uniforms.uTime.value = this.elapsed;
    this.hullMat.uniforms.uColor.value.copy(this.currentHull);
    this.hullMat.uniforms.uAccent.value.copy(this.currentAccent);
    this.hullMat.uniforms.uEnergy.value = Math.min(1.5, voiceEnergy * 0.8 + (state === 'reasoning' ? 0.55 : 0) + this.completePulse);

    this.wireMat.color.copy(this.currentAccent);
    this.ringMat.color.copy(this.currentHull);
    this.eyeMat.color.copy(this.currentAccent);
    this.trailMat.color.copy(this.currentAccent);

    this.beamMat.uniforms.uTime.value = this.elapsed;
    this.beamMat.uniforms.uColor.value.copy(this.currentBeam);
    this.beamMat.uniforms.uOpacity.value = Math.min(0.75, this.currentBeamOpacity + voiceEnergy * 0.22);

    // Keep upVec referenced cleanly if needed for future tilt extensions
    void this.upVec;
  }

  public getPosition(): { x: number; y: number; z: number } {
    return {
      x: Number(this.root.position.x.toFixed(2)),
      y: Number(this.root.position.y.toFixed(2)),
      z: Number(this.root.position.z.toFixed(2)),
    };
  }
}
