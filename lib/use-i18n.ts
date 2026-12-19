import { useCallback, useEffect, useSyncExternalStore } from 'react';
import {
  getI18nSnapshot,
  i18n,
  initI18n,
  setUILocale,
  subscribeI18n,
  type UILocaleSetting,
} from '@/lib/i18n';

export function useI18n() {
  const snapshot = useSyncExternalStore(
    subscribeI18n,
    getI18nSnapshot,
    getI18nSnapshot,
  );

  useEffect(() => {
    void initI18n();
  }, []);

  const setLocale = useCallback((next: UILocaleSetting) => {
    void setUILocale(next);
  }, []);

  return {
    t: i18n.t,
    localeSetting: snapshot.setting,
    resolvedLocale: snapshot.resolvedLocale,
    localeVersion: snapshot.version,
    setLocale,
  };
}
