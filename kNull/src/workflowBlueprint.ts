import type {
  WorkflowEdge,
  WorkflowGraphState,
  WorkflowNodeId,
  WorkflowNodeStatus,
} from './types';

export interface NodeScreenLayout {
  id: WorkflowNodeId;
  x: number;
  y: number;
  rx: number;
  ry: number;
}

const STATUS_PALETTE: Record<
  WorkflowNodeStatus,
  { stroke: string; fill: string; glow: string; badge: string }
> = {
  idle: {
    stroke: 'rgba(56, 226, 255, 0.45)',
    fill: 'rgba(6, 18, 34, 0.88)',
    glow: 'rgba(56, 226, 255, 0.18)',
    badge: '#67e8f9',
  },
  running: {
    stroke: '#c084fc',
    fill: 'rgba(34, 14, 58, 0.92)',
    glow: 'rgba(168, 85, 247, 0.52)',
    badge: '#e9d5ff',
  },
  approval: {
    stroke: '#ffb347',
    fill: 'rgba(46, 26, 8, 0.92)',
    glow: 'rgba(255, 179, 71, 0.56)',
    badge: '#fde68a',
  },
  complete: {
    stroke: '#10b981',
    fill: 'rgba(7, 36, 28, 0.9)',
    glow: 'rgba(16, 185, 129, 0.46)',
    badge: '#6ee7b7',
  },
  blocked: {
    stroke: '#f43f5e',
    fill: 'rgba(46, 10, 20, 0.92)',
    glow: 'rgba(244, 63, 94, 0.48)',
    badge: '#fda4af',
  },
};

export function computeNodeLayouts(
  width: number,
  height: number,
  expanded: boolean
): NodeScreenLayout[] {
  const rx = expanded ? Math.min(68, width * 0.095) : Math.min(46, Math.max(36, width * 0.145));
  const ry = expanded ? 28 : 21;

  if (expanded && width >= 540) {
    // Spacious architectural diamond-pipeline layout for expanded view
    return [
      { id: 'trigger', x: width * 0.14, y: height * 0.52, rx, ry },
      { id: 'planner', x: width * 0.34, y: height * 0.3, rx, ry },
      { id: 'subagent', x: width * 0.54, y: height * 0.68, rx, ry },
      { id: 'executor', x: width * 0.71, y: height * 0.32, rx, ry },
      { id: 'output', x: width * 0.87, y: height * 0.54, rx, ry },
    ];
  }

  // Compact staggered 2-row architectural blueprint layout for side Bento panel
  return [
    { id: 'trigger', x: width * 0.19, y: height * 0.3, rx, ry },
    { id: 'planner', x: width * 0.5, y: height * 0.27, rx, ry },
    { id: 'subagent', x: width * 0.81, y: height * 0.3, rx, ry },
    { id: 'executor', x: width * 0.34, y: height * 0.7, rx, ry },
    { id: 'output', x: width * 0.7, y: height * 0.7, rx, ry },
  ];
}

export function hitTestWorkflowNode(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  expanded: boolean
): WorkflowNodeId | null {
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const x = clientX - rect.left;
  const y = clientY - rect.top;

  const layouts = computeNodeLayouts(rect.width, rect.height, expanded);
  for (const node of layouts) {
    const dx = Math.abs(x - node.x);
    const dy = Math.abs(y - node.y);
    if (dx <= node.rx + 8 && dy <= node.ry + 8) {
      return node.id;
    }
  }
  return null;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function cubicBezierPoint(
  p0x: number,
  p0y: number,
  c1x: number,
  c1y: number,
  c2x: number,
  c2y: number,
  p3x: number,
  p3y: number,
  t: number
): { x: number; y: number } {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * p0x + 3 * uu * t * c1x + 3 * u * tt * c2x + ttt * p3x,
    y: uuu * p0y + 3 * uu * t * c1y + 3 * u * tt * c2y + ttt * p3y,
  };
}

