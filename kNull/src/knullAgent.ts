import { UniversalAiClient } from './aiClient';
import { CommsService, type DraftedCalendarInvite } from './commsService';
import { DualMemoryStore } from './memoryStore';
import { OmniAppController } from './omniController';
import { isQuestionInput, resolveQaQuery } from './qaEngine';
import { ReliabilityEngine } from './reliabilityEngine';
import { ORDER_CATALOG, SystemBridgeService } from './systemBridge';
import { ModularToolRegistry } from './toolRegistry';
import type {
  AiSourceId,
  ArtifactItem,
  BlueprintData,
  CodeBlockSnippet,
  CoreState,
  FirewallCategory,
  LiveStatusPillState,
  OrderFlowState,
  OrderPlatform,
  PendingApprovalAction,
  PermissionKey,
  PermissionSettings,
  PersonalityMode,
  PipelineNode,
  StreamEntry,
  TerminalLogEntry,
  ToolExecutionResult,
  WorkflowEdge,
  WorkflowGraphState,
  WorkflowNodeData,
  WorkflowNodeId,
  WorkflowNodeStatus,
} from './types';

interface ScheduledStep {
  delayRemaining: number;
  run: () => void;
}

export interface AgentCallbacks {
  onStateChange: (state: CoreState) => void;
  onStatusPillChange?: (pill: LiveStatusPillState) => void;
  onMemoryChanged?: () => void;
  onOmniChanged?: (openMirrorTab?: boolean) => void;
  onStreamAdd: (entry: StreamEntry) => void;
  onTerminalLog?: (entry: TerminalLogEntry) => void;
  onPipelineChange: (active: PipelineNode | null, completed: PipelineNode[]) => void;
  onWorkflowUpdate: (graph: WorkflowGraphState, focusNode?: WorkflowNodeId, autoShowGraph?: boolean) => void;
  onCalculationBurst: () => void;
  onArtifactAdded: (artifact: ArtifactItem) => void;
  onVaultChanged: () => void;
  onCommsChanged?: (focusSubTab?: 'inbox' | 'calendar', openCommsTab?: boolean) => void;
  onSystemChanged?: (focusDevice?: 'laptop' | 'phone', openSystemTab?: boolean) => void;
  onOrderPrompt?: (flow: OrderFlowState | null) => void;
  onQaAnswer: (
    question: string,
    answer: string,
    topic: string,
    gatedStatus: 'allowed' | 'approved' | 'blocked',
    source?: AiSourceId | 'claude',
    codeBlocks?: CodeBlockSnippet[],
    providerLabel?: string
  ) => void;
  onSpeech: (text: string) => void;
  onApprovalChange: (pending: PendingApprovalAction | null) => void;
  onScoreIncrement: () => void;
  onSound: (
    sfx:
      | 'wake'
      | 'listen'
      | 'reason'
      | 'approval'
      | 'complete'
      | 'blueprint'
      | 'answer'
      | 'vault'
      | 'voiceConfirm'
      | 'apiSuccess'
      | 'error'
  ) => void;
}

const PERMISSION_LABELS: Record<PermissionKey, string> = {
  fileSystem: 'FILE SYSTEM',
  terminal: 'TERMINAL EXECUTION',
  browser: 'BROWSER AUTOMATION',
  calendarEmail: 'CALENDAR & EMAIL',
};

const WORKFLOW_EDGES: WorkflowEdge[] = [
  { from: 'trigger', to: 'planner', label: 'INTENT' },
  { from: 'planner', to: 'subagent', label: 'CONTEXT' },
  { from: 'planner', to: 'executor', label: 'PLAN SPEC' },
  { from: 'subagent', to: 'executor', label: 'MCP DATA' },
  { from: 'executor', to: 'output', label: 'VERIFY' },
];

function createInitialWorkflowNodes(): Record<WorkflowNodeId, WorkflowNodeData> {
  return {
    trigger: {
      id: 'trigger',
      label: 'Trigger / Wake',
      shortLabel: 'TRIGGER',
      role: 'Voice & Webhook Ingress',
      status: 'idle',
      taskDetail: 'Listening for voice command ("Knull wake up") or background webhook triggers.',
      payload: 'channel: spatial_voice_core | vad: standby',
      latencyMs: 6,
    },
    planner: {
      id: 'planner',
      label: 'Planner Core',
      shortLabel: 'PLANNER',
      role: 'Task Decomposition & Architecture',
      status: 'idle',
      taskDetail: 'Ready to decompose multi-step workflows, schematics, and high-script execution plans.',
      payload: 'model: knull-planner-v4 | dag: idle',
      latencyMs: 14,
    },
    subagent: {
      id: 'subagent',
      label: 'Browser / System',
      shortLabel: 'SUBAGENT',
      role: 'MCP Context & Telemetry Mesh',
      status: 'idle',
      taskDetail: 'Bridges live browser automation, calendar/email monitors, and local system probes.',
      payload: 'mcp://mesh -> 4 bridges online',
      latencyMs: 19,
      permission: 'browser',
    },
    executor: {
      id: 'executor',
      label: 'Script Executor',
      shortLabel: 'EXECUTOR',
      role: 'High-Script & CAD Synthesizer',
      status: 'idle',
      taskDetail: 'Sandboxed terminal runner and blueprint synthesizer gated by owner approval.',
      payload: 'sandbox: armed | approval_gate: active',
      latencyMs: 22,
      permission: 'terminal',
    },
    output: {
      id: 'output',
      label: 'Verify / Output',
      shortLabel: 'OUTPUT',
      role: 'Audit Lock-In & Artifact Export',
      status: 'idle',
      taskDetail: 'Validates checksums, commits memory nodes, and streams artifacts to viewport.',
      payload: 'audit: standby | exports: ready',
      latencyMs: 9,
    },
  };
}

export class KnullAgent {
  public coreState: CoreState = 'idle';
  public personalityMode: PersonalityMode = 'protocol';
  public aiClient = new UniversalAiClient();
  public memory = new DualMemoryStore();
  public tools = new ModularToolRegistry();
  public reliability = new ReliabilityEngine();
  public comms = new CommsService();
  public systemBridge = new SystemBridgeService();
  public omni = new OmniAppController();
  public ownerName = 'Commander';
  public activeTask: string | null = null;
  public score = 0;
  public latencyMs = 18;
  public tokensPerSec = 0;
  public memoryNodes = 1420;

  public permissions: PermissionSettings = {
    fileSystem: true,
    terminal: true,
    browser: true,
    calendarEmail: true,
    requireApproval: true,
  };

  public artifacts: ArtifactItem[] = [];
  public lastQaAnswer: string | null = null;
  public pendingApproval: PendingApprovalAction | null = null;
  public pendingOrderFlow: OrderFlowState | null = null;
  public workflowGraph: WorkflowGraphState;

  private callbacks: AgentCallbacks;
  private queue: ScheduledStep[] = [];
  private simTime = 0;
  private proactiveCountdown = 28;
  private proactiveCount = 0;
  private idleResetTimer = 0;
  private entrySeq = 0;
  private workflowSeq = 1;
  private qaRequestSeq = 0;
  private lastCommandWasVoice = false;

  constructor(callbacks: AgentCallbacks) {
    this.callbacks = callbacks;
    this.reliability.setOnChange((pill) => {
      this.callbacks.onStatusPillChange?.(pill);
    });
    this.workflowGraph = {
      workflowId: 'wf-001',
      title: 'Spatial Core Standby Mesh',
      category: 'standby',
      updatedAt: 'T+00:00',
      nodes: createInitialWorkflowNodes(),
      edges: WORKFLOW_EDGES,
      activeNodeId: null,
    };
    this.seedInitialArtifacts();
  }

  /**
   * Executes a modular tool through the Plan -> Execute -> Verify loop with
   * Step-Counter, Loop Breaker, and output validation.
   */
  public executeVerifiedTool(
    toolId: string,
    args: Record<string, unknown>
  ): { ok: boolean; result?: ToolExecutionResult; haltedByBreaker?: boolean; reason?: string } {
    const schema = this.tools.get(toolId)?.schema;
    const risk = schema?.risk ?? 'safe';
    const guard = this.reliability.checkBeforeToolCall(toolId, args);
    if (!guard.allowed) {
      this.pushStream('LOOP BREAKER', 'alert', `${guard.analysis ?? 'Loop detected.'} ${guard.alternativeAction ?? ''}`);
      this.memory.recordMistakeResolution(
        guard.analysis ?? `Loop on ${toolId}`,
        guard.alternativeAction ?? 'Switched to fallback strategy'
      );
      this.callbacks.onMemoryChanged?.();
      return { ok: false, haltedByBreaker: true, reason: guard.analysis };
    }

    this.reliability.setPhase('executing', `Executing tool [${toolId}]...`, risk);
    const result = this.tools.invoke(toolId, args, {
      ownerName: this.ownerName,
      permissions: {
        fileSystem: this.permissions.fileSystem,
        terminal: this.permissions.terminal,
        browser: this.permissions.browser,
        calendarEmail: this.permissions.calendarEmail,
      },
    });

    const postGuard = this.reliability.recordToolResult(toolId, args, result);
    if (!postGuard.allowed) {
      this.pushStream('LOOP BREAKER', 'alert', `${postGuard.analysis ?? 'Repeated failure.'} ${postGuard.alternativeAction ?? ''}`);
      this.memory.recordMistakeResolution(
        postGuard.analysis ?? `Repeated failure in ${toolId}`,
        postGuard.alternativeAction ?? 'Switched to verified local fallback'
      );
      this.callbacks.onMemoryChanged?.();
      return { ok: false, result, haltedByBreaker: true, reason: postGuard.analysis };
    }

    if (result.ok && result.validated) {
      this.reliability.setPhase('verifying', `Verified [${toolId}]: ${result.summary.slice(0, 42)}`, risk);
      return { ok: true, result };
    }

    return { ok: false, result, reason: result.error ?? result.summary };
  }

  private cloneWorkflowGraph(graph: WorkflowGraphState): WorkflowGraphState {
    const nodes = {} as Record<WorkflowNodeId, WorkflowNodeData>;
    (Object.keys(graph.nodes) as WorkflowNodeId[]).forEach((k) => {
      nodes[k] = { ...graph.nodes[k] };
    });
    return {
      workflowId: graph.workflowId,
      title: graph.title,
      category: graph.category,
      updatedAt: graph.updatedAt,
      nodes,
      edges: graph.edges.map((e) => ({ ...e })),
      activeNodeId: graph.activeNodeId,
    };
  }

  private makeTemplateWorkflow(
    workflowId: string,
    title: string,
    category: WorkflowGraphState['category'],
    specs: Record<WorkflowNodeId, { detail: string; payload: string; latencyMs: number }>
  ): WorkflowGraphState {
    const nodes = createInitialWorkflowNodes();
    (Object.keys(specs) as WorkflowNodeId[]).forEach((id) => {
      nodes[id].status = 'complete';
      nodes[id].taskDetail = specs[id].detail;
      nodes[id].payload = specs[id].payload;
      nodes[id].latencyMs = specs[id].latencyMs;
    });
    return {
      workflowId,
      title,
      category,
      updatedAt: 'TEMPLATE',
      nodes,
      edges: WORKFLOW_EDGES,
      activeNodeId: 'output',
    };
  }

  private seedInitialArtifacts(): void {
    const initialBp: ArtifactItem = {
      id: 'art-init-bp',
      title: 'Knull Core Mk.IV',
      kind: 'blueprint',
      subtitle: 'Spatial Neural Reactor Blueprint',
      createdAt: 'T+00:00',
      isTemplate: true,
      blueprint: {
        subject: 'Knull Spatial Core',
        codeName: 'KSC-04',
        seed: 42,
        category: 'reactor',
        layerMode: 'all',
        specs: [
          { label: 'OUTPUT', value: '4.8 GW' },
          { label: 'SYNC LATENCY', value: '14 ms' },
          { label: 'CONTAINMENT', value: '99.94%' },
          { label: 'NODES', value: '1,420' },
        ],
        subsystems: ['Plasma Containment Field', 'Voice Spectrum Demodulator', 'MCP Tool Router'],
      },
      workflowSnapshot: this.cloneWorkflowGraph(this.workflowGraph),
    };

    const eventMeshBp: ArtifactItem = {
      id: 'art-tpl-event-mesh',
      title: 'Microservices Event Mesh',
      kind: 'blueprint',
      subtitle: 'Pre-Built Architectural Blueprint',
      createdAt: 'TEMPLATE',
      isTemplate: true,
      blueprint: {
        subject: 'Microservices Event Mesh',
        codeName: 'MEM-08',
        seed: 108,
        category: 'architecture',
        layerMode: 'all',
        specs: [
          { label: 'THROUGHPUT', value: '120k msg/s' },
          { label: 'P99 LATENCY', value: '8.4 ms' },
          { label: 'PARTITIONS', value: '32 Shards' },
          { label: 'RECOVERY', value: 'Zero-Loss DLQ' },
        ],
        subsystems: ['Edge API Gateway', 'Kafka / NATS Event Bus', 'Idempotent Worker Mesh'],
      },
      workflowSnapshot: this.makeTemplateWorkflow('wf-tpl-mesh', 'Microservices Event Mesh', 'blueprint', {
        trigger: { detail: 'Ingests HTTP/gRPC events at Edge API Gateway with JWT auth.', payload: 'ingress: edge_gateway | tls: 1.3', latencyMs: 4 },
        planner: { detail: 'Routes events by topic schema into 32 partitioned event streams.', payload: 'broker: event_mesh | partitions: 32', latencyMs: 9 },
        subagent: { detail: 'Enriches payloads via Redis cache and distributed trace headers.', payload: 'trace: otel_w3c | cache_hit: 96%', latencyMs: 11 },
        executor: { detail: 'Stateless consumers process idempotent commands with backoff.', payload: 'workers: 12 pods | dlq: armed', latencyMs: 16 },
        output: { detail: 'Commits state changes & emits downstream audit webhooks.', payload: 'delivery: at_least_once | ok', latencyMs: 7 },
      }),
    };

    const spatialHudBp: ArtifactItem = {
      id: 'art-tpl-spatial-hud',
      title: 'Spatial HUD Pipeline',
      kind: 'blueprint',
      subtitle: 'Pre-Built Architectural Blueprint',
      createdAt: 'TEMPLATE',
      isTemplate: true,
      blueprint: {
        subject: 'Spatial HUD Pipeline',
        codeName: 'SHP-12',
        seed: 214,
        category: 'cybernetics',
        layerMode: 'all',
        specs: [
          { label: 'FRAME TARGET', value: '60 FPS' },
          { label: 'BLOOM PASS', value: 'Half-Res' },
          { label: 'AUDIO VAD', value: '256-bin FFT' },
          { label: 'CV HAND', value: '30 Hz YCbCr' },
        ],
        subsystems: ['WebGL2 Core Renderer', 'Voice & Hand Telemetry Bus', 'Glassmorphic Bento HUD'],
      },
      workflowSnapshot: this.makeTemplateWorkflow('wf-tpl-hud', 'Spatial HUD Pipeline', 'blueprint', {
        trigger: { detail: 'Captures pointer, voice FFT, and webcam hand landmarks.', payload: 'inputs: voice + cv_hand + pointer', latencyMs: 5 },
        planner: { detail: 'Normalizes gesture deltas and dispatches typed state updates.', payload: 'bus: event_queue | smooth: 0.32', latencyMs: 8 },
        subagent: { detail: 'Computes 3D orbital shaders, particle bursts, and drone path.', payload: 'webgl2: core_scene | dpr: <=2', latencyMs: 12 },
        executor: { detail: 'Runs half-resolution selective bloom & compositing pass.', payload: 'postfx: half_res_bloom | 6.8ms', latencyMs: 14 },
        output: { detail: 'Syncs Bento glass HUD telemetry overlays at 60Hz.', payload: 'hud: bento_3zone | fps: 60', latencyMs: 6 },
      }),
    };

    const reactHookTemplate: ArtifactItem = {
      id: 'art-tpl-react-hook',
      title: 'React Custom Hook',
      kind: 'code',
      subtitle: 'Coding Template • Debounced Async Sync Hook',
      createdAt: 'TEMPLATE',
      isTemplate: true,
      language: 'typescript',
      code: `import { useEffect, useState } from 'react';

export function useDebouncedFetch<T>(url: string, delayMs = 250) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new Error(\`HTTP \${res.status}\`);
        setData((await res.json()) as T);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setError(err instanceof Error ? err.message : 'Request failed');
        }
      } finally {
        setLoading(false);
      }
    }, delayMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [url, delayMs]);

  return { data, loading, error };
}`,
      workflowSnapshot: this.makeTemplateWorkflow('wf-tpl-react', 'Template: React Custom Hook', 'general', {
        trigger: { detail: 'URL or dependency changes trigger debounced effect hook.', payload: 'hook: useDebouncedFetch(url, 250)', latencyMs: 4 },
        planner: { detail: 'Schedules timer and instantiates AbortController guard.', payload: 'debounce: 250ms | abort: armed', latencyMs: 6 },
        subagent: { detail: 'Dispatches cancellable fetch request with typed JSON parse.', payload: 'fetch: signal_bound | json: T', latencyMs: 18 },
        executor: { detail: 'Updates React state safely while ignoring stale AbortErrors.', payload: 'state: { data, loading, error }', latencyMs: 8 },
        output: { detail: 'Cleans up timer & aborts in-flight calls on unmount.', payload: 'cleanup: verified | leak_free', latencyMs: 5 },
      }),
    };

    const wsStreamerTemplate: ArtifactItem = {
      id: 'art-tpl-ws-streamer',
      title: 'WebSocket Streamer',
      kind: 'code',
      subtitle: 'Coding Template • Auto-Reconnect Stream Client',
      createdAt: 'TEMPLATE',
      isTemplate: true,
      language: 'typescript',
      code: `export class ResilientSocket<T> {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private closed = false;

  constructor(
    private readonly url: string,
    private readonly onMessage: (msg: T) => void
  ) {}

  public connect(): void {
    this.closed = false;
    this.ws = new WebSocket(this.url);
    this.ws.onopen = () => {
      this.attempt = 0;
    };
    this.ws.onmessage = (ev) => {
      try {
        this.onMessage(JSON.parse(String(ev.data)) as T);
      } catch {
        // Ignore malformed frames
      }
    };
    this.ws.onclose = () => {
      if (this.closed) return;
      const backoff = Math.min(10000, 400 * Math.pow(2, this.attempt++));
      setTimeout(() => this.connect(), backoff);
    };
  }

  public send(payload: unknown): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  public disconnect(): void {
    this.closed = true;
    this.ws?.close();
  }
}`,
      workflowSnapshot: this.makeTemplateWorkflow('wf-tpl-ws', 'Template: WebSocket Streamer', 'general', {
        trigger: { detail: 'Client invokes connect() to establish full-duplex socket.', payload: 'proto: wss:// | state: CONNECTING', latencyMs: 6 },
        planner: { detail: 'Resets exponential backoff counter on successful handshake.', payload: 'backoff: 400ms..10s | attempt: 0', latencyMs: 7 },
        subagent: { detail: 'Streams incoming frames through safe JSON parser.', payload: 'frames: typed<T> | guard: try/catch', latencyMs: 11 },
        executor: { detail: 'Handles disconnects with automatic jittered reconnection.', payload: 'reconnect: auto | clean_close: ok', latencyMs: 14 },
        output: { detail: 'Delivers verified real-time events to subscriber callbacks.', payload: 'stream: LIVE | zero_drop', latencyMs: 5 },
      }),
    };

    const restApiTemplate: ArtifactItem = {
      id: 'art-tpl-rest-handler',
      title: 'REST API Handler',
      kind: 'code',
      subtitle: 'Coding Template • Typed Async Endpoint Guard',
      createdAt: 'TEMPLATE',
      isTemplate: true,
      language: 'typescript',
      code: `export interface ApiResponse<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export async function handleCreateTask(req: Request): Promise<Response> {
  if (req.method !== 'POST') {
    return Response.json({ ok: false, error: 'Method Not Allowed' }, { status: 405 });
  }
  try {
    const body = (await req.json()) as { title?: string; priority?: string };
    const title = body.title?.trim();
    if (!title || title.length > 120) {
      return Response.json({ ok: false, error: 'Invalid task title' }, { status: 400 });
    }
    const created = {
      id: crypto.randomUUID(),
      title,
      priority: body.priority === 'high' ? 'high' : 'normal',
      createdAt: new Date().toISOString(),
    };
    return Response.json({ ok: true, data: created } satisfies ApiResponse<typeof created>, {
      status: 201,
    });
  } catch {
    return Response.json({ ok: false, error: 'Malformed JSON body' }, { status: 400 });
  }
}`,
      workflowSnapshot: this.makeTemplateWorkflow('wf-tpl-rest', 'Template: REST API Handler', 'general', {
        trigger: { detail: 'Receives HTTP POST request at /api/tasks endpoint.', payload: 'method: POST | content: json', latencyMs: 5 },
        planner: { detail: 'Validates HTTP verb and payload schema constraints.', payload: 'schema: title<=120 | priority', latencyMs: 8 },
        subagent: { detail: 'Generates UUIDv4 identifier and UTC timestamp metadata.', payload: 'id: crypto.randomUUID()', latencyMs: 9 },
        executor: { detail: 'Serializes typed ApiResponse<T> with 201 Created status.', payload: 'status: 201 | error_guard: 400/405', latencyMs: 12 },
        output: { detail: 'Returns structured JSON response to API caller.', payload: 'ok: true | audit: logged', latencyMs: 6 },
      }),
    };

    this.artifacts.push(
      initialBp,
      eventMeshBp,
      spatialHudBp,
      reactHookTemplate,
      wsStreamerTemplate,
      restApiTemplate
    );
  }

  public getVaultCounts(): { total: number; blueprints: number; templates: number; answers: number; projects: number } {
    let blueprints = 0;
    let templates = 0;
    let answers = 0;
    let projects = 0;
    for (const art of this.artifacts) {
      if (art.kind === 'blueprint') blueprints += 1;
      else if (art.kind === 'code') templates += 1;
      else if (art.kind === 'answer') answers += 1;
      else if (art.kind === 'project') projects += 1;
    }
    return { total: this.artifacts.length, blueprints, templates, answers, projects };
  }

  public hydrateVault(saved: ArtifactItem[]): void {
    if (!Array.isArray(saved) || saved.length === 0) return;
    const valid = saved.filter(
      (item): item is ArtifactItem =>
        Boolean(item && typeof item === 'object' && typeof item.id === 'string' && typeof item.title === 'string' && typeof item.kind === 'string')
    );
    if (valid.length === 0) return;
    const seen = new Set(valid.map((a) => a.id));
    const merged = [...valid];
    for (const existing of this.artifacts) {
      if (!seen.has(existing.id)) {
        merged.push(existing);
      }
    }
    this.artifacts = merged.slice(0, 32);
    const latestQa = this.artifacts.find((a) => a.kind === 'answer' && a.qaBody);
    if (latestQa?.qaBody) {
      this.lastQaAnswer = latestQa.qaBody.answer;
    }
    this.callbacks.onVaultChanged();
  }

  public saveCurrentProject(customName?: string): ArtifactItem {
    const stamp = this.nowStamp();
    const projectIndex = this.artifacts.filter((a) => a.kind === 'project').length + 1;
    const cleanName =
      customName?.trim() ||
      (this.workflowGraph.category !== 'standby'
        ? `${this.workflowGraph.title.slice(0, 22)} Snap`
        : `Spatial Project #${projectIndex}`);

    const summary = `Workflow "${this.workflowGraph.title}" • ${this.score} completed tasks • ${this.memoryNodes.toLocaleString()} memory nodes`;
    const artifact: ArtifactItem = {
      id: `art-proj-${Date.now()}-${this.artifacts.length}`,
      title: cleanName,
      kind: 'project',
      subtitle: `Saved Workspace Project (${stamp})`,
      createdAt: stamp,
      savedManually: true,
      projectBody: {
        projectName: cleanName,
        summary,
        ownerName: this.ownerName,
        workflowSnapshot: this.cloneWorkflowGraph(this.workflowGraph),
        permissionsSnapshot: { ...this.permissions },
        tasksCompleted: this.score,
        savedAt: stamp,
      },
    };

    this.artifacts.unshift(artifact);
    if (this.artifacts.length > 32) this.artifacts.length = 32;
    this.callbacks.onSound('vault');
    this.callbacks.onArtifactAdded(artifact);
    this.callbacks.onVaultChanged();
    this.pushStream('VAULT', 'success', `Saved project "${cleanName}" to Artifact Vault.`);
    return artifact;
  }

