import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeWorkspacePathStrict,
  resolveSafRelativePath,
  WorkspacePathError,
} from '../src/lib/workspaceStorage';

test('normalizeWorkspacePathStrict: accepts normal nested paths and normalizes separators', () => {
  assert.equal(normalizeWorkspacePathStrict('notes/sub/todo.md'), '/notes/sub/todo.md');
  assert.equal(normalizeWorkspacePathStrict('/scripts/./router_demo.py'), '/scripts/router_demo.py');
  assert.equal(normalizeWorkspacePathStrict('  \\src\\\\utils\\index.ts  '), '/src/utils/index.ts');
  assert.equal(normalizeWorkspacePathStrict('/'), '/');
  assert.equal(normalizeWorkspacePathStrict('.'), '/');
});

test('normalizeWorkspacePathStrict: rejects .. traversal attempts with WorkspacePathError', () => {
  for (const bad of ['..', '../secret.txt', '/notes/../../etc/passwd', 'a/b/..', '..\\outside.txt']) {
    assert.throws(
      () => normalizeWorkspacePathStrict(bad),
      (err: unknown) => err instanceof WorkspacePathError,
      `Expected WorkspacePathError for traversal path: ${bad}`
    );
  }
});

test('normalizeWorkspacePathStrict: rejects null bytes with WorkspacePathError', () => {
  assert.throws(
    () => normalizeWorkspacePathStrict('/notes/file\0.txt'),
    (err: unknown) => err instanceof WorkspacePathError
  );
});

test('normalizeWorkspacePathStrict: rejects URL schemes with WorkspacePathError', () => {
  for (const bad of ['file:///etc/passwd', 'content://com.android.externalstorage/doc', 'https://example.com/a.txt']) {
    assert.throws(
      () => normalizeWorkspacePathStrict(bad),
      (err: unknown) => err instanceof WorkspacePathError,
      `Expected WorkspacePathError for URL scheme: ${bad}`
    );
  }
});

test('normalizeWorkspacePathStrict: rejects Windows drive prefixes with WorkspacePathError', () => {
  for (const bad of ['C:/Windows/win.ini', 'D:\\Users\\secret.txt', 'c:relative.txt']) {
    assert.throws(
      () => normalizeWorkspacePathStrict(bad),
      (err: unknown) => err instanceof WorkspacePathError,
      `Expected WorkspacePathError for drive prefix: ${bad}`
    );
  }
});

test('resolveSafRelativePath: strips leading slashes for SAF tree API and rejects escapes', () => {
  assert.equal(resolveSafRelativePath('/'), '');
  assert.equal(resolveSafRelativePath('/notes/todo.md'), 'notes/todo.md');
  assert.equal(resolveSafRelativePath('scripts/./demo.py'), 'scripts/demo.py');
  assert.throws(
    () => resolveSafRelativePath('../escape.txt'),
    (err: unknown) => err instanceof WorkspacePathError
  );
  assert.throws(
    () => resolveSafRelativePath('content://com.android.externalstorage/tree'),
    (err: unknown) => err instanceof WorkspacePathError
  );
});
