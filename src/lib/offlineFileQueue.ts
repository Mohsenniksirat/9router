import type { WorkspaceNode } from '../types';
import {
  inferMimeType,
  normalizeWorkspacePathStrict,
  WorkspacePathError,
  type WorkspaceBackend,
} from './workspaceStorage';

export type QueuedFileOpKind = 'write' | 'mkdir' | 'delete' | 'move';
export type QueuedFileOpStatus = 'pending' | 'retrying' | 'failed';

export interface QueuedFileOperation {
  id: string;
  kind: QueuedFileOpKind;
  path: string;
  targetPath?: string;
  content?: string;
  mimeType?: string;
  createdAt: number;
  status: QueuedFileOpStatus;
  attempts: number;
  lastError?: string;
}

export interface FlushQueueResult {
  processed: number;
  succeeded: number;
  failed: number;
  remaining: number;
}

const OFFLINE_QUEUE_KEY = '9router_offline_file_queue_v1';
export const OFFLINE_QUEUE_EVENT = '9router:offline-queue-changed';
export const OFFLINE_SYNC_TAG = '9router-file-ops-sync';

let inMemoryFallbackQueue: QueuedFileOperation[] = [];
let activeFlushPromise: Promise<FlushQueueResult> | null = null;

export function isDeviceOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

function readRawQueue(): QueuedFileOperation[] {
  if (typeof localStorage === 'undefined') {
    return [...inMemoryFallbackQueue];
  }
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedFileOperation[]) : [];
  } catch {
    return [];
  }
}

function writeRawQueue(items: QueuedFileOperation[]): void {
  inMemoryFallbackQueue = [...items];
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
    } catch {
      // Ignore storage quota errors
    }
  }
  notifyQueueChanged();
}

function notifyQueueChanged(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_EVENT));
  }
}

/**
 * Attempts to register a Background Sync event on the active Service Worker
 * so supported Chromium/Android browsers can wake up when connectivity returns.
 */
export async function requestBackgroundFileSync(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return false;
  }
  try {
    const registration = (await navigator.serviceWorker.ready) as ServiceWorkerRegistration & {
      sync?: { register: (tag: string) => Promise<void> };
    };
    if (registration?.sync && typeof registration.sync.register === 'function') {
      await registration.sync.register(OFFLINE_SYNC_TAG);
      return true;
    }
  } catch {
    // Background Sync API is optional; window 'online' listener handles replay everywhere
  }
  return false;
}

export function listQueuedFileOperations(): QueuedFileOperation[] {
  return readRawQueue();
}