  public loadArtifact(id: string): boolean {
    const target = this.artifacts.find((a) => a.id === id);
    if (!target) return false;

    if (target.kind === 'project' && target.projectBody) {
      this.workflowGraph = this.cloneWorkflowGraph(target.projectBody.workflowSnapshot);
      this.callbacks.onWorkflowUpdate(this.workflowGraph, 'planner', true);
      this.callbacks.onSound('vault');
      this.pushStream('VAULT', 'success', `Reloaded project "${target.projectBody.projectName}" into live workspace.`);
      this.callbacks.onSpeech(`Project ${target.projectBody.projectName} restored from the Artifact Vault, ${this.ownerName}.`);
      return true;
    }

    if (target.kind === 'blueprint') {
      if (target.workflowSnapshot) {
        this.workflowGraph = this.cloneWorkflowGraph(target.workflowSnapshot);
        this.callbacks.onWorkflowUpdate(this.workflowGraph, 'executor', true);
      } else if (target.blueprint) {
        this.beginWorkflowGraph(`Blueprint: ${target.blueprint.subject}`, 'blueprint', `vault_reload: ${target.blueprint.codeName}`, true);
        this.updateWorkflowNode('planner', 'complete', `Loaded ${target.blueprint.subject} geometry from Vault.`, `code: ${target.blueprint.codeName}`, 12);
        this.updateWorkflowNode('executor', 'complete', 'Blueprint CAD layers verified.', `class: ${target.blueprint.category.toUpperCase()}`, 15);
        this.updateWorkflowNode('output', 'complete', 'Restored blueprint ready for inspection.', 'source: artifact_vault', 8, true);
      }
      this.callbacks.onSound('blueprint');
      this.pushStream('VAULT', 'success', `Loaded blueprint "${target.title}" into active Node Graph.`);
      return true;
    }

    if (target.kind === 'code') {
      if (target.workflowSnapshot) {
        this.workflowGraph = this.cloneWorkflowGraph(target.workflowSnapshot);
        this.callbacks.onWorkflowUpdate(this.workflowGraph, 'executor', true);
      } else {
        this.beginWorkflowGraph(`Template: ${target.title}`, 'general', `template: ${target.title}`, true);
        this.updateWorkflowNode('planner', 'complete', `Loaded ${target.title} (${target.language ?? 'code'}) template.`, 'source: artifact_vault', 10);
        this.updateWorkflowNode('executor', 'complete', 'Template code verified and ready for integration.', `lang: ${target.language ?? 'ts'}`, 14);
        this.updateWorkflowNode('output', 'complete', 'Template loaded into active Node Graph.', 'status: ready', 7, true);
      }
      this.callbacks.onSound('vault');
      this.pushStream('VAULT', 'success', `Loaded coding template "${target.title}" into active Node Graph.`);
      return true;
    }

    if (target.kind === 'answer' && target.qaBody) {
      this.lastQaAnswer = target.qaBody.answer;
      this.callbacks.onSound('answer');
      this.callbacks.onQaAnswer(
        target.qaBody.question,
        target.qaBody.answer,
        target.qaBody.topic,
        target.qaBody.gatedStatus,
        target.qaBody.source,
        target.qaBody.codeBlocks,
        target.qaBody.providerLabel
      );
      this.callbacks.onSpeech(target.qaBody.answer);
      this.pushStream('VAULT Q&A', 'voice', `Replayed answer for "${target.qaBody.question}".`);
      return true;
    }

    return false;
  }

  public deleteArtifact(id: string): boolean {
    const idx = this.artifacts.findIndex((a) => a.id === id);
    if (idx === -1) return false;
    const removed = this.artifacts.splice(idx, 1)[0];
    this.callbacks.onVaultChanged();
    this.pushStream('VAULT', 'thought', `Removed "${removed.title}" from Artifact Vault.`);
    return true;
  }

  private nowStamp(): string {
    const sec = Math.floor(this.simTime);
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `T+${m}:${s}`;
  }

  private beginWorkflowGraph(
    title: string,
    category: WorkflowGraphState['category'],
    triggerPayload: string,
    autoShowGraph = false
  ): void {
    this.workflowSeq += 1;
    const nodes = createInitialWorkflowNodes();
    nodes.trigger.status = 'complete';
    nodes.trigger.taskDetail = `Ingested command trigger for "${title}".`;
    nodes.trigger.payload = triggerPayload;
    nodes.trigger.latencyMs = 5 + (this.workflowSeq % 6);

    this.workflowGraph = {
      workflowId: `wf-${String(this.workflowSeq).padStart(3, '0')}`,
      title,
      category,
      updatedAt: this.nowStamp(),
      nodes,
      edges: WORKFLOW_EDGES,
      activeNodeId: 'trigger',
    };
    this.callbacks.onWorkflowUpdate(this.workflowGraph, 'trigger', autoShowGraph);
  }

  private updateWorkflowNode(
    id: WorkflowNodeId,
    status: WorkflowNodeStatus,
    taskDetail: string,
    payload: string,
    latencyMs?: number,
    autoShowGraph = false
  ): void {
    const node = this.workflowGraph.nodes[id];
    node.status = status;
    node.taskDetail = taskDetail;
    node.payload = payload;
    if (latencyMs !== undefined) node.latencyMs = latencyMs;
    this.workflowGraph.updatedAt = this.nowStamp();
    this.workflowGraph.activeNodeId = status === 'running' || status === 'approval' ? id : this.workflowGraph.activeNodeId;
    this.callbacks.onWorkflowUpdate(this.workflowGraph, id, autoShowGraph);
  }

  public resetWorkflowGraph(): void {
    this.workflowSeq += 1;
    this.workflowGraph = {
      workflowId: `wf-${String(this.workflowSeq).padStart(3, '0')}`,
      title: 'Spatial Core Standby Mesh',
      category: 'standby',
      updatedAt: this.nowStamp(),
      nodes: createInitialWorkflowNodes(),
      edges: WORKFLOW_EDGES,
      activeNodeId: null,
    };
    this.callbacks.onPipelineChange(null, []);
    this.callbacks.onWorkflowUpdate(this.workflowGraph, 'trigger', false);
    this.pushStream('BLUEPRINT', 'thought', 'Architectural workflow graph reset to standby.');
  }

  public generateArchitecturalBlueprint(customSubject?: string): void {
    const presets = [
      'Autonomous Edge Deploy Pipeline',
      'Orbital Recon Drone Telemetry Mesh',
      'Fusion Core Containment Automation',
      'Zero-Downtime Cluster Orchestrator',
    ];
    const subject = customSubject ?? presets[this.workflowSeq % presets.length];
    this.runBlueprintWorkflow(subject, true);
  }

  public setPersonalityMode(mode: PersonalityMode, announce = true): void {
    this.personalityMode = mode;
    const labels: Record<PersonalityMode, string> = {
      protocol: 'PROTOCOL (Balanced Tactical)',
      overclocked: 'OVERCLOCKED (High-Energy Kinetic)',
      analytical: 'ANALYTICAL (Deep Precision)',
    };
    const spoken: Record<PersonalityMode, string> = {
      protocol: `Protocol mode engaged, ${this.ownerName}. Balanced telemetry online.`,
      overclocked: `Overclocked mode live, ${this.ownerName}! Full throttle—hit me with your toughest problem!`,
      analytical: `Analytical matrix active, ${this.ownerName}. Prioritizing structured decomposition and edge-case rigor.`,
    };
    this.pushStream('PERSONALITY', 'success', `Switched Knull persona to ${labels[mode]}.`);
    if (announce) {
      this.callbacks.onSpeech(spoken[mode]);
    }
  }

  private applyPersonalityTone(text: string): string {
    if (this.personalityMode === 'overclocked') {
      return `⚡ [OVERCLOCKED] ${text}`;
    }
    if (this.personalityMode === 'analytical') {
      return `[ANALYTICAL] ${text}`;
    }
    return text;
  }

  public pushTerminalLog(
    level: TerminalLogEntry['level'],
    source: string,
    message: string
  ): void {
    this.entrySeq += 1;
    this.callbacks.onTerminalLog?.({
      id: `term-${this.entrySeq}`,
      timestamp: this.nowStamp(),
      level,
      source,
      message,
    });
  }

  private pushStream(tag: string, kind: StreamEntry['kind'], text: string): void {
    this.entrySeq += 1;
    const timestamp = this.nowStamp();
    this.callbacks.onStreamAdd({
      id: `log-${this.entrySeq}`,
      timestamp,
      tag,
      kind,
      text,
    });
    const level: TerminalLogEntry['level'] =
      kind === 'alert'
        ? 'warn'
        : kind === 'success'
          ? 'ok'
          : tag.includes('AI') || tag.includes('Q&A') || tag.includes('CLAUDE')
            ? 'ai'
            : 'sys';
    this.callbacks.onTerminalLog?.({
      id: `term-${this.entrySeq}`,
      timestamp,
      level,
      source: tag,
      message: text,
    });
  }

  private setState(state: CoreState): void {
    this.coreState = state;
    this.callbacks.onStateChange(state);
  }

  private schedule(delaySec: number, run: () => void): void {
    this.queue.push({ delayRemaining: delaySec, run });
  }

  private clearQueue(): void {
    this.queue.length = 0;
  }

  public getTimeOfDayGreeting(): string {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  }

  public wakeKnull(): void {
    this.clearQueue();
    this.activeTask = 'Voice Wake Handshake';
    this.setState('listening');
    this.callbacks.onSound('wake');
    this.callbacks.onPipelineChange('memory', []);
    this.memoryNodes += 12;

    this.beginWorkflowGraph('Voice Wake Handshake', 'general', 'wake_phrase: "Knull wake up"', false);
    this.updateWorkflowNode(
      'trigger',
      'complete',
      'Voice wake handshake authenticated for workspace owner.',
      `owner: ${this.ownerName} | mode: ${this.personalityMode}`,
      7
    );
    this.updateWorkflowNode(
      'output',
      'complete',
      'Spoken greeting synthesized and streamed to HUD.',
      'tts: active | latency: 12ms',
      12
    );

    const greeting =
      this.personalityMode === 'overclocked'
        ? `${this.getTimeOfDayGreeting()}, ${this.ownerName}! Knull is overclocked and ready—what are we building?`
        : this.personalityMode === 'analytical'
          ? `${this.getTimeOfDayGreeting()}, ${this.ownerName}. Knull Analytical Core initialized. State your query or objective.`
          : `${this.getTimeOfDayGreeting()}, ${this.ownerName}. I am Knull. What will I do?`;
    this.pushStream('VOICE CORE', 'voice', `Wake phrase recognized -> "${greeting}"`);
    this.callbacks.onSpeech(greeting);

    this.schedule(0.6, () => {
      this.callbacks.onPipelineChange(null, ['memory']);
      this.activeTask = null;
      this.idleResetTimer = 4.5;
    });
  }

  public handleCommand(rawInput: string, opts?: { fromVoice?: boolean }): void {
    const text = rawInput.trim();
    if (!text) return;

    const fromVoice = Boolean(opts?.fromVoice);
    this.lastCommandWasVoice = fromVoice;
    const lower = text.toLowerCase();
    this.pushStream(fromVoice ? 'OWNER VOICE' : 'OWNER', 'voice', `"${text}"`);

    // Dual-Memory: record in Short-Term Context & auto-extract Long-Term preferences/facts
    this.memory.addShortTermTurn('user', text);
    const extractedMem = this.memory.extractFromUserInput(text);
    if (extractedMem) {
      this.memoryNodes += 8;
      this.callbacks.onMemoryChanged?.();
      this.pushStream('MEMORY', 'success', `Saved [${extractedMem.category.toUpperCase()}]: ${extractedMem.content}`);
    }

    // Quota-Smart Routing + Plan -> Execute -> Verify initialization
    const route = this.aiClient.resolveModelRoute(text);
    this.reliability.beginTask(text, route.tier, route.shortLabel);
    const memHits = this.memory.search(text, 3);
    this.reliability.setPhase(
      'memory',
      memHits.length > 0
        ? `Searching memory (${memHits.length} recall hit${memHits.length > 1 ? 's' : ''})...`
        : 'Searching memory (0 prior hits)...'
    );

    if (lower.includes('wake up') || lower === 'wake knull' || lower === 'knull') {
      this.wakeKnull();
      return;
    }

    // Explicit Long-Term Memory commands
    if (/^(?:knull\s*,?\s*)?(?:please\s+)?(?:remember|note|save to memory)\b/i.test(text) && extractedMem) {
      this.reliability.setPhase('verifying', 'Verified Long-Term Memory persistence', 'safe');
      this.reliability.complete('Memory saved permanently');
      const reply = `Locked into permanent Long-Term Memory [${extractedMem.category.toUpperCase()}]: "${extractedMem.content}"`;
      this.memory.addShortTermTurn('assistant', reply);
      this.callbacks.onQaAnswer(text, reply, 'Long-Term Memory', 'allowed', 'local');
      this.completeTask(`Got it, ${this.ownerName}. I have saved that permanently to my Long-Term Memory.`);
      return;
    }

    if (/\b(what do you remember|show memory|memory recall|list memory|my memories|inspect memory)\b/i.test(lower)) {
      this.runMemoryRecallWorkflow(text);
      return;
    }

    if (/\b(clear memory|wipe memory|forget everything|reset memory)\b/i.test(lower)) {
      this.requestClearMemoryGuard();
      return;
    }

    if (/\b(test loop breaker|simulate loop|loop breaker)\b/i.test(lower)) {
      this.runLoopBreakerDemo();
      return;
    }

    // Conversational follow-up when Knull is waiting for what to order from Zomato / Blinkit
    if (this.pendingOrderFlow && this.pendingOrderFlow.stage === 'awaiting_item') {
      if (/\b(cancel|stop|never mind|nevermind|abort|no thanks)\b/i.test(lower)) {
        this.cancelOrderFlow();
        return;
      }
      if (!lower.includes('zomato') && !lower.includes('blinkit')) {
        this.selectOrderItem(text);
        return;
      }
    }

    // Compound Demo Command: Blinkit + MakeMyTrip together
    if ((lower.includes('blinkit') || lower.includes('zomato')) && lower.includes('makemytrip')) {
      this.runMakeMyTripWorkflow(text, true);
      return;
    }

    // Omni-App & Media Controller (Spotify, YouTube, MakeMyTrip, Instagram, WhatsApp, Clear App Data)
    if (this.tryHandleOmniAppCommand(text, lower)) {
      return;
    }

    // Zomato & Blinkit Order Flow
    if (lower.includes('zomato') || lower.includes('blinkit')) {
      const platform: OrderPlatform = lower.includes('blinkit') ? 'Blinkit' : 'Zomato';
      const extracted = this.extractOrderItemFromCommand(text, platform);
      this.startOrderFlow(platform, extracted ?? undefined);
      return;
    }

    // Real-Life File Deletion Guard
    const wantsDeleteFile =
      /\b(delete|remove|erase|rm|trash|wipe)\b/i.test(lower) &&
      /\b(file|temp|tmp|cache|backup|proposal|screenshot|pdf|zip|tar|document|folder|laptop)\b/i.test(lower);
    if (wantsDeleteFile) {
      this.requestFileDeletion(text);
      return;
    }

    // Laptop & Phone System Control commands
    if (this.tryHandleSystemControlCommand(text, lower)) {
      return;
    }

    // Direct simulated payment / UPI / bank transfer request (triggers Security Firewall Modal)
    const wantsPayment =
      /\b(pay|payment|checkout|upi|bank transfer|transfer)\b/i.test(lower) &&
      /\b(bill|broadband|fiber|order|bank|upi|₹|rs|inr|\d+)\b/i.test(lower) &&
      !isQuestionInput(text);
    if (wantsPayment) {
      const amtMatch = text.match(/(?:₹|rs\.?\s*|inr\s*)(\d{2,5})/i) ?? text.match(/\b(\d{2,5})\b/);
      const amount = amtMatch ? Number.parseInt(amtMatch[1], 10) : 799;
      const isBroadband = /\b(broadband|fiber|bill)\b/i.test(lower);
      this.requestPaymentGuard({
        title: isBroadband ? `Pay Broadband Bill (₹${amount})?` : `Authorize Payment of ₹${amount}?`,
        merchant: isBroadband ? 'Home Fiber Billing' : 'Simulated Merchant Checkout',
        item: isBroadband ? 'Monthly Broadband Renewal' : text.slice(0, 48),
        amountInr: amount,
        onAuthorized: isBroadband
          ? () => {
              this.systemBridge.markNotificationPaid('notif-2');
              this.callbacks.onSystemChanged?.('phone', false);
            }
          : undefined,
      });
      return;
    }

    if (lower.startsWith('save project') || lower.startsWith('save workspace') || lower === 'save snapshot') {
      const custom = text.replace(/^(save project|save workspace|save snapshot)\s*(as|named)?\s*/i, '').trim();
      const proj = this.saveCurrentProject(custom || undefined);
      if (fromVoice) this.callbacks.onSound('voiceConfirm');
      this.callbacks.onSpeech(`Project ${proj.title} saved to your Artifact Vault, ${this.ownerName}.`);
      return;
    }

    if (lower.includes('proactive') || lower.includes('simulate alert') || (lower.includes('alert') && !isQuestionInput(text))) {
      this.triggerProactiveAlert();
      return;
    }

    // Simulated Gmail & Calendar voice/text commands
    const wantsDraftReply =
      /\b(draft|write|send|compose)\b/i.test(lower) && /\b(reply|email|mail|gmail)\b/i.test(lower);
    if (wantsDraftReply || lower.startsWith('reply to ')) {
      const matched = this.comms.findEmailByQuery(text);
      this.draftReplyToEmail(matched?.id);
      return;
    }

    const wantsScheduleMeeting =
      /\b(schedule|book|create|add|set up)\b/i.test(lower) &&
      /\b(meeting|sync|call|invite|event|calendar)\b/i.test(lower);
    if (wantsScheduleMeeting) {
      this.scheduleMeeting(text);
      return;
    }

    const wantsCheckEmail =
      /\b(gmail|inbox|unread email|unread mail|check email|check my email|check mail|read email|read my inbox|any new email|emails)\b/i.test(
        lower
      );
    if (wantsCheckEmail) {
      this.checkUnreadEmails();
      return;
    }

    const wantsCheckCalendar =
      /\b(calendar|today'?s schedule|my schedule|summarize schedule|upcoming meetings|my meetings|agenda)\b/i.test(
        lower
      );
    if (wantsCheckCalendar) {
      this.summarizeSchedule();
      return;
    }

    // Explicit blueprint generation requests
    const wantsBlueprintBuild =
      /\b(generate|make|create|build|draft|draw|design)\b/i.test(lower) &&
      /\b(blueprint|schematic|architecture|workflow)\b/i.test(lower);
    if (wantsBlueprintBuild) {
      const subject = this.extractBlueprintSubject(text);
      this.runBlueprintWorkflow(subject, true);
      return;
    }

    if (lower.includes('system check') || lower.includes('run diagnostic') || lower === 'diagnostic' || lower === 'telemetry') {
      this.runSystemDiagnosticWorkflow();
      return;
    }

    if (lower.startsWith('draft deploy') || lower.startsWith('deploy ') || lower === 'deploy') {
      this.runHighStakesScriptWorkflow(text);
      return;
    }

    // Real-World Problem-Solving Agent Workflows (Antigravity / Muse-style multi-step execution)
    const problemDomain = this.detectProblemSolvingDomain(text);
    if (problemDomain) {
      this.runProblemSolvingWorkflow(text, problemDomain, fromVoice);
      return;
    }

    // Route all questions, coding prompts, daily life queries, and AI requests through Q&A / Universal AI
    if (isQuestionInput(text) || this.aiClient.isActive()) {
      this.runQaWorkflow(text, fromVoice);
      return;
    }

    if (lower.includes('blueprint') || lower.includes('schematic') || lower.includes('workflow')) {
      const subject = this.extractBlueprintSubject(text);
      this.runBlueprintWorkflow(subject, true);
      return;
    }

    // Default to Q&A engine so users always receive a helpful answer instead of a stub
    this.runQaWorkflow(text, fromVoice);
  }

  public checkUnreadEmails(): void {
    this.clearQueue();
    this.activeTask = 'Scanning Gmail Inbox';
    this.setState('reasoning');
    this.callbacks.onCalculationBurst();
    this.callbacks.onSound('reason');
    this.callbacks.onPipelineChange('planner', []);
    this.tokensPerSec = 124;

    this.beginWorkflowGraph('Gmail Inbox Brief', 'general', 'mcp://gmail -> list_unread', false);
    this.updateWorkflowNode('planner', 'running', 'Verifying Calendar & Email permission bridge.', 'perm: calendarEmail', 12);

    this.schedule(0.4, () => {
      if (!this.permissions.calendarEmail) {
        this.updateWorkflowNode('subagent', 'blocked', 'Blocked: Calendar & Email permission is OFF.', 'gate: calendarEmail=false', 0);
        this.callbacks.onSound('error');
        this.pushStream('SAFETY GATE', 'alert', 'Cannot read Gmail inbox: Calendar & Email permission is OFF.');
        this.callbacks.onSpeech(`Calendar and Email access is disabled, ${this.ownerName}. Enable it in Permissions to check your inbox.`);
        this.setState('idle');
        this.tokensPerSec = 0;
        this.activeTask = null;
        return;
      }

      const summary = this.comms.buildUnreadSummary();
      this.memoryNodes += 12;
      this.updateWorkflowNode('planner', 'complete', 'Gmail triage query authorized.', 'scope: inbox.readonly', 11);
      this.updateWorkflowNode('subagent', 'complete', `Fetched ${this.comms.getUnreadCount()} unread messages from workspace Gmail.`, 'mcp://gmail -> 200 OK', 17);
      this.updateWorkflowNode('executor', 'complete', 'Prioritized unread threads by sender & urgency.', `unread: ${this.comms.getUnreadCount()}`, 14);
      this.updateWorkflowNode('output', 'complete', 'Opened Comms Inbox and delivered voice brief.', 'panel: comms/inbox', 8);

      this.callbacks.onCommsChanged?.('inbox', true);
      this.callbacks.onPipelineChange(null, ['planner', 'browser', 'executor', 'memory']);
      this.callbacks.onQaAnswer('Check unread emails', `${summary.headline}\n\n${summary.detail}`, 'Gmail Brief', 'allowed', 'local');
      this.callbacks.onSound(this.lastCommandWasVoice ? 'voiceConfirm' : 'apiSuccess');
      this.score += 1;
      this.activeTask = null;
      this.tokensPerSec = 0;
      this.latencyMs = 15;
      this.setState('complete');
      this.callbacks.onScoreIncrement();
      this.callbacks.onSpeech(summary.spoken);
      this.pushStream('GMAIL BRIDGE', 'success', `${summary.headline} briefed to ${this.ownerName}.`);
      this.idleResetTimer = 3.0;
    });
  }

