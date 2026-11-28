import type { DiffPreviewData, FileCheckpoint } from '../types';
import { compressToolOutput, computeLineDiff } from './diffUtils';
import {
  deleteWorkspaceNode,
  getWorkspaceBackend,
  getWorkspaceNode,
  inferMimeType,
  isNativeWorkspace,
  listAllWorkspaceNodes,
  mirrorWriteToConnectedDirectory,
  normalizeWorkspacePath,
  putWorkspaceNode,
  saveCheckpoint,
} from './workspaceDb';

export const READ_ONLY_TOOLS = new Set(['list_files', 'read_file', 'search_files']);
export const MUTATING_TOOLS = new Set([
  'write_file',
  'patch_file',
  'delete_file',
  'create_folder',
]);

export interface PreparedMutation {
  path: string;
  action: 'create' | 'update' | 'delete' | 'folder';
  previousContent: string | null;
  newContent: string | null;
  summary: string;
  diff?: DiffPreviewData;
  error?: string;
}

export async function prepareMutatingTool(
  name: string,
  args: Record<string, unknown>
): Promise<PreparedMutation> {
  const rawPath = typeof args.path === 'string' ? args.path : '';
  let path: string;
  try {
    path = normalizeWorkspacePath(rawPath);
  } catch (err) {
    return {
      path: rawPath || '/',
      action: 'update',
      previousContent: null,
      newContent: null,
      summary: 'Invalid path',
      error: err instanceof Error ? err.message : 'Path escapes workspace root.',
    };
  }

  if (!rawPath || path === '/') {
    return {
      path: '/',
      action: 'update',
      previousContent: null,
      newContent: null,
      summary: 'Invalid path',
      error: 'A valid file or folder path is required.',
    };
  }

  const existing = await getWorkspaceNode(path);

  if (name === 'create_folder') {
    return {
      path,
      action: 'folder',
      previousContent: null,
      newContent: '',
      summary: `Create folder ${path}`,
    };
  }

  if (name === 'write_file') {
    const content = typeof args.content === 'string' ? args.content : '';
    const summary =
      typeof args.summary === 'string' && args.summary.trim()
        ? args.summary.trim()
        : existing
          ? `Update ${path}`
          : `Create ${path}`;
    const prev = existing && existing.kind === 'file' ? existing.content : null;
    return {
      path,
      action: prev === null ? 'create' : 'update',
      previousContent: prev,
      newContent: content,
      summary,
      diff: computeLineDiff(path, prev, content),
    };
  }

  if (name === 'patch_file') {
    if (!existing || existing.kind !== 'file') {
      return {
        path,
        action: 'update',
        previousContent: null,
        newContent: null,
        summary: `Patch ${path}`,
        error: `File not found: ${path}`,
      };
    }
    const search = typeof args.search === 'string' ? args.search : '';
    const replace = typeof args.replace === 'string' ? args.replace : '';
    if (!search || !existing.content.includes(search)) {
      return {
        path,
        action: 'update',
        previousContent: existing.content,
        newContent: null,
        summary: `Patch ${path}`,
        error: `Search snippet not found inside ${path}. Read the file first to get exact lines.`,
      };
    }
    const nextContent = existing.content.replace(search, replace);
    const summary =
      typeof args.summary === 'string' && args.summary.trim()
        ? args.summary.trim()
        : `Patch ${path}`;
    return {
      path,
      action: 'update',
      previousContent: existing.content,
      newContent: nextContent,
      summary,
      diff: computeLineDiff(path, existing.content, nextContent),
    };
  }

  if (name === 'delete_file') {
    if (!existing) {
      return {
        path,
        action: 'delete',
        previousContent: null,
        newContent: null,
        summary: `Delete ${path}`,
        error: `File does not exist: ${path}`,
      };
    }
    const summary =
      typeof args.reason === 'string' && args.reason.trim()
        ? args.reason.trim()
        : `Delete ${path}`;
    const prev = existing.kind === 'file' ? existing.content : '';
    return {
      path,
      action: 'delete',
      previousContent: prev,
      newContent: null,
      summary,
      diff: computeLineDiff(path, prev, null),
    };
  }

  return {
    path,
    action: 'update',
    previousContent: null,
    newContent: null,
    summary: name,
    error: `Unknown mutating tool: ${name}`,
  };
}

