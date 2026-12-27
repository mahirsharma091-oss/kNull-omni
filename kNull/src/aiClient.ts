import type { AiProviderId, AiSettingsConfig, CodeBlockSnippet, ModelRouteTier, PersonalityMode } from './types';

const AI_CONFIG_STORAGE_KEY = 'knull_universal_ai_config_v2';
const LEGACY_CLAUDE_STORAGE_KEY = 'knull_claude_ai_config_v1';
const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';
const OPENAI_API_URL = 'https://api.openai.com/v1/chat/completions';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_CUSTOM_URL = 'https://openrouter.ai/api/v1/chat/completions';
const MAX_RAW_HISTORY_TURNS = 6;

export interface ProviderPreset {
  id: AiProviderId;
  name: string;
  shortTag: string;
  defaultModel: string;
  fastModel: string;
  reasoningModel: string;
  models: Array<{ id: string; label: string }>;
  keyPlaceholder: string;
  endpointHint: string;
  privacyNote: string;
}

export const AI_PROVIDER_PRESETS: Record<AiProviderId, ProviderPreset> = {
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    shortTag: 'CLAUDE',
    defaultModel: 'claude-sonnet-4-20250514',
    fastModel: 'claude-3-5-haiku-latest',
    reasoningModel: 'claude-sonnet-4-20250514',
    models: [
      { id: 'claude-sonnet-4-20250514', label: 'claude-sonnet-4-20250514' },
      { id: 'claude-3-5-sonnet-latest', label: 'claude-3-5-sonnet-latest' },
      { id: 'claude-3-5-haiku-latest', label: 'claude-3-5-haiku-latest' },
    ],
    keyPlaceholder: 'sk-ant-api03-...',
    endpointHint: 'api.anthropic.com',
    privacyNote:
      'Stored locally in your browser localStorage only. Requests go directly to api.anthropic.com via browser-access header.',
  },
  openai: {
    id: 'openai',
    name: 'OpenAI (ChatGPT)',
    shortTag: 'OPENAI',
    defaultModel: 'gpt-4o-mini',
    fastModel: 'gpt-4o-mini',
    reasoningModel: 'gpt-4o',
    models: [
      { id: 'gpt-4o-mini', label: 'gpt-4o-mini' },
      { id: 'gpt-4o', label: 'gpt-4o' },
      { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini' },
      { id: 'o3-mini', label: 'o3-mini' },
    ],
    keyPlaceholder: 'sk-proj-...',
    endpointHint: 'api.openai.com',
    privacyNote:
      'Stored locally in your browser localStorage only. Requests go directly to api.openai.com/v1/chat/completions.',
  },
  gemini: {
    id: 'gemini',
    name: 'Google (Gemini)',
    shortTag: 'GEMINI',
    defaultModel: 'gemini-2.5-flash',
    fastModel: 'gemini-2.5-flash',
    reasoningModel: 'gemini-2.5-pro',
    models: [
      { id: 'gemini-2.5-flash', label: 'gemini-2.5-flash' },
      { id: 'gemini-2.5-pro', label: 'gemini-2.5-pro' },
      { id: 'gemini-2.0-flash', label: 'gemini-2.0-flash' },
    ],
    keyPlaceholder: 'AIzaSy...',
    endpointHint: 'generativelanguage.googleapis.com',
    privacyNote:
      'Stored locally in your browser localStorage only. Requests go directly to Google Gemini generateContent API.',
  },
  custom: {
    id: 'custom',
    name: 'Custom (OpenAI-Compatible)',
    shortTag: 'CUSTOM',
    defaultModel: 'gpt-4o-mini',
    fastModel: 'gpt-4o-mini',
    reasoningModel: 'deepseek-chat',
    models: [
      { id: 'gpt-4o-mini', label: 'gpt-4o-mini' },
      { id: 'llama-3.3-70b-versatile', label: 'llama-3.3-70b-versatile' },
      { id: 'deepseek-chat', label: 'deepseek-chat' },
    ],
    keyPlaceholder: 'sk-... (API key or token)',
    endpointHint: 'Custom OpenAI-compatible URL',
    privacyNote:
      'Stored locally in your browser localStorage only. Compatible with OpenRouter, Groq, Together, DeepSeek, Ollama, or LM Studio.',
  },
};

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ModelRouteDecision {
  tier: ModelRouteTier;
  model: string;
  shortLabel: string;
  reason: string;
}

