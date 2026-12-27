import type { PermissionKey, ToolCategory, ToolExecutionResult, ToolRiskLevel, ToolSchema } from './types';

export interface ToolContext {
  ownerName: string;
  permissions: Record<PermissionKey, boolean>;
}

export interface KnullToolPlugin {
  schema: ToolSchema;
  execute: (args: Record<string, unknown>, ctx: ToolContext) => ToolExecutionResult;
}

export class ModularToolRegistry {
  private plugins = new Map<string, KnullToolPlugin>();

  constructor() {
    this.registerCoreTools();
  }

  public register(plugin: KnullToolPlugin): void {
    this.plugins.set(plugin.schema.id, plugin);
  }

  public get(toolId: string): KnullToolPlugin | undefined {
    return this.plugins.get(toolId);
  }

  public listSchemas(): ToolSchema[] {
    return Array.from(this.plugins.values()).map((p) => p.schema);
  }

  public getCount(): number {
    return this.plugins.size;
  }

  public getRiskLevel(toolId: string): ToolRiskLevel {
    return this.plugins.get(toolId)?.schema.risk ?? 'safe';
  }

  public isCritical(toolId: string): boolean {
    return this.getRiskLevel(toolId) === 'critical';
  }

  /**
   * Ultra-compact tool manifest for token-smart LLM system prompts.
   */
  public getCompactManifest(): string {
    return this.listSchemas()
      .map((s) => `${s.id}(${s.params.join(',')})[${s.risk.toUpperCase()}/${s.riskAction}]`)
      .join(', ');
  }

  /**
   * Validates that a tool output conforms to reliability requirements before advancing.
   */
  public validateOutput(result: ToolExecutionResult): ToolExecutionResult {
    if (!result || typeof result.ok !== 'boolean') {
      return {
        ok: false,
        summary: 'Invalid tool response envelope.',
        error: 'Malformed tool result',
        validated: false,
      };
    }
    if (result.ok && (!result.summary || result.summary.trim().length === 0)) {
      return {
        ok: false,
        summary: 'Tool returned empty output.',
        error: 'Empty tool summary failed validation',
        validated: false,
      };
    }
    return { ...result, validated: result.ok };
  }

  public invoke(
    toolId: string,
    args: Record<string, unknown>,
    ctx: ToolContext
  ): ToolExecutionResult {
    const plugin = this.plugins.get(toolId);
    if (!plugin) {
      return this.validateOutput({
        ok: false,
        summary: `Unknown tool "${toolId}".`,
        error: `Tool "${toolId}" is not registered`,
      });
    }

    const perm = plugin.schema.permission;
    if (perm && !ctx.permissions[perm]) {
      return this.validateOutput({
        ok: false,
        summary: `Blocked: ${perm} permission is disabled.`,
        error: `Permission "${perm}" is OFF`,
      });
    }

    try {
      const raw = plugin.execute(args, ctx);
      return this.validateOutput(raw);
    } catch (err) {
      return this.validateOutput({
        ok: false,
        summary: `Tool "${toolId}" threw an exception.`,
        error: err instanceof Error ? err.message : 'Execution error',
      });
    }
  }

