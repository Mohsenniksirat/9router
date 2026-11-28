import { GoogleGenAI, Type, type Content, type FunctionDeclaration, type Part } from '@google/genai';
import { sanitizeCustomHeaders, validateOutboundUrl } from './urlSafety.ts';

export interface IncomingAttachment {
  name: string;
  mimeType: string;
  dataBase64: string;
}

export interface NormalizedToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface IncomingMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  attachments?: IncomingAttachment[];
  toolCalls?: NormalizedToolCall[];
  toolCallId?: string;
  toolName?: string;
  /** Preserved raw Gemini model content parts when continuing tool loops */
  rawModelParts?: unknown[];
}

export interface RouteTarget {
  providerId: string;
  providerName: string;
  kind: 'built-in-gemini' | 'openai-compat' | 'cloudflare-worker' | 'custom';
  baseUrl?: string;
  model: string;
  customHeaders?: Record<string, string>;
  keys: Array<{ id: string; apiKey: string; label?: string }>;
}

export interface RouterChatRequest {
  targets: RouteTarget[];
  messages: IncomingMessage[];
  systemInstruction: string;
  agentMode: 'off' | 'plan' | 'build';
}

export interface RouteAttemptLog {
  providerId: string;
  providerName: string;
  model: string;
  keyId?: string;
  status: 'success' | 'failed' | 'rate_limited';
  httpStatus?: number;
  latencyMs: number;
  error?: string;
}

export interface RouterChatResponse {
  text: string;
  toolCalls: NormalizedToolCall[];
  rawModelParts?: unknown[];
  providerId: string;
  providerName: string;
  model: string;
  usedKeyId?: string;
  latencyMs: number;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  attempts: RouteAttemptLog[];
}

const ALLOWED_BUILTIN_GEMINI_MODELS = new Set([
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
]);

function getBuiltInGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Built-in Gemini API key is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getAgentToolDefinitions(agentMode: 'off' | 'plan' | 'build') {
  if (agentMode === 'off') return [];

  const readOnlyTools = [
    {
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
    {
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
    {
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
  ];

  if (agentMode === 'plan') {
    return readOnlyTools;
  }

  const writeTools = [
    {
      name: 'write_file',
      description:
        'Create a new file or completely overwrite an existing file in the workspace. Requires user approval before writing.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Workspace file path, e.g. "/scripts/helper.ts".',
          },
          content: {
            type: 'string',
            description: 'Full new content to write to the file.',
          },
          summary: {
            type: 'string',
            description: 'Brief human-readable explanation of what this file change does.',
          },
        },
        required: ['path', 'content'],
      },
    },
    {
      name: 'patch_file',
      description:
        'Replace a specific exact snippet inside an existing file with updated text. Prefer this over write_file for targeted edits. Requires user approval.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Workspace file path to edit.',
          },
          search: {
            type: 'string',
            description: 'Exact existing text block in the file to replace.',
          },
          replace: {
            type: 'string',
            description: 'Replacement text block.',
          },
          summary: {
            type: 'string',
            description: 'Brief explanation of the edit.',
          },
        },
        required: ['path', 'search', 'replace'],
      },
    },
    {
      name: 'delete_file',
      description: 'Delete a file from the workspace. Requires user approval.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Workspace file path to delete.',
          },
          reason: {
            type: 'string',
            description: 'Why this file should be deleted.',
          },
        },
        required: ['path'],
      },
    },
    {
      name: 'create_folder',
      description: 'Create a new folder in the workspace.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Folder path to create, e.g. "/src/utils".',
          },
        },
        required: ['path'],
      },
    },
  ];

  return [...readOnlyTools, ...writeTools];
}

function toGeminiFunctionDeclarations(agentMode: 'off' | 'plan' | 'build'): FunctionDeclaration[] {
  const defs = getAgentToolDefinitions(agentMode);
  return defs.map((def) => {
    const props: Record<string, { type: Type; description: string }> = {};
    for (const [key, val] of Object.entries(def.parameters.properties)) {
      props[key] = {
        type: Type.STRING,
        description: val.description,
      };
    }
    return {
      name: def.name,
      description: def.description,
      parameters: {
        type: Type.OBJECT,
        properties: props,
        required: def.parameters.required,
      },
    };
  });
}

function toOpenAITools(agentMode: 'off' | 'plan' | 'build') {
  const defs = getAgentToolDefinitions(agentMode);
  return defs.map((def) => ({
    type: 'function',
    function: {
      name: def.name,
      description: def.description,
      parameters: def.parameters,
    },
  }));
}

