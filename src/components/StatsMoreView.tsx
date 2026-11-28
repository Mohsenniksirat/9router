import React, { useMemo } from 'react';
import {
  ExternalLink,
  Github,
  Globe,
  Moon,
  Send,
  Sun,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { getCopy } from '../i18n';
import type { AccentSeed, AppSettings, UsageRecord } from '../types';
import { PWAInstallButton } from './PWAInstallButton';

interface StatsMoreViewProps {
  settings: AppSettings;
  usageLogs: UsageRecord[];
  onUpdateSettings: (next: AppSettings) => void;
  onClearLogs: () => void;
}

const ACCENT_SEEDS: Array<{ id: AccentSeed; color: string; fa: string; en: string }> = [
  { id: 'teal', color: '#0f766e', fa: 'زمردی', en: 'Emerald' },
  { id: 'indigo', color: '#4338ca', fa: 'نیلی', en: 'Indigo' },
  { id: 'terracotta', color: '#b45309', fa: 'سفالی', en: 'Amber' },
  { id: 'slate', color: '#334155', fa: 'سربی', en: 'Slate' },
];

const ECOSYSTEM_REPOS = [
  {
    name: 'mohsen-niksirat/9router',
    url: 'https://github.com/mohsen-niksirat/9router',
    descFa: 'هسته روتینگ هوشمند چند-ارائه‌دهنده',
    descEn: 'Core multi-provider AI smart router',
  },
  {
    name: 'mohsen-niksirat/9router-cf-bot',
    url: 'https://github.com/mohsen-niksirat/9router-cf-bot',
    descFa: 'نسخه سرورلس روی Cloudflare Workers',
    descEn: 'Serverless Cloudflare Workers gateway',
  },
  {
    name: 'mohsen-niksirat/9router_TG_Bot',
    url: 'https://github.com/mohsen-niksirat/9router_TG_Bot',
    descFa: 'ربات و مینی‌اپ تلگرام 9router',
    descEn: 'Telegram Bot & Mini App edition',
  },
];

export const StatsMoreView: React.FC<StatsMoreViewProps> = ({
  settings,
  usageLogs,
  onUpdateSettings,
  onClearLogs,
}) => {
  const t = getCopy(settings.language);

  const summary = useMemo(() => {
    const totalRequests = usageLogs.length;
    const totalTokens = usageLogs.reduce((acc, r) => acc + r.totalTokens, 0);
    const savedTokens = usageLogs.reduce((acc, r) => acc + r.rtkSavedTokens, 0);
    const avgLatency =
      totalRequests > 0
        ? Math.round(usageLogs.reduce((acc, r) => acc + r.latencyMs, 0) / totalRequests)
        : 0;

    const byProviderMap = new Map<
      string,
      { name: string; requests: number; successes: number; tokens: number; totalMs: number }
    >();
    for (const r of usageLogs) {
      const existing = byProviderMap.get(r.providerId) ?? {
        name: r.providerName,
        requests: 0,
        successes: 0,
        tokens: 0,
        totalMs: 0,
      };
      existing.requests += 1;
      if (r.success) existing.successes += 1;
      existing.tokens += r.totalTokens;
      existing.totalMs += r.latencyMs;
      byProviderMap.set(r.providerId, existing);
    }

    return {
      totalRequests,
      totalTokens,
      savedTokens,
      avgLatency,
      providers: Array.from(byProviderMap.values()),
    };
  }, [usageLogs]);

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto p-4 sm:p-6 space-y-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-bold text-[var(--text-primary)]">{t.stats.title}</h2>
          {usageLogs.length > 0 && (
            <button
              type="button"
              onClick={onClearLogs}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl text-xs font-medium text-[var(--text-secondary)] hover:text-red-500 hover:bg-[var(--bg-surface-tonal)]"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t.stats.clearLogs}</span>
            </button>
          )}
        </div>

        {/* KPI Row (Real Logged Telemetry, Tabular Numerals) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4">
            <div className="text-xs text-[var(--text-muted)]">{t.stats.totalRequests}</div>
            <div className="text-2xl font-bold text-[var(--text-primary)] mt-1 tabular-nums">
              {summary.totalRequests.toLocaleString()}
            </div>
          </div>
          <div className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4">
            <div className="text-xs text-[var(--text-muted)]">{t.stats.totalTokens}</div>
            <div className="text-2xl font-bold text-[var(--text-primary)] mt-1 tabular-nums">
              {summary.totalTokens.toLocaleString()}
            </div>
          </div>
          <div className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4">
            <div className="text-xs text-[var(--text-muted)]">{t.stats.savedTokens}</div>
            <div className="text-2xl font-bold text-[var(--accent)] mt-1 tabular-nums">
              {summary.savedTokens.toLocaleString()}
            </div>
          </div>
          <div className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4">
            <div className="text-xs text-[var(--text-muted)]">{t.stats.avgLatency}</div>
            <div className="text-2xl font-bold text-[var(--text-primary)] mt-1 tabular-nums">
              {summary.avgLatency} <span className="text-xs font-normal text-[var(--text-muted)]">{t.common.ms}</span>
            </div>
          </div>
        </div>

        {/* Settings + About 2-Column Responsive Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Appearance & App Controls */}
          <section className="lg:col-span-6 rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 sm:p-6 space-y-5">
            <h3 className="text-base font-semibold text-[var(--text-primary)]">
              {t.stats.settingsTitle}
            </h3>

            {/* Language Switch */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
                <Globe className="w-4 h-4 text-[var(--accent)]" />
                <span>{t.stats.language}</span>
              </div>
              <div className="flex items-center p-1 rounded-xl bg-[var(--bg-surface-tonal)]">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ ...settings, language: 'fa' })}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-medium transition-colors ${
                    settings.language === 'fa'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  فارسی (RTL)
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ ...settings, language: 'en' })}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-medium transition-colors ${
                    settings.language === 'en'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  English (LTR)
                </button>
              </div>
            </div>

            {/* Dual Theme Switch */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
                {settings.theme === 'dark' ? (
                  <Moon className="w-4 h-4 text-[var(--accent)]" />
                ) : (
                  <Sun className="w-4 h-4 text-[var(--accent)]" />
                )}
                <span>{t.stats.theme}</span>
              </div>
              <div className="flex items-center p-1 rounded-xl bg-[var(--bg-surface-tonal)]">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ ...settings, theme: 'dark' })}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-medium transition-colors ${
                    settings.theme === 'dark'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {t.stats.themeDark}
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ ...settings, theme: 'light' })}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-medium transition-colors ${
                    settings.theme === 'light'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {t.stats.themeLight}
                </button>
              </div>
            </div>

            {/* Material You Tonal Seed */}
            <div className="space-y-2.5">
              <div className="text-sm text-[var(--text-secondary)]">{t.stats.accentColor}</div>
              <div className="grid grid-cols-4 gap-2">
                {ACCENT_SEEDS.map((seed) => {
                  const selected = settings.accentSeed === seed.id;
                  return (
                    <button
                      key={seed.id}
                      type="button"
                      onClick={() => onUpdateSettings({ ...settings, accentSeed: seed.id })}
                      className={`min-h-[44px] px-2 rounded-xl border flex items-center justify-center gap-2 text-xs font-medium transition-colors ${
                        selected
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <span
                        className="w-3.5 h-3.5 rounded-full shrink-0"
                        style={{ backgroundColor: seed.color }}
                      />
                      <span>{settings.language === 'fa' ? seed.fa : seed.en}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* RTK Token Compression Toggle */}
            <label className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--border-hairline)] cursor-pointer">
              <span className="text-sm text-[var(--text-secondary)]">{t.stats.rtkToggle}</span>
              <input
                type="checkbox"
                checked={settings.rtkCompression}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, rtkCompression: e.target.checked })
                }
                className="w-5 h-5 accent-[var(--accent)] rounded"
              />
            </label>

            {/* PWA Install Action */}
            <div className="pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm text-[var(--text-secondary)]">{t.stats.installPwa}</span>
              <PWAInstallButton language={settings.language} />
            </div>
          </section>

          {/* ABOUT & CREATOR SECTION (Mohsen Niksirat, GitHub & Telegram) */}
          <section className="lg:col-span-6 rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 sm:p-6 flex flex-col justify-between gap-5">
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                  <UserCheck className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[var(--text-primary)]">
                    {t.stats.aboutTitle}
                  </h3>
                  <div className="text-xs text-[var(--text-muted)]">
                    {t.stats.creatorName} · {t.stats.creatorRole}
                  </div>
                </div>
              </div>

              <p className="text-sm leading-7 text-[var(--text-secondary)]">
                {t.stats.aboutBody}
              </p>

              {/* Direct Creator Links: GitHub & Telegram */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <a
                  href="https://github.com/mohsen-niksirat"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] hover:border-[var(--accent)] transition-colors group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Github className="w-5 h-5 text-[var(--text-primary)] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[var(--text-primary)]">
                        {t.stats.githubLabel}
                      </div>
                      <div className="text-[11px] font-mono text-[var(--text-muted)] truncate" dir="ltr">
                        {t.stats.githubHandle}
                      </div>
                    </div>
                  </div>
                  <ExternalLink className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--accent)] shrink-0" />
                </a>

                <a
                  href="https://t.me/MyLeitner"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] hover:border-[var(--accent)] transition-colors group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Send className="w-5 h-5 text-[var(--accent)] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[var(--text-primary)]">
                        {t.stats.telegramLabel}
                      </div>
                      <div className="text-[11px] font-mono text-[var(--text-muted)] truncate" dir="ltr">
                        {t.stats.telegramHandle}
                      </div>
                    </div>
                  </div>
                  <ExternalLink className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--accent)] shrink-0" />
                </a>
              </div>
            </div>

            {/* Ecosystem Repositories */}
            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2">
              <div className="text-xs font-semibold text-[var(--text-muted)]">
                {t.stats.relatedProjects}
              </div>
              <div className="divide-y divide-[var(--border-hairline)]">
                {ECOSYSTEM_REPOS.map((repo) => (
                  <a
                    key={repo.name}
                    href={repo.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-2 flex items-center justify-between gap-3 text-xs hover:text-[var(--accent)] transition-colors"
                  >
                    <span className="font-mono font-medium text-[var(--text-primary)]" dir="ltr">
                      {repo.name}
                    </span>
                    <span className="text-[var(--text-muted)] truncate">
                      {settings.language === 'fa' ? repo.descFa : repo.descEn}
                    </span>
                  </a>
                ))}
              </div>
            </div>
          </section>
        </div>

        {/* Provider Performance & Recent Routing Logs */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              {t.stats.providerBreakdown}
            </h3>
            {summary.providers.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">{t.stats.noLogs}</p>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)]">
                {summary.providers.map((p) => {
                  const rate = Math.round((p.successes / p.requests) * 100);
                  const avg = Math.round(p.totalMs / p.requests);
                  return (
                    <div key={p.name} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="font-medium text-[var(--text-primary)] truncate">{p.name}</div>
                      <div className="text-[var(--text-muted)] tabular-nums shrink-0">
                        {p.requests} req · {rate}% · {avg} ms · {p.tokens.toLocaleString()} tok
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="lg:col-span-7 rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              {t.stats.recentLogs}
            </h3>
            {usageLogs.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">{t.stats.noLogs}</p>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)] max-h-72 overflow-y-auto">
                {usageLogs.slice(0, 25).map((log) => (
                  <div
                    key={log.id}
                    className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-[var(--text-primary)]">
                        {log.providerName}
                      </span>
                      <span className="text-[var(--text-muted)] font-mono ms-1.5" dir="ltr">
                        {log.model}
                      </span>
                    </div>
                    <div className="text-[var(--text-muted)] tabular-nums">
                      <span className={log.success ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}>
                        {log.success ? t.common.success : t.common.failed}
                      </span>
                      {' · '}
                      {log.latencyMs} ms
                      {' · '}
                      {log.totalTokens} {t.common.tokens}
                      {log.fallbackTriggered ? ' · Fallback' : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
