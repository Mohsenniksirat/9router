import type { AgentMode, AppLanguage, RouteAttemptSummary } from '../types';

export interface ClientRouteTarget {
  providerId: string;
  providerName: string;
  kind: 'built-in-gemini' | 'openai-compat' | 'cloudflare-worker' | 'custom';
  baseUrl?: string;
  model: string;
  customHeaders?: Record<string, string>;
  keys: Array<{ id: string; apiKey: string; label?: string }>;
}

export interface ClientToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ClientChatResponse {
  ok: boolean;
  error?: string;
  text?: string;
  toolCalls?: ClientToolCall[];
  rawModelParts?: unknown[];
  providerId?: string;
  providerName?: string;
  model?: string;
  latencyMs?: number;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  attempts?: RouteAttemptSummary[];
}

export interface HealthCheckResult {
  ok: boolean;
  latencyMs: number;
  status: number;
  message: string;
  models?: string[];
}

export interface DiscoverModelsResult {
  ok: boolean;
  models: string[];
  latencyMs: number;
  error?: string;
}

const FORBIDDEN_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'origin',
  'referer',
]);

let cachedBackendStatus: boolean | null = null;

export function isNativeCapacitorApp(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
  }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

export async function hasLocalBackend(): Promise<boolean> {
  if (isNativeCapacitorApp()) return false;
  if (cachedBackendStatus !== null) return cachedBackendStatus;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch('/api/health', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      cachedBackendStatus = false;
      return false;
    }
    const data = (await res.json()) as { ok?: boolean };
    cachedBackendStatus = Boolean(data?.ok);
    return cachedBackendStatus;
  } catch {
    cachedBackendStatus = false;
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function parseJsonSafely<T>(res: Response): Promise<{
  parsed: T | null;
  rawText: string;
  isHtml: boolean;
}> {
  const rawText = await res.text();
  const trimmed = rawText.trim().toLowerCase();
  const isHtml =
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<!--');
  if (isHtml || !trimmed) {
    return { parsed: null, rawText, isHtml };
  }
  try {
    return { parsed: JSON.parse(rawText) as T, rawText, isHtml: false };
  } catch {
    return { parsed: null, rawText, isHtml: false };
  }
}

function sanitizeClientHeaders(headers?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  for (const [k, v] of Object.entries(headers)) {
    const cleanKey = k.trim();
    if (!cleanKey || FORBIDDEN_HEADERS.has(cleanKey.toLowerCase())) continue;
    if (typeof v === 'string' && v.trim()) {
      out[cleanKey] = v.trim();
    }
  }
  return out;
}

function normalizeEndpoint(baseUrl: string, suffix: '/models' | '/chat/completions'): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith(suffix)) return clean;
  if (suffix === '/models' && clean.endsWith('/chat/completions')) {
    return clean.slice(0, -'/chat/completions'.length) + '/models';
  }
  if (suffix === '/chat/completions' && clean.endsWith('/models')) {
    return clean.slice(0, -'/models'.length) + '/chat/completions';
  }
  return `${clean}${suffix}`;
}

