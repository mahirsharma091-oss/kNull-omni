export type CoreState = 'idle' | 'listening' | 'reasoning' | 'complete' | 'approval';

export type PermissionKey = 'fileSystem' | 'terminal' | 'browser' | 'calendarEmail';

export interface PermissionSettings {
  fileSystem: boolean;
  terminal: boolean;
  browser: boolean;
  calendarEmail: boolean;
  requireApproval: boolean;
}

export type PipelineNode = 'planner' | 'browser' | 'executor' | 'memory';

export type WorkflowNodeId = 'trigger' | 'planner' | 'subagent' | 'executor' | 'output';

export type WorkflowNodeStatus = 'idle' | 'running' | 'approval' | 'complete' | 'blocked';

export interface WorkflowNodeData {
  id: WorkflowNodeId;
  label: string;
  shortLabel: string;
  role: string;
  status: WorkflowNodeStatus;
  taskDetail: string;
  payload: string;
  latencyMs: number;
  permission?: PermissionKey;
}

export interface WorkflowEdge {
  from: WorkflowNodeId;
  to: WorkflowNodeId;
  label: string;
}

export interface WorkflowGraphState {
  workflowId: string;
  title: string;
  category: 'blueprint' | 'high-script' | 'diagnostic' | 'proactive' | 'qa' | 'general' | 'standby';
  updatedAt: string;
  nodes: Record<WorkflowNodeId, WorkflowNodeData>;
  edges: WorkflowEdge[];
  activeNodeId: WorkflowNodeId | null;
}

export interface StreamEntry {
  id: string;
  timestamp: string;
  tag: string;
  kind: 'thought' | 'tool' | 'voice' | 'success' | 'alert';
  text: string;
}

export interface BlueprintData {
  subject: string;
  codeName: string;
  seed: number;
  category: 'drone' | 'reactor' | 'vehicle' | 'architecture' | 'cybernetics';
  specs: Array<{ label: string; value: string }>;
  subsystems: string[];
  layerMode: 'all' | 'structure' | 'power';
}

export interface CodeBlockSnippet {
  language: string;
  code: string;
}

export type AiProviderId = 'anthropic' | 'openai' | 'gemini' | 'custom';

export type AiSourceId = AiProviderId | 'local';

export type ClaudeModelId = string;

export interface AiSettingsConfig {
  provider: AiProviderId;
  apiKey: string;
  model: string;
  baseUrl: string;
  enabled: boolean;
  smartRouting?: boolean;
}

export type HandGestureKind = 'none' | 'move' | 'pinch' | 'open_palm' | 'peace';

export interface QaArtifactBody {
  question: string;
  answer: string;
  topic: string;
  permissionUsed: PermissionKey | 'none';
  gatedStatus: 'allowed' | 'approved' | 'blocked';
  confidence: number;
  source?: AiSourceId | 'claude';
  providerLabel?: string;
  modelUsed?: string;
  codeBlocks?: CodeBlockSnippet[];
}

export interface ProjectArtifactBody {
  projectName: string;
  summary: string;
  ownerName: string;
  workflowSnapshot: WorkflowGraphState;
  permissionsSnapshot: PermissionSettings;
  tasksCompleted: number;
  savedAt: string;
}

export type ArtifactKind = 'blueprint' | 'answer' | 'project' | 'code' | 'chart' | 'alert';

export type ArtifactFilter = 'all' | 'blueprint' | 'code' | 'answer' | 'project';

export type RightPanelView = 'graph' | 'mirror' | 'artifacts' | 'comms' | 'system' | 'terminal';

export type OrderPlatform = 'Zomato' | 'Blinkit';

export type MediaAppId = 'Spotify' | 'YouTube' | 'None';

export type MirrorAppId =
  | 'MakeMyTrip'
  | 'Zomato'
  | 'Blinkit'
  | 'Spotify'
  | 'YouTube'
  | 'Instagram'
  | 'WhatsApp'
  | 'PC'
  | 'Phone'
  | 'Standby';

export type FirewallCategory = 'financial' | 'destructive' | 'social' | 'system';

export interface MediaPlayerState {
  app: MediaAppId;
  playing: boolean;
  title: string;
  artistOrChannel: string;
  progressSec: number;
  durationSec: number;
  volume: number;
}

export interface ActiveAppTask {
  id: string;
  app: MirrorAppId;
  label: string;
  status: 'running' | 'paused' | 'done';
}

export interface MirrorCardItem {
  title: string;
  sub: string;
  badge?: string;
  active?: boolean;
}