export interface AiQueryResult {
  ok: boolean;
  answer?: string;
  spokenSummary?: string;
  codeBlocks?: CodeBlockSnippet[];
  provider?: AiProviderId;
  providerLabel?: string;
  model?: string;
  routeTier?: ModelRouteTier;
  latencyMs?: number;
  error?: string;
}

export function classifyTaskComplexity(prompt: string): { tier: ModelRouteTier; reason: string } {
  const clean = prompt.trim();
  const lower = clean.toLowerCase();
  const complexSignals =
    /\b(architect|architecture|blueprint|debug|refactor|race condition|root cause|optimize|multi-step|pipeline|ci\/cd|strategy|roadmap|compare|benchmark|research|synthesize|security audit|deploy|migrate|design system|algorithm|proof)\b/i;

  if (complexSignals.test(lower) || clean.length >= 135 || (clean.match(/\band\b|\bthen\b/gi)?.length ?? 0) >= 2) {
    return { tier: 'reasoning', reason: 'Complex multi-step / technical planning' };
  }
  return { tier: 'fast', reason: 'Low-latency direct query / action' };
}

export type ClaudeQueryResult = AiQueryResult;

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
}

export function isValidProvider(val: unknown): val is AiProviderId {
  return val === 'anthropic' || val === 'openai' || val === 'gemini' || val === 'custom';
}

export function normalizeCustomEndpoint(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_CUSTOM_URL;
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  if (/\/v1$/i.test(trimmed)) return `${trimmed}/chat/completions`;
  return `${trimmed}/chat/completions`;
}

export function extractCodeBlocks(markdown: string): CodeBlockSnippet[] {
  const blocks: CodeBlockSnippet[] = [];
  const regex = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null = regex.exec(markdown);
  while (match !== null) {
    const language = (match[1] || 'text').trim().toLowerCase();
    const code = match[2].trim();
    if (code.length > 0) {
      blocks.push({ language, code });
    }
    match = regex.exec(markdown);
  }
  return blocks;
}

export function buildSpokenSummary(markdown: string, maxChars = 220): string {
  const withoutCode = markdown
    .replace(/```[\s\S]*?```/g, ' I have placed the code snippet in your Artifact Vault. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[#*_~>-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!withoutCode) {
    return 'Done. I have placed the full response and code in your Artifact Vault.';
  }
  if (withoutCode.length <= maxChars) return withoutCode;

  const sliced = withoutCode.slice(0, maxChars);
  const lastPeriod = Math.max(sliced.lastIndexOf('. '), sliced.lastIndexOf('! '), sliced.lastIndexOf('? '));
  if (lastPeriod > maxChars * 0.45) {
    return sliced.slice(0, lastPeriod + 1).trim();
  }
  return `${sliced.trim()}...`;
}

export class UniversalAiClient {
  private config: AiSettingsConfig;
  private history: ChatTurn[] = [];
  private conversationSummary = '';
  private verifiedConnected = false;

  constructor() {
    this.config = this.loadConfig();
  }

  private loadConfig(): AiSettingsConfig {
    const fallback: AiSettingsConfig = {
      provider: 'anthropic',
      apiKey: '',
      model: AI_PROVIDER_PRESETS.anthropic.defaultModel,
      baseUrl: DEFAULT_CUSTOM_URL,
      enabled: true,
      smartRouting: true,
    };
    try {
      const raw =
        window.localStorage.getItem(AI_CONFIG_STORAGE_KEY) ??
        window.localStorage.getItem(LEGACY_CLAUDE_STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw) as Partial<AiSettingsConfig>;
      const provider: AiProviderId = isValidProvider(parsed.provider) ? parsed.provider : 'anthropic';
      const defaultModel = AI_PROVIDER_PRESETS[provider].defaultModel;
      const model =
        typeof parsed.model === 'string' && parsed.model.trim().length > 0
          ? parsed.model.trim()
          : defaultModel;
      return {
        provider,
        apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '',
        model,
        baseUrl:
          typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim().length > 0
            ? parsed.baseUrl.trim()
            : DEFAULT_CUSTOM_URL,
        enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
        smartRouting: typeof parsed.smartRouting === 'boolean' ? parsed.smartRouting : true,
      };
    } catch {
      return fallback;
    }
  }

