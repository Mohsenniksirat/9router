import type { RouteAttemptSummary } from '../types';

export type ModelSectionStatus = 'answered' | 'failed' | 'stopped';

export interface ExtractedThinkingResult {
  thinking: string;
  answer: string;
  isThinkingStreaming: boolean;
}

export interface ModelAttemptSection {
  id: string;
  index: number;
  providerId: string;
  providerName: string;
  model: string;
  status: ModelSectionStatus;
  latencyMs: number;
  httpStatus?: number;
  error?: string;
  isPrimary: boolean;
  content: string;
  thinking: string;
  isThinkingStreaming: boolean;
  tokens?: number;
}

export interface AttemptGroupingResult {
  isMultiAttempt: boolean;
  sections: ModelAttemptSection[];
}

interface GeminiLikePart {
  text?: unknown;
  thought?: unknown;
}

const COMPLETE_THINK_REGEX = /<(think|thinking|thought)>([\s\S]*?)<\/\1>/gi;
const OPEN_THINK_REGEX = /<(think|thinking|thought)>([\s\S]*)$/i;

/**
 * Extracts reasoning / thought content from:
 * 1. Gemini `rawModelParts` (`{ thought: true, text: "..." }` parts separated from regular answer parts)
 * 2. Explicit reasoning strings (`reasoning_content` / `reasoning` / `thinking`)
 * 3. OpenAI-compatible inline `<think>...</think>`, `<thinking>...</thinking>`, `<thought>...</thought>` tags
 *    (including in-flight unclosed tags during streaming).
 *
 * Guarantees thinking content is never mixed into the returned `answer` text.
 */
export function extractThinkingAndAnswer(
  rawText: string,
  options?: {
    rawModelParts?: unknown[];
    explicitThinking?: string;
  }
): ExtractedThinkingResult {
  const thinkingChunks: string[] = [];
  let workingAnswer = rawText || '';
  let isThinkingStreaming = false;

  if (options?.explicitThinking && options.explicitThinking.trim()) {
    thinkingChunks.push(options.explicitThinking.trim());
  }

  // 1. Gemini native thought parts in rawModelParts
  if (Array.isArray(options?.rawModelParts) && options.rawModelParts.length > 0) {
    const geminiThoughtParts: string[] = [];
    const geminiAnswerParts: string[] = [];
    let foundGeminiThoughtFlag = false;

    for (const rawPart of options.rawModelParts) {
      if (!rawPart || typeof rawPart !== 'object') continue;
      const part = rawPart as GeminiLikePart;
      if (typeof part.text !== 'string' || part.text.length === 0) continue;
      if (part.thought === true) {
        foundGeminiThoughtFlag = true;
        geminiThoughtParts.push(part.text);
      } else {
        geminiAnswerParts.push(part.text);
      }
    }

    if (foundGeminiThoughtFlag) {
      const joinedThoughts = geminiThoughtParts.join('').trim();
      if (joinedThoughts) {
        thinkingChunks.push(joinedThoughts);
      }
      // Replace workingAnswer with only non-thought parts so thought text is never mixed into the answer
      workingAnswer = geminiAnswerParts.join('');
    }
  }

  // 2. Complete <think> / <thinking> / <thought> blocks in OpenAI-compatible or text output
  if (workingAnswer) {
    workingAnswer = workingAnswer.replace(COMPLETE_THINK_REGEX, (_match, _tag, inner: string) => {
      const cleaned = inner.trim();
      if (cleaned) thinkingChunks.push(cleaned);
      return '';
    });

    // 3. Unclosed streaming thinking block (e.g. "<think>Reasoning so far...")
    const openMatch = OPEN_THINK_REGEX.exec(workingAnswer);
    if (openMatch) {
      const partialThought = openMatch[2].trim();
      if (partialThought) {
        thinkingChunks.push(partialThought);
      }
      workingAnswer = workingAnswer.slice(0, openMatch.index);
      isThinkingStreaming = true;
    }
  }

  const thinking = thinkingChunks.join('\n\n').trim();
  const answer = workingAnswer.replace(/^\s*\n+/, '').trimEnd();

  return {
    thinking,
    answer,
    isThinkingStreaming,
  };
}

/**
 * Formats a compact error summary for a failed attempt chip/card.
 */
