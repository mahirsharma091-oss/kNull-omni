import type { BlueprintData } from './types';

export function renderBlueprintCanvas(
  canvas: HTMLCanvasElement,
  bp: BlueprintData,
  timeSec: number
): void {
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(260, Math.floor(rect.width || 320));
  const h = Math.max(170, Math.floor(rect.height || 210));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Deep blueprint navy backdrop
  ctx.fillStyle = '#031020';
  ctx.fillRect(0, 0, w, h);

  // Blueprint grid
  ctx.strokeStyle = 'rgba(56, 226, 255, 0.11)';
  ctx.lineWidth = 1;
  const step = 18;
  ctx.beginPath();
  for (let x = 0; x <= w; x += step) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  for (let y = 0; y <= h; y += step) {
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();

  const cx = w * 0.5;
  const cy = h * 0.52;
  const scale = Math.min(w, h) * 0.34;
  const pulse = 0.72 + Math.sin(timeSec * 3.0) * 0.28;

  // Outer reticle & compass ticks
  ctx.strokeStyle = 'rgba(56, 226, 255, 0.32)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.arc(cx, cy, scale * 1.18, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  const showStructure = bp.layerMode === 'all' || bp.layerMode === 'structure';
  const showPower = bp.layerMode === 'all' || bp.layerMode === 'power';

  // Draw schematic geometry by category
  ctx.save();
  ctx.translate(cx, cy);

  if (showStructure) {
    ctx.strokeStyle = '#38e2ff';
    ctx.lineWidth = 1.6;
    if (bp.category === 'drone') {
      // Twin-wing orbital recon drone wireframe
      ctx.beginPath();
      ctx.moveTo(0, -scale * 0.85);
      ctx.lineTo(scale * 0.34, -scale * 0.15);
      ctx.lineTo(scale * 1.12, scale * 0.25);
      ctx.lineTo(scale * 0.98, scale * 0.52);
      ctx.lineTo(scale * 0.26, scale * 0.32);
      ctx.lineTo(0, scale * 0.72);
      ctx.lineTo(-scale * 0.26, scale * 0.32);
      ctx.lineTo(-scale * 0.98, scale * 0.52);
      ctx.lineTo(-scale * 1.12, scale * 0.25);
      ctx.lineTo(-scale * 0.34, -scale * 0.15);
      ctx.closePath();
      ctx.stroke();

      // Rotor pods
      [-0.86, 0.86].forEach((rx) => {
        ctx.beginPath();
        ctx.arc(rx * scale, 0.32 * scale, scale * 0.22, 0, Math.PI * 2);
        ctx.stroke();
      });
    } else if (bp.category === 'reactor') {
      // Concentric tokamak / fusion core rings + containment struts
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc(0, 0, scale * (0.35 + i * 0.26), 0, Math.PI * 2);
        ctx.stroke();
      }
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + timeSec * 0.18;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * scale * 0.35, Math.sin(a) * scale * 0.35);
        ctx.lineTo(Math.cos(a) * scale * 1.05, Math.sin(a) * scale * 1.05);
        ctx.stroke();
      }
    } else if (bp.category === 'vehicle') {
      // Aerodynamic sci-fi chassis side profile
      ctx.beginPath();
      ctx.moveTo(-scale * 1.15, scale * 0.25);
      ctx.lineTo(-scale * 0.88, -scale * 0.22);
      ctx.lineTo(-scale * 0.25, -scale * 0.48);
      ctx.lineTo(scale * 0.55, -scale * 0.35);
      ctx.lineTo(scale * 1.18, scale * 0.12);
      ctx.lineTo(scale * 1.02, scale * 0.38);
      ctx.lineTo(-scale * 1.02, scale * 0.38);
      ctx.closePath();
      ctx.stroke();

      [-0.64, 0.64].forEach((wx) => {
        ctx.beginPath();
        ctx.arc(wx * scale, scale * 0.38, scale * 0.22, 0, Math.PI * 2);
        ctx.stroke();
      });
    } else if (bp.category === 'architecture') {
      // Multi-tier isometric command tower
      ctx.strokeRect(-scale * 0.72, -scale * 0.55, scale * 1.44, scale * 1.15);
      ctx.strokeRect(-scale * 0.44, -scale * 0.85, scale * 0.88, scale * 0.3);
      ctx.beginPath();
      ctx.moveTo(-scale * 0.72, 0);
      ctx.lineTo(scale * 0.72, 0);
      ctx.moveTo(0, -scale * 0.85);
      ctx.lineTo(0, scale * 0.6);
      ctx.stroke();
    } else {
      // Cybernetic / modular hexagon core assembly
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 - Math.PI / 6;
        const x = Math.cos(a) * scale * 0.92;
        const y = Math.sin(a) * scale * 0.92;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.strokeRect(-scale * 0.42, -scale * 0.42, scale * 0.84, scale * 0.84);
    }
  }

  if (showPower) {
    // Glowing amber power conduits & core node
    ctx.strokeStyle = `rgba(255, 179, 71, ${0.55 + pulse * 0.4})`;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, 0, scale * 0.2, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = `rgba(255, 190, 85, ${0.28 + pulse * 0.25})`;
    ctx.beginPath();
    ctx.arc(0, 0, scale * 0.14, 0, Math.PI * 2);
    ctx.fill();

    // Energy flow vectors
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * scale * 0.22, Math.sin(a) * scale * 0.22);
      ctx.lineTo(Math.cos(a) * scale * 0.78, Math.sin(a) * scale * 0.78);
      ctx.stroke();
    }
  }

  ctx.restore();

  // Animated holographic scanline
  const scanY = ((timeSec * 46) % (h + 24)) - 12;
  const grad = ctx.createLinearGradient(0, scanY - 12, 0, scanY + 12);
  grad.addColorStop(0, 'rgba(56, 226, 255, 0)');
  grad.addColorStop(0.5, 'rgba(56, 226, 255, 0.28)');
  grad.addColorStop(1, 'rgba(56, 226, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, scanY - 12, w, 24);

  // Corner technical labels
  ctx.font = '10px SpaceMono, monospace';
  ctx.fillStyle = 'rgba(186, 230, 253, 0.88)';
  ctx.fillText(`BLUEPRINT // ${bp.codeName}`, 10, 16);
  ctx.fillStyle = 'rgba(255, 210, 125, 0.88)';
  ctx.fillText(`LAYER: ${bp.layerMode.toUpperCase()}`, w - 92, 16);
  ctx.fillStyle = 'rgba(142, 162, 196, 0.75)';
  ctx.fillText(`SCALE 1:24  REV 4.2`, 10, h - 8);
}

