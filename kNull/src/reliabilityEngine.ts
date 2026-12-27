import type {
  LiveStatusPillState,
  ModelRouteTier,
  ReliabilityPhase,
  ToolExecutionResult,
  ToolRiskLevel,
} from './types';

export interface ToolCallAudit {
  step: number;
  toolId: string;
  signature: string;
  ok: boolean;
  error?: string;
}

export interface LoopGuardCheck {
  allowed: boolean;
  reason?: 'duplicate_call' | 'repeated_failure' | 'max_steps';
  analysis?: string;
  alternativeAction?: string;
}

const DEFAULT_MAX_STEPS = 6;

export class ReliabilityEngine {
  public phase: ReliabilityPhase = 'idle';
  public label = 'Standby — Ready for command';
  public stepCount = 0;
  public maxSteps = DEFAULT_MAX_STEPS;
  public totalLoopBreakerTrips = 0;
  public loopBreakerTripped = false;
  public routeTier: ModelRouteTier = 'fast';
  public routeModel = 'kNull-Fast';
  public riskBadge: 'SAFE' | 'CRITICAL' | null = null;

  private callHistory: ToolCallAudit[] = [];
  private failureCounts = new Map<string, number>();
  private seenSignatures = new Set<string>();
  private onChange?: (state: LiveStatusPillState) => void;

  constructor(onChange?: (state: LiveStatusPillState) => void) {
    this.onChange = onChange;
  }

  public setOnChange(cb: (state: LiveStatusPillState) => void): void {
    this.onChange = cb;
  }

  public beginTask(
    taskLabel: string,
    routeTier: ModelRouteTier,
    routeModel: string,
    risk?: ToolRiskLevel
  ): void {
    this.stepCount = 0;
    this.callHistory = [];
    this.failureCounts.clear();
    this.seenSignatures.clear();
    this.loopBreakerTripped = false;
    this.routeTier = routeTier;
    this.routeModel = routeModel;
    this.riskBadge = risk ? (risk === 'critical' ? 'CRITICAL' : 'SAFE') : null;
    this.setPhase('planning', `Planning: ${taskLabel.slice(0, 44)}`);
  }

  public setRoute(tier: ModelRouteTier, model: string): void {
    this.routeTier = tier;
    this.routeModel = model;
    this.emit();
  }

  public setPhase(phase: ReliabilityPhase, label: string, risk?: ToolRiskLevel | null): void {
    this.phase = phase;
    this.label = label;
    if (risk !== undefined) {
      this.riskBadge = risk === null ? null : risk === 'critical' ? 'CRITICAL' : 'SAFE';
    }
    this.emit();
  }

  private hashCall(toolId: string, args: Record<string, unknown>): string {
    const keys = Object.keys(args).sort();
    const pairs = keys.map((k) => `${k}=${String(args[k])}`).join('&');
    return `${toolId}::${pairs}`;
  }

  /**
   * Step-Counter & Loop Breaker:
   * Halts if max steps exceeded, exact same tool call is repeated, or a tool has failed twice.
   */
  public checkBeforeToolCall(toolId: string, args: Record<string, unknown>): LoopGuardCheck {
    const sig = this.hashCall(toolId, args);

    if (this.stepCount >= this.maxSteps) {
      return this.tripBreaker(
        'max_steps',
        `Step limit (${this.maxSteps}) reached during "${toolId}".`,
        'Switch to concise local synthesis or ask owner for narrower scope.'
      );
    }

    if (this.seenSignatures.has(sig)) {
      return this.tripBreaker(
        'duplicate_call',
        `Duplicate tool call detected (${toolId} with identical arguments).`,
        'Halting repeated call and pivoting to cached/alternative strategy.'
      );
    }

    const fails = this.failureCounts.get(toolId) ?? 0;
    if (fails >= 2) {
      return this.tripBreaker(
        'repeated_failure',
        `Tool "${toolId}" failed ${fails} consecutive times.`,
        'Halting retries, logging mistake to Long-Term Memory, and switching to fallback.'
      );
    }

    return { allowed: true };
  }

  public recordToolResult(
    toolId: string,
    args: Record<string, unknown>,
    result: ToolExecutionResult
  ): LoopGuardCheck {
    this.stepCount += 1;
    const sig = this.hashCall(toolId, args);
    this.seenSignatures.add(sig);

    this.callHistory.push({
      step: this.stepCount,
      toolId,
      signature: sig,
      ok: result.ok && result.validated !== false,
      error: result.error,
    });

    if (!result.ok || result.validated === false) {
      const nextFails = (this.failureCounts.get(toolId) ?? 0) + 1;
      this.failureCounts.set(toolId, nextFails);
      if (nextFails >= 2) {
        return this.tripBreaker(
          'repeated_failure',
          `Tool "${toolId}" failed twice (${result.error ?? result.summary}).`,
          'Switching to verified local fallback and archiving resolution in Long-Term Memory.'
        );
      }
      this.setPhase('executing', `Retrying ${toolId} with fallback parameters...`);
      return { allowed: true };
    }

    this.failureCounts.set(toolId, 0);
    return { allowed: true };
  }

  private tripBreaker(
    reason: LoopGuardCheck['reason'],
    analysis: string,
    alternativeAction: string
  ): LoopGuardCheck {
    this.loopBreakerTripped = true;
    this.totalLoopBreakerTrips += 1;
    this.setPhase('recovered', `Loop Breaker: ${analysis.slice(0, 46)}`);
    return {
      allowed: false,
      reason,
      analysis,
      alternativeAction,
    };
  }

  public complete(summaryLabel = 'Verified & locked in'): void {
    this.setPhase('complete', summaryLabel);
  }

  public resetToIdle(): void {
    this.phase = 'idle';
    this.label = 'Standby — Ready for command';
    this.riskBadge = null;
    this.loopBreakerTripped = false;
    this.emit();
  }

  public getStatusPillState(): LiveStatusPillState {
    const trail = ['PLAN', 'MEMORY', 'EXECUTE', 'VERIFY'];
    return {
      phase: this.phase,
      label: this.label,
      trail,
      stepCount: this.stepCount,
      maxSteps: this.maxSteps,
      routeTier: this.routeTier,
      routeModel: this.routeModel,
      loopBreakerTripped: this.loopBreakerTripped,
      riskBadge: this.riskBadge,
    };
  }

  public getCallHistory(): ToolCallAudit[] {
    return this.callHistory.map((c) => ({ ...c }));
  }

  private emit(): void {
    this.onChange?.(this.getStatusPillState());
  }
}