  public getConfig(): AiSettingsConfig {
    return { ...this.config };
  }

  public getProviderPreset(provider: AiProviderId = this.config.provider): ProviderPreset {
    return AI_PROVIDER_PRESETS[provider];
  }

  public isSmartRoutingEnabled(): boolean {
    return this.config.smartRouting !== false;
  }

  public updateConfig(next: Partial<AiSettingsConfig>): AiSettingsConfig {
    const provider: AiProviderId = isValidProvider(next.provider) ? next.provider : this.config.provider;
    const rawModel = typeof next.model === 'string' ? next.model.trim() : this.config.model;
    const model = rawModel.length > 0 ? rawModel : AI_PROVIDER_PRESETS[provider].defaultModel;
    const apiKey = typeof next.apiKey === 'string' ? next.apiKey.trim() : this.config.apiKey;
    const baseUrl =
      typeof next.baseUrl === 'string' && next.baseUrl.trim().length > 0
        ? next.baseUrl.trim()
        : this.config.baseUrl || DEFAULT_CUSTOM_URL;
    const enabled = typeof next.enabled === 'boolean' ? next.enabled : this.config.enabled;
    const smartRouting = typeof next.smartRouting === 'boolean' ? next.smartRouting : this.isSmartRoutingEnabled();

    if (
      provider !== this.config.provider ||
      apiKey !== this.config.apiKey ||
      model !== this.config.model ||
      baseUrl !== this.config.baseUrl
    ) {
      this.verifiedConnected = false;
    }

    this.config = { provider, apiKey, model, baseUrl, enabled, smartRouting };
    try {
      window.localStorage.setItem(AI_CONFIG_STORAGE_KEY, JSON.stringify(this.config));
    } catch {
      // Ignore storage quota / private mode restrictions
    }
    return this.getConfig();
  }

  public isActive(): boolean {
    if (!this.config.enabled) return false;
    if (this.config.provider === 'custom') {
      return this.config.baseUrl.trim().length > 0 && this.config.apiKey.trim().length > 0;
    }
    return this.config.apiKey.trim().length > 0;
  }

  public isVerifiedConnected(): boolean {
    return this.isActive() && this.verifiedConnected;
  }

  public getHistoryLength(): number {
    return this.history.length;
  }

  public getConversationSummary(): string {
    return this.conversationSummary;
  }

  public clearHistory(): void {
    this.history = [];
    this.conversationSummary = '';
  }

  /**
   * Quota-Smart Model Router:
   * Routes simple tasks to fast/lightweight models (Haiku / Flash / GPT-4o-mini)
   * and reserves heavy reasoning models only for complex multi-step planning.
   */
  public resolveModelRoute(prompt: string): ModelRouteDecision {
    const { tier, reason } = classifyTaskComplexity(prompt);
    const preset = this.getProviderPreset();

    if (!this.isActive()) {
      const localModel = tier === 'reasoning' ? 'kNull-Reasoner' : 'kNull-Fast';
      return {
        tier,
        model: localModel,
        shortLabel: tier === 'reasoning' ? 'REASONING • Local' : 'FAST • Local',
        reason,
      };
    }

    if (!this.isSmartRoutingEnabled() || this.config.provider === 'custom') {
      const m = this.config.model.trim() || preset.defaultModel;
      return {
        tier,
        model: m,
        shortLabel: `${tier.toUpperCase()} • ${m.slice(0, 18)}`,
        reason: this.isSmartRoutingEnabled() ? reason : 'Manual model override',
      };
    }

    const routedModel = tier === 'reasoning' ? preset.reasoningModel : preset.fastModel;
    const shortName = routedModel
      .replace('claude-3-5-', '')
      .replace('claude-', '')
      .replace('-latest', '')
      .replace('-20250514', '')
      .replace('gemini-2.5-', 'Gemini ')
      .replace('gpt-4o-mini', '4o-mini')
      .replace('gpt-4o', '4o');
    return {
      tier,
      model: routedModel,
      shortLabel: `${tier.toUpperCase()} • ${shortName}`,
      reason,
    };
  }

