import { Capacitor } from '@capacitor/core';
import JSZip from 'jszip';
import type { FileCheckpoint, WorkspaceNode } from '../types';
import {
  checkPendingNativeMigration,
  dismissNativeWorkspaceMigration,
  getWorkspaceBackend,
  importNativePickedFiles,
  inferMimeType,
  isNativeWorkspace,
  NATIVE_WORKSPACE_ROOT,
  normalizeWorkspacePathStrict,
  runNativeWorkspaceMigration,
  WorkspacePathError,
  type NativeMigrationStatus,
  type WorkspaceBackend,
} from './workspaceStorage';

export {
  checkPendingNativeMigration,
  dismissNativeWorkspaceMigration,
  getWorkspaceBackend,
  importNativePickedFiles,
  inferMimeType,
  isNativeWorkspace,
  NATIVE_WORKSPACE_ROOT,
  normalizeWorkspacePathStrict as normalizeWorkspacePath,
  runNativeWorkspaceMigration,
  WorkspacePathError,
  type NativeMigrationStatus,
  type WorkspaceBackend,
};

export async function ensureStarterWorkspace(): Promise<void> {
  return getWorkspaceBackend().ensureStarterWorkspace();
}

export async function listAllWorkspaceNodes(): Promise<WorkspaceNode[]> {
  return getWorkspaceBackend().listAllNodes();
}

export async function getWorkspaceNode(rawPath: string): Promise<WorkspaceNode | null> {
  return getWorkspaceBackend().getNode(rawPath);
}

export async function putWorkspaceNode(node: WorkspaceNode): Promise<WorkspaceNode> {
  return getWorkspaceBackend().putNode(node);
}

export async function deleteWorkspaceNode(rawPath: string): Promise<void> {
  return getWorkspaceBackend().deleteNode(rawPath);
}

export async function saveCheckpoint(cp: FileCheckpoint): Promise<void> {
  return getWorkspaceBackend().saveCheckpoint(cp);
}

export async function listCheckpoints(): Promise<FileCheckpoint[]> {
  return getWorkspaceBackend().listCheckpoints();
}

export async function restoreCheckpoint(cp: FileCheckpoint): Promise<void> {
  return getWorkspaceBackend().restoreCheckpoint(cp);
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

    if (file.name.toLowerCase().endsWith('.zip')) {
      const zip = await JSZip.loadAsync(file);
      for (const [entryPath, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        let targetPath: string;
        try {
          targetPath = normalizeWorkspacePathStrict(entryPath);
        } catch {
          // Reject zip-slip entries attempting to escape workspace root
          continue;
        }
        if (targetPath === '/') continue;
        const text = await entry.async('string');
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

    let normalized: string;
    try {
      normalized = normalizeWorkspacePathStrict(rel);
    } catch {
      continue;
    }
    if (normalized === '/') continue;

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

/*
 * Web-only File System Access API live folder bridge.
 * Strictly guarded to web browsers: unreachable when Capacitor.isNativePlatform() is true
 * (native Android uses @capacitor/filesystem directly on Documents/9Router).
 */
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
  if (Capacitor.isNativePlatform()) return false;
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

export function getConnectedDirectoryName(): string | null {
  if (Capacitor.isNativePlatform()) return null;
  return connectedDirectoryHandle?.name ?? null;
}

export async function connectLocalDirectory(): Promise<{ name: string; count: number }> {
  if (Capacitor.isNativePlatform()) {
    throw new Error('Directory picker is web-only; native builds use Documents/9Router.');
  }
  const picker = (
    window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: string }) => Promise<LocalDirHandleLike>;
    }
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
  if (Capacitor.isNativePlatform() || !connectedDirectoryHandle) return false;
  try {
    const clean = normalizeWorkspacePathStrict(rawPath).replace(/^\/+/, '');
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