export function subscribeOfflineQueue(listener: (ops: QueuedFileOperation[]) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => listener(readRawQueue());
  window.addEventListener(OFFLINE_QUEUE_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(OFFLINE_QUEUE_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

export interface EnqueueFileOpInput {
  kind: QueuedFileOpKind;
  path: string;
  targetPath?: string;
  content?: string;
  mimeType?: string;
}

/**
 * Persists a pending file operation to the offline sync queue.
 * Coalesces consecutive pending writes to the exact same path to keep the queue compact.
 */
export function enqueueFileOperation(input: EnqueueFileOpInput): QueuedFileOperation {
  const safePath = normalizeWorkspacePathStrict(input.path);
  const safeTarget = input.targetPath
    ? normalizeWorkspacePathStrict(input.targetPath)
    : undefined;

  const current = readRawQueue();
  const entry: QueuedFileOperation = {
    id: `qop_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    kind: input.kind,
    path: safePath,
    targetPath: safeTarget,
    content: input.content,
    mimeType: input.mimeType,
    createdAt: Date.now(),
    status: 'pending',
    attempts: 0,
  };

  // Coalesce consecutive write to the exact same path if it is still pending at the tail
  const last = current[current.length - 1];
  let next: QueuedFileOperation[];
  if (
    last &&
    last.kind === 'write' &&
    entry.kind === 'write' &&
    last.path === entry.path &&
    last.status === 'pending'
  ) {
    next = [...current.slice(0, -1), { ...last, content: entry.content, mimeType: entry.mimeType, createdAt: entry.createdAt }];
  } else {
    next = [...current, entry];
  }

  writeRawQueue(next);
  void requestBackgroundFileSync();
  return next[next.length - 1];
}

export function removeQueuedFileOperation(id: string): void {
  const next = readRawQueue().filter((item) => item.id !== id);
  writeRawQueue(next);
}

export function clearOfflineFileQueue(): void {
  writeRawQueue([]);
}

async function applyOperationToBackend(
  op: QueuedFileOperation,
  backend: WorkspaceBackend,
  mirrorWrite?: (path: string, content: string) => Promise<boolean>
): Promise<void> {
  const safePath = normalizeWorkspacePathStrict(op.path);
  if (safePath === '/') {
    throw new WorkspacePathError('Cannot apply file operation to workspace root.');
  }

  if (op.kind === 'write') {
    const content = op.content ?? '';
    const node: WorkspaceNode = {
      path: safePath,
      name: safePath.split('/').pop() || safePath,
      kind: 'file',
      content,
      mimeType: op.mimeType || inferMimeType(safePath),
      size: new TextEncoder().encode(content).length,
      updatedAt: op.createdAt || Date.now(),
    };
    await backend.putNode(node);
    if (mirrorWrite) {
      await mirrorWrite(safePath, content);
    }
    return;
  }

  if (op.kind === 'mkdir') {
    await backend.putNode({
      path: safePath,
      name: safePath.split('/').pop() || safePath,
      kind: 'folder',
      content: '',
      mimeType: 'inode/directory',
      size: 0,
      updatedAt: op.createdAt || Date.now(),
    });
    return;
  }

  if (op.kind === 'delete') {
    await backend.deleteNode(safePath);
    return;
  }

  if (op.kind === 'move') {
    if (!op.targetPath) {
      throw new Error('Queued move operation is missing targetPath.');
    }
    const safeDst = normalizeWorkspacePathStrict(op.targetPath);
    if (safeDst === '/') {
      throw new WorkspacePathError('Cannot move to workspace root.');
    }
    if (safePath === safeDst) return;

    const existingSrc = await backend.getNode(safePath);
    if (!existingSrc) {
      // Already moved locally while offline; check if destination exists so replay stays idempotent
      const existingDst = await backend.getNode(safeDst);
      if (existingDst) {
        if (existingDst.kind === 'file' && mirrorWrite) {
          await mirrorWrite(safeDst, existingDst.content);
        }
        return;
      }
      throw new Error(`Source not found during sync: ${safePath}`);
    }

    if (existingSrc.kind === 'file') {
      await backend.putNode({
        ...existingSrc,
        path: safeDst,
        name: safeDst.split('/').pop() || safeDst,
        mimeType: inferMimeType(safeDst),
        updatedAt: Date.now(),
      });
      if (mirrorWrite) {
        await mirrorWrite(safeDst, existingSrc.content);
      }
      await backend.deleteNode(safePath);
      return;
    }

    const all = await backend.listAllNodes();
    const subtree = all.filter(
      (n) => n.path === safePath || n.path.startsWith(`${safePath}/`)
    );
    for (const folder of subtree.filter((n) => n.kind === 'folder')) {
      const nextPath = normalizeWorkspacePathStrict(`${safeDst}${folder.path.slice(safePath.length)}`);
      await backend.putNode({
        ...folder,
        path: nextPath,
        name: nextPath.split('/').pop() || nextPath,
        updatedAt: Date.now(),
      });
    }
    for (const file of subtree.filter((n) => n.kind === 'file')) {
      const nextPath = normalizeWorkspacePathStrict(`${safeDst}${file.path.slice(safePath.length)}`);
      await backend.putNode({
        ...file,
        path: nextPath,
        name: nextPath.split('/').pop() || nextPath,
        mimeType: inferMimeType(nextPath),
        updatedAt: Date.now(),
      });
      if (mirrorWrite) {
        await mirrorWrite(nextPath, file.content);
      }
    }
    await backend.deleteNode(safePath);
  }
}

/**
 * Replays all queued file operations in FIFO order against the given WorkspaceBackend.
 * Operations that succeed are removed; operations that fail remain in the queue with error details.
 */
export async function flushOfflineFileQueue(
  backend: WorkspaceBackend,
  options?: {
    mirrorWrite?: (path: string, content: string) => Promise<boolean>;
    onlyOperationId?: string;
  }
): Promise<FlushQueueResult> {
  if (activeFlushPromise && !options?.onlyOperationId) {
    return activeFlushPromise;
  }

  const run = async (): Promise<FlushQueueResult> => {
    const initial = readRawQueue();
    if (initial.length === 0) {
      return { processed: 0, succeeded: 0, failed: 0, remaining: 0 };
    }

    let processed = 0;
    let succeeded = 0;
    let failed = 0;
    const remaining: QueuedFileOperation[] = [];

    for (const op of initial) {
      if (options?.onlyOperationId && op.id !== options.onlyOperationId) {
        remaining.push(op);
        continue;
      }

      processed++;
      try {
        await applyOperationToBackend(op, backend, options?.mirrorWrite);
        succeeded++;
      } catch (err) {
        failed++;
        remaining.push({
          ...op,
          status: 'failed',
          attempts: op.attempts + 1,
          lastError: err instanceof Error ? err.message : String(err),
        });
      }
    }

    writeRawQueue(remaining);
    return {
      processed,
      succeeded,
      failed,
      remaining: remaining.length,
    };
  };

  if (options?.onlyOperationId) {
    return run();
  }

  activeFlushPromise = run().finally(() => {
    activeFlushPromise = null;
  });
  return activeFlushPromise;
}
