import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { getCopy } from '../i18n';
import { useBackOverlay } from '../lib/backNavigation';
import { shareMultipleWorkspaceFiles, shareWorkspaceFile } from '../lib/nativeShare';
import { buildSitePreviewBundle, type SitePreviewBundle } from '../lib/sitePreview';
import { getWorkspaceBackend } from '../lib/workspaceDb';
import type { AppLanguage } from '../types';

interface SitePreviewModalProps {
  language: AppLanguage;
  entryPath: string | null;
  onClose: () => void;
  onStatusToast?: (msg: string) => void;
}

export const SitePreviewModal: React.FC<SitePreviewModalProps> = ({
  language,
  entryPath,
  onClose,
  onStatusToast,
}) => {
  const t = getCopy(language);
  const open = Boolean(entryPath);

  const [activePath, setActivePath] = useState<string | null>(entryPath);
  const [bundle, setBundle] = useState<SitePreviewBundle | null>(null);
  const [displayTitle, setDisplayTitle] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [sharing, setSharing] = useState(false);

  const bundleRef = useRef<SitePreviewBundle | null>(null);

  // Sync prop changes when modal opens on a new entry file
  useEffect(() => {
    setActivePath(entryPath);
  }, [entryPath]);

  // Register on global Android Back LIFO stack
  useBackOverlay(open, onClose, 'files-site-preview');

  const loadPreview = useCallback(async (targetPath: string) => {
    setLoading(true);
    setError(null);
    try {
      const backend = getWorkspaceBackend();
      const nextBundle = await buildSitePreviewBundle(targetPath, backend);
      if (bundleRef.current) {
        bundleRef.current.revokeAll();
      }
      bundleRef.current = nextBundle;
      setBundle(nextBundle);
      setDisplayTitle(nextBundle.title);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.files.previewSiteError);
      setBundle(null);
    } finally {
      setLoading(false);
    }
  }, [t.files.previewSiteError]);

  useEffect(() => {
    if (!activePath) {
      if (bundleRef.current) {
        bundleRef.current.revokeAll();
        bundleRef.current = null;
      }
      setBundle(null);
      setDisplayTitle('');
      setError(null);
      return;
    }
    void loadPreview(activePath);
  }, [activePath, reloadNonce, loadPreview]);

  // Clean up Blob URLs on unmount
  useEffect(() => {
    return () => {
      if (bundleRef.current) {
        bundleRef.current.revokeAll();
        bundleRef.current = null;
      }
    };
  }, []);

  // Listen for in-preview navigation & title messages from the iframe bridge
  useEffect(() => {
    if (!open) return;
    const handleMessage = (ev: MessageEvent) => {
      const data = ev.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === '9router-preview-navigate' && typeof data.path === 'string') {
        setActivePath(data.path);
      } else if (data.type === '9router-preview-title' && typeof data.title === 'string') {
        const trimmed = data.title.trim();
        if (trimmed) setDisplayTitle(trimmed);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [open]);

  const handleOpenInBrowserOrShare = async () => {
    if (!activePath || sharing) return;
    setSharing(true);
    try {
      const backend = getWorkspaceBackend();
      const entryNode = await backend.getNode(activePath);
      if (!entryNode) return;

      // Share the entry HTML plus any resolved local assets in the same folder if small
      const folderPrefix = activePath.includes('/')
        ? activePath.slice(0, activePath.lastIndexOf('/') + 1)
        : '/';
      const allNodes = await backend.listAllNodes();
      const relatedFiles = allNodes.filter(
        (n) =>
          n.kind === 'file' &&
          n.path !== entryNode.path &&
          n.path.startsWith(folderPrefix) &&
          !n.path.slice(folderPrefix.length).includes('/')
      );

      if (relatedFiles.length > 0 && relatedFiles.length <= 8) {
        const outcome = await shareMultipleWorkspaceFiles(
          [
            { name: entryNode.name, content: entryNode.content, mimeType: 'text/html' },
            ...relatedFiles.map((f) => ({
              name: f.name,
              content: f.content,
              mimeType: f.mimeType,
            })),
          ],
          t.files.previewSiteOpenBrowser
        );
        if (outcome !== 'cancelled') {
          onStatusToast?.(t.files.shareSuccess);
        }
      } else {
        const outcome = await shareWorkspaceFile({
          name: entryNode.name,
          content: entryNode.content,
          mimeType: 'text/html',
          dialogTitle: t.files.previewSiteOpenBrowser,
        });
        if (outcome !== 'cancelled') {
          onStatusToast?.(t.files.shareSuccess);
        }
      }
    } catch {
      onStatusToast?.(t.files.shareFailed);
    } finally {
      setSharing(false);
    }
  };

  if (!open || !activePath) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={displayTitle || activePath}
      className="fixed inset-0 z-50 flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      {/* Top Preview Toolbar */}
      <header className="shrink-0 px-3 sm:px-4 py-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <div className="w-8 h-8 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
            <Globe className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
              {displayTitle || activePath.split('/').pop()}
            </div>
            <div className="text-[11px] font-mono text-[var(--text-muted)] truncate" dir="ltr">
              {activePath}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={() => setReloadNonce((n) => n + 1)}
            aria-label={t.files.previewSiteReload}
            title={t.files.previewSiteReload}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-[var(--bg-surface-tonal)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-elevated)] disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{t.files.previewSiteReload}</span>
          </button>

          <button
            type="button"
            disabled={sharing || loading}
            onClick={handleOpenInBrowserOrShare}
            aria-label={t.files.previewSiteOpenBrowser}
            title={t.files.previewSiteOpenBrowser}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-[var(--bg-surface-tonal)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-elevated)] disabled:opacity-50"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t.files.previewSiteOpenBrowser}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.close}
            title={t.common.close}
            className="inline-flex items-center gap-1 min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] text-xs font-semibold hover:opacity-90"
          >
            <X className="w-4 h-4" />
            <span className="hidden sm:inline">{t.common.close}</span>
          </button>
        </div>
      </header>

      {/* Honest one-line JS execution notice (and any asset warning) */}
      <div className="shrink-0 px-3.5 py-1.5 bg-[var(--bg-surface-elevated)] border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
        <span>{t.files.previewSiteJsNotice}</span>
        {bundle && bundle.warnings.length > 0 && (
          <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{t.files.previewSiteBinaryNote}</span>
          </span>
        )}
      </div>

      {/* Full-Screen Web Preview Viewport */}
      <div className="flex-1 min-h-0 relative bg-white">
        {loading ? (
          <div className="h-full w-full flex flex-col items-center justify-center gap-2.5 bg-[var(--bg-canvas)] text-[var(--text-muted)] p-6 text-center">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
            <span className="text-xs">{t.files.previewSiteLoading}</span>
          </div>
        ) : error ? (
          <div className="h-full w-full flex flex-col items-center justify-center gap-3 bg-[var(--bg-canvas)] p-6 text-center">
            <AlertTriangle className="w-8 h-8 text-amber-500" />
            <p className="text-sm font-medium text-[var(--text-primary)]">
              {t.files.previewSiteError}
            </p>
            <p className="text-xs font-mono text-[var(--text-muted)] max-w-md break-words" dir="ltr">
              {error}
            </p>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="min-h-[40px] px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] text-xs font-semibold"
            >
              {t.files.previewSiteReload}
            </button>
          </div>
        ) : bundle ? (
          <iframe
            key={`${bundle.entryPath}-${reloadNonce}`}
            title={displayTitle || bundle.entryPath}
            srcDoc={bundle.html}
            sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
            className="w-full h-full border-0 bg-white"
          />
        ) : null}
      </div>
    </div>
  );
};
