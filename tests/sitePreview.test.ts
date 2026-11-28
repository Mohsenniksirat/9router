import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSitePreviewBundle,
  findFolderIndexHtml,
  isHtmlFilePath,
  resolvePreviewAssetPath,
  resolvePreviewAssetWorkspacePath,
} from '../src/lib/sitePreview';
import {
  inferMimeType,
  normalizeWorkspacePathStrict,
  WorkspacePathError,
  type WorkspaceBackend,
} from '../src/lib/workspaceStorage';
import type { FileCheckpoint, WorkspaceNode } from '../src/types';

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

function createStubBackend(initial: WorkspaceNode[]): WorkspaceBackend {
  const store = new Map<string, WorkspaceNode>();
  for (const node of initial) {
    const p = normalizeWorkspacePathStrict(node.path);
    store.set(p, { ...node, path: p });
  }
  const checkpoints: FileCheckpoint[] = [];

  return {
    mode: 'web',
    rootLabel: 'StubWorkspace',
    async ensureStarterWorkspace() {},
    async listAllNodes() {
      return Array.from(store.values()).sort((a, b) => a.path.localeCompare(b.path));
    },
    async getNode(rawPath: string) {
      return store.get(normalizeWorkspacePathStrict(rawPath)) ?? null;
    },
    async putNode(node: WorkspaceNode) {
      const p = normalizeWorkspacePathStrict(node.path);
      const saved = { ...node, path: p };
      store.set(p, saved);
      return saved;
    },
    async deleteNode(rawPath: string) {
      store.delete(normalizeWorkspacePathStrict(rawPath));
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

test('resolvePreviewAssetPath: resolves relative and root-relative paths inside workspace root', () => {
  assert.deepEqual(resolvePreviewAssetPath('/site/index.html', './css/site.css'), {
    kind: 'workspace',
    path: '/site/css/site.css',
    suffix: '',
  });
  assert.deepEqual(resolvePreviewAssetPath('/site/index.html', '../img/logo.png'), {
    kind: 'workspace',
    path: '/img/logo.png',
    suffix: '',
  });
  assert.deepEqual(resolvePreviewAssetPath('/site/pages/about.html', '../img/logo.png?v=2'), {
    kind: 'workspace',
    path: '/site/img/logo.png',
    suffix: '?v=2',
  });
  assert.equal(
    resolvePreviewAssetWorkspacePath('/site/pages/about.html', '/shared/theme.css#dark'),
    '/shared/theme.css'
  );

  // External & fragment references stay external
  assert.equal(resolvePreviewAssetWorkspacePath('/site/index.html', 'https://example.com/a.js'), null);
  assert.equal(resolvePreviewAssetWorkspacePath('/site/index.html', 'data:image/png;base64,AA=='), null);
  assert.equal(resolvePreviewAssetWorkspacePath('/site/index.html', '#section-1'), null);
});

test('resolvePreviewAssetPath: rejects escapes outside workspace root', () => {
  assert.throws(
    () => resolvePreviewAssetPath('/site/index.html', '../../etc/passwd'),
    (err: unknown) => err instanceof WorkspacePathError
  );
  assert.throws(
    () => resolvePreviewAssetPath('/index.html', '../secret.css'),
    (err: unknown) => err instanceof WorkspacePathError
  );
  assert.throws(
    () => resolvePreviewAssetPath('/site/index.html', '%2e%2e/%2e%2e/outside.txt'),
    (err: unknown) => err instanceof WorkspacePathError
  );
  assert.throws(
    () => resolvePreviewAssetPath('/site/index.html', 'file:///etc/passwd'),
    (err: unknown) => err instanceof WorkspacePathError
  );
  assert.throws(
    () => resolvePreviewAssetPath('/site/index.html', 'C:/Windows/System32/drivers/etc/hosts'),
    (err: unknown) => err instanceof WorkspacePathError
  );
});

test('isHtmlFilePath and findFolderIndexHtml: detect HTML files and folders with index.html', () => {
  assert.equal(isHtmlFilePath('/site/index.html'), true);
  assert.equal(isHtmlFilePath('/site/ABOUT.HTM'), true);
  assert.equal(isHtmlFilePath('/site/app.js'), false);

  const nodes: WorkspaceNode[] = [
    makeFolder('/site'),
    makeFolder('/site/sub'),
    makeFolder('/docs'),
    makeFile('/site/index.html', '<h1>Site</h1>'),
    makeFile('/site/sub/index.html', '<h1>Sub</h1>'),
    makeFile('/docs/readme.md', '# Docs'),
  ];

  assert.equal(findFolderIndexHtml(nodes, '/site')?.path, '/site/index.html');
  assert.equal(findFolderIndexHtml(nodes, '/site/sub')?.path, '/site/sub/index.html');
  assert.equal(findFolderIndexHtml(nodes, '/docs'), null);
  assert.equal(findFolderIndexHtml(nodes, '/'), null);
});

test('buildSitePreviewBundle: bundles relative HTML/CSS/JS/image assets and rejects root escapes', async () => {
  const backend = createStubBackend([
    makeFolder('/site'),
    makeFolder('/site/css'),
    makeFolder('/site/js'),
    makeFolder('/img'),
    makeFile(
      '/site/index.html',
      [
        '<!doctype html>',
        '<html>',
        '<head>',
        '  <title>Demo Phone Site</title>',
        '  <link rel="stylesheet" href="./css/site.css">',
        '  <script src="./js/app.js" defer></script>',
        '  <script src="../../etc/passwd"></script>',
        '</head>',
        '<body>',
        '  <img src="../img/logo.png" alt="Logo">',
        '  <a href="./about.html">About</a>',
        '</body>',
        '</html>',
      ].join('\n')
    ),
    makeFile('/site/about.html', '<html><head><title>About</title></head><body>About</body></html>'),
    makeFile(
      '/site/css/site.css',
      'body { background-image: url("../../img/logo.png"); color: #111; }'
    ),
    makeFile('/site/js/app.js', 'console.log("loaded");'),
    makeFile('/img/logo.png', 'data:image/png;base64,iVBORw0KGgo='),
  ]);

  const bundle = await buildSitePreviewBundle('/site/index.html', backend, {
    urlStrategy: 'data',
  });

  try {
    assert.equal(bundle.entryPath, '/site/index.html');
    assert.equal(bundle.title, 'Demo Phone Site');

    const resolvedPaths = bundle.resolvedAssets.map((a) => a.path);
    assert.ok(resolvedPaths.includes('/site/css/site.css'));
    assert.ok(resolvedPaths.includes('/site/js/app.js'));
    assert.ok(resolvedPaths.includes('/img/logo.png'));

    // Escaping reference was strictly rejected and neutralized
    assert.equal(bundle.rejectedRefs.length, 1);
    assert.equal(bundle.rejectedRefs[0].ref, '../../etc/passwd');
    assert.ok(!bundle.html.includes('../../etc/passwd'));
    assert.ok(bundle.html.includes('src="about:blank"'));

    // HTML references were rewritten to resolved asset URLs
    assert.ok(bundle.html.includes('href="data:text/css;charset=utf-8;base64,'));
    assert.ok(bundle.html.includes('src="data:application/javascript;charset=utf-8;base64,'));
    assert.ok(bundle.html.includes('src="data:image/png;base64,iVBORw0KGgo="'));

    // Relative <a> link stays intact for bridge navigation
    assert.ok(bundle.html.includes('href="./about.html"'));
    assert.ok(bundle.html.includes('data-9router-preview-bridge="1"'));
  } finally {
    bundle.revokeAll();
  }
});
