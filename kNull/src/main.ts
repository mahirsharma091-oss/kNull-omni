import * as THREE from 'three';
import { loadState, registerAutoSave, saveState } from '@pillowfort/web-kit/platform';
import { CoreScene } from './coreScene';
import { AudioEngine } from './audioEngine';
import { VoiceEngine } from './voiceEngine';
import { KnullAgent } from './knullAgent';
import { HandGestureTracker } from './handTracker';
import { createHighlightedCodeBlock } from './codeHighlight';
import { renderBlueprintCanvas, renderTelemetryChart } from './blueprintRenderer';
import { AI_PROVIDER_PRESETS } from './aiClient';
import { ORDER_CATALOG } from './systemBridge';
import {
  formatMediaTime,
  getFirewallCategoryMeta,
  renderScreenMirrorCanvas,
} from './omniController';
import {
  hitTestWorkflowNode,
  renderWorkflowBlueprintCanvas,
  serializeWorkflowBlueprint,
} from './workflowBlueprint';
import type {
  AiProviderId,
  AiSourceId,
  ArtifactFilter,
  ArtifactItem,
  CodeBlockSnippet,
  CoreState,
  GameHandle,
  GameStateSnapshot,
  HandGestureKind,
  LiveStatusPillState,
  OrderFlowState,
  PermissionKey,
  PersonalityMode,
  PipelineNode,
  RightPanelView,
  TerminalLogEntry,
  WorkflowNodeId,
  WorkflowNodeStatus,
} from './types';

const VAULT_STORAGE_KEY = 'knull_artifact_vault_v1';

interface PersistedVaultPayload {
  schemaVersion: number;
  artifacts: ArtifactItem[];
}

function mustGet<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el as T;
}

class SpatialCoreApp {
  private coreScene: CoreScene;
  private audio: AudioEngine;
  private voice: VoiceEngine;
  private agent: KnullAgent;
  private handTracker: HandGestureTracker;

  private screen: 'title' | 'playing' = 'title';
  private paused = false;
  private timer = new THREE.Timer();
  private elapsed = 0;
  private activeArtifactId: string | null = null;
  private artifactFilter: ArtifactFilter = 'all';
  private speechHideTimer = 0;

  // Interactive Architectural Blueprint / Vault / Comms / System / Terminal Panel state
  private blueprintView: RightPanelView = 'graph';
  private blueprintExpanded = false;
  private selectedWorkflowNode: WorkflowNodeId = 'planner';
  private hoveredWorkflowNode: WorkflowNodeId | null = null;
  private exportToastTimer = 0;
  private unsubscribeAutoSave: (() => void) | null = null;

  // Simulated Gmail & Calendar (Comms) Panel state
  private commsSubTab: 'inbox' | 'calendar' = 'inbox';
  private selectedEmailId: string | null = null;

  // Laptop & Phone System Control state
  private systemSubTab: 'laptop' | 'phone' = 'laptop';

  // Diagnostic Terminal & Ticker state
  private terminalLogs: TerminalLogEntry[] = [];
  private terminalFilter: 'all' | 'sys' | 'ai' | 'warn' = 'all';
  private terminalMetricsTimer = 0;
  private tickerUpdateTimer = 0;
  private aiEnableDraft = true;
  private aiSmartRouteDraft = true;

  // DOM refs
  private titleOverlay = mustGet<HTMLDivElement>('title-overlay');
  private startBtn = mustGet<HTMLButtonElement>('start-btn');
  private ownerInput = mustGet<HTMLInputElement>('owner-name-input');
  private hudRoot = mustGet<HTMLDivElement>('hud-root');

  private statusDot = mustGet<HTMLSpanElement>('core-status-dot');
  private stateBadge = mustGet<HTMLSpanElement>('core-state-badge');
  private teleLatency = mustGet<HTMLSpanElement>('tele-latency');
  private teleTokens = mustGet<HTMLSpanElement>('tele-tokens');
  private teleNodes = mustGet<HTMLSpanElement>('tele-nodes');
  private teleScore = mustGet<HTMLSpanElement>('tele-score');
  private permCountEl = mustGet<HTMLSpanElement>('perm-count');
  private volBtn = mustGet<HTMLButtonElement>('vol-btn');
  private muteBtn = mustGet<HTMLButtonElement>('mute-btn');

  // Memory Inspector Modal DOM refs
  private memOpenBtn = mustGet<HTMLButtonElement>('mem-open-btn');
  private memCountPill = mustGet<HTMLSpanElement>('mem-count-pill');
  private memModal = mustGet<HTMLDivElement>('mem-modal-backdrop');
  private memCloseBtn = mustGet<HTMLButtonElement>('mem-close-btn');
  private memSummaryBox = mustGet<HTMLDivElement>('mem-summary-box');
  private memAddInput = mustGet<HTMLInputElement>('mem-add-input');
  private memAddBtn = mustGet<HTMLButtonElement>('mem-add-btn');
  private memList = mustGet<HTMLDivElement>('mem-list');
  private memClearBtn = mustGet<HTMLButtonElement>('mem-clear-btn');
  private memToolsCount = mustGet<HTMLSpanElement>('mem-tools-count');

  // Live Thought & Action Status Pill DOM refs
  private statusActionPill = mustGet<HTMLDivElement>('status-action-pill');
  private statusPillTrail = mustGet<HTMLSpanElement>('status-pill-trail');
  private statusPillLabel = mustGet<HTMLSpanElement>('status-pill-label');
  private statusPillStep = mustGet<HTMLSpanElement>('status-pill-step');
  private statusPillRoute = mustGet<HTMLSpanElement>('status-pill-route');
  private statusPillRisk = mustGet<HTMLSpanElement>('status-pill-risk');

  // AI Settings Modal DOM refs
  private aiOpenBtn = mustGet<HTMLButtonElement>('ai-open-btn');
  private aiStatusPill = mustGet<HTMLSpanElement>('ai-status-pill');
  private aiModal = mustGet<HTMLDivElement>('ai-modal-backdrop');
  private aiCloseBtn = mustGet<HTMLButtonElement>('ai-close-btn');
  private aiStatusBanner = mustGet<HTMLDivElement>('ai-status-banner');
  private aiEnableToggle = mustGet<HTMLButtonElement>('ai-enable-toggle');
  private aiSmartRouteToggle = mustGet<HTMLButtonElement>('ai-smart-route-toggle');
  private aiProviderSelect = mustGet<HTMLSelectElement>('ai-provider-select');
  private aiKeyLabel = mustGet<HTMLSpanElement>('ai-key-label');
  private aiKeyInput = mustGet<HTMLInputElement>('ai-key-input');
  private aiKeyToggleVis = mustGet<HTMLButtonElement>('ai-key-toggle-vis');
  private aiModelInput = mustGet<HTMLInputElement>('ai-model-input');
  private aiModelChips = mustGet<HTMLDivElement>('ai-model-chips');
  private aiBaseUrlField = mustGet<HTMLLabelElement>('ai-baseurl-field');
  private aiBaseUrlInput = mustGet<HTMLInputElement>('ai-baseurl-input');
  private aiPrivacyNote = mustGet<HTMLParagraphElement>('ai-privacy-note');
  private aiTestBtn = mustGet<HTMLButtonElement>('ai-test-btn');
  private aiClearHistoryBtn = mustGet<HTMLButtonElement>('ai-clear-history-btn');
  private aiSaveBtn = mustGet<HTMLButtonElement>('ai-save-btn');

  // Telemetry Ticker, Stage Header & Q&A Card refs
  private mainStageHeader = mustGet<HTMLDivElement>('main-stage-header');
  private tickerTrack = mustGet<HTMLDivElement>('telemetry-ticker-track');
  private pipelineChain = mustGet<HTMLDivElement>('pipeline-chain');
  private thoughtStream = mustGet<HTMLDivElement>('thought-stream');
  private speechBanner = mustGet<HTMLDivElement>('knull-speech-banner');

  private qaResponseCard = mustGet<HTMLDivElement>('qa-response-card');
  private qaTopicTag = mustGet<HTMLSpanElement>('qa-topic-tag');
  private qaCardQuestion = mustGet<HTMLDivElement>('qa-card-question');
  private qaCardAnswer = mustGet<HTMLDivElement>('qa-card-answer');
  private qaCodeContainer = mustGet<HTMLDivElement>('qa-code-container');
  private qaConnectAiRow = mustGet<HTMLDivElement>('qa-connect-ai-row');
  private qaConnectAiBtn = mustGet<HTMLButtonElement>('qa-connect-ai-btn');
  private qaOpenVaultBtn = mustGet<HTMLButtonElement>('qa-open-vault-btn');
  private qaCloseBtn = mustGet<HTMLButtonElement>('qa-close-btn');

  // Order Prompt Card refs (Zomato & Blinkit Step 1)
  private orderPromptCard = mustGet<HTMLDivElement>('order-prompt-card');
  private orderPlatformTag = mustGet<HTMLSpanElement>('order-platform-tag');
  private orderPromptTitle = mustGet<HTMLDivElement>('order-prompt-title');
  private orderOptionsGrid = mustGet<HTMLDivElement>('order-options-grid');
  private orderCancelBtn = mustGet<HTMLButtonElement>('order-cancel-btn');

  private approvalPill = mustGet<HTMLDivElement>('approval-pill');
  private approvalPermTag = mustGet<HTMLSpanElement>('approval-perm-tag');
  private approvalTitle = mustGet<HTMLDivElement>('approval-title');
  private approvalDesc = mustGet<HTMLDivElement>('approval-desc');
  private approvalOkBtn = mustGet<HTMLButtonElement>('approval-ok-btn');
  private approvalDenyBtn = mustGet<HTMLButtonElement>('approval-deny-btn');

  private artifactTabs = mustGet<HTMLDivElement>('artifact-tabs');
  private artifactViewport = mustGet<HTMLDivElement>('artifact-viewport');
  private artifactTypeBadge = mustGet<HTMLSpanElement>('artifact-type-badge');
  private vaultCountPill = mustGet<HTMLSpanElement>('vault-count-pill');
  private vaultSaveProjectBtn = mustGet<HTMLButtonElement>('vault-save-project-btn');

  private bpExpandBackdrop = mustGet<HTMLDivElement>('bp-expand-backdrop');
  private bpExpandBtn = mustGet<HTMLButtonElement>('bp-expand-btn');
  private bpViewGraphBtn = mustGet<HTMLButtonElement>('bp-view-graph-btn');
  private bpViewMirrorBtn = mustGet<HTMLButtonElement>('bp-view-mirror-btn');
  private bpViewArtifactsBtn = mustGet<HTMLButtonElement>('bp-view-artifacts-btn');
  private bpViewCommsBtn = mustGet<HTMLButtonElement>('bp-view-comms-btn');
  private bpViewSystemBtn = mustGet<HTMLButtonElement>('bp-view-system-btn');
  private bpViewTerminalBtn = mustGet<HTMLButtonElement>('bp-view-terminal-btn');
  private commsUnreadPill = mustGet<HTMLSpanElement>('comms-unread-pill');
  private workflowBlueprintView = mustGet<HTMLDivElement>('workflow-blueprint-view');
  private mirrorView = mustGet<HTMLDivElement>('mirror-view');
  private artifactsView = mustGet<HTMLDivElement>('artifacts-view');
  private commsView = mustGet<HTMLDivElement>('comms-view');
  private systemView = mustGet<HTMLDivElement>('system-view');
  private terminalView = mustGet<HTMLDivElement>('terminal-view');

  // Active App & Media Widget DOM refs
  private activeMediaWidget = mustGet<HTMLElement>('active-media-widget');
  private mediaAppName = mustGet<HTMLSpanElement>('media-app-name');
  private mediaPlayBtn = mustGet<HTMLButtonElement>('media-play-btn');
  private mediaNextBtn = mustGet<HTMLButtonElement>('media-next-btn');
  private mediaMirrorBtn = mustGet<HTMLButtonElement>('media-mirror-btn');
  private mediaTrackTitle = mustGet<HTMLDivElement>('media-track-title');
  private mediaTrackSub = mustGet<HTMLSpanElement>('media-track-sub');
  private mediaTimeLabel = mustGet<HTMLSpanElement>('media-time-label');
  private mediaProgressFill = mustGet<HTMLDivElement>('media-progress-fill');
  private bgTasksStrip = mustGet<HTMLDivElement>('bg-tasks-strip');

  // Live Screen Mirror DOM refs
  private mirrorCanvas = mustGet<HTMLCanvasElement>('mirror-canvas');
  private mirrorStepsBar = mustGet<HTMLDivElement>('mirror-steps-bar');
  private mirrorDeviceBadge = mustGet<HTMLSpanElement>('mirror-device-badge');
  private mirrorFeedList = mustGet<HTMLDivElement>('mirror-feed-list');

  // High-Priority Security Permission Required Firewall Modal DOM refs
  private firewallModal = mustGet<HTMLDivElement>('firewall-modal-backdrop');
  private firewallBadge = mustGet<HTMLSpanElement>('firewall-badge');
  private firewallPreviewCanvas = mustGet<HTMLCanvasElement>('firewall-preview-canvas');
  private firewallActionTitle = mustGet<HTMLDivElement>('firewall-action-title');
  private firewallActionDesc = mustGet<HTMLDivElement>('firewall-action-desc');
  private firewallMetaApp = mustGet<HTMLSpanElement>('firewall-meta-app');
  private firewallMetaRisk = mustGet<HTMLSpanElement>('firewall-meta-risk');
  private firewallApproveBtn = mustGet<HTMLButtonElement>('firewall-approve-btn');
  private firewallRejectBtn = mustGet<HTMLButtonElement>('firewall-reject-btn');

  // System Control (Laptop & Phone) DOM refs
  private sysTabLaptop = mustGet<HTMLButtonElement>('sys-tab-laptop');
  private sysTabPhone = mustGet<HTMLButtonElement>('sys-tab-phone');
  private sysQuickZomato = mustGet<HTMLButtonElement>('sys-quick-zomato');
  private sysQuickBlinkit = mustGet<HTMLButtonElement>('sys-quick-blinkit');
  private sysContent = mustGet<HTMLDivElement>('sys-content');

  // Comms (Gmail & Calendar) DOM refs
  private commsTabInbox = mustGet<HTMLButtonElement>('comms-tab-inbox');
  private commsTabCalendar = mustGet<HTMLButtonElement>('comms-tab-calendar');
  private commsInboxCount = mustGet<HTMLSpanElement>('comms-inbox-count');
  private commsCalCount = mustGet<HTMLSpanElement>('comms-cal-count');
  private commsBriefBtn = mustGet<HTMLButtonElement>('comms-brief-btn');
  private commsNewMeetingBtn = mustGet<HTMLButtonElement>('comms-new-meeting-btn');
  private commsScheduleForm = mustGet<HTMLDivElement>('comms-schedule-form');
  private commsMeetTitle = mustGet<HTMLInputElement>('comms-meet-title');
  private commsMeetTime = mustGet<HTMLInputElement>('comms-meet-time');
  private commsMeetAttendee = mustGet<HTMLInputElement>('comms-meet-attendee');
  private commsMeetSubmit = mustGet<HTMLButtonElement>('comms-meet-submit');
  private commsList = mustGet<HTMLDivElement>('comms-list');

