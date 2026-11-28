/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  FolderCode,
  Globe,
  Info,
  Moon,
  Network,
  Sun,
  Terminal,
} from 'lucide-react';
import { About } from './components/About';
import { AgentView } from './components/AgentView';
import { FilesView } from './components/FilesView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RouterView } from './components/RouterView';
import { StatsMoreView } from './components/StatsMoreView';
import { getCopy } from './i18n';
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
  ensureStarterWorkspace,
  listAllWorkspaceNodes,
  listCheckpoints,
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

  const refreshWorkspace = useCallback(async () => {
    const [nodes, cps] = await Promise.all([
      listAllWorkspaceNodes(),
      listCheckpoints(),
    ]);
    setWorkspaceNodes(nodes);
    setCheckpoints(cps);
  }, []);

  useEffect(() => {
    ensureStarterWorkspace().then(refreshWorkspace).catch(() => {});
  }, [refreshWorkspace]);

  const handleUpdateProviders = (next: ProviderConfig[]) => {
    setProviders(next);
    saveProviders(next);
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
          <FilesView
            language={settings.language}
            nodes={workspaceNodes}
            checkpoints={checkpoints}
            onRefreshWorkspace={refreshWorkspace}
            onSendFileToAgent={handleSendFileToAgent}
          />
        )}

        {activeTab === 'router' && (
          <RouterView
            language={settings.language}
            providers={providers}
            combos={combos}
            activeRoute={activeRoute}
            onUpdateProviders={handleUpdateProviders}
            onUpdateCombos={handleUpdateCombos}
            onSelectActiveRoute={handleSelectActiveRoute}
          />
        )}

        {activeTab === 'stats' && (
          <StatsMoreView
            settings={settings}
            usageLogs={usageLogs}
            onUpdateSettings={setSettings}
            onClearLogs={handleClearLogs}
          />
        )}
      </main>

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
        <About
          language={settings.language}
          variant="modal"
          onClose={() => setShowAboutModal(false)}
        />
      )}
    </div>
  );
}
