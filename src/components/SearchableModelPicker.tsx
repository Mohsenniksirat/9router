import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, Clock, Search, Star, X } from 'lucide-react';
import { getCopy } from '../i18n';
import {
  buildModelPickerGroups,
  createModelOption,
  isModelFavorite,
  loadModelFavorites,
  loadRecentModels,
  MODEL_PREFS_EVENT,
  saveModelFavorites,
  toggleFavoriteModel,
  type ModelFavoritesMap,
  type ModelOption,
  type RecentModelEntry,
} from '../lib/modelPickerState';
import { useBackOverlay } from '../lib/backNavigation';
import type { AppLanguage, ProviderConfig } from '../types';

export interface SearchableModelPickerListProps {
  language: AppLanguage;
  providers: ProviderConfig[];
  selectedProviderId?: string;
  selectedModelId?: string;
  onSelect: (providerId: string, modelId: string) => void;
  showProviderGroupHeaders?: boolean;
  maxHeightClass?: string;
  autoFocusSearch?: boolean;
}

export const SearchableModelPickerList: React.FC<SearchableModelPickerListProps> = ({
  language,
  providers,
  selectedProviderId,
  selectedModelId,
  onSelect,
  showProviderGroupHeaders = providers.length > 1,
  maxHeightClass = 'max-h-[58vh]',
  autoFocusSearch = false,
}) => {
  const t = getCopy(language);
  const [query, setQuery] = useState('');
  const [favorites, setFavorites] = useState<ModelFavoritesMap>(() => loadModelFavorites());
  const [recents, setRecents] = useState<RecentModelEntry[]>(() => loadRecentModels());

  useEffect(() => {
    const sync = () => {
      setFavorites(loadModelFavorites());
      setRecents(loadRecentModels());
    };
    window.addEventListener(MODEL_PREFS_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(MODEL_PREFS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const options = useMemo<ModelOption[]>(() => {
    const list: ModelOption[] = [];
    for (const prov of providers) {
      const uniqueModels = Array.from(new Set(prov.models));
      for (const m of uniqueModels) {
        list.push(createModelOption(prov.id, m, prov.name));
      }
    }
    return list;
  }, [providers]);

  const groups = useMemo(
    () => buildModelPickerGroups(options, favorites, recents, query),
    [options, favorites, recents, query]
  );

  const groupedAllByProvider = useMemo(() => {
    if (!showProviderGroupHeaders) return null;
    const map = new Map<string, { providerName: string; items: ModelOption[] }>();
    for (const item of groups.all) {
      const existing = map.get(item.providerId) ?? {
        providerName: item.providerName || item.providerId,
        items: [],
      };
      existing.items.push(item);
      map.set(item.providerId, existing);
    }
    const q = query.trim().toLowerCase();
    for (const prov of providers) {
      if (prov.models.length === 0 && !map.has(prov.id)) {
        if (!q || prov.name.toLowerCase().includes(q)) {
          map.set(prov.id, { providerName: prov.name, items: [] });
        }
      }
    }
    return Array.from(map.entries());
  }, [groups.all, providers, query, showProviderGroupHeaders]);

  const handleToggleFavorite = (
    e: React.MouseEvent,
    providerId: string,
    modelId: string
  ) => {
    e.stopPropagation();
    const next = toggleFavoriteModel(favorites, providerId, modelId);
    setFavorites(next);
    saveModelFavorites(next);
  };

  const renderModelRow = (item: ModelOption, keyPrefix: string, showProviderName = false) => {
    const isSelected =
      selectedProviderId === item.providerId && selectedModelId === item.id;
    const starred = isModelFavorite(favorites, item.providerId, item.id);

    return (
      <div
        key={`${keyPrefix}:${item.providerId}:${item.id}`}
        onClick={() => onSelect(item.providerId, item.id)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(item.providerId, item.id);
          }
        }}
        className={`w-full min-h-[46px] px-3 py-2 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition-colors ${
          isSelected
            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
            : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-tonal)]'
        }`}
      >
        <div className="min-w-0 flex-1 text-start">
          <div className="flex items-center gap-1.5 min-w-0">
            {isSelected && <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />}
            <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
              {item.displayName}
            </span>
          </div>
          <div className="text-[11px] font-mono text-[var(--text-muted)] truncate" dir="ltr">
            {item.id}
            {showProviderName && item.providerName ? ` · ${item.providerName}` : ''}
          </div>
        </div>

        <button
          type="button"
          onClick={(e) => handleToggleFavorite(e, item.providerId, item.id)}
          aria-label={starred ? t.router.unstarModel : t.router.starModel}
          title={starred ? t.router.unstarModel : t.router.starModel}
          className={`min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl shrink-0 transition-colors ${
            starred
              ? 'text-amber-500 hover:bg-amber-500/10'
              : 'text-[var(--text-muted)] hover:text-amber-500 hover:bg-[var(--bg-surface)]'
          }`}
        >
          <Star className={`w-4 h-4 ${starred ? 'fill-current' : ''}`} />
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {/* Search Bar + Result Count */}
      <div className="space-y-1.5">
        <div className="relative">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
          <input
            type="search"
            autoFocus={autoFocusSearch}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.router.searchModelsPlaceholder}
            aria-label={t.router.searchModelsPlaceholder}
            className="w-full min-h-[42px] ps-9 pe-9 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={t.common.close}
              className="absolute top-1/2 -translate-y-1/2 end-1.5 min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] tabular-nums px-0.5">
          <span>
            {groups.totalMatches} / {groups.totalCount} {t.router.modelsFound}
          </span>
          {query.trim() && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-[var(--accent)] hover:underline font-medium"
            >
              {t.files.clearSelection}
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Groups: Favourites -> Recent -> Full Fetched List */}
      <div className={`${maxHeightClass} overflow-y-auto space-y-4 pe-0.5`}>
        {groups.totalCount === 0 && (!groupedAllByProvider || groupedAllByProvider.length === 0) ? (
          <div className="py-8 px-3 text-center space-y-1.5">
            <div className="text-xs font-semibold text-[var(--text-secondary)]">
              {t.router.noModelsYet}
            </div>
            <p className="text-xs text-[var(--text-muted)] leading-5">
              {t.router.noModelsYetDesc}
            </p>
          </div>
        ) : groups.totalMatches === 0 &&
          (!groupedAllByProvider || groupedAllByProvider.length === 0) ? (
          <div className="py-8 text-center text-xs text-[var(--text-muted)]">
            {t.router.noModelsMatch}
          </div>
        ) : (
          <>
            {groups.favorites.length > 0 && (
              <section className="space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400 px-1">
                  <Star className="w-3.5 h-3.5 fill-current" />
                  <span>{t.router.favoritesGroup}</span>
                  <span className="tabular-nums opacity-75">({groups.favorites.length})</span>
                </div>
                <div className="space-y-1.5">
                  {groups.favorites.map((item) =>
                    renderModelRow(item, 'fav', showProviderGroupHeaders)
                  )}
                </div>
              </section>
            )}

            {groups.recent.length > 0 && (
              <section className="space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-secondary)] px-1">
                  <Clock className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span>{t.router.recentGroup}</span>
                  <span className="tabular-nums opacity-75">({groups.recent.length})</span>
                </div>
                <div className="space-y-1.5">
                  {groups.recent.map((item) =>
                    renderModelRow(item, 'rec', showProviderGroupHeaders)
                  )}
                </div>
              </section>
            )}

            <section className="space-y-2">
              <div className="text-[11px] font-semibold text-[var(--text-muted)] px-1">
                {t.router.allModelsGroup} ({groups.all.length})
              </div>

              {groupedAllByProvider ? (
                <div className="space-y-3">
                  {groupedAllByProvider.map(([pid, group]) => (
                    <div key={pid} className="space-y-1.5">
                      <div className="text-xs font-semibold text-[var(--text-secondary)] px-1">
                        {group.providerName} · {group.items.length}
                      </div>
                      {group.items.length === 0 ? (
                        <div className="px-3 py-2.5 rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-muted)]">
                          {t.router.noModelsYet}
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {group.items.map((item) => renderModelRow(item, 'all', false))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {groups.all.map((item) => renderModelRow(item, 'all', false))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
};

interface SearchableModelPickerButtonProps {
  language: AppLanguage;
  provider: ProviderConfig;
  value: string;
  onChange: (modelId: string) => void;
  className?: string;
}

/**
 * Drop-in replacement for plain `<select>` model dropdowns in RouterView
 * (provider default model + combo tier model). Opens a searchable sheet with
 * Favourites, Recent (last 5), and full discovered model list.
 */
export const SearchableModelPickerButton: React.FC<SearchableModelPickerButtonProps> = ({
  language,
  provider,
  value,
  onChange,
  className = '',
}) => {
  const t = getCopy(language);
  const [open, setOpen] = useState(false);

  useBackOverlay(open, () => setOpen(false), 'model-picker');

  const hasModels = provider.models.length > 0;
  const buttonLabel = value || (hasModels ? t.router.pickModel : t.router.noModelsYet);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        dir={value ? 'ltr' : undefined}
        title={buttonLabel}
        className={`inline-flex items-center justify-between gap-2 min-h-[40px] px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs ${
          value ? 'font-mono text-[var(--text-primary)]' : 'text-[var(--text-muted)]'
        } hover:border-[var(--accent)] transition-colors ${className}`}
      >
        <span className="truncate">{buttonLabel}</span>
        <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${provider.name} · ${t.router.pickModel}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-sm p-3 sm:p-4"
        >
          <div className="w-full max-w-lg rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-[var(--text-primary)] truncate">
                  {provider.name}
                </h3>
                <p className="text-xs text-[var(--text-muted)]">
                  {t.router.pickModel} · {provider.models.length} {t.router.modelsFound}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t.common.close}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <SearchableModelPickerList
              language={language}
              providers={[provider]}
              selectedProviderId={provider.id}
              selectedModelId={value}
              showProviderGroupHeaders={false}
              autoFocusSearch
              onSelect={(_pid, modelId) => {
                onChange(modelId);
                setOpen(false);
              }}
            />
          </div>
        </div>
      )}
    </>
  );
};
