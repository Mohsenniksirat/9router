export const BASE_URL_PLACEHOLDER = 'https://api.example.com/v1';

export interface ProviderFormInput {
  name: string;
  baseUrl: string;
  modelsInput?: string;
  customHeadersInput?: string;
}

export interface ProviderFormErrors {
  name?: string;
  baseUrl?: string;
  customHeaders?: string;
}

export interface NormalizedProviderFormValues {
  name: string;
  baseUrl: string;
  models: string[];
  defaultModel: string;
  customHeaders?: Record<string, string>;
}

export interface ProviderFormValidationResult {
  valid: boolean;
  errors: ProviderFormErrors;
  normalized?: NormalizedProviderFormValues;
}

/**
 * Parse comma- or newline-separated model IDs.
 * Models are optional: an empty input cleanly returns [].
 */
export function parseOptionalModelsInput(raw?: string): string[] {
  if (!raw || !raw.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,\n]/)) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

/**
 * Pure validation for the Add/Edit Custom Provider form:
 * - Provider name is required.
 * - Base URL is required, starts empty (never prefilled), and must be a valid http(s) URL with a real host.
 *   Placeholder values are never substituted when Base URL is empty.
 * - Models are optional: zero models is valid and saved as `models: []`, `defaultModel: ''`.
 * - Custom headers (if provided) must parse as a plain JSON object.
 */
export function validateProviderForm(input: ProviderFormInput): ProviderFormValidationResult {
  const errors: ProviderFormErrors = {};

  const trimmedName = (input.name ?? '').trim();
  if (!trimmedName) {
    errors.name = 'Provider name is required.';
  }

  const trimmedUrl = (input.baseUrl ?? '').trim();
  let normalizedUrl = '';
  if (!trimmedUrl) {
    errors.baseUrl = 'Base URL is required.';
  } else {
    try {
      const parsed = new URL(trimmedUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        errors.baseUrl = 'Base URL must start with http:// or https://.';
      } else if (!parsed.hostname) {
        errors.baseUrl = 'Base URL must include a valid host.';
      } else {
        normalizedUrl = trimmedUrl.replace(/\/+$/, '');
      }
    } catch {
      errors.baseUrl = 'Enter a valid http:// or https:// Base URL.';
    }
  }

  let parsedHeaders: Record<string, string> | undefined;
  const trimmedHeaders = (input.customHeadersInput ?? '').trim();
  if (trimmedHeaders) {
    try {
      const obj = JSON.parse(trimmedHeaders);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        errors.customHeaders = 'Custom headers must be a JSON object.';
      } else {
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
          if (k.trim() && v !== undefined && v !== null) {
            clean[k.trim()] = String(v);
          }
        }
        parsedHeaders = clean;
      }
    } catch {
      errors.customHeaders = 'Invalid JSON in custom headers.';
    }
  }

  if (errors.name || errors.baseUrl || errors.customHeaders) {
    return { valid: false, errors };
  }

  const models = parseOptionalModelsInput(input.modelsInput);

  return {
    valid: true,
    errors: {},
    normalized: {
      name: trimmedName,
      baseUrl: normalizedUrl,
      models,
      defaultModel: models[0] ?? '',
      customHeaders: parsedHeaders,
    },
  };
}