  public summarizeSchedule(): void {
    this.clearQueue();
    this.activeTask = 'Summarizing Today\'s Calendar';
    this.setState('reasoning');
    this.callbacks.onCalculationBurst();
    this.callbacks.onSound('reason');
    this.callbacks.onPipelineChange('planner', []);
    this.tokensPerSec = 118;

    this.beginWorkflowGraph('Calendar Schedule Brief', 'general', 'mcp://calendar -> today_events', false);
    this.updateWorkflowNode('planner', 'running', 'Checking Calendar & Email bridge authorization.', 'perm: calendarEmail', 12);

    this.schedule(0.4, () => {
      if (!this.permissions.calendarEmail) {
        this.updateWorkflowNode('subagent', 'blocked', 'Blocked: Calendar & Email permission is OFF.', 'gate: calendarEmail=false', 0);
        this.callbacks.onSound('error');
        this.pushStream('SAFETY GATE', 'alert', 'Cannot read Calendar: Calendar & Email permission is OFF.');
        this.callbacks.onSpeech(`Calendar access is disabled, ${this.ownerName}. Enable it in Permissions to view your schedule.`);
        this.setState('idle');
        this.tokensPerSec = 0;
        this.activeTask = null;
        return;
      }

      const summary = this.comms.buildScheduleSummary();
      this.memoryNodes += 10;
      this.updateWorkflowNode('planner', 'complete', 'Calendar query authorized.', 'scope: calendar.readonly', 10);
      this.updateWorkflowNode('subagent', 'complete', `Loaded ${this.comms.getEvents().length} scheduled events for today.`, 'mcp://calendar -> 200 OK', 16);
      this.updateWorkflowNode('executor', 'complete', 'Ordered meetings chronologically with conflict check.', 'conflicts: 0', 13);
      this.updateWorkflowNode('output', 'complete', 'Opened Comms Calendar and delivered voice brief.', 'panel: comms/calendar', 8);

      this.callbacks.onCommsChanged?.('calendar', true);
      this.callbacks.onPipelineChange(null, ['planner', 'browser', 'executor', 'memory']);
      this.callbacks.onQaAnswer("Summarize today's schedule", `${summary.headline}\n\n${summary.detail}`, 'Calendar Brief', 'allowed', 'local');
      this.callbacks.onSound(this.lastCommandWasVoice ? 'voiceConfirm' : 'apiSuccess');
      this.score += 1;
      this.activeTask = null;
      this.tokensPerSec = 0;
      this.latencyMs = 14;
      this.setState('complete');
      this.callbacks.onScoreIncrement();
      this.callbacks.onSpeech(summary.spoken);
      this.pushStream('CALENDAR BRIDGE', 'success', `${summary.headline} summarized for ${this.ownerName}.`);
      this.idleResetTimer = 3.0;
    });
  }

  public draftReplyToEmail(emailId?: string, customNote?: string): void {
    this.clearQueue();
    const target =
      (emailId ? this.comms.getEmails().find((e) => e.id === emailId) : undefined) ??
      this.comms.getUnreadEmails()[0] ??
      this.comms.getEmails()[0];
    if (!target) return;

    this.activeTask = `Drafting Reply to ${target.fromName}`;
    this.setState('reasoning');
    this.callbacks.onCalculationBurst();
    this.callbacks.onSound('reason');
    this.callbacks.onPipelineChange('planner', []);
    this.tokensPerSec = 136;

    this.beginWorkflowGraph(`Gmail Reply: ${target.fromName}`, 'proactive', `reply_to: ${target.fromEmail}`, false);
    this.updateWorkflowNode('planner', 'running', `Composing contextual reply to ${target.fromName}.`, `subject: Re: ${target.subject}`, 15);

    this.schedule(0.45, () => {
      if (!this.permissions.calendarEmail) {
        this.updateWorkflowNode('executor', 'blocked', 'Blocked: Calendar & Email permission is OFF.', 'gate: calendarEmail=false', 0);
        this.callbacks.onSound('error');
        this.pushStream('SAFETY GATE', 'alert', 'Cannot send email: Calendar & Email permission is disabled.');
        this.callbacks.onSpeech(`Calendar and Email permission is off, ${this.ownerName}.`);
        this.setState('idle');
        this.tokensPerSec = 0;
        this.activeTask = null;
        return;
      }

      const draft = this.comms.createReplyDraft(target.id, this.ownerName, customNote);
      if (!draft) return;

      this.updateWorkflowNode('planner', 'complete', 'Contextual email reply drafted.', `to: ${draft.toEmail}`, 14);
      this.updateWorkflowNode('subagent', 'complete', 'Thread headers and recipients verified.', `subject: ${draft.subject}`, 16);
      this.callbacks.onCommsChanged?.('inbox', true);

      const finishSend = () => {
        this.comms.commitSentReply(draft);
        this.callbacks.onCommsChanged?.('inbox', true);
        this.updateWorkflowNode('executor', 'complete', `Reply dispatched to ${draft.toEmail}.`, 'smtp: 250 OK', 21);
        this.updateWorkflowNode('output', 'complete', 'Thread marked read & replied in Comms.', 'status: SENT', 9);
        this.callbacks.onPipelineChange(null, ['planner', 'browser', 'executor', 'memory']);
        this.pushStream('GMAIL DISPATCH', 'success', `Sent reply "${draft.subject}" to ${draft.toName}.`);
        this.completeTask(`Reply sent to ${draft.toName}, ${this.ownerName}.`);
      };

      if (this.permissions.requireApproval) {
        this.updateWorkflowNode('executor', 'approval', 'Outbound email staged — awaiting 1-click owner approval.', 'gate: human_in_the_loop', 18);
        this.callbacks.onSpeech(`I drafted a reply to ${draft.toName}. Approve when ready to send, ${this.ownerName}.`);
        this.pushStream('GMAIL DRAFT', 'tool', `Staged reply to ${draft.toName} (${draft.subject}) — awaiting approval.`);
        this.requestApproval({
          id: `appr-mail-${Date.now()}`,
          title: `Send Email Reply to ${draft.toName}?`,
          description: `To: ${draft.toEmail} • Subject: ${draft.subject} — "${draft.body.replace(/\n+/g, ' ').slice(0, 150)}"`,
          permission: 'calendarEmail',
          permissionLabel: PERMISSION_LABELS.calendarEmail,
          onApprove: finishSend,
          onDeny: () => {
            this.updateWorkflowNode('executor', 'blocked', 'Owner cancelled outbound email reply.', 'status: discarded', 0);
            this.callbacks.onSound('error');
            this.pushStream('SAFETY GATE', 'alert', `Email reply to ${draft.toName} cancelled by owner.`);
            this.callbacks.onSpeech('Understood. Email draft discarded.');
            this.setState('idle');
            this.tokensPerSec = 0;
            this.activeTask = null;
          },
        });
      } else {
        finishSend();
      }
    });
  }

  public scheduleMeeting(rawCommandOrInvite: string | DraftedCalendarInvite): void {
    this.clearQueue();
    const invite: DraftedCalendarInvite =
      typeof rawCommandOrInvite === 'string'
        ? this.comms.parseMeetingRequest(rawCommandOrInvite)
        : rawCommandOrInvite;

    this.activeTask = `Scheduling: ${invite.title}`;
    this.setState('reasoning');
    this.callbacks.onCalculationBurst();
    this.callbacks.onSound('reason');
    this.callbacks.onPipelineChange('planner', []);
    this.tokensPerSec = 130;

    this.beginWorkflowGraph(`Calendar Invite: ${invite.title}`, 'proactive', `time: ${invite.timeLabel}`, false);
    this.updateWorkflowNode('planner', 'running', `Checking availability for "${invite.title}" at ${invite.timeLabel}.`, `attendees: ${invite.attendees.join(', ')}`, 14);

    this.schedule(0.45, () => {
      if (!this.permissions.calendarEmail) {
        this.updateWorkflowNode('executor', 'blocked', 'Blocked: Calendar & Email permission is OFF.', 'gate: calendarEmail=false', 0);
        this.callbacks.onSound('error');
        this.pushStream('SAFETY GATE', 'alert', 'Cannot book calendar invite: Calendar & Email permission is disabled.');
        this.callbacks.onSpeech(`Calendar permission is off, ${this.ownerName}. Enable it in Permissions to book meetings.`);
        this.setState('idle');
        this.tokensPerSec = 0;
        this.activeTask = null;
        return;
      }

      this.updateWorkflowNode('planner', 'complete', 'Time slot verified with zero conflicts.', `slot: ${invite.timeLabel}`, 12);
      this.updateWorkflowNode('subagent', 'complete', `Prepared invite for ${invite.attendees.join(', ')}.`, `room: ${invite.location}`, 16);
      this.callbacks.onCommsChanged?.('calendar', true);

      const finishBooking = () => {
        const added = this.comms.addCalendarEvent(invite);
        this.callbacks.onCommsChanged?.('calendar', true);
        this.updateWorkflowNode('executor', 'complete', `Booked "${added.title}" and sent calendar invites.`, `event_id: ${added.id}`, 19);
        this.updateWorkflowNode('output', 'complete', 'Calendar synchronized with Spatial Core HUD.', 'status: CONFIRMED', 8);
        this.callbacks.onPipelineChange(null, ['planner', 'browser', 'executor', 'memory']);
        this.pushStream('CALENDAR BOOKED', 'success', `Scheduled "${added.title}" (${added.timeLabel}) with ${added.attendees.join(', ')}.`);
        this.completeTask(`Meeting "${added.title}" is booked for ${added.timeLabel}, ${this.ownerName}.`);
      };

      if (this.permissions.requireApproval) {
        this.updateWorkflowNode('executor', 'approval', 'Calendar invite staged — awaiting 1-click owner approval.', 'gate: human_in_the_loop', 18);
        this.callbacks.onSpeech(`I prepared a calendar invite for ${invite.title} at ${invite.timeLabel}. Confirm to send invites, ${this.ownerName}.`);
        this.pushStream('CALENDAR DRAFT', 'tool', `Staged invite "${invite.title}" (${invite.timeLabel}) — awaiting approval.`);
        this.requestApproval({
          id: `appr-cal-${Date.now()}`,
          title: `Book Calendar Invite: ${invite.title}?`,
          description: `Time: ${invite.timeLabel} • Location: ${invite.location} • Attendees: ${invite.attendees.join(', ')}`,
          permission: 'calendarEmail',
          permissionLabel: PERMISSION_LABELS.calendarEmail,
          onApprove: finishBooking,
          onDeny: () => {
            this.updateWorkflowNode('executor', 'blocked', 'Owner cancelled calendar booking.', 'status: cancelled', 0);
            this.callbacks.onSound('error');
            this.pushStream('SAFETY GATE', 'alert', `Calendar invite "${invite.title}" cancelled by owner.`);
            this.callbacks.onSpeech('Understood. Calendar invite cancelled.');
            this.setState('idle');
            this.tokensPerSec = 0;
            this.activeTask = null;
          },
        });
      } else {
        finishBooking();
      }
    });
  }

  private detectProblemSolvingDomain(
    text: string
  ): 'research' | 'code_debug' | 'automation' | 'strategy' | null {
    const lower = text.toLowerCase();
    if (
      /\b(research|synthesize|market strategy|competitive analysis|deep dive|literature review|benchmark|compare options)\b/i.test(
        lower
      )
    ) {
      return 'research';
    }
    if (
      /\b(debug|refactor|race condition|root cause|memory leak|optimize performance|fix bug|code audit|code review)\b/i.test(
        lower
      )
    ) {
      return 'code_debug';
    }
    if (
      /\b(automate|automation|ci\/cd|incident response|pipeline|webhook automation|cron|orchestrate|end-to-end workflow)\b/i.test(
        lower
      )
    ) {
      return 'automation';
    }
    if (
      /\b(execution plan|30-day|roadmap|daily life|life strategy|career plan|solo founder|launch plan|study roadmap|solve real-world)\b/i.test(
        lower
      )
    ) {
      return 'strategy';
    }
    return null;
  }

  public runProblemSolvingWorkflow(
    promptText: string,
    domain: 'research' | 'code_debug' | 'automation' | 'strategy',
    fromVoice = false
  ): void {
    this.clearQueue();
    this.qaRequestSeq += 1;
    const reqId = this.qaRequestSeq;

    const domainMeta: Record<
      'research' | 'code_debug' | 'automation' | 'strategy',
      {
        title: string;
        topic: string;
        planThought: string;
        researchThought: string;
        execThought: string;
        verifyThought: string;
        artifactTitle: string;
        language: string;
        summary: string;
        spoken: string;
        code: string;
      }
    > = {
      research: {
        title: 'Research & Synthesis',
        topic: 'Research & Synthesis',
        planThought: `Decomposing "${promptText.slice(0, 64)}" into research questions, target cohorts, and verification criteria.`,
        researchThought:
          'Scanning domain benchmarks, competitor positioning, pricing tiers, and adoption bottlenecks across indexed sources.',
        execThought:
          'Synthesizing evidence matrix, key differentiators, go-to-market levers, and measurable launch KPIs.',
        verifyThought:
          'Cross-checked assumptions against market constraints; zero unsupported claims. Actionable brief archived.',
        artifactTitle: 'Research Synthesis Brief',
        language: 'markdown',
        summary:
          'Completed 4-stage Research & Synthesis:\n1. Problem Framing: Isolated core user pain points and decision criteria.\n2. Market Signals: Benchmarked top alternatives, pricing friction, and unmet workflow gaps.\n3. Strategic Recommendation: Focus on 10x faster onboarding, transparent pricing, and verifiable ROI.\n4. Verification: Added measurable 30/60/90-day validation metrics in the structured artifact below.',
        spoken: `Research and synthesis complete, ${this.ownerName}. I have compiled the market brief and measurable KPIs in your Artifact Vault.`,
        code: `# Research & Synthesis Brief
Objective: ${promptText}

## 1. Key Findings & Market Gaps
- Friction Point: Teams lose 4-6 hrs/week stitching fragmented tools together.
- Opportunity: Unified autonomous workflows with human-in-the-loop safety gates.
- Positioning: "Zero-setup problem solver with bring-your-own-AI flexibility."

## 2. Competitive Matrix
| Dimension        | Legacy Tools | Knull Agent Approach      |
|------------------|--------------|---------------------------|
| Setup Time       | Days         | < 2 minutes (BYOK)        |
| Multi-Model      | Locked-in    | Claude / OpenAI / Gemini  |
| Execution Proof  | Opaque       | Live DAG + Audit Vault    |

## 3. 30-Day Validation Plan
- [ ] Ship 3 flagship real-world templates & measure completion rate (>70%)
- [ ] Run 15 user interviews focusing on highest-leverage daily bottlenecks
- [ ] Publish transparent latency & accuracy benchmarks`,
      },
      code_debug: {
        title: 'Code & Debug Agent',
        topic: 'Code & Debug',
        planThought: `Isolating failure modes, concurrency boundaries, and reproduction steps for "${promptText.slice(0, 64)}".`,
        researchThought:
          'Inspecting async lifecycle patterns, AbortController cancellation semantics, and request sequencing guards.',
        execThought:
          'Synthesizing race-free TypeScript patch with monotonic request tokens, automatic cancellation, and typed errors.',
        verifyThought:
          'Verified stale responses are dropped deterministically, timers clean up on abort, and types pass strict checks.',
        artifactTitle: 'Race-Safe Async Patch',
        language: 'typescript',
        summary:
          'Completed 4-stage Code & Debug audit:\n1. Root Cause: Overlapping async requests resolve out of order, letting older responses overwrite newer state.\n2. Fix: Combine AbortController cancellation with a monotonic sequence guard.\n3. Verification: Guaranteed latest-wins state updates and zero memory leaks on unmount.',
        spoken: `Root cause isolated and patched, ${this.ownerName}. I saved the race-safe TypeScript implementation to your Artifact Vault.`,
        code: `// Knull Verifier-Approved Race-Safe Async Client
export class LatestWinsFetcher<T> {
  private seq = 0;
  private activeController: AbortController | null = null;

  public async run(url: string, timeoutMs = 8000): Promise<T | null> {
    this.activeController?.abort();
    const controller = new AbortController();
    this.activeController = controller;
    const token = ++this.seq;

    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new Error(\`HTTP \${res.status} fetching \${url}\`);
      const data = (await res.json()) as T;
      return token === this.seq ? data : null; // Drop stale responses
    } catch (err) {
      if ((err as Error).name === 'AbortError') return null;
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}`,
      },
      automation: {
        title: 'Workflow Automation',
        topic: 'Workflow Automation',
        planThought: `Mapping triggers, rollback gates, and notification webhooks for "${promptText.slice(0, 64)}".`,
        researchThought:
          'Reviewing zero-downtime deployment patterns, canary health checks, and automated incident triage playbooks.',
        execThought:
          'Generating declarative CI/CD + incident response pipeline YAML with automated rollback and Slack/Pager alerts.',
        verifyThought:
          'Validated schema syntax, idempotent retry policy, and human-approval production gate. Ready for deployment.',
        artifactTitle: 'CI/CD & Incident Pipeline',
        language: 'yaml',
        summary:
          'Completed 4-stage Workflow Automation design:\n1. Trigger: Push to main or P1 latency anomaly alert.\n2. Quality Gate: Typecheck, unit tests, and security scan run in parallel.\n3. Safe Rollout: 10% canary deploy with automatic rollback if error rate > 1%.\n4. Verification: Full YAML pipeline archived in your Artifact Vault.',
        spoken: `Automation pipeline synthesized and verified, ${this.ownerName}. The CI/CD and incident response spec is ready in your Artifact Vault.`,
        code: `# Knull Autonomous CI/CD & Incident Response Workflow
name: production-deploy-and-guard
on:
  push:
    branches: [main]
  webhook:
    events: [p1_latency_spike]

jobs:
  verify:
    steps:
      - run: npm run typecheck && npm test
      - run: npm run build
  canary_deploy:
    needs: verify
    strategy:
      canary_percent: 10
      health_window: 5m
      auto_rollback_if: "error_rate > 0.01 || p99_ms > 450"
  incident_triage:
    if: failure()
    steps:
      - notify: "#ops-alerts"
      - action: "capture_heap_snapshot && revert_last_green"`,
      },
      strategy: {
        title: 'Daily Life & Strategy',
        topic: 'Daily Life & Strategy',
        planThought: `Structuring high-leverage goals, energy blocks, and weekly milestones for "${promptText.slice(0, 64)}".`,
        researchThought:
          'Applying evidence-based deep-work cadence, constraint prioritization (80/20), and burnout-prevention guardrails.',
        execThought:
          'Building a concrete 30-day execution roadmap with daily time-blocks, KPIs, and weekly review checkpoints.',
        verifyThought:
          'Verified realistic daily capacity (< 4h deep work + recovery buffer) and clear weekly exit criteria.',
        artifactTitle: '30-Day Execution Plan',
        language: 'markdown',
        summary:
          'Completed 4-stage Life & Strategy blueprint:\n1. Daily Cadence: Two protected 90-minute deep-work blocks before noon.\n2. Weekly Milestones: Week 1 Foundation → Week 2 Shipping → Week 3 Distribution → Week 4 Scale.\n3. Verification: Built-in Friday 20-minute retro to prune low-impact tasks.',
        spoken: `Your 30-day execution strategy is verified and archived, ${this.ownerName}. Check the Artifact Vault for the full daily cadence and milestones.`,
        code: `# 30-Day High-Impact Execution Strategy
Focus: ${promptText}

## Daily Operating Rhythm
- 08:30 - 10:00 | Deep Work Block #1 (Single highest-leverage deliverable)
- 10:15 - 11:45 | Deep Work Block #2 (Core engineering / creation)
- 13:30 - 15:00 | Comms, Reviews, Admin & Meetings (batched)
- 16:30 - 16:45 | Shutdown Log: Pick tomorrow's #1 MIT

## Weekly Milestones
- Week 1: Define core problem, remove top 3 bottlenecks, establish baseline KPI
- Week 2: Ship MVP / primary deliverable & collect real-world feedback
- Week 3: Iterate on highest-friction feedback & automate repetitive tasks
- Week 4: Audit outcomes, document playbook, lock next 30-day target`,
      },
    };

    const meta = domainMeta[domain];
    this.activeTask = `Agent: ${meta.title}`;
    this.setState('reasoning');
    this.callbacks.onCalculationBurst();
    this.callbacks.onSound('reason');
    this.callbacks.onPipelineChange('planner', []);
    this.tokensPerSec = 176;
    this.latencyMs = 17;

    this.beginWorkflowGraph(`Agent: ${meta.title}`, 'general', `domain: ${domain} | mode: autonomous`, true);
    this.updateWorkflowNode('planner', 'running', meta.planThought, `agent: ${domain} | stage: 1/4`, 14, true);
    this.pushStream('PLANNER', 'thought', meta.planThought);

    const useExternalAi = this.aiClient.isActive();

    // Stage 2: Research / Browser
    this.schedule(0.55, () => {
      this.callbacks.onCalculationBurst();
      this.callbacks.onSound('reason');
      this.callbacks.onPipelineChange('browser', ['planner']);
      this.updateWorkflowNode('planner', 'complete', 'Objective decomposed into verifiable sub-tasks.', 'subtasks: 4 | plan: locked', 13);
      if (this.permissions.browser) {
        this.updateWorkflowNode('subagent', 'running', meta.researchThought, 'mcp://research-browser -> active', 21);
        this.pushStream('RESEARCH / BROWSER', 'tool', meta.researchThought);
      } else {
        this.updateWorkflowNode(
          'subagent',
          'running',
          'Browser permission OFF — querying local Spatial Knowledge Graph instead.',
          'source: local_vector_memory',
          12
        );
        this.pushStream('RESEARCH / MEMORY', 'tool', 'Browser permission OFF — synthesizing from local Spatial Knowledge Graph.');
      }
    });

    // Stage 3: Executor
    this.schedule(1.15, () => {
      this.callbacks.onCalculationBurst();
      this.callbacks.onSound('reason');
      this.callbacks.onPipelineChange('executor', ['planner', 'browser']);
      this.memoryNodes += 26;
      this.updateWorkflowNode('subagent', 'complete', 'Domain context, constraints, and references indexed.', 'signals: verified', 19);
      this.updateWorkflowNode('executor', 'running', meta.execThought, useExternalAi ? `provider: ${this.aiClient.getConfig().provider}` : 'engine: local_solver', 24);
      this.pushStream('EXECUTOR', 'tool', meta.execThought);

      // If user configured a live AI provider, dispatch real multi-step synthesis to it now
      if (useExternalAi) {
        const cfg = this.aiClient.getConfig();
        const preset = this.aiClient.getProviderPreset();
        const agentPrompt = `Act as an autonomous real-world problem-solving agent (${meta.title}). Provide a crisp structured solution with: 1) Diagnosis/Analysis, 2) Actionable Step-by-Step Plan, 3) Verification Criteria, and 4) A clean fenced code block or markdown/YAML playbook if applicable.\n\nUser request: ${promptText}`;

        void this.aiClient.ask(agentPrompt, this.ownerName, this.personalityMode).then((res) => {
          if (reqId !== this.qaRequestSeq) return;
          if (res.ok && res.answer) {
            const codeBlocks = res.codeBlocks ?? [];
            this.updateWorkflowNode('executor', 'complete', `Live ${preset.shortTag} synthesis completed (${cfg.model}).`, `latency: ${res.latencyMs ?? 280}ms`, res.latencyMs ?? 280);
            this.updateWorkflowNode('output', 'complete', meta.verifyThought, `verified: true | provider: ${preset.shortTag}`, 9);
            this.pushStream('VERIFIER', 'success', `Verified live ${preset.shortTag} (${cfg.model}) solution & committed artifact.`);

            const qaArtifact: ArtifactItem = {
              id: `art-solve-${Date.now()}-${this.artifacts.length}`,
              title: meta.artifactTitle,
              kind: 'answer',
              subtitle: `${preset.shortTag} Agent (${cfg.model}) • ${this.nowStamp()}`,
              createdAt: this.nowStamp(),
              qaBody: {
                question: promptText,
                answer: res.answer,
                topic: meta.topic,
                permissionUsed: this.permissions.browser ? 'browser' : 'none',
                gatedStatus: 'allowed',
                confidence: 0.99,
                source: cfg.provider,
                providerLabel: preset.shortTag,
                modelUsed: cfg.model,
                codeBlocks,
              },
              workflowSnapshot: this.cloneWorkflowGraph(this.workflowGraph),
            };
            this.artifacts.unshift(qaArtifact);
            if (this.artifacts.length > 32) this.artifacts.length = 32;
            this.lastQaAnswer = res.answer;
            this.callbacks.onArtifactAdded(qaArtifact);
            this.callbacks.onVaultChanged();
            this.callbacks.onPipelineChange(null, ['planner', 'browser', 'executor', 'memory']);
            this.callbacks.onSound(fromVoice ? 'voiceConfirm' : 'apiSuccess');
            this.callbacks.onQaAnswer(promptText, res.answer, meta.topic, 'allowed', cfg.provider, codeBlocks, preset.shortTag);
            this.score += 1;
            this.activeTask = null;
            this.tokensPerSec = 0;
            this.latencyMs = res.latencyMs ?? 220;
            this.setState('complete');
            this.callbacks.onScoreIncrement();
            this.callbacks.onSpeech(res.spokenSummary ?? meta.spoken);
            this.idleResetTimer = 3.2;
            return;
          }
          // Fallback to structured local completion if external API fails
          this.pushStream('VERIFIER', 'alert', `${preset.shortTag} API unavailable (${res.error ?? 'error'}) — completing with Local Agent Verifier.`);
          this.finalizeLocalProblemSolving(promptText, meta, fromVoice, `Note: ${preset.shortTag} API unavailable (${res.error ?? 'offline'}) — generated via Local Agent Core.\n\n`);
        });
      }
    });

    // Stage 4: Verifier (Offline / Local Agent Core)
    if (!useExternalAi) {
      this.schedule(1.75, () => {
        if (reqId !== this.qaRequestSeq) return;
        this.finalizeLocalProblemSolving(promptText, meta, fromVoice, '');
      });
    }
  }