export async function commitPreparedMutation(
  prep: PreparedMutation
): Promise<{ output: string; checkpointId?: string }> {
  if (prep.error) {
    return { output: `ERROR: ${prep.error}` };
  }

  if (prep.action === 'folder') {
    await putWorkspaceNode({
      path: prep.path,
      name: prep.path.split('/').pop() || prep.path,
      kind: 'folder',
      content: '',
      mimeType: 'inode/directory',
      size: 0,
      updatedAt: Date.now(),
      modifiedByAgent: true,
    });
    return { output: `Created folder ${prep.path}` };
  }

  const checkpointId = `cp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const cp: FileCheckpoint = {
    id: checkpointId,
    path: prep.path,
    action: prep.action,
    previousContent: prep.previousContent,
    newContent: prep.newContent,
    summary: prep.summary,
    createdAt: Date.now(),
  };
  await saveCheckpoint(cp);

  if (prep.action === 'delete') {
    await deleteWorkspaceNode(prep.path);
    return { output: `Deleted ${prep.path} (checkpoint ${checkpointId} saved).`, checkpointId };
  }

  const nextText = prep.newContent ?? '';
  await putWorkspaceNode({
    path: prep.path,
    name: prep.path.split('/').pop() || prep.path,
    kind: 'file',
    content: nextText,
    mimeType: inferMimeType(prep.path),
    size: new Blob([nextText]).size,
    updatedAt: Date.now(),
    modifiedByAgent: true,
  });

  if (isNativeWorkspace()) {
    const rootLabel = getWorkspaceBackend().rootLabel;
    return {
      output: `Successfully wrote ${prep.path} to ${rootLabel} (${nextText.length} chars).`,
      checkpointId,
    };
  }

  const mirrored = await mirrorWriteToConnectedDirectory(prep.path, nextText);
  return {
    output: `Successfully wrote ${prep.path} (${nextText.length} chars${
      mirrored ? ', synced to connected device folder' : ''
    }).`,
    checkpointId,
  };
}

export async function executeReadOnlyTool(
  name: string,
  args: Record<string, unknown>,
  rtkCompression: boolean
): Promise<{ output: string; savedTokens: number }> {
  if (name === 'list_files') {
    let base: string;
    try {
      base = normalizeWorkspacePath(typeof args.path === 'string' ? args.path : '/');
    } catch (err) {
      return {
        output: `ERROR: ${err instanceof Error ? err.message : 'Invalid path'}`,
        savedTokens: 0,
      };
    }
    const all = await listAllWorkspaceNodes();
    const filtered =
      base === '/'
        ? all
        : all.filter((n) => n.path === base || n.path.startsWith(`${base}/`));

    if (filtered.length === 0) {
      return { output: `No files found under ${base}`, savedTokens: 0 };
    }

    const lines = filtered.map((n) =>
      n.kind === 'folder' ? `[DIR]  ${n.path}` : `[FILE] ${n.path} (${n.size} B)`
    );
    const compressed = compressToolOutput(lines.join('\n'), rtkCompression);
    return { output: compressed.text, savedTokens: compressed.savedTokens };
  }

  if (name === 'read_file') {
    const rawPath = typeof args.path === 'string' ? args.path : '';
    let path: string;
    try {
      path = normalizeWorkspacePath(rawPath);
    } catch (err) {
      return {
        output: `ERROR: ${err instanceof Error ? err.message : 'Invalid path'}`,
        savedTokens: 0,
      };
    }
    const node = await getWorkspaceNode(path);
    if (!node || node.kind !== 'file') {
      return { output: `ERROR: File not found at ${path}`, savedTokens: 0 };
    }
    const numbered = node.content
      .split('\n')
      .map((line, i) => `${i + 1}: ${line}`)
      .join('\n');
    const compressed = compressToolOutput(`--- ${path} ---\n${numbered}`, rtkCompression);
    return { output: compressed.text, savedTokens: compressed.savedTokens };
  }

  if (name === 'search_files') {
    const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
    if (!query) {
      return { output: 'ERROR: Search query cannot be empty.', savedTokens: 0 };
    }
    const all = await listAllWorkspaceNodes();
    const matches: string[] = [];
    for (const node of all) {
      if (node.kind !== 'file') continue;
      const lines = node.content.split('\n');
      lines.forEach((line, idx) => {
        if (line.toLowerCase().includes(query)) {
          matches.push(`${node.path}:${idx + 1}: ${line.trim()}`);
        }
      });
    }
    if (matches.length === 0) {
      return { output: `No matches found for "${query}".`, savedTokens: 0 };
    }
    const compressed = compressToolOutput(matches.slice(0, 80).join('\n'), rtkCompression);
    return { output: compressed.text, savedTokens: compressed.savedTokens };
  }

  return { output: `ERROR: Unsupported read tool ${name}`, savedTokens: 0 };
}