  private compactHistory(turns: ChatTurn[]): ChatTurn[] {
    if (turns.length <= MAX_RAW_HISTORY_TURNS) return turns;
    const older = turns.slice(0, turns.length - 4);
    const recent = turns.slice(-4);
    const digest = older
      .map((t) => `${t.role === 'user' ? 'U' : 'A'}:${t.content.replace(/\s+/g, ' ').slice(0, 64)}`)
      .join(' | ');
    this.conversationSummary = this.conversationSummary
      ? `${this.conversationSummary} | ${digest}`.slice(-360)
      : digest.slice(-360);
    return recent;
  }

  private buildSystemPrompt(
    ownerName: string,
    personality: PersonalityMode,
    memoryContext = '',
    toolManifest = ''
  ): string {
    const tone: Record<PersonalityMode, string> = {
      protocol: 'Tone: calm, tactical, crisp.',
      overclocked: 'Tone: energetic, decisive, fast.',
      analytical: 'Tone: structured, rigorous, edge-case aware.',
    };
    const lines = [
      `You are [kNull], an autonomous AI agent assisting ${ownerName} in English.`,
      `${tone[personality]} Follow Plan -> Execute -> Verify. Be concise, accurate, zero fluff. Use fenced code blocks when writing code.`,
    ];
    if (this.conversationSummary) {
      lines.push(`Prior summary: ${this.conversationSummary}`);
    }
    if (memoryContext) {
      lines.push(memoryContext);
    }
    if (toolManifest) {
      lines.push(`Tools: ${toolManifest}`);
    }
    return lines.join('\n');
  }

