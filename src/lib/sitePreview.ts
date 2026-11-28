import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import {
  inferMimeType,
  normalizeWorkspacePathStrict,
  WorkspacePathError,
  type WorkspaceBackend,
} from './workspaceStorage';
import type { WorkspaceNode } from '../types';

const HTML_EXTENSIONS = new Set(['html', 'htm']);

const BINARY_ASSET_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'ico',
  'bmp',
  'avif',
  'woff',
  'woff2',
  'ttf',
  'otf',
  'eot',
  'mp3',
  'wav',
  'ogg',
  'mp4',
  'webm',
  'pdf',
]);

const EXTERNAL_OR_SPECIAL_SCHEME_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

export type PreviewRefResolution =
  | { kind: 'external' }
  | { kind: 'workspace'; path: string; suffix: string };

export interface SitePreviewBundleOptions {
  /** 'blob' uses URL.createObjectURL when available; 'data' uses data: URIs (ideal for tests). */
  urlStrategy?: 'blob' | 'data';
  /** Optional custom resolver for native binary assets (mainly for testing/overriding). */
  resolveNativeBinaryUrl?: (workspacePath: string) => Promise<string | null>;
}

export interface SitePreviewBundle {
  entryPath: string;
  title: string;
  html: string;
  resolvedAssets: Array<{ ref: string; path: string; url: string }>;
  missingAssets: Array<{ ref: string; path: string }>;
  rejectedRefs: Array<{ ref: string; reason: string }>;
  warnings: string[];
  revokeAll: () => void;
}

function getExtension(path: string): string {
  const leaf = path.split('/').pop() || '';
  const dot = leaf.lastIndexOf('.');
  return dot > 0 ? leaf.slice(dot + 1).toLowerCase() : '';
}

export function isHtmlFilePath(path: string): boolean {
  return HTML_EXTENSIONS.has(getExtension(path));
}

export function isBinaryAssetPath(path: string): boolean {
  return BINARY_ASSET_EXTENSIONS.has(getExtension(path));
}

export function inferAssetMimeType(path: string): string {
  const ext = getExtension(path);
  switch (ext) {
    case 'html':
    case 'htm':
      return 'text/html;charset=utf-8';
    case 'css':
      return 'text/css;charset=utf-8';
    case 'js':
    case 'mjs':
      return 'application/javascript;charset=utf-8';
    case 'json':
      return 'application/json;charset=utf-8';
    case 'svg':
      return 'image/svg+xml';
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'ico':
      return 'image/x-icon';
    case 'woff':
      return 'font/woff';
    case 'woff2':
      return 'font/woff2';
    case 'ttf':
      return 'font/ttf';
    case 'otf':
      return 'font/otf';
    case 'xml':
      return 'application/xml';
    case 'txt':
      return 'text/plain;charset=utf-8';
    default:
      return inferMimeType(path);
  }
}

/**
 * Finds an index.html / index.htm file directly inside a workspace folder
 * (or at workspace root '/' when folderPath === '/').
 */
export function findFolderIndexHtml(
  nodes: WorkspaceNode[],
  folderPath: string
): WorkspaceNode | null {
  let normalizedFolder: string;
  try {
    normalizedFolder = normalizeWorkspacePathStrict(folderPath || '/');
  } catch {
    return null;
  }

  const prefix = normalizedFolder === '/' ? '/' : `${normalizedFolder}/`;
  let fallbackHtm: WorkspaceNode | null = null;

  for (const node of nodes) {
    if (node.kind !== 'file') continue;
    if (!node.path.startsWith(prefix)) continue;
    const remainder = node.path.slice(prefix.length);
    if (remainder.includes('/')) continue;
    const lower = remainder.toLowerCase();
    if (lower === 'index.html') return node;
    if (lower === 'index.htm') fallbackHtm = node;
  }

  return fallbackHtm;
}

