import type { AiSourceId, CodeBlockSnippet, PermissionKey, PermissionSettings } from './types';

export interface QaContext {
  ownerName: string;
  latencyMs: number;
  memoryNodes: number;
  score: number;
  artifactsCount: number;
  permissions: PermissionSettings;
  workflowTitle: string;
}

export interface QaResolution {
  isQuestion: boolean;
  topic: string;
  answer: string;
  spokenAnswer: string;
  requiredPermission: PermissionKey | null;
  requiresApproval: boolean;
  approvalTitle?: string;
  approvalDescription?: string;
  confidence: number;
  codeBlocks?: CodeBlockSnippet[];
  source?: AiSourceId | 'claude';
}

const QUESTION_STARTERS =
  /^(what|how|why|who|where|when|which|can|could|would|should|is|are|do|does|did|will|explain|tell me|describe|define|compare|summarize|list|show me|help|write|code|debug|fix|solve|plan|create|give me|calculate|convert)\b/i;

export function isQuestionInput(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (trimmed.endsWith('?')) return true;
  if (QUESTION_STARTERS.test(trimmed)) return true;
  if (/\b(ask knull|question|q&a|explain how|what is|how do|how does|help me|code|bug|error|daily|schedule|workout|budget|recipe|study)\b/i.test(trimmed)) {
    return true;
  }
  return false;
}

function trySafeArithmetic(text: string): string | null {
  const match = text.match(/(-?\d+(?:\.\d+)?)\s*([+\-*/x×])\s*(-?\d+(?:\.\d+)?)/i);
  if (!match) return null;
  const a = Number.parseFloat(match[1]);
  const op = match[2].toLowerCase();
  const b = Number.parseFloat(match[3]);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  let result: number;
  if (op === '+') result = a + b;
  else if (op === '-') result = a - b;
  else if (op === '*' || op === 'x' || op === '×') result = a * b;
  else if (op === '/') {
    if (b === 0) return 'Division by zero is undefined.';
    result = a / b;
  } else {
    return null;
  }
  const formatted = Number.isInteger(result) ? String(result) : result.toFixed(4).replace(/\.?0+$/, '');
  return `${a} ${op === 'x' ? '×' : op} ${b} = ${formatted}`;
}

