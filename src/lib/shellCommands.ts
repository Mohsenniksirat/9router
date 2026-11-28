import type { WorkspaceNode } from '../types';
import {
  inferMimeType,
  normalizeWorkspacePathStrict,
  WorkspacePathError,
  type WorkspaceBackend,
} from './workspaceStorage';

export interface ShellExecutionResult {
  ok: boolean;
  output: string;
  cwd: string;
  mutated: boolean;
  clearOutput?: boolean;
}

export const SUPPORTED_SHELL_COMMANDS = [
  'ls',
  'cd',
  'pwd',
  'cat',
  'head',
  'touch',
  'mkdir',
  'rm',
  'mv',
  'cp',
  'find',
  'grep',
  'clear',
  'help',
] as const;

/**
 * Splits a shell command line into tokens, supporting single and double quotes
 * and backslash escapes inside double quotes.
 */
export function tokenizeShellCommand(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let hasToken = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      } else {
        current += ch;
      }
      continue;
    }

    if (inDouble) {
      if (ch === '\\' && i + 1 < input.length) {
        current += input[i + 1];
        i++;
      } else if (ch === '"') {
        inDouble = false;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      hasToken = true;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      hasToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }

    current += ch;
    hasToken = true;
  }

  if (inSingle || inDouble) {
    throw new Error('Unterminated quote in command.');
  }

  if (hasToken) {
    tokens.push(current);
  }

  return tokens;
}

/**
 * Resolves a relative or absolute shell path against `cwd` while strictly
 * preventing any `..` traversal that attempts to escape above the workspace root (`/`).
 */
export function resolveShellPath(cwd: string, rawTarget: string): string {
  const safeCwd = normalizeWorkspacePathStrict(cwd || '/');
  const trimmed = rawTarget.trim();

  if (!trimmed || trimmed === '.') {
    return safeCwd;
  }
  if (trimmed.includes('\0')) {
    throw new WorkspacePathError('Invalid path: null bytes are not allowed.');
  }
  if (/^[a-zA-Z]:/.test(trimmed) || /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    throw new WorkspacePathError(`Path escapes workspace root: "${rawTarget}"`);
  }

  const normalizedSlashes = trimmed.replace(/\\/g, '/');
  const isAbsolute = normalizedSlashes.startsWith('/');
  const stack = isAbsolute ? [] : safeCwd.split('/').filter(Boolean);

  for (const seg of normalizedSlashes.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length === 0) {
        throw new WorkspacePathError(
          `Path traversal ("..") cannot escape workspace root: "${rawTarget}"`
        );
      }
      stack.pop();
      continue;
    }
    stack.push(seg);
  }

  const resolved = stack.length > 0 ? `/${stack.join('/')}` : '/';
  return normalizeWorkspacePathStrict(resolved);
}

