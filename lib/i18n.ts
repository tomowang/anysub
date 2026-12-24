import { i18n as nativeI18n } from '#i18n';
import { getUILocale, type ExtensionMessage } from '@/lib/messages';

export const UI_LOCALE_STORAGE_KEY = 'uiLocale';

export type ManualLocale =
  | 'en'
  | 'zh_CN'
  | 'zh_TW'
  | 'ja'
  | 'ko'
  | 'es'
  | 'fr'
  | 'de';

export type UILocaleSetting = 'auto' | ManualLocale;

export const MANUAL_LOCALE_OPTIONS: Array<{
  value: ManualLocale;
  label: string;
}> = [
  { value: 'en', label: 'English' },
  { value: 'zh_CN', label: '简体中文' },
  { value: 'zh_TW', label: '繁體中文' },
  { value: 'ja', label: '日本語' },
  { value: 'ko', label: '한국어' },
  { value: 'es', label: 'Español' },
  { value: 'fr', label: 'Français' },
  { value: 'de', label: 'Deutsch' },
];

const VALID_MANUAL_LOCALES = new Set<ManualLocale>(
  MANUAL_LOCALE_OPTIONS.map((opt) => opt.value),
);

export type ChromeMessagesBundle = Record<string, { message: string }>;

export interface I18nSnapshot {
  setting: UILocaleSetting;
  resolvedLocale: string;
  version: number;
}

export type TypedTFunction = typeof nativeI18n.t;

const bundleCache = new Map<ManualLocale, ChromeMessagesBundle>();
const listeners = new Set<() => void>();

let currentSetting: UILocaleSetting = 'auto';
let activeBundle: ChromeMessagesBundle | null = null;
let fallbackEnBundle: ChromeMessagesBundle | null = null;
let version = 0;
let loadSeq = 0;
let initPromise: Promise<void> | null = null;
let storageListenerAttached = false;

let currentSnapshot: I18nSnapshot = {
  setting: 'auto',
  resolvedLocale: 'en',
  version: 0,
};

export function sanitizeUILocale(raw: unknown): UILocaleSetting {
  if (raw === 'auto') return 'auto';
  if (
    typeof raw === 'string' &&
    VALID_MANUAL_LOCALES.has(raw as ManualLocale)
  ) {
    return raw as ManualLocale;
  }
  return 'auto';
}

export function resolveEffectiveLocale(setting = currentSetting): string {
  if (setting !== 'auto') {
    return setting.replace(/_/g, '-');
  }
  return getUILocale();
}

function hasNativeI18n(): boolean {
  try {
    return typeof browser?.i18n?.getMessage === 'function';
  } catch {
    return false;
  }
}

function hasStorageLocal(): boolean {
  try {
    return typeof browser?.storage?.local?.get === 'function';
  } catch {
    return false;
  }
}

function resolveBundleLocale(locale: string): ManualLocale {
  const normalized = locale.trim().toLowerCase().replace(/_/g, '-');
  if (!normalized) return 'en';
  if (normalized === 'zh' || normalized.startsWith('zh-')) {
    if (
      normalized.includes('hant') ||
      normalized.includes('-tw') ||
      normalized.includes('-hk') ||
      normalized.includes('-mo')
    ) {
      return 'zh_TW';
    }
    return 'zh_CN';
  }
  const base = normalized.split('-')[0] ?? '';
  if (VALID_MANUAL_LOCALES.has(base as ManualLocale)) {
    return base as ManualLocale;
  }
  return 'en';
}

function isExtensionOrigin(): boolean {
  try {
    return (
      typeof location !== 'undefined' &&
      location.protocol.endsWith('-extension:')
    );
  } catch {
    return false;
  }
}

export async function loadExtensionLocaleBundle(
  locale: ManualLocale,
): Promise<ChromeMessagesBundle | null> {
  const cached = bundleCache.get(locale);
  if (cached) return cached;

  try {
    const url = new URL(
      `/_locales/${locale}/messages.json`,
      browser.runtime.getURL('/'),
    ).href;
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = (await res.json()) as ChromeMessagesBundle;
    if (!json || typeof json !== 'object') return null;
    bundleCache.set(locale, json);
    return json;
  } catch {
    return null;
  }
}

async function loadLocaleBundle(
  locale: ManualLocale,
): Promise<ChromeMessagesBundle | null> {
  const cached = bundleCache.get(locale);
  if (cached) return cached;

  if (isExtensionOrigin()) {
    return loadExtensionLocaleBundle(locale);
  }

  try {
    const msg: ExtensionMessage = {
      target: 'background',
      type: 'GET_I18N_BUNDLE',
      locale,
    };
    const res = (await browser.runtime.sendMessage(msg)) as
      | { messages?: ChromeMessagesBundle | null }
      | undefined;
    if (res?.messages && typeof res.messages === 'object') {
      bundleCache.set(locale, res.messages);
      return res.messages;
    }
  } catch {
    // Ignore errors when background is unavailable
  }
  return null;
}

function updateSnapshotAndNotify() {
  version += 1;
  currentSnapshot = {
    setting: currentSetting,
    resolvedLocale: resolveEffectiveLocale(currentSetting),
    version,
  };
  for (const listener of listeners) {
    listener();
  }
}