/**
 * Resolves a relative or root-relative asset reference inside a static site
 * against the referencing file's workspace path.
 *
 * - External URLs (https:, http:, //, data:, blob:, mailto:, tel:, javascript:)
 *   and pure fragment links (#section) return `{ kind: 'external' }`.
 * - Relative (`./css/site.css`, `../img/logo.png`, `app.js`) and root-relative
 *   (`/css/site.css`) paths are resolved cleanly within workspace root `/`.
 * - Any reference attempting to escape above `/` (e.g. `../../etc/passwd` or
 *   `../outside.css` from root), containing null bytes, or Windows drive letters
 *   throws `WorkspacePathError`.
 */
export function resolvePreviewAssetPath(
  baseFilePath: string,
  rawRef: string
): PreviewRefResolution {
  const trimmed = rawRef.trim();
  if (!trimmed || trimmed.startsWith('#')) {
    return { kind: 'external' };
  }

  if (trimmed.includes('\0')) {
    throw new WorkspacePathError('Asset reference contains a null byte.');
  }

  // Reject Windows drive letters like C:/foo or C:\foo before scheme check
  if (/^[a-zA-Z]:[\\/]/.test(trimmed)) {
    throw new WorkspacePathError(`Drive-prefixed asset path is not allowed: "${rawRef}"`);
  }

  // Allow external/data/protocol URLs untouched (except file:// which is never allowed)
  if (/^file:/i.test(trimmed)) {
    throw new WorkspacePathError(`file:// URLs are not allowed in workspace preview: "${rawRef}"`);
  }

  if (EXTERNAL_OR_SPECIAL_SCHEME_RE.test(trimmed)) {
    return { kind: 'external' };
  }

  // Separate query/hash suffix from path portion
  const suffixIdx = trimmed.search(/[?#]/);
  const rawPathPart = suffixIdx >= 0 ? trimmed.slice(0, suffixIdx) : trimmed;
  const suffix = suffixIdx >= 0 ? trimmed.slice(suffixIdx) : '';

  if (!rawPathPart) {
    return { kind: 'external' };
  }

  // Decode percent-encoding safely so %2e%2e traversal cannot sneak past
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(rawPathPart);
  } catch {
    decodedPath = rawPathPart;
  }

  if (decodedPath.includes('\0')) {
    throw new WorkspacePathError('Decoded asset reference contains a null byte.');
  }

  const normalizedBase = normalizeWorkspacePathStrict(baseFilePath);
  const baseSegments = normalizedBase.split('/').filter(Boolean);
  // Drop filename from baseFilePath to get the containing directory
  baseSegments.pop();

  const unified = decodedPath.replace(/\\/g, '/');
  const isRootRelative = unified.startsWith('/');
  const stack: string[] = isRootRelative ? [] : [...baseSegments];

  for (const seg of unified.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length === 0) {
        throw new WorkspacePathError(
          `Asset path "${rawRef}" escapes workspace root from "${normalizedBase}".`
        );
      }
      stack.pop();
      continue;
    }
    stack.push(seg);
  }

  const resolved = stack.length === 0 ? '/' : `/${stack.join('/')}`;
  return {
    kind: 'workspace',
    path: normalizeWorkspacePathStrict(resolved),
    suffix,
  };
}

/**
 * Convenience wrapper returning the normalized workspace path for local assets,
 * `null` for external/data/fragment URLs, and throwing `WorkspacePathError` on
 * any escape outside the workspace root.
 */
export function resolvePreviewAssetWorkspacePath(
  baseFilePath: string,
  rawRef: string
): string | null {
  const res = resolvePreviewAssetPath(baseFilePath, rawRef);
  return res.kind === 'workspace' ? res.path : null;
}

function encodeUtf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  // Node fallback
  return Buffer.from(bytes).toString('base64');
}

