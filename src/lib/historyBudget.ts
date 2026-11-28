import type { IncomingMessage } from './routerEngine';

export const DEFAULT_HISTORY_TOKEN_BUDGET = 24_000;
export const MIN_RECENT_MESSAGES = 4;

export interface HistoryBudgetOptions {
  /** Maximum estimated token budget (system instruction + messages). Defaults to 24,000. */
  maxTokens?: number;
  /** Minimum number of most recent messages to preserve even if over budget. Defaults to 4. */
  minRecentMessages?: number;
}

export interface HistoryBudgetResult {
  messages: IncomingMessage[];
  /** Cheap chars/4 token estimate (systemInstruction + kept messages). */
  estimatedTokens: number;
  trimmedCount: number;
  budgetTokens: number;
}

/**
 * Cheap token estimator using the standard ~4 characters/token heuristic.
 * Always treat as an estimate, not exact tokenizer billing.
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

/**
 * Estimates tokens for a single conversation message (text + tool calls + attachments).
 */
export function estimateMessageTokens(msg: IncomingMessage): number {
  let tokens = 4; // per-message role/framing overhead estimate
  if (msg.content) {
    tokens += estimateTextTokens(msg.content);
  }
  if (msg.toolName) {
    tokens += estimateTextTokens(msg.toolName);
  }
  if (msg.toolCalls && msg.toolCalls.length > 0) {
    for (const tc of msg.toolCalls) {
      tokens += estimateTextTokens(tc.name);
      try {
        tokens += estimateTextTokens(JSON.stringify(tc.args ?? {}));
      } catch {
        tokens += 16;
      }
    }
  }
  if (msg.attachments && msg.attachments.length > 0) {
    // Fixed rough estimate per inline image/audio attachment rather than raw base64 chars
    tokens += msg.attachments.length * 256;
  }
  return tokens;
}

/**
 * Groups messages into atomic units so an assistant tool-call turn and its immediately
 * following tool-result messages are ALWAYS kept or dropped together (never orphaned).
 */
function groupAtomicTurns(messages: IncomingMessage[]): IncomingMessage[][] {
  const groups: IncomingMessage[][] = [];
  let i = 0;

  while (i < messages.length) {
    const msg = messages[i];
    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      const group: IncomingMessage[] = [msg];
      i++;
      while (i < messages.length && messages[i].role === 'tool') {
        group.push(messages[i]);
        i++;
      }
      groups.push(group);
      continue;
    }

    // If a stray tool message appears right after a group that already contains a tool call,
    // attach it; otherwise keep it standalone.
    groups.push([msg]);
    i++;
  }

  return groups;
}

/**
 * Trims oldest conversation messages to fit within a token budget (default ~24,000 estimated
 * tokens including `systemInstruction`) while:
 * 1. Always keeping at least the last `minRecentMessages` (default 4) messages even if over budget.
 * 2. Never splitting an assistant tool-call / tool-result pair.
 */
export function applyHistoryTokenBudget(
  messages: IncomingMessage[],
  systemInstruction: string,
  options: HistoryBudgetOptions = {}
): HistoryBudgetResult {
  const budgetTokens = options.maxTokens ?? DEFAULT_HISTORY_TOKEN_BUDGET;
  const minRecent = Math.max(0, options.minRecentMessages ?? MIN_RECENT_MESSAGES);
  const systemTokens = estimateTextTokens(systemInstruction);

  if (messages.length === 0) {
    return {
      messages: [],
      estimatedTokens: systemTokens,
      trimmedCount: 0,
      budgetTokens,
    };
  }

  const groups = groupAtomicTurns(messages);
  const selectedGroups: IncomingMessage[][] = [];
  let keptMessageCount = 0;
  let usedTokens = systemTokens;

  for (let idx = groups.length - 1; idx >= 0; idx--) {
    const group = groups[idx];
    const groupTokens = group.reduce((sum, m) => sum + estimateMessageTokens(m), 0);

    const fitsBudget = usedTokens + groupTokens <= budgetTokens;
    const needsFloor = keptMessageCount < minRecent;

    if (fitsBudget || needsFloor) {
      selectedGroups.push(group);
      usedTokens += groupTokens;
      keptMessageCount += group.length;
    } else {
      // Trim oldest first — stop once oldest boundary exceeds budget and floor is met
      break;
    }
  }

  selectedGroups.reverse();
  const kept = selectedGroups.flat();

  return {
    messages: kept,
    estimatedTokens: usedTokens,
    trimmedCount: messages.length - kept.length,
    budgetTokens,
  };
}
