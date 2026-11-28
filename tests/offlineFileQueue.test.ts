import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearOfflineFileQueue,
  enqueueFileOperation,
  flushOfflineFileQueue,
  listQueuedFileOperations,
  removeQueuedFileOperation,
} from '../src/lib/offlineFileQueue';
import {
  inferMimeType,
  normalizeWorkspacePathStrict,
  type WorkspaceBackend,
} from '../src/lib/workspaceStorage';
import type { FileCheckpoint, WorkspaceNode } from '../src/types';

function createStubBackend(failOnPath?: string): WorkspaceBackend {
  const store = new Map<string, WorkspaceNode>();
  const checkpoints: FileCheckpoint[] = [];

  return {
    mode: 'web',
    rootLabel: 'Stub',
    async ensureStarterWorkspace() {},
    async listAllNodes() {
      return Array.from(store.values());
    },
    async getNode(rawPath: string) {
      return store.get(normalizeWorkspacePathStrict(rawPath)) ?? null;
    },
    async putNode(node: WorkspaceNode) {
      const p = normalizeWorkspacePathStrict(node.path);
      if (failOnPath && p === failOnPath) {
        throw new Error(`Simulated failure for ${p}`);
      }
      const saved: WorkspaceNode = {
        ...node,
        path: p,
        name: p.split('/').pop() || p,
        mimeType: node.kind === 'folder' ? 'inode/directory' : node.mimeType || inferMimeType(p),
        size: node.kind === 'folder' ? 0 : new TextEncoder().encode(node.content).length,
        updatedAt: node.updatedAt || Date.now(),
      };
      store.set(p, saved);
      return saved;
    },
    async deleteNode(rawPath: string) {
      const p = normalizeWorkspacePathStrict(rawPath);
      for (const key of Array.from(store.keys())) {
        if (key === p || key.startsWith(`${p}/`)) {
          store.delete(key);
        }
      }
    },
    async saveCheckpoint(cp: FileCheckpoint) {
      checkpoints.unshift(cp);
    },
    async listCheckpoints() {
      return checkpoints;
    },
    async restoreCheckpoint() {},
  };
}

test('offlineFileQueue: coalesces consecutive writes to same path and replays FIFO operations', async () => {
  clearOfflineFileQueue();

  enqueueFileOperation({ kind: 'mkdir', path: '/offline' });
  enqueueFileOperation({ kind: 'write', path: '/offline/note.md', content: 'v1' });
  enqueueFileOperation({ kind: 'write', path: '/offline/note.md', content: 'v2' });
  enqueueFileOperation({ kind: 'move', path: '/offline/note.md', targetPath: '/offline/final.md' });

  // Consecutive writes to /offline/note.md should coalesce into 1 write
  assert.equal(listQueuedFileOperations().length, 3);

  const backend = createStubBackend();
  const mirrored: string[] = [];
  const res = await flushOfflineFileQueue(backend, {
    mirrorWrite: async (path, content) => {
      mirrored.push(`${path}:${content}`);
      return true;
    },
  });

  assert.equal(res.processed, 3);
  assert.equal(res.succeeded, 3);
  assert.equal(res.failed, 0);
  assert.equal(res.remaining, 0);
  assert.equal(listQueuedFileOperations().length, 0);

  assert.equal(await backend.getNode('/offline/note.md'), null);
  const finalNode = await backend.getNode('/offline/final.md');
  assert.equal(finalNode?.content, 'v2');
  assert.deepEqual(mirrored, ['/offline/note.md:v2', '/offline/final.md:v2']);
});

test('offlineFileQueue: retains failed operations with error details and supports single-item removal', async () => {
  clearOfflineFileQueue();

  enqueueFileOperation({ kind: 'write', path: '/ok.txt', content: 'good' });
  const bad = enqueueFileOperation({ kind: 'write', path: '/broken.txt', content: 'bad' });

  const backend = createStubBackend('/broken.txt');
  const res = await flushOfflineFileQueue(backend);

  assert.equal(res.processed, 2);
  assert.equal(res.succeeded, 1);
  assert.equal(res.failed, 1);
  assert.equal(res.remaining, 1);

  const remaining = listQueuedFileOperations();
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, bad.id);
  assert.equal(remaining[0].status, 'failed');
  assert.equal(remaining[0].attempts, 1);
  assert.match(remaining[0].lastError ?? '', /Simulated failure/);

  removeQueuedFileOperation(bad.id);
  assert.equal(listQueuedFileOperations().length, 0);
});
