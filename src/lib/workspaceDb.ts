import JSZip from 'jszip';
import type { FileCheckpoint, WorkspaceNode } from '../types';

const DB_NAME = '9router_android_workspace_v1';
const DB_VERSION = 1;
const FILES_STORE = 'files';
const CHECKPOINTS_STORE = 'checkpoints';
const SEEDED_FLAG = '9router_workspace_seeded_v1';

export function normalizeWorkspacePath(input: string): string {
  const cleaned = input
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
  return cleaned ? `/${cleaned}` : '/';
}

export function inferMimeType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.md')) return 'text/markdown';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return 'text/typescript';
  if (lower.endsWith('.js') || lower.endsWith('.jsx')) return 'text/javascript';
  if (lower.endsWith('.py')) return 'text/x-python';
  if (lower.endsWith('.html')) return 'text/html';
  if (lower.endsWith('.css')) return 'text/css';
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'text/yaml';
  return 'text/plain';
}

function openDb(): Promise<IDBDatabase> {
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

export async function ensureStarterWorkspace(): Promise<void> {
  if (localStorage.getItem(SEEDED_FLAG)) return;
  const existing = await listAllWorkspaceNodes();
  if (existing.length === 0) {
    const now = Date.now();
    for (const item of STARTER_FILES) {
      await putWorkspaceNode({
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
  localStorage.setItem(SEEDED_FLAG, '1');
}

export async function listAllWorkspaceNodes(): Promise<WorkspaceNode[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(FILES_STORE, 'readonly');
    const req = tx.objectStore(FILES_STORE).getAll();
    req.onsuccess = () => {
      const nodes = (req.result as WorkspaceNode[]).sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
        return a.path.localeCompare(b.path);
      });
      resolve(nodes);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getWorkspaceNode(rawPath: string): Promise<WorkspaceNode | null> {
  const path = normalizeWorkspacePath(rawPath);
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(FILES_STORE, 'readonly');
    const req = tx.objectStore(FILES_STORE).get(path);
    req.onsuccess = () => resolve((req.result as WorkspaceNode) ?? null);
    req.onerror = () => reject(req.error);
  });
}

export async function putWorkspaceNode(node: WorkspaceNode): Promise<WorkspaceNode> {
  const path = normalizeWorkspacePath(node.path);
  const normalized: WorkspaceNode = {
    ...node,
    path,
    name: path.split('/').pop() || '/',
    size: node.kind === 'folder' ? 0 : new Blob([node.content]).size,
    updatedAt: Date.now(),
  };

  // Ensure parent folders exist
  const parts = path.split('/').filter(Boolean);
  const db = await openDb();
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

export async function deleteWorkspaceNode(rawPath: string): Promise<void> {
  const path = normalizeWorkspacePath(rawPath);
  const all = await listAllWorkspaceNodes();
  const toDelete = all.filter(
    (n) => n.path === path || n.path.startsWith(`${path}/`)
  );
  const db = await openDb();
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

export async function saveCheckpoint(cp: FileCheckpoint): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CHECKPOINTS_STORE, 'readwrite');
    tx.objectStore(CHECKPOINTS_STORE).put(cp);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listCheckpoints(): Promise<FileCheckpoint[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CHECKPOINTS_STORE, 'readonly');
    const req = tx.objectStore(CHECKPOINTS_STORE).getAll();
    req.onsuccess = () => {
      const list = (req.result as FileCheckpoint[]).sort(
        (a, b) => b.createdAt - a.createdAt
      );
      resolve(list.slice(0, 60));
    };
    req.onerror = () => reject(req.error);
  });
}

export async function restoreCheckpoint(cp: FileCheckpoint): Promise<void> {
  if (cp.previousContent === null) {
    await deleteWorkspaceNode(cp.path);
  } else {
    await putWorkspaceNode({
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

export async function exportWorkspaceAsZip(): Promise<Blob> {
  const zip = new JSZip();
  const nodes = await listAllWorkspaceNodes();
  for (const node of nodes) {
    const rel = node.path.replace(/^\/+/, '');
    if (!rel) continue;
    if (node.kind === 'folder') {
      zip.folder(rel);
    } else {
      zip.file(rel, node.content);
    }
  }
  return zip.generateAsync({ type: 'blob' });
}

export async function importBrowserFiles(fileList: FileList): Promise<number> {
  let imported = 0;
  for (const file of Array.from(fileList)) {
    const rel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name;
    const normalized = normalizeWorkspacePath(rel);
    // Support importing a .zip archive directly
    if (file.name.toLowerCase().endsWith('.zip')) {
      const zip = await JSZip.loadAsync(file);
      for (const [entryPath, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        const text = await entry.async('string');
        const targetPath = normalizeWorkspacePath(entryPath);
        await putWorkspaceNode({
          path: targetPath,
          name: targetPath.split('/').pop() || targetPath,
          kind: 'file',
          content: text,
          mimeType: inferMimeType(targetPath),
          size: new Blob([text]).size,
          updatedAt: Date.now(),
        });
        imported++;
      }
      continue;
    }

    const content = await file.text();
    await putWorkspaceNode({
      path: normalized,
      name: normalized.split('/').pop() || file.name,
      kind: 'file',
      content,
      mimeType: file.type || inferMimeType(normalized),
      size: file.size,
      updatedAt: Date.now(),
    });
    imported++;
  }
  return imported;
}

/* Optional File System Access API live folder bridge for supported Chromium Android/Desktop browsers */
export interface LocalDirHandleLike {
  name: string;
  entries: () => AsyncIterableIterator<[string, LocalHandleEntry]>;
  getFileHandle: (
    name: string,
    opts?: { create?: boolean }
  ) => Promise<LocalFileHandleLike>;
  getDirectoryHandle: (
    name: string,
    opts?: { create?: boolean }
  ) => Promise<LocalDirHandleLike>;
}

interface LocalFileHandleLike {
  kind: 'file';
  getFile: () => Promise<File>;
  createWritable: () => Promise<{
    write: (data: string) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

type LocalHandleEntry =
  | LocalFileHandleLike
  | ({ kind: 'directory' } & LocalDirHandleLike);

let connectedDirectoryHandle: LocalDirHandleLike | null = null;

export function isDirectoryPickerSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

export function getConnectedDirectoryName(): string | null {
  return connectedDirectoryHandle?.name ?? null;
}

export async function connectLocalDirectory(): Promise<{ name: string; count: number }> {
  const picker = (
    window as unknown as { showDirectoryPicker?: (opts?: { mode?: string }) => Promise<LocalDirHandleLike> }
  ).showDirectoryPicker;
  if (!picker) {
    throw new Error('Directory picker is not supported in this browser.');
  }
  const handle = await picker({ mode: 'readwrite' });
  connectedDirectoryHandle = handle;
  let count = 0;

  async function walk(dir: LocalDirHandleLike, prefix: string, depth: number) {
    if (depth > 4 || count >= 120) return;
    for await (const [entryName, entry] of dir.entries()) {
      if (entryName.startsWith('.') || entryName === 'node_modules') continue;
      const fullPath = `${prefix}/${entryName}`;
      if (entry.kind === 'directory') {
        await walk(entry, fullPath, depth + 1);
      } else {
        const file = await entry.getFile();
        if (file.size <= 512_000) {
          const text = await file.text();
          await putWorkspaceNode({
            path: fullPath,
            name: entryName,
            kind: 'file',
            content: text,
            mimeType: file.type || inferMimeType(fullPath),
            size: file.size,
            updatedAt: file.lastModified || Date.now(),
          });
          count++;
        }
      }
    }
  }

  await walk(handle, '', 0);
  return { name: handle.name, count };
}

export async function mirrorWriteToConnectedDirectory(
  rawPath: string,
  content: string
): Promise<boolean> {
  if (!connectedDirectoryHandle) return false;
  try {
    const clean = normalizeWorkspacePath(rawPath).replace(/^\/+/, '');
    const segments = clean.split('/').filter(Boolean);
    if (segments.length === 0) return false;
    let dir = connectedDirectoryHandle;
    for (let i = 0; i < segments.length - 1; i++) {
      dir = await dir.getDirectoryHandle(segments[i], { create: true });
    }
    const fileHandle = await dir.getFileHandle(segments[segments.length - 1], {
      create: true,
    });
    const writable = await fileHandle.createWritable();
    await writable.write(content);
    await writable.close();
    return true;
  } catch {
    return false;
  }
}