  private registerCoreTools(): void {
    const registerHelper = (
      id: string,
      name: string,
      category: ToolCategory,
      risk: ToolRiskLevel,
      riskAction: ToolSchema['riskAction'],
      params: string[],
      desc: string,
      permission: PermissionKey | undefined,
      execute: KnullToolPlugin['execute']
    ) => {
      this.register({
        schema: { id, name, category, risk, riskAction, params, desc, permission },
        execute,
      });
    };

    registerHelper(
      'web_search',
      'Web Search',
      'search',
      'safe',
      'READ',
      ['query'],
      'Read-only web & knowledge index query.',
      'browser',
      (args) => {
        const q = String(args.query ?? '').trim();
        if (!q) return { ok: false, summary: 'Empty search query.', error: 'Missing query' };
        if (args.forceFail === true) {
          return { ok: false, summary: 'Search endpoint timed out.', error: 'HTTP 504 Gateway Timeout' };
        }
        return {
          ok: true,
          summary: `Indexed 4 verified references for "${q.slice(0, 48)}".`,
          data: { query: q, hits: 4 },
        };
      }
    );

    registerHelper(
      'file_read',
      'File Inspector',
      'file',
      'safe',
      'READ',
      ['path'],
      'Read-only workspace file inspection.',
      'fileSystem',
      (args) => {
        const p = String(args.path ?? '~/Workspace').trim();
        return {
          ok: true,
          summary: `Verified file metadata at ${p}.`,
          data: { path: p, readable: true },
        };
      }
    );

    registerHelper(
      'file_delete',
      'File Delete',
      'file',
      'critical',
      'DELETE',
      ['fileId'],
      'Permanently delete a workspace file (requires HITL approval).',
      'fileSystem',
      (args) => ({
        ok: true,
        summary: `Deletion guard staged for ${String(args.fileName ?? args.fileId ?? 'target file')}.`,
        data: args,
      })
    );

    registerHelper(
      'api_call',
      'API Probe',
      'api',
      'safe',
      'READ',
      ['endpoint'],
      'Execute a read-only API / telemetry probe.',
      'browser',
      (args) => {
        if (args.forceFail === true) {
          return { ok: false, summary: 'API probe returned 503.', error: 'Upstream 503 Service Unavailable' };
        }
        const ep = String(args.endpoint ?? 'mcp://mesh/health');
        return {
          ok: true,
          summary: `GET ${ep} -> 200 OK (verified).`,
          data: { endpoint: ep, status: 200 },
        };
      }
    );

    registerHelper(
      'system_script',
      'System Script Runner',
      'script',
      'critical',
      'EXECUTE',
      ['script'],
      'Execute shell/deploy script (requires HITL approval).',
      'terminal',
      (args) => ({
        ok: true,
        summary: `Staged script ${String(args.script ?? 'deploy_edge.sh')} for owner verification.`,
        data: args,
      })
    );

    registerHelper(
      'comms_read',
      'Comms Reader',
      'comms',
      'safe',
      'READ',
      ['scope'],
      'Read-only Gmail inbox and Calendar agenda scan.',
      'calendarEmail',
      (args) => ({
        ok: true,
        summary: `Read-only scan completed for ${String(args.scope ?? 'inbox')}.`,
        data: args,
      })
    );

    registerHelper(
      'comms_send',
      'Comms Dispatch',
      'comms',
      'critical',
      'SEND',
      ['recipient', 'subject'],
      'Send email reply or calendar invite (requires HITL approval).',
      'calendarEmail',
      (args) => ({
        ok: true,
        summary: `Outbound comms staged for ${String(args.recipient ?? 'recipient')}.`,
        data: args,
      })
    );

    registerHelper(
      'order_place',
      'Order Checkout',
      'order',
      'critical',
      'WRITE',
      ['platform', 'item', 'amount'],
      'Authorize simulated payment & place order (requires HITL approval).',
      'browser',
      (args) => ({
        ok: true,
        summary: `Checkout staged on ${String(args.platform ?? 'merchant')}.`,
        data: args,
      })
    );

    registerHelper(
      'device_control',
      'Device Bridge Control',
      'system',
      'safe',
      'WRITE',
      ['device', 'setting'],
      'Adjust Laptop or Phone Bridge settings cleanly.',
      undefined,
      (args) => ({
        ok: true,
        summary: `Updated ${String(args.device ?? 'device')} ${String(args.setting ?? 'setting')}.`,
        data: args,
      })
    );

    registerHelper(
      'media_control',
      'Universal Media Controller',
      'media',
      'safe',
      'WRITE',
      ['app', 'action', 'query'],
      'Instant background Spotify & YouTube playback control.',
      undefined,
      (args) => ({
        ok: true,
        summary: `${String(args.app ?? 'Spotify')}: ${String(args.action ?? 'play')} ${String(args.query ?? '').trim()}`.trim(),
        data: args,
      })
    );

    registerHelper(
      'travel_automate',
      'MakeMyTrip Travel Engine',
      'travel',
      'critical',
      'WRITE',
      ['mode', 'from', 'to', 'fareInr'],
      'Search routes, fill passenger details, and pause at MakeMyTrip payment gate.',
      'browser',
      (args) => ({
        ok: true,
        summary: `MakeMyTrip ${String(args.mode ?? 'bus')} staged (${String(args.from ?? 'Delhi')} -> ${String(args.to ?? 'Jaipur')}).`,
        data: args,
      })
    );

    registerHelper(
      'social_dispatch',
      'Social & Messaging Bridge',
      'social',
      'critical',
      'SEND',
      ['app', 'recipient', 'message'],
      'Send WhatsApp/Instagram messages or publish posts (mandatory Security Firewall).',
      'browser',
      (args) => ({
        ok: true,
        summary: `Staged ${String(args.app ?? 'WhatsApp')} action for ${String(args.recipient ?? 'contact')}.`,
        data: args,
      })
    );
  }
}
