import test from 'node:test';
import assert from 'node:assert/strict';
import {
  executeShellCommand,
  resolveShellPath,
  SUPPORTED_SHELL_COMMANDS,
  tokenizeShellCommand,
} from '../src/lib/shellCommands';
import {
  inferMimeType,
  normalizeWorkspacePathStrict,
  WorkspacePathError,
  type WorkspaceBackend,
} from '../src/lib/workspaceStorage';
import type { FileCheckpoint, WorkspaceNode } from '../src/types';

function createMemoryBackend(initial: WorkspaceNode[] = []): WorkspaceBackend {
  const store = new Map<string, WorkspaceNode>();
  for (const node of initial) {
    store.set(normalizeWorkspacePathStrict(node.path), {
      ...node,
      path: normalizeWorkspacePathStrict(node.path),
    });
  }
  const checkpoints: FileCheckpoint[] = [];

  return {
    mode: 'web',
    rootLabel: 'Memory',
    async ensureStarterWorkspace() {},
    async listAllNodes() {
      return Array.from(store.values()).sort((a, b) => a.path.localeCompare(b.path));
    },
    async getNode(rawPath: string) {
      const p = normalizeWorkspacePathStrict(rawPath);
      return store.get(p) ?? null;
    },
    async putNode(node: WorkspaceNode) {
      const p = normalizeWorkspacePathStrict(node.path);
      const saved: WorkspaceNode = {
        ...node,
        path: p,
        name: p.split('/').pop() || p,
        mimeType:
          node.kind === 'folder' ? 'inode/directory' : node.mimeType || inferMimeType(p),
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
      return [...checkpoints];
    },
    async restoreCheckpoint() {},
  };
}

function makeFile(path: string, content: string): WorkspaceNode {
  return {
    path,
    name: path.split('/').pop() || path,
    kind: 'file',
    content,
    mimeType: inferMimeType(path),
    size: new TextEncoder().encode(content).length,
    updatedAt: 1_700_000_000_000,
  };
}

function makeFolder(path: string): WorkspaceNode {
  return {
    path,
    name: path.split('/').pop() || path,
    kind: 'folder',
    content: '',
    mimeType: 'inode/directory',
    size: 0,
    updatedAt: 1_700_000_000_000,
  };
}

test('tokenizeShellCommand: handles quoted arguments and spaces cleanly', () => {
  assert.deepEqual(tokenizeShellCommand('ls -la'), ['ls', '-la']);
  assert.deepEqual(tokenizeShellCommand('grep "hello world" /notes/a.md'), [
    'grep',
    'hello world',
    '/notes/a.md',
  ]);
  assert.deepEqual(tokenizeShellCommand("mv 'my file.txt' \"dest dir/file.txt\""), [
    'mv',
    'my file.txt',
    'dest dir/file.txt',
  ]);
  assert.deepEqual(tokenizeShellCommand('   '), []);
});

test('resolveShellPath: resolves relative/absolute paths and rejects root escape', () => {
  assert.equal(resolveShellPath('/notes', 'todo.md'), '/notes/todo.md');
  assert.equal(resolveShellPath('/notes/sub', '..'), '/notes');
  assert.equal(resolveShellPath('/notes', '/scripts/app.py'), '/scripts/app.py');
  assert.equal(resolveShellPath('/', '.'), '/');

  assert.throws(
    () => resolveShellPath('/', '..'),
    (err: unknown) => err instanceof WorkspacePathError
  );
  assert.throws(
    () => resolveShellPath('/notes', '../../etc/passwd'),
    (err: unknown) => err instanceof WorkspacePathError
  );
  assert.throws(
    () => resolveShellPath('/', 'file:///etc/passwd'),
    (err: unknown) => err instanceof WorkspacePathError
  );
});

test('shellCommands: supports pwd, ls, cd, cat, head -n N, find, grep, clear, help', async () => {
  const backend = createMemoryBackend([
    makeFolder('/notes'),
    makeFile('/README.md', 'Line 1\nLine 2\nLine 3\nLine 4'),
    makeFile('/notes/todo.md', 'Alpha task\nBeta Router task\nGamma'),
  ]);

  assert.equal(SUPPORTED_SHELL_COMMANDS.length, 14);

  // pwd
  const pwdRes = await executeShellCommand('pwd', '/notes', backend);
  assert.equal(pwdRes.ok, true);
  assert.equal(pwdRes.output, '/notes');

  // ls at root
  const lsRoot = await executeShellCommand('ls', '/', backend);
  assert.equal(lsRoot.ok, true);
  assert.match(lsRoot.output, /notes\//);
  assert.match(lsRoot.output, /README\.md/);

  // cd into folder and back up
  const cdNotes = await executeShellCommand('cd notes', '/', backend);
  assert.equal(cdNotes.ok, true);
  assert.equal(cdNotes.cwd, '/notes');

  const cdUp = await executeShellCommand('cd ..', cdNotes.cwd, backend);
  assert.equal(cdUp.ok, true);
  assert.equal(cdUp.cwd, '/');

  // cd escape beyond root is rejected
  const cdEscape = await executeShellCommand('cd ..', '/', backend);
  assert.equal(cdEscape.ok, false);
  assert.equal(cdEscape.cwd, '/');

  // cat
  const catRes = await executeShellCommand('cat README.md', '/', backend);
  assert.equal(catRes.ok, true);
  assert.equal(catRes.output, 'Line 1\nLine 2\nLine 3\nLine 4');

  // head -n 2
  const headRes = await executeShellCommand('head -n 2 README.md', '/', backend);
  assert.equal(headRes.ok, true);
  assert.equal(headRes.output, 'Line 1\nLine 2');

  // find
  const findRes = await executeShellCommand('find todo', '/', backend);
  assert.equal(findRes.ok, true);
  assert.equal(findRes.output, '/notes/todo.md');

  // grep
  const grepRes = await executeShellCommand('grep router', '/', backend);
  assert.equal(grepRes.ok, true);
  assert.match(grepRes.output, /\/notes\/todo\.md:2:\s*Beta Router task/);

  // clear & help
  const clearRes = await executeShellCommand('clear', '/', backend);
  assert.equal(clearRes.ok, true);
  assert.equal(clearRes.clearOutput, true);

  const helpRes = await executeShellCommand('help', '/', backend);
  assert.equal(helpRes.ok, true);
  assert.match(helpRes.output, /head \[-n N\]/);
});

test('shellCommands: mutating commands touch, mkdir, cp, mv, rm update backend and set mutated=true', async () => {
  const backend = createMemoryBackend([]);

  // mkdir + touch
  const mk = await executeShellCommand('mkdir src', '/', backend);
  assert.equal(mk.ok, true);
  assert.equal(mk.mutated, true);

  const tch = await executeShellCommand('touch src/index.ts', '/', backend);
  assert.equal(tch.ok, true);
  assert.equal(tch.mutated, true);
  assert.ok(await backend.getNode('/src/index.ts'));

  // Write content directly then cp & mv
  await backend.putNode(makeFile('/src/index.ts', 'export const x = 1;'));
  const cpRes = await executeShellCommand('cp /src/index.ts /src/copy.ts', '/', backend);
  assert.equal(cpRes.ok, true);
  assert.equal(cpRes.mutated, true);
  assert.equal((await backend.getNode('/src/copy.ts'))?.content, 'export const x = 1;');

  const mvRes = await executeShellCommand('mv copy.ts moved.ts', '/src', backend);
  assert.equal(mvRes.ok, true);
  assert.equal(mvRes.mutated, true);
  assert.equal(await backend.getNode('/src/copy.ts'), null);
  assert.equal((await backend.getNode('/src/moved.ts'))?.content, 'export const x = 1;');

  // rm
  const rmRes = await executeShellCommand('rm /src/moved.ts', '/', backend);
  assert.equal(rmRes.ok, true);
  assert.equal(rmRes.mutated, true);
  assert.equal(await backend.getNode('/src/moved.ts'), null);

  // Unknown command returns clear error without mutating
  const unknown = await executeShellCommand('sudo reboot', '/', backend);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.mutated, false);
  assert.match(unknown.output, /Unknown command/);
});
