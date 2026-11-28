export type AppLanguage = 'fa' | 'en';
export type ThemeMode = 'dark' | 'light';
export type AccentSeed = 'teal' | 'indigo' | 'terracotta' | 'slate';
export type AppTab = 'agent' | 'files' | 'router' | 'stats';
export type AgentMode = 'plan' | 'build' | 'off';

export type ProviderKind =
  | 'built-in-gemini'
  | 'openai-compat'
  | 'cloudflare-worker'
  | 'custom';

export interface ProviderKeyEntry {
  id: string;
  label: string;
  /** Masked preview shown in UI, e.g. sk-•••9a2f */
  maskedPreview: string;
  /** AES-GCM encrypted payload stored locally */
  encryptedKey: string;
  enabled: boolean;
  healthStatus: 'untested' | 'healthy' | 'degraded' | 'error';
  lastLatencyMs?: number;
  lastCheckedAt?: number;
  lastError?: string;
  cooldownUntil?: number;
  usageCount: number;
}

export interface ProviderConfig {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl?: string;
  models: string[];
  defaultModel: string;
  keyStrategy: 'round-robin' | 'priority';
  roundRobinIndex: number;
  customHeaders?: Record<string, string>;
  keys: ProviderKeyEntry[];
  enabled: boolean;
  notes?: string;
}

export interface ComboTier {
  id: string;
  providerId: string;
  model: string;
  tierLabel: string;
}

export interface ComboConfig {
  id: string;
  name: string;
  description: string;
  strategy: 'fallback-chain' | 'round-robin' | 'fastest-healthy';
  roundRobinIndex: number;
  tiers: ComboTier[];
}

export type ActiveRouteSelection =
  | { type: 'combo'; comboId: string }
  | { type: 'provider'; providerId: string; model: string };

export interface WorkspaceNode {
  path: string;
  name: string;
  kind: 'file' | 'folder';
  content: string;
  mimeType: string;
  size: number;
  updatedAt: number;
  modifiedByAgent?: boolean;
}

export interface FileCheckpoint {
  id: string;
  path: string;
  action: 'create' | 'update' | 'delete';
  previousContent: string | null;
  newContent: string | null;
  summary: string;
  createdAt: number;
}

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  dataBase64: string;
  previewUrl?: string;
  size: number;
}

export interface AgentToolStep {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: 'running' | 'awaiting_approval' | 'approved' | 'rejected' | 'completed' | 'error';
  output?: string;
  summary?: string;
  savedTokens?: number;
  diff?: DiffPreviewData;
  checkpointId?: string;
}

export interface DiffLine {
  type: 'context' | 'add' | 'del';
  oldLine?: number;
  newLine?: number;
  text: string;
}

export interface DiffPreviewData {
  path: string;
  action: 'create' | 'update' | 'delete';
  additions: number;
  deletions: number;
  lines: DiffLine[];
}

export interface RouteAttemptSummary {
  providerId: string;
  providerName: string;
  model: string;
  keyId?: string;
  status: 'success' | 'failed' | 'rate_limited';
  httpStatus?: number;
  latencyMs: number;
  error?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  thinking?: string;
  rawModelParts?: unknown[];
  stopped?: boolean;
  createdAt: number;
  attachments?: ChatAttachment[];
  mentionedFiles?: string[];
  toolSteps?: AgentToolStep[];
  routing?: {
    providerName: string;
    model: string;
    latencyMs: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    fallbackUsed: boolean;
    attempts: RouteAttemptSummary[];
  };
  error?: string;
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  agentMode: AgentMode;
  autoApproveBuild: boolean;
  messages: ChatMessage[];
}

export interface UsageRecord {
  id: string;
  timestamp: number;
  providerId: string;
  providerName: string;
  model: string;
  success: boolean;
  fallbackTriggered: boolean;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  rtkSavedTokens: number;
}

export type ChangeApprovalMode = 'ask' | 'accept-all';

export interface AppSettings {
  language: AppLanguage;
  theme: ThemeMode;
  accentSeed: AccentSeed;
  rtkCompression: boolean;
  changeApprovalMode: ChangeApprovalMode;
  vaultPinHash?: string;
}