export function renderWorkflowBlueprintCanvas(
  canvas: HTMLCanvasElement,
  graph: WorkflowGraphState,
  selectedNodeId: WorkflowNodeId,
  hoveredNodeId: WorkflowNodeId | null,
  timeSec: number,
  expanded: boolean
): void {
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(250, Math.floor(rect.width || 310));
  const cssH = Math.max(185, Math.floor(rect.height || 215));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.floor(cssW * dpr);
  const targetH = Math.floor(cssH * dpr);

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);

  // 1. Deep architectural blueprint backdrop with subtle radial depth
  const bgGrad = ctx.createRadialGradient(
    cssW * 0.5,
    cssH * 0.48,
    12,
    cssW * 0.5,
    cssH * 0.5,
    Math.max(cssW, cssH) * 0.72
  );
  bgGrad.addColorStop(0, '#07172b');
  bgGrad.addColorStop(1, '#030a15');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, cssW, cssH);

  // 2. Isometric / architectural orthographic grid + perspective horizon lines
  const gridStep = expanded ? 24 : 18;
  ctx.strokeStyle = 'rgba(56, 226, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= cssW; x += gridStep) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, cssH);
  }
  for (let y = 0; y <= cssH; y += gridStep) {
    ctx.moveTo(0, y);
    ctx.lineTo(cssW, y);
  }
  ctx.stroke();

  // Subtle architectural corner brackets
  ctx.strokeStyle = 'rgba(255, 179, 71, 0.35)';
  ctx.lineWidth = 1.2;
  const bLen = 10;
  const pad = 6;
  ctx.beginPath();
  ctx.moveTo(pad, pad + bLen);
  ctx.lineTo(pad, pad);
  ctx.lineTo(pad + bLen, pad);
  ctx.moveTo(cssW - pad - bLen, pad);
  ctx.lineTo(cssW - pad, pad);
  ctx.lineTo(cssW - pad, pad + bLen);
  ctx.moveTo(pad, cssH - pad - bLen);
  ctx.lineTo(pad, cssH - pad);
  ctx.lineTo(pad + bLen, cssH - pad);
  ctx.moveTo(cssW - pad - bLen, cssH - pad);
  ctx.lineTo(cssW - pad, cssH - pad);
  ctx.lineTo(cssW - pad, cssH - pad - bLen);
  ctx.stroke();

  const layouts = computeNodeLayouts(cssW, cssH, expanded);
  const layoutMap = new Map<WorkflowNodeId, NodeScreenLayout>();
  layouts.forEach((l) => layoutMap.set(l.id, l));

  // 3. Draw animated data-flow edges
  graph.edges.forEach((edge: WorkflowEdge, edgeIdx: number) => {
    const fromL = layoutMap.get(edge.from);
    const toL = layoutMap.get(edge.to);
    if (!fromL || !toL) return;

    const fromNode = graph.nodes[edge.from];
    const toNode = graph.nodes[edge.to];
    const isFlowActive =
      fromNode.status === 'running' ||
      toNode.status === 'running' ||
      toNode.status === 'approval' ||
      (fromNode.status === 'complete' && toNode.status === 'complete');

    const isVioletCalc = fromNode.status === 'running' || toNode.status === 'running';
    const isApproval = toNode.status === 'approval';
    const isComplete = fromNode.status === 'complete' && toNode.status === 'complete';
    const isSelectedLink = edge.from === selectedNodeId || edge.to === selectedNodeId;

    // Control points for smooth architectural conduit curves
    const midX = (fromL.x + toL.x) * 0.5;
    const midY = (fromL.y + toL.y) * 0.5;
    const dy = toL.y - fromL.y;
    const dx = toL.x - fromL.x;
    const bend = Math.abs(dy) > 30 ? 0.35 : 0.15;
    const c1x = fromL.x + dx * 0.42;
    const c1y = fromL.y + dy * bend;
    const c2x = toL.x - dx * 0.42;
    const c2y = toL.y - dy * bend;

    // Base conduit line
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(fromL.x, fromL.y);
    ctx.bezierCurveTo(c1x, c1y, c2x, c2y, toL.x, toL.y);

    if (isVioletCalc) {
      ctx.strokeStyle = 'rgba(168, 85, 247, 0.78)';
      ctx.lineWidth = 2.2;
    } else if (isApproval) {
      ctx.strokeStyle = 'rgba(255, 179, 71, 0.82)';
      ctx.lineWidth = 2.2;
    } else if (isComplete) {
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.68)';
      ctx.lineWidth = 1.9;
    } else if (isSelectedLink) {
      ctx.strokeStyle = 'rgba(56, 226, 255, 0.62)';
      ctx.lineWidth = 1.7;
    } else {
      ctx.strokeStyle = 'rgba(56, 226, 255, 0.24)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([4, 4]);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Animated energy packets flowing along the conduit
    const packetCount = isFlowActive ? 3 : 1;
    const speed = isVioletCalc ? 0.95 : isFlowActive ? 0.65 : 0.24;
    for (let p = 0; p < packetCount; p++) {
      const t = (timeSec * speed + edgeIdx * 0.21 + p / packetCount) % 1;
      const pt = cubicBezierPoint(fromL.x, fromL.y, c1x, c1y, c2x, c2y, toL.x, toL.y, t);

      const packetColor = isVioletCalc
        ? p % 2 === 0
          ? '#ffb347' // Amber data spark during violet calculation
          : '#c084fc'
        : isApproval
          ? '#ffb347'
          : isComplete
            ? '#34d399'
            : 'rgba(56, 226, 255, 0.75)';

      ctx.fillStyle = packetColor;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, isFlowActive ? 3.2 : 2.0, 0, Math.PI * 2);
      ctx.fill();

      // Soft aura around active packet
      if (isFlowActive) {
        ctx.fillStyle = isVioletCalc ? 'rgba(255, 179, 71, 0.28)' : 'rgba(56, 226, 255, 0.22)';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 6.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Edge label in expanded view placed at Bezier midpoint with crisp dark backing
    if (expanded) {
      const midPt = cubicBezierPoint(fromL.x, fromL.y, c1x, c1y, c2x, c2y, toL.x, toL.y, 0.5);
      ctx.font = '9px SpaceMono, monospace';
      const labelW = ctx.measureText(edge.label).width + 8;
      ctx.fillStyle = 'rgba(3, 10, 21, 0.82)';
      ctx.fillRect(midPt.x - labelW / 2, midPt.y - 7, labelW, 13);
      ctx.fillStyle = 'rgba(186, 230, 253, 0.82)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(edge.label, midPt.x, midPt.y);
    }

    ctx.restore();
  });

  // 4. Draw interactive architectural nodes
  layouts.forEach((layout) => {
    const node = graph.nodes[layout.id];
    const pal = STATUS_PALETTE[node.status];
    const isSelected = layout.id === selectedNodeId;
    const isHovered = layout.id === hoveredNodeId;
    const pulse = 0.5 + 0.5 * Math.sin(timeSec * 4.5 + layout.x * 0.02);

    const w = layout.rx * 2;
    const h = layout.ry * 2;
    const left = layout.x - layout.rx;
    const top = layout.y - layout.ry;

    ctx.save();

    // Outer reactive glow ring for running / approval / selected
    if (node.status === 'running' || node.status === 'approval' || isSelected || isHovered) {
      ctx.shadowColor = isSelected ? '#ffb347' : pal.stroke;
      ctx.shadowBlur = node.status === 'running' ? 14 + pulse * 8 : isSelected ? 12 : 8;
    }

    // Node card body
    drawRoundedRect(ctx, left, top, w, h, 7);
    ctx.fillStyle = pal.fill;
    ctx.fill();

    ctx.lineWidth = isSelected ? 2.1 : isHovered ? 1.8 : 1.35;
    ctx.strokeStyle = isSelected ? '#ffd27d' : pal.stroke;
    ctx.stroke();

    ctx.shadowBlur = 0;

    // Status indicator dot (top-left inside node)
    const dotX = left + 9;
    const dotY = top + 9;
    ctx.fillStyle = pal.badge;
    ctx.beginPath();
    ctx.arc(dotX, dotY, node.status === 'running' ? 2.8 + pulse * 1.1 : 2.6, 0, Math.PI * 2);
    ctx.fill();

    // Node title
    ctx.font = expanded ? '700 11px ChakraPetch, sans-serif' : '700 9.5px ChakraPetch, sans-serif';
    ctx.fillStyle = '#eef4ff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const labelText = expanded ? node.label : node.shortLabel;
    ctx.fillText(labelText, layout.x + 2, layout.y - 4);

    // Status text
    ctx.font = expanded ? '9px SpaceMono, monospace' : '8px SpaceMono, monospace';
    ctx.fillStyle = pal.badge;
    const statusLabel =
      node.status === 'approval' ? 'APPROVAL' : node.status.toUpperCase();
    ctx.fillText(statusLabel, layout.x, layout.y + (expanded ? 10 : 8));

    // Selection corner reticle
    if (isSelected) {
      ctx.strokeStyle = '#ffd27d';
      ctx.lineWidth = 1.4;
      const m = 3;
      drawRoundedRect(ctx, left - m, top - m, w + m * 2, h + m * 2, 9);
      ctx.stroke();
    }

    ctx.restore();
  });

  // 5. Holographic scanline sweep
  const scanY = ((timeSec * 36) % (cssH + 20)) - 10;
  const scanGrad = ctx.createLinearGradient(0, scanY - 10, 0, scanY + 10);
  scanGrad.addColorStop(0, 'rgba(56, 226, 255, 0)');
  scanGrad.addColorStop(0.5, 'rgba(56, 226, 255, 0.14)');
  scanGrad.addColorStop(1, 'rgba(56, 226, 255, 0)');
  ctx.fillStyle = scanGrad;
  ctx.fillRect(0, scanY - 10, cssW, 20);

  // 6. Top & bottom blueprint technical metadata (auto-clamped to avoid overlap)
  ctx.font = '9.5px SpaceMono, monospace';
  const rightMeta = `NODES: 5  ${graph.updatedAt}`;
  const rightMetaW = ctx.measureText(rightMeta).width;
  const maxTitleW = Math.max(80, cssW - rightMetaW - 34);
  let titleText = `ARCH // ${graph.title}`;
  while (titleText.length > 10 && ctx.measureText(titleText).width > maxTitleW) {
    titleText = titleText.slice(0, -2) + '…';
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(186, 230, 253, 0.85)';
  ctx.fillText(titleText, 12, 16);

  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255, 210, 125, 0.85)';
  ctx.fillText(rightMeta, cssW - 12, 16);

  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(142, 162, 196, 0.72)';
  ctx.fillText('CLICK NODE TO INSPECT STREAM', 12, cssH - 8);

  ctx.restore();
}

export function serializeWorkflowBlueprint(graph: WorkflowGraphState): string {
  return JSON.stringify(
    {
      schema: 'knull.architectural-blueprint.v1',
      workflowId: graph.workflowId,
      title: graph.title,
      category: graph.category,
      updatedAt: graph.updatedAt,
      nodes: Object.values(graph.nodes).map((n) => ({
        id: n.id,
        label: n.label,
        role: n.role,
        status: n.status,
        taskDetail: n.taskDetail,
        payload: n.payload,
        latencyMs: n.latencyMs,
      })),
      edges: graph.edges,
    },
    null,
    2
  );
}