  private finalizeLocalProblemSolving(
    promptText: string,
    meta: {
      topic: string;
      verifyThought: string;
      artifactTitle: string;
      language: string;
      summary: string;
      spoken: string;
      code: string;
    },
    fromVoice: boolean,
    prefixNotice: string
  ): void {
    const codeBlocks: CodeBlockSnippet[] = [{ language: meta.language, code: meta.code }];
    const fullAnswer = `${prefixNotice}${this.applyPersonalityTone(meta.summary)}\n\n\`\`\`${meta.language}\n${meta.code}\n\`\`\``;

    this.updateWorkflowNode('executor', 'complete', `Generated actionable artifact: ${meta.artifactTitle}.`, `lang: ${meta.language} | verified`, 22);
    this.updateWorkflowNode('output', 'complete', meta.verifyThought, 'audit: PASS | vault: auto_saved', 9);
    this.pushStream('VERIFIER', 'success', meta.verifyThought);

    const artifact: ArtifactItem = {
      id: `art-solve-${Date.now()}-${this.artifacts.length}`,
      title: meta.artifactTitle,
      kind: 'answer',
      subtitle: `Agent Solution • ${meta.topic} (${this.nowStamp()})`,
      createdAt: this.nowStamp(),
      qaBody: {
        question: promptText,
        answer: fullAnswer,
        topic: meta.topic,
        permissionUsed: this.permissions.browser ? 'browser' : 'none',
        gatedStatus: 'allowed',
        confidence: 0.96,
        source: 'local',
        codeBlocks,
      },
      workflowSnapshot: this.cloneWorkflowGraph(this.workflowGraph),
    };

    this.artifacts.unshift(artifact);
    if (this.artifacts.length > 32) this.artifacts.length = 32;
    this.lastQaAnswer = fullAnswer;
    this.callbacks.onArtifactAdded(artifact);
    this.callbacks.onVaultChanged();
    this.callbacks.onPipelineChange(null, ['planner', 'browser', 'executor', 'memory']);
    this.callbacks.onSound(fromVoice ? 'voiceConfirm' : 'apiSuccess');
    this.callbacks.onQaAnswer(promptText, fullAnswer, meta.topic, 'allowed', 'local', codeBlocks);
    this.score += 1;
    this.activeTask = null;
    this.tokensPerSec = 0;
    this.latencyMs = 15;
    this.setState('complete');
    this.callbacks.onScoreIncrement();
    this.callbacks.onSpeech(meta.spoken);
    this.idleResetTimer = 3.2;
  }

  private runQaWorkflow(questionText: string, fromVoice = false): void {
    this.clearQueue();
    this.qaRequestSeq += 1;
    const reqId = this.qaRequestSeq;
    this.activeTask = `Q&A: ${questionText.slice(0, 28)}`;
    this.setState('reasoning');
    this.callbacks.onCalculationBurst();
    this.callbacks.onSound('reason');
    this.callbacks.onPipelineChange('planner', []);
    this.tokensPerSec = 148;
    this.latencyMs = 19;

    const useExternalAi = this.aiClient.isActive();

    // If any external AI provider is active (Anthropic, OpenAI, Gemini, or Custom), dispatch live request
    if (useExternalAi) {
      const cfg = this.aiClient.getConfig();
      const preset = this.aiClient.getProviderPreset();
      const route = this.aiClient.resolveModelRoute(questionText);
      const modelName = route.model;
      this.reliability.setRoute(route.tier, route.shortLabel);
      this.reliability.setPhase('executing', `Querying ${route.shortLabel}...`, 'safe');

      this.beginWorkflowGraph(`${preset.shortTag} AI: ${questionText.slice(0, 22)}`, 'qa', `provider: ${cfg.provider} | route: ${route.tier.toUpperCase()} (${modelName})`, false);
      this.updateWorkflowNode(
        'planner',
        'running',
        `Quota-Smart Router selected ${route.tier.toUpperCase()} tier -> ${preset.name} (${modelName}).`,
        `route: ${route.tier} | model: ${modelName} | history: ${this.aiClient.getHistoryLength()} msgs`,
        16
      );
      this.pushStream(`${preset.shortTag} AI`, 'thought', `[${route.tier.toUpperCase()} ROUTE -> ${modelName}] Querying "${questionText}"`);

      const memoryContext = this.memory.buildCompactPromptContext(questionText);
      const toolManifest = this.tools.getCompactManifest();

      void this.aiClient
        .ask(questionText, this.ownerName, this.personalityMode, { memoryContext, toolManifest })
        .then((res) => {
          if (reqId !== this.qaRequestSeq) return; // Superseded by newer command

          if (res.ok && res.answer) {
            this.reliability.setPhase('verifying', 'Verifying AI output & code blocks...', 'safe');
            this.memory.addShortTermTurn('assistant', res.spokenSummary ?? res.answer.slice(0, 220));
            this.reliability.complete(`Verified (${route.shortLabel})`);
            this.callbacks.onCalculationBurst();
            this.memoryNodes += 22;
            const codeBlocks = res.codeBlocks ?? [];
            const topic = codeBlocks.length > 0 ? `${preset.shortTag} Code (${codeBlocks[0].language.toUpperCase()})` : `${preset.shortTag} AI`;

          this.updateWorkflowNode('planner', 'complete', 'Prompt & conversation context transmitted.', `model: ${modelName}`, 14);
          this.updateWorkflowNode('subagent', 'complete', `${preset.name} API responded cleanly.`, `latency: ${res.latencyMs ?? 320}ms`, res.latencyMs ?? 320);
          this.updateWorkflowNode(
            'executor',
            'complete',
            codeBlocks.length > 0
              ? `Synthesized answer with ${codeBlocks.length} formatted code snippet${codeBlocks.length > 1 ? 's' : ''}.`
              : 'Synthesized concise AI response.',
            `mode: ${this.personalityMode}`,
            18
          );
          this.updateWorkflowNode('output', 'complete', `Archived ${preset.shortTag} AI response & snippets to Artifact Vault.`, 'vault: auto_saved', 9);

          const qaArtifact: ArtifactItem = {
            id: `art-qa-${Date.now()}-${this.artifacts.length}`,
            title: `${questionText.slice(0, 20)}${questionText.length > 20 ? '…' : ''}`,
            kind: 'answer',
            subtitle: `${preset.shortTag} AI (${modelName}) • ${this.nowStamp()}`,
            createdAt: this.nowStamp(),
            qaBody: {
              question: questionText,
              answer: res.answer,
              topic,
              permissionUsed: 'none',
              gatedStatus: 'allowed',
              confidence: 0.99,
              source: cfg.provider,
              providerLabel: preset.shortTag,
              modelUsed: modelName,
              codeBlocks,
            },
          };

          this.artifacts.unshift(qaArtifact);
          if (this.artifacts.length > 32) this.artifacts.length = 32;
          this.lastQaAnswer = res.answer;
          this.callbacks.onArtifactAdded(qaArtifact);
          this.callbacks.onVaultChanged();
          this.callbacks.onPipelineChange(null, ['planner', 'browser', 'executor', 'memory']);
          this.callbacks.onSound('apiSuccess');
          if (fromVoice) {
            this.callbacks.onSound('voiceConfirm');
          }
          this.callbacks.onQaAnswer(questionText, res.answer, topic, 'allowed', cfg.provider, codeBlocks, preset.shortTag);
          this.score += 1;
          this.activeTask = null;
          this.tokensPerSec = 0;
          this.latencyMs = res.latencyMs ?? 240;
          this.setState('complete');
          this.callbacks.onScoreIncrement();
          this.callbacks.onSpeech(res.spokenSummary ?? res.answer.slice(0, 200));
          this.pushStream(`${preset.shortTag} AI`, 'success', `Response received (${res.latencyMs ?? 0}ms, ${codeBlocks.length} code blocks).`);
          this.idleResetTimer = 3.2;
          return;
        }

        // Graceful fallback if external API fails (invalid key, offline, or browser CSP)
        this.callbacks.onSound('error');
        this.pushStream(
          `${preset.shortTag} AI`,
          'alert',
          `${preset.name} unavailable (${res.error ?? 'error'}) — falling back to Local Core Q&A.`
        );
        this.runLocalQaResolution(
          questionText,
          `Note: ${preset.shortTag} API error (${res.error ?? 'offline'}) — showing Local Fallback.\n\n`,
          fromVoice
        );
      });
      return;
    }

    // Local Smart Fallback path
    this.runLocalQaResolution(questionText, '', fromVoice);
  }

  private runLocalQaResolution(questionText: string, prefixNotice: string, fromVoice = false): void {
    const resolution = resolveQaQuery(questionText, {
      ownerName: this.ownerName,
      latencyMs: this.latencyMs,
      memoryNodes: this.memoryNodes,
      score: this.score,
      artifactsCount: this.artifacts.length,
      permissions: this.permissions,
      workflowTitle: this.workflowGraph.title,
    });

    const styledAnswer = `${prefixNotice}${this.applyPersonalityTone(resolution.answer)}`;

    this.beginWorkflowGraph(`Q&A: ${resolution.topic}`, 'qa', `query: "${questionText}"`, false);
    this.updateWorkflowNode(
      'planner',
      'running',
      `Analyzing question intent and checking Owner Permission Matrix for "${resolution.topic}".`,
      `topic: ${resolution.topic} | perm: ${resolution.requiredPermission ?? 'none'}`,
      14
    );
    this.pushStream('Q&A CORE', 'thought', `Analyzing query [${resolution.topic}] -> "${questionText}"`);

    this.schedule(0.45, () => {
      if (this.permissions.browser) {
        this.executeVerifiedTool('web_search', { query: questionText });
      } else {
        this.reliability.setPhase('verifying', 'Verifying from local memory graph...', 'safe');
      }
      this.callbacks.onCalculationBurst();
      this.callbacks.onPipelineChange('memory', ['planner']);
      this.memoryNodes += 14;
      this.updateWorkflowNode('planner', 'complete', 'Query classified and knowledge graph indexed.', `confidence: ${Math.round(resolution.confidence * 100)}%`, 13);

      const perm = resolution.requiredPermission;
      const permAllowed = perm ? this.permissions[perm] : true;

      if (perm && !permAllowed) {
        this.updateWorkflowNode(
          'subagent',
          'blocked',
          `Permission gate blocked: ${PERMISSION_LABELS[perm]} is OFF.`,
          `gate: ${perm}=false`,
          0
        );
        this.updateWorkflowNode(
          'executor',
          'blocked',
          'Gated query answered with safe permission-denied notice.',
          'action: restricted',
          0
        );
        this.updateWorkflowNode('output', 'complete', 'Q&A response archived to Artifact Vault.', 'vault: stored (blocked)', 8);

        const qaArtifact: ArtifactItem = {
          id: `art-qa-${Date.now()}-${this.artifacts.length}`,
          title: `Q: ${resolution.topic}`,
          kind: 'answer',
          subtitle: `Permission-Gated Answer (${this.nowStamp()})`,
          createdAt: this.nowStamp(),
          qaBody: {
            question: questionText,
            answer: styledAnswer,
            topic: resolution.topic,
            permissionUsed: perm,
            gatedStatus: 'blocked',
            confidence: resolution.confidence,
            source: 'local',
            codeBlocks: resolution.codeBlocks,
          },
        };
        this.artifacts.unshift(qaArtifact);
        if (this.artifacts.length > 24) this.artifacts.length = 24;
        this.lastQaAnswer = styledAnswer;
        this.callbacks.onArtifactAdded(qaArtifact);
        this.callbacks.onVaultChanged();
        this.callbacks.onPipelineChange(null, ['planner', 'memory']);
        this.callbacks.onSound('approval');
        this.callbacks.onQaAnswer(questionText, styledAnswer, resolution.topic, 'blocked', 'local', resolution.codeBlocks);
        this.callbacks.onSpeech(resolution.spokenAnswer);
        this.pushStream('SAFETY GATE', 'alert', `A: ${styledAnswer}`);
        this.setState('idle');
        this.tokensPerSec = 0;
        this.activeTask = null;
        return;
      }

      this.updateWorkflowNode(
        'subagent',
        'complete',
        perm
          ? `Verified ${PERMISSION_LABELS[perm]} access and retrieved context.`
          : 'Retrieved verified context from local Spatial Memory.',
        perm ? `mcp://${perm} -> ok` : 'source: spatial_memory',
        16
      );

      if (resolution.requiresApproval && perm && this.permissions.requireApproval) {
        this.updateWorkflowNode(
          'executor',
          'approval',
          'Awaiting 1-click owner confirmation for Q&A-triggered action.',
          `gate: human_in_the_loop | perm: ${perm}`,
          18
        );
        this.lastQaAnswer = styledAnswer;
        this.callbacks.onQaAnswer(questionText, styledAnswer, resolution.topic, 'approved', 'local', resolution.codeBlocks);
        this.callbacks.onSpeech(resolution.spokenAnswer);
        this.pushStream('KNULL Q&A', 'voice', `A: ${styledAnswer}`);

        this.requestApproval({
          id: `appr-qa-${Date.now()}`,
          title: resolution.approvalTitle ?? 'Approve Requested Action',
          description: resolution.approvalDescription ?? styledAnswer,
          permission: perm,
          permissionLabel: PERMISSION_LABELS[perm],
          onApprove: () => {
            const approvedAnswer = `Approved and executed: "${questionText}" completed cleanly under ${PERMISSION_LABELS[perm]} permissions.`;
            const qaArtifact: ArtifactItem = {
              id: `art-qa-${Date.now()}-${this.artifacts.length}`,
              title: `Q: ${resolution.topic}`,
              kind: 'answer',
              subtitle: `Approved Q&A Action (${this.nowStamp()})`,
              createdAt: this.nowStamp(),
              qaBody: {
                question: questionText,
                answer: approvedAnswer,
                topic: resolution.topic,
                permissionUsed: perm,
                gatedStatus: 'approved',
                confidence: resolution.confidence,
                source: 'local',
              },
            };
            this.artifacts.unshift(qaArtifact);
            if (this.artifacts.length > 24) this.artifacts.length = 24;
            this.lastQaAnswer = approvedAnswer;
            this.callbacks.onArtifactAdded(qaArtifact);
            this.callbacks.onVaultChanged();
            this.updateWorkflowNode('executor', 'complete', 'Owner approved and executed requested action.', 'exit_code: 0', 20);
            this.updateWorkflowNode('output', 'complete', 'Q&A result stored in Artifact Vault.', 'vault: saved', 9);
            this.callbacks.onPipelineChange(null, ['planner', 'executor', 'memory']);
            this.callbacks.onQaAnswer(questionText, approvedAnswer, resolution.topic, 'approved', 'local');
            this.completeTask(`Action approved and completed, ${this.ownerName}.`);
          },
          onDeny: () => {
            const deniedAnswer = `Action cancelled by owner. No changes were applied for "${questionText}".`;
            const qaArtifact: ArtifactItem = {
              id: `art-qa-${Date.now()}-${this.artifacts.length}`,
              title: `Q: ${resolution.topic}`,
              kind: 'answer',
              subtitle: `Denied Q&A Action (${this.nowStamp()})`,
              createdAt: this.nowStamp(),
              qaBody: {
                question: questionText,
                answer: deniedAnswer,
                topic: resolution.topic,
                permissionUsed: perm,
                gatedStatus: 'blocked',
                confidence: resolution.confidence,
                source: 'local',
              },
            };
            this.artifacts.unshift(qaArtifact);
            if (this.artifacts.length > 24) this.artifacts.length = 24;
            this.lastQaAnswer = deniedAnswer;
            this.callbacks.onArtifactAdded(qaArtifact);
            this.callbacks.onVaultChanged();
            this.updateWorkflowNode('executor', 'blocked', 'Owner denied gated action.', 'status: cancelled', 0);
            this.callbacks.onQaAnswer(questionText, deniedAnswer, resolution.topic, 'blocked', 'local');
            this.callbacks.onSpeech('Understood. Action cancelled.');
            this.pushStream('SAFETY GATE', 'alert', deniedAnswer);
            this.setState('idle');
            this.tokensPerSec = 0;
            this.activeTask = null;
          },
        });
        return;
      }

      // Standard permitted local Q&A completion
      const qaArtifact: ArtifactItem = {
        id: `art-qa-${Date.now()}-${this.artifacts.length}`,
        title: `Q: ${resolution.topic}`,
        kind: 'answer',
        subtitle: `Local Core Q&A (${this.nowStamp()})`,
        createdAt: this.nowStamp(),
        qaBody: {
          question: questionText,
          answer: styledAnswer,
          topic: resolution.topic,
          permissionUsed: perm ?? 'none',
          gatedStatus: 'allowed',
          confidence: resolution.confidence,
          source: 'local',
          codeBlocks: resolution.codeBlocks,
        },
      };
      this.artifacts.unshift(qaArtifact);
      if (this.artifacts.length > 32) this.artifacts.length = 32;
      this.lastQaAnswer = styledAnswer;
      this.callbacks.onArtifactAdded(qaArtifact);
      this.callbacks.onVaultChanged();
      this.callbacks.onPipelineChange(null, ['planner', 'memory']);
      this.callbacks.onSound(fromVoice ? 'voiceConfirm' : 'apiSuccess');
      this.updateWorkflowNode('executor', 'complete', 'Concise answer synthesized and verified.', `confidence: ${Math.round(resolution.confidence * 100)}%`, 15);
      this.updateWorkflowNode('output', 'complete', 'Q&A response displayed in HUD and stored in Artifact Vault.', 'vault: auto_saved', 9);
      this.callbacks.onQaAnswer(questionText, styledAnswer, resolution.topic, 'allowed', 'local', resolution.codeBlocks);
      this.score += 1;
      this.activeTask = null;
      this.tokensPerSec = 0;
      this.latencyMs = 14 + Math.floor(Math.random() * 5);
      this.setState('complete');
      this.callbacks.onScoreIncrement();
      this.callbacks.onSpeech(resolution.spokenAnswer);
      this.pushStream('KNULL Q&A', 'success', `A: ${styledAnswer.slice(0, 180)}`);
      this.idleResetTimer = 3.2;
    });
  }

  private extractBlueprintSubject(text: string): string {
    const match = text.match(/(?:blueprint|schematic|design|workflow)\s+(?:of|for)?\s*(?:a|an|the)?\s*(.+)/i);
    if (match && match[1]) {
      const cleaned = match[1].replace(/[.?!]+$/, '').trim();
      if (cleaned.length > 1) return cleaned;
    }
    const presets = [
      'Orbital Recon Drone',
      'Modular Edge Architecture',
      'Fusion Core Containment',
      'Zero-Downtime Mesh Cluster',
    ];
    return presets[this.workflowSeq % presets.length];
  }

  private classifyBlueprint(subject: string): BlueprintData['category'] {
    const s = subject.toLowerCase();
    if (s.includes('drone') || s.includes('jet') || s.includes('ship') || s.includes('wing') || s.includes('aircraft')) return 'drone';
    if (s.includes('reactor') || s.includes('core') || s.includes('fusion') || s.includes('engine') || s.includes('arc')) return 'reactor';
    if (s.includes('car') || s.includes('rover') || s.includes('bike') || s.includes('vehicle') || s.includes('tank')) return 'vehicle';
    if (s.includes('tower') || s.includes('base') || s.includes('house') || s.includes('building') || s.includes('station') || s.includes('architecture') || s.includes('cluster')) return 'architecture';
    return 'cybernetics';
  }

  private runBlueprintWorkflow(subject: string, autoShowGraph = true): void {
    this.clearQueue();
    this.activeTask = `Synthesizing Blueprint: ${subject}`;
    this.setState('reasoning');
    this.callbacks.onCalculationBurst();
    this.callbacks.onSound('reason');
    this.callbacks.onPipelineChange('planner', []);
    this.tokensPerSec = 148;
    this.latencyMs = 24;

    this.beginWorkflowGraph(`Blueprint: ${subject}`, 'blueprint', `intent: blueprint | subject: "${subject}"`, autoShowGraph);
    this.updateWorkflowNode(
      'planner',
      'running',
      `Decomposing structural geometry and node graph for "${subject}".`,
      'stage: topology_decompose | tokens: 148/s',
      18,
      autoShowGraph
    );

    this.pushStream('PLANNER', 'thought', `Decomposing structural geometry for "${subject}"...`);

    this.schedule(0.7, () => {
      this.callbacks.onPipelineChange('executor', ['planner']);
      this.callbacks.onCalculationBurst();
      this.callbacks.onSound('reason');
      this.memoryNodes += 28;
      this.updateWorkflowNode(
        'planner',
        'complete',
        'Structural DAG & power-bus specifications locked.',
        'subsystems: 3 | tolerances: +/-0.02mm',
        16
      );
      this.updateWorkflowNode(
        'subagent',
        'complete',
        'Retrieved material library & thermal specs from local MCP store.',
        'mcp://cad-specs -> 14 constraints loaded',
        21
      );
      this.updateWorkflowNode(
        'executor',
        'running',
        'Synthesizing vector wireframe, power conduits, and load tolerances.',
        'cad_synth --wireframe --conduits --verify',
        27
      );
      this.pushStream('CAD EXECUTOR', 'tool', `Synthesizing vector wireframe, power conduits, and load tolerances.`);
    });

    this.schedule(1.5, () => {
      const category = this.classifyBlueprint(subject);
      const codeName =
        subject
          .split(/\s+/)
          .map((w) => w[0]?.toUpperCase() || 'X')
          .join('')
          .slice(0, 4) +
        '-' +
        String(10 + (this.artifacts.length % 89));

      this.updateWorkflowNode(
        'executor',
        'complete',
        `Blueprint geometry (${codeName}) compiled with zero constraint errors.`,
        `artifact: ${codeName} | class: ${category.toUpperCase()}`,
        24
      );
      this.updateWorkflowNode(
        'output',
        'complete',
        `Architectural blueprint verified and archived to Artifact Vault.`,
        `checksum: ok | vault: auto_saved`,
        11
      );

      const artifact: ArtifactItem = {
        id: `art-bp-${Date.now()}-${this.artifacts.length}`,
        title: subject.length > 22 ? subject.slice(0, 22) + '…' : subject,
        kind: 'blueprint',
        subtitle: `Interactive Holographic Blueprint`,
        createdAt: this.nowStamp(),
        blueprint: {
          subject,
          codeName,
          seed: subject.length * 17 + this.artifacts.length,
          category,
          layerMode: 'all',
          specs: [
            { label: 'CLASS', value: category.toUpperCase() },
            { label: 'INTEGRITY', value: '98.7%' },
            { label: 'POWER DRAW', value: `${(1.2 + (subject.length % 5) * 0.7).toFixed(1)} MW` },
            { label: 'MASS EST.', value: `${120 + (subject.length % 9) * 45} kg` },
          ],
          subsystems: ['Primary Structural Frame', 'Thermal Dissipation Matrix', 'Neural Telemetry Bus'],
        },
        workflowSnapshot: this.cloneWorkflowGraph(this.workflowGraph),
      };

      this.artifacts.unshift(artifact);
      if (this.artifacts.length > 24) this.artifacts.length = 24;
      this.callbacks.onArtifactAdded(artifact);
      this.callbacks.onVaultChanged();
      this.callbacks.onPipelineChange(null, ['planner', 'executor', 'memory']);
      this.callbacks.onSound('blueprint');
      this.completeTask(`Blueprint for ${subject} is ready and archived in the Artifact Vault, ${this.ownerName}.`);
    });
  }