function getDirectChildren(allNodes: WorkspaceNode[], dirPath: string): WorkspaceNode[] {
  const prefix = dirPath === '/' ? '/' : `${dirPath}/`;
  return allNodes
    .filter((n) => {
      if (n.path === dirPath) return false;
      if (!n.path.startsWith(prefix)) return false;
      const rest = n.path.slice(prefix.length);
      return rest.length > 0 && !rest.includes('/');
    })
    .sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getHelpText(): string {
  return [
    'Available commands (scoped to active workspace root):',
    '  ls [path]             List directory contents',
    '  cd [path]             Change current folder',
    '  pwd                   Print current working directory',
    '  cat <file>            Print file contents',
    '  head [-n N] <file>    Print first N lines (default 10)',
    '  touch <file>          Create an empty file or update timestamp',
    '  mkdir [-p] <dir>      Create a folder',
    '  rm [-r] <path>        Remove a file or folder',
    '  mv <src> <dst>        Move or rename a file or folder',
    '  cp [-r] <src> <dst>   Copy a file or folder',
    '  find <text>           Find files/folders by name under current folder',
    '  grep <text> [path]    Search text inside files',
    '  clear                 Clear console output',
    '  help                  Show this help message',
    '',
    'Note: This console manages workspace files only; it cannot run programs like Python or Node (Android limitation).',
  ].join('\n');
}

export async function executeShellCommand(
  rawLine: string,
  cwd: string,
  backend: WorkspaceBackend
): Promise<ShellExecutionResult> {
  const safeCwd = normalizeWorkspacePathStrict(cwd || '/');
  const trimmed = rawLine.trim();
  if (!trimmed) {
    return { ok: true, output: '', cwd: safeCwd, mutated: false };
  }

  let tokens: string[];
  try {
    tokens = tokenizeShellCommand(trimmed);
  } catch (err) {
    return {
      ok: false,
      output: `Parse error: ${err instanceof Error ? err.message : String(err)}`,
      cwd: safeCwd,
      mutated: false,
    };
  }

  if (tokens.length === 0) {
    return { ok: true, output: '', cwd: safeCwd, mutated: false };
  }

  const cmd = tokens[0].toLowerCase();
  const args = tokens.slice(1);

  try {
    switch (cmd) {
      case 'help':
        return { ok: true, output: getHelpText(), cwd: safeCwd, mutated: false };

      case 'clear':
        return {
          ok: true,
          output: '',
          cwd: safeCwd,
          mutated: false,
          clearOutput: true,
        };

      case 'pwd':
        return { ok: true, output: safeCwd, cwd: safeCwd, mutated: false };

      case 'cd': {
        const targetArg = args[0] ?? '/';
        const nextPath = resolveShellPath(safeCwd, targetArg);
        if (nextPath === '/') {
          return { ok: true, output: '', cwd: '/', mutated: false };
        }
        const targetNode = await backend.getNode(nextPath);
        if (!targetNode) {
          return {
            ok: false,
            output: `cd: no such directory: ${targetArg}`,
            cwd: safeCwd,
            mutated: false,
          };
        }
        if (targetNode.kind !== 'folder') {
          return {
            ok: false,
            output: `cd: not a directory: ${targetArg}`,
            cwd: safeCwd,
            mutated: false,
          };
        }
        return { ok: true, output: '', cwd: nextPath, mutated: false };
      }

      case 'ls': {
        const positional = args.filter((a) => !a.startsWith('-'));
        const targetPath = positional[0]
          ? resolveShellPath(safeCwd, positional[0])
          : safeCwd;
        const allNodes = await backend.listAllNodes();

        if (targetPath !== '/') {
          const targetNode = allNodes.find((n) => n.path === targetPath);
          if (!targetNode) {
            return {
              ok: false,
              output: `ls: cannot access '${positional[0]}': No such file or directory`,
              cwd: safeCwd,
              mutated: false,
            };
          }
          if (targetNode.kind === 'file') {
            return {
              ok: true,
              output: `${targetNode.name}  (${formatByteSize(targetNode.size)})`,
              cwd: safeCwd,
              mutated: false,
            };
          }
        }

        const children = getDirectChildren(allNodes, targetPath);
        if (children.length === 0) {
          return { ok: true, output: '(empty directory)', cwd: safeCwd, mutated: false };
        }

        const lines = children.map((child) =>
          child.kind === 'folder'
            ? `${child.name}/`
            : `${child.name}  (${formatByteSize(child.size)})`
        );
        return { ok: true, output: lines.join('\n'), cwd: safeCwd, mutated: false };
      }

      case 'cat': {
        if (args.length === 0) {
          return { ok: false, output: 'Usage: cat <file>', cwd: safeCwd, mutated: false };
        }
        const targetPath = resolveShellPath(safeCwd, args[0]);
        const node = await backend.getNode(targetPath);
        if (!node) {
          return {
            ok: false,
            output: `cat: ${args[0]}: No such file`,
            cwd: safeCwd,
            mutated: false,
          };
        }
        if (node.kind === 'folder') {
          return {
            ok: false,
            output: `cat: ${args[0]}: Is a directory`,
            cwd: safeCwd,
            mutated: false,
          };
        }
        return { ok: true, output: node.content, cwd: safeCwd, mutated: false };
      }

      case 'head': {
        let count = 10;
        let fileArg: string | null = null;

        for (let i = 0; i < args.length; i++) {
          const a = args[i];
          if (a === '-n') {
            const rawNum = args[i + 1];
            if (!rawNum || !/^\d+$/.test(rawNum)) {
              return {
                ok: false,
                output: 'Usage: head [-n N] <file>',
                cwd: safeCwd,
                mutated: false,
              };
            }
            count = Math.max(0, parseInt(rawNum, 10));
            i++;
          } else if (/^-n\d+$/.test(a)) {
            count = Math.max(0, parseInt(a.slice(2), 10));
          } else if (/^-\d+$/.test(a)) {
            count = Math.max(0, parseInt(a.slice(1), 10));
          } else if (!fileArg) {
            fileArg = a;
          }
        }

        if (!fileArg) {
          return {
            ok: false,
            output: 'Usage: head [-n N] <file>',
            cwd: safeCwd,
            mutated: false,
          };
        }

        const targetPath = resolveShellPath(safeCwd, fileArg);
        const node = await backend.getNode(targetPath);
        if (!node) {
          return {
            ok: false,
            output: `head: ${fileArg}: No such file`,
            cwd: safeCwd,
            mutated: false,
          };
        }
        if (node.kind === 'folder') {
          return {
            ok: false,
            output: `head: ${fileArg}: Is a directory`,
            cwd: safeCwd,
            mutated: false,
          };
        }

        const lines = node.content.split('\n').slice(0, count);
        return { ok: true, output: lines.join('\n'), cwd: safeCwd, mutated: false };
      }

      case 'touch': {
        const targetArg = args[0];
        if (!targetArg) {
          return { ok: false, output: 'Usage: touch <file>', cwd: safeCwd, mutated: false };
        }
        const targetPath = resolveShellPath(safeCwd, targetArg);
        if (targetPath === '/') {
          return {
            ok: false,
            output: 'touch: cannot touch workspace root',
            cwd: safeCwd,
            mutated: false,
          };
        }
        const existing = await backend.getNode(targetPath);
        if (existing && existing.kind === 'folder') {
          return {
            ok: false,
            output: `touch: ${targetArg}: Is a directory`,
            cwd: safeCwd,
            mutated: false,
          };
        }
        const content = existing ? existing.content : '';
        await backend.putNode({
          path: targetPath,
          name: targetPath.split('/').pop() || targetPath,
          kind: 'file',
          content,
          mimeType: existing?.mimeType || inferMimeType(targetPath),
          size: new Blob([content]).size,
          updatedAt: Date.now(),
        });
        return {
          ok: true,
          output: existing ? `Updated ${targetPath}` : `Created ${targetPath}`,
          cwd: safeCwd,
          mutated: true,
        };
      }

      case 'mkdir': {
        const positional = args.filter((a) => !a.startsWith('-'));
        if (positional.length === 0) {
          return {
            ok: false,
            output: 'Usage: mkdir [-p] <dir>',
            cwd: safeCwd,
            mutated: false,
          };
        }
        const created: string[] = [];
        for (const rawDir of positional) {
          const targetPath = resolveShellPath(safeCwd, rawDir);
          if (targetPath === '/') {
            return {
              ok: false,
              output: 'mkdir: cannot create workspace root',
              cwd: safeCwd,
              mutated: false,
            };
          }
          const existing = await backend.getNode(targetPath);
          if (existing && existing.kind === 'file') {
            return {
              ok: false,
              output: `mkdir: ${rawDir}: File exists`,
              cwd: safeCwd,
              mutated: created.length > 0,
            };
          }
          await backend.putNode({
            path: targetPath,
            name: targetPath.split('/').pop() || targetPath,
            kind: 'folder',
            content: '',
            mimeType: 'inode/directory',
            size: 0,
            updatedAt: Date.now(),
          });
          created.push(targetPath);
        }
        return {
          ok: true,
          output: `Created ${created.join(', ')}`,
          cwd: safeCwd,
          mutated: true,
        };
      }

      case 'rm': {
        const positional = args.filter((a) => !a.startsWith('-'));
        if (positional.length === 0) {
          return {
            ok: false,
            output: 'Usage: rm [-r] <path>',
            cwd: safeCwd,
            mutated: false,
          };
        }
        const removed: string[] = [];
        let nextCwd = safeCwd;
        for (const rawTarget of positional) {
          const targetPath = resolveShellPath(safeCwd, rawTarget);
          if (targetPath === '/') {
            return {
              ok: false,
              output: 'rm: refusing to remove workspace root',
              cwd: nextCwd,
              mutated: removed.length > 0,
            };
          }
          const existing = await backend.getNode(targetPath);
          if (!existing) {
            return {
              ok: false,
              output: `rm: cannot remove '${rawTarget}': No such file or directory`,
              cwd: nextCwd,
              mutated: removed.length > 0,
            };
          }
          await backend.deleteNode(targetPath);
          removed.push(targetPath);
          if (nextCwd === targetPath || nextCwd.startsWith(`${targetPath}/`)) {
            nextCwd = '/';
          }
        }
        return {
          ok: true,
          output: `Removed ${removed.join(', ')}`,
          cwd: nextCwd,
          mutated: true,
        };
      }

      case 'mv':
      case 'cp': {
        const isMove = cmd === 'mv';
        const positional = args.filter((a) => !a.startsWith('-'));
        if (positional.length < 2) {
          return {
            ok: false,
            output: `Usage: ${cmd} <source> <destination>`,
            cwd: safeCwd,
            mutated: false,
          };
        }

        const srcPath = resolveShellPath(safeCwd, positional[0]);
        let dstPath = resolveShellPath(safeCwd, positional[1]);

        if (srcPath === '/') {
          return {
            ok: false,
            output: `${cmd}: cannot operate on workspace root`,
            cwd: safeCwd,
            mutated: false,
          };
        }

        const allNodes = await backend.listAllNodes();
        const srcNode = allNodes.find((n) => n.path === srcPath);
        if (!srcNode) {
          return {
            ok: false,
            output: `${cmd}: cannot stat '${positional[0]}': No such file or directory`,
            cwd: safeCwd,
            mutated: false,
          };
        }

        // If destination is root or an existing folder, place source inside it
        if (dstPath === '/') {
          dstPath = normalizeWorkspacePathStrict(`/${srcNode.name}`);
        } else {
          const dstNode = allNodes.find((n) => n.path === dstPath);
          if (dstNode && dstNode.kind === 'folder') {
            dstPath = normalizeWorkspacePathStrict(`${dstPath}/${srcNode.name}`);
          }
        }

        if (srcPath === dstPath) {
          return {
            ok: true,
            output: `${cmd}: source and destination are identical (${srcPath})`,
            cwd: safeCwd,
            mutated: false,
          };
        }

        if (srcNode.kind === 'folder' && dstPath.startsWith(`${srcPath}/`)) {
          return {
            ok: false,
            output: `${cmd}: cannot place directory '${srcPath}' inside itself`,
            cwd: safeCwd,
            mutated: false,
          };
        }

        if (srcNode.kind === 'file') {
          await backend.putNode({
            ...srcNode,
            path: dstPath,
            name: dstPath.split('/').pop() || dstPath,
            mimeType: inferMimeType(dstPath),
            updatedAt: Date.now(),
          });
          if (isMove) {
            await backend.deleteNode(srcPath);
          }
        } else {
          const subtree = allNodes.filter(
            (n) => n.path === srcPath || n.path.startsWith(`${srcPath}/`)
          );
          const folders = subtree.filter((n) => n.kind === 'folder');
          const files = subtree.filter((n) => n.kind === 'file');

          for (const folder of folders) {
            const rel = folder.path.slice(srcPath.length);
            const mappedPath = normalizeWorkspacePathStrict(`${dstPath}${rel}`);
            await backend.putNode({
              ...folder,
              path: mappedPath,
              name: mappedPath.split('/').pop() || mappedPath,
              updatedAt: Date.now(),
            });
          }
          for (const file of files) {
            const rel = file.path.slice(srcPath.length);
            const mappedPath = normalizeWorkspacePathStrict(`${dstPath}${rel}`);
            await backend.putNode({
              ...file,
              path: mappedPath,
              name: mappedPath.split('/').pop() || mappedPath,
              mimeType: inferMimeType(mappedPath),
              updatedAt: Date.now(),
            });
          }
          if (isMove) {
            await backend.deleteNode(srcPath);
          }
        }

        let nextCwd = safeCwd;
        if (isMove && (safeCwd === srcPath || safeCwd.startsWith(`${srcPath}/`))) {
          const suffix = safeCwd.slice(srcPath.length);
          nextCwd = normalizeWorkspacePathStrict(`${dstPath}${suffix}`);
        }

        return {
          ok: true,
          output: `${isMove ? 'Moved' : 'Copied'} ${srcPath} -> ${dstPath}`,
          cwd: nextCwd,
          mutated: true,
        };
      }

      case 'find': {
        const query = args.join(' ').trim().toLowerCase();
        if (!query) {
          return { ok: false, output: 'Usage: find <text>', cwd: safeCwd, mutated: false };
        }
        const allNodes = await backend.listAllNodes();
        const inScope =
          safeCwd === '/'
            ? allNodes
            : allNodes.filter(
                (n) => n.path === safeCwd || n.path.startsWith(`${safeCwd}/`)
              );
        const matches = inScope.filter(
          (n) =>
            n.name.toLowerCase().includes(query) ||
            n.path.toLowerCase().includes(query)
        );
        if (matches.length === 0) {
          return {
            ok: true,
            output: `No paths matching "${args.join(' ')}" under ${safeCwd}`,
            cwd: safeCwd,
            mutated: false,
          };
        }
        return {
          ok: true,
          output: matches
            .map((m) => (m.kind === 'folder' ? `${m.path}/` : m.path))
            .join('\n'),
          cwd: safeCwd,
          mutated: false,
        };
      }

      case 'grep': {
        const positional = args.filter((a) => !a.startsWith('-'));
        if (positional.length === 0) {
          return {
            ok: false,
            output: 'Usage: grep <text> [path]',
            cwd: safeCwd,
            mutated: false,
          };
        }
        const needle = positional[0].toLowerCase();
        const scopePath = positional[1]
          ? resolveShellPath(safeCwd, positional[1])
          : safeCwd;

        const allNodes = await backend.listAllNodes();
        const candidates = allNodes.filter((n) => {
          if (n.kind !== 'file') return false;
          if (scopePath === '/') return true;
          return n.path === scopePath || n.path.startsWith(`${scopePath}/`);
        });

        const hits: string[] = [];
        for (const file of candidates) {
          const lines = file.content.split('\n');
          lines.forEach((line, idx) => {
            if (line.toLowerCase().includes(needle)) {
              hits.push(`${file.path}:${idx + 1}: ${line}`);
            }
          });
        }

        if (hits.length === 0) {
          return {
            ok: true,
            output: `No matches for "${positional[0]}" in ${scopePath}`,
            cwd: safeCwd,
            mutated: false,
          };
        }

        return {
          ok: true,
          output: hits.slice(0, 120).join('\n'),
          cwd: safeCwd,
          mutated: false,
        };
      }

      default:
        return {
          ok: false,
          output: `Unknown command: ${cmd}. Type 'help' to see supported commands.`,
          cwd: safeCwd,
          mutated: false,
        };
    }
  } catch (err) {
    return {
      ok: false,
      output: err instanceof Error ? err.message : String(err),
      cwd: safeCwd,
      mutated: false,
    };
  }
}
