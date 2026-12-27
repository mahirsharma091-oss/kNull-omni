import type { HandGestureKind } from './types';

export interface HandTrackingCallbacks {
  onStatusChange: (active: boolean, statusText: string, isError?: boolean) => void;
  onRotateDelta: (deltaY: number, deltaX: number) => void;
  onPinchScale: (targetScale: number) => void;
  onOpenPalmTrigger: () => void;
  onPeaceTrigger: () => void;
  onGestureChange?: (gesture: HandGestureKind) => void;
}

interface Vec2 {
  x: number;
  y: number;
}

const PROC_W = 160;
const PROC_H = 120;

/**
 * Pure-TypeScript real-time Webcam Hand & Finger Gesture Tracker.
 * Uses getUserMedia + YCbCr skin/foreground segmentation + fingertip peak extraction
 * with zero external CDN dependencies (100% offline & CSP-safe).
 * Renders a sleek holographic wireframe hand skeleton in a HUD corner PIP canvas.
 */
export class HandGestureTracker {
  private callbacks: HandTrackingCallbacks;
  private pipCanvas: HTMLCanvasElement;
  private pipCtx: CanvasRenderingContext2D | null;

  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private procCanvas: HTMLCanvasElement;
  private procCtx: CanvasRenderingContext2D | null;

  private active = false;
  private starting = false;
  private rafId = 0;
  private currentGesture: HandGestureKind = 'none';
  private lastProcessTs = 0;

  // Smoothed hand tracking state
  private hasHand = false;
  private smoothPalm: Vec2 = { x: 0.5, y: 0.5 };
  private prevPalm: Vec2 | null = null;
  private smoothIndexTip: Vec2 = { x: 0.52, y: 0.25 };
  private smoothThumbTip: Vec2 = { x: 0.36, y: 0.44 };
  private smoothPinchDist = 0.2;
  private smoothFingers: Vec2[] = [];
  private smoothRadius = 0.14;
  private handLostFrames = 0;

  // Hold timers for discrete gestures (open palm -> wake/mic, peace -> reset core)
  private openPalmHold = 0;
  private peaceHold = 0;
  private discreteCooldown = 0;

  // Reusable pixel buffers to avoid GC pressure
  private mask = new Uint8Array(PROC_W * PROC_H);
  private smoothMask = new Uint8Array(PROC_W * PROC_H);

  constructor(pipCanvas: HTMLCanvasElement, callbacks: HandTrackingCallbacks) {
    this.pipCanvas = pipCanvas;
    this.pipCtx = pipCanvas.getContext('2d');
    this.callbacks = callbacks;

    this.procCanvas = document.createElement('canvas');
    this.procCanvas.width = PROC_W;
    this.procCanvas.height = PROC_H;
    this.procCtx = this.procCanvas.getContext('2d', { willReadFrequently: true });
  }

  public isActive(): boolean {
    return this.active;
  }

  public isStarting(): boolean {
    return this.starting;
  }

  public getGesture(): HandGestureKind {
    return this.currentGesture;
  }

  public async toggle(): Promise<boolean> {
    if (this.starting) return false;
    if (this.active) {
      this.stop();
      return false;
    }
    return this.start();
  }

  private renderConnectingPip(): void {
    const ctx = this.pipCtx;
    if (!ctx) return;
    const w = this.pipCanvas.width;
    const h = this.pipCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#030812';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(56, 226, 255, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.46, 20, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#67e8f9';
    ctx.font = '700 9px SpaceMono, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('STARTING WEBCAM...', w * 0.5, h - 14);
  }

  public async start(): Promise<boolean> {
    if (this.active) return true;
    if (this.starting) return false;

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      this.callbacks.onStatusChange(
        false,
        'Webcam API unavailable in this browser. Mouse & touch gestures remain active.',
        true
      );
      return false;
    }

