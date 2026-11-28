import React from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  componentStack: string | null;
  showDetails: boolean;
  confirmReset: boolean;
  copied: boolean;
}

function detectLanguage(): 'fa' | 'en' {
  try {
    if (typeof document !== 'undefined' && document.documentElement.lang === 'en') {
      return 'en';
    }
    const raw = localStorage.getItem('9router_settings_v1');
    if (raw) {
      const parsed = JSON.parse(raw) as { language?: string };
      if (parsed.language === 'en') return 'en';
      if (parsed.language === 'fa') return 'fa';
    }
  } catch {
    // Fallback to Persian default
  }
  return 'fa';
}

function clearAllAppState(): void {
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('9router')) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage errors
  }

  try {
    sessionStorage.clear();
  } catch {
    // Ignore sessionStorage errors
  }
}

export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      componentStack: null,
      showDetails: false,
      confirmReset: false,
      copied: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return {
      hasError: true,
      error,
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    this.setState({
      error,
      componentStack: info.componentStack || null,
    });
  }

  private handleRetry = (): void => {
    this.setState({
      hasError: false,
      error: null,
      componentStack: null,
      showDetails: false,
      confirmReset: false,
      copied: false,
    });
  };

  private handleReload = (): void => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  private handleConfirmReset = (): void => {
    clearAllAppState();
    this.handleReload();
  };

  private handleCopyDetails = async (): Promise<void> => {
    const { error, componentStack } = this.state;
    const text = [
      error?.name ? `${error.name}: ${error.message}` : error?.message || 'Unknown error',
      error?.stack || '',
      componentStack ? `Component Stack:${componentStack}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        this.setState({ copied: true });
        setTimeout(() => this.setState({ copied: false }), 2000);
      }
    } catch {
      // Clipboard unavailable
    }
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const lang = detectLanguage();
    const isFa = lang === 'fa';
    const { error, componentStack, showDetails, confirmReset, copied } = this.state;

    const copy = isFa
      ? {
          title: 'خطای غیرمنتظره در نمایش برنامه',
          subtitle:
            'بخشی از رابط کاربری با خطا متوقف شد. فایل‌های فضای کاری شما دست‌نخورده باقی مانده‌اند. می‌توانید دوباره تلاش کنید، صفحه را بارگذاری مجدد کنید یا در صورت تکرار، وضعیت برنامه را بازنشانی نمایید.',
          tryAgain: 'تلاش مجدد',
          reload: 'بارگذاری مجدد برنامه',
          resetBtn: 'بازنشانی وضعیت برنامه',
          resetWarnTitle: 'آیا مطمئن هستید؟',
          resetWarnBody:
            'بازنشانی وضعیت، نشست‌های چت، تنظیمات و ارائه‌دهندگان ذخیره‌شده در مرورگر (کلیدهای localStorage) را پاک می‌کند و برنامه را از نو بارگذاری می‌کند.',
          confirmResetBtn: 'بله، وضعیت را بازنشانی کن',
          cancelBtn: 'انصراف',
          showDetails: 'نمایش جزئیات فنی خطا',
          hideDetails: 'پنهان کردن جزئیات خطا',
          copyDetails: 'کپی خطا',
          copied: 'کپی شد',
        }
      : {
          title: 'Something went wrong',
          subtitle:
            'A rendering error interrupted the interface. Your workspace files remain untouched. Try recovering, reloading the app, or resetting saved app state if the crash persists.',
          tryAgain: 'Try again',
          reload: 'Reload app',
          resetBtn: 'Reset app state',
          resetWarnTitle: 'Reset local app state?',
          resetWarnBody:
            'This clears saved chat sessions, settings, and provider configs from localStorage and reloads the app cleanly.',
          confirmResetBtn: 'Yes, reset state',
          cancelBtn: 'Cancel',
          showDetails: 'Show technical error details',
          hideDetails: 'Hide error details',
          copyDetails: 'Copy error',
          copied: 'Copied',
        };

    return (
      <div
        dir={isFa ? 'rtl' : 'ltr'}
        className="min-h-dvh w-screen flex items-center justify-center p-4 sm:p-6 bg-[var(--bg-canvas,#0e1312)] text-[var(--text-primary,#f3f6f5)]"
      >
        <div
          role="alert"
          className="w-full max-w-lg rounded-3xl bg-[var(--bg-surface,#151c1a)] border border-[var(--border-hairline,rgba(255,255,255,0.1))] p-6 sm:p-7 space-y-5 shadow-2xl"
        >
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-red-500/15 text-red-500 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <h1 className="text-base sm:text-lg font-bold text-[var(--text-primary,#f3f6f5)]">
                {copy.title}
              </h1>
              <p className="text-xs sm:text-sm leading-6 text-[var(--text-secondary,#b6c2bf)]">
                {copy.subtitle}
              </p>
            </div>
          </div>

          {error?.message && (
            <div
              dir="ltr"
              className="rounded-2xl bg-red-500/10 border border-red-500/25 px-3.5 py-2.5 text-xs font-mono text-red-500 dark:text-red-400 break-words"
            >
              {error.message}
            </div>
          )}

          {/* Primary recovery buttons */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-xl bg-[var(--accent,#0f766e)] text-[var(--accent-on,#ffffff)] text-xs sm:text-sm font-semibold hover:opacity-90 transition-opacity"
            >
              <RefreshCw className="w-4 h-4 shrink-0" />
              <span>{copy.tryAgain}</span>
            </button>

            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-xl bg-[var(--bg-surface-tonal,rgba(255,255,255,0.08))] text-[var(--text-primary,#f3f6f5)] text-xs sm:text-sm font-medium hover:opacity-90 transition-opacity"
            >
              <span>{copy.reload}</span>
            </button>

            {!confirmReset && (
              <button
                type="button"
                onClick={() => this.setState({ confirmReset: true })}
                className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3.5 rounded-xl border border-red-500/35 text-red-500 dark:text-red-400 text-xs font-medium hover:bg-red-500/10 transition-colors ms-auto"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>{copy.resetBtn}</span>
              </button>
            )}
          </div>

          {/* Two-step reset confirmation (avoids accidental loss of keys/settings) */}
          {confirmReset && (
            <div className="rounded-2xl bg-red-500/10 border border-red-500/30 p-4 space-y-3">
              <div className="space-y-1">
                <div className="text-xs font-semibold text-red-500 dark:text-red-400">
                  {copy.resetWarnTitle}
                </div>
                <p className="text-xs leading-5 text-[var(--text-secondary,#b6c2bf)]">
                  {copy.resetWarnBody}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => this.setState({ confirmReset: false })}
                  className="min-h-[36px] px-3 rounded-xl text-xs font-medium text-[var(--text-secondary,#b6c2bf)] hover:bg-black/10"
                >
                  {copy.cancelBtn}
                </button>
                <button
                  type="button"
                  onClick={this.handleConfirmReset}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{copy.confirmResetBtn}</span>
                </button>
              </div>
            </div>
          )}

          {/* Collapsible technical details */}
          <div className="pt-2 border-t border-[var(--border-hairline,rgba(255,255,255,0.1))] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => this.setState((s) => ({ showDetails: !s.showDetails }))}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted,#8a9894)] hover:text-[var(--text-primary,#f3f6f5)]"
              >
                {showDetails ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
                <span>{showDetails ? copy.hideDetails : copy.showDetails}</span>
              </button>

              {showDetails && (
                <button
                  type="button"
                  onClick={() => void this.handleCopyDetails()}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent,#0f766e)] hover:underline"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? copy.copied : copy.copyDetails}</span>
                </button>
              )}
            </div>

            {showDetails && (
              <pre
                dir="ltr"
                className="max-h-48 overflow-auto rounded-2xl bg-[var(--bg-canvas,#0e1312)] border border-[var(--border-hairline,rgba(255,255,255,0.1))] p-3 text-[11px] font-mono text-[var(--text-muted,#8a9894)] whitespace-pre-wrap break-words"
              >
                {[error?.stack, componentStack].filter(Boolean).join('\n\n') ||
                  error?.message ||
                  'No stack trace available.'}
              </pre>
            )}
          </div>
        </div>
      </div>
    );
  }
}