export function renderTelemetryChart(
  canvas: HTMLCanvasElement,
  metrics: { cpu: number[]; neural: number[]; latency: number[] }
): void {
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(240, Math.floor(rect.width || 300));
  const h = Math.max(140, Math.floor(rect.height || 160));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#040b16';
  ctx.fillRect(0, 0, w, h);

  // Horizontal reference lines
  ctx.strokeStyle = 'rgba(142, 162, 196, 0.14)';
  ctx.lineWidth = 1;
  for (let i = 1; i <= 3; i++) {
    const y = (h / 4) * i;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  const drawSeries = (arr: number[], color: string) => {
    if (arr.length < 2) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    arr.forEach((v, idx) => {
      const x = (idx / (arr.length - 1)) * (w - 16) + 8;
      const y = h - 14 - (Math.min(100, Math.max(0, v)) / 100) * (h - 32);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  };

  drawSeries(metrics.neural, '#ffb347');
  drawSeries(metrics.cpu, '#38e2ff');
  drawSeries(metrics.latency, '#a855f7');

  ctx.font = '10px SpaceMono, monospace';
  ctx.fillStyle = '#ffb347';
  ctx.fillText('NEURAL', 10, 14);
  ctx.fillStyle = '#38e2ff';
  ctx.fillText('CPU', 66, 14);
  ctx.fillStyle = '#a855f7';
  ctx.fillText('LATENCY', 102, 14);
}