    this.starting = true;
    this.renderConnectingPip();
    this.callbacks.onStatusChange(false, 'Auto-starting webcam stream for hand tracking...');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 320 },
          height: { ideal: 240 },
          facingMode: 'user',
        },
        audio: false,
      });

      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      video.autoplay = true;
      video.playsInline = true;
      video.setAttribute('playsinline', 'true');
      await video.play();

      this.stream = stream;
      this.video = video;
      this.starting = false;
      this.active = true;
      this.hasHand = false;
      this.prevPalm = null;
      this.openPalmHold = 0;
      this.peaceHold = 0;
      this.discreteCooldown = 0;
      this.lastProcessTs = performance.now();

      this.callbacks.onStatusChange(
        true,
        'Hand Tracking LIVE — Move hand to rotate • Pinch to scale • Open palm to wake • Peace to reset'
      );
      this.scheduleNextFrame();
      return true;
    } catch (err) {
      this.starting = false;
      const reason =
        err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
          ? 'Camera permission denied. Mouse drag & scroll wheel gestures remain active.'
          : err instanceof DOMException && err.name === 'NotFoundError'
            ? 'No webcam detected. Mouse drag & scroll wheel gestures remain active.'
            : 'Could not start webcam hand tracking. Falling back to mouse/touch gestures.';
      this.callbacks.onStatusChange(false, reason, true);
      return false;
    }
  }

  public stop(): void {
    this.starting = false;
    this.active = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
      this.video = null;
    }
    this.hasHand = false;
    this.prevPalm = null;
    this.setGesture('none');
    this.callbacks.onStatusChange(false, 'Hand tracking stopped. Mouse & touch gestures active.');
  }

  private setGesture(next: HandGestureKind): void {
    if (this.currentGesture !== next) {
      this.currentGesture = next;
      this.callbacks.onGestureChange?.(next);
    }
  }

  private scheduleNextFrame(): void {
    if (!this.active) return;
    this.rafId = requestAnimationFrame((ts) => this.processFrame(ts));
  }

  private processFrame(ts: number): void {
    if (!this.active || !this.video || !this.procCtx) return;

    const dt = Math.min(0.1, Math.max(0.016, (ts - this.lastProcessTs) / 1000));
    if (ts - this.lastProcessTs >= 33 && this.video.readyState >= 2) {
      this.lastProcessTs = ts;
      this.analyzeVideoFrame(dt);
    }

    this.renderPipOverlay(ts * 0.001);
    this.scheduleNextFrame();
  }

  private analyzeVideoFrame(dt: number): void {
    if (!this.video || !this.procCtx) return;

    // Draw mirrored webcam frame into small analysis buffer
    this.procCtx.save();
    this.procCtx.scale(-1, 1);
    this.procCtx.drawImage(this.video, -PROC_W, 0, PROC_W, PROC_H);
    this.procCtx.restore();

    const frame = this.procCtx.getImageData(0, 0, PROC_W, PROC_H);
    const data = frame.data;

    // 1. Skin-tone segmentation in YCbCr color space
    let skinCount = 0;
    for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

      const isSkin =
        y > 48 &&
        cb >= 74 &&
        cb <= 130 &&
        cr >= 131 &&
        cr <= 178 &&
        r > g * 0.92 &&
        r > b * 0.95;

      this.mask[p] = isSkin ? 1 : 0;
      if (isSkin) skinCount += 1;
    }

    // 2. Fast 3x3 majority filter to suppress single-pixel noise
    let sumX = 0;
    let sumY = 0;
    let validCount = 0;
    let minX = PROC_W;
    let maxX = 0;
    let minY = PROC_H;
    let maxY = 0;

    for (let y = 1; y < PROC_H - 1; y++) {
      const row = y * PROC_W;
      for (let x = 1; x < PROC_W - 1; x++) {
        const idx = row + x;
        const neighbors =
          this.mask[idx - PROC_W - 1] +
          this.mask[idx - PROC_W] +
          this.mask[idx - PROC_W + 1] +
          this.mask[idx - 1] +
          this.mask[idx] +
          this.mask[idx + 1] +
          this.mask[idx + PROC_W - 1] +
          this.mask[idx + PROC_W] +
          this.mask[idx + PROC_W + 1];

        const keep = neighbors >= 5 ? 1 : 0;
        this.smoothMask[idx] = keep;
        if (keep) {
          sumX += x;
          sumY += y;
          validCount += 1;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (this.discreteCooldown > 0) {
      this.discreteCooldown = Math.max(0, this.discreteCooldown - dt);
    }

    // Require minimum hand area (~1.5% of frame, and not entire frame washed out)
    const minPixels = PROC_W * PROC_H * 0.015;
    const maxPixels = PROC_W * PROC_H * 0.65;
    if (validCount < minPixels || validCount > maxPixels || skinCount < minPixels) {
      this.handLostFrames += 1;
      if (this.handLostFrames > 8) {
        this.hasHand = false;
        this.prevPalm = null;
        this.openPalmHold = 0;
        this.peaceHold = 0;
        this.setGesture('none');
      }
      return;
    }

    this.handLostFrames = 0;
    const cx = sumX / validCount;
    const cy = sumY / validCount;
    const boxW = Math.max(10, maxX - minX);
    const boxH = Math.max(10, maxY - minY);
    const estRadius = Math.max(boxW, boxH) * 0.36;

    // 3. Extract angular radial profile around palm center to locate fingertips
    const BINS = 36;
    const maxRadialDist = new Float32Array(BINS);
    const maxRadialPt: Array<Vec2 | null> = new Array(BINS).fill(null);

    for (let y = minY; y <= maxY; y++) {
      const row = y * PROC_W;
      for (let x = minX; x <= maxX; x++) {
        if (!this.smoothMask[row + x]) continue;
        const dx = x - cx;
        const dy = y - cy;
        // Focus on upper + side hemisphere (fingers point up/sideways relative to wrist)
        if (dy > estRadius * 0.55) continue;
        const dist = Math.hypot(dx, dy);
        let angle = Math.atan2(dy, dx); // -PI..PI
        if (angle < 0) angle += Math.PI * 2;
        const bin = Math.min(BINS - 1, Math.floor((angle / (Math.PI * 2)) * BINS));
        if (dist > maxRadialDist[bin]) {
          maxRadialDist[bin] = dist;
          maxRadialPt[bin] = { x, y };
        }
      }
    }

    // Find local radial maxima (candidate fingertips)
    const peaks: Array<{ pt: Vec2; dist: number; angle: number }> = [];
    const peakThreshold = estRadius * 0.92;
    for (let b = 0; b < BINS; b++) {
      const prev = maxRadialDist[(b - 1 + BINS) % BINS];
      const curr = maxRadialDist[b];
      const next = maxRadialDist[(b + 1) % BINS];
      const pt = maxRadialPt[b];
      if (pt && curr >= peakThreshold && curr >= prev && curr >= next) {
        const angle = Math.atan2(pt.y - cy, pt.x - cx);
        peaks.push({ pt, dist: curr, angle });
      }
    }

    // Merge peaks that are too close together
    const fingertips: Vec2[] = [];
    const minSep = Math.max(8, estRadius * 0.38);
    peaks.sort((a, b) => b.dist - a.dist);
    for (const p of peaks) {
      const tooClose = fingertips.some((f) => Math.hypot(f.x - p.pt.x, f.y - p.pt.y) < minSep);
      if (!tooClose && fingertips.length < 5) {
        fingertips.push(p.pt);
      }
    }

    // Sort fingertips left-to-right for stable skeleton rendering
    fingertips.sort((a, b) => a.x - b.x);

    const normPalm: Vec2 = { x: cx / PROC_W, y: cy / PROC_H };
    const normRadius = Math.max(0.08, Math.min(0.32, estRadius / PROC_W));

    // Smooth palm & radius
    const alpha = this.hasHand ? 0.32 : 1.0;
    this.smoothPalm.x += (normPalm.x - this.smoothPalm.x) * alpha;
    this.smoothPalm.y += (normPalm.y - this.smoothPalm.y) * alpha;
    this.smoothRadius += (normRadius - this.smoothRadius) * alpha;

    // Identify thumb tip (leftmost or side-most peak) and index tip (highest or next peak)
    let rawThumb: Vec2;
    let rawIndex: Vec2;
    if (fingertips.length >= 2) {
      rawThumb = { x: fingertips[0].x / PROC_W, y: fingertips[0].y / PROC_H };
      rawIndex = { x: fingertips[1].x / PROC_W, y: fingertips[1].y / PROC_H };
    } else if (fingertips.length === 1) {
      rawIndex = { x: fingertips[0].x / PROC_W, y: fingertips[0].y / PROC_H };
      rawThumb = {
        x: Math.max(0.05, rawIndex.x - normRadius * 0.28),
        y: Math.min(0.95, rawIndex.y + normRadius * 0.25),
      };
    } else {
      rawThumb = { x: normPalm.x - normRadius * 0.4, y: normPalm.y - normRadius * 0.3 };
      rawIndex = { x: normPalm.x + normRadius * 0.1, y: normPalm.y - normRadius * 0.7 };
    }

    this.smoothThumbTip.x += (rawThumb.x - this.smoothThumbTip.x) * 0.35;
    this.smoothThumbTip.y += (rawThumb.y - this.smoothThumbTip.y) * 0.35;
    this.smoothIndexTip.x += (rawIndex.x - this.smoothIndexTip.x) * 0.35;
    this.smoothIndexTip.y += (rawIndex.y - this.smoothIndexTip.y) * 0.35;

    this.smoothFingers = fingertips.map((f) => ({ x: f.x / PROC_W, y: f.y / PROC_H }));

    const pinchDist = Math.hypot(
      this.smoothThumbTip.x - this.smoothIndexTip.x,
      this.smoothThumbTip.y - this.smoothIndexTip.y
    );
    this.smoothPinchDist += (pinchDist - this.smoothPinchDist) * 0.32;

    // 4. Classify gesture & drive 3D Spatial Core
    const fingerCount = fingertips.length;
    const fillRatio = validCount / Math.max(1, boxW * boxH);

    // Pinch ratio relative to hand size
    const pinchRatio = this.smoothPinchDist / Math.max(0.08, this.smoothRadius);

    // Open palm: 4-5 fingers spread wide
    const isOpenPalm = fingerCount >= 4 && fillRatio < 0.72;
    // Peace sign: 2 distinct upper fingertips held apart
    const isPeace =
      fingerCount === 2 &&
      pinchRatio > 0.68 &&
      this.smoothThumbTip.y < this.smoothPalm.y &&
      this.smoothIndexTip.y < this.smoothPalm.y;
    // Pinch gesture: thumb & index close or modulating distance with 1-3 peaks
    const isPinch = !isOpenPalm && !isPeace && fingerCount >= 1 && fingerCount <= 3 && pinchRatio < 1.15;

    if (isOpenPalm) {
      this.openPalmHold += dt;
      this.peaceHold = 0;
      this.setGesture('open_palm');
      if (this.openPalmHold >= 0.85 && this.discreteCooldown <= 0) {
        this.openPalmHold = 0;
        this.discreteCooldown = 2.4;
        this.callbacks.onOpenPalmTrigger();
      }
    } else if (isPeace) {
      this.peaceHold += dt;
      this.openPalmHold = 0;
      this.setGesture('peace');
      if (this.peaceHold >= 0.85 && this.discreteCooldown <= 0) {
        this.peaceHold = 0;
        this.discreteCooldown = 2.2;
        this.callbacks.onPeaceTrigger();
      }
    } else if (isPinch) {
      this.openPalmHold = 0;
      this.peaceHold = 0;
      this.setGesture('pinch');
      // Map normalized pinch distance (0.04..0.28) smoothly to Core scale (0.55..1.85)
      const t = Math.max(0, Math.min(1, (this.smoothPinchDist - 0.04) / 0.24));
      const targetScale = 0.55 + t * 1.3;
      this.callbacks.onPinchScale(targetScale);
    } else {
      this.openPalmHold = 0;
      this.peaceHold = 0;
      this.setGesture('move');
    }

    // Continuous smooth rotation from palm/index movement when not holding discrete gesture
    if (this.hasHand && this.prevPalm && !isOpenPalm && !isPeace) {
      const dx = this.smoothPalm.x - this.prevPalm.x;
      const dy = this.smoothPalm.y - this.prevPalm.y;
      if (Math.abs(dx) > 0.0025 || Math.abs(dy) > 0.0025) {
        this.callbacks.onRotateDelta(dx * 5.2, dy * 3.8);
      }
    }

    this.prevPalm = { x: this.smoothPalm.x, y: this.smoothPalm.y };
    this.hasHand = true;
  }

  private renderPipOverlay(timeSec: number): void {
    const ctx = this.pipCtx;
    if (!ctx) return;
    const w = this.pipCanvas.width;
    const h = this.pipCanvas.height;

    ctx.clearRect(0, 0, w, h);

    // Subtle dark-tinted mirrored webcam feed so user can frame their hand
    if (this.video && this.video.readyState >= 2) {
      ctx.save();
      ctx.globalAlpha = 0.28;
      ctx.scale(-1, 1);
      ctx.drawImage(this.video, -w, 0, w, h);
      ctx.restore();
    }

    // Holographic scan grid overlay
    ctx.strokeStyle = 'rgba(56, 226, 255, 0.14)';
    ctx.lineWidth = 1;
    for (let x = 24; x < w; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 24; y < h; y += 24) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    if (!this.hasHand) {
      // Idle reticle while searching for hand
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * 3.6);
      ctx.strokeStyle = `rgba(56, 226, 255, ${0.35 + pulse * 0.35})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.5, 22 + pulse * 4, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(165, 243, 252, 0.78)';
      ctx.font = '700 9px SpaceMono, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('SHOW HAND TO CAMERA', w * 0.5, h - 10);
      return;
    }

    const px = this.smoothPalm.x * w;
    const py = this.smoothPalm.y * h;
    const wristX = px;
    const wristY = Math.min(h - 6, py + this.smoothRadius * h * 1.15);

    const accentColor =
      this.currentGesture === 'pinch'
        ? '#ffb347'
        : this.currentGesture === 'open_palm'
          ? '#10b981'
          : this.currentGesture === 'peace'
            ? '#c084fc'
            : '#38e2ff';

    // Draw holographic palm polygon & wrist anchor
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 1.6;
    ctx.shadowColor = accentColor;
    ctx.shadowBlur = 8;

    // Wrist -> Palm center
    ctx.beginPath();
    ctx.moveTo(wristX, wristY);
    ctx.lineTo(px, py);
    ctx.stroke();

    // Synthesize 5-finger wireframe tips (using detected peaks, filled out if fewer)
    const tips: Vec2[] =
      this.smoothFingers.length > 0
        ? this.smoothFingers.map((f) => ({ x: f.x * w, y: f.y * h }))
        : [
            { x: this.smoothThumbTip.x * w, y: this.smoothThumbTip.y * h },
            { x: this.smoothIndexTip.x * w, y: this.smoothIndexTip.y * h },
          ];

    // Draw bones from palm -> mid-knuckle -> fingertip
    for (const tip of tips) {
      const knuckleX = px + (tip.x - px) * 0.45;
      const knuckleY = py + (tip.y - py) * 0.45;
      const midX = px + (tip.x - px) * 0.74;
      const midY = py + (tip.y - py) * 0.74;

      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(knuckleX, knuckleY);
      ctx.lineTo(midX, midY);
      ctx.lineTo(tip.x, tip.y);
      ctx.stroke();

      // Joint dots
      ctx.fillStyle = '#e0f2fe';
      ctx.beginPath();
      ctx.arc(knuckleX, knuckleY, 2.1, 0, Math.PI * 2);
      ctx.arc(midX, midY, 1.9, 0, Math.PI * 2);
      ctx.fill();

      // Fingertip glowing node
      ctx.fillStyle = '#ffb347';
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Pinch bridge between thumb & index tip
    const tx = this.smoothThumbTip.x * w;
    const ty = this.smoothThumbTip.y * h;
    const ix = this.smoothIndexTip.x * w;
    const iy = this.smoothIndexTip.y * h;
    if (this.currentGesture === 'pinch') {
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = '#ffd27d';
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(ix, iy);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Palm center node
    ctx.fillStyle = accentColor;
    ctx.beginPath();
    ctx.arc(px, py, 4.2, 0, Math.PI * 2);
    ctx.fill();

    // Hold progress arc for Open Palm or Peace sign
    const holdRatio = Math.max(this.openPalmHold, this.peaceHold) / 0.85;
    if (holdRatio > 0.05) {
      ctx.strokeStyle = this.openPalmHold > 0 ? '#10b981' : '#c084fc';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(px, py, 14, -Math.PI / 2, -Math.PI / 2 + Math.min(1, holdRatio) * Math.PI * 2);
      ctx.stroke();
    }

    ctx.shadowBlur = 0;
  }
}
