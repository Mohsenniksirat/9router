import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  CloudOff,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { getCopy } from '../i18n';
import { useBackOverlay } from '../lib/backNavigation';
import {
  applyPwaUpdate,
  getPwaStatus,
  subscribePwaStatus,
  type PwaStatusState,
} from '../lib/pwaSync';
import {
  clearOfflineFileQueue,
  flushPendingWorkspaceFileOps,
  listQueuedFileOperations,
  removeQueuedFileOperation,
  subscribeOfflineQueue,
  type QueuedFileOperation,
} from '../lib/workspaceDb';
import type { AppLanguage } from '../types';

interface OfflineIndicatorProps {
  language: AppLanguage;
  onWorkspaceSynced?: () => Promise<void>;
}

const OP_BADGE_CLASS: Record<QueuedFileOperation['kind'], string> = {
  write: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
  mkdir: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
  move: 'bg-violet-500/15 text-violet-600 dark:text-violet-300',
  delete: 'bg-red-500/15 text-red-600 dark:text-red-400',
};

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({
  language,
  onWorkspaceSynced,
}) => {
  const isOnline = useOnlineStatus();
  const t = getCopy(language);

  const [queuedOps, setQueuedOps] = useState<QueuedFileOperation[]>(() =>
    listQueuedFileOperations()
  );
  const [pwaStatus, setPwaStatus] = useState<PwaStatusState>(() => getPwaStatus());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncedNotice, setSyncedNotice] = useState(false);

  useBackOverlay(drawerOpen, () => setDrawerOpen(false), 'offline-queue-drawer');

  useEffect(() => {
    const unsubQueue = subscribeOfflineQueue(setQueuedOps);
    const unsubPwa = subscribePwaStatus(setPwaStatus);
    return () => {
      unsubQueue();
      unsubPwa();
    };
  }, []);

  const handleSyncQueue = useCallback(
    async (onlyId?: string) => {
      if (syncing) return;
      setSyncing(true);
      try {
        const res = await flushPendingWorkspaceFileOps(onlyId);
        if (res.succeeded > 0) {
          await onWorkspaceSynced?.();
        }
        if (res.succeeded > 0 && res.remaining === 0) {
          setSyncedNotice(true);
          setTimeout(() => setSyncedNotice(false), 3200);
        }
      } finally {
        setSyncing(false);
      }
    },
    [onWorkspaceSynced, syncing]
  );

  // Auto-replay pending file operations when connectivity returns
  useEffect(() => {
    if (isOnline && queuedOps.length > 0 && !syncing) {
      const hasPending = queuedOps.some((op) => op.status === 'pending');
      if (hasPending) {
        void handleSyncQueue();
      }
    }
  }, [isOnline, queuedOps, syncing, handleSyncQueue]);

  const showFloatingBar =
    !isOnline || queuedOps.length > 0 || syncing || syncedNotice || pwaStatus.needRefresh;

  if (!showFloatingBar && !drawerOpen) return null;

  return (
    <>
      {showFloatingBar && (
        <div className="fixed bottom-20 lg:bottom-5 inset-x-3 sm:inset-x-auto sm:start-5 z-40 flex flex-col gap-2 max-w-md">
          {pwaStatus.needRefresh && (
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--bg-surface)] border border-[var(--accent)] px-3.5 py-2.5 text-xs shadow-lg">
              <span className="font-medium text-[var(--text-primary)]">
                {t.common.offlineUpdateAvailable}
              </span>
              <button
                type="button"
                onClick={() => void applyPwaUpdate()}
                className="min-h-[32px] px-3 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] font-semibold shrink-0"
              >
                {t.common.offlineReloadBtn}
              </button>
            </div>
          )}

          {(!isOnline || queuedOps.length > 0 || syncing || syncedNotice) && (
            <div
              role="status"
              aria-live="polite"
              className={`flex items-center justify-between gap-2.5 rounded-2xl px-3.5 py-2.5 text-xs font-medium shadow-lg border ${
                !isOnline
                  ? 'bg-amber-600 text-white border-amber-500'
                  : syncedNotice && queuedOps.length === 0
                    ? 'bg-emerald-600 text-white border-emerald-500'
                    : 'bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-strong)]'
              }`}
            >
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className="flex items-center gap-2 min-w-0 flex-1 text-start"
              >
                {!isOnline ? (
                  <span className="relative flex items-center justify-center shrink-0">
                    <WifiOff className="w-4 h-4" />
                  </span>
                ) : syncing ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)] shrink-0" />
                ) : syncedNotice && queuedOps.length === 0 ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <CloudOff className="w-4 h-4 text-amber-500 shrink-0" />
                )}

                <span className="truncate">
                  {!isOnline
                    ? t.common.offlineBanner
                    : syncing
                      ? t.common.offlineSyncing
                      : syncedNotice && queuedOps.length === 0
                        ? t.common.offlineSyncedToast
                        : `${queuedOps.length} ${t.common.offlineQueuedLabel}`}
                </span>
              </button>

              {queuedOps.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className={`min-h-[28px] px-2.5 rounded-xl text-[11px] font-semibold tabular-nums shrink-0 ${
                    !isOnline
                      ? 'bg-black/20 text-white hover:bg-black/30'
                      : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  }`}
                >
                  {queuedOps.length} {t.common.offlineQueuedLabel}
                </button>
              )}

              {isOnline && queuedOps.length > 0 && !syncing && (
                <button
                  type="button"
                  onClick={() => void handleSyncQueue()}
                  className="min-h-[28px] px-2.5 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] text-[11px] font-semibold shrink-0 inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>{t.common.offlineSyncNow}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Pending Offline File Operations Queue Sheet */}
      {drawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t.common.offlineQueueTitle}
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-sm p-3 sm:p-4"
        >
          <div className="w-full max-w-lg max-h-[82vh] flex flex-col rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="px-5 py-4 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-elevated)] flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  {isOnline ? (
                    <Wifi className="w-4 h-4 text-emerald-500 shrink-0" />
                  ) : (
                    <WifiOff className="w-4 h-4 text-amber-500 shrink-0" />
                  )}
                  <h3 className="text-sm sm:text-base font-semibold text-[var(--text-primary)] truncate">
                    {t.common.offlineQueueTitle}
                  </h3>
                </div>
                <p className="text-xs text-[var(--text-secondary)]">
                  {t.common.offlineQueueDesc}
                </p>
                {(pwaStatus.offlineReady || pwaStatus.registered) && (
                  <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                    · {t.common.offlineSwReady}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label={t.common.close}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Queue Items List */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-2 bg-[var(--bg-canvas)]">
              {queuedOps.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  {t.common.offlineQueueEmpty}
                </div>
              ) : (
                queuedOps.map((op) => (
                  <div
                    key={op.id}
                    className="p-3 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] flex items-start justify-between gap-2.5"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`px-2 py-0.5 rounded-lg font-mono text-[10px] font-semibold uppercase ${OP_BADGE_CLASS[op.kind]}`}
                        >
                          {op.kind}
                        </span>
                        <span
                          className="font-mono text-xs font-medium text-[var(--text-primary)] truncate"
                          dir="ltr"
                        >
                          {op.path}
                          {op.targetPath ? ` → ${op.targetPath}` : ''}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                        {new Date(op.createdAt).toLocaleTimeString()}
                        {op.status === 'failed' && op.lastError ? (
                          <span className="text-red-500 ms-1.5">· {op.lastError}</span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {isOnline && (
                        <button
                          type="button"
                          disabled={syncing}
                          onClick={() => void handleSyncQueue(op.id)}
                          aria-label={t.common.offlineRetryOp}
                          title={t.common.offlineRetryOp}
                          className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-surface-tonal)] disabled:opacity-40"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={syncing}
                        onClick={() => removeQueuedFileOperation(op.id)}
                        aria-label={t.files.delete}
                        className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-red-500 hover:bg-[var(--bg-surface-tonal)] disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Footer Controls */}
            <div className="px-5 py-3 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-2">
              {queuedOps.length > 0 ? (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => clearOfflineFileQueue()}
                  className="min-h-[38px] px-3 rounded-xl text-xs font-medium text-red-500 hover:bg-red-500/10 disabled:opacity-40"
                >
                  {t.common.offlineClearQueue}
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="min-h-[38px] px-3.5 rounded-xl text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-tonal)]"
                >
                  {t.common.close}
                </button>
                {queuedOps.length > 0 && (
                  <button
                    type="button"
                    disabled={!isOnline || syncing}
                    onClick={() => void handleSyncQueue()}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] text-xs font-semibold disabled:opacity-45"
                  >
                    {syncing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>{syncing ? t.common.offlineSyncing : t.common.offlineSyncNow}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
