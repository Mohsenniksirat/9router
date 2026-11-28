import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { getCopy } from '../i18n';
import { useBackOverlay } from '../lib/backNavigation';
import type { AppLanguage } from '../types';

interface PWAInstallButtonProps {
  language: AppLanguage;
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  language,
  compact = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const t = getCopy(language);

  useBackOverlay(showIOSGuide, () => setShowIOSGuide(false), 'pwa-ios-guide');

  if (isInstalled) {
    if (compact) return null;
    return (
      <div className="text-xs text-[var(--text-muted)]">
        {t.stats.installedPwa}
      </div>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] font-medium transition-opacity hover:opacity-90 active:scale-[0.98] whitespace-nowrap shrink-0 ${
          compact ? 'px-3 min-h-[40px] text-xs' : 'px-4 min-h-[44px] text-sm w-full sm:w-auto'
        }`}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>{t.common.installBtn}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-tonal)] text-[var(--text-primary)] font-medium hover:bg-[var(--bg-surface-elevated)] transition-colors whitespace-nowrap shrink-0 ${
            compact ? 'px-3 min-h-[40px] text-xs' : 'px-4 min-h-[44px] text-sm'
          }`}
        >
          <Smartphone className="w-4 h-4 shrink-0" />
          <span>{t.common.iosInstallBtn}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-sm p-4">
            <div className="w-full max-w-sm rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-6 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-[var(--text-primary)]">
                  {t.common.iosGuideTitle}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="space-y-2 text-sm text-[var(--text-secondary)] leading-6">
                <p>{t.common.iosGuideStep1}</p>
                <p>{t.common.iosGuideStep2}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-[44px] rounded-xl bg-[var(--accent)] text-[var(--accent-on)] text-sm font-medium"
              >
                {t.common.close}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
