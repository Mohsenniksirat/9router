/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  FolderCode,
  Globe,
  Info,
  Loader2,
  Lock,
  Moon,
  Network,
  Sun,
  Terminal,
} from 'lucide-react';
import { AgentView } from './components/AgentView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';

const FilesView = lazy(() =>
  import('./components/FilesView').then((m) => ({ default: m.FilesView }))
);
const RouterView = lazy(() =>
  import('./components/RouterView').then((m) => ({ default: m.RouterView }))
);
const StatsMoreView = lazy(() =>
  import('./components/StatsMoreView').then((m) => ({ default: m.StatsMoreView }))
);
const About = lazy(() =>
  import('./components/About').then((m) => ({ default: m.About }))
);
import { getCopy } from './i18n';
import {
  getVaultMigrationWarnings,
  isVaultLocked,
  lockVault,
  migrateVaultOnStartup,
  unlockVaultWithPassword,
} from './lib/cryptoVault';
import {
  createNewSession,
  loadActiveRoute,
  loadCombos,
  loadProviders,
  loadSessions,
  loadSettings,
  loadUsageLogs,
  saveActiveRoute,
  saveCombos,
  saveProviders,
  saveSessions,
  saveSettings,
  saveUsageLogs,
} from './lib/storage';
import {
  checkPendingNativeMigration,
  dismissNativeWorkspaceMigration,
  ensureStarterWorkspace,
  listAllWorkspaceNodes,
  listCheckpoints,
  runNativeWorkspaceMigration,
  type NativeMigrationStatus,
} from './lib/workspaceDb';
import type {
  ActiveRouteSelection,
  AppSettings,
  AppTab,
  ChatSession,
  ComboConfig,
  FileCheckpoint,
  ProviderConfig,
  UsageRecord,
  WorkspaceNode,
} from './types';

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [activeTab, setActiveTab] = useState<AppTab>('agent');
  const [providers, setProviders] = useState<ProviderConfig[]>(() => loadProviders());
  const [combos, setCombos] = useState<ComboConfig[]>(() => loadCombos());
  const [activeRoute, setActiveRoute] = useState<ActiveRouteSelection>(() =>
    loadActiveRoute()
  );
  const [sessions, setSessions] = useState<ChatSession[]>(() =>
    loadSessions(loadSettings().language)
  );
  const [activeSessionId, setActiveSessionId] = useState<string>(
    () => loadSessions(loadSettings().language)[0]?.id ?? ''
  );
  const [usageLogs, setUsageLogs] = useState<UsageRecord[]>(() => loadUsageLogs());
  const [workspaceNodes, setWorkspaceNodes] = useState<WorkspaceNode[]>([]);
  const [checkpoints, setCheckpoints] = useState<FileCheckpoint[]>([]);
  const [draftInjection, setDraftInjection] = useState<string | null>(null);
  const [showAboutModal, setShowAboutModal] = useState(false);

  // Stage 2: Hardened key vault cold-start unlock & migration warning state
  const [vaultLocked, setVaultLocked] = useState<boolean>(() => isVaultLocked());
  const [unlockInput, setUnlockInput] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [vaultWarnings, setVaultWarnings] = useState<string[]>(() =>
    getVaultMigrationWarnings()
  );

  // Stage 2: One-time non-destructive native IndexedDB -> Documents/9Router migration prompt
  const [pendingMigration, setPendingMigration] = useState<NativeMigrationStatus | null>(null);
  const [migratingWorkspace, setMigratingWorkspace] = useState(false);

  const t = getCopy(settings.language);

  // Sync HTML dir, lang, dark class, Material You seed, and mobile theme-color meta
  useEffect(() => {
    const html = document.documentElement;
    html.lang = settings.language;
    html.dir = settings.language === 'fa' ? 'rtl' : 'ltr';
    html.classList.toggle('dark', settings.theme === 'dark');
    html.setAttribute('data-seed', settings.accentSeed);

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute(
        'content',
        settings.theme === 'dark' ? '#0e1312' : '#f6f8f7'
      );
    }
    saveSettings(settings);
  }, [settings]);

  const handleUpdateProviders = useCallback((next: ProviderConfig[]) => {
    setProviders(next);
    saveProviders(next);
  }, []);

  // Run one-time vault Keystore migration on native startup (lossless; warns on error)
  useEffect(() => {
    if (vaultLocked) return;
    let cancelled = false;
    migrateVaultOnStartup(loadProviders(), handleUpdateProviders)
      .then((res) => {
        if (!cancelled && res.warnings.length > 0) {
          setVaultWarnings(res.warnings);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [vaultLocked, handleUpdateProviders]);

  const refreshWorkspace = useCallback(async () => {
    const [nodes, cps] = await Promise.all([
      listAllWorkspaceNodes(),
      listCheckpoints(),
    ]);
    setWorkspaceNodes(nodes);
    setCheckpoints(cps);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await ensureStarterWorkspace();
        await refreshWorkspace();
        const mig = await checkPendingNativeMigration();
        if (!cancelled && mig.pending) {
          setPendingMigration(mig);
        }
      } catch {
        // Ignore startup filesystem probe errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshWorkspace]);

  const handleRunNativeMigration = async () => {
    setMigratingWorkspace(true);
    try {
      const res = await runNativeWorkspaceMigration();
      await refreshWorkspace();
      if (res.failed === 0) {
        setPendingMigration(null);
      }
    } finally {
      setMigratingWorkspace(false);
    }
  };

  const handleDismissNativeMigration = () => {
    dismissNativeWorkspaceMigration();
    setPendingMigration(null);
  };

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockInput) return;
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      const ok = await unlockVaultWithPassword(unlockInput);
      if (ok) {
        setUnlockInput('');
        setVaultLocked(false);
      } else {
        setUnlockError(t.stats.vaultWrongPassword);
      }
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : t.stats.vaultWrongPassword);
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleLockVault = () => {
    lockVault();
    setUnlockInput('');
    setUnlockError(null);
    setVaultLocked(true);
  };

  const handleUpdateCombos = (next: ComboConfig[]) => {
    setCombos(next);
    saveCombos(next);
  };

  const handleSelectActiveRoute = (route: ActiveRouteSelection) => {
    setActiveRoute(route);
    saveActiveRoute(route);
  };

  const handleUpdateSession = (updated: ChatSession) => {
    setSessions((prev) => {
      const next = prev.map((s) => (s.id === updated.id ? updated : s));
      saveSessions(next);
      return next;
    });
  };

  const handleCreateSession = () => {
    const created = createNewSession(settings.language);
    setSessions((prev) => {
      const next = [created, ...prev];
      saveSessions(next);
      return next;
    });
    setActiveSessionId(created.id);
  };

  const handleDeleteSession = (id: string) => {
    setSessions((prev) => {
      const filtered = prev.filter((s) => s.id !== id);
      const next = filtered.length ? filtered : [createNewSession(settings.language)];
      saveSessions(next);
      if (activeSessionId === id) {
        setActiveSessionId(next[0].id);
      }
      return next;
    });
  };

  const handleLogUsage = (record: UsageRecord) => {
    setUsageLogs((prev) => {
      const next = [record, ...prev].slice(0, 150);
      saveUsageLogs(next);
      return next;
    });
  };

  const handleClearLogs = () => {
    setUsageLogs([]);
    saveUsageLogs([]);
  };

  const handleSendFileToAgent = (path: string) => {
    setDraftInjection(path);
    setActiveTab('agent');
  };

  const navItems: Array<{ id: AppTab; label: string; icon: typeof Terminal }> = [
    { id: 'agent', label: t.nav.agent, icon: Terminal },
    { id: 'files', label: t.nav.files, icon: FolderCode },
    { id: 'router', label: t.nav.router, icon: Network },
    { id: 'stats', label: t.nav.stats, icon: BarChart3 },
  ];

  // Cold-start Master Password Unlock Gate (never crashes, never clears keys on wrong attempt)
  if (vaultLocked) {
    return (
      <div className="h-dvh w-screen flex items-center justify-center p-4 bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <form
          onSubmit={handleUnlockSubmit}
          className="w-full max-w-md rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-6 sm:p-7 space-y-5 shadow-xl"
        >
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold text-[var(--text-primary)] truncate">
                {t.stats.vaultUnlockTitle}
              </h1>
              <p className="text-xs text-[var(--text-muted)]">{t.appName}</p>
            </div>
          </div>

          <p className="text-xs leading-5 text-[var(--text-secondary)]">
            {t.stats.vaultUnlockDesc}
          </p>

          <input
            type="password"
            autoFocus
            autoComplete="current-password"
            value={unlockInput}
            onChange={(e) => {
              setUnlockInput(e.target.value);
              if (unlockError) setUnlockError(null);
            }}
            placeholder={t.stats.vaultCurrentPassword}
            className="w-full min-h-[46px] px-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
          />

          {unlockError && (
            <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-3.5 py-2.5 text-xs text-red-600 dark:text-red-400">
              {unlockError}
            </div>
          )}

          <button
            type="submit"
            disabled={unlockBusy || !unlockInput}
            className="w-full min-h-[46px] rounded-xl bg-[var(--accent)] text-[var(--accent-on)] text-sm font-semibold disabled:opacity-60 transition-opacity"
          >
            {unlockBusy ? t.stats.vaultUnlocking : t.stats.vaultUnlockBtn}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="h-dvh w-screen overflow-hidden flex flex-col lg:flex-row bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Navigation Rail (Material 3 Rail on lg+) */}
      <aside className="hidden lg:flex w-60 shrink-0 flex-col justify-between border-e border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
        <div className="space-y-6">
          <div className="px-2 pt-1 flex items-center gap-3">
            <img
              src="/icon.svg"
              alt="9Router Android"
              className="w-9 h-9 rounded-xl shrink-0"
            />
            <span className="text-base font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap">
              {t.appName}
            </span>
          </div>

          <nav className="space-y-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full min-h-[46px] px-3.5 rounded-2xl flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-tonal)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2.5 pt-4 border-t border-[var(--border-hairline)]">
          <PWAInstallButton language={settings.language} />
          <button
            type="button"
            onClick={() => setShowAboutModal(true)}
            className="w-full min-h-[42px] px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)] flex items-center justify-center gap-2 transition-colors"
          >
            <Info className="w-4 h-4 text-[var(--accent)]" />
            <span>{t.stats.aboutTitle}</span>
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() =>
                setSettings((s) => ({
                  ...s,
                  theme: s.theme === 'dark' ? 'light' : 'dark',
                }))
              }
              className="min-h-[42px] rounded-xl bg-[var(--bg-surface-tonal)] text-xs font-medium text-[var(--text-primary)] flex items-center justify-center gap-1.5 hover:bg-[var(--bg-surface-elevated)]"
            >
              {settings.theme === 'dark' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
              <span>{settings.theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setSettings((s) => ({
                  ...s,
                  language: s.language === 'fa' ? 'en' : 'fa',
                }))
              }
              className="min-h-[42px] rounded-xl bg-[var(--bg-surface-tonal)] text-xs font-medium text-[var(--text-primary)] flex items-center justify-center gap-1.5 hover:bg-[var(--bg-surface-elevated)]"
            >
              <Globe className="w-4 h-4" />
              <span>{settings.language === 'fa' ? 'EN' : 'فارسی'}</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Compact Top App Bar (52px, keeps combined sticky height <= 15%) */}
      <header className="lg:hidden h-[52px] shrink-0 px-3.5 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 backdrop-blur-md flex items-center justify-between gap-2 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/icon.svg"
            alt="9Router"
            className="w-7 h-7 rounded-lg shrink-0"
          />
          <span className="text-sm font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap truncate">
            {t.appName}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <PWAInstallButton language={settings.language} compact />
          <button
            type="button"
            onClick={() => setShowAboutModal(true)}
            aria-label={t.stats.aboutTitle}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:text-[var(--accent)]"
          >
            <Info className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() =>
              setSettings((s) => ({
                ...s,
                language: s.language === 'fa' ? 'en' : 'fa',
              }))
            }
            aria-label={t.stats.language}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {settings.language === 'fa' ? 'EN' : 'فا'}
          </button>
          <button
            type="button"
            onClick={() =>
              setSettings((s) => ({
                ...s,
                theme: s.theme === 'dark' ? 'light' : 'dark',
              }))
            }
            aria-label={t.stats.theme}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {settings.theme === 'dark' ? (
              <Sun className="w-4 h-4" />
            ) : (
              <Moon className="w-4 h-4" />
            )}
          </button>
        </div>
      </header>

      {/* Main Active Workspace */}
      <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
        {/* First-launch native non-destructive migration prompt (visible on any tab if pending) */}
        {pendingMigration?.pending && activeTab !== 'files' && (
          <div className="px-4 py-2.5 bg-[var(--accent-soft)] border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
            <div className="text-xs text-[var(--text-primary)] min-w-0 flex-1">
              <span className="font-semibold">
                {t.files.migrationTitle} ({pendingMigration.fileCount}):{' '}
              </span>
              <span className="text-[var(--text-secondary)]">{t.files.migrationDesc}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={migratingWorkspace}
                onClick={handleRunNativeMigration}
                className="min-h-[34px] px-3 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] text-xs font-medium disabled:opacity-60"
              >
                {migratingWorkspace ? t.files.migrating : t.files.migrateNow}
              </button>
              <button
                type="button"
                disabled={migratingWorkspace}
                onClick={handleDismissNativeMigration}
                className="min-h-[34px] px-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-secondary)]"
              >
                {t.files.migrateLater}
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 min-h-0 min-w-0 overflow-hidden">
          {activeTab === 'agent' && (
            <AgentView
              language={settings.language}
              rtkCompression={settings.rtkCompression}
              providers={providers}
              combos={combos}
              activeRoute={activeRoute}
              sessions={sessions}
              activeSessionId={activeSessionId}
              workspaceNodes={workspaceNodes}
              checkpoints={checkpoints}
              draftInjection={draftInjection}
              onConsumeDraftInjection={() => setDraftInjection(null)}
              onSelectActiveRoute={handleSelectActiveRoute}
              onSelectSession={setActiveSessionId}
              onCreateSession={handleCreateSession}
              onDeleteSession={handleDeleteSession}
              onUpdateSession={handleUpdateSession}
              onUpdateProviders={handleUpdateProviders}
              onLogUsage={handleLogUsage}
              onRefreshWorkspace={refreshWorkspace}
              onNavigateFiles={() => setActiveTab('files')}
            />
          )}

          {activeTab === 'files' && (
            <Suspense
              fallback={
                <div className="h-full w-full flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-muted)]">
                  <Loader2 className="w-5 h-5 animate-spin" />
                </div>
              }
            >
              <FilesView
                language={settings.language}
                nodes={workspaceNodes}
                checkpoints={checkpoints}
                onRefreshWorkspace={refreshWorkspace}
                onSendFileToAgent={handleSendFileToAgent}
                pendingMigration={pendingMigration}
                migratingWorkspace={migratingWorkspace}
                onRunMigration={handleRunNativeMigration}
                onDismissMigration={handleDismissNativeMigration}
              />
            </Suspense>
          )}

          {activeTab === 'router' && (
            <Suspense
              fallback={
                <div className="h-full w-full flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-muted)]">
                  <Loader2 className="w-5 h-5 animate-spin" />
                </div>
              }
            >
              <RouterView
                language={settings.language}
                providers={providers}
                combos={combos}
                activeRoute={activeRoute}
                onUpdateProviders={handleUpdateProviders}
                onUpdateCombos={handleUpdateCombos}
                onSelectActiveRoute={handleSelectActiveRoute}
              />
            </Suspense>
          )}

          {activeTab === 'stats' && (
            <Suspense
              fallback={
                <div className="h-full w-full flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-muted)]">
                  <Loader2 className="w-5 h-5 animate-spin" />
                </div>
              }
            >
              <StatsMoreView
                settings={settings}
                usageLogs={usageLogs}
                providers={providers}
                vaultWarnings={vaultWarnings}
                onUpdateSettings={setSettings}
                onUpdateProviders={handleUpdateProviders}
                onClearLogs={handleClearLogs}
                onVaultWarningsChange={setVaultWarnings}
                onLockVault={handleLockVault}
              />
            </Suspense>
          )}
        </main>
      </div>

      {/* Mobile Android Thumb-Zone Bottom Navigation Bar (Material 3 4-Tab) */}
      <nav className="lg:hidden shrink-0 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 backdrop-blur-md grid grid-cols-4 items-center pb-safe z-30">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`min-h-[58px] flex flex-col items-center justify-center gap-1 transition-colors ${
                active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
              }`}
            >
              <span
                className={`px-4 py-1 rounded-full transition-colors ${
                  active ? 'bg-[var(--accent-soft)]' : ''
                }`}
              >
                <Icon className="w-5 h-5" />
              </span>
              <span className="text-[11px] font-medium leading-none whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>

      <OfflineIndicator language={settings.language} />

      {showAboutModal && (
        <Suspense fallback={null}>
          <About
            language={settings.language}
            variant="modal"
            onClose={() => setShowAboutModal(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