function formatAttemptError(att: RouteAttemptSummary, fallbackError?: string): string {
  const raw = (att.error || fallbackError || '').trim();
  if (raw) {
    if (att.httpStatus && !raw.includes(String(att.httpStatus))) {
      return `HTTP ${att.httpStatus}: ${raw}`;
    }
    return raw;
  }
  if (att.status === 'rate_limited') {
    return att.httpStatus ? `HTTP ${att.httpStatus}: Rate limited` : 'Rate limited (429)';
  }
  return att.httpStatus ? `HTTP ${att.httpStatus}: Request failed` : 'Request failed';
}

export interface GroupAttemptsInput {
  attempts?: RouteAttemptSummary[];
  content: string;
  thinking?: string;
  rawModelParts?: unknown[];
  stopped?: boolean;
  error?: string;
  routingMeta?: {
    providerName: string;
    model: string;
    latencyMs: number;
    totalTokens?: number;
  };
}

/**
 * Groups routing attempts and assistant output into clearly separated per-model sections:
 * - Single attempt: `isMultiAttempt = false`, 1 primary section with model chip & answer/thinking.
 * - Fallback success (>1 attempts with a winner): `isMultiAttempt = true`, one section per attempt;
 *   failed attempts show compact error reasons, and the winning attempt is marked `isPrimary = true`
 *   with the thinking block and final answer.
 * - All failed: `isMultiAttempt = attempts.length > 1`, each failed attempt gets its own section
 *   with its compact error reason (no primary winner).
 */
export function groupAttemptsIntoModelSections(input: GroupAttemptsInput): AttemptGroupingResult {
  const attempts = input.attempts ?? [];
  const extracted = extractThinkingAndAnswer(input.content || '', {
    rawModelParts: input.rawModelParts,
    explicitThinking: input.thinking,
  });

  if (attempts.length === 0) {
    const hasContent = Boolean(extracted.answer || extracted.thinking);
    const hasMeta = Boolean(input.routingMeta?.providerName || input.routingMeta?.model);

    if (!hasContent && !input.error && !input.stopped && !hasMeta) {
      return { isMultiAttempt: false, sections: [] };
    }

    const status: ModelSectionStatus = input.stopped
      ? 'stopped'
      : input.error && !hasContent
        ? 'failed'
        : 'answered';

    return {
      isMultiAttempt: false,
      sections: [
        {
          id: 'attempt-0',
          index: 0,
          providerId: 'active',
          providerName: input.routingMeta?.providerName || '',
          model: input.routingMeta?.model || '',
          status,
          latencyMs: input.routingMeta?.latencyMs ?? 0,
          error: input.error,
          isPrimary: status !== 'failed',
          content: extracted.answer,
          thinking: extracted.thinking,
          isThinkingStreaming: extracted.isThinkingStreaming,
          tokens: input.routingMeta?.totalTokens,
        },
      ],
    };
  }

  // Find the winning (last successful) attempt index, if any
  let successIdx = -1;
  for (let i = attempts.length - 1; i >= 0; i--) {
    if (attempts[i].status === 'success') {
      successIdx = i;
      break;
    }
  }

  const allFailed = successIdx === -1;
  const lastIdx = attempts.length - 1;

  const sections: ModelAttemptSection[] = attempts.map((att, idx) => {
    const isWinner = idx === successIdx;
    const attachPartialToLastFailed =
      allFailed && idx === lastIdx && Boolean(extracted.answer || extracted.thinking);

    let status: ModelSectionStatus;
    if (isWinner) {
      status = input.stopped ? 'stopped' : 'answered';
    } else if (input.stopped && idx === lastIdx && attachPartialToLastFailed) {
      status = 'stopped';
    } else {
      status = 'failed';
    }

    return {
      id: `attempt-${idx}-${att.providerId}-${att.model}`,
      index: idx,
      providerId: att.providerId,
      providerName: att.providerName,
      model: att.model,
      status,
      latencyMs: att.latencyMs,
      httpStatus: att.httpStatus,
      error:
        status === 'failed'
          ? formatAttemptError(att, idx === lastIdx ? input.error : undefined)
          : undefined,
      isPrimary: isWinner,
      content: isWinner || attachPartialToLastFailed ? extracted.answer : '',
      thinking: isWinner || attachPartialToLastFailed ? extracted.thinking : '',
      isThinkingStreaming:
        isWinner || attachPartialToLastFailed ? extracted.isThinkingStreaming : false,
      tokens: isWinner ? input.routingMeta?.totalTokens : undefined,
    };
  });

  return {
    isMultiAttempt: attempts.length > 1,
    sections,
  };
}