export interface MirrorActionFeedItem {
  id: string;
  time: string;
  app: MirrorAppId;
  text: string;
  level: 'info' | 'ok' | 'warn';
}

export interface ScreenMirrorState {
  app: MirrorAppId;
  device: 'BROWSER' | 'PC' | 'ANDROID ADB';
  urlOrWindow: string;
  headline: string;
  stepTrail: string[];
  activeStepIndex: number;
  actionStatus: 'idle' | 'navigating' | 'clicking' | 'typing' | 'playing' | 'paused_firewall' | 'completed';
  cursor: {
    x: number;
    y: number;
    targetX: number;
    targetY: number;
    clicking: boolean;
  };
  highlightBox: {
    x: number;
    y: number;
    w: number;
    h: number;
    label: string;
    color: string;
  } | null;
  cards: MirrorCardItem[];
  actionFeed: MirrorActionFeedItem[];
  firewallPaused: boolean;
  firewallBanner: string | null;
}

export interface OrderFlowState {
  platform: OrderPlatform;
  stage: 'awaiting_item' | 'awaiting_payment';
  item?: string;
  priceInr?: number;
  etaMin?: number;
}

export interface DeviceAppItem {
  id: string;
  name: string;
  running: boolean;
  statusText: string;
}

export interface LaptopFileItem {
  id: string;
  name: string;
  path: string;
  size: string;
}

export interface LaptopState {
  wifi: boolean;
  bluetooth: boolean;
  dnd: boolean;
  volume: number;
  brightness: number;
  apps: DeviceAppItem[];
  files: LaptopFileItem[];
}

export interface PhoneNotificationItem {
  id: string;
  app: string;
  sender: string;
  text: string;
  time: string;
  replied?: boolean;
  replyText?: string;
  paymentAmountInr?: number;
}

export interface PhoneState {
  hotspot: boolean;
  silent: boolean;
  battery: number;
  signal: string;
  apps: DeviceAppItem[];
  notifications: PhoneNotificationItem[];
}

export interface WorkspaceEmail {
  id: string;
  fromName: string;
  fromEmail: string;
  subject: string;
  preview: string;
  body: string;
  timestamp: string;
  unread: boolean;
  priority: 'high' | 'normal';
  tag: string;
  replied?: boolean;
}

export interface CalendarEvent {
  id: string;
  title: string;
  timeLabel: string;
  durationMin: number;
  location: string;
  attendees: string[];
  notes: string;
  status: 'upcoming' | 'confirmed' | 'tentative';
}

export interface ArtifactItem {
  id: string;
  title: string;
  kind: ArtifactKind;
  subtitle: string;
  createdAt?: string;
  savedManually?: boolean;
  isTemplate?: boolean;
  blueprint?: BlueprintData;
  workflowSnapshot?: WorkflowGraphState;
  qaBody?: QaArtifactBody;
  projectBody?: ProjectArtifactBody;
  code?: string;
  language?: string;
  chartMetrics?: {
    cpu: number[];
    neural: number[];
    latency: number[];
  };
  alertBody?: {
    headline: string;
    detail: string;
    draftPreview: string;
    status: 'pending' | 'approved' | 'denied';
  };
}

export interface PendingApprovalAction {
  id: string;
  title: string;
  description: string;
  permission: PermissionKey;
  permissionLabel: string;
  riskLevel?: ToolRiskLevel;
  riskAction?: 'WRITE' | 'DELETE' | 'SEND' | 'EXECUTE';
  firewallCategory?: FirewallCategory;
  merchantOrApp?: string;
  actionSummary?: string;
  amountInr?: number;
  useFirewallModal?: boolean;
  approveLabel?: string;
  denyLabel?: string;
  artifactId?: string;
  onApprove: () => void;
  onDeny: () => void;
}

export type PersonalityMode = 'protocol' | 'overclocked' | 'analytical';

export interface TerminalLogEntry {
  id: string;
  timestamp: string;
  level: 'sys' | 'ai' | 'warn' | 'ok';
  source: string;
  message: string;
}

export type ReliabilityPhase =
  | 'idle'
  | 'planning'
  | 'memory'
  | 'executing'
  | 'verifying'
  | 'approval'
  | 'recovered'
  | 'complete';

export type ModelRouteTier = 'fast' | 'reasoning';

export type ToolRiskLevel = 'safe' | 'critical';

export type ToolCategory =
  | 'search'
  | 'file'
  | 'api'
  | 'script'
  | 'comms'
  | 'order'
  | 'system'
  | 'media'
  | 'travel'
  | 'social';