  public runSystemDiagnosticWorkflow(): void {
    this.clearQueue();
    this.activeTask = 'Running Spatial Diagnostics';
    this.setState('reasoning');
    this.callbacks.onCalculationBurst();
    this.callbacks.onSound('reason');
    this.callbacks.onPipelineChange('planner', []);
    this.tokensPerSec = 112;

    this.beginWorkflowGraph('Spatial System Diagnostics', 'diagnostic', 'cmd: sys_probe --neural --latency', false);
    this.updateWorkflowNode(
      'planner',
      'running',
      'Scheduling parallel telemetry probes across MCP bridges and GPU pipeline.',
      'probes: [neural, gpu, mcp_latency]',
      15
    );

    this.pushStream('PLANNER', 'thought', 'Dispatching telemetry probe across local MCP servers and GPU shader pipeline.');

    this.schedule(0.65, () => {
      this.updateWorkflowNode('planner', 'complete', 'Diagnostic probe graph dispatched.', 'targets: 4 bridges', 14);
      this.updateWorkflowNode(
        'subagent',
        'running',
        'Polling GPU shader pipeline, memory nodes, and MCP socket latency.',
        'mcp://system -> sampling 10 frames',
        18
      );
      if (!this.permissions.terminal) {
        this.pushStream('PERMISSION', 'alert', 'Terminal Execution permission is disabled. Using read-only telemetry fallback.');
        this.updateWorkflowNode(
          'executor',
          'blocked',
          'Terminal probe restricted by Owner Permission Matrix; read-only telemetry used.',
          'fallback: read_only_metrics',
          0
        );
      } else {
        this.pushStream('EXECUTOR', 'tool', 'mcp://terminal -> sys_probe --neural --latency --memory');
        this.updateWorkflowNode(
          'executor',
          'running',
          'Running sandboxed terminal probe for neural throughput and latency.',
          'sys_probe --neural --latency --memory',
          19
        );
      }
      this.callbacks.onPipelineChange('executor', ['planner']);
      this.callbacks.onCalculationBurst();
      this.callbacks.onSound('reason');
    });

    this.schedule(1.4, () => {
      const artifact: ArtifactItem = {
        id: `art-diag-${Date.now()}-${this.artifacts.length}`,
        title: 'System Telemetry',
        kind: 'chart',
        subtitle: 'Live Neural & Latency Diagnostics',
        chartMetrics: {
          neural: [42, 56, 74, 68, 86, 92, 78, 84, 71, 64],
          cpu: [24, 28, 35, 32, 41, 38, 30, 29, 27, 25],
          latency: [18, 21, 19, 24, 17, 16, 18, 15, 17, 16],
        },
      };
      this.artifacts.unshift(artifact);
      this.callbacks.onArtifactAdded(artifact);
      this.callbacks.onPipelineChange(null, ['planner', 'executor', 'memory']);
      this.memoryNodes += 16;

      this.updateWorkflowNode('subagent', 'complete', 'All 4 MCP bridges responded with zero packet loss.', 'packet_loss: 0.0%', 16);
      if (this.permissions.terminal) {
        this.updateWorkflowNode('executor', 'complete', 'System probe exited cleanly (code 0).', 'latency_avg: 16ms', 16);
      }
      this.updateWorkflowNode('output', 'complete', 'Live telemetry chart published to viewport.', 'status: NOMINAL', 10);
      this.completeTask(`All subsystems nominal, ${this.ownerName}. Core latency holding at 16 milliseconds.`);
    });
  }

  private runHighStakesScriptWorkflow(commandText: string): void {
    this.clearQueue();
    this.activeTask = 'Preparing High-Stakes Action';
    this.setState('reasoning');
    this.callbacks.onCalculationBurst();
    this.callbacks.onSound('reason');
    this.callbacks.onPipelineChange('planner', []);
    this.tokensPerSec = 164;

    this.beginWorkflowGraph('High-Script Deploy Pipeline', 'high-script', `cmd: "${commandText}"`, true);
    this.updateWorkflowNode(
      'planner',
      'running',
      `Drafting high-stakes execution plan for "${commandText}".`,
      'risk_level: HIGH | requires_approval: true',
      19,
      true
    );

    this.pushStream('PLANNER', 'thought', `Drafting execution plan for "${commandText}"...`);

    this.schedule(0.75, () => {
      const scriptCode = `#!/usr/bin/env bash
# Knull Autonomous Deploy Script (Owner-Approved)
set -euo pipefail

echo "[KNULL] Verifying workspace checksums..."
npm run build --silent
echo "[KNULL] Syncing telemetry & MCP bridge..."
curl -sS -X POST https://core.local/deploy -d '{"target":"prod-edge"}'
echo "[KNULL] Deployment verified."`;

      const artifact: ArtifactItem = {
        id: `art-code-${Date.now()}-${this.artifacts.length}`,
        title: 'deploy_edge.sh',
        kind: 'code',
        subtitle: 'Staged Shell Script (Awaiting Execution)',
        language: 'bash',
        code: scriptCode,
      };
      this.artifacts.unshift(artifact);
      this.callbacks.onArtifactAdded(artifact);
      this.callbacks.onPipelineChange('executor', ['planner']);

      this.updateWorkflowNode('planner', 'complete', 'Staged deploy_edge.sh with checksum guards.', 'script: deploy_edge.sh (8 lines)', 17);
      this.updateWorkflowNode('subagent', 'complete', 'Verified prod-edge target endpoint & TLS cert.', 'target: https://core.local/deploy', 21);

      if (!this.permissions.terminal) {
        this.updateWorkflowNode(
          'executor',
          'blocked',
          'Execution blocked: Terminal Execution permission is OFF.',
          'gate: terminal=false',
          0,
          true
        );
        this.pushStream('SAFETY GATE', 'alert', 'Blocked: Terminal Execution permission is OFF in Owner Permission Matrix.');
        this.callbacks.onSpeech(`Terminal execution is currently disabled, ${this.ownerName}. Enable it in Permissions to proceed.`);
        this.setState('idle');
        this.tokensPerSec = 0;
        this.activeTask = null;
        return;
      }

      if (this.permissions.requireApproval) {
        this.updateWorkflowNode(
          'executor',
          'approval',
          'Awaiting 1-click owner confirmation before running deploy_edge.sh.',
          'gate: human_in_the_loop | state: paused',
          24,
          true
        );
        this.requestApproval({
          id: `appr-script-${Date.now()}`,
          title: 'Execute Staged Shell Script (deploy_edge.sh)',
          description: 'Knull drafted deploy_edge.sh and requests 1-click owner approval before running terminal execution.',
          permission: 'terminal',
          permissionLabel: PERMISSION_LABELS.terminal,
          artifactId: artifact.id,
          onApprove: () => {
            this.updateWorkflowNode(
              'executor',
              'complete',
              'Owner approved -> Executed deploy_edge.sh cleanly (exit 0).',
              'exit_code: 0 | target: prod-edge',
              28
            );
            this.updateWorkflowNode(
              'output',
              'complete',
              'Deployment checksums verified and logged to spatial memory.',
              'deploy: LIVE | audit: signed',
              11
            );
            this.pushStream('EXECUTOR', 'success', 'Owner approved -> Executed deploy_edge.sh (exit code 0).');
            this.callbacks.onPipelineChange(null, ['planner', 'executor', 'memory']);
            this.completeTask(`Deployment script executed cleanly, ${this.ownerName}.`);
          },
          onDeny: () => {
            this.updateWorkflowNode(
              'executor',
              'blocked',
              'Owner denied execution. Script retained in read-only audit mode.',
              'exit_code: ABORTED',
              0
            );
            this.pushStream('SAFETY GATE', 'alert', 'Owner denied script execution. Artifact retained in read-only mode.');
            this.callbacks.onSpeech('Understood. Execution aborted.');
            this.setState('idle');
            this.tokensPerSec = 0;
            this.activeTask = null;
          },
        });
      } else {
        this.updateWorkflowNode('executor', 'complete', 'Auto-executed deploy_edge.sh (Approval Gate disabled).', 'exit_code: 0', 25);
        this.updateWorkflowNode('output', 'complete', 'Deployment verified and logged.', 'deploy: LIVE', 10);
        this.pushStream('EXECUTOR', 'success', 'Auto-executed deploy_edge.sh (Approval Gate disabled).');
        this.callbacks.onPipelineChange(null, ['planner', 'executor', 'memory']);
        this.completeTask(`Deployment script executed, ${this.ownerName}.`);
      }
    });
  }

  private runGeneralWorkflow(commandText: string): void {
    this.clearQueue();
    this.activeTask = `Processing: ${commandText.slice(0, 28)}`;
    this.setState('reasoning');
    this.callbacks.onCalculationBurst();
    this.callbacks.onSound('reason');
    this.callbacks.onPipelineChange('planner', []);
    this.tokensPerSec = 132;

    this.beginWorkflowGraph(`Task: ${commandText.slice(0, 26)}`, 'general', `prompt: "${commandText}"`, false);
    this.updateWorkflowNode('planner', 'running', 'Analyzing intent and routing through subagent mesh.', 'tokens: 132/s', 17);

    this.pushStream('PLANNER', 'thought', `Analyzing intent and routing through subagent mesh...`);

    this.schedule(0.65, () => {
      this.updateWorkflowNode('planner', 'complete', 'Execution plan compiled.', 'steps: 3', 15);
      if (this.permissions.browser) {
        this.callbacks.onPipelineChange('browser', ['planner']);
        this.updateWorkflowNode(
          'subagent',
          'running',
          `Querying live references & context graph for "${commandText}".`,
          'mcp://browser -> context_fetch',
          22
        );
        this.pushStream('BROWSER AGENT', 'tool', `Querying live references & context graph for "${commandText}"...`);
      } else {
        this.callbacks.onPipelineChange('memory', ['planner']);
        this.updateWorkflowNode(
          'subagent',
          'complete',
          'Browser disabled — synthesized context from local vector memory.',
          'source: local_vector_graph',
          11
        );
        this.pushStream('MEMORY GRAPH', 'tool', 'Browser Automation disabled — synthesizing from local vector memory.');
      }
      this.callbacks.onCalculationBurst();
      this.callbacks.onSound('reason');
    });

    this.schedule(1.4, () => {
      const tsSnippet = `// Knull Generated Module for: ${commandText}
export interface SpatialTaskResult {
  status: 'verified';
  owner: '${this.ownerName}';
  confidence: 0.98;
}

export async function executeTask(): Promise<SpatialTaskResult> {
  return { status: 'verified', owner: '${this.ownerName}', confidence: 0.98 };
}`;

      const artifact: ArtifactItem = {
        id: `art-gen-${Date.now()}-${this.artifacts.length}`,
        title: 'Knull Synthesis',
        kind: 'code',
        subtitle: `Response Artifact for "${commandText.slice(0, 24)}"`,
        language: 'typescript',
        code: tsSnippet,
      };
      this.artifacts.unshift(artifact);
      this.callbacks.onArtifactAdded(artifact);
      this.callbacks.onPipelineChange(null, ['planner', 'browser', 'executor', 'memory']);
      this.memoryNodes += 19;

      this.updateWorkflowNode('subagent', 'complete', 'Context graph indexed.', 'matches: 12', 19);
      this.updateWorkflowNode('executor', 'complete', 'TypeScript module synthesized and type-checked.', 'file: KnullSynthesis.ts', 21);
      this.updateWorkflowNode('output', 'complete', 'Verified implementation artifact streamed to HUD.', 'confidence: 0.98', 10);
      this.completeTask(`Task complete, ${this.ownerName}. I have generated the implementation artifact for you.`);
    });
  }

  private extractOrderItemFromCommand(text: string, platform: OrderPlatform): string | null {
    const cleaned = text
      .replace(/\b(please|can you|could you|knull|hey|order|buy|get|place an order|from|on|via|using|me|some|a|an|food|groceries|items|something)\b/gi, ' ')
      .replace(new RegExp(`\\b${platform}\\b`, 'gi'), ' ')
      .replace(/[?.!,]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length >= 3) {
      return cleaned;
    }
    return null;
  }

  public startOrderFlow(platform: OrderPlatform, prefilledItem?: string): void {
    this.clearQueue();
    this.systemBridge.setPhoneAppRunning(platform.toLowerCase(), true);
    this.callbacks.onSystemChanged?.('phone', false);

    if (prefilledItem && prefilledItem.trim().length > 0) {
      this.pendingOrderFlow = {
        platform,
        stage: 'awaiting_item',
      };
      this.selectOrderItem(prefilledItem);
      return;
    }

    this.pendingOrderFlow = {
      platform,
      stage: 'awaiting_item',
    };
    this.activeTask = `${platform} Order Assistant`;
    this.setState('listening');
    this.callbacks.onSound('listen');
    this.callbacks.onPipelineChange('planner', []);

    const options = ORDER_CATALOG[platform];
    const optionsList = options.map((o) => `${o.name} (₹${o.priceInr})`).join(', ');
    this.beginWorkflowGraph(`${platform} Order Assistant`, 'general', `app: ${platform} | stage: awaiting_item`, false);
    this.updateWorkflowNode(
      'planner',
      'running',
      `Opened ${platform} on Phone Bridge. Waiting for owner to choose an item.`,
      `options: ${options.length} quick-picks ready`,
      12
    );

    this.omni.setMirrorScene({
      app: platform,
      device: 'BROWSER',
      urlOrWindow: `${platform.toLowerCase()}.com/menu/featured`,
      headline: `${platform} — Select Item for Cart`,
      stepTrail: [`Opening ${platform}`, 'Scanning Menu via Vision LLM', 'Waiting for Item Selection'],
      activeStepIndex: 2,
      actionStatus: 'navigating',
      targetX: 0.45,
      targetY: 0.48,
      clicking: false,
      highlightBox: { x: 0.06, y: 0.28, w: 0.88, h: 0.56, label: `${platform.toUpperCase()} MENU`, color: platform === 'Zomato' ? '#f43f5e' : '#facc15' },
      cards: options.slice(0, 3).map((o) => ({
        title: o.name,
        sub: `ETA ~${o.etaMin} mins • Verified rating 4.6★`,
        badge: `₹${o.priceInr}`,
      })),
      firewallPaused: false,
      firewallBanner: null,
    });
    this.omni.pushFeed(this.nowStamp(), platform, `Opened ${platform} storefront. Ready to add item to cart.`, 'info');
    this.callbacks.onOmniChanged?.(true);

    const promptText = `Sure, ${this.ownerName}! What would you like to order from ${platform}? You can pick a quick option or type/say any item.`;
    this.pushStream(platform.toUpperCase(), 'voice', `${promptText} Quick picks: ${optionsList}`);
    this.callbacks.onOrderPrompt?.({ ...this.pendingOrderFlow });
    this.callbacks.onSpeech(`What would you like to order from ${platform}, ${this.ownerName}?`);
  }

  public selectOrderItem(rawItemText: string): void {
    const platform: OrderPlatform = this.pendingOrderFlow?.platform ?? 'Zomato';
    const opt = this.systemBridge.estimateOrderOption(platform, rawItemText);

    this.pendingOrderFlow = {
      platform,
      stage: 'awaiting_payment',
      item: opt.name,
      priceInr: opt.priceInr,
      etaMin: opt.etaMin,
    };
    this.callbacks.onOrderPrompt?.(null);

    this.omni.setMirrorScene({
      app: platform,
      device: 'BROWSER',
      urlOrWindow: `${platform.toLowerCase()}.com/checkout/payment`,
      headline: `${platform} Checkout — ₹${opt.priceInr}`,
      stepTrail: [`Opening ${platform}`, `Added ${opt.name}`, 'Pausing at Payment Gate...'],
      activeStepIndex: 2,
      actionStatus: 'paused_firewall',
      targetX: 0.72,
      targetY: 0.74,
      clicking: true,
      highlightBox: { x: 0.08, y: 0.62, w: 0.84, h: 0.22, label: `PAY ₹${opt.priceInr} [INTERCEPTED]`, color: '#f43f5e' },
      cards: [
        { title: opt.name, sub: `Qty 1 • Delivery in ~${opt.etaMin} mins`, badge: `₹${opt.priceInr}`, active: true },
        { title: 'Saved Address (Local Vault)', sub: 'Home — Auto-filled securely', badge: 'READY' },
        { title: `Proceed to Pay ₹${opt.priceInr}`, sub: 'UPI / Wallet Checkout — Frozen by Firewall', badge: 'LOCKED' },
      ],
      firewallPaused: true,
      firewallBanner: `Ready to pay ₹${opt.priceInr} on ${platform}`,
    });
    this.omni.pushFeed(this.nowStamp(), platform, `Added "${opt.name}" to cart. Firewall paused at ₹${opt.priceInr} payment gate.`, 'warn');
    this.omni.upsertBackgroundTask({
      id: 'bg-commerce',
      app: platform,
      label: `${platform} • Paused at ₹${opt.priceInr} Gate`,
      status: 'paused',
    });
    this.callbacks.onOmniChanged?.(true);

    this.requestPaymentGuard({
      title: `Ready to pay ₹${opt.priceInr} on ${platform}`,
      merchant: platform,
      item: `${opt.name} (ETA ~${opt.etaMin} min)`,
      amountInr: opt.priceInr,
      approveLabel: `APPROVE & PAY ₹${opt.priceInr}`,
      spokenPrompt: `I have ${opt.name} from ${platform} ready for ₹${opt.priceInr}. Execution paused at checkout. Should I pay ₹${opt.priceInr} and place the order, ${this.ownerName}?`,
      onAuthorized: () => {
        this.systemBridge.recordOrder(platform, opt.name, opt.priceInr, opt.etaMin, this.nowStamp());
        this.pendingOrderFlow = null;
        this.omni.setMirrorScene({
          app: platform,
          device: 'BROWSER',
          urlOrWindow: `${platform.toLowerCase()}.com/orders/confirmed`,
          headline: `Order Confirmed — ${opt.name}`,
          stepTrail: [`Opening ${platform}`, `Added ${opt.name}`, 'Payment Approved & Ordered'],
          activeStepIndex: 2,
          actionStatus: 'completed',
          targetX: 0.5,
          targetY: 0.5,
          clicking: false,
          highlightBox: { x: 0.08, y: 0.28, w: 0.84, h: 0.26, label: 'ORDER CONFIRMED', color: '#10b981' },
          cards: [
            { title: `${opt.name} Confirmed`, sub: `Arriving in ~${opt.etaMin} mins`, badge: `₹${opt.priceInr}`, active: true },
            { title: 'Receipt Logged', sub: 'Synced to Phone Bridge Notifications', badge: 'PAID' },
          ],
          firewallPaused: false,
          firewallBanner: null,
        });
        this.omni.pushFeed(this.nowStamp(), platform, `Owner approved ₹${opt.priceInr}. Order confirmed!`, 'ok');
        this.omni.upsertBackgroundTask({
          id: 'bg-commerce',
          app: platform,
          label: `${platform} • Arriving in ~${opt.etaMin}m`,
          status: 'done',
        });
        this.callbacks.onSystemChanged?.('phone', false);
        this.callbacks.onOmniChanged?.(false);
      },
      onCancelled: () => {
        this.pendingOrderFlow = null;
        this.omni.mirror.firewallPaused = false;
        this.omni.mirror.actionStatus = 'idle';
        this.omni.mirror.firewallBanner = null;
        this.omni.pushFeed(this.nowStamp(), platform, `Payment of ₹${opt.priceInr} rejected by owner.`, 'warn');
        this.callbacks.onOmniChanged?.(false);
      },
    });
  }

  public cancelOrderFlow(): void {
    const platform = this.pendingOrderFlow?.platform ?? 'Order';
    this.pendingOrderFlow = null;
    this.callbacks.onOrderPrompt?.(null);
    this.activeTask = null;
    this.setState('idle');
    this.pushStream('ORDER CANCELLED', 'thought', `Cancelled ${platform} order flow.`);
    this.callbacks.onSpeech(`Okay, ${this.ownerName}. I cancelled the ${platform} order.`);
  }

  public requestFileDeletion(fileIdOrQuery?: string, fromBackgroundAlert = false): void {
    this.clearQueue();
    let target = this.systemBridge.findLaptopFile(fileIdOrQuery);
    if (!target) {
      target = this.systemBridge.restoreSampleFileIfEmpty();
    }

    this.activeTask = `File Deletion Guard: ${target.name}`;
    this.callbacks.onCalculationBurst();
    this.callbacks.onPipelineChange('executor', ['planner']);

    this.beginWorkflowGraph(`File Deletion Guard: ${target.name}`, 'proactive', `target: ${target.path} (${target.size})`, false);
    this.updateWorkflowNode('planner', 'complete', `Intercepted file deletion request for ${target.name}.`, `size: ${target.size}`, 11);
    this.updateWorkflowNode('subagent', 'complete', `Verified path on Laptop Bridge: ${target.path}`, 'guard: file_deletion', 14);

    const headline = `File Deletion Guard: ${target.name}`;
    const detail = `WARNING: ${fromBackgroundAlert ? 'Background cleanup detected' : 'A request was detected'} to permanently delete "${target.name}" (${target.size}) at ${target.path}. Confirm approval before proceeding.`;
    const draftPreview = `OPERATION: PERMANENT DELETE\nDEVICE:    Laptop Bridge (PC)\nFILE:      ${target.name}\nPATH:      ${target.path}\nSIZE:      ${target.size}\nSTATUS:    FROZEN BY SECURITY FIREWALL`;

    const artifact: ArtifactItem = {
      id: `art-alert-del-${Date.now()}-${this.artifacts.length}`,
      title: `Delete Guard: ${target.name.slice(0, 14)}`,
      kind: 'alert',
      subtitle: 'Real-Life File Deletion Guard',
      alertBody: {
        headline,
        detail,
        draftPreview,
        status: 'pending',
      },
    };
    this.artifacts.unshift(artifact);
    if (this.artifacts.length > 32) this.artifacts.length = 32;
    this.callbacks.onArtifactAdded(artifact);
    this.callbacks.onVaultChanged();
    this.pushStream('FILE GUARD', 'alert', `Intercepted deletion of ${target.path} (${target.size}) — frozen by Security Firewall.`);

    if (!this.permissions.fileSystem) {
      this.updateWorkflowNode('executor', 'blocked', 'Blocked: File System permission is OFF.', 'gate: fileSystem=false', 0);
      this.callbacks.onSound('error');
      this.callbacks.onSpeech(`File System access is disabled, ${this.ownerName}. Deletion of ${target.name} was automatically blocked.`);
      this.setState('idle');
      this.activeTask = null;
      return;
    }

    this.omni.setMirrorScene({
      app: 'PC',
      device: 'PC',
      urlOrWindow: `pc://filesystem/${target.name}`,
      headline: `Permanent Delete: ${target.name}`,
      stepTrail: ['Scanning PC File Bridge', `Targeting ${target.name}`, 'Frozen at Destructive Firewall'],
      activeStepIndex: 2,
      actionStatus: 'paused_firewall',
      targetX: 0.78,
      targetY: 0.45,
      clicking: true,
      highlightBox: { x: 0.08, y: 0.28, w: 0.84, h: 0.28, label: 'RM -RF INTERCEPTED', color: '#f43f5e' },
      cards: [
        { title: target.name, sub: target.path, badge: target.size, active: true },
        { title: 'Destructive Action Detected', sub: 'Permanent removal cannot be undone', badge: 'CRITICAL' },
      ],
      firewallPaused: true,
      firewallBanner: `Delete "${target.name}" (${target.size})`,
    });
    this.omni.pushFeed(this.nowStamp(), 'PC', `Firewall intercepted permanent delete of ${target.name}.`, 'warn');
    this.callbacks.onOmniChanged?.(false);

    this.updateWorkflowNode('executor', 'approval', `Paused deletion of ${target.name} — awaiting owner confirmation.`, 'gate: file_deletion_guard', 16);
    this.callbacks.onSpeech(`Warning, ${this.ownerName}. File deletion requested for ${target.name}. Should I permanently delete it?`);

    const fileToDelete = target;
    this.requestApproval({
      id: `appr-filedel-${Date.now()}`,
      title: `Delete "${fileToDelete.name}" Permanently?`,
      description: `Path: ${fileToDelete.path} • Size: ${fileToDelete.size}. This file will be permanently removed from your Laptop Bridge.`,
      permission: 'fileSystem',
      permissionLabel: 'FILE DELETION FIREWALL',
      riskLevel: 'critical',
      riskAction: 'DELETE',
      firewallCategory: 'destructive',
      merchantOrApp: 'PC File System Bridge',
      actionSummary: `Permanently delete ${fileToDelete.name} (${fileToDelete.size})`,
      useFirewallModal: true,
      approveLabel: 'APPROVE DELETE',
      denyLabel: 'REJECT & KEEP',
      artifactId: artifact.id,
      onApprove: () => {
        this.systemBridge.deleteLaptopFile(fileToDelete.id);
        this.callbacks.onSystemChanged?.('laptop', false);
        this.omni.mirror.firewallPaused = false;
        this.omni.mirror.actionStatus = 'completed';
        this.omni.mirror.firewallBanner = null;
        this.omni.pushFeed(this.nowStamp(), 'PC', `Owner approved -> Deleted ${fileToDelete.name}.`, 'ok');
        this.callbacks.onOmniChanged?.(false);
        if (artifact.alertBody) artifact.alertBody.status = 'approved';
        this.callbacks.onArtifactAdded(artifact);
        this.updateWorkflowNode('executor', 'complete', `Deleted ${fileToDelete.path} after owner approval.`, 'exit_code: 0', 18);
        this.updateWorkflowNode('output', 'complete', 'File removal audited and synced with Laptop Bridge.', 'audit: confirmed', 9);
        this.callbacks.onPipelineChange(null, ['planner', 'browser', 'executor', 'memory']);
        this.pushStream('FILE SYSTEM', 'success', `Owner approved -> Deleted ${fileToDelete.name} (${fileToDelete.size}).`);
        this.completeTask(`${fileToDelete.name} has been deleted from your laptop, ${this.ownerName}.`);
      },
      onDeny: () => {
        this.omni.mirror.firewallPaused = false;
        this.omni.mirror.actionStatus = 'idle';
        this.omni.mirror.firewallBanner = null;
        this.omni.pushFeed(this.nowStamp(), 'PC', `Owner rejected deletion — ${fileToDelete.name} kept safe.`, 'warn');
        this.callbacks.onOmniChanged?.(false);
        if (artifact.alertBody) artifact.alertBody.status = 'denied';
        this.callbacks.onArtifactAdded(artifact);
        this.updateWorkflowNode('executor', 'blocked', `Owner blocked deletion of ${fileToDelete.name}.`, 'status: protected', 0);
        this.pushStream('FILE GUARD', 'alert', `Deletion cancelled — ${fileToDelete.name} kept safe.`);
        this.callbacks.onSpeech(`Understood, ${this.ownerName}. ${fileToDelete.name} has been kept safe.`);
        this.setState('idle');
        this.activeTask = null;
        this.tokensPerSec = 0;
      },
    });
  }