async function callBuiltInGemini(
  target: RouteTarget,
  messages: IncomingMessage[],
  systemInstruction: string,
  agentMode: 'off' | 'plan' | 'build'
): Promise<Omit<RouterChatResponse, 'attempts'>> {
  const start = Date.now();
  const ai = getBuiltInGeminiClient();
  const modelName = ALLOWED_BUILTIN_GEMINI_MODELS.has(target.model)
    ? target.model
    : 'gemini-4-hydrogen';

  const contents: Content[] = [];
  for (const msg of messages) {
    if (msg.role === 'user') {
      const parts: Part[] = [];
      if (msg.attachments && msg.attachments.length > 0) {
        for (const att of msg.attachments) {
          if (att.mimeType.startsWith('image/') || att.mimeType.startsWith('audio/')) {
            parts.push({
              inlineData: {
                mimeType: att.mimeType,
                data: att.dataBase64,
              },
            });
          }
        }
      }
      if (msg.content) {
        parts.push({ text: msg.content });
      }
      if (parts.length > 0) {
        contents.push({ role: 'user', parts });
      }
    } else if (msg.role === 'assistant') {
      if (msg.rawModelParts && Array.isArray(msg.rawModelParts) && msg.rawModelParts.length > 0) {
        contents.push({ role: 'model', parts: msg.rawModelParts as Part[] });
      } else {
        const parts: Part[] = [];
        if (msg.content) parts.push({ text: msg.content });
        if (msg.toolCalls && msg.toolCalls.length > 0) {
          for (const tc of msg.toolCalls) {
            parts.push({
              functionCall: {
                id: tc.id,
                name: tc.name,
                args: tc.args,
              },
            });
          }
        }
        if (parts.length > 0) {
          contents.push({ role: 'model', parts });
        }
      }
    } else if (msg.role === 'tool') {
      const fnPart: Part = {
        functionResponse: {
          id: msg.toolCallId,
          name: msg.toolName || 'tool',
          response: { output: msg.content },
        },
      };
      // Group consecutive tool responses into one user turn as required by Gemini
      const prev = contents[contents.length - 1];
      if (prev && prev.role === 'user' && prev.parts?.every((p) => 'functionResponse' in p)) {
        prev.parts.push(fnPart);
      } else {
        contents.push({ role: 'user', parts: [fnPart] });
      }
    }
  }

  const fnDeclarations = toGeminiFunctionDeclarations(agentMode);
  const response = await ai.models.generateContent({
    model: modelName,
    contents,
    config: {
      systemInstruction,
      ...(fnDeclarations.length > 0
        ? { tools: [{ functionDeclarations: fnDeclarations }] }
        : {}),
    },
  });

  const latencyMs = Date.now() - start;
  const candidateParts = response.candidates?.[0]?.content?.parts ?? [];
  const toolCalls: NormalizedToolCall[] = (response.functionCalls ?? []).map((fc, idx) => ({
    id: fc.id || `call_${Date.now()}_${idx}`,
    name: fc.name || 'unknown',
    args: (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>,
  }));

  const usageMeta = response.usageMetadata;
  const promptTokens = usageMeta?.promptTokenCount ?? 0;
  const completionTokens = usageMeta?.candidatesTokenCount ?? 0;
  const totalTokens = usageMeta?.totalTokenCount ?? promptTokens + completionTokens;

  return {
    text: response.text ?? '',
    toolCalls,
    rawModelParts: candidateParts,
    providerId: target.providerId,
    providerName: target.providerName,
    model: modelName,
    latencyMs,
    usage: { promptTokens, completionTokens, totalTokens },
  };
}

async function callOpenAICompatible(
  target: RouteTarget,
  apiKey: string,
  keyId: string | undefined,
  messages: IncomingMessage[],
  systemInstruction: string,
  agentMode: 'off' | 'plan' | 'build'
): Promise<Omit<RouterChatResponse, 'attempts'>> {
  const start = Date.now();
  if (!target.baseUrl) {
    throw new Error('Base URL is required for custom/external provider');
  }

  const normalizedBase = target.baseUrl.replace(/\/+$/, '');
  const endpointUrl = normalizedBase.endsWith('/chat/completions')
    ? normalizedBase
    : `${normalizedBase}/chat/completions`;

  const validatedUrl = await validateOutboundUrl(endpointUrl);
  const customHeaders = sanitizeCustomHeaders(target.customHeaders);

  const openAIMessages: Array<Record<string, unknown>> = [
    { role: 'system', content: systemInstruction },
  ];

  for (const msg of messages) {
    if (msg.role === 'user') {
      const imageAttachments = (msg.attachments ?? []).filter((a) =>
        a.mimeType.startsWith('image/')
      );
      if (imageAttachments.length > 0) {
        const contentParts: Array<Record<string, unknown>> = [];
        if (msg.content) {
          contentParts.push({ type: 'text', text: msg.content });
        }
        for (const img of imageAttachments) {
          contentParts.push({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType};base64,${img.dataBase64}` },
          });
        }
        openAIMessages.push({ role: 'user', content: contentParts });
      } else {
        openAIMessages.push({ role: 'user', content: msg.content });
      }
    } else if (msg.role === 'assistant') {
      const entry: Record<string, unknown> = {
        role: 'assistant',
        content: msg.content || null,
      };
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        entry.tool_calls = msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.args ?? {}),
          },
        }));
      }
      openAIMessages.push(entry);
    } else if (msg.role === 'tool') {
      openAIMessages.push({
        role: 'tool',
        tool_call_id: msg.toolCallId || 'call_tool',
        name: msg.toolName || 'tool',
        content: msg.content,
      });
    }
  }

  const tools = toOpenAITools(agentMode);
  const body: Record<string, unknown> = {
    model: target.model,
    messages: openAIMessages,
    ...(tools.length > 0 ? { tools, tool_choice: 'auto' } : {}),
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55_000);

  try {
    const res = await fetch(validatedUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        ...customHeaders,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const rawText = await res.text();
    if (!res.ok) {
      const errObj = new Error(
        `HTTP ${res.status}: ${rawText.slice(0, 260) || res.statusText}`
      ) as Error & { httpStatus?: number };
      errObj.httpStatus = res.status;
      throw errObj;
    }

    const data = JSON.parse(rawText) as {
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
    };

    const choiceMsg = data.choices?.[0]?.message;
    const text = typeof choiceMsg?.content === 'string' ? choiceMsg.content : '';
    const toolCalls: NormalizedToolCall[] = (choiceMsg?.tool_calls ?? []).map((tc, idx) => {
      let parsedArgs: Record<string, unknown> = {};
      try {
        if (tc.function?.arguments) {
          const parsed = JSON.parse(tc.function.arguments);
          if (parsed && typeof parsed === 'object') parsedArgs = parsed;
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

    const promptTokens = data.usage?.prompt_tokens ?? 0;
    const completionTokens = data.usage?.completion_tokens ?? 0;
    const totalTokens = data.usage?.total_tokens ?? promptTokens + completionTokens;

    return {
      text,
      toolCalls,
      providerId: target.providerId,
      providerName: target.providerName,
      model: target.model,
      usedKeyId: keyId,
      latencyMs: Date.now() - start,
      usage: { promptTokens, completionTokens, totalTokens },
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function routeChatRequest(req: RouterChatRequest): Promise<RouterChatResponse> {
  const attempts: RouteAttemptLog[] = [];
  let lastError = 'No available targets configured.';

  for (const target of req.targets) {
    if (target.kind === 'built-in-gemini') {
      const start = Date.now();
      try {
        const result = await callBuiltInGemini(
          target,
          req.messages,
          req.systemInstruction,
          req.agentMode
        );
        attempts.push({
          providerId: target.providerId,
          providerName: target.providerName,
          model: result.model,
          status: 'success',
          httpStatus: 200,
          latencyMs: result.latencyMs,
        });
        return { ...result, attempts };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Built-in Gemini request failed';
        const is429 = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
        attempts.push({
          providerId: target.providerId,
          providerName: target.providerName,
          model: target.model,
          status: is429 ? 'rate_limited' : 'failed',
          httpStatus: is429 ? 429 : 500,
          latencyMs: Date.now() - start,
          error: msg.slice(0, 220),
        });
        lastError = msg;
        continue;
      }
    }

    // External OpenAI-compatible / Cloudflare Worker / Custom provider
    const keyEntries =
      target.keys && target.keys.length > 0
        ? target.keys
        : [{ id: 'no-key', apiKey: '' }];

    for (const keyEntry of keyEntries) {
      const start = Date.now();
      try {
        const result = await callOpenAICompatible(
          target,
          keyEntry.apiKey,
          keyEntry.id === 'no-key' ? undefined : keyEntry.id,
          req.messages,
          req.systemInstruction,
          req.agentMode
        );
        attempts.push({
          providerId: target.providerId,
          providerName: target.providerName,
          model: target.model,
          keyId: keyEntry.id === 'no-key' ? undefined : keyEntry.id,
          status: 'success',
          httpStatus: 200,
          latencyMs: result.latencyMs,
        });
        return { ...result, attempts };
      } catch (err) {
        const httpStatus =
          typeof err === 'object' && err !== null && 'httpStatus' in err
            ? Number((err as { httpStatus?: number }).httpStatus)
            : undefined;
        const msg = err instanceof Error ? err.message : 'Upstream provider request failed';
        const isRateLimited = httpStatus === 429 || msg.includes('429');
        attempts.push({
          providerId: target.providerId,
          providerName: target.providerName,
          model: target.model,
          keyId: keyEntry.id === 'no-key' ? undefined : keyEntry.id,
          status: isRateLimited ? 'rate_limited' : 'failed',
          httpStatus,
          latencyMs: Date.now() - start,
          error: msg.slice(0, 220),
        });
        lastError = msg;
      }
    }
  }

  const finalErr = new Error(lastError) as Error & { attempts?: RouteAttemptLog[] };
  finalErr.attempts = attempts;
  throw finalErr;
}

export async function checkProviderHealth(params: {
  kind: RouteTarget['kind'];
  baseUrl?: string;
  apiKey?: string;
  customHeaders?: Record<string, string>;
  model?: string;
}): Promise<{ ok: boolean; latencyMs: number; status: number; message: string; models?: string[] }> {
  const start = Date.now();
  if (params.kind === 'built-in-gemini') {
    try {
      const ai = getBuiltInGeminiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: 'ping',
      });
      return {
        ok: Boolean(response.text !== undefined),
        latencyMs: Date.now() - start,
        status: 200,
        message: 'Healthy (Server Gemini)',
        models: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        status: 500,
        message: err instanceof Error ? err.message.slice(0, 180) : 'Health check failed',
      };
    }
  }

  if (!params.baseUrl) {
    return { ok: false, latencyMs: 0, status: 400, message: 'Missing Base URL' };
  }

  try {
    const normalizedBase = params.baseUrl.replace(/\/+$/, '');
    const modelsUrl = normalizedBase.endsWith('/models')
      ? normalizedBase
      : `${normalizedBase}/models`;
    const validatedUrl = await validateOutboundUrl(modelsUrl);
    const customHeaders = sanitizeCustomHeaders(params.customHeaders);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    try {
      const res = await fetch(validatedUrl.toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...(params.apiKey ? { Authorization: `Bearer ${params.apiKey}` } : {}),
          ...customHeaders,
        },
        signal: controller.signal,
      });

      const latencyMs = Date.now() - start;
      if (!res.ok) {
        const text = await res.text();
        return {
          ok: false,
          latencyMs,
          status: res.status,
          message: `HTTP ${res.status}: ${text.slice(0, 140) || res.statusText}`,
        };
      }

      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      const discovered = Array.isArray(data?.data)
        ? data.data
            .map((m) => m.id)
            .filter((id): id is string => typeof id === 'string' && id.length > 0)
            .slice(0, 80)
        : [];

      return {
        ok: true,
        latencyMs,
        status: res.status,
        message:
          discovered.length > 0
            ? `Connected (${discovered.length} models)`
            : 'Connected successfully',
        models: discovered,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      status: 0,
      message: err instanceof Error ? err.message.slice(0, 180) : 'Connection failed',
    };
  }
}

export async function transcribeAudioBase64(params: {
  audioBase64: string;
  mimeType: string;
  languageHint?: 'fa' | 'en';
}): Promise<string> {
  const ai = getBuiltInGeminiClient();
  const prompt =
    params.languageHint === 'fa'
      ? 'این فایل صوتی را دقیقاً به متن (فارسی یا انگلیسی مطابق گفتار گوینده) رونویسی کن. فقط خود متن رونویسی‌شده را برگردان بدون هیچ توضیح اضافه.'
      : 'Transcribe this audio accurately into text matching the speaker language. Return only the transcription text with no extra commentary.';

  const response = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType || 'audio/webm',
            data: params.audioBase64,
          },
        },
        { text: prompt },
      ],
    },
  });

  return (response.text ?? '').trim();
}
