import type { LongTermMemoryEntry, MemoryCategory, ShortTermTurn } from './types';

const LTM_STORAGE_KEY = 'knull_long_term_memory_v1';
const MAX_LTM_ENTRIES = 60;
const MAX_STM_TURNS = 8;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'your', 'have', 'what',
  'when', 'where', 'which', 'about', 'into', 'just', 'like', 'make', 'more',
  'some', 'them', 'then', 'there', 'they', 'will', 'would', 'could', 'should',
  'knull', 'please', 'can', 'you', 'are', 'was', 'were', 'been', 'being',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 3 && !STOP_WORDS.has(tok));
}

function nowIsoShort(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.toISOString().slice(0, 10)} ${hh}:${mm}`;
}

export class DualMemoryStore {
  private longTerm: LongTermMemoryEntry[] = [];
  private shortTerm: ShortTermTurn[] = [];
  private shortTermSummary = '';

  constructor() {
    this.longTerm = this.loadLongTerm();
    if (this.longTerm.length === 0) {
      this.seedDefaultMemories();
    }
  }

  private seedDefaultMemories(): void {
    this.longTerm = [
      {
        id: 'mem-seed-1',
        category: 'preference',
        content: 'Owner prefers concise, actionable English responses with verified steps.',
        tags: ['concise', 'english', 'verified', 'responses'],
        createdAt: nowIsoShort(),
        hits: 1,
      },
      {
        id: 'mem-seed-2',
        category: 'workflow',
        content: 'Critical actions (Delete, Execute, Send, Pay) always pause for Human-in-the-Loop confirmation.',
        tags: ['critical', 'delete', 'execute', 'send', 'approval', 'safety'],
        createdAt: nowIsoShort(),
        hits: 1,
      },
    ];
    this.persistLongTerm();
  }

  private loadLongTerm(): LongTermMemoryEntry[] {
    try {
      const raw = window.localStorage.getItem(LTM_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item): item is LongTermMemoryEntry =>
          Boolean(
            item &&
              typeof item === 'object' &&
              typeof (item as LongTermMemoryEntry).id === 'string' &&
              typeof (item as LongTermMemoryEntry).content === 'string' &&
              typeof (item as LongTermMemoryEntry).category === 'string'
          )
      );
    } catch {
      return [];
    }
  }

  private persistLongTerm(): void {
    try {
      window.localStorage.setItem(LTM_STORAGE_KEY, JSON.stringify(this.longTerm.slice(0, MAX_LTM_ENTRIES)));
    } catch {
      // Ignore storage quota / private mode restrictions
    }
  }

  public getLongTermEntries(): LongTermMemoryEntry[] {
    return this.longTerm.map((e) => ({ ...e, tags: [...e.tags] }));
  }

  public getShortTermTurns(): ShortTermTurn[] {
    return this.shortTerm.map((t) => ({ ...t }));
  }

  public getShortTermSummary(): string {
    return this.shortTermSummary;
  }

  public getCounts(): { longTerm: number; shortTerm: number } {
    return { longTerm: this.longTerm.length, shortTerm: this.shortTerm.length };
  }

  public addShortTermTurn(role: 'user' | 'assistant', content: string): void {
    const clean = content.trim().slice(0, 320);
    if (!clean) return;
    this.shortTerm.push({ role, content: clean, timestamp: nowIsoShort() });
    if (this.shortTerm.length > MAX_STM_TURNS) {
      const evicted = this.shortTerm.splice(0, 2);
      const snippet = evicted
        .map((t) => `${t.role === 'user' ? 'Owner' : 'kNull'}: ${t.content.slice(0, 72)}`)
        .join(' | ');
      this.shortTermSummary = this.shortTermSummary
        ? `${this.shortTermSummary}; ${snippet}`.slice(-380)
        : snippet.slice(-380);
    }
  }

  public addLongTermMemory(category: MemoryCategory, content: string): LongTermMemoryEntry | null {
    const clean = content.trim().replace(/\s+/g, ' ');
    if (clean.length < 4) return null;

    const lower = clean.toLowerCase();
    const existing = this.longTerm.find((m) => m.content.toLowerCase() === lower);
    if (existing) {
      existing.hits += 1;
      this.persistLongTerm();
      return existing;
    }

    const entry: LongTermMemoryEntry = {
      id: `mem-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      category,
      content: clean.slice(0, 220),
      tags: Array.from(new Set(tokenize(clean))).slice(0, 10),
      createdAt: nowIsoShort(),
      hits: 1,
    };
    this.longTerm.unshift(entry);
    if (this.longTerm.length > MAX_LTM_ENTRIES) {
      this.longTerm.length = MAX_LTM_ENTRIES;
    }
    this.persistLongTerm();
    return entry;
  }

  public deleteLongTermMemory(id: string): boolean {
    const idx = this.longTerm.findIndex((m) => m.id === id);
    if (idx === -1) return false;
    this.longTerm.splice(idx, 1);
    this.persistLongTerm();
    return true;
  }

  public clearAllMemory(): void {
    this.longTerm = [];
    this.shortTerm = [];
    this.shortTermSummary = '';
    try {
      window.localStorage.removeItem(LTM_STORAGE_KEY);
    } catch {
      // Ignore storage restrictions
    }
  }

  /**
   * Automatically extracts user preferences, key facts, or workflows from natural language.
   */
  public extractFromUserInput(text: string): LongTermMemoryEntry | null {
    const clean = text.trim();
    if (clean.length < 6) return null;

    // Explicit "remember that..." / "save to memory..."
    const rememberMatch = clean.match(/^(?:knull\s*,?\s*)?(?:please\s+)?(?:remember|note|save to memory)(?:\s+that)?\s+(.+)/i);
    if (rememberMatch && rememberMatch[1].trim().length >= 4) {
      const fact = rememberMatch[1].trim();
      const cat: MemoryCategory = /\b(prefer|like|love|hate|always|never|favorite)\b/i.test(fact)
        ? 'preference'
        : 'fact';
      return this.addLongTermMemory(cat, fact);
    }

    // Automatic preference detection
    const prefMatch = clean.match(/\b(?:i\s+prefer|i\s+always\s+use|my\s+favorite\s+\w+\s+is|please\s+always)\s+([^.!?]{4,120})/i);
    if (prefMatch) {
      return this.addLongTermMemory('preference', `Owner preference: ${prefMatch[0].trim()}`);
    }

    // Automatic key fact detection
    const factMatch = clean.match(/\b(?:my\s+project\s+is|i\s+am\s+building|my\s+stack\s+is|i\s+work\s+at|call\s+me)\s+([^.!?]{3,100})/i);
    if (factMatch) {
      return this.addLongTermMemory('fact', `Owner fact: ${factMatch[0].trim()}`);
    }

    return null;
  }

  public recordWorkflowMemory(summary: string): LongTermMemoryEntry | null {
    return this.addLongTermMemory('workflow', summary);
  }

  public recordMistakeResolution(mistake: string, resolution: string): LongTermMemoryEntry | null {
    return this.addLongTermMemory('mistake', `Avoid: ${mistake} -> Fix: ${resolution}`);
  }

  /**
   * Lightweight keyword/token similarity search over Long-Term Memory.
   */
  public search(query: string, limit = 3): LongTermMemoryEntry[] {
    const qTokens = tokenize(query);
    if (qTokens.length === 0) {
      return this.longTerm.slice(0, limit);
    }

    const scored = this.longTerm
      .map((entry) => {
        const hay = `${entry.content.toLowerCase()} ${entry.tags.join(' ')}`;
        let score = 0;
        for (const tok of qTokens) {
          if (entry.tags.includes(tok)) score += 3;
          else if (hay.includes(tok)) score += 1.5;
        }
        if (entry.category === 'mistake' && score > 0) score += 0.5;
        return { entry, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || b.entry.hits - a.entry.hits);

    const hits = scored.slice(0, limit).map((s) => {
      s.entry.hits += 1;
      return s.entry;
    });
    if (hits.length > 0) {
      this.persistLongTerm();
    }
    return hits;
  }

  /**
   * Builds a compact, token-efficient memory block for LLM prompts.
   */
  public buildCompactPromptContext(query: string): string {
    const relevant = this.search(query, 3);
    const parts: string[] = [];
    if (relevant.length > 0) {
      parts.push(
        `LTM: ${relevant.map((m) => `[${m.category}] ${m.content}`).join(' | ')}`
      );
    }
    if (this.shortTermSummary) {
      parts.push(`Session summary: ${this.shortTermSummary}`);
    }
    return parts.join('\n');
  }
}
