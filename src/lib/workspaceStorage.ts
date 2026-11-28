import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { FilePicker } from '@capawesome/capacitor-file-picker';
import { ScopedStorage, type FolderRef } from '@daniele-rolli/capacitor-scoped-storage';
import JSZip from 'jszip';
import type { FileCheckpoint, WorkspaceNode } from '../types';

export const NATIVE_WORKSPACE_ROOT = '9Router';
export const NATIVE_WORKSPACE_DIRECTORY = Directory.Documents;

const DB_NAME = '9router_android_workspace_v1';
const DB_VERSION = 1;
const FILES_STORE = 'files';
const CHECKPOINTS_STORE = 'checkpoints';
const WEB_SEEDED_FLAG = '9router_workspace_seeded_v1';
const NATIVE_SEEDED_FLAG = '9router_native_workspace_seeded_v1';
const NATIVE_MIGRATION_FLAG = '9router_native_idb_migration_v1';
const NATIVE_CHECKPOINTS_FILE = '9router_checkpoints_v1.json';
const WORKSPACE_ROOT_PREF_KEY = '9router_workspace_root_v1';

export class WorkspacePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspacePathError';
  }
}

/**
 * Strictly normalizes a workspace-relative path and REJECTS any path traversal
 * (`..`), null bytes, URL schemes, or drive prefixes that attempt to escape the root.
 */
export function normalizeWorkspacePathStrict(input: string): string {
  if (typeof input !== 'string') {
    throw new WorkspacePathError('Path must be a string.');
  }
  const trimmed = input.trim();
  if (!trimmed || trimmed === '/' || trimmed === '.') {
    return '/';
  }
  if (trimmed.includes('\0')) {
    throw new WorkspacePathError('Invalid path: null bytes are not allowed.');
  }
  if (/^[a-zA-Z]:/.test(trimmed) || /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    throw new WorkspacePathError(`Path escapes workspace root: "${input}"`);
  }

  const normalizedSlashes = trimmed.replace(/\\/g, '/');
  const rawSegments = normalizedSlashes.split('/');
  const resolved: string[] = [];

  for (const seg of rawSegments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      throw new WorkspacePathError(
        `Path traversal ("..") is forbidden and cannot escape the workspace root: "${input}"`
      );
    }
    resolved.push(seg);
  }

  return resolved.length > 0 ? `/${resolved.join('/')}` : '/';
}

/**
 * Resolves a workspace path to a relative path under `Directory.Documents/9Router`.
 * Always verifies containment under the `9Router` root folder.
 */
export function resolveNativeRelativePath(workspacePath: string): string {
  const normalized = normalizeWorkspacePathStrict(workspacePath);
  const rel =
    normalized === '/'
      ? NATIVE_WORKSPACE_ROOT
      : `${NATIVE_WORKSPACE_ROOT}${normalized}`;

  if (
    rel !== NATIVE_WORKSPACE_ROOT &&
    !rel.startsWith(`${NATIVE_WORKSPACE_ROOT}/`)
  ) {
    throw new WorkspacePathError(`Resolved native path escapes ${NATIVE_WORKSPACE_ROOT}: ${rel}`);
  }
  if (rel.split('/').some((seg) => seg === '..')) {
    throw new WorkspacePathError(`Resolved native path contains traversal: ${rel}`);
  }
  return rel;
}

/**
 * Resolves a workspace path to a relative path within an Android SAF granted tree.
 * Strips leading slash (required by ScopedStorage's splitPath) and guarantees
 * zero traversal or content:// scheme injection.
 */
export function resolveSafRelativePath(workspacePath: string): string {
  const normalized = normalizeWorkspacePathStrict(workspacePath);
  if (normalized === '/') return '';
  const rel = normalized.replace(/^\/+/, '');
  if (
    rel.startsWith('content://') ||
    rel.split('/').some((seg) => !seg || seg === '.' || seg === '..')
  ) {
    throw new WorkspacePathError(`Resolved SAF path escapes granted folder root: ${workspacePath}`);
  }
  return rel;
}

export function inferMimeType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.mdx')) return 'text/markdown';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return 'text/typescript';
  if (lower.endsWith('.js') || lower.endsWith('.jsx') || lower.endsWith('.mjs')) {
    return 'text/javascript';
  }
  if (lower.endsWith('.py')) return 'text/x-python';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html';
  if (lower.endsWith('.css') || lower.endsWith('.scss')) return 'text/css';
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'text/yaml';
  if (lower.endsWith('.xml')) return 'application/xml';
  if (lower.endsWith('.sql')) return 'application/sql';
  if (lower.endsWith('.sh') || lower.endsWith('.bash')) return 'text/x-shellscript';
  return 'text/plain';
}

export interface WorkspaceBackend {
  readonly mode: 'native' | 'web';
  readonly rootLabel: string;
  ensureStarterWorkspace(): Promise<void>;
  listAllNodes(): Promise<WorkspaceNode[]>;
  getNode(rawPath: string): Promise<WorkspaceNode | null>;
  putNode(node: WorkspaceNode): Promise<WorkspaceNode>;
  deleteNode(rawPath: string): Promise<void>;
  saveCheckpoint(cp: FileCheckpoint): Promise<void>;
  listCheckpoints(): Promise<FileCheckpoint[]>;
  restoreCheckpoint(cp: FileCheckpoint): Promise<void>;
}