  private workflowBpCanvas = mustGet<HTMLCanvasElement>('workflow-bp-canvas');
  private bpGenerateBtn = mustGet<HTMLButtonElement>('bp-generate-btn');
  private bpSaveProjectBtn = mustGet<HTMLButtonElement>('bp-save-project-btn');
  private bpExportBtn = mustGet<HTMLButtonElement>('bp-export-btn');
  private bpResetBtn = mustGet<HTMLButtonElement>('bp-reset-btn');
  private bpExportToast = mustGet<HTMLSpanElement>('bp-export-toast');

  // Diagnostic Terminal DOM refs
  private memNeuralVal = mustGet<HTMLSpanElement>('mem-neural-val');
  private memNeuralBar = mustGet<HTMLDivElement>('mem-neural-bar');
  private memVramVal = mustGet<HTMLSpanElement>('mem-vram-val');
  private memVramBar = mustGet<HTMLDivElement>('mem-vram-bar');
  private memCtxVal = mustGet<HTMLSpanElement>('mem-ctx-val');
  private memCtxBar = mustGet<HTMLDivElement>('mem-ctx-bar');
  private memMcpVal = mustGet<HTMLSpanElement>('mem-mcp-val');
  private memMcpBar = mustGet<HTMLDivElement>('mem-mcp-bar');
  private threadHandChip = mustGet<HTMLSpanElement>('thread-hand-chip');
  private termDiagBtn = mustGet<HTMLButtonElement>('term-diag-btn');
  private termClearBtn = mustGet<HTMLButtonElement>('term-clear-btn');
  private termLogFeed = mustGet<HTMLDivElement>('term-log-feed');

  private bpNodeName = mustGet<HTMLSpanElement>('bp-node-name');
  private bpNodeRole = mustGet<HTMLDivElement>('bp-node-role');
  private bpNodeStatus = mustGet<HTMLSpanElement>('bp-node-status');
  private bpNodeDetail = mustGet<HTMLDivElement>('bp-node-detail');
  private bpNodePayload = mustGet<HTMLDivElement>('bp-node-payload');
  private bpNodeLatency = mustGet<HTMLSpanElement>('bp-node-latency');
  private bpNodeApproveBtn = mustGet<HTMLButtonElement>('bp-node-approve-btn');

  private micBtn = mustGet<HTMLButtonElement>('mic-btn');
  private handTrackBtn = mustGet<HTMLButtonElement>('hand-track-btn');
  private handPipWrap = mustGet<HTMLDivElement>('hand-pip-wrap');
  private handPipGesture = mustGet<HTMLSpanElement>('hand-pip-gesture');
  private handPipClose = mustGet<HTMLButtonElement>('hand-pip-close');
  private handPipCanvas = mustGet<HTMLCanvasElement>('hand-pip-canvas');

  private micSensSlider = mustGet<HTMLInputElement>('mic-sens-slider');
  private micSensVal = mustGet<HTMLSpanElement>('mic-sens-val');
  private micLevelFill = mustGet<HTMLDivElement>('mic-level-fill');
  private cmdInput = mustGet<HTMLInputElement>('cmd-input');
  private sendBtn = mustGet<HTMLButtonElement>('send-btn');

  private gesturePill = mustGet<HTMLDivElement>('gesture-pill');
  private coreScaleReadout = mustGet<HTMLSpanElement>('core-scale-readout');
  private coreScaleDownBtn = mustGet<HTMLButtonElement>('core-scale-down');
  private coreScaleSlider = mustGet<HTMLInputElement>('core-scale-slider');
  private coreScaleUpBtn = mustGet<HTMLButtonElement>('core-scale-up');
  private coreRotReadout = mustGet<HTMLSpanElement>('core-rot-readout');
  private coreResetBtn = mustGet<HTMLButtonElement>('core-reset-btn');
  private gestureHintText = mustGet<HTMLSpanElement>('gesture-hint-text');

  private permModal = mustGet<HTMLDivElement>('perm-modal-backdrop');
  private permOpenBtn = mustGet<HTMLButtonElement>('perm-open-btn');
  private permCloseBtn = mustGet<HTMLButtonElement>('perm-close-btn');

  private leftPanel = mustGet<HTMLElement>('left-panel');
  private rightPanel = mustGet<HTMLElement>('right-panel');
  private mobileStreamBtn = mustGet<HTMLButtonElement>('mobile-stream-btn');
  private mobileArtifactBtn = mustGet<HTMLButtonElement>('mobile-artifact-btn');

  private activeBlueprintCanvas: HTMLCanvasElement | null = null;
  private activeChartCanvas: HTMLCanvasElement | null = null;

  constructor() {
    const canvas = mustGet<HTMLCanvasElement>('core-canvas');
    this.coreScene = new CoreScene(canvas);
    this.audio = new AudioEngine();

    this.voice = new VoiceEngine(
      (transcript, isFinal) => {
        this.cmdInput.value = transcript;
        if (isFinal) {
          this.agent.handleCommand(transcript, { fromVoice: true });
          this.cmdInput.value = '';
        }
      },
      (listening, info) => {
        this.micBtn.classList.toggle('listening', listening);
        this.micBtn.textContent = listening ? 'MIC LIVE' : 'MIC OFF';
        if (listening) {
          this.audio.playListenPing();
          if (this.agent.coreState === 'idle') {
            this.coreScene.setCoreState('listening');
          }
        } else if (this.agent.coreState === 'idle') {
          this.coreScene.setCoreState('idle');
        }
        if (info) {
          this.showSpeechBanner(info, 3.6);
        }
      }
    );

    this.handTracker = new HandGestureTracker(this.handPipCanvas, {
      onStatusChange: (active, statusText, isError) => {
        const starting = this.handTracker.isStarting();
        this.handTrackBtn.classList.toggle('active', active || starting);
        this.handTrackBtn.textContent = starting
          ? 'STARTING CAM...'
          : active
            ? 'HAND TRACKING ON'
            : 'HAND TRACKING';
        this.handPipWrap.classList.toggle('visible', active || starting);
        if (starting) {
          this.handPipGesture.textContent = 'CAM: CONNECTING';
        }
        this.threadHandChip.classList.toggle('busy', active || starting);
        this.threadHandChip.innerHTML = `<span class="thread-dot"></span>cv-hand:${active ? 'live' : starting ? 'init' : 'idle'}`;
        if (active) {
          this.gestureHintText.textContent = 'HAND MOVE ROTATE • PINCH SCALE • PALM WAKE';
        } else {
          this.gestureHintText.textContent = window.matchMedia?.('(pointer: coarse)').matches
            ? 'DRAG ROTATE • PINCH SCALE'
            : 'DRAG ROTATE • SCROLL/PINCH SCALE';
        }
        if (isError) {
          this.audio.playErrorChime();
        }
        this.showSpeechBanner(statusText, 4.2);
        this.appendTerminalLog({
          id: `term-hand-${Date.now()}`,
          timestamp: 'LIVE',
          level: isError ? 'warn' : active ? 'ok' : 'sys',
          source: 'CV-HAND',
          message: statusText,
        });
        this.updateTelemetryTicker();
      },
      onRotateDelta: (deltaY, deltaX) => {
        this.coreScene.applyHandRotation(deltaY, deltaX);
      },
      onPinchScale: (targetScale) => {
        this.coreScene.setCoreScale(targetScale);
      },
      onOpenPalmTrigger: () => {
        this.audio.playWakeChime();
        this.agent.wakeKnull();
      },
      onPeaceTrigger: () => {
        this.audio.playPanelToggle(true);
        this.coreScene.resetCoreTransform();
        this.showSpeechBanner('Peace gesture detected — Core orientation reset.', 2.8);
      },
      onGestureChange: (gesture: HandGestureKind) => {
        const labels: Record<HandGestureKind, string> = {
          none: 'HAND: SEARCHING',
          move: 'GESTURE: ROTATE',
          pinch: 'GESTURE: PINCH SCALE',
          open_palm: 'HOLD: OPEN PALM WAKE',
          peace: 'HOLD: PEACE RESET',
        };
        this.handPipGesture.textContent = labels[gesture];
      },
    });

    this.agent = new KnullAgent({
      onStateChange: (state) => this.applyCoreStateUI(state),
      onStatusPillChange: (pill) => this.renderStatusPillUI(pill),
      onMemoryChanged: () => this.renderMemoryModalUI(),
      onOmniChanged: (openMirrorTab) => {
        this.renderOmniWidgetsUI();
        if (openMirrorTab) {
          this.setBlueprintView('mirror', false);
        }
      },
      onStreamAdd: (entry) => this.appendStreamEntry(entry.timestamp, entry.tag, entry.kind, entry.text),
      onTerminalLog: (entry) => this.appendTerminalLog(entry),
      onPipelineChange: (active, completed) => this.updatePipelineUI(active, completed),
      onWorkflowUpdate: (_graph, focusNode, autoShowGraph) => {
        if (focusNode) {
          this.selectedWorkflowNode = focusNode;
        }
        if (autoShowGraph) {
          this.setBlueprintView('graph', false);
        }
        this.renderNodeInspector();
      },
      onCalculationBurst: () => {
        this.coreScene.triggerAmberBurst(1.1);
      },
      onArtifactAdded: (artifact) => {
        this.activeArtifactId = artifact.id;
        this.renderArtifactsUI();
      },
      onVaultChanged: () => {
        this.renderArtifactsUI();
        void this.persistVault();
      },
      onCommsChanged: (focusSubTab, openCommsTab) => {
        if (focusSubTab) {
          this.commsSubTab = focusSubTab;
        }
        this.renderCommsUI();
        if (openCommsTab) {
          this.setBlueprintView('comms', false);
        }
      },
      onSystemChanged: (focusDevice, openSystemTab) => {
        if (focusDevice) {
          this.systemSubTab = focusDevice;
        }
        this.renderSystemControlUI();
        if (openSystemTab) {
          this.setBlueprintView('system', false);
        }
      },
      onOrderPrompt: (flow) => {
        this.renderOrderPromptUI(flow);
      },
      onQaAnswer: (question, answer, topic, gatedStatus, source, codeBlocks, providerLabel) => {
        this.showQaCard(question, answer, topic, gatedStatus, source ?? 'local', codeBlocks, providerLabel);
      },
      onSpeech: (text) => {
        this.showSpeechBanner(text, 5.2);
        this.audio.playVoiceReaction();
        this.voice.speak(text, this.audio.isMuted(), this.agent.personalityMode);
      },
      onApprovalChange: (pending) => {
        if (!pending) {
          this.approvalPill.classList.remove('visible');
          this.firewallModal.classList.remove('open');
        } else if (pending.useFirewallModal) {
          this.approvalPill.classList.remove('visible');
          const catMeta = getFirewallCategoryMeta(pending.firewallCategory ?? 'system');
          this.firewallBadge.textContent = catMeta.badge;
          this.firewallActionTitle.textContent = pending.title;
          this.firewallActionDesc.textContent = pending.description;
          this.firewallMetaApp.textContent = pending.merchantOrApp ?? this.agent.omni.mirror.app;
          this.firewallMetaRisk.textContent = pending.amountInr
            ? `₹${pending.amountInr} • ${pending.riskAction ?? 'WRITE'} FROZEN`
            : `CRITICAL • ${pending.riskAction ?? 'EXECUTE'} FROZEN`;
          this.firewallApproveBtn.textContent = pending.approveLabel ?? 'APPROVE & PROCEED';
          this.firewallRejectBtn.textContent = pending.denyLabel ?? 'REJECT & FREEZE';
          this.firewallModal.classList.add('open');
          renderScreenMirrorCanvas(this.firewallPreviewCanvas, this.agent.omni.mirror, this.elapsed, true);
        } else {
          this.firewallModal.classList.remove('open');
          const riskPrefix = pending.riskLevel === 'critical' ? `CRITICAL (${pending.riskAction ?? 'EXECUTE'}) • ` : '';
          this.approvalPermTag.textContent = `${riskPrefix}${pending.permissionLabel}`;
          this.approvalTitle.textContent = pending.title;
          this.approvalDesc.textContent = pending.description;
          this.approvalOkBtn.textContent = pending.approveLabel ?? 'APPROVE & EXECUTE';
          this.approvalDenyBtn.textContent = pending.denyLabel ?? 'DENY';
          this.approvalPill.classList.add('visible');
        }
        this.renderNodeInspector();
      },
      onScoreIncrement: () => this.updateTelemetryUI(),
      onSound: (sfx) => {
        if (sfx === 'wake') this.audio.playWakeChime();
        else if (sfx === 'listen') this.audio.playListenPing();
        else if (sfx === 'reason') this.audio.playReasoningPulse();
        else if (sfx === 'approval') this.audio.playApprovalAlert();
        else if (sfx === 'complete') this.audio.playCompleteChime();
        else if (sfx === 'blueprint') this.audio.playBlueprintSweep();
        else if (sfx === 'answer') this.audio.playAnswerChime();
        else if (sfx === 'vault') this.audio.playVaultSave();
        else if (sfx === 'voiceConfirm') this.audio.playVoiceProcessedChime();
        else if (sfx === 'apiSuccess') this.audio.playApiSuccessChime();
        else if (sfx === 'error') this.audio.playErrorChime();
      },
    });

    this.seedInitialTerminalLogs();
    this.syncAiSettingsUI();
    this.renderStatusPillUI(this.agent.reliability.getStatusPillState());
    this.renderMemoryModalUI();
    this.renderOmniWidgetsUI();
    this.bindUIEvents();
    this.registerGameHandle();
    this.activeArtifactId = this.agent.artifacts[0]?.id ?? null;
    this.setBlueprintView('graph', false);
    this.renderArtifactsUI();
    this.renderCommsUI();
    this.renderSystemControlUI();
    this.renderNodeInspector();
    this.updatePermissionCountUI();
    this.updateTelemetryUI();
    this.updateTelemetryTicker();

    void this.boot();
  }

  private async boot(): Promise<void> {
    await document.fonts.ready;
    await this.hydrateVaultFromStorage();
    await this.coreScene.warmup();

    this.startBtn.textContent = 'INITIALIZE CORE';
    this.startBtn.setAttribute('data-gate', 'ready');

    requestAnimationFrame((t) => this.loop(t));
  }