async function applyLocaleSetting(next: UILocaleSetting): Promise<void> {
  const seq = ++loadSeq;

  if (next === 'auto' && hasNativeI18n()) {
    currentSetting = 'auto';
    activeBundle = null;
    updateSnapshotAndNotify();
    return;
  }

  const targetBundleLocale: ManualLocale =
    next === 'auto' ? resolveBundleLocale(getUILocale()) : next;

  const [bundle, enBundle] = await Promise.all([
    loadLocaleBundle(targetBundleLocale),
    targetBundleLocale === 'en' ? Promise.resolve(null) : loadLocaleBundle('en'),
  ]);
  if (seq !== loadSeq) return;

  currentSetting = next;
  activeBundle = bundle;
  if (targetBundleLocale === 'en') {
    fallbackEnBundle = bundle;
  } else if (enBundle) {
    fallbackEnBundle = enBundle;
  }
  updateSnapshotAndNotify();
}

function attachStorageListener() {
  if (storageListenerAttached) return;
  storageListenerAttached = true;

  try {
    browser.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      const change = changes[UI_LOCALE_STORAGE_KEY];
      if (!change) return;
      const next = sanitizeUILocale(change.newValue);
      if (next === currentSetting && (next === 'auto' || activeBundle)) {
        return;
      }
      void applyLocaleSetting(next);
    });
  } catch {
    // Ignore if storage API is unavailable
  }
}

export function initI18n(): Promise<void> {
  if (initPromise) return initPromise;

  attachStorageListener();

  initPromise = (async () => {
    if (hasStorageLocal()) {
      try {
        const res = await browser.storage.local.get(UI_LOCALE_STORAGE_KEY);
        const setting = sanitizeUILocale(res[UI_LOCALE_STORAGE_KEY]);
        await applyLocaleSetting(setting);
        return;
      } catch {
        await applyLocaleSetting('auto');
        return;
      }
    }

    // Offscreen documents do not have access to browser.storage; ask background
    // for the saved locale setting so status strings match the user's choice.
    try {
      const msg: ExtensionMessage = {
        target: 'background',
        type: 'GET_UI_LOCALE',
      };
      const res = (await browser.runtime.sendMessage(msg)) as
        | { locale?: unknown }
        | undefined;
      await applyLocaleSetting(sanitizeUILocale(res?.locale));
    } catch {
      await applyLocaleSetting('auto');
    }
  })();

  return initPromise;
}

export async function syncUILocale(next: UILocaleSetting): Promise<void> {
  const sanitized = sanitizeUILocale(next);
  await applyLocaleSetting(sanitized);
}

export async function setUILocale(next: UILocaleSetting): Promise<void> {
  const sanitized = sanitizeUILocale(next);
  await applyLocaleSetting(sanitized);
  if (hasStorageLocal()) {
    await browser.storage.local
      .set({ [UI_LOCALE_STORAGE_KEY]: sanitized })
      .catch(() => {});
  }
}

export function getUILocaleSetting(): UILocaleSetting {
  return currentSetting;
}

export function getI18nSnapshot(): I18nSnapshot {
  if (currentSnapshot.version === 0) {
    const resolved = resolveEffectiveLocale(currentSetting);
    if (currentSnapshot.resolvedLocale !== resolved) {
      currentSnapshot = {
        setting: currentSetting,
        resolvedLocale: resolved,
        version: 0,
      };
    }
  }
  return currentSnapshot;
}

export function subscribeI18n(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function formatChromeMessage(
  rawMessage: string,
  count: number | undefined,
  substitutions: string[] | undefined,
): string {
  const effectiveSubs =
    count !== undefined && substitutions === undefined
      ? [String(count)]
      : substitutions;

  let message = rawMessage;
  if (effectiveSubs && effectiveSubs.length > 0) {
    message = message.replace(/\$(\$|[1-9])/g, (_match, token: string) => {
      if (token === '$') return '$';
      const idx = Number(token) - 1;
      return effectiveSubs[idx] ?? '';
    });
  } else {
    message = message.replace(/\$\$/g, '$');
  }

  if (count !== undefined) {
    const plural = message.split(' | ');
    if (plural.length === 2) {
      return plural[count === 1 ? 0 : 1] ?? message;
    }
    if (plural.length === 3) {
      return plural[count === 0 || count === 1 ? count : 2] ?? message;
    }
    return plural[0] ?? message;
  }

  return message;
}

const runtimeT = ((key: string, ...args: unknown[]): string => {
  const nativeAvailable = hasNativeI18n();

  if (currentSetting === 'auto' && nativeAvailable && !activeBundle) {
    return (nativeI18n.t as (k: string, ...a: unknown[]) => string)(
      key,
      ...args,
    );
  }

  const chromeKey = key.replaceAll('.', '_');
  const rawMessage =
    activeBundle?.[chromeKey]?.message ?? fallbackEnBundle?.[chromeKey]?.message;

  if (!rawMessage) {
    if (nativeAvailable) {
      return (nativeI18n.t as (k: string, ...a: unknown[]) => string)(
        key,
        ...args,
      );
    }
    return key;
  }

  let count: number | undefined;
  let substitutions: string[] | undefined;

  for (const arg of args) {
    if (typeof arg === 'number') {
      count = arg;
    } else if (Array.isArray(arg)) {
      substitutions = arg.map((item) => String(item));
    }
  }

  return formatChromeMessage(rawMessage, count, substitutions);
}) as TypedTFunction;

export const i18n = {
  t: runtimeT,
};