const STARTER_FILES: Array<{ path: string; kind: 'file' | 'folder'; content: string }> = [
  { path: '/notes', kind: 'folder', content: '' },
  { path: '/scripts', kind: 'folder', content: '' },
  {
    path: '/README.md',
    kind: 'file',
    content: `# 9Router Mobile Workspace

به فضای فایل داخلی **9Router Android** خوش آمدید.
ایجنت هوشمند می‌تواند فایل‌های این پوشه را بخواند، جستجو کند و با **تایید و نمایش Diff** ویرایش نماید.

## کارهای سریع
- در تب **ایجنت** عبارت \`@README.md\` را بنویسید تا مستقیم به کانتکست اضافه شود.
- بین حالت **برنامه‌ریزی (Plan)** و **ساخت (Build)** جابه‌جا شوید.
- از تب **فایل‌ها** می‌توانید فایل‌های واقعی گوشی را Import یا کل فضا را به صورت ZIP خروجی بگیرید.
`,
  },
  {
    path: '/notes/roadmap.md',
    kind: 'file',
    content: `# ایده‌ها و یادداشت‌های پروژه

- [x] پشتیبانی از چند ارائه‌دهنده و چرخش Round-Robin
- [x] اتصال به Cloudflare Worker و کشف خودکار مدل‌ها
- [ ] تست پرامپت‌های کدنویسی با DeepSeek و Groq
- [ ] تهیه نسخه پشتیبان ZIP از فایل‌های پروژه روی گوشی
`,
  },
  {
    path: '/scripts/router_demo.py',
    kind: 'file',
    content: `"""Simple multi-provider key rotation demo."""

PROVIDERS = [
    {"name": "groq", "model": "llama-3.3-70b-versatile"},
    {"name": "deepseek", "model": "deepseek-chat"},
    {"name": "gemini", "model": "gemini-4-hydrogen"},
]


def pick_provider(attempt: int) -> dict:
    index = attempt % len(PROVIDERS)
    return PROVIDERS[index]


if __name__ == "__main__":
    for i in range(3):
        print(f"Attempt {i + 1}:", pick_provider(i))
`,
  },
];

function sortWorkspaceNodes(nodes: WorkspaceNode[]): WorkspaceNode[] {
  return [...nodes].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
    return a.path.localeCompare(b.path);
  });
}

function openIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FILES_STORE)) {
        db.createObjectStore(FILES_STORE, { keyPath: 'path' });
      }
      if (!db.objectStoreNames.contains(CHECKPOINTS_STORE)) {
        db.createObjectStore(CHECKPOINTS_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Reads raw IndexedDB workspace nodes directly (used by WebIndexedDbBackend
 * and by the one-time non-destructive native migration check).
 */
export async function listIndexedDbNodesRaw(): Promise<WorkspaceNode[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const db = await openIndexedDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(FILES_STORE, 'readonly');
      const req = tx.objectStore(FILES_STORE).getAll();
      req.onsuccess = () => resolve(sortWorkspaceNodes((req.result as WorkspaceNode[]) || []));
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

class WebIndexedDbBackend implements WorkspaceBackend {
  readonly mode = 'web' as const;
  readonly rootLabel = 'IndexedDB';

  async ensureStarterWorkspace(): Promise<void> {
    if (localStorage.getItem(WEB_SEEDED_FLAG)) return;
    const existing = await this.listAllNodes();
    if (existing.length === 0) {
      const now = Date.now();
      for (const item of STARTER_FILES) {
        await this.putNode({
          path: item.path,
          name: item.path.split('/').pop() || item.path,
          kind: item.kind,
          content: item.content,
          mimeType: item.kind === 'folder' ? 'inode/directory' : inferMimeType(item.path),
          size: new Blob([item.content]).size,
          updatedAt: now,
        });
      }
    }
    localStorage.setItem(WEB_SEEDED_FLAG, '1');
  }

  async listAllNodes(): Promise<WorkspaceNode[]> {
    return listIndexedDbNodesRaw();
  }

  async getNode(rawPath: string): Promise<WorkspaceNode | null> {
    const path = normalizeWorkspacePathStrict(rawPath);
    const db = await openIndexedDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(FILES_STORE, 'readonly');
      const req = tx.objectStore(FILES_STORE).get(path);
      req.onsuccess = () => resolve((req.result as WorkspaceNode) ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  async putNode(node: WorkspaceNode): Promise<WorkspaceNode> {
    const path = normalizeWorkspacePathStrict(node.path);
    if (path === '/') {
      throw new WorkspacePathError('Cannot overwrite workspace root.');
    }
    const normalized: WorkspaceNode = {
      ...node,
      path,
      name: path.split('/').pop() || '/',
      size: node.kind === 'folder' ? 0 : new Blob([node.content]).size,
      updatedAt: Date.now(),
    };

    const parts = path.split('/').filter(Boolean);
    const db = await openIndexedDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(FILES_STORE, 'readwrite');
      const store = tx.objectStore(FILES_STORE);
      for (let i = 1; i < parts.length; i++) {
        const folderPath = `/${parts.slice(0, i).join('/')}`;
        store.put({
          path: folderPath,
          name: parts[i - 1],
          kind: 'folder',
          content: '',
          mimeType: 'inode/directory',
          size: 0,
          updatedAt: Date.now(),
        } satisfies WorkspaceNode);
      }
      store.put(normalized);
      tx.oncomplete = () => resolve(normalized);
      tx.onerror = () => reject(tx.error);
    });
  }

  async deleteNode(rawPath: string): Promise<void> {
    const path = normalizeWorkspacePathStrict(rawPath);
    if (path === '/') {
      throw new WorkspacePathError('Cannot delete workspace root.');
    }
    const all = await this.listAllNodes();
    const toDelete = all.filter(
      (n) => n.path === path || n.path.startsWith(`${path}/`)
    );
    const db = await openIndexedDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(FILES_STORE, 'readwrite');
      const store = tx.objectStore(FILES_STORE);
      for (const item of toDelete) {
        store.delete(item.path);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async saveCheckpoint(cp: FileCheckpoint): Promise<void> {
    const db = await openIndexedDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(CHECKPOINTS_STORE, 'readwrite');
      tx.objectStore(CHECKPOINTS_STORE).put(cp);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async listCheckpoints(): Promise<FileCheckpoint[]> {
    const db = await openIndexedDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(CHECKPOINTS_STORE, 'readonly');
      const req = tx.objectStore(CHECKPOINTS_STORE).getAll();
      req.onsuccess = () => {
        const list = ((req.result as FileCheckpoint[]) || []).sort(
          (a, b) => b.createdAt - a.createdAt
        );
        resolve(list.slice(0, 60));
      };
      req.onerror = () => reject(req.error);
    });
  }

  async restoreCheckpoint(cp: FileCheckpoint): Promise<void> {
    if (cp.previousContent === null) {
      await this.deleteNode(cp.path);
    } else {
      await this.putNode({
        path: cp.path,
        name: cp.path.split('/').pop() || cp.path,
        kind: 'file',
        content: cp.previousContent,
        mimeType: inferMimeType(cp.path),
        size: new Blob([cp.previousContent]).size,
        updatedAt: Date.now(),
        modifiedByAgent: false,
      });
    }
  }
}

class NativeFilesystemBackend implements WorkspaceBackend {
  readonly mode = 'native' as const;
  readonly rootLabel = `Documents/${NATIVE_WORKSPACE_ROOT}`;

  private async ensureRootFolder(): Promise<void> {
    try {
      await Filesystem.mkdir({
        path: NATIVE_WORKSPACE_ROOT,
        directory: NATIVE_WORKSPACE_DIRECTORY,
        recursive: true,
      });
    } catch {
      // Directory already exists — safe to ignore
    }
  }

  async ensureStarterWorkspace(): Promise<void> {
    await this.ensureRootFolder();
    if (localStorage.getItem(NATIVE_SEEDED_FLAG)) return;

    const existingNative = await this.listAllNodes();
    if (existingNative.length > 0) {
      localStorage.setItem(NATIVE_SEEDED_FLAG, '1');
      return;
    }

    // If legacy IndexedDB has files and migration hasn't been handled yet,
    // leave Documents/9Router empty so the user sees the non-destructive migration prompt.
    if (!localStorage.getItem(NATIVE_MIGRATION_FLAG)) {
      const legacyNodes = await listIndexedDbNodesRaw();
      if (legacyNodes.length > 0) {
        return;
      }
    }

    const now = Date.now();
    for (const item of STARTER_FILES) {
      await this.putNode({
        path: item.path,
        name: item.path.split('/').pop() || item.path,
        kind: item.kind,
        content: item.content,
        mimeType: item.kind === 'folder' ? 'inode/directory' : inferMimeType(item.path),
        size: new Blob([item.content]).size,
        updatedAt: now,
      });
    }
    localStorage.setItem(NATIVE_SEEDED_FLAG, '1');
  }

  async listAllNodes(): Promise<WorkspaceNode[]> {
    await this.ensureRootFolder();
    const collected: WorkspaceNode[] = [];

    const walk = async (workspacePrefix: string, depth: number): Promise<void> => {
      if (depth > 16) return;
      const nativeDirPath = resolveNativeRelativePath(workspacePrefix);
      let entries;
      try {
        const res = await Filesystem.readdir({
          path: nativeDirPath,
          directory: NATIVE_WORKSPACE_DIRECTORY,
        });
        entries = res.files;
      } catch {
        return;
      }

      for (const entry of entries) {
        if (!entry.name || entry.name === '.' || entry.name === '..') continue;
        const childWorkspacePath =
          workspacePrefix === '/'
            ? `/${entry.name}`
            : `${workspacePrefix}/${entry.name}`;
        let safePath: string;
        try {
          safePath = normalizeWorkspacePathStrict(childWorkspacePath);
        } catch {
          continue;
        }

        if (entry.type === 'directory') {
          collected.push({
            path: safePath,
            name: entry.name,
            kind: 'folder',
            content: '',
            mimeType: 'inode/directory',
            size: 0,
            updatedAt: entry.mtime || Date.now(),
          });
          await walk(safePath, depth + 1);
        } else {
          let content = '';
          try {
            const readRes = await Filesystem.readFile({
              path: resolveNativeRelativePath(safePath),
              directory: NATIVE_WORKSPACE_DIRECTORY,
              encoding: Encoding.UTF8,
            });
            content = typeof readRes.data === 'string' ? readRes.data : '';
          } catch {
            content = '';
          }
          collected.push({
            path: safePath,
            name: entry.name,
            kind: 'file',
            content,
            mimeType: inferMimeType(safePath),
            size: entry.size || new Blob([content]).size,
            updatedAt: entry.mtime || Date.now(),
          });
        }
      }
    };

    await walk('/', 0);
    return sortWorkspaceNodes(collected);
  }

  async getNode(rawPath: string): Promise<WorkspaceNode | null> {
    const path = normalizeWorkspacePathStrict(rawPath);
    if (path === '/') return null;
    await this.ensureRootFolder();
    const nativePath = resolveNativeRelativePath(path);

    let stat;
    try {
      stat = await Filesystem.stat({
        path: nativePath,
        directory: NATIVE_WORKSPACE_DIRECTORY,
      });
    } catch {
      return null;
    }

    const name = path.split('/').pop() || path;
    if (stat.type === 'directory') {
      return {
        path,
        name,
        kind: 'folder',
        content: '',
        mimeType: 'inode/directory',
        size: 0,
        updatedAt: stat.mtime || Date.now(),
      };
    }

    const readRes = await Filesystem.readFile({
      path: nativePath,
      directory: NATIVE_WORKSPACE_DIRECTORY,
      encoding: Encoding.UTF8,
    });
    const content = typeof readRes.data === 'string' ? readRes.data : '';
    return {
      path,
      name,
      kind: 'file',
      content,
      mimeType: inferMimeType(path),
      size: stat.size || new Blob([content]).size,
      updatedAt: stat.mtime || Date.now(),
    };
  }

  async putNode(node: WorkspaceNode): Promise<WorkspaceNode> {
    const path = normalizeWorkspacePathStrict(node.path);
    if (path === '/') {
      throw new WorkspacePathError('Cannot overwrite workspace root.');
    }
    await this.ensureRootFolder();
    const nativePath = resolveNativeRelativePath(path);

    if (node.kind === 'folder') {
      try {
        await Filesystem.mkdir({
          path: nativePath,
          directory: NATIVE_WORKSPACE_DIRECTORY,
          recursive: true,
        });
      } catch {
        // Already exists
      }
      return {
        ...node,
        path,
        name: path.split('/').pop() || path,
        content: '',
        mimeType: 'inode/directory',
        size: 0,
        updatedAt: Date.now(),
      };
    }

    await Filesystem.writeFile({
      path: nativePath,
      directory: NATIVE_WORKSPACE_DIRECTORY,
      data: node.content,
      encoding: Encoding.UTF8,
      recursive: true,
    });

    return {
      ...node,
      path,
      name: path.split('/').pop() || path,
      mimeType: node.mimeType || inferMimeType(path),
      size: new Blob([node.content]).size,
      updatedAt: Date.now(),
    };
  }

  async deleteNode(rawPath: string): Promise<void> {
    const path = normalizeWorkspacePathStrict(rawPath);
    if (path === '/') {
      throw new WorkspacePathError('Cannot delete workspace root.');
    }
    const nativePath = resolveNativeRelativePath(path);
    let stat;
    try {
      stat = await Filesystem.stat({
        path: nativePath,
        directory: NATIVE_WORKSPACE_DIRECTORY,
      });
    } catch {
      return;
    }

    if (stat.type === 'directory') {
      await Filesystem.rmdir({
        path: nativePath,
        directory: NATIVE_WORKSPACE_DIRECTORY,
        recursive: true,
      });
    } else {
      await Filesystem.deleteFile({
        path: nativePath,
        directory: NATIVE_WORKSPACE_DIRECTORY,
      });
    }
  }

  private async readCheckpointsFromDataDir(): Promise<FileCheckpoint[]> {
    try {
      const res = await Filesystem.readFile({
        path: NATIVE_CHECKPOINTS_FILE,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
      if (typeof res.data !== 'string' || !res.data.trim()) return [];
      const parsed = JSON.parse(res.data);
      return Array.isArray(parsed) ? (parsed as FileCheckpoint[]) : [];
    } catch {
      return [];
    }
  }

  private async writeCheckpointsToDataDir(list: FileCheckpoint[]): Promise<void> {
    await Filesystem.writeFile({
      path: NATIVE_CHECKPOINTS_FILE,
      directory: Directory.Data,
      data: JSON.stringify(list.slice(0, 60)),
      encoding: Encoding.UTF8,
      recursive: true,
    });
  }

  async saveCheckpoint(cp: FileCheckpoint): Promise<void> {
    const current = await this.readCheckpointsFromDataDir();
    const next = [cp, ...current.filter((item) => item.id !== cp.id)]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 60);
    await this.writeCheckpointsToDataDir(next);
  }

  async listCheckpoints(): Promise<FileCheckpoint[]> {
    const current = await this.readCheckpointsFromDataDir();
    return current.sort((a, b) => b.createdAt - a.createdAt).slice(0, 60);
  }

  async restoreCheckpoint(cp: FileCheckpoint): Promise<void> {
    if (cp.previousContent === null) {
      await this.deleteNode(cp.path);
    } else {
      await this.putNode({
        path: cp.path,
        name: cp.path.split('/').pop() || cp.path,
        kind: 'file',
        content: cp.previousContent,
        mimeType: inferMimeType(cp.path),
        size: new Blob([cp.previousContent]).size,
        updatedAt: Date.now(),
        modifiedByAgent: false,
      });
    }
  }
}

interface RawScopedReaddirEntry {
  name?: string;
  isDir?: boolean;
  type?: 'directory' | 'file' | 'unknown';
  size?: number | null;
  mtime?: number | null;
}

function normalizeScopedMtime(raw: number | null | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return Date.now();
  }
  // CapacitorScopedStorage.java returns epoch seconds (lastModified() / 1000.0)
  return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
}

function hashFolderId(id: string): string {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function extractFriendlySafName(folder: FolderRef): string {
  if (folder.name && folder.name.trim()) return folder.name.trim();
  try {
    const decoded = decodeURIComponent(folder.id);
    const tail = decoded.split(':').pop() || decoded.split('/').pop() || 'Picked Folder';
    return tail.replace(/^\/+/, '') || 'Picked Folder';
  } catch {
    return 'Picked Folder';
  }
}

/**
 * Third WorkspaceBackend implementation backed by Android Storage Access Framework
 * (ACTION_OPEN_DOCUMENT_TREE + takePersistableUriPermission) via
 * @daniele-rolli/capacitor-scoped-storage.
 */
class SafTreeWorkspaceBackend implements WorkspaceBackend {
  readonly mode = 'native' as const;
  readonly folder: FolderRef;
  readonly folderName: string;
  readonly rootLabel: string;
  private readonly checkpointsFile: string;

  constructor(folder: FolderRef) {
    this.folderName = extractFriendlySafName(folder);
    this.folder = { id: folder.id, name: this.folderName };
    this.rootLabel = `SAF · ${this.folderName}`;
    this.checkpointsFile = `9router_checkpoints_saf_${hashFolderId(folder.id)}.json`;
  }

  async ensureStarterWorkspace(): Promise<void> {
    // Never inject starter files into a user's real device folder;
    // simply probe root readability to verify the SAF grant is live.
    await ScopedStorage.readdir({ folder: this.folder });
  }

  async listAllNodes(): Promise<WorkspaceNode[]> {
    const collected: WorkspaceNode[] = [];

    const walk = async (workspacePrefix: string, depth: number): Promise<void> => {
      if (depth > 16) return;
      const relDir = resolveSafRelativePath(workspacePrefix);
      let entries: RawScopedReaddirEntry[] = [];
      try {
        const res = relDir
          ? await ScopedStorage.readdir({ folder: this.folder, path: relDir })
          : await ScopedStorage.readdir({ folder: this.folder });
        entries = (res.entries || []) as RawScopedReaddirEntry[];
      } catch {
        return;
      }

      for (const entry of entries) {
        const entryName = entry.name?.trim();
        if (!entryName || entryName === '.' || entryName === '..') continue;

        const childWorkspacePath =
          workspacePrefix === '/' ? `/${entryName}` : `${workspacePrefix}/${entryName}`;
        let safePath: string;
        try {
          safePath = normalizeWorkspacePathStrict(childWorkspacePath);
        } catch {
          continue;
        }

        const isDir = entry.type === 'directory' || entry.isDir === true;
        const updatedAt = normalizeScopedMtime(entry.mtime);

        if (isDir) {
          collected.push({
            path: safePath,
            name: entryName,
            kind: 'folder',
            content: '',
            mimeType: 'inode/directory',
            size: 0,
            updatedAt,
          });
          await walk(safePath, depth + 1);
        } else {
          let content = '';
          const entrySize = typeof entry.size === 'number' && entry.size >= 0 ? entry.size : 0;
          // Guard against OOM on huge binary files inside user-picked folders
          if (entrySize <= 2 * 1024 * 1024) {
            try {
              const readRes = await ScopedStorage.readFile({
                folder: this.folder,
                path: resolveSafRelativePath(safePath),
                encoding: 'utf8',
              });
              content = typeof readRes.data === 'string' ? readRes.data : '';
            } catch {
              content = '';
            }
          }
          collected.push({
            path: safePath,
            name: entryName,
            kind: 'file',
            content,
            mimeType: inferMimeType(safePath),
            size: entrySize || new Blob([content]).size,
            updatedAt,
          });
        }
      }
    };

    await walk('/', 0);
    return sortWorkspaceNodes(collected);
  }

  async getNode(rawPath: string): Promise<WorkspaceNode | null> {
    const path = normalizeWorkspacePathStrict(rawPath);
    if (path === '/') return null;
    const rel = resolveSafRelativePath(path);

    let stat;
    try {
      stat = await ScopedStorage.stat({ folder: this.folder, path: rel });
    } catch {
      return null;
    }

    const name = path.split('/').pop() || path;
    const updatedAt = normalizeScopedMtime(stat.mtime);

    if (stat.type === 'directory') {
      return {
        path,
        name,
        kind: 'folder',
        content: '',
        mimeType: 'inode/directory',
        size: 0,
        updatedAt,
      };
    }

    const readRes = await ScopedStorage.readFile({
      folder: this.folder,
      path: rel,
      encoding: 'utf8',
    });
    const content = typeof readRes.data === 'string' ? readRes.data : '';
    return {
      path,
      name,
      kind: 'file',
      content,
      mimeType: inferMimeType(path),
      size: typeof stat.size === 'number' && stat.size >= 0 ? stat.size : new Blob([content]).size,
      updatedAt,
    };
  }

  async putNode(node: WorkspaceNode): Promise<WorkspaceNode> {
    const path = normalizeWorkspacePathStrict(node.path);
    if (path === '/') {
      throw new WorkspacePathError('Cannot overwrite workspace root.');
    }
    const rel = resolveSafRelativePath(path);

    if (node.kind === 'folder') {
      await ScopedStorage.mkdir({
        folder: this.folder,
        path: rel,
        recursive: true,
      });
      return {
        ...node,
        path,
        name: path.split('/').pop() || path,
        content: '',
        mimeType: 'inode/directory',
        size: 0,
        updatedAt: Date.now(),
      };
    }

    // Use application/octet-stream so Android DocumentsProvider preserves exact file extensions
    // (.ts, .tsx, .md, .py, .json) without auto-appending .txt.
    await ScopedStorage.writeFile({
      folder: this.folder,
      path: rel,
      data: node.content,
      encoding: 'utf8',
      mimeType: 'application/octet-stream',
    });

    return {
      ...node,
      path,
      name: path.split('/').pop() || path,
      mimeType: node.mimeType || inferMimeType(path),
      size: new Blob([node.content]).size,
      updatedAt: Date.now(),
    };
  }

  async deleteNode(rawPath: string): Promise<void> {
    const path = normalizeWorkspacePathStrict(rawPath);
    if (path === '/') {
      throw new WorkspacePathError('Cannot delete workspace root.');
    }
    const rel = resolveSafRelativePath(path);

    let stat;
    try {
      stat = await ScopedStorage.stat({ folder: this.folder, path: rel });
    } catch {
      return;
    }

    if (stat.type === 'directory') {
      await ScopedStorage.rmdir({ folder: this.folder, path: rel, recursive: true });
    } else {
      await ScopedStorage.deleteFile({ folder: this.folder, path: rel });
    }
  }

  private async readCheckpointsFromDataDir(): Promise<FileCheckpoint[]> {
    try {
      const res = await Filesystem.readFile({
        path: this.checkpointsFile,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
      if (typeof res.data !== 'string' || !res.data.trim()) return [];
      const parsed = JSON.parse(res.data);
      return Array.isArray(parsed) ? (parsed as FileCheckpoint[]) : [];
    } catch {
      return [];
    }
  }

  private async writeCheckpointsToDataDir(list: FileCheckpoint[]): Promise<void> {
    await Filesystem.writeFile({
      path: this.checkpointsFile,
      directory: Directory.Data,
      data: JSON.stringify(list.slice(0, 60)),
      encoding: Encoding.UTF8,
      recursive: true,
    });
  }

  async saveCheckpoint(cp: FileCheckpoint): Promise<void> {
    const current = await this.readCheckpointsFromDataDir();
    const next = [cp, ...current.filter((item) => item.id !== cp.id)]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 60);
    await this.writeCheckpointsToDataDir(next);
  }

  async listCheckpoints(): Promise<FileCheckpoint[]> {
    const current = await this.readCheckpointsFromDataDir();
    return current.sort((a, b) => b.createdAt - a.createdAt).slice(0, 60);
  }

  async restoreCheckpoint(cp: FileCheckpoint): Promise<void> {
    if (cp.previousContent === null) {
      await this.deleteNode(cp.path);
    } else {
      await this.putNode({
        path: cp.path,
        name: cp.path.split('/').pop() || cp.path,
        kind: 'file',
        content: cp.previousContent,
        mimeType: inferMimeType(cp.path),
        size: new Blob([cp.previousContent]).size,
        updatedAt: Date.now(),
        modifiedByAgent: false,
      });
    }
  }
}

export interface PersistedWorkspaceRootPref {
  kind: 'default' | 'saf';
  folder?: { id: string; name: string };
}

export interface WorkspaceRootInfo {
  kind: 'default' | 'saf' | 'web';
  label: string;
  safFolder?: { id: string; name: string };
  grantStatus: 'ready' | 'needs-repick';
}

const webBackend = new WebIndexedDbBackend();
const nativeBackend = new NativeFilesystemBackend();
let activeSafBackend: SafTreeWorkspaceBackend | null = null;
let safGrantStatus: 'ready' | 'needs-repick' = 'ready';

function loadWorkspaceRootPref(): PersistedWorkspaceRootPref {
  if (typeof localStorage === 'undefined') return { kind: 'default' };
  try {
    const raw = localStorage.getItem(WORKSPACE_ROOT_PREF_KEY);
    if (!raw) return { kind: 'default' };
    const parsed = JSON.parse(raw) as PersistedWorkspaceRootPref;
    if (parsed && parsed.kind === 'saf' && parsed.folder?.id) {
      return {
        kind: 'saf',
        folder: {
          id: parsed.folder.id,
          name: parsed.folder.name || extractFriendlySafName(parsed.folder),
        },
      };
    }
  } catch {
    // Ignore malformed preference
  }
  return { kind: 'default' };
}

function saveWorkspaceRootPref(pref: PersistedWorkspaceRootPref): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(WORKSPACE_ROOT_PREF_KEY, JSON.stringify(pref));
  } catch {
    // Ignore quota errors
  }
}

function syncActiveSafFromPref(): void {
  if (!Capacitor.isNativePlatform()) {
    activeSafBackend = null;
    return;
  }
  const pref = loadWorkspaceRootPref();
  if (pref.kind === 'saf' && pref.folder?.id) {
    if (!activeSafBackend || activeSafBackend.folder.id !== pref.folder.id) {
      activeSafBackend = new SafTreeWorkspaceBackend(pref.folder);
    }
  } else {
    activeSafBackend = null;
    safGrantStatus = 'ready';
  }
}

export function isNativeWorkspace(): boolean {
  return Capacitor.isNativePlatform();
}

export function getWorkspaceBackend(): WorkspaceBackend {
  if (!isNativeWorkspace()) return webBackend;
  syncActiveSafFromPref();
  if (activeSafBackend && safGrantStatus === 'ready') {
    return activeSafBackend;
  }
  return nativeBackend;
}

export function getWorkspaceRootInfo(): WorkspaceRootInfo {
  if (!isNativeWorkspace()) {
    return {
      kind: 'web',
      label: webBackend.rootLabel,
      grantStatus: 'ready',
    };
  }
  syncActiveSafFromPref();
  const pref = loadWorkspaceRootPref();
  if (pref.kind === 'saf' && pref.folder) {
    return {
      kind: 'saf',
      label: `SAF · ${pref.folder.name}`,
      safFolder: pref.folder,
      grantStatus: safGrantStatus,
    };
  }
  return {
    kind: 'default',
    label: nativeBackend.rootLabel,
    grantStatus: 'ready',
  };
}

/**
 * Probes a persisted SAF tree URI grant on app startup.
 * If Android revoked the grant or an OEM refused takePersistableUriPermission,
 * switches grantStatus to 'needs-repick' so the UI prompts clearly without crashing.
 */
export async function verifySafWorkspaceGrant(): Promise<WorkspaceRootInfo> {
  if (!isNativeWorkspace()) return getWorkspaceRootInfo();
  syncActiveSafFromPref();
  if (!activeSafBackend) {
    safGrantStatus = 'ready';
    return getWorkspaceRootInfo();
  }
  try {
    await ScopedStorage.readdir({ folder: activeSafBackend.folder });
    safGrantStatus = 'ready';
  } catch {
    safGrantStatus = 'needs-repick';
  }
  return getWorkspaceRootInfo();
}

/**
 * Opens Android's native SAF directory picker (ACTION_OPEN_DOCUMENT_TREE) via
 * @daniele-rolli/capacitor-scoped-storage, which requests persistable read/write
 * URI permissions across app restarts.
 */
export async function pickSafWorkspaceFolder(): Promise<{
  id: string;
  name: string;
}> {
  if (!isNativeWorkspace()) {
    throw new Error('Android SAF directory picker is only available inside the native Android app.');
  }
  const res = await ScopedStorage.pickFolder();
  if (!res?.folder?.id) {
    throw new Error('No folder URI returned from Android folder picker.');
  }
  return {
    id: res.folder.id,
    name: extractFriendlySafName(res.folder),
  };
}

/**
 * Non-destructively copies all folders and files from `source` into `target`.
 * Never deletes anything from `source`.
 */
export async function copyWorkspaceBetweenBackends(
  source: WorkspaceBackend,
  target: WorkspaceBackend
): Promise<{ copied: number; failed: number }> {
  const nodes = await source.listAllNodes();
  const ordered = [
    ...nodes.filter((n) => n.kind === 'folder'),
    ...nodes.filter((n) => n.kind === 'file'),
  ];
  let copied = 0;
  let failed = 0;
  for (const node of ordered) {
    try {
      await target.putNode(node);
      if (node.kind === 'file') copied++;
    } catch {
      failed++;
    }
  }
  return { copied, failed };
}

/**
 * Activates a picked SAF folder as the workspace root, optionally copying files
 * from the currently active backend non-destructively.
 */
export async function activateSafWorkspaceRoot(
  folder: { id: string; name: string },
  options?: { copyExisting?: boolean }
): Promise<{ copied: number; failed: number; info: WorkspaceRootInfo }> {
  const previousBackend = getWorkspaceBackend();
  const nextBackend = new SafTreeWorkspaceBackend(folder);
  let copyResult = { copied: 0, failed: 0 };

  if (options?.copyExisting) {
    copyResult = await copyWorkspaceBetweenBackends(previousBackend, nextBackend);
  }

  activeSafBackend = nextBackend;
  safGrantStatus = 'ready';
  saveWorkspaceRootPref({
    kind: 'saf',
    folder: { id: nextBackend.folder.id, name: nextBackend.folderName },
  });

  return {
    ...copyResult,
    info: getWorkspaceRootInfo(),
  };
}

/**
 * Resets the active native workspace root back to Documents/9Router, optionally
 * copying files from the current SAF root non-destructively.
 */
export async function resetToDefaultWorkspaceRoot(options?: {
  copyExisting?: boolean;
}): Promise<{ copied: number; failed: number; info: WorkspaceRootInfo }> {
  const previousBackend = getWorkspaceBackend();
  let copyResult = { copied: 0, failed: 0 };

  if (options?.copyExisting && previousBackend !== nativeBackend) {
    copyResult = await copyWorkspaceBetweenBackends(previousBackend, nativeBackend);
  }

  activeSafBackend = null;
  safGrantStatus = 'ready';
  saveWorkspaceRootPref({ kind: 'default' });

  return {
    ...copyResult,
    info: getWorkspaceRootInfo(),
  };
}

function base64ToUint8Array(base64: string): Uint8Array {
  const cleaned = base64.includes(',') ? base64.split(',').pop() || '' : base64;
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Native Android/iOS file picker import using @capawesome/capacitor-file-picker.
 * Copies user-picked files (including extracting .zip archives with zip-slip checks)
 * into Documents/9Router via the active WorkspaceBackend.
 */
export async function importNativePickedFiles(): Promise<{
  imported: number;
  skipped: number;
}> {
  const backend = getWorkspaceBackend();
  const result = await FilePicker.pickFiles({
    limit: 0,
    readData: true,
  });

  let imported = 0;
  let skipped = 0;

  for (const picked of result.files || []) {
    const rawName = (picked.name || 'imported.txt').replace(/\\/g, '/').split('/').pop() || 'imported.txt';
    let targetPath: string;
    try {
      targetPath = normalizeWorkspacePathStrict(`/${rawName}`);
    } catch {
      skipped++;
      continue;
    }

    if (!picked.data) {
      skipped++;
      continue;
    }

    const bytes = base64ToUint8Array(picked.data);

    if (rawName.toLowerCase().endsWith('.zip')) {
      try {
        const zip = await JSZip.loadAsync(bytes);
        for (const [entryPath, entry] of Object.entries(zip.files)) {
          if (entry.dir) continue;
          let safeEntryPath: string;
          try {
            safeEntryPath = normalizeWorkspacePathStrict(entryPath);
          } catch {
            skipped++;
            continue;
          }
          if (safeEntryPath === '/') continue;
          const text = await entry.async('string');
          await backend.putNode({
            path: safeEntryPath,
            name: safeEntryPath.split('/').pop() || safeEntryPath,
            kind: 'file',
            content: text,
            mimeType: inferMimeType(safeEntryPath),
            size: new Blob([text]).size,
            updatedAt: Date.now(),
          });
          imported++;
        }
      } catch {
        skipped++;
      }
      continue;
    }

    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    await backend.putNode({
      path: targetPath,
      name: targetPath.split('/').pop() || rawName,
      kind: 'file',
      content: text,
      mimeType: picked.mimeType || inferMimeType(targetPath),
      size: bytes.byteLength,
      updatedAt: picked.modifiedAt || Date.now(),
    });
    imported++;
  }

  return { imported, skipped };
}

export interface NativeMigrationStatus {
  pending: boolean;
  fileCount: number;
}

/**
 * Checks whether a one-time non-destructive migration from IndexedDB -> Documents/9Router
 * should be offered on native launch. Does NOT modify any data.
 */
export async function checkPendingNativeMigration(): Promise<NativeMigrationStatus> {
  if (!isNativeWorkspace()) {
    return { pending: false, fileCount: 0 };
  }
  if (localStorage.getItem(NATIVE_MIGRATION_FLAG)) {
    return { pending: false, fileCount: 0 };
  }

  try {
    const [nativeNodes, idbNodes] = await Promise.all([
      nativeBackend.listAllNodes(),
      listIndexedDbNodesRaw(),
    ]);
    const idbFileCount = idbNodes.filter((n) => n.kind === 'file').length;
    if (nativeNodes.length === 0 && idbNodes.length > 0) {
      return { pending: true, fileCount: idbFileCount || idbNodes.length };
    }
  } catch {
    return { pending: false, fileCount: 0 };
  }
  return { pending: false, fileCount: 0 };
}

/**
 * Copies existing IndexedDB workspace files into Documents/9Router.
 * Non-destructive: NEVER deletes the IndexedDB copy.
 * Only runs when explicitly triggered by the user.
 */
export async function runNativeWorkspaceMigration(): Promise<{
  copied: number;
  failed: number;
}> {
  if (!isNativeWorkspace()) {
    return { copied: 0, failed: 0 };
  }
  const idbNodes = await listIndexedDbNodesRaw();
  let copied = 0;
  let failed = 0;

  // Create folders first, then files
  const ordered = [
    ...idbNodes.filter((n) => n.kind === 'folder'),
    ...idbNodes.filter((n) => n.kind === 'file'),
  ];

  for (const node of ordered) {
    try {
      await nativeBackend.putNode(node);
      if (node.kind === 'file') copied++;
    } catch {
      failed++;
    }
  }

  if (failed === 0) {
    localStorage.setItem(NATIVE_MIGRATION_FLAG, 'done');
    localStorage.setItem(NATIVE_SEEDED_FLAG, '1');
  }

  return { copied, failed };
}

export function dismissNativeWorkspaceMigration(): void {
  localStorage.setItem(NATIVE_MIGRATION_FLAG, 'dismissed');
}