  private async hydrateVaultFromStorage(): Promise<void> {
    try {
      const saved = await loadState<PersistedVaultPayload | null>(VAULT_STORAGE_KEY, null);
      if (saved && Array.isArray(saved.artifacts) && saved.artifacts.length > 0) {
        this.agent.hydrateVault(saved.artifacts);
        this.activeArtifactId = this.agent.artifacts[0]?.id ?? null;
        this.renderArtifactsUI();
      }
    } catch {
      // Non-fatal; continue with seeded artifacts
    }

    if (!this.unsubscribeAutoSave) {
      this.unsubscribeAutoSave = registerAutoSave(
        () => ({
          [VAULT_STORAGE_KEY]: {
            schemaVersion: 1,
            artifacts: this.agent.artifacts.slice(0, 20),
          },
        }),
        { intervalMs: 15000 }
      );
    }
  }

  private async persistVault(): Promise<void> {
    try {
      await saveState<PersistedVaultPayload>(VAULT_STORAGE_KEY, {
        schemaVersion: 1,
        artifacts: this.agent.artifacts.slice(0, 20),
      });
    } catch {
      // Ignore storage quota / iframe restrictions gracefully
    }
  }

  private showQaCard(
    question: string,
    answer: string,
    topic: string,
    gatedStatus: 'allowed' | 'approved' | 'blocked',
    source: AiSourceId | 'claude' = 'local',
    codeBlocks?: CodeBlockSnippet[],
    providerLabel?: string
  ): void {
    this.qaResponseCard.dataset.status = gatedStatus;
    const engineTag =
      source === 'local'
        ? 'LOCAL CORE'
        : providerLabel
          ? `${providerLabel} AI`
          : source === 'claude' || source === 'anthropic'
            ? 'CLAUDE AI'
            : `${source.toUpperCase()} AI`;
    const statusSuffix =
      gatedStatus === 'blocked' ? ' • PERMISSION GATED' : gatedStatus === 'approved' ? ' • APPROVED' : '';
    this.qaTopicTag.textContent = `${engineTag}: ${topic}${statusSuffix}`;
    this.qaCardQuestion.textContent = `Q: ${question}`;

    const cleanProse = answer.replace(/```[\s\S]*?```/g, '').trim();
    this.qaCardAnswer.textContent = cleanProse || 'Solution artifact ready below and archived in your Artifact Vault.';

    this.qaCodeContainer.innerHTML = '';
    if (codeBlocks && codeBlocks.length > 0) {
      codeBlocks.slice(0, 2).forEach((blk) => {
        this.qaCodeContainer.appendChild(
          createHighlightedCodeBlock(blk.language, blk.code, () => this.audio.playClick())
        );
      });
    }

    const showConnectPrompt = source === 'local' && !this.agent.aiClient.isActive();
    this.qaConnectAiRow.classList.toggle('visible', showConnectPrompt);
    this.qaResponseCard.classList.add('visible');
    this.mainStageHeader.classList.add('dimmed');
  }

  private seedInitialTerminalLogs(): void {
    const cfg = this.agent.aiClient.getConfig();
    const preset = this.agent.aiClient.getProviderPreset();
    const bootLogs: TerminalLogEntry[] = [
      { id: 'boot-1', timestamp: 'T+00:00', level: 'sys', source: 'KERNEL', message: 'Knull Spatial Core v4.3 initialized (WebGL2 + Half-Res Bloom).' },
      { id: 'boot-2', timestamp: 'T+00:00', level: 'ok', source: 'MCP', message: '4/4 MCP bridges online: fileSystem, terminal, browser, calendarEmail.' },
      {
        id: 'boot-3',
        timestamp: 'T+00:00',
        level: 'ai',
        source: 'AI-ENGINE',
        message: this.agent.aiClient.isActive()
          ? `${preset.name} ready (${cfg.model}).`
          : 'Local Agent Core active. Open AI SETTINGS to connect Claude, OpenAI, Gemini, or any Custom API.',
      },
    ];
    this.terminalLogs = bootLogs;
    this.renderTerminalLogs();
  }

  private appendTerminalLog(entry: TerminalLogEntry): void {
    this.terminalLogs.push(entry);
    if (this.terminalLogs.length > 80) {
      this.terminalLogs.shift();
    }
    if (this.blueprintView === 'terminal' || this.terminalLogs.length <= 12) {
      this.renderTerminalLogs();
    }
  }

  private renderTerminalLogs(): void {
    this.termLogFeed.innerHTML = '';
    const filtered =
      this.terminalFilter === 'all'
        ? this.terminalLogs
        : this.terminalLogs.filter((l) => l.level === this.terminalFilter);

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'term-line';
      empty.textContent = '[TERMINAL] No log entries match this filter.';
      this.termLogFeed.appendChild(empty);
      return;
    }