function extractModelIds(payload: unknown): string[] {
  const ids: string[] = [];
  const collect = (arr: unknown[]) => {
    for (const item of arr) {
      if (typeof item === 'string' && item.trim()) {
        ids.push(item.trim());
      } else if (item && typeof item === 'object') {
        const obj = item as { id?: unknown; name?: unknown };
        if (typeof obj.id === 'string' && obj.id.trim()) {
          ids.push(obj.id.trim());
        } else if (typeof obj.name === 'string' && obj.name.trim()) {
          ids.push(obj.name.replace(/^models\//, '').trim());
        }
      }
    }
  };

  if (Array.isArray(payload)) {
    collect(payload);
  } else if (payload && typeof payload === 'object') {
    const obj = payload as { data?: unknown; models?: unknown };
    if (Array.isArray(obj.data)) collect(obj.data);
    if (Array.isArray(obj.models)) collect(obj.models);
  }

  return Array.from(new Set(ids)).slice(0, 100);
}

function getClientOpenAITools(agentMode: AgentMode) {
  if (agentMode === 'off') return [];

  const readOnly = [
    {
      type: 'function',
      function: {
        name: 'list_files',
        description:
          'List files and folders inside the user workspace directory. Use path "/" for root.',
        parameters: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              description: 'Directory path to list, e.g. "/" or "/notes". Defaults to "/".',
            },
          },
          required: [],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'read_file',
        description: 'Read the full text content of a file in the user workspace.',
        parameters: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              description: 'Exact workspace path of the file, e.g. "/notes/ideas.md".',
            },
          },
          required: ['path'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'search_files',
        description: 'Search across all text files in the workspace for a keyword or phrase.',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Case-insensitive search text or pattern.',
            },
          },
          required: ['query'],
        },
      },
    },
  ];

  if (agentMode === 'plan') return readOnly;

  return [
    ...readOnly,
    {
      type: 'function',
      function: {
        name: 'write_file',
        description:
          'Create a new file or completely overwrite an existing file in the workspace. Requires user approval before writing.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Workspace file path, e.g. "/scripts/helper.ts".' },
            content: { type: 'string', description: 'Full new content to write to the file.' },
            summary: { type: 'string', description: 'Brief human-readable explanation of this change.' },
          },
          required: ['path', 'content'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'patch_file',
        description:
          'Replace a specific exact snippet inside an existing file with updated text. Requires user approval.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Workspace file path to edit.' },
            search: { type: 'string', description: 'Exact existing text block to replace.' },
            replace: { type: 'string', description: 'Replacement text block.' },
            summary: { type: 'string', description: 'Brief explanation of the edit.' },
          },
          required: ['path', 'search', 'replace'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'delete_file',
        description: 'Delete a file from the workspace. Requires user approval.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Workspace file path to delete.' },
            reason: { type: 'string', description: 'Why this file should be deleted.' },
          },
          required: ['path'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'create_folder',
        description: 'Create a new folder in the workspace.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Folder path to create, e.g. "/src/utils".' },
          },
          required: ['path'],
        },
      },
    },
  ];
}