function createTextAssetUrl(
  content: string,
  mimeType: string,
  strategy: 'blob' | 'data',
  createdObjectUrls: string[]
): string {
  if (
    strategy === 'blob' &&
    typeof Blob !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    createdObjectUrls.push(url);
    return url;
  }
  return `data:${mimeType};base64,${encodeUtf8ToBase64(content)}`;
}

async function defaultResolveNativeBinaryUrl(workspacePath: string): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const rel = workspacePath.replace(/^\/+/, '');
    const { uri } = await Filesystem.getUri({
      path: `9Router/${rel}`,
      directory: Directory.Documents,
    });
    return Capacitor.convertFileSrc(uri);
  } catch {
    return null;
  }
}

function extractHtmlTitle(html: string, fallbackName: string): string {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (match && match[1]) {
    const cleaned = match[1].replace(/\s+/g, ' ').trim();
    if (cleaned) return cleaned;
  }
  return fallbackName;
}

function buildPreviewRuntimeBridgeScript(
  entryPath: string,
  assetUrlMap: Record<string, string>,
  htmlPaths: string[]
): string {
  const payload = JSON.stringify({
    entryPath,
    assetUrlMap,
    htmlPaths,
  }).replace(/<\//g, '<\\/');

  return `<script data-9router-preview-bridge="1">
(function() {
  var CONFIG = ${payload};
  var htmlSet = new Set(CONFIG.htmlPaths || []);
  var assetMap = CONFIG.assetUrlMap || {};

  function resolveLocalPath(baseFile, rawRef) {
    if (!rawRef) return null;
    var trimmed = String(rawRef).trim();
    if (!trimmed || trimmed[0] === '#' || /^(?:[a-z][a-z0-9+.-]*:|\\/\\/)/i.test(trimmed)) {
      return null;
    }
    var qIdx = trimmed.search(/[?#]/);
    var pathPart = qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed;
    if (!pathPart) return null;
    var baseSegs = String(baseFile || '/').split('/').filter(Boolean);
    baseSegs.pop();
    var stack = pathPart[0] === '/' ? [] : baseSegs.slice();
    var parts = pathPart.replace(/\\\\/g, '/').split('/');
    for (var i = 0; i < parts.length; i++) {
      var seg = parts[i];
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        if (stack.length === 0) return null;
        stack.pop();
      } else {
        stack.push(seg);
      }
    }
    return '/' + stack.join('/');
  }

  // Intercept relative fetch() calls so static JS apps can fetch local JSON/CSS/text files
  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch.bind(window);
    window.fetch = function(input, init) {
      try {
        var rawUrl = typeof input === 'string' ? input : (input && input.url ? input.url : '');
        var resolved = resolveLocalPath(CONFIG.entryPath, rawUrl);
        if (resolved && assetMap[resolved]) {
          return origFetch(assetMap[resolved], init);
        }
      } catch (_) {}
      return origFetch(input, init);
    };
  }

  // Intercept relative <a> navigation to other workspace HTML files
  document.addEventListener('click', function(ev) {
    var el = ev.target;
    while (el && el.tagName !== 'A') {
      el = el.parentElement;
    }
    if (!el) return;
    var href = el.getAttribute('href');
    if (!href) return;
    var resolved = resolveLocalPath(CONFIG.entryPath, href);
    if (!resolved) return;
    var targetPath = resolved;
    if (!htmlSet.has(targetPath)) {
      var asIndex = (targetPath === '/' ? '' : targetPath) + '/index.html';
      if (htmlSet.has(asIndex)) {
        targetPath = asIndex;
      }
    }
    if (htmlSet.has(targetPath)) {
      ev.preventDefault();
      window.parent && window.parent.postMessage({ type: '9router-preview-navigate', path: targetPath }, '*');
    }
  }, true);

  // Sync dynamic document.title changes to the toolbar
  window.addEventListener('load', function() {
    if (document.title && window.parent) {
      window.parent.postMessage({ type: '9router-preview-title', title: document.title }, '*');
    }
  });
})();
</script>`;
}

/**
 * Loads an entry HTML file and all its relative assets (CSS, JS, SVG, JSON,
 * images) through the given WorkspaceBackend (Documents/9Router, Android SAF
 * tree, or Web IndexedDB), rewriting references into in-memory Blob/data URLs
 * while strictly rejecting any traversal outside the workspace root.
 */
export async function buildSitePreviewBundle(
  entryHtmlPath: string,
  backend: WorkspaceBackend,
  options: SitePreviewBundleOptions = {}
): Promise<SitePreviewBundle> {
  const normalizedEntry = normalizeWorkspacePathStrict(entryHtmlPath);
  const allNodes = await backend.listAllNodes();
  const nodeMap = new Map<string, WorkspaceNode>();
  const htmlPaths: string[] = [];

  for (const node of allNodes) {
    if (node.kind !== 'file') continue;
    const p = normalizeWorkspacePathStrict(node.path);
    nodeMap.set(p, node);
    if (isHtmlFilePath(p)) {
      htmlPaths.push(p);
    }
  }

  let entryNode = nodeMap.get(normalizedEntry) ?? null;
  if (!entryNode) {
    entryNode = await backend.getNode(normalizedEntry);
    if (entryNode && entryNode.kind === 'file') {
      nodeMap.set(normalizedEntry, entryNode);
      if (isHtmlFilePath(normalizedEntry) && !htmlPaths.includes(normalizedEntry)) {
        htmlPaths.push(normalizedEntry);
      }
    }
  }

  if (!entryNode || entryNode.kind !== 'file') {
    throw new Error(`HTML entry file not found in workspace: ${normalizedEntry}`);
  }

  const urlStrategy =
    options.urlStrategy ??
    (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? 'blob' : 'data');
  const resolveNativeBinary =
    options.resolveNativeBinaryUrl ??
    (backend.mode === 'native' ? defaultResolveNativeBinaryUrl : undefined);

  const createdObjectUrls: string[] = [];
  const assetUrlCache = new Map<string, string>();
  const resolvedAssets: Array<{ ref: string; path: string; url: string }> = [];
  const missingAssets: Array<{ ref: string; path: string }> = [];
  const rejectedRefs: Array<{ ref: string; reason: string }> = [];
  const warnings: string[] = [];
  const inProgressCss = new Set<string>();
  let notedSafBinaryLimitation = false;

  async function ensureAssetUrl(assetPath: string): Promise<string | null> {
    if (assetUrlCache.has(assetPath)) {
      return assetUrlCache.get(assetPath)!;
    }

    const node = nodeMap.get(assetPath);
    if (!node) {
      return null;
    }

    const mimeType = inferAssetMimeType(assetPath);

    // Binary images/fonts: use native Documents URI on Documents/9Router when available
    if (isBinaryAssetPath(assetPath)) {
      if (resolveNativeBinary) {
        const nativeUrl = await resolveNativeBinary(assetPath);
        if (nativeUrl) {
          assetUrlCache.set(assetPath, nativeUrl);
          return nativeUrl;
        }
      }
      // If content is already a data: URL string stored in workspace, use it directly
      if (node.content.trim().startsWith('data:')) {
        const dataUrl = node.content.trim();
        assetUrlCache.set(assetPath, dataUrl);
        return dataUrl;
      }
      if (!notedSafBinaryLimitation) {
        notedSafBinaryLimitation = true;
        warnings.push(
          `Binary asset "${assetPath}" cannot be decoded via text workspace storage on this backend.`
        );
      }
      const fallbackUrl = createTextAssetUrl(node.content, mimeType, urlStrategy, createdObjectUrls);
      assetUrlCache.set(assetPath, fallbackUrl);
      return fallbackUrl;
    }

    // CSS files: recursively rewrite nested url(...) and @import references
    if (getExtension(assetPath) === 'css' && !inProgressCss.has(assetPath)) {
      inProgressCss.add(assetPath);
      const rewrittenCss = await rewriteCssText(node.content, assetPath);
      inProgressCss.delete(assetPath);
      const cssUrl = createTextAssetUrl(rewrittenCss, mimeType, urlStrategy, createdObjectUrls);
      assetUrlCache.set(assetPath, cssUrl);
      return cssUrl;
    }

    const url = createTextAssetUrl(node.content, mimeType, urlStrategy, createdObjectUrls);
    assetUrlCache.set(assetPath, url);
    return url;
  }

  async function resolveAndRegisterRef(baseFilePath: string, rawRef: string): Promise<string> {
    let resolution: PreviewRefResolution;
    try {
      resolution = resolvePreviewAssetPath(baseFilePath, rawRef);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      rejectedRefs.push({ ref: rawRef, reason });
      // Neutralize rejected escaping references so they never load anything outside root
      return 'about:blank';
    }

    if (resolution.kind === 'external') {
      return rawRef;
    }

    const url = await ensureAssetUrl(resolution.path);
    if (!url) {
      missingAssets.push({ ref: rawRef, path: resolution.path });
      return rawRef;
    }

    resolvedAssets.push({ ref: rawRef, path: resolution.path, url });
    return resolution.suffix && !url.startsWith('data:') ? `${url}${resolution.suffix}` : url;
  }

  async function replaceAsync(
    input: string,
    regex: RegExp,
    replacer: (...args: string[]) => Promise<string>
  ): Promise<string> {
    const matches: Array<{ index: number; length: number; args: string[] }> = [];
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(input)) !== null) {
      matches.push({
        index: m.index,
        length: m[0].length,
        args: Array.from(m),
      });
      if (m[0].length === 0) regex.lastIndex += 1;
    }
    if (matches.length === 0) return input;

    let out = '';
    let cursor = 0;
    for (const item of matches) {
      out += input.slice(cursor, item.index);
      out += await replacer(...item.args);
      cursor = item.index + item.length;
    }
    out += input.slice(cursor);
    return out;
  }

  async function rewriteCssText(css: string, baseCssPath: string): Promise<string> {
    // 1. Rewrite @import "..." / @import '...'
    let next = await replaceAsync(
      css,
      /@import\s+(?:url\(\s*)?(["'])([^"']+)\1(?:\s*\))?/gi,
      async (_full, quote, ref) => {
        const rewritten = await resolveAndRegisterRef(baseCssPath, ref);
        return `@import url(${quote}${rewritten}${quote})`;
      }
    );

    // 2. Rewrite url(...)
    next = await replaceAsync(
      next,
      /url\(\s*(["']?)([^)"']+)\1\s*\)/gi,
      async (_full, quote, ref) => {
        const trimmed = ref.trim();
        if (!trimmed || trimmed.startsWith('blob:') || trimmed.startsWith('data:')) {
          return _full;
        }
        const rewritten = await resolveAndRegisterRef(baseCssPath, trimmed);
        const q = quote || '"';
        return `url(${q}${rewritten}${q})`;
      }
    );

    return next;
  }

  async function rewriteHtmlDocument(html: string, baseHtmlPath: string): Promise<string> {
    // 1. Rewrite inline <style>...</style> blocks
    let next = await replaceAsync(
      html,
      /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
      async (_full, openTag, body, closeTag) => {
        const rewrittenCss = await rewriteCssText(body, baseHtmlPath);
        return `${openTag}${rewrittenCss}${closeTag}`;
      }
    );

    // 2. Rewrite inline style="..." attributes containing url(...)
    next = await replaceAsync(
      next,
      /\bstyle\s*=\s*(["'])([\s\S]*?)\1/gi,
      async (_full, quote, styleBody) => {
        if (!/url\(/i.test(styleBody)) return _full;
        const rewrittenStyle = await rewriteCssText(styleBody, baseHtmlPath);
        return `style=${quote}${rewrittenStyle}${quote}`;
      }
    );

    // 3. Rewrite asset-bearing tags (link, script, img, source, video, audio, iframe, object)
    //    (Leaves <a href="..."> untouched so the runtime bridge handles workspace page navigation)
    next = await replaceAsync(
      next,
      /<(link|script|img|source|video|audio|iframe|object)\b([^>]*)>/gi,
      async (_full, tagName, attrs) => {
        const lowerTag = tagName.toLowerCase();
        const attrNames =
          lowerTag === 'link'
            ? ['href']
            : lowerTag === 'object'
              ? ['data']
              : lowerTag === 'video'
                ? ['src', 'poster']
                : ['src', 'srcset'];

        let updatedAttrs = attrs;
        for (const attrName of attrNames) {
          const attrRe = new RegExp(`(\\b${attrName}\\s*=\\s*)(["'])([^"']*)\\2`, 'gi');
          updatedAttrs = await replaceAsync(
            updatedAttrs,
            attrRe,
            async (_m, prefix, quote, val) => {
              if (attrName === 'srcset') {
                const parts = val.split(',').map((entry) => entry.trim()).filter(Boolean);
                const rewrittenParts: string[] = [];
                for (const part of parts) {
                  const [rawUrl, ...descriptors] = part.split(/\s+/);
                  const rewrittenUrl = await resolveAndRegisterRef(baseHtmlPath, rawUrl);
                  rewrittenParts.push(
                    descriptors.length > 0 ? `${rewrittenUrl} ${descriptors.join(' ')}` : rewrittenUrl
                  );
                }
                return `${prefix}${quote}${rewrittenParts.join(', ')}${quote}`;
              }

              const rewritten = await resolveAndRegisterRef(baseHtmlPath, val);
              return `${prefix}${quote}${rewritten}${quote}`;
            }
          );
        }

        return `<${tagName}${updatedAttrs}>`;
      }
    );

    return next;
  }

  let finalHtml = await rewriteHtmlDocument(entryNode.content, normalizedEntry);

  // Pre-register remaining non-HTML text assets (e.g. .json/.txt/.csv) for relative fetch() calls
  const fetchAssetMap: Record<string, string> = {};
  for (const [p, url] of assetUrlCache.entries()) {
    fetchAssetMap[p] = url;
  }
  for (const [p] of nodeMap.entries()) {
    if (fetchAssetMap[p] || isHtmlFilePath(p) || isBinaryAssetPath(p)) continue;
    const ext = getExtension(p);
    if (ext === 'json' || ext === 'txt' || ext === 'csv' || ext === 'xml' || ext === 'svg') {
      const url = await ensureAssetUrl(p);
      if (url) fetchAssetMap[p] = url;
    }
  }

  const bridgeScript = buildPreviewRuntimeBridgeScript(normalizedEntry, fetchAssetMap, htmlPaths);
  if (/<head\b[^>]*>/i.test(finalHtml)) {
    finalHtml = finalHtml.replace(/<head\b[^>]*>/i, (match) => `${match}\n${bridgeScript}`);
  } else if (/<html\b[^>]*>/i.test(finalHtml)) {
    finalHtml = finalHtml.replace(/<html\b[^>]*>/i, (match) => `${match}\n<head>${bridgeScript}</head>`);
  } else {
    finalHtml = `${bridgeScript}\n${finalHtml}`;
  }

  const title = extractHtmlTitle(entryNode.content, entryNode.name);

  return {
    entryPath: normalizedEntry,
    title,
    html: finalHtml,
    resolvedAssets,
    missingAssets,
    rejectedRefs,
    warnings,
    revokeAll: () => {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        for (const u of createdObjectUrls) {
          try {
            URL.revokeObjectURL(u);
          } catch {
            // Ignore revoke errors
          }
        }
      }
      createdObjectUrls.length = 0;
    },
  };
}