  private async dispatchRequest(
    cfg: AiSettingsConfig,
    systemPrompt: string,
    messages: ChatTurn[],
    maxTokens: number
  ): Promise<{ ok: boolean; text?: string; error?: string; status?: number }> {
    const provider = cfg.provider;
    const apiKey = cfg.apiKey.trim();
    const model = cfg.model.trim() || AI_PROVIDER_PRESETS[provider].defaultModel;

    if (provider === 'anthropic') {
      const response = await fetch(ANTHROPIC_API_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': ANTHROPIC_VERSION,
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          system: systemPrompt,
          messages,
        }),
      });
      if (!response.ok) {
        return { ok: false, status: response.status, error: await this.extractError(response) };
      }
      const data = (await response.json()) as {
        content?: Array<{ type: string; text?: string }>;
      };
      const text = (data.content ?? [])
        .filter((block) => block.type === 'text' && typeof block.text === 'string')
        .map((block) => block.text ?? '')
        .join('\n\n')
        .trim();
      return text ? { ok: true, text } : { ok: false, error: 'Empty response from Anthropic API.' };
    }

    if (provider === 'gemini') {
      const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: messages.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          })),
          generationConfig: { maxOutputTokens: maxTokens },
        }),
      });
      if (!response.ok) {
        return { ok: false, status: response.status, error: await this.extractError(response) };
      }
      const data = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = (data.candidates?.[0]?.content?.parts ?? [])
        .map((p) => p.text ?? '')
        .join('\n\n')
        .trim();
      return text ? { ok: true, text } : { ok: false, error: 'Empty response from Gemini API.' };
    }

    // OpenAI & Custom (OpenAI-compatible)
    const endpoint =
      provider === 'openai' ? OPENAI_API_URL : normalizeCustomEndpoint(cfg.baseUrl || DEFAULT_CUSTOM_URL);
    const headers: Record<string, string> = {
      'content-type': 'application/json',
    };
    if (apiKey) {
      headers.authorization = `Bearer ${apiKey}`;
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
      }),
    });
    if (!response.ok) {
      return { ok: false, status: response.status, error: await this.extractError(response) };
    }
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = (data.choices?.[0]?.message?.content ?? '').trim();
    return text ? { ok: true, text } : { ok: false, error: `Empty response from ${AI_PROVIDER_PRESETS[provider].name}.` };
  }

  private async extractError(response: Response): Promise<string> {
    let detail = `HTTP ${response.status}`;
    try {
      const errJson = (await response.json()) as {
        error?: { message?: string } | string;
        message?: string;
      };
      if (typeof errJson?.error === 'string') detail = errJson.error;
      else if (errJson?.error?.message) detail = errJson.error.message;
      else if (errJson?.message) detail = errJson.message;
    } catch {
      // Keep status code
    }
    return detail;
  }

  public async testConnection(override?: Partial<AiSettingsConfig>): Promise<ConnectionTestResult> {
    const provider: AiProviderId = isValidProvider(override?.provider) ? override.provider : this.config.provider;
    const preset = AI_PROVIDER_PRESETS[provider];
    const apiKey = (override?.apiKey ?? this.config.apiKey).trim();
    const model = (override?.model ?? this.config.model).trim() || preset.defaultModel;
    const baseUrl = (override?.baseUrl ?? this.config.baseUrl).trim() || DEFAULT_CUSTOM_URL;

    if (!apiKey) {
      return { ok: false, message: `Enter a ${preset.name} API key first.`, latencyMs: 0 };
    }

    const start = performance.now();
    try {
      const res = await this.dispatchRequest(
        { provider, apiKey, model, baseUrl, enabled: true },
        'Connectivity probe.',
        [{ role: 'user', content: 'Reply OK.' }],
        16
      );
      const latencyMs = Math.max(1, Math.round(performance.now() - start));

      if (!res.ok) {
        this.verifiedConnected = false;
        const msg =
          res.status === 401 || res.status === 403
            ? `Invalid API key (${res.error})`
            : `API error: ${res.error ?? 'Unknown error'}`;
        return { ok: false, message: msg, latencyMs };
      }

      this.verifiedConnected = true;
      return {
        ok: true,
        message: `Connected to ${preset.shortTag} • ${model} (${latencyMs}ms)`,
        latencyMs,
      };
    } catch (err) {
      const latencyMs = Math.max(1, Math.round(performance.now() - start));
      this.verifiedConnected = false;
      const msg = err instanceof Error ? err.message : 'Network request blocked';
      return {
        ok: false,
        message: `Direct browser fetch blocked or offline (${msg}). Local agent fallback remains active.`,
        latencyMs,
      };
    }
  }

  public async ask(
    prompt: string,
    ownerName: string,
    personality: PersonalityMode = 'protocol',
    opts?: { memoryContext?: string; toolManifest?: string }
  ): Promise<AiQueryResult> {
    if (!this.isActive()) {
      return { ok: false, error: 'External AI provider is not configured or disabled.' };
    }

    const preset = this.getProviderPreset();
    const route = this.resolveModelRoute(prompt);
    const routedConfig: AiSettingsConfig = { ...this.config, model: route.model };
    const userMsg: ChatTurn = { role: 'user', content: prompt };
    const messages = this.compactHistory([...this.history, userMsg]);
    const maxTokens = route.tier === 'reasoning' ? 1024 : 512;
    const start = performance.now();

    try {
      const res = await this.dispatchRequest(
        routedConfig,
        this.buildSystemPrompt(ownerName, personality, opts?.memoryContext, opts?.toolManifest),
        messages,
        maxTokens
      );
      const latencyMs = Math.max(1, Math.round(performance.now() - start));

      if (!res.ok || !res.text) {
        return {
          ok: false,
          provider: this.config.provider,
          providerLabel: preset.shortTag,
          model: route.model,
          routeTier: route.tier,
          error: res.error ?? 'Unknown AI error',
          latencyMs,
        };
      }

      this.verifiedConnected = true;
      const fullAnswer = res.text;
      const assistantMsg: ChatTurn = { role: 'assistant', content: fullAnswer };
      this.history = this.compactHistory([...messages, assistantMsg]);

      const codeBlocks = extractCodeBlocks(fullAnswer);
      const spokenSummary = buildSpokenSummary(fullAnswer);

      return {
        ok: true,
        answer: fullAnswer,
        spokenSummary,
        codeBlocks,
        provider: this.config.provider,
        providerLabel: preset.shortTag,
        model: route.model,
        routeTier: route.tier,
        latencyMs,
      };
    } catch (err) {
      const latencyMs = Math.max(1, Math.round(performance.now() - start));
      const msg = err instanceof Error ? err.message : 'Network error';
      return {
        ok: false,
        provider: this.config.provider,
        providerLabel: preset.shortTag,
        model: route.model,
        routeTier: route.tier,
        error: msg,
        latencyMs,
      };
    }
  }
}

export { UniversalAiClient as ClaudeAiClient };

