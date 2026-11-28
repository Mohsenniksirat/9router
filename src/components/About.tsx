import React from 'react';
import { ExternalLink, Github, Send, UserCheck, X } from 'lucide-react';
import { getCopy } from '../i18n';
import type { AppLanguage } from '../types';

export interface AboutProps {
  language: AppLanguage;
  variant?: 'section' | 'modal';
  onClose?: () => void;
}

const ECOSYSTEM_REPOS = [
  {
    name: 'mohsen-niksirat/9router',
    url: 'https://github.com/mohsen-niksirat/9router',
    descFa: 'صفحه وب و کلاینت مرورگر روتر کلیدها',
    descEn: 'Browser web client for multi-provider keys',
  },
  {
    name: 'mohsen-niksirat/9router-cf-bot',
    url: 'https://github.com/mohsen-niksirat/9router-cf-bot',
    descFa: 'ربات سرورلس روی Cloudflare Workers',
    descEn: 'Serverless Cloudflare Workers bot',
  },
  {
    name: 'mohsen-niksirat/9router_TG_Bot',
    url: 'https://github.com/mohsen-niksirat/9router_TG_Bot',
    descFa: 'ربات و مینی‌اپ تلگرام',
    descEn: 'Telegram Bot & Mini App client',
  },
];

export const About: React.FC<AboutProps> = ({
  language,
  variant = 'section',
  onClose,
}) => {
  const t = getCopy(language);

  const cardContent = (
    <div className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 sm:p-6 flex flex-col justify-between gap-5 h-full">
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
              <UserCheck className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-[var(--text-primary)]">
                {t.stats.aboutTitle}
              </h3>
              <div className="text-xs text-[var(--text-muted)]">
                {t.stats.creatorName} · {t.stats.creatorRole}
              </div>
            </div>
          </div>

          {variant === 'modal' && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t.common.close}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-tonal)] shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          )}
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
                <div
                  className="text-[11px] font-mono text-[var(--text-muted)] truncate"
                  dir="ltr"
                >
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
                <div
                  className="text-[11px] font-mono text-[var(--text-muted)] truncate"
                  dir="ltr"
                >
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
              <span
                className="font-mono font-medium text-[var(--text-primary)]"
                dir="ltr"
              >
                {repo.name}
              </span>
              <span className="text-[var(--text-muted)] truncate">
                {language === 'fa' ? repo.descFa : repo.descEn}
              </span>
            </a>
          ))}
        </div>
      </div>

      {variant === 'modal' && onClose && (
        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[44px] rounded-xl bg-[var(--bg-surface-tonal)] text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-elevated)] transition-colors"
        >
          {t.common.close}
        </button>
      )}
    </div>
  );

  if (variant === 'modal') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.stats.aboutTitle}
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-sm p-3 sm:p-4"
        onClick={(e) => {
          if (e.target === e.currentTarget && onClose) onClose();
        }}
      >
        <div className="w-full max-w-lg max-h-[88vh] overflow-y-auto shadow-2xl rounded-3xl">
          {cardContent}
        </div>
      </div>
    );
  }

  return cardContent;
};
