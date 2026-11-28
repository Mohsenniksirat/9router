export interface SseUsageStats {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ParsedOpenAISseEvent {
  text?: string;
  done?: boolean;
  usage?: SseUsageStats;
}

export interface ParsedGeminiSseEvent {
  text?: string;
  usage?: SseUsageStats;
}

export interface SseStreamResult {
  text: string;
  done: boolean;
  usage: SseUsageStats;
  emittedAnyToken: boolean;
}

/**
 * Incremental Server-Sent Events (SSE) line splitter.
 * Safely handles `data:` lines split across arbitrary network chunks and `\r\n` / `\n` endings.
 */
export function createSseLineParser(onData: (payload: string) => void): {
  push: (chunk: string) => void;
  flush: () => void;
} {
  let buffer = '';

  const emitLine = (rawLine: string) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (!line || line.startsWith(':')) return;
    if (!line.startsWith('data:')) return;
    const payload = line.startsWith('data: ') ? line.slice(6) : line.slice(5);
    onData(payload);
  };

  return {
    push(chunk: string) {
      if (!chunk) return;
      buffer += chunk;
      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 1);
        emitLine(line);
        newlineIdx = buffer.indexOf('\n');
      }
    },
    flush() {
      if (!buffer) return;
      const tail = buffer;
      buffer = '';
      emitLine(tail);
    },
  };
}

/**
 * Parses a single OpenAI-compatible SSE `data:` payload.
 * Handles `[DONE]`, `choices[0].delta.content`, and final `usage` chunks.
 */
export function parseOpenAISseData(data: string): ParsedOpenAISseEvent {
  const trimmed = data.trim();
  if (!trimmed) return {};
  if (trimmed === '[DONE]') {
    return { done: true };
  }

  let parsed: {
    choices?: Array<{
      delta?: { content?: string | null };
      message?: { content?: string | null };
    }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
    } | null;
  };
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {};
  }

  const out: ParsedOpenAISseEvent = {};
  const deltaContent = parsed.choices?.[0]?.delta?.content;
  if (typeof deltaContent === 'string' && deltaContent.length > 0) {
    out.text = deltaContent;
  }

  if (parsed.usage && typeof parsed.usage === 'object') {
    const promptTokens = Number(parsed.usage.prompt_tokens ?? 0) || 0;
    const completionTokens = Number(parsed.usage.completion_tokens ?? 0) || 0;
    const totalTokens =
      Number(parsed.usage.total_tokens ?? promptTokens + completionTokens) ||
      promptTokens + completionTokens;
    out.usage = { promptTokens, completionTokens, totalTokens };
  }

  return out;
}

/**
 * Parses a single Gemini `streamGenerateContent?alt=sse` `data:` payload.
 */
export function parseGeminiSseData(data: string): ParsedGeminiSseEvent {
  const trimmed = data.trim();
  if (!trimmed || trimmed === '[DONE]') return {};

  let parsed: {
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string }>;
      };
    }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      totalTokenCount?: number;
    };
  };
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {};
  }

  const out: ParsedGeminiSseEvent = {};
  const parts = parsed.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts) && parts.length > 0) {
    const text = parts
      .map((p) => (typeof p.text === 'string' ? p.text : ''))
      .join('');
    if (text.length > 0) {
      out.text = text;
    }
  }

  if (parsed.usageMetadata && typeof parsed.usageMetadata === 'object') {
    const promptTokens = Number(parsed.usageMetadata.promptTokenCount ?? 0) || 0;
    const completionTokens = Number(parsed.usageMetadata.candidatesTokenCount ?? 0) || 0;
    const totalTokens =
      Number(parsed.usageMetadata.totalTokenCount ?? promptTokens + completionTokens) ||
      promptTokens + completionTokens;
    out.usage = { promptTokens, completionTokens, totalTokens };
  }

  return out;
}

/**
 * Accumulates an OpenAI-compatible SSE byte-decoded text stream, emitting each token chunk
 * immediately via `onToken` and collecting final text + usage stats.
 */
export function createOpenAISseStreamAccumulator(onToken: (chunk: string) => void): {
  push: (chunk: string) => void;
  finish: () => SseStreamResult;
} {
  let fullText = '';
  let done = false;
  let emittedAnyToken = false;
  let usage: SseUsageStats = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

  const parser = createSseLineParser((payload) => {
    const event = parseOpenAISseData(payload);
    if (event.done) {
      done = true;
      return;
    }
    if (event.text) {
      emittedAnyToken = true;
      fullText += event.text;
      onToken(event.text);
    }
    if (event.usage) {
      usage = event.usage;
    }
  });

  return {
    push(chunk: string) {
      parser.push(chunk);
    },
    finish(): SseStreamResult {
      parser.flush();
      return { text: fullText, done, usage, emittedAnyToken };
    },
  };
}

/**
 * Accumulates a Gemini `streamGenerateContent?alt=sse` text stream, emitting each token chunk
 * immediately via `onToken` and collecting final text + usageMetadata.
 */
export function createGeminiSseStreamAccumulator(onToken: (chunk: string) => void): {
  push: (chunk: string) => void;
  finish: () => SseStreamResult;
} {
  let fullText = '';
  let emittedAnyToken = false;
  let usage: SseUsageStats = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

  const parser = createSseLineParser((payload) => {
    const event = parseGeminiSseData(payload);
    if (event.text) {
      emittedAnyToken = true;
      fullText += event.text;
      onToken(event.text);
    }
    if (event.usage) {
      usage = event.usage;
    }
  });

  return {
    push(chunk: string) {
      parser.push(chunk);
    },
    finish(): SseStreamResult {
      parser.flush();
      return { text: fullText, done: true, usage, emittedAnyToken };
    },
  };
}