export interface ToolSchema {
  id: string;
  name: string;
  category: ToolCategory;
  risk: ToolRiskLevel;
  riskAction: 'READ' | 'WRITE' | 'DELETE' | 'SEND' | 'EXECUTE';
  permission?: PermissionKey;
  params: string[];
  desc: string;
}

export interface ToolExecutionResult {
  ok: boolean;
  summary: string;
  data?: unknown;
  error?: string;
  validated?: boolean;
}

export type MemoryCategory = 'preference' | 'fact' | 'workflow' | 'mistake';

export interface LongTermMemoryEntry {
  id: string;
  category: MemoryCategory;
  content: string;
  tags: string[];
  createdAt: string;
  hits: number;
}

export interface ShortTermTurn {
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

export interface LiveStatusPillState {
  phase: ReliabilityPhase;
  label: string;
  trail: string[];
  stepCount: number;
  maxSteps: number;
  routeTier: ModelRouteTier;
  routeModel: string;
  loopBreakerTripped: boolean;
  riskBadge: 'SAFE' | 'CRITICAL' | null;
}

export interface GameStateSnapshot {
  screen: 'title' | 'playing' | 'gameover';
  score: number;
  lives: number;
  coreState: CoreState;
  personalityMode: PersonalityMode;
  ownerName: string;
  activeTask: string | null;
  pendingApproval: boolean;
  pendingApprovalTitle: string | null;
  pendingApprovalRisk: ToolRiskLevel | null;
  firewallModalOpen: boolean;
  mediaApp: MediaAppId;
  mediaPlaying: boolean;
  mediaTitle: string;
  mirrorApp: MirrorAppId;
  mirrorStatus: ScreenMirrorState['actionStatus'];
  pendingOrderPlatform: OrderPlatform | null;
  pendingOrderStage: 'awaiting_item' | 'awaiting_payment' | null;
  laptopWifi: boolean;
  laptopBluetooth: boolean;
  laptopDnd: boolean;
  laptopVolume: number;
  laptopBrightness: number;
  laptopFilesCount: number;
  phoneHotspot: boolean;
  phoneSilent: boolean;
  micActive: boolean;
  latencyMs: number;
  tokensPerSec: number;
  memoryNodes: number;
  longTermMemoryCount: number;
  shortTermTurnsCount: number;
  reliabilityPhase: ReliabilityPhase;
  reliabilitySteps: number;
  loopBreakerTrips: number;
  activeRouteTier: ModelRouteTier;
  activeRouteModel: string;
  smartRoutingEnabled: boolean;
  registeredToolsCount: number;
  artifactsCount: number;
  vaultCounts: {
    total: number;
    blueprints: number;
    templates: number;
    answers: number;
    projects: number;
  };
  unreadEmails: number;
  calendarEventsCount: number;
  lastQaAnswer: string | null;
  audioMuted: boolean;
  audioVolume: number;
  humActive: boolean;
  permissions: PermissionSettings;
  blueprintView: RightPanelView;
  artifactFilter: ArtifactFilter;
  blueprintExpanded: boolean;
  selectedBlueprintNode: WorkflowNodeId;
  workflowTitle: string;
  workflowStatuses: Record<WorkflowNodeId, WorkflowNodeStatus>;
  micSensitivity: number;
  coreScale: number;
  coreRotation: { x: number; y: number };
  dronePosition: { x: number; y: number; z: number };
  aiConnected: boolean;
  aiProvider: AiProviderId;
  aiModel: string;
  handTrackingActive: boolean;
  handGesture: HandGestureKind;
  terminalLogCount: number;
  player: { x: number; y: number; z: number };
}

export interface GameHandle {
  state: GameStateSnapshot;
  sim(seconds: number): void;
  pause(): void;
  resume(): void;
  submitCommand(cmd: string): void;
  triggerProactiveAlert(): void;
  approvePending(): boolean;
  rejectPending(): boolean;
  toggleMediaPlay(): boolean;
  nextMediaTrack(): void;
  selectBlueprintNode(id: WorkflowNodeId): void;
  resetBlueprint(): void;
  exportBlueprint(): string;
  toggleBlueprintExpand(force?: boolean): boolean;
  setBlueprintView(view: RightPanelView): void;
  setPersonalityMode(mode: PersonalityMode): void;
  saveCurrentProject(name?: string): ArtifactItem;
  loadArtifact(id: string): boolean;
  setMicSensitivity(value: number): number;
  setCoreScale(scale: number): number;
  setCoreRotation(rotX: number, rotY: number): void;
  resetCoreTransform(): void;
  getLongTermMemories(): LongTermMemoryEntry[];
  clearLongTermMemory(): void;
}

declare global {
  interface Window {
    game?: GameHandle;
  }
}