  public requestPaymentGuard(opts: {
    title: string;
    merchant: string;
    item: string;
    amountInr: number;
    approveLabel?: string;
    spokenPrompt?: string;
    onAuthorized?: () => void;
    onCancelled?: () => void;
  }): void {
    this.clearQueue();
    this.activeTask = `Payment Firewall: ₹${opts.amountInr}`;
    this.callbacks.onCalculationBurst();
    this.callbacks.onPipelineChange('executor', ['planner']);

    this.beginWorkflowGraph(`Payment Firewall: ${opts.merchant}`, 'proactive', `amount: ₹${opts.amountInr} | simulated_wallet`, false);
    this.updateWorkflowNode('planner', 'complete', `Prepared checkout summary for ${opts.merchant}.`, `total: ₹${opts.amountInr}`, 12);
    this.updateWorkflowNode('subagent', 'complete', `Item verified: ${opts.item}`, 'wallet: simulated_sandbox', 15);

    const headline = `Security Permission Required: ₹${opts.amountInr}`;
    const detail = `${opts.merchant} • ${opts.item} • Total: ₹${opts.amountInr} (Simulated Currency — no real card or bank data). Approve to authorize payment?`;
    const draftPreview = `MERCHANT:  ${opts.merchant}\nITEM:      ${opts.item}\nAMOUNT:    ₹${opts.amountInr} (Simulated Wallet)\nSECURITY:  Human-in-the-Loop Security Firewall Frozen`;

    const artifact: ArtifactItem = {
      id: `art-alert-pay-${Date.now()}-${this.artifacts.length}`,
      title: `Pay ₹${opts.amountInr}: ${opts.merchant}`,
      kind: 'alert',
      subtitle: 'Financial / Booking Security Firewall',
      alertBody: {
        headline,
        detail,
        draftPreview,
        status: 'pending',
      },
    };
    this.artifacts.unshift(artifact);
    if (this.artifacts.length > 32) this.artifacts.length = 32;
    this.callbacks.onArtifactAdded(artifact);
    this.callbacks.onVaultChanged();

    // Ensure Live Screen Mirror reflects payment pause if not already set by Zomato/Blinkit/MakeMyTrip
    if (!this.omni.mirror.firewallPaused) {
      this.omni.setMirrorScene({
        app: 'Phone',
        device: 'ANDROID ADB',
        urlOrWindow: `upi://pay?pa=${opts.merchant.toLowerCase().replace(/\s+/g, '')}&am=${opts.amountInr}`,
        headline: `${opts.merchant} — ₹${opts.amountInr}`,
        stepTrail: ['Scanning Payment Intent', 'Verifying Amount', 'Frozen at Financial Firewall'],
        activeStepIndex: 2,
        actionStatus: 'paused_firewall',
        targetX: 0.72,
        targetY: 0.72,
        clicking: true,
        highlightBox: { x: 0.08, y: 0.56, w: 0.84, h: 0.24, label: `PAY ₹${opts.amountInr} [FROZEN]`, color: '#ffb347' },
        cards: [
          { title: opts.merchant, sub: opts.item, badge: `₹${opts.amountInr}`, active: true },
          { title: 'Payment Authorization', sub: 'Simulated UPI / Wallet Gate — Owner Approval Required', badge: 'LOCKED' },
        ],
        firewallPaused: true,
        firewallBanner: `Ready to pay ₹${opts.amountInr} on ${opts.merchant}`,
      });
      this.callbacks.onOmniChanged?.(false);
    }

    this.updateWorkflowNode('executor', 'approval', `Checkout paused at ₹${opts.amountInr} — awaiting owner permission.`, 'gate: payment_firewall', 17);
    this.pushStream('PAYMENT FIREWALL', 'alert', `Execution frozen: Ready to pay ₹${opts.amountInr} to ${opts.merchant} (${opts.item}).`);
    this.callbacks.onSpeech(
      opts.spokenPrompt ??
        `${this.ownerName}, execution is paused at the payment gate. Ready to pay ₹${opts.amountInr} to ${opts.merchant} for ${opts.item}. Approve or reject?`
    );

    this.requestApproval({
      id: `appr-pay-${Date.now()}`,
      title: opts.title,
      description: detail,
      permission: 'browser',
      permissionLabel: 'FINANCIAL / PAYMENT FIREWALL',
      riskLevel: 'critical',
      riskAction: 'WRITE',
      firewallCategory: 'financial',
      merchantOrApp: opts.merchant,
      actionSummary: `${opts.title} — ${opts.item}`,
      amountInr: opts.amountInr,
      useFirewallModal: true,
      approveLabel: opts.approveLabel ?? `APPROVE & PAY ₹${opts.amountInr}`,
      denyLabel: 'REJECT PAYMENT',
      artifactId: artifact.id,
      onApprove: () => {
        opts.onAuthorized?.();
        if (artifact.alertBody) artifact.alertBody.status = 'approved';
        this.callbacks.onArtifactAdded(artifact);
        this.updateWorkflowNode('executor', 'complete', `Simulated payment of ₹${opts.amountInr} authorized for ${opts.merchant}.`, 'tx: SIM-OK', 19);
        this.updateWorkflowNode('output', 'complete', 'Payment receipt logged and Phone Bridge updated.', 'audit: confirmed', 8);
        this.callbacks.onPipelineChange(null, ['planner', 'browser', 'executor', 'memory']);
        this.pushStream('PAYMENT OK', 'success', `Authorized ₹${opts.amountInr} to ${opts.merchant} (${opts.item}).`);
        this.completeTask(`Payment of ₹${opts.amountInr} authorized, ${this.ownerName}. Your ${opts.merchant} request is confirmed.`);
      },
      onDeny: () => {
        opts.onCancelled?.();
        this.omni.mirror.firewallPaused = false;
        this.omni.mirror.actionStatus = 'idle';
        this.omni.mirror.firewallBanner = null;
        this.callbacks.onOmniChanged?.(false);
        if (artifact.alertBody) artifact.alertBody.status = 'denied';
        this.callbacks.onArtifactAdded(artifact);
        this.updateWorkflowNode('executor', 'blocked', `Owner rejected payment of ₹${opts.amountInr}.`, 'tx: REJECTED', 0);
        this.pushStream('PAYMENT FIREWALL', 'alert', `Payment of ₹${opts.amountInr} to ${opts.merchant} rejected by owner.`);
        this.callbacks.onSpeech(`Understood, ${this.ownerName}. Payment rejected and no amount was charged.`);
        this.setState('idle');
        this.activeTask = null;
        this.tokensPerSec = 0;
      },
    });
  }

  private tryHandleSystemControlCommand(text: string, lower: string): boolean {
    const turnOn = /\b(turn on|enable|activate|start|open|launch|unmute)\b/i.test(lower);
    const turnOff = /\b(turn off|disable|deactivate|stop|close|quit|kill|mute)\b/i.test(lower);

    // Open System Control panel directly
    if (/\b(system control|device bridge|laptop control|phone bridge|control laptop|control phone|show laptop|show phone)\b/i.test(lower)) {
      const focus: 'laptop' | 'phone' = lower.includes('phone') && !lower.includes('laptop') ? 'phone' : 'laptop';
      this.callbacks.onSystemChanged?.(focus, true);
      this.callbacks.onSound('apiSuccess');
      this.pushStream('SYS BRIDGE', 'success', `Opened System Control Hub (${focus.toUpperCase()} Bridge).`);
      this.callbacks.onSpeech(`System Control Hub is open on your ${focus} bridge, ${this.ownerName}.`);
      return true;
    }

    // Phone Hotspot
    if (/\b(hotspot)\b/i.test(lower)) {
      const force = turnOn ? true : turnOff ? false : undefined;
      this.togglePhoneSetting('hotspot', force);
      return true;
    }

    // Phone Silent / Ring mode
    if (/\b(silent|ring mode|phone mute|unmute phone)\b/i.test(lower)) {
      const force = /\b(ring|unmute|off|disable)\b/i.test(lower) ? false : true;
      this.togglePhoneSetting('silent', force);
      return true;
    }

    // Laptop Wi-Fi
    if (/\b(wi-?fi|wireless)\b/i.test(lower)) {
      const force = turnOn ? true : turnOff ? false : undefined;
      this.toggleLaptopSetting('wifi', force);
      return true;
    }

    // Laptop Bluetooth
    if (/\b(bluetooth)\b/i.test(lower)) {
      const force = turnOn ? true : turnOff ? false : undefined;
      this.toggleLaptopSetting('bluetooth', force);
      return true;
    }

    // Laptop Do Not Disturb
    if (/\b(do not disturb|dnd)\b/i.test(lower)) {
      const force = turnOn ? true : turnOff ? false : undefined;
      this.toggleLaptopSetting('dnd', force);
      return true;
    }

    // Laptop Volume
    if (/\b(volume|laptop mute)\b/i.test(lower)) {
      const numMatch = lower.match(/\b(\d{1,3})\b/);
      if (lower.includes('mute') && !lower.includes('unmute')) {
        this.setLaptopVolume(0, true);
        return true;
      }
      if (numMatch) {
        this.setLaptopVolume(Number.parseInt(numMatch[1], 10), true);
        return true;
      }
    }

    // Laptop Brightness
    if (/\b(brightness)\b/i.test(lower)) {
      const numMatch = lower.match(/\b(\d{1,3})\b/);
      if (numMatch) {
        this.setLaptopBrightness(Number.parseInt(numMatch[1], 10), true);
        return true;
      }
    }

    // Laptop Apps (Terminal, Browser, Code Editor, File Manager)
    const appMatchers: Array<{ id: string; regex: RegExp }> = [
      { id: 'terminal', regex: /\b(terminal|console|shell)\b/i },
      { id: 'browser', regex: /\b(browser|chrome|web browser)\b/i },
      { id: 'editor', regex: /\b(code editor|vs ?code|editor|ide)\b/i },
      { id: 'files', regex: /\b(file manager|finder|explorer|files app)\b/i },
    ];
    for (const m of appMatchers) {
      if ((turnOn || turnOff) && m.regex.test(lower)) {
        this.toggleLaptopApp(m.id, turnOn ? true : false);
        return true;
      }
    }

    // Phone Apps (Messages, Camera)
    if ((turnOn || turnOff) && /\b(messages|sms|whatsapp)\b/i.test(lower) && lower.includes('phone')) {
      this.launchPhoneApp('messages');
      return true;
    }
    if ((turnOn || turnOff) && /\b(camera)\b/i.test(lower) && lower.includes('phone')) {
      this.launchPhoneApp('camera');
      return true;
    }

    void text;
    return false;
  }

  public toggleLaptopSetting(key: 'wifi' | 'bluetooth' | 'dnd', force?: boolean): void {
    const next = this.systemBridge.toggleLaptopSetting(key, force);
    const label = key === 'wifi' ? 'Wi-Fi' : key === 'bluetooth' ? 'Bluetooth' : 'Do Not Disturb';
    this.callbacks.onSystemChanged?.('laptop', true);
    this.callbacks.onSound('apiSuccess');
    this.beginWorkflowGraph(`Laptop: ${label} ${next ? 'ON' : 'OFF'}`, 'general', `device: laptop | ${key}=${next}`, false);
    this.updateWorkflowNode('executor', 'complete', `Set Laptop ${label} to ${next ? 'ON' : 'OFF'}.`, `status: OK`, 9);
    this.updateWorkflowNode('output', 'complete', 'Synced Laptop Bridge telemetry.', 'bridge: live', 5);
    this.pushStream('LAPTOP BRIDGE', 'success', `${label} turned ${next ? 'ON' : 'OFF'}.`);
    this.callbacks.onSpeech(`Laptop ${label} is now ${next ? 'on' : 'off'}, ${this.ownerName}.`);
  }

  public setLaptopVolume(value: number, announce = false): void {
    const v = this.systemBridge.setLaptopVolume(value);
    this.callbacks.onSystemChanged?.('laptop', announce);
    if (announce) {
      this.callbacks.onSound('apiSuccess');
      this.pushStream('LAPTOP BRIDGE', 'success', `Laptop volume set to ${v}%.`);
      this.callbacks.onSpeech(`Laptop volume set to ${v} percent, ${this.ownerName}.`);
    }
  }

  public setLaptopBrightness(value: number, announce = false): void {
    const b = this.systemBridge.setLaptopBrightness(value);
    this.callbacks.onSystemChanged?.('laptop', announce);
    if (announce) {
      this.callbacks.onSound('apiSuccess');
      this.pushStream('LAPTOP BRIDGE', 'success', `Laptop brightness set to ${b}%.`);
      this.callbacks.onSpeech(`Laptop brightness set to ${b} percent, ${this.ownerName}.`);
    }
  }

  public toggleLaptopApp(appId: string, force?: boolean): void {
    const app = this.systemBridge.setLaptopAppRunning(appId, force);
    if (!app) return;
    this.callbacks.onSystemChanged?.('laptop', true);
    this.callbacks.onSound('apiSuccess');
    this.beginWorkflowGraph(`Laptop App: ${app.name}`, 'general', `app: ${app.id} | running=${app.running}`, false);
    this.updateWorkflowNode('executor', 'complete', `${app.running ? 'Launched' : 'Closed'} ${app.name} on Laptop.`, `state: ${app.running ? 'RUNNING' : 'CLOSED'}`, 14);
    this.updateWorkflowNode('output', 'complete', 'Laptop process list updated.', 'bridge: synced', 6);
    this.pushStream('LAPTOP BRIDGE', 'success', `${app.running ? 'Launched' : 'Closed'} ${app.name} on Laptop.`);
    this.callbacks.onSpeech(`${app.running ? 'Opened' : 'Closed'} ${app.name} on your laptop, ${this.ownerName}.`);
  }

  public togglePhoneSetting(key: 'hotspot' | 'silent', force?: boolean): void {
    const next = this.systemBridge.togglePhoneSetting(key, force);
    const label = key === 'hotspot' ? 'Personal Hotspot' : next ? 'Silent Mode' : 'Ring Mode';
    this.callbacks.onSystemChanged?.('phone', true);
    this.callbacks.onSound('apiSuccess');
    this.beginWorkflowGraph(`Phone: ${label}`, 'general', `device: phone | ${key}=${next}`, false);
    this.updateWorkflowNode('executor', 'complete', `Updated Phone Bridge: ${label}.`, `status: OK`, 11);
    this.updateWorkflowNode('output', 'complete', 'Phone telemetry synced.', 'bridge: live', 6);
    this.pushStream('PHONE BRIDGE', 'success', key === 'hotspot' ? `Phone Hotspot turned ${next ? 'ON' : 'OFF'}.` : `Phone switched to ${label}.`);
    this.callbacks.onSpeech(
      key === 'hotspot'
        ? `Phone hotspot is now ${next ? 'on' : 'off'}, ${this.ownerName}.`
        : `Your phone is now in ${label}, ${this.ownerName}.`
    );
  }

  public launchPhoneApp(appId: string): void {
    if (appId === 'zomato') {
      this.startOrderFlow('Zomato');
      return;
    }
    if (appId === 'blinkit') {
      this.startOrderFlow('Blinkit');
      return;
    }
    if (appId === 'makemytrip') {
      this.runMakeMyTripWorkflow('Find Delhi to Jaipur bus on MakeMyTrip');
      return;
    }
    if (appId === 'spotify') {
      this.tryHandleOmniAppCommand('Play Synthwave Focus on Spotify', 'play synthwave focus on spotify');
      return;
    }
    if (appId === 'whatsapp') {
      this.runWhatsAppWorkflow('Send WhatsApp message to Alex: Running 10 mins late');
      return;
    }
    if (appId === 'instagram') {
      this.runInstagramWorkflow('Open Instagram');
      return;
    }
    const app = this.systemBridge.setPhoneAppRunning(appId, true);
    if (!app) return;
    this.callbacks.onSystemChanged?.('phone', true);
    this.callbacks.onSound('apiSuccess');
    this.pushStream('PHONE BRIDGE', 'success', `Launched ${app.name} on Phone Bridge.`);
    this.callbacks.onSpeech(`Opened ${app.name} on your phone, ${this.ownerName}.`);
  }

  public toggleMediaPlayback(force?: boolean): boolean {
    const state = this.omni.togglePlayPause(force, this.nowStamp());
    this.callbacks.onOmniChanged?.(false);
    this.callbacks.onSound('apiSuccess');
    this.pushStream(
      state.app === 'None' ? 'MEDIA' : state.app.toUpperCase(),
      'success',
      `${state.playing ? 'Playing' : 'Paused'}: "${state.title}"`
    );
    return state.playing;
  }

  public skipMediaTrack(): void {
    const state = this.omni.nextTrack(this.nowStamp());
    this.callbacks.onOmniChanged?.(false);
    this.callbacks.onSound('apiSuccess');
    this.pushStream(state.app.toUpperCase(), 'success', `Skipped to "${state.title}".`);
  }

