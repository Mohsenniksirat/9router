import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { getCopy } from '../i18n';
import type { AppLanguage } from '../types';

export const OfflineIndicator: React.FC<{ language: AppLanguage }> = ({ language }) => {
  const isOnline = useOnlineStatus();
  const t = getCopy(language);

  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 lg:bottom-5 inset-x-4 sm:inset-x-auto sm:start-5 z-50 flex items-center gap-2.5 rounded-2xl bg-amber-600 text-white px-4 py-2.5 text-xs font-medium shadow-lg">
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>{t.common.offlineBanner}</span>
    </div>
  );
};