    for (const entry of filtered) {
      const line = document.createElement('div');
      line.className = `term-line ${entry.level}`;
      const ts = document.createElement('span');
      ts.className = 't-ts';
      ts.textContent = entry.timestamp;
      const src = document.createElement('span');
      src.className = 't-src';
      src.textContent = `[${entry.source}]`;
      line.appendChild(ts);
      line.appendChild(src);
      line.appendChild(document.createTextNode(entry.message));
      this.termLogFeed.appendChild(line);
    }
    this.termLogFeed.scrollTop = this.termLogFeed.scrollHeight;
  }

  private updateTerminalMetrics(): void {
    const busy = this.agent.coreState === 'reasoning' || this.agent.coreState === 'listening';
    const modeBoost = this.agent.personalityMode === 'overclocked' ? 14 : this.agent.personalityMode === 'analytical' ? 8 : 0;
    const wave = Math.round(Math.sin(this.elapsed * 1.4) * 4);
    const neural = Math.min(96, Math.max(24, 42 + (busy ? 24 : 0) + modeBoost + wave));
    const vram = Math.min(92, Math.max(22, 35 + (this.handTracker.isActive() ? 16 : 0) + Math.round(Math.cos(this.elapsed * 0.9) * 3)));
    const ctx = Math.min(90, Math.max(18, 22 + this.agent.artifacts.length * 3 + this.agent.aiClient.getHistoryLength() * 2));
    const mcp = Math.min(88, Math.max(12, 18 + (busy ? 28 : 0) + (this.agent.aiClient.isActive() ? 8 : 0)));

    this.memNeuralVal.textContent = `${neural}%`;
    this.memNeuralBar.style.width = `${neural}%`;
    this.memVramVal.textContent = `${vram}%`;
    this.memVramBar.style.width = `${vram}%`;
    this.memCtxVal.textContent = `${ctx}%`;
    this.memCtxBar.style.width = `${ctx}%`;
    this.memMcpVal.textContent = `${mcp}%`;
    this.memMcpBar.style.width = `${mcp}%`;
  }

  private updateTelemetryTicker(): void {
    const cfg = this.agent.aiClient.getConfig();
    const preset = this.agent.aiClient.getProviderPreset();
    const aiLabel = this.agent.aiClient.isActive()
      ? `${preset.shortTag} (${cfg.model.slice(0, 22).toUpperCase()})`
      : 'LOCAL AGENT CORE';
    const handLabel = this.handTracker.isActive()
      ? `LIVE (${this.handTracker.getGesture().toUpperCase()})`
      : 'STANDBY';
    const taskLabel = this.agent.activeTask ? this.agent.activeTask.toUpperCase() : 'WORKSPACE READY';
    const segments = [
      `SYS: ${this.agent.coreState.toUpperCase()}`,
      `MODE: ${this.agent.personalityMode.toUpperCase()}`,
      `AI: ${aiLabel}`,
      `HAND TRACK: ${handLabel}`,
      `LATENCY: ${this.agent.latencyMs}ms`,
      `MEM NODES: ${this.agent.memoryNodes.toLocaleString()}`,
      `TASKS: ${this.agent.score}`,
      `STATUS: ${taskLabel}`,
    ];
    this.tickerTrack.textContent = segments.join('  •  ');
  }

  private renderProviderFields(provider: AiProviderId, currentModel?: string): void {
    const preset = AI_PROVIDER_PRESETS[provider];
    this.aiKeyLabel.textContent = `${preset.name.toUpperCase()} API KEY`;
    this.aiKeyInput.placeholder = preset.keyPlaceholder;
    this.aiPrivacyNote.textContent = preset.privacyNote;
    this.aiBaseUrlField.classList.toggle('hidden', provider !== 'custom');

    const activeModel = (currentModel ?? this.aiModelInput.value).trim() || preset.defaultModel;
    this.aiModelInput.value = activeModel;

    this.aiModelChips.innerHTML = '';
    preset.models.forEach((m) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `ai-model-chip ${activeModel === m.id ? 'active' : ''}`;
      chip.textContent = m.label;
      chip.addEventListener('click', () => {
        this.audio.playClick();
        this.aiModelInput.value = m.id;
        this.aiModelChips.querySelectorAll<HTMLButtonElement>('.ai-model-chip').forEach((c) => {
          c.classList.toggle('active', c.textContent === m.label);
        });
      });
      this.aiModelChips.appendChild(chip);
    });
  }

  private syncAiSettingsUI(): void {
    const cfg = this.agent.aiClient.getConfig();
    const preset = this.agent.aiClient.getProviderPreset();
    this.aiProviderSelect.value = cfg.provider;
    this.aiKeyInput.value = cfg.apiKey;
    this.aiBaseUrlInput.value = cfg.baseUrl;
    this.aiEnableDraft = cfg.enabled;
    this.aiSmartRouteDraft = this.agent.aiClient.isSmartRoutingEnabled();
    this.aiEnableToggle.classList.toggle('on', cfg.enabled);
    this.aiSmartRouteToggle.classList.toggle('on', this.aiSmartRouteDraft);
    this.renderProviderFields(cfg.provider, cfg.model);

    const active = this.agent.aiClient.isActive();
    this.aiStatusPill.textContent = active ? preset.shortTag : 'LOCAL';
    this.aiStatusPill.classList.toggle('connected', active);

    this.aiStatusBanner.classList.remove('connected', 'error');
    if (active) {
      this.aiStatusBanner.classList.add('connected');
      this.aiStatusBanner.textContent = `STATUS: CONNECTED (${preset.name} • ${this.aiSmartRouteDraft ? 'Smart Routing ON' : cfg.model}) — Live multi-step AI reasoning enabled.`;
    } else if (cfg.apiKey && !cfg.enabled) {
      this.aiStatusBanner.textContent = `STATUS: LOCAL AGENT CORE — ${preset.shortTag} key saved, but Live AI toggle is OFF.`;
    } else {
      this.aiStatusBanner.textContent =
        'STATUS: LOCAL AGENT CORE — Select any AI provider (Claude, OpenAI, Gemini, or Custom) and enter your API key.';
    }
    this.updateTelemetryTicker();
  }

  private renderStatusPillUI(pill: LiveStatusPillState): void {
    this.statusActionPill.dataset.phase = pill.phase;
    this.statusPillLabel.textContent = pill.label;
    this.statusPillStep.textContent = `STEP ${pill.stepCount}/${pill.maxSteps}`;
    this.statusPillRoute.textContent = `ROUTE: ${pill.routeModel}`;
    this.statusPillRoute.classList.toggle('route-fast', pill.routeTier === 'fast');
    this.statusPillRoute.classList.toggle('route-reasoning', pill.routeTier === 'reasoning');

    if (pill.riskBadge) {
      this.statusPillRisk.classList.remove('hidden');
      this.statusPillRisk.textContent = pill.riskBadge;
      this.statusPillRisk.classList.toggle('risk-critical', pill.riskBadge === 'CRITICAL');
      this.statusPillRisk.classList.toggle('risk-safe', pill.riskBadge === 'SAFE');
    } else {
      this.statusPillRisk.classList.add('hidden');
    }

    const phaseOrder = ['planning', 'memory', 'executing', 'verifying'];
    const activeIdx =
      pill.phase === 'complete'
        ? 4
        : pill.phase === 'approval' || pill.phase === 'recovered'
          ? 2
          : phaseOrder.indexOf(pill.phase);

    this.statusPillTrail.querySelectorAll<HTMLSpanElement>('.status-step').forEach((el) => {
      const stepKey = el.dataset.step ?? '';
      const idx = phaseOrder.indexOf(stepKey);
      el.classList.toggle('active', idx === activeIdx);
      el.classList.toggle('done', activeIdx > idx && activeIdx >= 0);
    });
  }

  private renderMemoryModalUI(): void {
    const entries = this.agent.memory.getLongTermEntries();
    const stmTurns = this.agent.memory.getShortTermTurns();
    const summary = this.agent.memory.getShortTermSummary();
    this.memCountPill.textContent = String(entries.length);
    this.memToolsCount.textContent = `${this.agent.tools.getCount()} MODULAR TOOLS REGISTERED`;

    this.memSummaryBox.textContent =
      `Short-Term Context: ${stmTurns.length} turn${stmTurns.length === 1 ? '' : 's'} • Long-Term JSON Memory: ${entries.length} permanent entr${entries.length === 1 ? 'y' : 'ies'} (localStorage)` +
      (summary ? ` • Summary: ${summary.slice(0, 120)}` : '');

    this.memList.innerHTML = '';
    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mem-summary-box';
      empty.textContent = 'No permanent Long-Term Memories yet. Add one above or say "Remember that..." in the command bar.';
      this.memList.appendChild(empty);
      return;
    }

    for (const entry of entries) {
      const row = document.createElement('div');
      row.className = 'mem-entry-row';
      row.setAttribute('role', 'listitem');

      const main = document.createElement('div');
      main.className = 'mem-entry-main';

      const cat = document.createElement('span');
      cat.className = `mem-cat-badge ${entry.category}`;
      cat.textContent = entry.category;

      const text = document.createElement('div');
      text.className = 'mem-entry-text';
      text.textContent = entry.content;

      const meta = document.createElement('div');
      meta.className = 'mem-entry-meta';
      meta.textContent = `Saved ${entry.createdAt} • Recalls: ${entry.hits}`;

      main.appendChild(cat);
      main.appendChild(text);
      main.appendChild(meta);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'mini-hud-btn danger';
      delBtn.textContent = '×';
      delBtn.title = 'Delete this memory entry';
      delBtn.addEventListener('click', () => {
        this.audio.playPanelToggle(false);
        this.agent.memory.deleteLongTermMemory(entry.id);
        this.renderMemoryModalUI();
      });

      row.appendChild(main);
      row.appendChild(delBtn);
      this.memList.appendChild(row);
    }
  }

  private openAiSettingsModal(): void {
    this.syncAiSettingsUI();
    this.audio.playPanelToggle(true);
    this.aiModal.classList.add('open');
  }

  private applyPersonalityMode(mode: PersonalityMode, announce = true): void {
    document.body.dataset.personality = mode;
    document.querySelectorAll<HTMLButtonElement>('#personality-bar .persona-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });
    this.coreScene.setPersonalityMode(mode);
    this.agent.setPersonalityMode(mode, announce);
    this.updateTelemetryTicker();
    this.updateTerminalMetrics();
  }

  private showToast(label: string): void {
    this.bpExportToast.textContent = label;
    this.bpExportToast.classList.add('visible');
    this.exportToastTimer = 2.6;
  }

  private setBlueprintView(view: RightPanelView, playSfx = true): void {
    const changed = this.blueprintView !== view;
    this.blueprintView = view;
    this.bpViewGraphBtn.classList.toggle('active', view === 'graph');
    this.bpViewMirrorBtn.classList.toggle('active', view === 'mirror');
    this.bpViewArtifactsBtn.classList.toggle('active', view === 'artifacts');
    this.bpViewCommsBtn.classList.toggle('active', view === 'comms');
    this.bpViewSystemBtn.classList.toggle('active', view === 'system');
    this.bpViewTerminalBtn.classList.toggle('active', view === 'terminal');
    this.workflowBlueprintView.classList.toggle('hidden', view !== 'graph');
    this.mirrorView.classList.toggle('hidden', view !== 'mirror');
    this.artifactsView.classList.toggle('hidden', view !== 'artifacts');
    this.commsView.classList.toggle('hidden', view !== 'comms');
    this.systemView.classList.toggle('hidden', view !== 'system');
    this.terminalView.classList.toggle('hidden', view !== 'terminal');
    if (playSfx && changed) {
      this.audio.playPanelToggle(view !== 'graph');
    }
    if (view === 'graph') {
      this.artifactTypeBadge.textContent = 'NODE GRAPH';
      renderWorkflowBlueprintCanvas(
        this.workflowBpCanvas,
        this.agent.workflowGraph,
        this.selectedWorkflowNode,
        this.hoveredWorkflowNode,
        this.elapsed,
        this.blueprintExpanded
      );
    } else if (view === 'mirror') {
      this.artifactTypeBadge.textContent = 'LIVE MIRROR';
      this.renderOmniWidgetsUI();
      renderScreenMirrorCanvas(this.mirrorCanvas, this.agent.omni.mirror, this.elapsed);
    } else if (view === 'artifacts') {
      const current = this.agent.artifacts.find((a) => a.id === this.activeArtifactId) ?? this.agent.artifacts[0];
      this.artifactTypeBadge.textContent = current ? current.kind.toUpperCase() : 'VAULT';
      this.renderArtifactsUI();
    } else if (view === 'comms') {
      this.artifactTypeBadge.textContent = 'GMAIL & CAL';
      this.renderCommsUI();
    } else if (view === 'system') {
      this.artifactTypeBadge.textContent = 'SYS CONTROL';
      this.renderSystemControlUI();
    } else {
      this.artifactTypeBadge.textContent = 'DIAG TERMINAL';
      this.updateTerminalMetrics();
      this.renderTerminalLogs();
    }
  }

  private renderOmniWidgetsUI(): void {
    const media = this.agent.omni.media;
    const mirror = this.agent.omni.mirror;

    // 1. Active App & Media Widget
    this.activeMediaWidget.dataset.app = media.app;
    this.activeMediaWidget.classList.toggle('playing', media.playing);
    this.mediaAppName.textContent =
      media.app === 'None'
        ? 'MEDIA STANDBY'
        : `${media.app.toUpperCase()} • ${media.playing ? 'LIVE' : 'PAUSED'}`;
    this.mediaPlayBtn.textContent = media.playing ? '⏸' : '▶';
    this.mediaTrackTitle.textContent = media.title;
    this.mediaTrackSub.textContent = media.artistOrChannel;
    this.mediaTimeLabel.textContent = `${formatMediaTime(media.progressSec)} / ${formatMediaTime(media.durationSec)}`;
    const pct = media.durationSec > 0 ? Math.min(100, (media.progressSec / media.durationSec) * 100) : 0;
    this.mediaProgressFill.style.width = `${pct.toFixed(1)}%`;

    this.bgTasksStrip.innerHTML = '';
    this.agent.omni.backgroundTasks.slice(0, 3).forEach((t) => {
      const chip = document.createElement('span');
      chip.className = `bg-task-chip ${t.status}`;
      chip.textContent = t.label;
      this.bgTasksStrip.appendChild(chip);
    });

    // 2. Live Screen Mirror & Action Feed
    this.mirrorDeviceBadge.textContent = `${mirror.device} • ${mirror.app.toUpperCase()}`;
    this.mirrorStepsBar.innerHTML = '';
    mirror.stepTrail.forEach((step, idx) => {
      if (idx > 0) {
        const arr = document.createElement('span');
        arr.textContent = '→';
        this.mirrorStepsBar.appendChild(arr);
      }
      const pill = document.createElement('span');
      pill.className = `mirror-step-pill ${idx === mirror.activeStepIndex ? 'active' : idx < mirror.activeStepIndex ? 'done' : ''}`;
      pill.textContent = step;
      this.mirrorStepsBar.appendChild(pill);
    });

    this.mirrorFeedList.innerHTML = '';
    mirror.actionFeed.slice(0, 10).forEach((item) => {
      const row = document.createElement('div');
      row.className = `mirror-feed-row ${item.level}`;
      const meta = document.createElement('div');
      meta.className = 'mirror-feed-meta';
      meta.textContent = `${item.time} • ${item.app.toUpperCase()}`;
      const body = document.createElement('div');
      body.textContent = item.text;
      row.appendChild(meta);
      row.appendChild(body);
      this.mirrorFeedList.appendChild(row);
    });

    if (this.blueprintView === 'mirror') {
      renderScreenMirrorCanvas(this.mirrorCanvas, mirror, this.elapsed);
    }
    if (this.firewallModal.classList.contains('open')) {
      renderScreenMirrorCanvas(this.firewallPreviewCanvas, mirror, this.elapsed, true);
    }
  }

  private renderOrderPromptUI(flow: OrderFlowState | null): void {
    if (!flow || flow.stage !== 'awaiting_item') {
      this.orderPromptCard.classList.remove('visible');
      return;
    }
    this.orderPlatformTag.textContent = `${flow.platform.toUpperCase()} ORDER ASSISTANT`;
    this.orderPromptTitle.textContent = `What would you like to order from ${flow.platform}?`;
    this.orderOptionsGrid.innerHTML = '';

    const options = ORDER_CATALOG[flow.platform];
    options.forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'order-option-btn';
      const nameSpan = document.createElement('span');
      nameSpan.textContent = opt.name;
      const priceSpan = document.createElement('span');
      priceSpan.className = 'order-option-price';
      priceSpan.textContent = `₹${opt.priceInr}`;
      btn.appendChild(nameSpan);
      btn.appendChild(priceSpan);
      btn.addEventListener('click', () => {
        this.audio.playClick();
        this.agent.selectOrderItem(opt.name);
      });
      this.orderOptionsGrid.appendChild(btn);
    });

    this.orderPromptCard.classList.add('visible');
  }

  private renderSystemControlUI(): void {
    this.sysTabLaptop.classList.toggle('active', this.systemSubTab === 'laptop');
    this.sysTabPhone.classList.toggle('active', this.systemSubTab === 'phone');
    this.sysContent.innerHTML = '';

    if (this.systemSubTab === 'laptop') {
      const lap = this.agent.systemBridge.laptop;

      const statusStrip = document.createElement('div');
      statusStrip.className = 'sys-status-strip';
      statusStrip.innerHTML = `<span>LAPTOP BRIDGE • ONLINE</span><span>VOL ${lap.volume}% • BRT ${lap.brightness}%</span>`;
      this.sysContent.appendChild(statusStrip);

      // Quick Toggles (Wi-Fi, Bluetooth, DND)
      const toggleLabel = document.createElement('div');
      toggleLabel.className = 'sys-section-label';
      toggleLabel.textContent = 'SYSTEM TOGGLES';
      this.sysContent.appendChild(toggleLabel);

      const toggleGrid = document.createElement('div');
      toggleGrid.className = 'sys-toggle-grid';
      const toggles: Array<{ key: 'wifi' | 'bluetooth' | 'dnd'; label: string; active: boolean }> = [
        { key: 'wifi', label: 'WI-FI', active: lap.wifi },
        { key: 'bluetooth', label: 'BLUETOOTH', active: lap.bluetooth },
        { key: 'dnd', label: 'DND', active: lap.dnd },
      ];
      toggles.forEach((t) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `sys-toggle-btn ${t.active ? 'on' : ''}`;
        btn.innerHTML = `<span>${t.label}</span><span class="sys-state">${t.active ? 'ON' : 'OFF'}</span>`;
        btn.addEventListener('click', () => {
          this.audio.playPanelToggle(!t.active);
          this.agent.toggleLaptopSetting(t.key);
        });
        toggleGrid.appendChild(btn);
      });
      this.sysContent.appendChild(toggleGrid);

      // Volume & Brightness Sliders
      const sliderCard = document.createElement('div');
      sliderCard.className = 'sys-slider-card';

      const volRow = document.createElement('div');
      volRow.className = 'sys-slider-row';
      const volLbl = document.createElement('span');
      volLbl.className = 'lbl';
      volLbl.textContent = 'VOLUME';
      const volSlider = document.createElement('input');
      volSlider.type = 'range';
      volSlider.className = 'holo-range';
      volSlider.min = '0';
      volSlider.max = '100';
      volSlider.value = String(lap.volume);
      volSlider.setAttribute('aria-label', 'Laptop volume');
      const volVal = document.createElement('span');
      volVal.className = 'val';
      volVal.textContent = `${lap.volume}%`;
      volSlider.addEventListener('input', () => {
        const next = Number.parseInt(volSlider.value, 10);
        volVal.textContent = `${next}%`;
        this.agent.setLaptopVolume(next, false);
      });
      volRow.appendChild(volLbl);
      volRow.appendChild(volSlider);
      volRow.appendChild(volVal);
      sliderCard.appendChild(volRow);

      const brtRow = document.createElement('div');
      brtRow.className = 'sys-slider-row';
      const brtLbl = document.createElement('span');
      brtLbl.className = 'lbl';
      brtLbl.textContent = 'BRIGHTNESS';
      const brtSlider = document.createElement('input');
      brtSlider.type = 'range';
      brtSlider.className = 'holo-range';
      brtSlider.min = '10';
      brtSlider.max = '100';
      brtSlider.value = String(lap.brightness);
      brtSlider.setAttribute('aria-label', 'Laptop brightness');
      const brtVal = document.createElement('span');
      brtVal.className = 'val';
      brtVal.textContent = `${lap.brightness}%`;
      brtSlider.addEventListener('input', () => {
        const next = Number.parseInt(brtSlider.value, 10);
        brtVal.textContent = `${next}%`;
        this.agent.setLaptopBrightness(next, false);
      });
      brtRow.appendChild(brtLbl);
      brtRow.appendChild(brtSlider);
      brtRow.appendChild(brtVal);
      sliderCard.appendChild(brtRow);

      this.sysContent.appendChild(sliderCard);

      // Apps Launcher (Terminal, Browser, Code Editor, File Manager)
      const appsLabel = document.createElement('div');
      appsLabel.className = 'sys-section-label';
      appsLabel.textContent = 'LAPTOP APPS';
      this.sysContent.appendChild(appsLabel);

      const appGrid = document.createElement('div');
      appGrid.className = 'sys-app-grid';
      lap.apps.forEach((app) => {
        const card = document.createElement('div');
        card.className = `sys-app-card ${app.running ? 'running' : ''}`;
        const meta = document.createElement('div');
        meta.className = 'sys-app-meta';
        meta.innerHTML = `<span class="sys-app-name">${app.name}</span><span class="sys-app-sub">${app.statusText}</span>`;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `mini-hud-btn ${app.running ? 'danger' : 'amber'}`;
        btn.textContent = app.running ? 'CLOSE' : 'OPEN';
        btn.addEventListener('click', () => {
          this.audio.playClick();
          this.agent.toggleLaptopApp(app.id);
        });
        card.appendChild(meta);
        card.appendChild(btn);
        appGrid.appendChild(card);
      });
      this.sysContent.appendChild(appGrid);

      // File Operations (Protected by File Deletion Guard)
      const filesLabel = document.createElement('div');
      filesLabel.className = 'sys-section-label';
      filesLabel.textContent = `FILE MANAGER (${lap.files.length}) • DELETION GUARD ACTIVE`;
      this.sysContent.appendChild(filesLabel);

      if (lap.files.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'sys-status-strip';
        empty.textContent = 'Workspace temp directory is clean.';
        this.sysContent.appendChild(empty);
      } else {
        lap.files.forEach((file) => {
          const row = document.createElement('div');
          row.className = 'sys-file-row';
          const meta = document.createElement('div');
          meta.className = 'sys-file-meta';
          meta.innerHTML = `<span class="sys-file-name">${file.name} (${file.size})</span><span class="sys-file-path">${file.path}</span>`;
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'mini-hud-btn danger';
          delBtn.textContent = 'DELETE';
          delBtn.addEventListener('click', () => {
            this.audio.playClick();
            this.agent.requestFileDeletion(file.id);
          });
          row.appendChild(meta);
          row.appendChild(delBtn);
          this.sysContent.appendChild(row);
        });
      }
    } else {
      // PHONE BRIDGE VIEW
      const phone = this.agent.systemBridge.phone;

      const statusStrip = document.createElement('div');
      statusStrip.className = 'sys-status-strip';
      statusStrip.innerHTML = `<span>PHONE BRIDGE • ${phone.signal}</span><span>BAT ${phone.battery}% • ${phone.silent ? 'SILENT' : 'RING'}</span>`;
      this.sysContent.appendChild(statusStrip);

      // Phone Quick Toggles (Hotspot, Silent/Ring)
      const toggleGrid = document.createElement('div');
      toggleGrid.className = 'sys-toggle-grid two-col';

      const hotspotBtn = document.createElement('button');
      hotspotBtn.type = 'button';
      hotspotBtn.className = `sys-toggle-btn ${phone.hotspot ? 'on' : ''}`;
      hotspotBtn.innerHTML = `<span>HOTSPOT</span><span class="sys-state">${phone.hotspot ? 'ON' : 'OFF'}</span>`;
      hotspotBtn.addEventListener('click', () => {
        this.audio.playPanelToggle(!phone.hotspot);
        this.agent.togglePhoneSetting('hotspot');
      });
      toggleGrid.appendChild(hotspotBtn);

      const silentBtn = document.createElement('button');
      silentBtn.type = 'button';
      silentBtn.className = `sys-toggle-btn ${phone.silent ? 'on' : ''}`;
      silentBtn.innerHTML = `<span>RINGER</span><span class="sys-state">${phone.silent ? 'SILENT' : 'RING'}</span>`;
      silentBtn.addEventListener('click', () => {
        this.audio.playPanelToggle(!phone.silent);
        this.agent.togglePhoneSetting('silent');
      });
      toggleGrid.appendChild(silentBtn);

      this.sysContent.appendChild(toggleGrid);

      // Quick-Launch Mobile Apps
      const appsLabel = document.createElement('div');
      appsLabel.className = 'sys-section-label';
      appsLabel.textContent = 'MOBILE APPS';
      this.sysContent.appendChild(appsLabel);

      const appGrid = document.createElement('div');
      appGrid.className = 'sys-app-grid';
      phone.apps.forEach((app) => {
        const card = document.createElement('div');
        card.className = `sys-app-card ${app.running ? 'running' : ''}`;
        const meta = document.createElement('div');
        meta.className = 'sys-app-meta';
        meta.innerHTML = `<span class="sys-app-name">${app.name}</span><span class="sys-app-sub">${app.statusText}</span>`;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `mini-hud-btn ${app.id === 'zomato' || app.id === 'blinkit' ? 'amber' : ''}`;
        btn.textContent = app.id === 'zomato' || app.id === 'blinkit' ? 'ORDER' : 'OPEN';
        btn.addEventListener('click', () => {
          this.audio.playClick();
          this.agent.launchPhoneApp(app.id);
        });
        card.appendChild(meta);
        card.appendChild(btn);
        appGrid.appendChild(card);
      });
      this.sysContent.appendChild(appGrid);

      // Simulated Phone Notifications
      const notifLabel = document.createElement('div');
      notifLabel.className = 'sys-section-label';
      notifLabel.textContent = `PHONE NOTIFICATIONS (${phone.notifications.length})`;
      this.sysContent.appendChild(notifLabel);

      phone.notifications.forEach((notif) => {
        const card = document.createElement('div');
        card.className = `comms-card ${notif.replied ? '' : 'unread'}`;

        const top = document.createElement('div');
        top.className = 'comms-card-top';
        top.innerHTML = `<span class="comms-sender">${notif.app} • ${notif.sender}</span><span class="comms-time">${notif.time}</span>`;
        card.appendChild(top);

        const body = document.createElement('div');
        body.className = 'comms-preview';
        body.textContent = notif.text;
        card.appendChild(body);

        const meta = document.createElement('div');
        meta.className = 'comms-meta-row';
        const tag = document.createElement('span');
        tag.className = `comms-tag ${notif.replied ? 'replied' : notif.paymentAmountInr ? 'high' : ''}`;
        tag.textContent = notif.replied
          ? notif.replyText ?? 'DONE'
          : notif.paymentAmountInr
            ? `PAYMENT GUARD • ₹${notif.paymentAmountInr}`
            : 'LIVE';
        meta.appendChild(tag);

        if (!notif.replied) {
          if (notif.paymentAmountInr) {
            const payBtn = document.createElement('button');
            payBtn.type = 'button';
            payBtn.className = 'mini-hud-btn amber';
            payBtn.textContent = `PAY ₹${notif.paymentAmountInr}`;
            payBtn.addEventListener('click', () => {
              this.audio.playClick();
              this.agent.payPhoneNotificationBill(notif.id);
            });
            meta.appendChild(payBtn);
          } else if (notif.app === 'Messages') {
            const replyBtn = document.createElement('button');
            replyBtn.type = 'button';
            replyBtn.className = 'mini-hud-btn';
            replyBtn.textContent = 'QUICK REPLY';
            replyBtn.addEventListener('click', () => {
              this.audio.playClick();
              this.agent.replyToPhoneNotification(notif.id);
            });
            meta.appendChild(replyBtn);
          }
        }
        card.appendChild(meta);
        this.sysContent.appendChild(card);
      });
    }
  }

  private renderCommsUI(): void {
    const emails = this.agent.comms.getEmails();
    const events = this.agent.comms.getEvents();
    const unreadCount = this.agent.comms.getUnreadCount();

    this.commsUnreadPill.textContent = String(unreadCount);
    this.commsInboxCount.textContent = String(unreadCount);
    this.commsCalCount.textContent = String(events.length);
    this.commsTabInbox.classList.toggle('active', this.commsSubTab === 'inbox');
    this.commsTabCalendar.classList.toggle('active', this.commsSubTab === 'calendar');

    this.commsList.innerHTML = '';

    if (this.commsSubTab === 'inbox') {
      emails.forEach((mail) => {
        const isSelected = mail.id === this.selectedEmailId;
        const card = document.createElement('div');
        card.className = `comms-card ${mail.unread ? 'unread' : ''} ${isSelected ? 'selected' : ''}`;

        const top = document.createElement('div');
        top.className = 'comms-card-top';
        const sender = document.createElement('span');
        sender.className = 'comms-sender';
        if (mail.unread) {
          const dot = document.createElement('span');
          dot.className = 'comms-unread-dot';
          sender.appendChild(dot);
        }
        sender.appendChild(document.createTextNode(mail.fromName));
        const time = document.createElement('span');
        time.className = 'comms-time';
        time.textContent = mail.timestamp;
        top.appendChild(sender);
        top.appendChild(time);
        card.appendChild(top);

        const subj = document.createElement('div');
        subj.className = 'comms-subject';
        subj.textContent = mail.subject;
        card.appendChild(subj);

        const preview = document.createElement('div');
        preview.className = 'comms-preview';
        preview.textContent = mail.preview;
        card.appendChild(preview);

        const meta = document.createElement('div');
        meta.className = 'comms-meta-row';
        const tag = document.createElement('span');
        tag.className = `comms-tag ${mail.replied ? 'replied' : mail.priority === 'high' ? 'high' : ''}`;
        tag.textContent = mail.replied ? 'REPLIED' : mail.priority === 'high' ? `${mail.tag} • URGENT` : mail.tag;
        meta.appendChild(tag);

        const replyBtn = document.createElement('button');
        replyBtn.type = 'button';
        replyBtn.className = 'mini-hud-btn amber';
        replyBtn.textContent = 'DRAFT REPLY';
        replyBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.audio.playClick();
          this.agent.draftReplyToEmail(mail.id);
        });
        meta.appendChild(replyBtn);
        card.appendChild(meta);

        if (isSelected) {
          const bodyBox = document.createElement('div');
          bodyBox.className = 'comms-body-box';
          bodyBox.textContent = `${mail.fromEmail}\n\n${mail.body}`;
          card.appendChild(bodyBox);
        }

        card.addEventListener('click', () => {
          this.audio.playClick();
          this.selectedEmailId = isSelected ? null : mail.id;
          if (mail.unread) {
            this.agent.comms.markEmailRead(mail.id);
          }
          this.renderCommsUI();
        });

        this.commsList.appendChild(card);
      });
    } else {
      events.forEach((ev) => {
        const card = document.createElement('div');
        card.className = 'comms-card';

        const top = document.createElement('div');
        top.className = 'comms-card-top';
        const time = document.createElement('span');
        time.className = 'comms-sender';
        time.textContent = ev.timeLabel;
        const badge = document.createElement('span');
        badge.className = `comms-tag ${ev.status === 'confirmed' ? 'replied' : 'high'}`;
        badge.textContent = ev.status.toUpperCase();
        top.appendChild(time);
        top.appendChild(badge);
        card.appendChild(top);

        const title = document.createElement('div');
        title.className = 'comms-subject';
        title.textContent = ev.title;
        card.appendChild(title);

        const detail = document.createElement('div');
        detail.className = 'comms-preview';
        detail.textContent = `${ev.location} • ${ev.attendees.join(', ')}`;
        card.appendChild(detail);

        const notes = document.createElement('div');
        notes.className = 'comms-preview';
        notes.style.opacity = '0.85';
        notes.textContent = ev.notes;
        card.appendChild(notes);

        this.commsList.appendChild(card);
      });
    }
  }

  private toggleBlueprintExpand(force?: boolean): boolean {
    const next = force !== undefined ? force : !this.blueprintExpanded;
    if (next !== this.blueprintExpanded) {
      this.audio.playPanelToggle(next);
    }
    this.blueprintExpanded = next;
    this.rightPanel.classList.toggle('expanded', next);
    this.bpExpandBackdrop.classList.toggle('open', next);
    this.bpExpandBtn.textContent = next ? 'COLLAPSE' : 'EXPAND';
    if (next) {
      this.setBlueprintView('graph', false);
    }
    return next;
  }

  private selectBlueprintNode(id: WorkflowNodeId): void {
    this.selectedWorkflowNode = id;
    this.renderNodeInspector();
  }

  private exportBlueprintJson(): string {
    const json = serializeWorkflowBlueprint(this.agent.workflowGraph);
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(json).catch(() => {});
    }
    this.showToast('EXPORTED JSON');
    this.appendStreamEntry(
      this.agent.workflowGraph.updatedAt,
      'BLUEPRINT',
      'success',
      `Exported architectural graph "${this.agent.workflowGraph.title}" (${json.length} bytes).`
    );
    return json;
  }

  private renderNodeInspector(): void {
    const node = this.agent.workflowGraph.nodes[this.selectedWorkflowNode];
    if (!node) return;
    this.bpNodeName.textContent = node.label;
    this.bpNodeRole.textContent = node.role;
    this.bpNodeStatus.dataset.status = node.status;
    this.bpNodeStatus.textContent =
      node.status === 'approval' ? 'AWAITING APPROVAL' : node.status.toUpperCase();
    this.bpNodeDetail.textContent = node.taskDetail;
    this.bpNodePayload.textContent = node.payload;
    this.bpNodeLatency.textContent = `LATENCY: ${node.latencyMs}ms  •  ID: ${node.id.toUpperCase()}`;

    const canApproveInline = node.status === 'approval' && this.agent.pendingApproval !== null;
    this.bpNodeApproveBtn.style.display = canApproveInline ? 'inline-flex' : 'none';
  }

  private bindUIEvents(): void {
    this.startBtn.addEventListener('click', () => {
      if (this.startBtn.getAttribute('data-gate') !== 'ready') return;
      void this.enterWorkspace();
    });

    const submitCurrent = () => {
      const val = this.cmdInput.value.trim();
      if (!val) return;
      this.cmdInput.value = '';
      this.audio.playClick();
      this.agent.handleCommand(val);
    };
    this.sendBtn.addEventListener('click', submitCurrent);
    this.cmdInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitCurrent();
      }
    });

    document.querySelectorAll<HTMLButtonElement>('#quick-chips .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cmd = btn.dataset.cmd;
        if (!cmd) return;
        this.audio.playClick();
        this.agent.handleCommand(cmd);
      });
    });

    // Selectable AI Personality Modes
    document.querySelectorAll<HTMLButtonElement>('#personality-bar .persona-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode as PersonalityMode | undefined;
        if (!mode || mode === this.agent.personalityMode) return;
        this.audio.playPanelToggle(true);
        this.applyPersonalityMode(mode, true);
      });
    });

    this.micBtn.addEventListener('click', () => {
      this.audio.playClick();
      void this.voice.toggleListening();
    });

    // Webcam Hand & Finger Gesture Control toggle
    this.handTrackBtn.addEventListener('click', () => {
      this.audio.playClick();
      void this.handTracker.toggle();
    });
    this.handPipClose.addEventListener('click', () => {
      this.audio.playPanelToggle(false);
      this.handTracker.stop();
    });

    // Adjustable Mic Sensitivity slider (0.1x to 3.0x)
    this.micSensSlider.addEventListener('input', () => {
      const val = Number.parseFloat(this.micSensSlider.value);
      if (!Number.isNaN(val)) {
        this.applyMicSensitivity(val);
      }
    });

    // Spatial Gesture Pill Controls (Scale -/+, Slider, Reset)
    if (window.matchMedia?.('(pointer: coarse)').matches) {
      this.gestureHintText.textContent = 'DRAG ROTATE • PINCH SCALE';
    }
    this.coreScene.setOnTransformChange((info) => {
      this.gesturePill.classList.toggle('active-gesture', info.gesturing);
      this.syncTransformUI();
    });
    this.coreScaleDownBtn.addEventListener('click', () => {
      this.audio.playClick();
      this.coreScene.adjustCoreScale(-0.15);
      this.syncTransformUI();
    });
    this.coreScaleUpBtn.addEventListener('click', () => {
      this.audio.playClick();
      this.coreScene.adjustCoreScale(0.15);
      this.syncTransformUI();
    });
    this.coreScaleSlider.addEventListener('input', () => {
      const s = Number.parseFloat(this.coreScaleSlider.value);
      if (!Number.isNaN(s)) {
        this.coreScene.setCoreScale(s);
        this.syncTransformUI();
      }
    });
    this.coreResetBtn.addEventListener('click', () => {
      this.audio.playPanelToggle(true);
      this.coreScene.resetCoreTransform();
      this.syncTransformUI();
    });

    this.approvalOkBtn.addEventListener('click', () => {
      this.audio.playClick();
      this.agent.resolveApproval(true);
    });
    this.approvalDenyBtn.addEventListener('click', () => {
      this.audio.playClick();
      this.agent.resolveApproval(false);
    });

    // Q&A Center Card controls
    this.qaCloseBtn.addEventListener('click', () => {
      this.audio.playPanelToggle(false);
      this.qaResponseCard.classList.remove('visible');
      this.mainStageHeader.classList.remove('dimmed');
    });
    this.qaConnectAiBtn.addEventListener('click', () => {
      this.openAiSettingsModal();
    });
    this.qaOpenVaultBtn.addEventListener('click', () => {
      this.artifactFilter = 'answer';
      this.updateFilterButtonsUI();
      this.setBlueprintView('artifacts', true);
      const latestAnswer = this.agent.artifacts.find((a) => a.kind === 'answer');
      if (latestAnswer) {
        this.activeArtifactId = latestAnswer.id;
      }
      this.renderArtifactsUI();
      if (window.innerWidth <= 780) {
        this.rightPanel.classList.add('mobile-open');
        this.leftPanel.classList.remove('mobile-open');
        this.mobileArtifactBtn.classList.add('active');
        this.mobileStreamBtn.classList.remove('active');
      }
    });

    // Universal Multi-AI Settings Modal events
    this.aiOpenBtn.addEventListener('click', () => {
      this.openAiSettingsModal();
    });
    this.aiCloseBtn.addEventListener('click', () => {
      this.audio.playPanelToggle(false);
      this.aiModal.classList.remove('open');
    });
    this.aiModal.addEventListener('click', (e) => {
      if (e.target === this.aiModal) {
        this.audio.playPanelToggle(false);
        this.aiModal.classList.remove('open');
      }
    });
    this.aiEnableToggle.addEventListener('click', () => {
      this.aiEnableDraft = !this.aiEnableDraft;
      this.aiEnableToggle.classList.toggle('on', this.aiEnableDraft);
      this.audio.playPanelToggle(this.aiEnableDraft);
    });
    this.aiProviderSelect.addEventListener('change', () => {
      const nextProvider = this.aiProviderSelect.value as AiProviderId;
      const preset = AI_PROVIDER_PRESETS[nextProvider];
      this.audio.playClick();
      this.renderProviderFields(nextProvider, preset.defaultModel);
    });
    this.aiKeyToggleVis.addEventListener('click', () => {
      const isMasked = this.aiKeyInput.classList.toggle('masked');
      this.aiKeyToggleVis.textContent = isMasked ? 'SHOW' : 'HIDE';
    });
    this.aiSmartRouteToggle.addEventListener('click', () => {
      this.aiSmartRouteDraft = !this.aiSmartRouteDraft;
      this.aiSmartRouteToggle.classList.toggle('on', this.aiSmartRouteDraft);
      this.audio.playClick();
    });

    this.aiSaveBtn.addEventListener('click', () => {
      this.audio.playClick();
      const provider = this.aiProviderSelect.value as AiProviderId;
      const preset = AI_PROVIDER_PRESETS[provider];
      const model = this.aiModelInput.value.trim() || preset.defaultModel;
      this.agent.aiClient.updateConfig({
        provider,
        apiKey: this.aiKeyInput.value.trim(),
        model,
        baseUrl: this.aiBaseUrlInput.value.trim(),
        enabled: this.aiEnableDraft,
        smartRouting: this.aiSmartRouteDraft,
      });
      this.syncAiSettingsUI();
      this.appendTerminalLog({
        id: `term-ai-cfg-${Date.now()}`,
        timestamp: 'LIVE',
        level: 'ai',
        source: 'AI-CFG',
        message: this.agent.aiClient.isActive()
          ? `${preset.name} configured (${this.aiSmartRouteDraft ? 'Quota-Smart Routing ON' : this.agent.aiClient.getConfig().model}).`
          : 'AI Settings saved (Local Agent Core mode).',
      });
      this.aiModal.classList.remove('open');
    });

    // Dual-Memory Inspector Modal events
    this.memOpenBtn.addEventListener('click', () => {
      this.renderMemoryModalUI();
      this.audio.playPanelToggle(true);
      this.memModal.classList.add('open');
    });
    this.memCloseBtn.addEventListener('click', () => {
      this.audio.playPanelToggle(false);
      this.memModal.classList.remove('open');
    });
    this.memModal.addEventListener('click', (e) => {
      if (e.target === this.memModal) {
        this.audio.playPanelToggle(false);
        this.memModal.classList.remove('open');
      }
    });
    const addManualMemory = () => {
      const val = this.memAddInput.value.trim();
      if (!val) return;
      this.audio.playClick();
      const cat = /\b(prefer|like|always|never|favorite)\b/i.test(val) ? 'preference' : 'fact';
      this.agent.memory.addLongTermMemory(cat, val);
      this.memAddInput.value = '';
      this.renderMemoryModalUI();
    };
    this.memAddBtn.addEventListener('click', addManualMemory);
    this.memAddInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addManualMemory();
      }
    });
    this.memClearBtn.addEventListener('click', () => {
      this.audio.playPanelToggle(false);
      this.memModal.classList.remove('open');
      this.agent.requestClearMemoryGuard();
    });
    this.aiTestBtn.addEventListener('click', () => {
      this.audio.playClick();
      const provider = this.aiProviderSelect.value as AiProviderId;
      const preset = AI_PROVIDER_PRESETS[provider];
      const model = this.aiModelInput.value.trim() || preset.defaultModel;
      const baseUrl = this.aiBaseUrlInput.value.trim();
      this.aiStatusBanner.classList.remove('connected', 'error');
      this.aiStatusBanner.textContent = `STATUS: TESTING CONNECTION TO ${preset.endpointHint.toUpperCase()}...`;
      void this.agent.aiClient
        .testConnection({
          provider,
          apiKey: this.aiKeyInput.value.trim(),
          model,
          baseUrl,
        })
        .then((res) => {
          this.aiStatusBanner.classList.remove('connected', 'error');
          this.aiStatusBanner.classList.add(res.ok ? 'connected' : 'error');
          this.aiStatusBanner.textContent = res.ok
            ? `STATUS: CONNECTED — ${res.message}`
            : `STATUS: ${res.message}`;
          if (res.ok) {
            this.audio.playApiSuccessChime();
          } else {
            this.audio.playErrorChime();
          }
        });
    });
    this.aiClearHistoryBtn.addEventListener('click', () => {
      this.audio.playPanelToggle(false);
      this.agent.aiClient.clearHistory();
      this.aiStatusBanner.classList.remove('error');
      this.aiStatusBanner.textContent = 'Conversation history cleared.';
    });

    // Audio controls
    this.volBtn.addEventListener('click', () => {
      const level = this.audio.cycleVolume();
      this.volBtn.textContent = `VOL ${Math.round(level * 100)}%`;
      this.muteBtn.textContent = 'AUDIO ON';
      this.muteBtn.classList.add('active');
      this.audio.playClick();
    });

    this.muteBtn.addEventListener('click', () => {
      const muted = this.audio.toggleMute();
      this.muteBtn.textContent = muted ? 'AUDIO OFF' : 'AUDIO ON';
      this.muteBtn.classList.toggle('active', !muted);
      if (!muted) {
        this.audio.playClick();
      }
    });

    // Architectural Blueprint, Live Mirror, Vault, Comms, System Control & Terminal Panel Controls
    this.bpViewGraphBtn.addEventListener('click', () => {
      this.setBlueprintView('graph', true);
    });
    this.bpViewMirrorBtn.addEventListener('click', () => {
      this.setBlueprintView('mirror', true);
    });
    this.bpViewArtifactsBtn.addEventListener('click', () => {
      this.setBlueprintView('artifacts', true);
    });
    this.bpViewCommsBtn.addEventListener('click', () => {
      this.setBlueprintView('comms', true);
    });
    this.bpViewSystemBtn.addEventListener('click', () => {
      this.setBlueprintView('system', true);
    });
    this.bpViewTerminalBtn.addEventListener('click', () => {
      this.setBlueprintView('terminal', true);
    });

    // Active App & Media Widget controls
    this.mediaPlayBtn.addEventListener('click', () => {
      this.audio.playClick();
      this.agent.toggleMediaPlayback();
    });
    this.mediaNextBtn.addEventListener('click', () => {
      this.audio.playClick();
      this.agent.skipMediaTrack();
    });
    this.mediaMirrorBtn.addEventListener('click', () => {
      this.setBlueprintView('mirror', true);
      if (window.innerWidth <= 780) {
        this.rightPanel.classList.add('mobile-open');
        this.leftPanel.classList.remove('mobile-open');
        this.mobileArtifactBtn.classList.add('active');
        this.mobileStreamBtn.classList.remove('active');
      }
    });

    // Live Screen Mirror quick demo triggers
    document.querySelectorAll<HTMLButtonElement>('.mirror-demo-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cmd = btn.dataset.cmd;
        if (!cmd) return;
        this.audio.playClick();
        this.agent.handleCommand(cmd);
      });
    });

    // High-Priority Security Permission Required Firewall Modal controls
    this.firewallApproveBtn.addEventListener('click', () => {
      this.audio.playClick();
      this.agent.resolveApproval(true);
    });
    this.firewallRejectBtn.addEventListener('click', () => {
      this.audio.playClick();
      this.agent.resolveApproval(false);
    });

    // Laptop & Phone System Control sub-tabs & quick-order buttons
    this.sysTabLaptop.addEventListener('click', () => {
      this.systemSubTab = 'laptop';
      this.audio.playClick();
      this.renderSystemControlUI();
    });
    this.sysTabPhone.addEventListener('click', () => {
      this.systemSubTab = 'phone';
      this.audio.playClick();
      this.renderSystemControlUI();
    });
    this.sysQuickZomato.addEventListener('click', () => {
      this.audio.playClick();
      this.agent.startOrderFlow('Zomato');
    });
    this.sysQuickBlinkit.addEventListener('click', () => {
      this.audio.playClick();
      this.agent.startOrderFlow('Blinkit');
    });
    this.orderCancelBtn.addEventListener('click', () => {
      this.audio.playPanelToggle(false);
      this.agent.cancelOrderFlow();
    });

    // Simulated Gmail & Calendar (Comms) controls
    this.commsTabInbox.addEventListener('click', () => {
      this.commsSubTab = 'inbox';
      this.audio.playClick();
      this.renderCommsUI();
    });
    this.commsTabCalendar.addEventListener('click', () => {
      this.commsSubTab = 'calendar';
      this.audio.playClick();
      this.renderCommsUI();
    });
    this.commsBriefBtn.addEventListener('click', () => {
      this.audio.playClick();
      if (this.commsSubTab === 'inbox') {
        this.agent.checkUnreadEmails();
      } else {
        this.agent.summarizeSchedule();
      }
    });
    this.commsNewMeetingBtn.addEventListener('click', () => {
      const opening = !this.commsScheduleForm.classList.contains('open');
      this.commsScheduleForm.classList.toggle('open', opening);
      this.audio.playPanelToggle(opening);
      if (opening) {
        this.commsSubTab = 'calendar';
        this.renderCommsUI();
        this.commsMeetTitle.focus();
      }
    });
    this.commsMeetSubmit.addEventListener('click', () => {
      const title = this.commsMeetTitle.value.trim() || 'Spatial Core Sync';
      const timeRaw = this.commsMeetTime.value.trim() || '17:00';
      const attendee = this.commsMeetAttendee.value.trim() || 'Dr. Elena Vance';
      this.audio.playClick();
      this.commsScheduleForm.classList.remove('open');
      this.commsMeetTitle.value = '';
      this.agent.scheduleMeeting({
        title,
        timeLabel: `${timeRaw} (30m)`,
        durationMin: 30,
        location: 'Holo-Bridge #1',
        attendees: [attendee],
        notes: 'Scheduled from Knull Comms Panel.',
      });
    });

    // Terminal filter, diagnostic & clear controls
    document.querySelectorAll<HTMLButtonElement>('#term-filters .vault-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const filter = (btn.dataset.tfilter as 'all' | 'sys' | 'ai' | 'warn') || 'all';
        this.terminalFilter = filter;
        document.querySelectorAll<HTMLButtonElement>('#term-filters .vault-filter-btn').forEach((b) => {
          b.classList.toggle('active', b.dataset.tfilter === filter);
        });
        this.audio.playClick();
        this.renderTerminalLogs();
      });
    });
    this.termDiagBtn.addEventListener('click', () => {
      this.audio.playClick();
      this.agent.runSystemDiagnosticWorkflow();
      this.updateTerminalMetrics();
    });
    this.termClearBtn.addEventListener('click', () => {
      this.audio.playPanelToggle(false);
      this.terminalLogs = [];
      this.renderTerminalLogs();
    });

    this.bpExpandBtn.addEventListener('click', () => {
      this.toggleBlueprintExpand();
    });
    this.bpExpandBackdrop.addEventListener('click', () => {
      this.toggleBlueprintExpand(false);
    });
    this.bpGenerateBtn.addEventListener('click', () => {
      this.audio.playClick();
      this.agent.generateArchitecturalBlueprint();
    });
    this.bpSaveProjectBtn.addEventListener('click', () => {
      const proj = this.agent.saveCurrentProject();
      this.showToast(`SAVED: ${proj.title.slice(0, 14)}`);
    });
    this.vaultSaveProjectBtn.addEventListener('click', () => {
      const proj = this.agent.saveCurrentProject();
      this.artifactFilter = 'all';
      this.updateFilterButtonsUI();
      this.activeArtifactId = proj.id;
      this.renderArtifactsUI();
    });
    this.bpExportBtn.addEventListener('click', () => {
      this.audio.playClick();
      this.exportBlueprintJson();
    });
    this.bpResetBtn.addEventListener('click', () => {
      this.audio.playClick();
      this.agent.resetWorkflowGraph();
    });
    this.bpNodeApproveBtn.addEventListener('click', () => {
      this.audio.playClick();
      this.agent.resolveApproval(true);
    });

    // Vault filter pills
    document.querySelectorAll<HTMLButtonElement>('#vault-filters .vault-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const filter = (btn.dataset.filter as ArtifactFilter) || 'all';
        this.artifactFilter = filter;
        this.updateFilterButtonsUI();
        this.audio.playPanelToggle(true);
        this.renderArtifactsUI();
      });
    });

    // Interactive Node Canvas pointer events
    this.workflowBpCanvas.addEventListener('pointerdown', (e) => {
      const hit = hitTestWorkflowNode(this.workflowBpCanvas, e.clientX, e.clientY, this.blueprintExpanded);
      if (hit) {
        this.audio.playClick();
        this.selectBlueprintNode(hit);
      }
    });
    this.workflowBpCanvas.addEventListener('pointermove', (e) => {
      const hit = hitTestWorkflowNode(this.workflowBpCanvas, e.clientX, e.clientY, this.blueprintExpanded);
      this.hoveredWorkflowNode = hit;
      this.workflowBpCanvas.style.cursor = hit ? 'pointer' : 'default';
    });
    this.workflowBpCanvas.addEventListener('pointerleave', () => {
      this.hoveredWorkflowNode = null;
      this.workflowBpCanvas.style.cursor = 'default';
    });

    // Global Keyboard Shortcuts (Wake, Terminal, Hand Tracking, Artifacts, Graph, Comms, Command Focus, Escape)
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.blueprintExpanded) this.toggleBlueprintExpand(false);
        if (this.permModal.classList.contains('open')) {
          this.audio.playPanelToggle(false);
          this.permModal.classList.remove('open');
        }
        if (this.aiModal.classList.contains('open')) {
          this.audio.playPanelToggle(false);
          this.aiModal.classList.remove('open');
        }
        if (this.memModal.classList.contains('open')) {
          this.audio.playPanelToggle(false);
          this.memModal.classList.remove('open');
        }
        if (this.commsScheduleForm.classList.contains('open')) {
          this.commsScheduleForm.classList.remove('open');
        }
        if (this.agent.pendingOrderFlow && this.agent.pendingOrderFlow.stage === 'awaiting_item') {
          this.agent.cancelOrderFlow();
        }
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        return;
      }

      if (this.screen !== 'playing') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (
        this.permModal.classList.contains('open') ||
        this.aiModal.classList.contains('open') ||
        this.memModal.classList.contains('open') ||
        this.firewallModal.classList.contains('open')
      ) {
        return;
      }

      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if (isTyping) return;

      const key = e.key.toLowerCase();
      if (key === 'w') {
        e.preventDefault();
        this.agent.wakeKnull();
      } else if (key === 'g') {
        e.preventDefault();
        this.setBlueprintView('graph', true);
      } else if (key === 'l') {
        e.preventDefault();
        this.setBlueprintView('mirror', true);
      } else if (key === 'a') {
        e.preventDefault();
        this.setBlueprintView('artifacts', true);
      } else if (key === 'm') {
        e.preventDefault();
        this.setBlueprintView('comms', true);
      } else if (key === 's') {
        e.preventDefault();
        this.setBlueprintView('system', true);
      } else if (key === 't') {
        e.preventDefault();
        this.setBlueprintView('terminal', true);
      } else if (key === 'h') {
        e.preventDefault();
        this.audio.playClick();
        void this.handTracker.toggle();
      } else if (e.key === '/') {
        e.preventDefault();
        this.cmdInput.focus();
      }
    });

    // Permission Modal
    this.permOpenBtn.addEventListener('click', () => {
      this.audio.playPanelToggle(true);
      this.permModal.classList.add('open');
    });
    this.permCloseBtn.addEventListener('click', () => {
      this.audio.playPanelToggle(false);
      this.permModal.classList.remove('open');
    });
    this.permModal.addEventListener('click', (e) => {
      if (e.target === this.permModal) {
        this.audio.playPanelToggle(false);
        this.permModal.classList.remove('open');
      }
    });

    document.querySelectorAll<HTMLButtonElement>('.toggle-switch[data-perm]').forEach((sw) => {
      sw.addEventListener('click', () => {
        const key = sw.dataset.perm as PermissionKey | 'requireApproval';
        this.agent.permissions[key] = !this.agent.permissions[key];
        sw.classList.toggle('on', this.agent.permissions[key]);
        this.audio.playPanelToggle(this.agent.permissions[key]);
        this.updatePermissionCountUI();
      });
    });

    // Mobile panel drawers
    this.mobileStreamBtn.addEventListener('click', () => {
      const opening = !this.leftPanel.classList.contains('mobile-open');
      this.audio.playPanelToggle(opening);
      this.leftPanel.classList.toggle('mobile-open', opening);
      this.rightPanel.classList.remove('mobile-open');
      this.mobileStreamBtn.classList.toggle('active', opening);
      this.mobileArtifactBtn.classList.remove('active');
    });
    this.mobileArtifactBtn.addEventListener('click', () => {
      const opening = !this.rightPanel.classList.contains('mobile-open');
      this.audio.playPanelToggle(opening);
      this.rightPanel.classList.toggle('mobile-open', opening);
      this.leftPanel.classList.remove('mobile-open');
      this.mobileArtifactBtn.classList.toggle('active', opening);
      this.mobileStreamBtn.classList.remove('active');
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.audio.suspend();
      } else {
        this.audio.resume();
      }
    });

    window.addEventListener('beforeunload', () => {
      this.handTracker.stop();
    });
  }

  private updateFilterButtonsUI(): void {
    document.querySelectorAll<HTMLButtonElement>('#vault-filters .vault-filter-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.filter === this.artifactFilter);
    });
  }

  private async enterWorkspace(): Promise<void> {
    if (this.screen === 'playing') return;
    this.screen = 'playing';

    const name = this.ownerInput.value.trim();
    if (name) this.agent.ownerName = name;

    this.titleOverlay.classList.add('hidden');
    this.hudRoot.classList.add('visible');

    await this.audio.initAndUnlock();
    this.muteBtn.textContent = this.audio.isMuted() ? 'AUDIO OFF' : 'AUDIO ON';
    this.muteBtn.classList.toggle('active', !this.audio.isMuted());
    this.volBtn.textContent = `VOL ${Math.round(this.audio.getVolumeLevel() * 100)}%`;

    this.agent.wakeKnull();
  }

  private applyCoreStateUI(state: CoreState): void {
    this.coreScene.setCoreState(state);
    this.audio.setCoreMood(state);
    this.stateBadge.dataset.state = state;
    const labels: Record<CoreState, string> = {
      idle: 'IDLE',
      listening: 'LISTENING',
      reasoning: 'REASONING',
      complete: 'LOCKED IN',
      approval: 'AWAITING APPROVAL',
    };
    this.stateBadge.textContent = labels[state];

    const dotColors: Record<CoreState, string> = {
      idle: '#28d7ff',
      listening: '#38e2ff',
      reasoning: '#a855f7',
      complete: '#10b981',
      approval: '#f59e0b',
    };
    this.statusDot.style.background = dotColors[state];
    this.statusDot.style.boxShadow = `0 0 12px ${dotColors[state]}`;
    this.updateTelemetryUI();
  }

  private updatePipelineUI(active: PipelineNode | null, completed: PipelineNode[]): void {
    this.pipelineChain.querySelectorAll<HTMLSpanElement>('.pipe-node').forEach((el) => {
      const node = el.dataset.node as PipelineNode;
      el.classList.toggle('active', node === active);
      el.classList.toggle('done', completed.includes(node) && node !== active);
    });
  }

  private appendStreamEntry(ts: string, tag: string, kind: string, text: string): void {
    const div = document.createElement('div');
    div.className = `stream-entry ${kind}`;
    div.innerHTML = `<div class="stream-meta"><span>[${tag}]</span><span>${ts}</span></div><div></div>`;
    const body = div.lastElementChild;
    if (body) body.textContent = text;
    this.thoughtStream.appendChild(div);
    while (this.thoughtStream.children.length > 40) {
      this.thoughtStream.removeChild(this.thoughtStream.firstChild!);
    }
    this.thoughtStream.scrollTop = this.thoughtStream.scrollHeight;
  }

  private showSpeechBanner(text: string, durationSec: number): void {
    this.speechBanner.textContent = text;
    this.speechBanner.classList.add('visible');
    this.speechHideTimer = durationSec;
  }

  private updatePermissionCountUI(): void {
    const p = this.agent.permissions;
    const activeCount = [p.fileSystem, p.terminal, p.browser, p.calendarEmail].filter(Boolean).length;
    this.permCountEl.textContent = `${activeCount}/4`;
  }

  private updateTelemetryUI(): void {
    this.teleLatency.textContent = `${this.agent.latencyMs}ms`;
    this.teleTokens.textContent = `${this.agent.tokensPerSec}/s`;
    this.teleNodes.textContent = this.agent.memoryNodes.toLocaleString();
    this.teleScore.textContent = String(this.agent.score);
  }

  private getFilteredArtifacts(): ArtifactItem[] {
    if (this.artifactFilter === 'all') return this.agent.artifacts;
    return this.agent.artifacts.filter((a) => a.kind === this.artifactFilter);
  }

  private kindTagLabel(kind: ArtifactItem['kind']): string {
    if (kind === 'blueprint') return 'BP';
    if (kind === 'answer') return 'Q&A';
    if (kind === 'project') return 'PROJ';
    if (kind === 'code') return 'CODE';
    if (kind === 'chart') return 'TELE';
    return 'ALERT';
  }

  private renderArtifactsUI(): void {
    this.vaultCountPill.textContent = String(this.agent.artifacts.length);
    const filtered = this.getFilteredArtifacts();

    this.artifactTabs.innerHTML = '';
    filtered.forEach((art) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `artifact-tab ${art.id === this.activeArtifactId ? 'active' : ''}`;
      const tag = document.createElement('span');
      tag.className = `artifact-kind-tag ${art.kind}`;
      tag.textContent = this.kindTagLabel(art.kind);
      btn.appendChild(tag);
      btn.appendChild(document.createTextNode(art.title));
      btn.addEventListener('click', () => {
        this.activeArtifactId = art.id;
        this.audio.playClick();
        this.renderArtifactsUI();
      });
      this.artifactTabs.appendChild(btn);
    });

    const current: ArtifactItem | undefined =
      filtered.find((a) => a.id === this.activeArtifactId) ?? filtered[0];
    this.artifactViewport.innerHTML = '';
    this.activeBlueprintCanvas = null;
    this.activeChartCanvas = null;

    if (!current) {
      const empty = document.createElement('div');
      empty.className = 'vault-empty';
      empty.textContent =
        this.artifactFilter === 'project'
          ? 'No saved projects yet. Click "+ SAVE PROJECT" to snapshot your current workspace.'
          : this.artifactFilter === 'answer'
            ? 'No Q&A answers stored yet. Ask Knull a question to archive answers here.'
            : 'No matching artifacts in the Vault.';
      this.artifactViewport.appendChild(empty);
      if (this.blueprintView === 'artifacts') {
        this.artifactTypeBadge.textContent = 'VAULT';
      }
      return;
    }

    this.activeArtifactId = current.id;
    if (this.blueprintView === 'artifacts') {
      this.artifactTypeBadge.textContent = current.kind.toUpperCase();
    }

    if (current.kind === 'blueprint' && current.blueprint) {
      const bp = current.blueprint;
      const card = document.createElement('div');
      card.className = 'blueprint-card';

      const wrap = document.createElement('div');
      wrap.className = 'blueprint-canvas-wrap';
      const canvas = document.createElement('canvas');
      wrap.appendChild(canvas);
      card.appendChild(wrap);
      this.activeBlueprintCanvas = canvas;

      const controls = document.createElement('div');
      controls.className = 'blueprint-controls';
      (['all', 'structure', 'power'] as const).forEach((mode) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `bp-chip ${bp.layerMode === mode ? 'active' : ''}`;
        chip.textContent = `LAYER: ${mode.toUpperCase()}`;
        chip.addEventListener('click', () => {
          bp.layerMode = mode;
          this.audio.playClick();
          this.renderArtifactsUI();
        });
        controls.appendChild(chip);
      });
      card.appendChild(controls);

      const grid = document.createElement('div');
      grid.className = 'spec-grid';
      bp.specs.forEach((s) => {
        const box = document.createElement('div');
        box.className = 'spec-box';
        box.innerHTML = `<span class="k">${s.label}</span><span class="v">${s.value}</span>`;
        grid.appendChild(box);
      });
      card.appendChild(grid);

      const actions = document.createElement('div');
      actions.className = 'vault-card-actions';
      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'mini-hud-btn amber';
      loadBtn.textContent = 'LOAD INTO GRAPH';
      loadBtn.addEventListener('click', () => {
        this.agent.loadArtifact(current.id);
      });
      actions.appendChild(loadBtn);

      if (this.agent.artifacts.length > 1) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'mini-hud-btn danger';
        delBtn.textContent = 'DELETE';
        delBtn.addEventListener('click', () => {
          this.audio.playPanelToggle(false);
          this.agent.deleteArtifact(current.id);
        });
        actions.appendChild(delBtn);
      }
      card.appendChild(actions);

      this.artifactViewport.appendChild(card);
      renderBlueprintCanvas(canvas, bp, this.elapsed);
    } else if (current.kind === 'answer' && current.qaBody) {
      const qa = current.qaBody;
      const card = document.createElement('div');
      card.className = 'vault-detail-card answer';

      const qEl = document.createElement('div');
      qEl.className = 'qa-card-question';
      qEl.textContent = `Q: ${qa.question}`;
      card.appendChild(qEl);

      const cleanProse = qa.answer.replace(/```[\s\S]*?```/g, '').trim();
      if (cleanProse) {
        const aEl = document.createElement('div');
        aEl.className = 'qa-card-answer';
        aEl.textContent = cleanProse;
        card.appendChild(aEl);
      }

      if (qa.codeBlocks && qa.codeBlocks.length > 0) {
        qa.codeBlocks.forEach((blk) => {
          card.appendChild(createHighlightedCodeBlock(blk.language, blk.code, () => this.audio.playClick()));
        });
      }

      const engineName =
        qa.source && qa.source !== 'local'
          ? `${qa.providerLabel ?? qa.source.toUpperCase()} (${qa.modelUsed ?? 'API'})`
          : 'LOCAL AGENT CORE';
      const grid = document.createElement('div');
      grid.className = 'spec-grid';
      grid.innerHTML = `
        <div class="spec-box"><span class="k">TOPIC</span><span class="v">${qa.topic}</span></div>
        <div class="spec-box"><span class="k">ENGINE</span><span class="v">${engineName}</span></div>
        <div class="spec-box"><span class="k">GATE STATUS</span><span class="v">${qa.gatedStatus.toUpperCase()}</span></div>
        <div class="spec-box"><span class="k">CONFIDENCE</span><span class="v">${Math.round(qa.confidence * 100)}%</span></div>
      `;
      card.appendChild(grid);

      const actions = document.createElement('div');
      actions.className = 'vault-card-actions';
      const speakBtn = document.createElement('button');
      speakBtn.type = 'button';
      speakBtn.className = 'mini-hud-btn amber';
      speakBtn.textContent = 'REPLAY VOICE';
      speakBtn.addEventListener('click', () => {
        this.agent.loadArtifact(current.id);
      });
      actions.appendChild(speakBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'mini-hud-btn danger';
      delBtn.textContent = 'DELETE';
      delBtn.addEventListener('click', () => {
        this.audio.playPanelToggle(false);
        this.agent.deleteArtifact(current.id);
      });
      actions.appendChild(delBtn);
      card.appendChild(actions);

      this.artifactViewport.appendChild(card);
    } else if (current.kind === 'project' && current.projectBody) {
      const proj = current.projectBody;
      const card = document.createElement('div');
      card.className = 'vault-detail-card project';

      const title = document.createElement('div');
      title.className = 'node-inspector-name';
      title.textContent = proj.projectName;
      card.appendChild(title);

      const summary = document.createElement('div');
      summary.className = 'node-inspector-detail';
      summary.textContent = proj.summary;
      card.appendChild(summary);

      const grid = document.createElement('div');
      grid.className = 'spec-grid';
      grid.innerHTML = `
        <div class="spec-box"><span class="k">WORKFLOW</span><span class="v">${proj.workflowSnapshot.title.slice(0, 18)}</span></div>
        <div class="spec-box"><span class="k">SAVED AT</span><span class="v">${proj.savedAt}</span></div>
        <div class="spec-box"><span class="k">OWNER</span><span class="v">${proj.ownerName}</span></div>
        <div class="spec-box"><span class="k">TASKS</span><span class="v">${proj.tasksCompleted}</span></div>
      `;
      card.appendChild(grid);

      const actions = document.createElement('div');
      actions.className = 'vault-card-actions';
      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'mini-hud-btn amber';
      loadBtn.textContent = 'LOAD PROJECT';
      loadBtn.addEventListener('click', () => {
        this.agent.loadArtifact(current.id);
      });
      actions.appendChild(loadBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'mini-hud-btn danger';
      delBtn.textContent = 'DELETE';
      delBtn.addEventListener('click', () => {
        this.audio.playPanelToggle(false);
        this.agent.deleteArtifact(current.id);
      });
      actions.appendChild(delBtn);
      card.appendChild(actions);

      this.artifactViewport.appendChild(card);
    } else if (current.kind === 'chart' && current.chartMetrics) {
      const wrap = document.createElement('div');
      wrap.className = 'blueprint-canvas-wrap';
      const canvas = document.createElement('canvas');
      wrap.appendChild(canvas);
      this.artifactViewport.appendChild(wrap);
      this.activeChartCanvas = canvas;
      renderTelemetryChart(canvas, current.chartMetrics);

      const note = document.createElement('div');
      note.className = 'spec-box';
      note.innerHTML = `<span class="k">DIAGNOSTIC SUMMARY</span><span class="v">All 4 MCP Bridges Online &bull; Zero Packet Loss</span>`;
      this.artifactViewport.appendChild(note);
    } else if (current.kind === 'code' && current.code) {
      const card = document.createElement('div');
      card.className = 'vault-detail-card';

      const header = document.createElement('div');
      header.className = 'node-inspector-name';
      header.textContent = current.title;
      card.appendChild(header);

      const sub = document.createElement('div');
      sub.className = 'node-inspector-role';
      sub.textContent = current.subtitle;
      card.appendChild(sub);

      card.appendChild(
        createHighlightedCodeBlock(current.language ?? 'code', current.code, () => this.audio.playClick())
      );

      const actions = document.createElement('div');
      actions.className = 'vault-card-actions';
      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'mini-hud-btn amber';
      loadBtn.textContent = 'LOAD INTO GRAPH';
      loadBtn.addEventListener('click', () => {
        this.agent.loadArtifact(current.id);
      });
      actions.appendChild(loadBtn);

      if (this.agent.artifacts.length > 1) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'mini-hud-btn danger';
        delBtn.textContent = 'DELETE';
        delBtn.addEventListener('click', () => {
          this.audio.playPanelToggle(false);
          this.agent.deleteArtifact(current.id);
        });
        actions.appendChild(delBtn);
      }
      card.appendChild(actions);

      this.artifactViewport.appendChild(card);
    } else if (current.kind === 'alert' && current.alertBody) {
      const box = document.createElement('div');
      box.className = 'alert-card';
      const statusLabel = current.alertBody.status.toUpperCase();
      box.innerHTML = `<h4>${current.alertBody.headline}</h4><p>${current.alertBody.detail}</p>`;
      const draft = document.createElement('pre');
      draft.className = 'code-card';
      draft.textContent = current.alertBody.draftPreview;
      const badge = document.createElement('div');
      badge.className = 'spec-box';
      badge.innerHTML = `<span class="k">DISPATCH STATUS</span><span class="v">${statusLabel}</span>`;
      box.appendChild(draft);
      box.appendChild(badge);
      this.artifactViewport.appendChild(box);
    }
  }

  private applyMicSensitivity(value: number): number {
    const sens = this.voice.setMicSensitivity(value);
    this.coreScene.setMicSensitivity(sens);
    this.micSensSlider.value = sens.toFixed(1);
    this.micSensVal.textContent = `${sens.toFixed(1)}x`;
    return sens;
  }

  private syncTransformUI(): void {
    const scale = this.coreScene.getCoreScale();
    const rot = this.coreScene.getCoreRotation();
    this.coreScaleReadout.textContent = `SCALE ${scale.toFixed(2)}x`;
    this.coreScaleSlider.value = scale.toFixed(2);
    const degY = Math.round(((rot.y * 180) / Math.PI) % 360);
    const degX = Math.round((rot.x * 180) / Math.PI);
    this.coreRotReadout.textContent = `ROT ${degY}° / ${degX}°`;
  }

  private getSnapshot(): GameStateSnapshot {
    const nodes = this.agent.workflowGraph.nodes;
    const workflowStatuses: Record<WorkflowNodeId, WorkflowNodeStatus> = {
      trigger: nodes.trigger.status,
      planner: nodes.planner.status,
      subagent: nodes.subagent.status,
      executor: nodes.executor.status,
      output: nodes.output.status,
    };
    const lap = this.agent.systemBridge.laptop;
    const phone = this.agent.systemBridge.phone;
    const memCounts = this.agent.memory.getCounts();
    return {
      screen: this.screen,
      score: this.agent.score,
      lives: 3,
      coreState: this.agent.coreState,
      personalityMode: this.agent.personalityMode,
      ownerName: this.agent.ownerName,
      activeTask: this.agent.activeTask,
      pendingApproval: this.agent.pendingApproval !== null,
      pendingApprovalTitle: this.agent.pendingApproval?.title ?? null,
      pendingApprovalRisk: this.agent.pendingApproval?.riskLevel ?? null,
      firewallModalOpen: this.firewallModal.classList.contains('open'),
      mediaApp: this.agent.omni.media.app,
      mediaPlaying: this.agent.omni.media.playing,
      mediaTitle: this.agent.omni.media.title,
      mirrorApp: this.agent.omni.mirror.app,
      mirrorStatus: this.agent.omni.mirror.actionStatus,
      pendingOrderPlatform: this.agent.pendingOrderFlow?.platform ?? null,
      pendingOrderStage: this.agent.pendingOrderFlow?.stage ?? null,
      laptopWifi: lap.wifi,
      laptopBluetooth: lap.bluetooth,
      laptopDnd: lap.dnd,
      laptopVolume: lap.volume,
      laptopBrightness: lap.brightness,
      laptopFilesCount: lap.files.length,
      phoneHotspot: phone.hotspot,
      phoneSilent: phone.silent,
      micActive: this.voice.isListening(),
      latencyMs: this.agent.latencyMs,
      tokensPerSec: this.agent.tokensPerSec,
      memoryNodes: this.agent.memoryNodes,
      longTermMemoryCount: memCounts.longTerm,
      shortTermTurnsCount: memCounts.shortTerm,
      reliabilityPhase: this.agent.reliability.phase,
      reliabilitySteps: this.agent.reliability.stepCount,
      loopBreakerTrips: this.agent.reliability.totalLoopBreakerTrips,
      activeRouteTier: this.agent.reliability.routeTier,
      activeRouteModel: this.agent.reliability.routeModel,
      smartRoutingEnabled: this.agent.aiClient.isSmartRoutingEnabled(),
      registeredToolsCount: this.agent.tools.getCount(),
      artifactsCount: this.agent.artifacts.length,
      vaultCounts: this.agent.getVaultCounts(),
      unreadEmails: this.agent.comms.getUnreadCount(),
      calendarEventsCount: this.agent.comms.getEvents().length,
      lastQaAnswer: this.agent.lastQaAnswer,
      audioMuted: this.audio.isMuted(),
      audioVolume: this.audio.getVolumeLevel(),
      humActive: this.audio.isHumActive(),
      permissions: { ...this.agent.permissions },
      blueprintView: this.blueprintView,
      artifactFilter: this.artifactFilter,
      blueprintExpanded: this.blueprintExpanded,
      selectedBlueprintNode: this.selectedWorkflowNode,
      workflowTitle: this.agent.workflowGraph.title,
      workflowStatuses,
      micSensitivity: this.voice.getMicSensitivity(),
      coreScale: this.coreScene.getCoreScale(),
      coreRotation: this.coreScene.getCoreRotation(),
      dronePosition: this.coreScene.getDronePosition(),
      aiConnected: this.agent.aiClient.isActive(),
      aiProvider: this.agent.aiClient.getConfig().provider,
      aiModel: this.agent.aiClient.getConfig().model,
      handTrackingActive: this.handTracker.isActive(),
      handGesture: this.handTracker.getGesture(),
      terminalLogCount: this.terminalLogs.length,
      player: { x: 0, y: 0, z: 0 },
    };
  }

  private stepSimulation(dt: number): void {
    this.elapsed += dt;
    this.agent.step(dt, this.screen === 'playing');

    const voiceAmp = this.voice.getVoiceAmplitude(dt, this.elapsed);
    const morphActive =
      this.voice.isListening() ||
      this.voice.isSpeaking() ||
      this.agent.coreState === 'listening' ||
      this.agent.coreState === 'reasoning';
    this.coreScene.setVoiceEnergy(voiceAmp, morphActive);
    this.coreScene.update(dt);

    // Update live holographic mic sensitivity level bar & rotation telemetry
    const levelPct = Math.max(6, Math.min(100, Math.round((voiceAmp / 1.5) * 100)));
    this.micLevelFill.style.width = `${levelPct}%`;
    this.syncTransformUI();

    if (this.speechHideTimer > 0) {
      this.speechHideTimer -= dt;
      if (this.speechHideTimer <= 0) {
        this.speechBanner.classList.remove('visible');
      }
    }

    if (this.exportToastTimer > 0) {
      this.exportToastTimer -= dt;
      if (this.exportToastTimer <= 0) {
        this.bpExportToast.classList.remove('visible');
      }
    }

    // Periodic diagnostic terminal bars & telemetry ticker refresh
    this.terminalMetricsTimer += dt;
    if (this.terminalMetricsTimer >= 0.8) {
      this.terminalMetricsTimer = 0;
      if (this.blueprintView === 'terminal') {
        this.updateTerminalMetrics();
      }
    }
    this.tickerUpdateTimer += dt;
    if (this.tickerUpdateTimer >= 2.2) {
      this.tickerUpdateTimer = 0;
      this.updateTelemetryTicker();
    }

    // Animate interactive workflow blueprint graph, live screen mirror, or active artifact canvas
    if (this.blueprintView === 'graph' && this.screen === 'playing') {
      renderWorkflowBlueprintCanvas(
        this.workflowBpCanvas,
        this.agent.workflowGraph,
        this.selectedWorkflowNode,
        this.hoveredWorkflowNode,
        this.elapsed,
        this.blueprintExpanded
      );
    } else if (this.blueprintView === 'mirror' && this.screen === 'playing') {
      renderScreenMirrorCanvas(this.mirrorCanvas, this.agent.omni.mirror, this.elapsed);
    } else if (this.blueprintView === 'artifacts' && this.activeBlueprintCanvas) {
      const current = this.agent.artifacts.find((a) => a.id === this.activeArtifactId);
      if (current?.blueprint) {
        renderBlueprintCanvas(this.activeBlueprintCanvas, current.blueprint, this.elapsed);
      }
    } else if (this.blueprintView === 'artifacts' && this.activeChartCanvas) {
      const current = this.agent.artifacts.find((a) => a.id === this.activeArtifactId);
      if (current?.chartMetrics) {
        renderTelemetryChart(this.activeChartCanvas, current.chartMetrics);
      }
    }

    if (this.firewallModal.classList.contains('open')) {
      renderScreenMirrorCanvas(this.firewallPreviewCanvas, this.agent.omni.mirror, this.elapsed, true);
    }

    if (this.agent.omni.media.playing && this.agent.omni.media.app !== 'None') {
      const m = this.agent.omni.media;
      const pct = m.durationSec > 0 ? Math.min(100, (m.progressSec / m.durationSec) * 100) : 0;
      this.mediaProgressFill.style.width = `${pct.toFixed(1)}%`;
      this.mediaTimeLabel.textContent = `${formatMediaTime(m.progressSec)} / ${formatMediaTime(m.durationSec)}`;
    }
  }

  private loop(time: number): void {
    requestAnimationFrame((t) => this.loop(t));
    this.timer.update(time);
    const dt = Math.min(this.timer.getDelta(), 0.05);

    if (!this.paused) {
      this.stepSimulation(dt);
    }
    this.coreScene.render();
    if (window.game) {
      window.game.state = this.getSnapshot();
    }
  }

  private registerGameHandle(): void {
    const handle: GameHandle = {
      state: this.getSnapshot(),
      sim: (seconds: number) => {
        const steps = Math.max(1, Math.round(seconds * 60));
        const dt = seconds / steps;
        for (let i = 0; i < steps; i++) {
          this.stepSimulation(dt);
        }
        handle.state = this.getSnapshot();
      },
      pause: () => {
        this.paused = true;
      },
      resume: () => {
        this.paused = false;
      },
      submitCommand: (cmd: string) => {
        if (this.screen !== 'playing') void this.enterWorkspace();
        this.agent.handleCommand(cmd);
        handle.state = this.getSnapshot();
      },
      triggerProactiveAlert: () => {
        if (this.screen !== 'playing') void this.enterWorkspace();
        this.agent.triggerProactiveAlert();
        handle.state = this.getSnapshot();
      },
      approvePending: () => {
        const ok = this.agent.resolveApproval(true);
        handle.state = this.getSnapshot();
        return ok;
      },
      rejectPending: () => {
        const ok = this.agent.resolveApproval(false);
        handle.state = this.getSnapshot();
        return ok;
      },
      toggleMediaPlay: () => {
        const playing = this.agent.toggleMediaPlayback();
        handle.state = this.getSnapshot();
        return playing;
      },
      nextMediaTrack: () => {
        this.agent.skipMediaTrack();
        handle.state = this.getSnapshot();
      },
      selectBlueprintNode: (id: WorkflowNodeId) => {
        this.selectBlueprintNode(id);
        handle.state = this.getSnapshot();
      },
      resetBlueprint: () => {
        this.agent.resetWorkflowGraph();
        handle.state = this.getSnapshot();
      },
      exportBlueprint: () => {
        const out = this.exportBlueprintJson();
        handle.state = this.getSnapshot();
        return out;
      },
      toggleBlueprintExpand: (force?: boolean) => {
        const expanded = this.toggleBlueprintExpand(force);
        handle.state = this.getSnapshot();
        return expanded;
      },
      setBlueprintView: (view: RightPanelView) => {
        this.setBlueprintView(view, true);
        handle.state = this.getSnapshot();
      },
      setPersonalityMode: (mode: PersonalityMode) => {
        this.applyPersonalityMode(mode, true);
        handle.state = this.getSnapshot();
      },
      saveCurrentProject: (name?: string) => {
        const item = this.agent.saveCurrentProject(name);
        handle.state = this.getSnapshot();
        return item;
      },
      loadArtifact: (id: string) => {
        const ok = this.agent.loadArtifact(id);
        handle.state = this.getSnapshot();
        return ok;
      },
      setMicSensitivity: (value: number) => {
        const sens = this.applyMicSensitivity(value);
        handle.state = this.getSnapshot();
        return sens;
      },
      setCoreScale: (scale: number) => {
        const next = this.coreScene.setCoreScale(scale);
        this.syncTransformUI();
        handle.state = this.getSnapshot();
        return next;
      },
      setCoreRotation: (rotX: number, rotY: number) => {
        this.coreScene.setCoreRotation(rotX, rotY);
        this.syncTransformUI();
        handle.state = this.getSnapshot();
      },
      resetCoreTransform: () => {
        this.coreScene.resetCoreTransform();
        this.syncTransformUI();
        handle.state = this.getSnapshot();
      },
      getLongTermMemories: () => this.agent.memory.getLongTermEntries(),
      clearLongTermMemory: () => {
        this.agent.memory.clearAllMemory();
        this.renderMemoryModalUI();
        handle.state = this.getSnapshot();
      },
    };
    window.game = handle;
  }
}

new SpatialCoreApp();
