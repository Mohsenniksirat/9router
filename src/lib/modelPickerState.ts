export interface ModelOption {
  id: string;
  displayName: string;
  providerId: string;
  providerName?: string;
}

export type ModelFavoritesMap = Record<string, string[]>;

export interface RecentModelEntry {
  providerId: string;
  model: string;
  usedAt: number;
}

export interface ModelPickerGroups {
  favorites: ModelOption[];
  recent: ModelOption[];
  all: ModelOption[];
  totalMatches: number;
  totalCount: number;
}

const FAVORITES_KEY = '9router_model_favorites_v1';
const RECENTS_KEY = '9router_recent_models_v1';
export const MODEL_PREFS_EVENT = '9router:model-prefs-changed';
export const MAX_RECENT_MODELS = 5;

/**
 * Generates a readable display name from a raw model identifier while
 * preserving key version numbers and tier qualifiers (e.g. :free).
 */
export function formatModelDisplayName(modelId: string): string {
  const trimmed = modelId.trim();
  if (!trimmed) return '';

  const [basePart, suffix] = trimmed.split(':');
  const segments = basePart.split('/');
  const leaf = segments[segments.length - 1] || basePart;

  const formattedLeaf = leaf
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => {
      if (/^[0-9.]+$/.test(part) || /^v\d/i.test(part)) return part;
      const lower = part.toLowerCase();
      if (lower === 'gpt') return 'GPT';
      if (lower === 'llm') return 'LLM';
      if (lower === 'ai') return 'AI';
      if (lower === 'deepseek') return 'DeepSeek';
      if (lower === 'qwq') return 'QwQ';
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(' ');

  const vendorPrefix =
    segments.length > 1
      ? `${segments[0].charAt(0).toUpperCase() + segments[0].slice(1)} · `
      : '';

  const suffixLabel = suffix ? ` (${suffix})` : '';
  return `${vendorPrefix}${formattedLeaf}${suffixLabel}`.trim();
}

export function createModelOption(
  providerId: string,
  modelId: string,
  providerName?: string
): ModelOption {
  return {
    id: modelId,
    displayName: formatModelDisplayName(modelId),
    providerId,
    providerName,
  };
}

/**
 * Case-insensitive substring match against model id, display name, and provider name.
 */
export function matchesModelQuery(option: ModelOption, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  if (option.id.toLowerCase().includes(q)) return true;
  if (option.displayName.toLowerCase().includes(q)) return true;
  if (option.providerName && option.providerName.toLowerCase().includes(q)) return true;
  return false;
}

export function isModelFavorite(
  favorites: ModelFavoritesMap,
  providerId: string,
  modelId: string
): boolean {
  const list = favorites[providerId];
  return Array.isArray(list) ? list.includes(modelId) : false;
}

/**
 * Pure toggle for pinning/starring a model under a specific provider.
 */
export function toggleFavoriteModel(
  favorites: ModelFavoritesMap,
  providerId: string,
  modelId: string
): ModelFavoritesMap {
  const current = Array.isArray(favorites[providerId]) ? favorites[providerId] : [];
  const exists = current.includes(modelId);
  const nextList = exists
    ? current.filter((m) => m !== modelId)
    : [modelId, ...current];
  return {
    ...favorites,
    [providerId]: nextList,
  };
}

/**
 * Pure helper to record a model usage into the persisted Recent list (max 5, newest first).
 */
export function recordRecentModel(
  recents: RecentModelEntry[],
  providerId: string,
  modelId: string,
  maxItems = MAX_RECENT_MODELS,
  now = Date.now()
): RecentModelEntry[] {
  if (!providerId || !modelId) return recents;
  const deduped = recents.filter(
    (r) => !(r.providerId === providerId && r.model === modelId)
  );
  return [{ providerId, model: modelId, usedAt: now }, ...deduped].slice(0, maxItems);
}

/**
 * Filters a list of models by query and computes the three ordered picker groups:
 * 1) Favourites (pinned per provider)
 * 2) Recent (last 5 actually used models)
 * 3) All (full fetched list matching the search query)
 */
export function buildModelPickerGroups(
  options: ModelOption[],
  favorites: ModelFavoritesMap,
  recents: RecentModelEntry[],
  rawQuery: string
): ModelPickerGroups {
  const matchedAll = options.filter((opt) => matchesModelQuery(opt, rawQuery));
  const matchedByKey = new Map<string, ModelOption>();
  for (const opt of matchedAll) {
    const key = `${opt.providerId}::${opt.id}`;
    if (!matchedByKey.has(key)) {
      matchedByKey.set(key, opt);
    }
  }

  // Favourites group ordered by each provider's saved favourite order
  const favGroup: ModelOption[] = [];
  const seenFav = new Set<string>();
  const providerIdsInOrder = Array.from(new Set(options.map((o) => o.providerId)));
  for (const pid of providerIdsInOrder) {
    const favIds = favorites[pid] ?? [];
    for (const modelId of favIds) {
      const key = `${pid}::${modelId}`;
      const match = matchedByKey.get(key);
      if (match && !seenFav.has(key)) {
        seenFav.add(key);
        favGroup.push(match);
      }
    }
  }

  // Recent group ordered by most recently used (capped at 5)
  const recentGroup: ModelOption[] = [];
  const seenRecent = new Set<string>();
  const sortedRecents = [...recents]
    .sort((a, b) => b.usedAt - a.usedAt)
    .slice(0, MAX_RECENT_MODELS);

  for (const entry of sortedRecents) {
    const key = `${entry.providerId}::${entry.model}`;
    const match = matchedByKey.get(key);
    if (match && !seenRecent.has(key)) {
      seenRecent.add(key);
      recentGroup.push(match);
    }
  }

  return {
    favorites: favGroup,
    recent: recentGroup,
    all: matchedAll,
    totalMatches: matchedAll.length,
    totalCount: options.length,
  };
}

function notifyPrefsChanged(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(MODEL_PREFS_EVENT));
  }
}

export function loadModelFavorites(): ModelFavoritesMap {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as ModelFavoritesMap) : {};
  } catch {
    return {};
  }
}

export function saveModelFavorites(map: ModelFavoritesMap): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(map));
    notifyPrefsChanged();
  } catch {
    // Ignore storage quota errors
  }
}

export function loadRecentModels(): RecentModelEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RECENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RecentModelEntry[]).slice(0, MAX_RECENT_MODELS) : [];
  } catch {
    return [];
  }
}

export function saveRecentModels(entries: RecentModelEntry[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      RECENTS_KEY,
      JSON.stringify(entries.slice(0, MAX_RECENT_MODELS))
    );
    notifyPrefsChanged();
  } catch {
    // Ignore storage quota errors
  }
}

export function addRecentModelUsage(providerId: string, modelId: string): RecentModelEntry[] {
  const next = recordRecentModel(loadRecentModels(), providerId, modelId);
  saveRecentModels(next);
  return next;
}