export function resolveQaQuery(rawQuestion: string, ctx: QaContext): QaResolution {
  const q = rawQuestion.trim();
  const lower = q.toLowerCase();

  // 0. Quick arithmetic evaluation
  if (/\b(calc|calculate|what is|solve|=)\b/i.test(lower) || /^\s*-?\d+(\.\d+)?\s*[+\-*/x×]\s*-?\d+/.test(q)) {
    const mathAnswer = trySafeArithmetic(q);
    if (mathAnswer) {
      return {
        isQuestion: true,
        topic: 'Quick Calculation',
        answer: `Result: ${mathAnswer}`,
        spokenAnswer: `The result is ${mathAnswer}.`,
        requiredPermission: null,
        requiresApproval: false,
        confidence: 0.99,
        source: 'local',
      };
    }
  }

  // Check if the question asks to perform a high-stakes / gated action
  const asksToDeleteOrModify =
    /\b(delete|wipe|purge|reset|override|modify|patch|restart|shutdown)\b/i.test(lower);
  const asksAboutEmailOrCalendar =
    /\b(email|mail|inbox|calendar|meeting|agenda)\b/i.test(lower);
  const asksAboutFiles =
    /\b(workspace|repo|codebase|source files|disk|directory)\b/i.test(lower);
  const asksAboutTerminal =
    /\b(terminal|shell|bash|deploy|server|cluster|process|cpu|logs)\b/i.test(lower);
  const asksAboutWeb =
    /\b(browse|latest news|live weather|scrape)\b/i.test(lower);

  // 1. High-stakes gated action framed as a question
  if (asksToDeleteOrModify && (asksAboutFiles || asksAboutTerminal)) {
    const perm: PermissionKey = asksAboutTerminal ? 'terminal' : 'fileSystem';
    return {
      isQuestion: true,
      topic: 'Gated System Action',
      answer: `Yes, I can execute "${q}", but this modifies live ${perm === 'terminal' ? 'terminal/runtime' : 'workspace file'} state. Owner approval is required before execution proceeds.`,
      spokenAnswer: `I can handle that, ${ctx.ownerName}, but it modifies live system state and requires your approval first.`,
      requiredPermission: perm,
      requiresApproval: true,
      approvalTitle: `Approve Requested Action`,
      approvalDescription: `Knull is ready to execute your requested action: "${q}". Confirm to proceed under ${perm === 'terminal' ? 'Terminal Execution' : 'File System'} permissions.`,
      confidence: 0.96,
      source: 'local',
    };
  }

  // 2. Coding & Software Engineering Local Fallback (with real copyable code snippets!)
  if (/\b(python|py|pandas|flask|fastapi|def )\b/i.test(lower)) {
    const snippet = `def solve_task(items: list[str]) -> dict[str, int]:
    """Clean, typed Python helper with frequency count."""
    counts: dict[str, int] = {}
    for item in items:
        key = item.strip().lower()
        if key:
            counts[key] = counts.get(key, 0) + 1
    return dict(sorted(counts.items(), key=lambda kv: kv[1], reverse=True))

if __name__ == "__main__":
    print(solve_task(["Knull", "core", "knull", "ai"]))`;
    return {
      isQuestion: true,
      topic: 'Python Coding',
      answer: `Here is a clean, typed Python pattern for your task. Connect your Claude API key in AI SETTINGS for custom, multi-file Python generation tailored to your exact specs.\n\n\`\`\`python\n${snippet}\n\`\`\``,
      spokenAnswer: `I prepared a clean Python template and saved it to your Artifact Vault. Plug in your Claude API key in AI Settings for full custom code generation.`,
      requiredPermission: null,
      requiresApproval: false,
      confidence: 0.92,
      codeBlocks: [{ language: 'python', code: snippet }],
      source: 'local',
    };
  }

  if (/\b(react|component|hook|usestate|useeffect)\b/i.test(lower)) {
    const snippet = `import { useState, useEffect } from 'react';

export function TaskTimer({ initialSeconds = 1500 }: { initialSeconds?: number }) {
  const [seconds, setSeconds] = useState(initialSeconds);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!running || seconds <= 0) return;
    const id = setInterval(() => setSeconds((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [running, seconds]);

  return (
    <button onClick={() => setRunning((r) => !r)}>
      {running ? 'Pause' : 'Start'} ({Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')})
    </button>
  );
}`;
    return {
      isQuestion: true,
      topic: 'React & Hooks',
      answer: `Always clean up intervals/subscriptions inside useEffect's return function and use functional state updates (s => s - 1) to avoid stale closures:\n\n\`\`\`tsx\n${snippet}\n\`\`\``,
      spokenAnswer: `I placed a clean React hook example with proper effect cleanup in your Artifact Vault.`,
      requiredPermission: null,
      requiresApproval: false,
      confidence: 0.93,
      codeBlocks: [{ language: 'tsx', code: snippet }],
      source: 'local',
    };
  }

  if (/\b(async|await|promise|fetch|api|typescript|javascript|js|ts|function|code|debug|bug|error|fix|algorithm|sort|binary search)\b/i.test(lower)) {
    const isDebug = /\b(debug|bug|error|fix|crash|undefined|null)\b/i.test(lower);
    const snippet = isDebug
      ? `// Defensive TypeScript pattern with error context
export async function safeFetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(\`HTTP \${res.status} on \${url}: \${body.slice(0, 140)}\`);
  }
  return (await res.json()) as T;
}`
      : `// Clean TypeScript async pipeline with retry & timeout
export async function withRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
    }
  }
  throw lastErr;
}`;
    return {
      isQuestion: true,
      topic: isDebug ? 'Debugging & Error Handling' : 'TypeScript / JS Coding',
      answer: isDebug
        ? `Debugging checklist: 1) Reproduce with minimal input, 2) Inspect the exact stack trace and null/undefined boundaries, 3) Guard async calls with status checks and typed errors. Here is a resilient pattern:\n\n\`\`\`typescript\n${snippet}\n\`\`\``
        : `Here is a production-ready TypeScript pattern with clean typing and retry handling. Connect your Claude API key in AI SETTINGS to generate custom code for any problem:\n\n\`\`\`typescript\n${snippet}\n\`\`\``,
      spokenAnswer: isDebug
        ? `Reproduce minimally, check null boundaries, and wrap async calls with explicit error checks. I saved a clean TypeScript snippet to your Artifact Vault.`
        : `I generated a clean TypeScript helper and saved it to your Artifact Vault. Connect your Claude API key in AI Settings for full AI coding assistance.`,
      requiredPermission: null,
      requiresApproval: false,
      confidence: 0.93,
      codeBlocks: [{ language: 'typescript', code: snippet }],
      source: 'local',
    };
  }

  if (/\b(css|flexbox|grid|center|layout|responsive)\b/i.test(lower)) {
    const snippet = `.responsive-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 1rem;
  align-items: stretch;
}`;
    return {
      isQuestion: true,
      topic: 'CSS Layout',
      answer: `For responsive cards without media-query boilerplate, use CSS Grid with auto-fit and minmax():\n\n\`\`\`css\n${snippet}\n\`\`\``,
      spokenAnswer: `Use CSS Grid with repeat auto-fit and minmax for effortless responsive layouts. Snippet saved in your Artifact Vault.`,
      requiredPermission: null,
      requiresApproval: false,
      confidence: 0.94,
      codeBlocks: [{ language: 'css', code: snippet }],
      source: 'local',
    };
  }

  if (/\b(sql|database|query|join|index|postgres)\b/i.test(lower)) {
    const snippet = `SELECT u.id, u.name, COUNT(o.id) AS total_orders
FROM users u
LEFT JOIN orders o ON o.user_id = u.id
WHERE u.active = TRUE
GROUP BY u.id, u.name
ORDER BY total_orders DESC
LIMIT 20;`;
    return {
      isQuestion: true,
      topic: 'SQL & Databases',
      answer: `Use explicit JOIN conditions, filter early with indexed WHERE columns, and aggregate cleanly:\n\n\`\`\`sql\n${snippet}\n\`\`\``,
      spokenAnswer: `I saved an indexed SQL aggregation pattern to your Artifact Vault.`,
      requiredPermission: null,
      requiresApproval: false,
      confidence: 0.93,
      codeBlocks: [{ language: 'sql', code: snippet }],
      source: 'local',
    };
  }

  // 3. Daily Life, Productivity, Fitness, Study, Finance & Planning
  if (/\b(daily|routine|schedule|productive|productivity|focus|procrastinat|time management|plan my day|study)\b/i.test(lower)) {
    return {
      isQuestion: true,
      topic: 'Daily Planning & Focus',
      answer:
        'High-clarity daily plan: 1) Pick 3 non-negotiable MITs (Most Important Tasks) before checking messages. 2) Run two 50-minute deep-work blocks with phone in another room, followed by 10-minute walks. 3) Batch emails/admin in one 30-minute afternoon window. 4) End with a 5-minute shutdown review for tomorrow.',
      spokenAnswer: `Pick three top priorities first, run two 50-minute deep-work blocks, batch messages in the afternoon, and close with a 5-minute review, ${ctx.ownerName}.`,
      requiredPermission: null,
      requiresApproval: false,
      confidence: 0.94,
      source: 'local',
    };
  }

  if (/\b(budget|money|save|saving|finance|invest|expense)\b/i.test(lower)) {
    return {
      isQuestion: true,
      topic: 'Personal Finance',
      answer:
        'A reliable baseline is the 50/30/20 framework: 50% essentials (housing, food, utilities), 30% flexible lifestyle, and 20% savings/debt payoff. Automate the 20% transfer on payday and build a 3–6 month emergency fund first.',
      spokenAnswer: `Start with the 50-30-20 budget split, automate your 20 percent savings on payday, and build a three to six month emergency fund.`,
      requiredPermission: null,
      requiresApproval: false,
      confidence: 0.93,
      source: 'local',
    };
  }

  if (/\b(workout|exercise|fitness|gym|sleep|health|diet|meal)\b/i.test(lower)) {
    return {
      isQuestion: true,
      topic: 'Health & Daily Habits',
      answer:
        'Core daily health stack: 7–8 hours of consistent sleep (same wake time daily), 25–40 minutes of resistance or brisk cardio 4x/week, protein + fiber at every meal, and 2+ liters of water. Consistency beats intensity.',
      spokenAnswer: `Anchor a consistent wake time, aim for four weekly workouts, prioritize protein and hydration, and optimize for consistency over intensity.`,
      requiredPermission: null,
      requiresApproval: false,
      confidence: 0.93,
      source: 'local',
    };
  }

  // 4. Calendar / Email Q&A (respects calendarEmail permission)
  if (asksAboutEmailOrCalendar) {
    if (!ctx.permissions.calendarEmail) {
      return {
        isQuestion: true,
        topic: 'Calendar & Email',
        answer:
          'Calendar & Email access is currently disabled in your Owner Permission Matrix. Enable Calendar & Email permissions to let me inspect schedules, check unread mail, or draft replies.',
        spokenAnswer: `Calendar and Email access is currently disabled, ${ctx.ownerName}. Enable it in Permissions if you want me to check your schedule.`,
        requiredPermission: 'calendarEmail',
        requiresApproval: false,
        confidence: 0.99,
        source: 'local',
      };
    }
    return {
      isQuestion: true,
      topic: 'Calendar & Email',
      answer:
        'Your next priority item is the Spatial Core Architecture Sync at 10:30 local time, followed by your 13:00 HUD Design Check-in. Open the COMMS tab to inspect unread emails or book a meeting.',
      spokenAnswer: `Your next priority is the Spatial Core Architecture Sync at 10:30, ${ctx.ownerName}.`,
      requiredPermission: 'calendarEmail',
      requiresApproval: false,
      confidence: 0.95,
      source: 'local',
    };
  }

  // 5. Questions about Knull's own architecture / spatial core / capabilities
  if (
    /\b(knull|spatial core|architecture|how do you work|what can you do|capabilities|core work|orb|waveform|hand track|gesture)\b/i.test(
      lower
    )
  ) {
    return {
      isQuestion: true,
      topic: 'Spatial Core Architecture',
      answer:
        'Knull Spatial Core runs a 5-node autonomous pipeline (Trigger → Planner → Subagent → Executor → Output) backed by an audio-reactive 3D kinetic orb, live webcam hand-gesture controls, and Claude AI BYOK integration. Open AI SETTINGS to plug in your Claude API key for live AI answers.',
      spokenAnswer: `I run a five-node autonomous pipeline with a kinetic core orb, webcam hand-gesture controls, and Claude AI integration, ${ctx.ownerName}.`,
      requiredPermission: null,
      requiresApproval: false,
      confidence: 0.99,
      source: 'local',
    };
  }

  // 6. Questions about Permissions / Security / Safety Gate
  if (/\b(permission|security|safety|approval|gate|matrix|trust|safe)\b/i.test(lower)) {
    const enabled = [
      ctx.permissions.fileSystem ? 'File System' : null,
      ctx.permissions.terminal ? 'Terminal' : null,
      ctx.permissions.browser ? 'Browser' : null,
      ctx.permissions.calendarEmail ? 'Calendar & Email' : null,
    ].filter(Boolean);
    const gateStatus = ctx.permissions.requireApproval ? 'ACTIVE (1-click owner confirmation)' : 'BYPASSED (auto-execute)';
    return {
      isQuestion: true,
      topic: 'Permission & Safety Matrix',
      answer: `Active permissions (${enabled.length}/4): ${enabled.length ? enabled.join(', ') : 'None'}. Human-in-the-Loop Safety Gate is ${gateStatus}. You can toggle any capability live in the PERMS panel.`,
      spokenAnswer: `You have ${enabled.length} of 4 permissions active, and the human approval safety gate is ${ctx.permissions.requireApproval ? 'active' : 'off'}.`,
      requiredPermission: null,
      requiresApproval: false,
      confidence: 0.99,
      source: 'local',
    };
  }

  // 7. Questions about Artifacts / Vault / Projects / Blueprints
  if (/\b(artifact|vault|saved|project|projects|storage|blueprint)\b/i.test(lower)) {
    return {
      isQuestion: true,
      topic: 'Artifact Vault',
      answer: `The Artifact Vault currently stores ${ctx.artifactsCount} item${ctx.artifactsCount === 1 ? '' : 's'} (blueprints, Q&A answers, code snippets, and saved projects) persisted across sessions. Open the ARTIFACTS tab to filter, copy code, or reload blueprints.`,
      spokenAnswer: `Your Artifact Vault holds ${ctx.artifactsCount} stored items, including blueprints, answers, and saved projects.`,
      requiredPermission: null,
      requiresApproval: false,
      confidence: 0.98,
      source: 'local',
    };
  }

  // 8. Questions about Workspace Telemetry / Status / Performance
  if (/\b(latency|memory|nodes|status|health|telemetry|performance|tasks|score|stats)\b/i.test(lower)) {
    return {
      isQuestion: true,
      topic: 'Core Telemetry',
      answer: `Spatial Core is nominal: sync latency is ${ctx.latencyMs}ms, ${ctx.memoryNodes.toLocaleString()} memory nodes are indexed, ${ctx.score} workflow tasks have been completed, and the active graph is "${ctx.workflowTitle}".`,
      spokenAnswer: `Core telemetry is nominal at ${ctx.latencyMs} milliseconds latency with ${ctx.memoryNodes} indexed memory nodes.`,
      requiredPermission: null,
      requiresApproval: false,
      confidence: 0.98,
      source: 'local',
    };
  }

  // 9. File System Q&A (respects fileSystem permission)
  if (asksAboutFiles) {
    if (!ctx.permissions.fileSystem) {
      return {
        isQuestion: true,
        topic: 'File System Query',
        answer:
          'File System Access is disabled in your Owner Permission Matrix. Enable File System Access to allow Knull to inspect workspace modules, schematics, and project files.',
        spokenAnswer: `File System access is currently off, ${ctx.ownerName}. Enable it in Permissions so I can inspect workspace files.`,
        requiredPermission: 'fileSystem',
        requiresApproval: false,
        confidence: 0.99,
        source: 'local',
      };
    }
    return {
      isQuestion: true,
      topic: 'Workspace Files',
      answer:
        'The workspace is organized into modular TypeScript systems: coreScene (3D kinetic orb), handTracker (webcam finger/palm gestures), aiClient (Claude API BYOK), knullAgent (autonomous DAG planner & Q&A), workflowBlueprint, audioEngine, and the persistent Artifact Vault.',
      spokenAnswer: `Your workspace contains modular TypeScript cores for the 3D orb, hand tracker, Claude AI client, agent planner, and Artifact Vault.`,
      requiredPermission: 'fileSystem',
      requiresApproval: false,
      confidence: 0.95,
      source: 'local',
    };
  }

  // 10. Terminal / Server / Deploy Q&A (respects terminal permission)
  if (asksAboutTerminal) {
    if (!ctx.permissions.terminal) {
      return {
        isQuestion: true,
        topic: 'Terminal & Runtime',
        answer:
          'Terminal Execution is currently disabled in your Owner Permission Matrix. Enable Terminal Execution to inspect live processes, run probes, or execute deployment scripts.',
        spokenAnswer: `Terminal execution is disabled, ${ctx.ownerName}. Enable it in Permissions to run live runtime queries.`,
        requiredPermission: 'terminal',
        requiresApproval: false,
        confidence: 0.99,
        source: 'local',
      };
    }
    return {
      isQuestion: true,
      topic: 'Terminal & Runtime',
      answer:
        'Sandboxed terminal execution is armed and healthy. Zero failed builds detected, edge cluster latency averages 16ms, and high-stakes scripts remain gated by 1-click owner approval.',
      spokenAnswer: `The sandboxed terminal is armed and healthy, with edge latency averaging 16 milliseconds.`,
      requiredPermission: 'terminal',
      requiresApproval: false,
      confidence: 0.94,
      source: 'local',
    };
  }

  // 11. Browser / Web research Q&A (respects browser permission)
  if (asksAboutWeb) {
    if (!ctx.permissions.browser) {
      return {
        isQuestion: true,
        topic: 'Web & Context Query',
        answer:
          'Browser Automation is disabled in your Owner Permission Matrix, so I cannot fetch live external web sources. Re-enable Browser Automation or plug in your Claude API key in AI SETTINGS.',
        spokenAnswer: `Browser automation is disabled, ${ctx.ownerName}. Enable it in Permissions or connect your Claude API key in AI Settings.`,
        requiredPermission: 'browser',
        requiresApproval: false,
        confidence: 0.99,
        source: 'local',
      };
    }
    return {
      isQuestion: true,
      topic: 'Context Synthesis',
      answer: `Using local vector memory for "${q.replace(/\?+$/, '')}": isolate your core goal, validate assumptions with small tests, and archive repeatable blueprints in the Vault. For live open-ended answers, connect your Claude API key in AI SETTINGS.`,
      spokenAnswer: `I synthesized a local summary for your query. Connect your Claude API key in AI Settings for full open-ended AI answers.`,
      requiredPermission: 'browser',
      requiresApproval: false,
      confidence: 0.91,
      source: 'local',
    };
  }

  // 12. General Knowledge / Open-Ended Local Fallback
  const cleanSubject = q
    .replace(/^(what is|what are|how does|how do|why does|why is|explain|tell me about|can you explain)\s+/i, '')
    .replace(/\?+$/, '')
    .trim();

  return {
    isQuestion: true,
    topic: cleanSubject ? cleanSubject.slice(0, 26) : 'Local Fallback Q&A',
    answer: `Local Core response for "${cleanSubject || q}": Break the problem into clear inputs, constraints, and desired output, then validate one small step at a time. Want live multi-model AI reasoning? Click AI SETTINGS to connect Claude, OpenAI, Gemini, or any custom OpenAI-compatible API.`,
    spokenAnswer: `Running in local fallback mode for ${cleanSubject || 'your question'}. Open AI Settings to connect Claude, OpenAI, Gemini, or any custom API.`,
    requiredPermission: null,
    requiresApproval: false,
    confidence: 0.88,
    source: 'local',
  };
}