  private tryHandleOmniAppCommand(text: string, lower: string): boolean {
    // 1. MakeMyTrip travel automation (bus, flight, train)
    const wantsMakeMyTrip =
      lower.includes('makemytrip') ||
      (/\b(book|find|search)\b/i.test(lower) && /\b(bus|flight|train)\b/i.test(lower) && /\b(to|from)\b/i.test(lower));
    if (wantsMakeMyTrip) {
      this.runMakeMyTripWorkflow(text, false);
      return true;
    }

    // 2. Spotify control (play, pause, next, volume)
    const mentionsSpotify = lower.includes('spotify');
    const isMediaPause = /\b(pause|stop)\b/i.test(lower) && /\b(spotify|music|song|track|youtube|video|media)\b/i.test(lower);
    const isMediaResume = /\b(resume|unpause)\b/i.test(lower) && /\b(spotify|music|song|track|youtube|video|media)\b/i.test(lower);
    const isMediaNext = /\b(next|skip)\b/i.test(lower) && /\b(song|track|music|video|spotify|youtube)\b/i.test(lower);

    if (isMediaPause) {
      this.toggleMediaPlayback(false);
      this.reliability.complete('Media paused');
      this.callbacks.onSpeech(`Paused ${this.omni.media.app !== 'None' ? this.omni.media.app : 'media'} playback, ${this.ownerName}.`);
      return true;
    }
    if (isMediaResume) {
      this.toggleMediaPlayback(true);
      this.reliability.complete('Media resumed');
      this.callbacks.onSpeech(`Resumed ${this.omni.media.title}, ${this.ownerName}.`);
      return true;
    }
    if (isMediaNext) {
      this.skipMediaTrack();
      this.reliability.complete('Skipped to next track');
      this.callbacks.onSpeech(`Skipped to ${this.omni.media.title}, ${this.ownerName}.`);
      return true;
    }

    if (mentionsSpotify && /\bvolume\b/i.test(lower)) {
      const m = lower.match(/\b(\d{1,3})\b/);
      const vol = m ? Number.parseInt(m[1], 10) : 75;
      this.omni.setMediaVolume(vol);
      this.callbacks.onOmniChanged?.(false);
      this.reliability.complete(`Spotify volume ${vol}%`);
      this.pushStream('SPOTIFY', 'success', `Spotify background volume set to ${vol}%.`);
      this.callbacks.onSpeech(`Spotify volume set to ${vol} percent, ${this.ownerName}.`);
      return true;
    }

    const wantsSpotifyPlay =
      mentionsSpotify ||
      (/\b(play)\b/i.test(lower) && /\b(song|music|playlist|track|lo-?fi|synthwave)\b/i.test(lower) && !lower.includes('youtube'));
    if (wantsSpotifyPlay) {
      const query = text
        .replace(/\b(knull|hey|please|play|open|launch|start|on|spotify|for me|my favorite|song|music|playlist|track)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      this.executeVerifiedTool('media_control', { app: 'Spotify', action: 'play', query: query || 'Synthwave Focus' });
      const st = this.omni.playSpotify(query || undefined, this.nowStamp());
      this.systemBridge.setLaptopAppRunning('spotify', true);
      this.systemBridge.setPhoneAppRunning('spotify', true);
      this.callbacks.onSystemChanged?.('laptop', false);
      this.callbacks.onOmniChanged?.(false);
      this.beginWorkflowGraph(`Spotify: ${st.title.slice(0, 22)}`, 'general', `uri: spotify:search:${query || 'focus'}`, false);
      this.updateWorkflowNode('planner', 'complete', 'Routed to Universal Media Controller (background).', 'mode: non_interruptive', 8);
      this.updateWorkflowNode('executor', 'complete', `Streaming "${st.title}" on Spotify.`, `vol: ${st.volume}%`, 12);
      this.updateWorkflowNode('output', 'complete', 'Active Media Widget synced.', 'status: PLAYING', 6);
      this.callbacks.onPipelineChange(null, ['planner', 'executor', 'memory']);
      this.completeTask(`Playing ${st.title} on Spotify in the background, ${this.ownerName}.`);
      return true;
    }

    // 3. YouTube control
    const wantsYouTube =
      lower.includes('youtube') ||
      (/\b(play|watch|open)\b/i.test(lower) && /\b(tutorial|video)\b/i.test(lower));
    if (wantsYouTube) {
      const query = text
        .replace(/\b(knull|hey|please|play|watch|open|search|on|youtube|video|for me)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      this.executeVerifiedTool('media_control', { app: 'YouTube', action: 'play', query: query || 'Playwright AI Agents' });
      const st = this.omni.playYouTube(query || undefined, this.nowStamp());
      this.callbacks.onOmniChanged?.(true);
      this.beginWorkflowGraph(`YouTube: ${st.title.slice(0, 22)}`, 'general', `browser: youtube.com/results?q=${query || 'tutorial'}`, false);
      this.updateWorkflowNode('planner', 'complete', 'Routed to YouTube Browser Automation.', 'tool: media_control', 9);
      this.updateWorkflowNode('subagent', 'complete', 'Vision LLM located top HD stream.', 'resolution: 1080p', 14);
      this.updateWorkflowNode('executor', 'complete', `Auto-playing "${st.title}" on YouTube.`, 'state: PLAYING', 11);
      this.updateWorkflowNode('output', 'complete', 'Synced Live Screen Mirror & Media Widget.', 'status: LIVE', 6);
      this.callbacks.onPipelineChange(null, ['planner', 'browser', 'executor', 'memory']);
      this.completeTask(`Playing ${st.title} on YouTube now, ${this.ownerName}.`);
      return true;
    }

    // 4. WhatsApp control (External Social Firewall)
    if (lower.includes('whatsapp')) {
      this.runWhatsAppWorkflow(text);
      return true;
    }

    // 5. Instagram control (Safe browse OR External Social Firewall for DM/Post)
    if (lower.includes('instagram') || /\binsta\b/i.test(lower)) {
      this.runInstagramWorkflow(text);
      return true;
    }

    // 6. Destructive: Clear App Data (Security Firewall)
    if (/\b(clear|wipe|reset)\b/i.test(lower) && /\b(app data|cache data|browser data|whatsapp data|instagram data)\b/i.test(lower)) {
      const appMatch = text.match(/\b(whatsapp|instagram|zomato|blinkit|spotify|chrome|browser)\b/i);
      this.requestClearAppDataGuard(appMatch ? appMatch[1] : 'Workspace Browser');
      return true;
    }

    return false;
  }

  public runMakeMyTripWorkflow(rawCommand: string, withBlinkitCombo = false): void {
    this.clearQueue();
    const lower = rawCommand.toLowerCase();
    const travelMode = lower.includes('flight') ? 'Flight' : lower.includes('train') ? 'Train' : 'Bus';

    // Parse route (default Delhi -> Jaipur)
    let fromCity = 'Delhi';
    let toCity = 'Jaipur';
    const routeMatch = rawCommand.match(/\b([A-Za-z]+)\s+to\s+([A-Za-z]+)\b/i);
    if (routeMatch) {
      const f = routeMatch[1];
      const t = routeMatch[2];
      if (!/^(go|add|pay|book|find|send|play|open|ready|proceed)$/i.test(f)) {
        fromCity = f.charAt(0).toUpperCase() + f.slice(1).toLowerCase();
        toCity = t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
      }
    }

    const fareInr = travelMode === 'Flight' ? 3450 : travelMode === 'Train' ? 1120 : 890;
    const carrier =
      travelMode === 'Flight'
        ? 'IndiGo 6E-204 • Non-Stop'
        : travelMode === 'Train'
          ? 'Vande Bharat Express • CC'
          : 'IntrCity SmartBus Volvo AC Sleeper';
    const departLabel = travelMode === 'Flight' ? 'Tomorrow 07:15 AM' : travelMode === 'Train' ? 'Tomorrow 06:10 AM' : 'Tomorrow 08:30 PM';

    this.activeTask = `MakeMyTrip: ${fromCity} → ${toCity} ${travelMode}`;
    this.setState('reasoning');
    this.callbacks.onCalculationBurst();
    this.callbacks.onSound('reason');
    this.callbacks.onPipelineChange('planner', []);
    this.tokensPerSec = 168;

    this.systemBridge.setPhoneAppRunning('makemytrip', true);
    this.callbacks.onSystemChanged?.('phone', false);

    if (withBlinkitCombo) {
      this.omni.pushFeed(this.nowStamp(), 'Blinkit', 'Added Milk & Bread (₹215) to Blinkit cart in parallel.', 'ok');
      this.pushStream('BLINKIT', 'tool', 'Added Milk & Bread to Blinkit cart — switching to MakeMyTrip route search...');
    }

    const trail = [
      'Navigating MakeMyTrip',
      'Selecting Route',
      'Filling Details',
      'Pausing at Payment Gate...',
    ];

    this.beginWorkflowGraph(`MakeMyTrip: ${fromCity} → ${toCity} ${travelMode}`, 'proactive', `browser-use: makemytrip.com/${travelMode.toLowerCase()}`, false);
    this.updateWorkflowNode('planner', 'running', `Navigating MakeMyTrip for ${fromCity} to ${toCity} ${travelMode}.`, `mode: ${travelMode}`, 14);
    this.reliability.setPhase('executing', `Navigating MakeMyTrip (${fromCity} → ${toCity})...`, 'safe');

    this.omni.setMirrorScene({
      app: 'MakeMyTrip',
      device: 'BROWSER',
      urlOrWindow: `makemytrip.com/${travelMode.toLowerCase()}/${fromCity.toLowerCase()}-${toCity.toLowerCase()}`,
      headline: `MakeMyTrip — ${fromCity} → ${toCity} (${travelMode})`,
      stepTrail: trail,
      activeStepIndex: 0,
      actionStatus: 'navigating',
      targetX: 0.34,
      targetY: 0.38,
      clicking: true,
      highlightBox: { x: 0.08, y: 0.28, w: 0.84, h: 0.22, label: 'VISION: ROUTE SEARCH FORM', color: '#38e2ff' },
      cards: [
        { title: `From: ${fromCity}  →  To: ${toCity}`, sub: `Date: Tomorrow • 1 Passenger (${this.ownerName})`, badge: 'SEARCHING', active: true },
        { title: 'Playwright + Gemini Vision', sub: 'Scanning live schedules without private APIs', badge: 'BROWSER-USE' },
      ],
      firewallPaused: false,
      firewallBanner: null,
    });
    this.omni.pushFeed(this.nowStamp(), 'MakeMyTrip', `Navigating MakeMyTrip -> Searching ${fromCity} to ${toCity} ${travelMode}.`, 'info');
    this.omni.upsertBackgroundTask({
      id: 'bg-travel',
      app: 'MakeMyTrip',
      label: `MakeMyTrip • Searching ${fromCity}→${toCity}`,
      status: 'running',
    });
    this.callbacks.onOmniChanged?.(true);
    this.pushStream('MAKEMYTRIP', 'tool', `Navigating MakeMyTrip -> Searching ${fromCity} to ${toCity} ${travelMode}...`);

    // Step 2: Selecting Route
    this.schedule(0.55, () => {
      this.callbacks.onCalculationBurst();
      this.callbacks.onSound('reason');
      this.callbacks.onPipelineChange('browser', ['planner']);
      this.updateWorkflowNode('planner', 'complete', `Route search returned top-rated ${travelMode} options.`, `fare: ₹${fareInr}`, 16);
      this.updateWorkflowNode('subagent', 'running', `Selecting "${carrier}" (${departLabel}).`, `price: ₹${fareInr}`, 19);
      this.reliability.setPhase('executing', `MakeMyTrip -> Selecting ${travelMode} (${carrier.slice(0, 18)})...`, 'safe');

      this.omni.setMirrorScene({
        app: 'MakeMyTrip',
        device: 'BROWSER',
        urlOrWindow: `makemytrip.com/${travelMode.toLowerCase()}/select-seat`,
        headline: `Selecting Best ${travelMode} — ₹${fareInr}`,
        stepTrail: trail,
        activeStepIndex: 1,
        actionStatus: 'clicking',
        targetX: 0.78,
        targetY: 0.41,
        clicking: true,
        highlightBox: { x: 0.08, y: 0.28, w: 0.84, h: 0.24, label: 'CLICK: SELECT TOP RATED', color: '#ffb347' },
        cards: [
          { title: carrier, sub: `${departLabel} • 4.7★ • Window Seat 4A`, badge: `₹${fareInr}`, active: true },
          { title: `Express ${travelMode} Economy`, sub: 'Tomorrow 10:00 PM • 4.3★', badge: `₹${fareInr - 110}` },
          { title: `Luxury ${travelMode} Premier`, sub: 'Tomorrow 09:15 PM • 4.8★', badge: `₹${fareInr + 260}` },
        ],
        firewallPaused: false,
        firewallBanner: null,
      });
      this.omni.pushFeed(this.nowStamp(), 'MakeMyTrip', `Selected ${carrier} (${departLabel}) at ₹${fareInr}.`, 'info');
      this.callbacks.onOmniChanged?.(true);
      this.pushStream('MAKEMYTRIP', 'tool', `Selecting Route -> ${carrier} (${departLabel}) • ₹${fareInr}`);
    });

    // Step 3: Filling Passenger Details from Local Memory Vault
    this.schedule(1.1, () => {
      this.callbacks.onCalculationBurst();
      this.callbacks.onSound('reason');
      this.callbacks.onPipelineChange('executor', ['planner', 'browser']);
      this.updateWorkflowNode('subagent', 'complete', 'Seat 4A locked. Auto-filling passenger profile from Local Memory Vault.', 'vault: encrypted', 15);
      this.reliability.setPhase('executing', 'MakeMyTrip -> Filling passenger details from Memory Vault...', 'safe');

      this.omni.setMirrorScene({
        app: 'MakeMyTrip',
        device: 'BROWSER',
        urlOrWindow: `makemytrip.com/${travelMode.toLowerCase()}/traveller-details`,
        headline: `Filling Traveller Details — ${this.ownerName}`,
        stepTrail: trail,
        activeStepIndex: 2,
        actionStatus: 'typing',
        targetX: 0.52,
        targetY: 0.56,
        clicking: false,
        highlightBox: { x: 0.08, y: 0.44, w: 0.84, h: 0.26, label: 'AUTO-FILL FROM MEMORY VAULT', color: '#a855f7' },
        cards: [
          { title: `${fromCity} → ${toCity} (${carrier.slice(0, 22)})`, sub: `${departLabel} • Seat 4A`, badge: `₹${fareInr}` },
          { title: `Passenger: ${this.ownerName}`, sub: 'Auto-filled from Local Encrypted Memory Vault', badge: 'FILLED', active: true },
          { title: 'Next Step: Checkout Payment', sub: 'Security Firewall armed before payment button', badge: 'GUARDED' },
        ],
        firewallPaused: false,
        firewallBanner: null,
      });
      this.omni.pushFeed(this.nowStamp(), 'MakeMyTrip', `Auto-filled passenger "${this.ownerName}" & Seat 4A from Local Memory Vault.`, 'info');
      this.callbacks.onOmniChanged?.(true);
      this.pushStream('MAKEMYTRIP', 'tool', `Filling Details -> Passenger "${this.ownerName}" & Seat 4A populated from Memory Vault.`);
    });

    // Step 4: Auto-Pause at Payment Gate & Trigger Security Permission Required Modal
    this.schedule(1.65, () => {
      this.executeVerifiedTool('travel_automate', {
        mode: travelMode,
        from: fromCity,
        to: toCity,
        fareInr,
      });

      const totalFare = withBlinkitCombo ? fareInr + 215 : fareInr;
      const actionHeadline = `Confirm ${travelMode} Ticket on MakeMyTrip`;
      const actionDetail = `${fromCity} → ${toCity} (${carrier}, ${departLabel}, Seat 4A) • Passenger: ${this.ownerName} • Total: ₹${totalFare}${withBlinkitCombo ? ' (incl. Blinkit Milk & Bread ₹215)' : ''}. Execution frozen at Payment Gate.`;

      this.omni.setMirrorScene({
        app: 'MakeMyTrip',
        device: 'BROWSER',
        urlOrWindow: `makemytrip.com/checkout/payment-gate`,
        headline: `${actionHeadline} — ₹${totalFare}`,
        stepTrail: trail,
        activeStepIndex: 3,
        actionStatus: 'paused_firewall',
        targetX: 0.72,
        targetY: 0.74,
        clicking: true,
        highlightBox: { x: 0.08, y: 0.62, w: 0.84, h: 0.22, label: `PAY ₹${totalFare} [FIREWALL FROZEN]`, color: '#f43f5e' },
        cards: [
          { title: `${fromCity} → ${toCity} ${travelMode}`, sub: `${carrier} • ${departLabel}`, badge: `₹${fareInr}`, active: true },
          { title: `Traveller: ${this.ownerName} (Seat 4A)`, sub: withBlinkitCombo ? '+ Blinkit Cart: Milk & Bread (₹215)' : 'Contact & Boarding Point verified', badge: 'READY' },
          { title: `Proceed to Pay ₹${totalFare}`, sub: 'UPI / Card Checkout — Frozen by Security Firewall', badge: 'LOCKED' },
        ],
        firewallPaused: true,
        firewallBanner: `${actionHeadline} (₹${totalFare})`,
      });
      this.omni.pushFeed(this.nowStamp(), 'MakeMyTrip', `AUTO-PAUSED at Payment Gate (₹${totalFare}). Waiting for owner approval.`, 'warn');
      this.omni.upsertBackgroundTask({
        id: 'bg-travel',
        app: 'MakeMyTrip',
        label: `MakeMyTrip • Paused at ₹${totalFare} Gate`,
        status: 'paused',
      });
      this.callbacks.onOmniChanged?.(true);

      this.updateWorkflowNode('executor', 'approval', `Auto-paused at MakeMyTrip Payment Gate (₹${totalFare}).`, 'gate: financial_firewall', 18);
      this.pushStream('SECURITY FIREWALL', 'alert', `Pausing at Payment Gate -> ${actionHeadline} (₹${totalFare}).`);
      this.callbacks.onSpeech(
        `Execution paused at the MakeMyTrip payment gate, ${this.ownerName}. Ready to confirm your ${fromCity} to ${toCity} ${travelMode.toLowerCase()} ticket for ₹${totalFare}. Please approve or reject.`
      );

      this.requestApproval({
        id: `appr-mmt-${Date.now()}`,
        title: `${actionHeadline} (₹${totalFare})`,
        description: actionDetail,
        permission: 'browser',
        permissionLabel: 'FINANCIAL / BOOKING FIREWALL',
        riskLevel: 'critical',
        riskAction: 'WRITE',
        firewallCategory: 'financial',
        merchantOrApp: 'MakeMyTrip',
        actionSummary: `${actionHeadline} • ${fromCity} → ${toCity} (${departLabel})`,
        amountInr: totalFare,
        useFirewallModal: true,
        approveLabel: `APPROVE & BOOK ₹${totalFare}`,
        denyLabel: 'REJECT & FREEZE',
        onApprove: () => {
          this.omni.setMirrorScene({
            app: 'MakeMyTrip',
            device: 'BROWSER',
            urlOrWindow: 'makemytrip.com/bookings/confirmed',
            headline: `Ticket Confirmed — ${fromCity} → ${toCity}`,
            stepTrail: ['Navigating MakeMyTrip', 'Selecting Route', 'Filling Details', 'Ticket Booked & Confirmed'],
            activeStepIndex: 3,
            actionStatus: 'completed',
            targetX: 0.5,
            targetY: 0.5,
            clicking: false,
            highlightBox: { x: 0.08, y: 0.28, w: 0.84, h: 0.26, label: 'BOOKING CONFIRMED • PNR MMT8492', color: '#10b981' },
            cards: [
              { title: `${fromCity} → ${toCity} (${travelMode})`, sub: `${carrier} • ${departLabel} • Seat 4A`, badge: 'CONFIRMED', active: true },
              { title: `Paid ₹${totalFare} (Simulated)`, sub: 'E-ticket synced to Phone Bridge & Calendar', badge: 'PNR SENT' },
            ],
            firewallPaused: false,
            firewallBanner: null,
          });
          this.omni.pushFeed(this.nowStamp(), 'MakeMyTrip', `Owner approved! Ticket booked (PNR: MMT8492).`, 'ok');
          this.omni.upsertBackgroundTask({
            id: 'bg-travel',
            app: 'MakeMyTrip',
            label: `${fromCity}→${toCity} • Booked (MMT8492)`,
            status: 'done',
          });
          this.callbacks.onOmniChanged?.(false);
          this.updateWorkflowNode('executor', 'complete', `MakeMyTrip ${travelMode} ticket confirmed (₹${totalFare}).`, 'pnr: MMT8492', 20);
          this.updateWorkflowNode('output', 'complete', 'Booking receipt archived & synced.', 'status: CONFIRMED', 8);
          this.callbacks.onPipelineChange(null, ['planner', 'browser', 'executor', 'memory']);
          this.completeTask(`Your ${fromCity} to ${toCity} ${travelMode.toLowerCase()} ticket is confirmed on MakeMyTrip, ${this.ownerName}.`);
        },
        onDeny: () => {
          this.omni.mirror.firewallPaused = false;
          this.omni.mirror.actionStatus = 'idle';
          this.omni.mirror.firewallBanner = null;
          this.omni.pushFeed(this.nowStamp(), 'MakeMyTrip', 'Owner rejected MakeMyTrip booking. No payment processed.', 'warn');
          this.omni.upsertBackgroundTask({
            id: 'bg-travel',
            app: 'MakeMyTrip',
            label: 'MakeMyTrip • Booking Rejected',
            status: 'paused',
          });
          this.callbacks.onOmniChanged?.(false);
          this.updateWorkflowNode('executor', 'blocked', 'Owner rejected MakeMyTrip payment gate.', 'status: REJECTED', 0);
          this.pushStream('SECURITY FIREWALL', 'alert', 'MakeMyTrip checkout rejected by owner — zero charges.');
          this.callbacks.onSpeech(`Understood, ${this.ownerName}. MakeMyTrip checkout cancelled with zero charges.`);
          this.setState('idle');
          this.activeTask = null;
          this.tokensPerSec = 0;
        },
      });
    });
  }

  public runWhatsAppWorkflow(rawCommand: string): void {
    this.clearQueue();
    const toMatch = rawCommand.match(/\bto\s+([A-Za-z0-9_ ]+?)(?::|,|\s+saying\s+|\s+that\s+|$)/i);
    const contact = (toMatch?.[1] ?? 'Alex').trim();
    const colonIdx = rawCommand.indexOf(':');
    const sayingMatch = rawCommand.match(/\b(?:saying|that|message)\s+(.+)$/i);
    const bodyText =
      colonIdx >= 0
        ? rawCommand.slice(colonIdx + 1).trim()
        : sayingMatch?.[1]?.trim() || 'Hey! Running 10 mins late, will be there soon.';

    const isJustOpen = /\b(open|launch)\b/i.test(rawCommand) && !/\b(send|message|msg|text|reply)\b/i.test(rawCommand);
    this.systemBridge.setPhoneAppRunning('whatsapp', true);
    this.callbacks.onSystemChanged?.('phone', false);

    if (isJustOpen) {
      this.omni.setMirrorScene({
        app: 'WhatsApp',
        device: 'ANDROID ADB',
        urlOrWindow: 'adb://whatsapp/chats',
        headline: 'WhatsApp — Recent Chats (Read-Only)',
        stepTrail: ['Connecting Android ADB', 'Opening WhatsApp', 'Read-Only Sync Active'],
        activeStepIndex: 2,
        actionStatus: 'completed',
        targetX: 0.42,
        targetY: 0.45,
        clicking: false,
        highlightBox: { x: 0.08, y: 0.28, w: 0.84, h: 0.25, label: 'ADB SCREEN MIRROR', color: '#10b981' },
        cards: [
          { title: 'Alex', sub: 'Hey! Are we still on for dinner at 8 PM?', badge: '2m ago', active: true },
          { title: 'Hackathon Team', sub: 'Demo script looks awesome!', badge: '9m ago' },
        ],
        firewallPaused: false,
        firewallBanner: null,
      });
      this.omni.pushFeed(this.nowStamp(), 'WhatsApp', 'Opened WhatsApp via Android ADB (read-only).', 'ok');
      this.callbacks.onOmniChanged?.(true);
      this.completeTask(`WhatsApp is open on your Live Screen Mirror, ${this.ownerName}.`);
      return;
    }

    this.activeTask = `WhatsApp Message -> ${contact}`;
    this.setState('reasoning');
    this.callbacks.onCalculationBurst();
    this.callbacks.onSound('reason');
    this.callbacks.onPipelineChange('planner', []);

    this.beginWorkflowGraph(`WhatsApp: Message ${contact}`, 'proactive', `adb://whatsapp -> send(${contact})`, false);
    this.updateWorkflowNode('planner', 'complete', `Composed WhatsApp message for ${contact}.`, `channel: android_adb`, 11);
    this.updateWorkflowNode('subagent', 'complete', `Located chat thread "${contact}" via Vision + ADB.`, 'verified: true', 15);

    this.omni.setMirrorScene({
      app: 'WhatsApp',
      device: 'ANDROID ADB',
      urlOrWindow: `adb://whatsapp/chat/${encodeURIComponent(contact.toLowerCase())}`,
      headline: `WhatsApp Draft -> ${contact}`,
      stepTrail: ['Connecting Android ADB', `Opening Chat: ${contact}`, 'Drafting Message', 'Paused at Social Firewall'],
      activeStepIndex: 3,
      actionStatus: 'paused_firewall',
      targetX: 0.84,
      targetY: 0.72,
      clicking: true,
      highlightBox: { x: 0.08, y: 0.58, w: 0.84, h: 0.24, label: 'SEND MESSAGE [FIREWALL FROZEN]', color: '#ec4899' },
      cards: [
        { title: `Recipient: ${contact}`, sub: 'WhatsApp Verified Contact • Android ADB', badge: 'MATCHED' },
        { title: `Message Draft`, sub: `"${bodyText}"`, badge: 'STAGED', active: true },
        { title: 'Send Button Intercepted', sub: 'External Social Firewall requires owner approval', badge: 'LOCKED' },
      ],
      firewallPaused: true,
      firewallBanner: `Send WhatsApp message to ${contact}`,
    });
    this.omni.pushFeed(this.nowStamp(), 'WhatsApp', `Staged message to ${contact}. Frozen by External Social Firewall.`, 'warn');
    this.omni.upsertBackgroundTask({
      id: 'bg-social',
      app: 'WhatsApp',
      label: `WhatsApp • Approval for ${contact}`,
      status: 'paused',
    });
    this.callbacks.onOmniChanged?.(true);

    this.executeVerifiedTool('social_dispatch', { app: 'WhatsApp', recipient: contact, message: bodyText });
    this.updateWorkflowNode('executor', 'approval', `Frozen before sending WhatsApp message to ${contact}.`, 'gate: social_firewall', 14);
    this.pushStream('SOCIAL FIREWALL', 'alert', `Frozen: Send WhatsApp message to ${contact}: "${bodyText}"`);
    this.callbacks.onSpeech(`Security pause, ${this.ownerName}. Ready to send a WhatsApp message to ${contact}. Approve or reject?`);

    this.requestApproval({
      id: `appr-wa-${Date.now()}`,
      title: `Send WhatsApp Message to ${contact}?`,
      description: `To: ${contact} (WhatsApp via Android ADB) • Message: "${bodyText}"`,
      permission: 'browser',
      permissionLabel: 'EXTERNAL SOCIAL FIREWALL',
      riskLevel: 'critical',
      riskAction: 'SEND',
      firewallCategory: 'social',
      merchantOrApp: 'WhatsApp (Android ADB)',
      actionSummary: `Send WhatsApp message to ${contact}: "${bodyText}"`,
      useFirewallModal: true,
      approveLabel: 'APPROVE & SEND',
      denyLabel: 'REJECT MESSAGE',
      onApprove: () => {
        this.omni.setMirrorScene({
          app: 'WhatsApp',
          device: 'ANDROID ADB',
          urlOrWindow: `adb://whatsapp/chat/${encodeURIComponent(contact.toLowerCase())}`,
          headline: `Sent to ${contact} ✓✓`,
          stepTrail: ['Connecting Android ADB', `Opening Chat: ${contact}`, 'Drafting Message', 'Message Delivered ✓✓'],
          activeStepIndex: 3,
          actionStatus: 'completed',
          targetX: 0.5,
          targetY: 0.5,
          clicking: false,
          highlightBox: { x: 0.08, y: 0.3, w: 0.84, h: 0.24, label: 'DELIVERED ✓✓', color: '#10b981' },
          cards: [
            { title: `To: ${contact}`, sub: `"${bodyText}"`, badge: 'SENT ✓✓', active: true },
          ],
          firewallPaused: false,
          firewallBanner: null,
        });
        this.omni.pushFeed(this.nowStamp(), 'WhatsApp', `Owner approved -> Sent message to ${contact}.`, 'ok');
        this.omni.upsertBackgroundTask({
          id: 'bg-social',
          app: 'WhatsApp',
          label: `WhatsApp • Sent to ${contact}`,
          status: 'done',
        });
        this.callbacks.onOmniChanged?.(false);
        this.updateWorkflowNode('executor', 'complete', `WhatsApp message dispatched to ${contact}.`, 'status: DELIVERED', 15);
        this.updateWorkflowNode('output', 'complete', 'Outbound message audited.', 'audit: ok', 6);
        this.callbacks.onPipelineChange(null, ['planner', 'browser', 'executor', 'memory']);
        this.completeTask(`WhatsApp message sent to ${contact}, ${this.ownerName}.`);
      },
      onDeny: () => {
        this.omni.mirror.firewallPaused = false;
        this.omni.mirror.actionStatus = 'idle';
        this.omni.mirror.firewallBanner = null;
        this.omni.pushFeed(this.nowStamp(), 'WhatsApp', `Owner rejected WhatsApp message to ${contact}.`, 'warn');
        this.callbacks.onOmniChanged?.(false);
        this.updateWorkflowNode('executor', 'blocked', `Owner rejected WhatsApp message to ${contact}.`, 'status: DISCARDED', 0);
        this.pushStream('SOCIAL FIREWALL', 'alert', `WhatsApp message to ${contact} discarded.`);
        this.callbacks.onSpeech(`Understood, ${this.ownerName}. WhatsApp message cancelled.`);
        this.setState('idle');
        this.activeTask = null;
      },
    });
  }

  public runInstagramWorkflow(rawCommand: string): void {
    this.clearQueue();
    const lower = rawCommand.toLowerCase();
    const isOutbound = /\b(post|publish|dm|send|message|comment|share)\b/i.test(lower);
    this.systemBridge.setPhoneAppRunning('instagram', true);
    this.callbacks.onSystemChanged?.('phone', false);

    if (!isOutbound) {
      this.omni.setMirrorScene({
        app: 'Instagram',
        device: 'ANDROID ADB',
        urlOrWindow: 'instagram.com/feed',
        headline: 'Instagram — Live Feed (Read-Only)',
        stepTrail: ['Opening Instagram', 'Authenticated Session Ready', 'Browsing Feed'],
        activeStepIndex: 2,
        actionStatus: 'completed',
        targetX: 0.5,
        targetY: 0.45,
        clicking: false,
        highlightBox: { x: 0.08, y: 0.28, w: 0.84, h: 0.26, label: 'INSTAGRAM READ-ONLY', color: '#ec4899' },
        cards: [
          { title: 'Home Feed & Stories', sub: '3 new design & AI reels queued', badge: 'LIVE', active: true },
          { title: 'Direct Messages', sub: 'Public posting & DMs protected by Firewall', badge: 'GUARDED' },
        ],
        firewallPaused: false,
        firewallBanner: null,
      });
      this.omni.pushFeed(this.nowStamp(), 'Instagram', 'Opened Instagram feed (read-only).', 'ok');
      this.callbacks.onOmniChanged?.(true);
      this.completeTask(`Instagram is open in read-only mode on your Live Mirror, ${this.ownerName}.`);
      return;
    }

    const isDm = /\b(dm|message|send)\b/i.test(lower);
    const actionLabel = isDm ? 'Send Instagram DM' : 'Publish Public Instagram Post';
    const previewContent = rawCommand
      .replace(/\b(knull|please|post|publish|dm|send|on|to|instagram|insta)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Shipping Knull Spatial Core live demo!';

    this.activeTask = actionLabel;
    this.setState('reasoning');
    this.callbacks.onCalculationBurst();
    this.callbacks.onSound('reason');
    this.callbacks.onPipelineChange('executor', ['planner']);

    this.omni.setMirrorScene({
      app: 'Instagram',
      device: 'ANDROID ADB',
      urlOrWindow: isDm ? 'instagram.com/direct/inbox' : 'instagram.com/create/details',
      headline: actionLabel,
      stepTrail: ['Opening Instagram', 'Composing Content', 'Paused at Social Firewall'],
      activeStepIndex: 2,
      actionStatus: 'paused_firewall',
      targetX: 0.78,
      targetY: 0.72,
      clicking: true,
      highlightBox: { x: 0.08, y: 0.58, w: 0.84, h: 0.24, label: `${isDm ? 'SEND DM' : 'PUBLISH POST'} [FROZEN]`, color: '#ec4899' },
      cards: [
        { title: actionLabel, sub: `"${previewContent}"`, badge: 'STAGED', active: true },
        { title: 'External Social Firewall', sub: 'Public posts & DMs require explicit owner approval', badge: 'LOCKED' },
      ],
      firewallPaused: true,
      firewallBanner: `${actionLabel} — Approval Required`,
    });
    this.omni.pushFeed(this.nowStamp(), 'Instagram', `Firewall paused "${actionLabel}".`, 'warn');
    this.callbacks.onOmniChanged?.(true);

    this.executeVerifiedTool('social_dispatch', { app: 'Instagram', recipient: isDm ? 'DM Contact' : 'Public Feed', message: previewContent });
    this.callbacks.onSpeech(`Security pause, ${this.ownerName}. Ready to ${actionLabel.toLowerCase()}. Please approve or reject.`);

    this.requestApproval({
      id: `appr-ig-${Date.now()}`,
      title: `${actionLabel}?`,
      description: `Instagram (${isDm ? 'Direct Message' : 'Public Post'}) • Content: "${previewContent}"`,
      permission: 'browser',
      permissionLabel: 'EXTERNAL SOCIAL FIREWALL',
      riskLevel: 'critical',
      riskAction: 'SEND',
      firewallCategory: 'social',
      merchantOrApp: 'Instagram',
      actionSummary: `${actionLabel}: "${previewContent}"`,
      useFirewallModal: true,
      approveLabel: isDm ? 'APPROVE & SEND DM' : 'APPROVE & PUBLISH',
      denyLabel: 'REJECT ACTION',
      onApprove: () => {
        this.omni.mirror.firewallPaused = false;
        this.omni.mirror.actionStatus = 'completed';
        this.omni.mirror.firewallBanner = null;
        this.omni.pushFeed(this.nowStamp(), 'Instagram', `Owner approved -> ${actionLabel} completed.`, 'ok');
        this.callbacks.onOmniChanged?.(false);
        this.completeTask(`${actionLabel} completed on Instagram, ${this.ownerName}.`);
      },
      onDeny: () => {
        this.omni.mirror.firewallPaused = false;
        this.omni.mirror.actionStatus = 'idle';
        this.omni.mirror.firewallBanner = null;
        this.omni.pushFeed(this.nowStamp(), 'Instagram', `Owner rejected ${actionLabel}.`, 'warn');
        this.callbacks.onOmniChanged?.(false);
        this.callbacks.onSpeech(`Understood, ${this.ownerName}. Instagram action cancelled.`);
        this.setState('idle');
        this.activeTask = null;
      },
    });
  }

  public requestClearAppDataGuard(appName: string): void {
    this.clearQueue();
    const cleanApp = appName.charAt(0).toUpperCase() + appName.slice(1);
    this.activeTask = `Destructive Guard: Clear ${cleanApp} Data`;
    this.omni.setMirrorScene({
      app: 'Phone',
      device: 'ANDROID ADB',
      urlOrWindow: `adb://settings/apps/${cleanApp.toLowerCase()}/storage`,
      headline: `Clear App Data — ${cleanApp}`,
      stepTrail: ['Inspecting App Storage', `Target: ${cleanApp}`, 'Frozen at Destructive Firewall'],
      activeStepIndex: 2,
      actionStatus: 'paused_firewall',
      targetX: 0.72,
      targetY: 0.68,
      clicking: true,
      highlightBox: { x: 0.08, y: 0.54, w: 0.84, h: 0.24, label: 'CLEAR STORAGE [FROZEN]', color: '#f43f5e' },
      cards: [
        { title: `${cleanApp} Storage`, sub: 'Local sessions, cache & offline data (312 MB)', badge: 'DESTRUCTIVE', active: true },
        { title: 'Security Firewall Active', sub: 'Clearing app data logs out authenticated sessions', badge: 'LOCKED' },
      ],
      firewallPaused: true,
      firewallBanner: `Clear all app data for ${cleanApp}`,
    });
    this.omni.pushFeed(this.nowStamp(), 'Phone', `Firewall intercepted Clear App Data for ${cleanApp}.`, 'warn');
    this.callbacks.onOmniChanged?.(true);

    this.callbacks.onSpeech(`Warning, ${this.ownerName}. Clearing app data for ${cleanApp} is destructive. Approve or reject?`);
    this.requestApproval({
      id: `appr-appdata-${Date.now()}`,
      title: `Clear All App Data for ${cleanApp}?`,
      description: `DESTRUCTIVE (DELETE): Permanently clears cached sessions, tokens, and local storage for ${cleanApp}.`,
      permission: 'fileSystem',
      permissionLabel: 'DESTRUCTIVE ACTION FIREWALL',
      riskLevel: 'critical',
      riskAction: 'DELETE',
      firewallCategory: 'destructive',
      merchantOrApp: `${cleanApp} (ADB Storage)`,
      actionSummary: `Clear all local app data and sessions for ${cleanApp}`,
      useFirewallModal: true,
      approveLabel: 'APPROVE CLEAR DATA',
      denyLabel: 'REJECT & KEEP',
      onApprove: () => {
        this.omni.mirror.firewallPaused = false;
        this.omni.mirror.actionStatus = 'completed';
        this.omni.mirror.firewallBanner = null;
        this.omni.pushFeed(this.nowStamp(), 'Phone', `Owner approved -> Cleared ${cleanApp} data.`, 'ok');
        this.callbacks.onOmniChanged?.(false);
        this.completeTask(`${cleanApp} app data cleared cleanly, ${this.ownerName}.`);
      },
      onDeny: () => {
        this.omni.mirror.firewallPaused = false;
        this.omni.mirror.actionStatus = 'idle';
        this.omni.mirror.firewallBanner = null;
        this.omni.pushFeed(this.nowStamp(), 'Phone', `Owner rejected clearing ${cleanApp} data.`, 'warn');
        this.callbacks.onOmniChanged?.(false);
        this.callbacks.onSpeech(`Understood, ${this.ownerName}. ${cleanApp} app data kept intact.`);
        this.setState('idle');
        this.activeTask = null;
      },
    });
  }

  public replyToPhoneNotification(notifId: string, replyText = 'On my way — see you at 8!'): void {
    const updated = this.systemBridge.replyToPhoneNotification(notifId, replyText);
    if (!updated) return;
    this.callbacks.onSystemChanged?.('phone', false);
    this.callbacks.onSound('complete');
    this.pushStream('PHONE BRIDGE', 'success', `Replied to ${updated.sender} (${updated.app}): "${replyText}"`);
    this.callbacks.onSpeech(`Sent quick reply to ${updated.sender} on your phone, ${this.ownerName}.`);
  }

  public payPhoneNotificationBill(notifId: string): void {
    const target = this.systemBridge.phone.notifications.find((n) => n.id === notifId);
    if (!target || !target.paymentAmountInr) return;
    this.requestPaymentGuard({
      title: `Pay ${target.app} Bill (₹${target.paymentAmountInr})?`,
      merchant: target.app,
      item: target.text,
      amountInr: target.paymentAmountInr,
      onAuthorized: () => {
        this.systemBridge.markNotificationPaid(notifId);
        this.callbacks.onSystemChanged?.('phone', false);
      },
    });
  }

  public triggerProactiveAlert(): void {
    this.proactiveCount += 1;
    this.proactiveCountdown = 55;

    const isFileDeleteAlert = this.proactiveCount % 2 === 1;
    if (isFileDeleteAlert) {
      this.requestFileDeletion(undefined, true);
      return;
    }

    this.requestPaymentGuard({
      title: 'Authorize Pending Payment (₹349)?',
      merchant: 'Cloud Workspace Backup',
      item: 'Monthly Auto-Renewal (Simulated Currency)',
      amountInr: 349,
    });
  }

  public runMemoryRecallWorkflow(queryText: string): void {
    this.clearQueue();
    this.activeTask = 'Searching Long-Term Memory';
    this.setState('reasoning');
    this.callbacks.onSound('reason');
    this.callbacks.onPipelineChange('memory', ['planner']);

    const entries = this.memory.getLongTermEntries();
    const stmCount = this.memory.getShortTermTurns().length;
    const summary = this.memory.getShortTermSummary();

    this.beginWorkflowGraph('Dual-Memory Recall', 'qa', `ltm: ${entries.length} | stm: ${stmCount}`, false);
    this.updateWorkflowNode('planner', 'complete', 'Queried persistent Long-Term JSON Memory & Short-Term Context.', `entries: ${entries.length}`, 9);
    this.updateWorkflowNode('subagent', 'complete', 'Ranked entries by semantic keyword hits.', `stm_turns: ${stmCount}`, 11);
    this.updateWorkflowNode('executor', 'complete', 'Compiled clean English memory digest.', 'risk: SAFE/READ', 8);
    this.updateWorkflowNode('output', 'complete', 'Delivered verified memory recall to HUD.', 'status: VERIFIED', 6);

    const lines =
      entries.length > 0
        ? entries.slice(0, 8).map((e, i) => `${i + 1}. [${e.category.toUpperCase()}] ${e.content}`).join('\n')
        : 'Long-Term Memory is currently empty. Say "Remember that..." or share a preference to store facts permanently.';
    const fullAnswer = `Persistent Long-Term Memory (${entries.length} entries) • Short-Term Context (${stmCount} turns):\n\n${lines}${
      summary ? `\n\nCompressed Session Summary: ${summary}` : ''
    }`;

    this.reliability.setPhase('verifying', `Verified ${entries.length} memory entries`, 'safe');
    this.callbacks.onPipelineChange(null, ['planner', 'memory']);
    this.callbacks.onQaAnswer(queryText, fullAnswer, 'Dual-Memory Recall', 'allowed', 'local');
    this.completeTask(`I currently have ${entries.length} permanent Long-Term Memory entries stored, ${this.ownerName}.`);
  }

  public requestClearMemoryGuard(): void {
    this.clearQueue();
    this.activeTask = 'Critical Guard: Clear Long-Term Memory';
    this.beginWorkflowGraph('Critical Guard: Clear Memory', 'proactive', 'action: DELETE | target: long_term_memory', false);
    this.updateWorkflowNode('planner', 'complete', 'Classified action as CRITICAL (DELETE).', 'risk: CRITICAL', 8);
    this.updateWorkflowNode('executor', 'approval', 'Paused memory wipe — awaiting Human-in-the-Loop approval.', 'gate: critical_guard', 10);

    this.omni.setMirrorScene({
      app: 'PC',
      device: 'PC',
      urlOrWindow: 'knull://memory-vault/clear-all',
      headline: 'Clear Encrypted Memory Vault',
      stepTrail: ['Inspecting Memory Vault', 'Frozen at Destructive Firewall'],
      activeStepIndex: 1,
      actionStatus: 'paused_firewall',
      targetX: 0.72,
      targetY: 0.65,
      clicking: true,
      highlightBox: { x: 0.08, y: 0.45, w: 0.84, h: 0.28, label: 'WIPE MEMORY [FROZEN]', color: '#f43f5e' },
      cards: [
        { title: 'Persistent Long-Term Memory', sub: `${this.memory.getLongTermEntries().length} saved entries will be erased`, badge: 'CRITICAL', active: true },
      ],
      firewallPaused: true,
      firewallBanner: 'Clear all persistent Long-Term Memory',
    });
    this.callbacks.onOmniChanged?.(false);

    this.callbacks.onSpeech(`Warning, ${this.ownerName}. Clearing Long-Term Memory is a critical delete action. Confirm to proceed.`);
    this.requestApproval({
      id: `appr-memclear-${Date.now()}`,
      title: 'Clear All Persistent Long-Term Memory?',
      description: 'CRITICAL (DELETE): Permanently erases all saved preferences, facts, workflows, and past mistake resolutions from localStorage.',
      permission: 'fileSystem',
      permissionLabel: 'DESTRUCTIVE ACTION FIREWALL',
      riskLevel: 'critical',
      riskAction: 'DELETE',
      firewallCategory: 'destructive',
      merchantOrApp: 'Local Memory Vault',
      actionSummary: 'Permanently erase all saved preferences & facts from Memory Vault',
      useFirewallModal: true,
      approveLabel: 'APPROVE WIPE',
      denyLabel: 'REJECT & KEEP',
      onApprove: () => {
        this.memory.clearAllMemory();
        this.callbacks.onMemoryChanged?.();
        this.omni.mirror.firewallPaused = false;
        this.omni.mirror.actionStatus = 'completed';
        this.omni.mirror.firewallBanner = null;
        this.callbacks.onOmniChanged?.(false);
        this.updateWorkflowNode('executor', 'complete', 'Long-Term Memory cleared after owner confirmation.', 'status: WIPED', 10);
        this.updateWorkflowNode('output', 'complete', 'Memory store reset cleanly.', 'entries: 0', 6);
        this.pushStream('MEMORY GUARD', 'success', 'Owner approved -> Persistent Long-Term Memory cleared.');
        this.completeTask(`Long-Term Memory has been cleared, ${this.ownerName}.`);
      },
      onDeny: () => {
        this.omni.mirror.firewallPaused = false;
        this.omni.mirror.actionStatus = 'idle';
        this.omni.mirror.firewallBanner = null;
        this.callbacks.onOmniChanged?.(false);
        this.updateWorkflowNode('executor', 'blocked', 'Owner kept Long-Term Memory intact.', 'status: PROTECTED', 0);
        this.pushStream('SAFETY GATE', 'alert', 'Memory wipe cancelled by owner.');
        this.callbacks.onSpeech(`Understood, ${this.ownerName}. Your Long-Term Memory remains intact.`);
        this.setState('idle');
        this.reliability.resetToIdle();
        this.activeTask = null;
      },
    });
  }

  public runLoopBreakerDemo(): void {
    this.clearQueue();
    this.activeTask = 'Anti-Looping Reliability Check';
    this.setState('reasoning');
    this.callbacks.onCalculationBurst();
    this.callbacks.onSound('reason');
    this.callbacks.onPipelineChange('planner', []);
    this.tokensPerSec = 142;

    this.beginWorkflowGraph('Plan -> Execute -> Verify (Loop Guard)', 'diagnostic', 'guard: step_counter + loop_breaker', true);
    this.updateWorkflowNode('planner', 'running', 'Planning tool sequence with Step-Counter & Loop Breaker armed.', 'max_steps: 6 | retry_cap: 2', 11);
    this.pushStream('RELIABILITY', 'thought', 'Plan: Run api_call probe -> validate output -> verify fallback if endpoint fails twice.');

    this.schedule(0.45, () => {
      this.updateWorkflowNode('planner', 'complete', 'Plan locked. Executing primary api_call probe (Attempt 1).', 'tool: api_call [SAFE]', 12);
      const attempt1 = this.executeVerifiedTool('api_call', { endpoint: 'mcp://edge/primary', attempt: 1, forceFail: true });
      this.pushStream('TOOL [api_call]', 'alert', `Step 1 failed validation: ${attempt1.reason ?? 'HTTP 503'}. Retrying with alternate endpoint...`);
      this.updateWorkflowNode('subagent', 'running', 'Attempt 1 failed (503). Retrying once with alternate parameters...', 'failures: 1/2', 19);
      this.callbacks.onPipelineChange('executor', ['planner']);
    });

    this.schedule(1.05, () => {
      const attempt2 = this.executeVerifiedTool('api_call', { endpoint: 'mcp://edge/secondary', attempt: 2, forceFail: true });
      this.updateWorkflowNode(
        'subagent',
        'blocked',
        'Loop Breaker halted after 2 consecutive failures — zero infinite retries.',
        'breaker: TRIPPED | switching fallback',
        18
      );
      this.pushStream(
        'LOOP BREAKER',
        'alert',
        `Halted "${attempt2.reason ?? 'api_call'}" after 2 failures. Analyzing error and switching to verified local cache.`
      );
      this.callbacks.onSound('approval');
    });

    this.schedule(1.65, () => {
      const fallback = this.executeVerifiedTool('file_read', { path: '~/Workspace/cache/telemetry_snapshot.json' });
      const report = [
        'Anti-Looping Engine Verification Report:',
        '1. Plan: Dispatched modular `api_call` [SAFE/READ] with Step-Counter (max 6) and 2-failure Loop Breaker.',
        '2. Execute & Detect: `api_call` failed twice (HTTP 503). Loop Breaker automatically halted retries instead of looping.',
        '3. Analyze & Recover: Switched to alternative modular tool `file_read` (verified OK) and saved this mistake/fix to Long-Term Memory.',
        `4. Verified Result: ${fallback.result?.summary ?? 'Fallback verified cleanly.'}`,
      ].join('\n');

      this.updateWorkflowNode('executor', 'complete', 'Pivoted to alternative tool [file_read] and validated output.', 'fallback: VERIFIED', 14);
      this.updateWorkflowNode('output', 'complete', 'Mistake + resolution archived to Long-Term Memory.', 'loop_breaker: PASSED', 9);
      this.callbacks.onPipelineChange(null, ['planner', 'executor', 'memory']);
      this.callbacks.onQaAnswer('Test Loop Breaker', report, 'Reliability & Loop Breaker', 'allowed', 'local');
      this.completeTask(`Loop Breaker test passed, ${this.ownerName}. I halted after two failures, switched to a verified fallback, and logged the fix in Long-Term Memory.`);
    });
  }

  private requestApproval(action: PendingApprovalAction): void {
    const taggedAction: PendingApprovalAction = {
      ...action,
      riskLevel: action.riskLevel ?? 'critical',
      riskAction: action.riskAction ?? 'EXECUTE',
    };
    this.pendingApproval = taggedAction;
    this.setState('approval');
    this.reliability.setPhase('approval', `Awaiting Critical Approval (${taggedAction.riskAction})...`, 'critical');
    this.callbacks.onSound('approval');
    this.callbacks.onApprovalChange(taggedAction);
  }

  public resolveApproval(approved: boolean): boolean {
    if (!this.pendingApproval) return false;
    const action = this.pendingApproval;
    this.pendingApproval = null;
    this.callbacks.onApprovalChange(null);
    if (approved) {
      this.reliability.setPhase('executing', `Executing approved action: ${action.title.slice(0, 32)}...`, 'critical');
      action.onApprove();
    } else {
      this.reliability.resetToIdle();
      action.onDeny();
    }
    return true;
  }

  private completeTask(spokenSummary: string): void {
    this.score += 1;
    this.activeTask = null;
    this.tokensPerSec = 0;
    this.latencyMs = 14 + Math.floor(Math.random() * 6);
    this.setState('complete');
    this.reliability.complete('Verified & locked in');
    this.memory.addShortTermTurn('assistant', spokenSummary);
    this.callbacks.onScoreIncrement();
    this.callbacks.onSound(this.lastCommandWasVoice ? 'voiceConfirm' : 'complete');
    this.lastCommandWasVoice = false;
    this.callbacks.onSpeech(spokenSummary);
    this.pushStream('KNULL', 'success', spokenSummary);
    this.idleResetTimer = 2.6;
  }

  public step(dt: number, isPlaying: boolean): void {
    if (!isPlaying) return;
    this.simTime += dt;
    this.omni.step(dt);

    for (let i = this.queue.length - 1; i >= 0; i--) {
      this.queue[i].delayRemaining -= dt;
      if (this.queue[i].delayRemaining <= 0) {
        const step = this.queue.splice(i, 1)[0];
        step.run();
      }
    }

    if (this.idleResetTimer > 0) {
      this.idleResetTimer -= dt;
      if (this.idleResetTimer <= 0 && (this.coreState === 'complete' || this.coreState === 'listening')) {
        this.setState('idle');
        this.reliability.resetToIdle();
      }
    }

    if (this.coreState === 'idle' && !this.pendingApproval && this.queue.length === 0) {
      this.proactiveCountdown -= dt;
      if (this.proactiveCountdown <= 0) {
        this.triggerProactiveAlert();
      }
    }
  }
}