function buildOpenAIMessages(
  messages: Array<Record<string, unknown>>,
  systemInstruction: string
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [
    { role: 'system', content: systemInstruction },
  ];

  for (const msg of messages) {
    const role = String(msg.role || 'user');
    const content = typeof msg.content === 'string' ? msg.content : '';

    if (role === 'user') {
      const attachments = Array.isArray(msg.attachments)
        ? (msg.attachments as Array<{ mimeType: string; dataBase64: string }>)
        : [];
      const images = attachments.filter((a) => a.mimeType?.startsWith('image/'));
      if (images.length > 0) {
        const parts: Array<Record<string, unknown>> = [];
        if (content) parts.push({ type: 'text', text: content });
        for (const img of images) {
          parts.push({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType};base64,${img.dataBase64}` },
          });
        }
        out.push({ role: 'user', content: parts });
      } else {
        out.push({ role: 'user', content });
      }
    } else if (role === 'assistant') {
      const entry: Record<string, unknown> = {
        role: 'assistant',
        content: content || null,
      };
      const tcs = Array.isArray(msg.toolCalls) ? (msg.toolCalls as ClientToolCall[]) : [];
      if (tcs.length > 0) {
        entry.tool_calls = tcs.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.args ?? {}),
          },
        }));
      }
      out.push(entry);
    } else if (role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: String(msg.toolCallId || 'call_tool'),
        name: String(msg.toolName || 'tool'),
        content,
      });
    }
  }

  return out;
}

async function directOpenAIChatCall(params: {
  target: ClientRouteTarget;
  apiKey: string;
  messages: Array<Record<string, unknown>>;
  systemInstruction: string;
  agentMode: AgentMode;
  includeTools: boolean;
}): Promise<{
  text: string;
  toolCalls: ClientToolCall[];
  latencyMs: number;
  usage: { promptTokens: number; completionTokens: number; totalTokens: number };
}> {
  const start = Date.now();
  if (!params.target.baseUrl) {
    throw new Error('Base URL is missing for this provider.');
  }

  const endpoint = normalizeEndpoint(params.target.baseUrl, '/chat/completions');
  const openAIMessages = buildOpenAIMessages(params.messages, params.systemInstruction);
  const tools = params.includeTools ? getClientOpenAITools(params.agentMode) : [];

  const body: Record<string, unknown> = {
    model: params.target.model,
    messages: openAIMessages,
    ...(tools.length > 0 ? { tools, tool_choice: 'auto' } : {}),
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55_000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(params.apiKey ? { Authorization: `Bearer ${params.apiKey}` } : {}),
        ...sanitizeClientHeaders(params.target.customHeaders),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const { parsed, rawText, isHtml } = await parseJsonSafely<{
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
      }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      };
      error?: { message?: string } | string;
    }>(res);

    if (!res.ok) {
      const apiErr =
        typeof parsed?.error === 'string'
          ? parsed.error
          : parsed?.error?.message || rawText.slice(0, 260) || res.statusText;
      const err = new Error(`HTTP ${res.status}: ${apiErr}`) as Error & { httpStatus?: number };
      err.httpStatus = res.status;
      throw err;
    }

    if (isHtml || !parsed) {
      throw new Error(
        `Endpoint returned non-JSON response (${endpoint}). Check that Base URL ends with /v1.`
      );
    }

    const choiceMsg = parsed.choices?.[0]?.message;
    const text = typeof choiceMsg?.content === 'string' ? choiceMsg.content : '';
    const toolCalls: ClientToolCall[] = (choiceMsg?.tool_calls ?? []).map((tc, idx) => {
      let parsedArgs: Record<string, unknown> = {};
      try {
        if (tc.function?.arguments) {
          const obj = JSON.parse(tc.function.arguments);
          if (obj && typeof obj === 'object') parsedArgs = obj as Record<string, unknown>;
        }
      } catch {
        parsedArgs = {};
      }
      return {
        id: tc.id || `call_${Date.now()}_${idx}`,
        name: tc.function?.name || 'unknown',
        args: parsedArgs,
      };
    });

    const promptTokens = parsed.usage?.prompt_tokens ?? 0;
    const completionTokens = parsed.usage?.completion_tokens ?? 0;
    const totalTokens = parsed.usage?.total_tokens ?? promptTokens + completionTokens;

    return {
      text,
      toolCalls,
      latencyMs: Date.now() - start,
      usage: { promptTokens, completionTokens, totalTokens },
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function dispatchRouterChat(payload: {
  targets: ClientRouteTarget[];
  messages: Array<Record<string, unknown>>;
  systemInstruction: string;
  agentMode: AgentMode;
  language: AppLanguage;
}): Promise<ClientChatResponse> {
  // 1. Try local Express backend first when available (Web / AI Studio preview)
  if (await hasLocalBackend()) {
    try {
      const res = await fetch('/api/router/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targets: payload.targets,
          messages: payload.messages,
          systemInstruction: payload.systemInstruction,
          agentMode: payload.agentMode,
        }),
      });
      const { parsed, isHtml } = await parseJsonSafely<ClientChatResponse>(res);
      if (!isHtml && parsed) {
        return { ...parsed, ok: res.ok };
      }
      // Backend returned HTML fallback -> switch to direct client mode
      cachedBackendStatus = false;
    } catch {
      cachedBackendStatus = false;
    }
  }

  // 2. Direct Client / Native Android APK Router Engine (Zero-backend mode)
  const attempts: RouteAttemptSummary[] = [];
  let lastError =
    payload.language === 'fa'
      ? 'هیچ ارائه‌دهنده معتبری تنظیم نشده است.'
      : 'No valid provider configured.';

  for (const target of payload.targets) {
    if (target.kind === 'built-in-gemini') {
      const msg =
        payload.language === 'fa'
          ? 'کانال پیش‌فرض Gemini روی سرور وب اجرا می‌شود. در اپلیکیشن اندروید (APK) لطفاً یک ارائه‌دهنده سفارشی یا کلید شخصی (مانند OpenRouter، TokenHarbor یا Google Gemini API) انتخاب کنید.'
          : 'Built-in Server Gemini requires the hosted web server. Inside the standalone Android APK, select a Custom Provider or add your own API key (e.g. OpenRouter, TokenHarbor, or Google Gemini API).';
      attempts.push({
        providerId: target.providerId,
        providerName: target.providerName,
        model: target.model,
        status: 'failed',
        httpStatus: 503,
        latencyMs: 0,
        error: msg,
      });
      lastError = msg;
      continue;
    }

    const keyEntries =
      target.keys && target.keys.length > 0 ? target.keys : [{ id: 'no-key', apiKey: '' }];

    for (const keyEntry of keyEntries) {
      const start = Date.now();
      try {
        let result;
        try {
          result = await directOpenAIChatCall({
            target,
            apiKey: keyEntry.apiKey,
            messages: payload.messages,
            systemInstruction: payload.systemInstruction,
            agentMode: payload.agentMode,
            includeTools: payload.agentMode !== 'off',
          });
        } catch (firstErr) {
          const msg = firstErr instanceof Error ? firstErr.message : '';
          const status =
            typeof firstErr === 'object' && firstErr !== null && 'httpStatus' in firstErr
              ? Number((firstErr as { httpStatus?: number }).httpStatus)
              : 0;
          // Auto-retry without tool schema if a free/custom model rejects function calling
          if (
            payload.agentMode !== 'off' &&
            (status === 400 || status === 404 || status === 422) &&
            /tool|function|support|schema/i.test(msg)
          ) {
            result = await directOpenAIChatCall({
              target,
              apiKey: keyEntry.apiKey,
              messages: payload.messages,
              systemInstruction: payload.systemInstruction,
              agentMode: payload.agentMode,
              includeTools: false,
            });
          } else {
            throw firstErr;
          }
        }

        attempts.push({
          providerId: target.providerId,
          providerName: target.providerName,
          model: target.model,
          keyId: keyEntry.id === 'no-key' ? undefined : keyEntry.id,
          status: 'success',
          httpStatus: 200,
          latencyMs: result.latencyMs,
        });

        return {
          ok: true,
          text: result.text,
          toolCalls: result.toolCalls,
          providerId: target.providerId,
          providerName: target.providerName,
          model: target.model,
          latencyMs: result.latencyMs,
          usage: result.usage,
          attempts,
        };
      } catch (err) {
        const httpStatus =
          typeof err === 'object' && err !== null && 'httpStatus' in err
            ? Number((err as { httpStatus?: number }).httpStatus)
            : undefined;
        const msg = err instanceof Error ? err.message : 'Direct request failed';
        const is429 = httpStatus === 429 || msg.includes('429');
        attempts.push({
          providerId: target.providerId,
          providerName: target.providerName,
          model: target.model,
          keyId: keyEntry.id === 'no-key' ? undefined : keyEntry.id,
          status: is429 ? 'rate_limited' : 'failed',
          httpStatus,
          latencyMs: Date.now() - start,
          error: msg.slice(0, 220),
        });
        lastError = msg;
      }
    }
  }

  return {
    ok: false,
    error: lastError,
    attempts,
  };
}

export async function dispatchProviderHealth(params: {
  kind: ClientRouteTarget['kind'];
  baseUrl?: string;
  apiKey?: string;
  customHeaders?: Record<string, string>;
  model?: string;
  language: AppLanguage;
}): Promise<HealthCheckResult> {
  if (await hasLocalBackend()) {
    try {
      const res = await fetch('/api/router/health', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: params.kind,
          baseUrl: params.baseUrl,
          apiKey: params.apiKey,
          customHeaders: params.customHeaders,
          model: params.model,
        }),
      });
      const { parsed, isHtml } = await parseJsonSafely<HealthCheckResult>(res);
      if (!isHtml && parsed && typeof parsed.ok === 'boolean') {
        return parsed;
      }
      cachedBackendStatus = false;
    } catch {
      cachedBackendStatus = false;
    }
  }

  const start = Date.now();
  if (params.kind === 'built-in-gemini') {
    return {
      ok: false,
      latencyMs: 0,
      status: 503,
      message:
        params.language === 'fa'
          ? 'فقط در نسخه وب سرور فعال است (در APK از ارائه‌دهنده سفارشی استفاده کنید)'
          : 'Requires hosted web server (use Custom Provider in standalone APK)',
    };
  }

  if (!params.baseUrl) {
    return {
      ok: false,
      latencyMs: 0,
      status: 400,
      message: params.language === 'fa' ? 'آدرس Base URL وارد نشده است' : 'Missing Base URL',
    };
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(params.apiKey ? { Authorization: `Bearer ${params.apiKey}` } : {}),
    ...sanitizeClientHeaders(params.customHeaders),
  };

  const modelsUrl = normalizeEndpoint(params.baseUrl, '/models');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14_000);

  try {
    const res = await fetch(modelsUrl, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    const latencyMs = Date.now() - start;
    const { parsed, rawText, isHtml } = await parseJsonSafely<unknown>(res);

    if (res.ok && !isHtml) {
      const models = extractModelIds(parsed);
      return {
        ok: true,
        latencyMs,
        status: res.status,
        message:
          models.length > 0
            ? params.language === 'fa'
              ? `متصل شد (${models.length} مدل)`
              : `Connected (${models.length} models)`
            : params.language === 'fa'
              ? 'اتصال برقرار شد'
              : 'Connected successfully',
        models,
      };
    }

    // If /models isn't supported (404/405), fall back to a tiny /chat/completions ping
    if ((res.status === 404 || res.status === 405) && params.model) {
      const chatUrl = normalizeEndpoint(params.baseUrl, '/chat/completions');
      const pingRes = await fetch(chatUrl, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: params.model,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 1,
        }),
        signal: controller.signal,
      });
      const pingLatency = Date.now() - start;
      if (pingRes.ok) {
        return {
          ok: true,
          latencyMs: pingLatency,
          status: pingRes.status,
          message: params.language === 'fa' ? 'اتصال برقرار شد' : 'Connected successfully',
        };
      }
      const errText = await pingRes.text();
      return {
        ok: false,
        latencyMs: pingLatency,
        status: pingRes.status,
        message: `HTTP ${pingRes.status}: ${errText.slice(0, 140) || pingRes.statusText}`,
      };
    }

    return {
      ok: false,
      latencyMs,
      status: res.status,
      message: isHtml
        ? `HTTP ${res.status}: Non-JSON HTML returned from ${modelsUrl}`
        : `HTTP ${res.status}: ${rawText.slice(0, 140) || res.statusText}`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      status: 0,
      message: err instanceof Error ? err.message.slice(0, 180) : 'Network error',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function dispatchDiscoverModels(params: {
  kind: ClientRouteTarget['kind'];
  baseUrl?: string;
  apiKey?: string;
  customHeaders?: Record<string, string>;
  language: AppLanguage;
}): Promise<DiscoverModelsResult> {
  if (await hasLocalBackend()) {
    try {
      const res = await fetch('/api/router/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: params.kind,
          baseUrl: params.baseUrl,
          apiKey: params.apiKey,
          customHeaders: params.customHeaders,
        }),
      });
      const { parsed, isHtml } = await parseJsonSafely<{
        models?: string[];
        error?: string;
        latencyMs?: number;
      }>(res);
      if (!isHtml && parsed) {
        return {
          ok: res.ok && Boolean(parsed.models?.length),
          models: parsed.models ?? [],
          latencyMs: parsed.latencyMs ?? 0,
          error: parsed.error,
        };
      }
      cachedBackendStatus = false;
    } catch {
      cachedBackendStatus = false;
    }
  }

  const health = await dispatchProviderHealth({
    kind: params.kind,
    baseUrl: params.baseUrl,
    apiKey: params.apiKey,
    customHeaders: params.customHeaders,
    language: params.language,
  });

  if (!health.ok) {
    return {
      ok: false,
      models: [],
      latencyMs: health.latencyMs,
      error: health.message,
    };
  }

  return {
    ok: Boolean(health.models && health.models.length > 0),
    models: health.models ?? [],
    latencyMs: health.latencyMs,
    error:
      health.models && health.models.length > 0
        ? undefined
        : params.language === 'fa'
          ? 'هیچ مدلی از آدرس /models برگردانده نشد'
          : 'No models were returned from /models',
  };
}
