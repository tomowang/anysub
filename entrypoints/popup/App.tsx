import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MANUAL_LOCALE_OPTIONS,
  i18n,
  type UILocaleSetting,
} from '@/lib/i18n';
import { useI18n } from '@/lib/use-i18n';
import {
  DEFAULT_OVERLAY_SETTINGS,
  TOGGLE_CAPTURE_COMMAND,
  getLocalizedLanguages,
  isChineseScriptPair,
  toMultilingualModel,
  type CaptureConfig,
  type ExtensionMessage,
  type OverlaySettings,
  type StatusPayload,
  type SubtitleDisplayMode,
  type WhisperModelId,
  type WhisperQuantization,
} from '@/lib/messages';
import {
  deleteCachedWhisperModel,
  formatBytes,
  listCachedWhisperModels,
  type CachedWhisperModel,
} from '@/lib/models';
import './App.css';

type PopupTab = 'translate' | 'settings';

type ApiStatus =
  | 'checking'
  | 'missing'
  | 'same_lang'
  | 'local_convert'
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable';

export default function App() {
  const { localeSetting, resolvedLocale, localeVersion, setLocale } = useI18n();

  useEffect(() => {
    document.documentElement.lang = resolvedLocale;
    document.title = i18n.t('popup.pageTitle');
  }, [resolvedLocale, localeVersion]);

  const localizedLanguages = useMemo(
    () => getLocalizedLanguages(resolvedLocale),
    [resolvedLocale],
  );

  const englishModelOptions = useMemo<Array<{ id: WhisperModelId; label: string }>>(
    () => [
      { id: 'onnx-community/whisper-tiny.en', label: i18n.t('popup.models.tinyEn') },
      { id: 'onnx-community/whisper-base.en', label: i18n.t('popup.models.baseEn') },
      { id: 'onnx-community/whisper-small.en', label: i18n.t('popup.models.smallEn') },
    ],
    [localeVersion],
  );

  const multilingualModelOptions = useMemo<
    Array<{ id: WhisperModelId; label: string }>
  >(
    () => [
      { id: 'onnx-community/whisper-tiny', label: i18n.t('popup.models.tiny') },
      { id: 'onnx-community/whisper-base', label: i18n.t('popup.models.base') },
      { id: 'onnx-community/whisper-small', label: i18n.t('popup.models.small') },
    ],
    [localeVersion],
  );

  const quantizationOptions = useMemo<
    Array<{ value: WhisperQuantization; label: string; hint: string }>
  >(
    () => [
      {
        value: 'auto',
        label: i18n.t('popup.quantization.auto'),
        hint: i18n.t('popup.quantization.autoHint'),
      },
      {
        value: 'quantized',
        label: i18n.t('popup.quantization.compact'),
        hint: i18n.t('popup.quantization.compactHint'),
      },
      {
        value: 'fp32',
        label: i18n.t('popup.quantization.fp32'),
        hint: i18n.t('popup.quantization.fp32Hint'),
      },
    ],
    [localeVersion],
  );

  const displayModeOptions = useMemo<
    Array<{ mode: SubtitleDisplayMode; label: string }>
  >(
    () => [
      { mode: 'bilingual', label: i18n.t('common.displayMode.bilingual') },
      { mode: 'translated', label: i18n.t('common.displayMode.translated') },
      { mode: 'original', label: i18n.t('common.displayMode.original') },
    ],
    [localeVersion],
  );

  const stateLabels = useMemo<Record<StatusPayload['state'], string>>(
    () => ({
      idle: i18n.t('common.state.idle'),
      loading_models: i18n.t('common.state.loadingModels'),
      capturing: i18n.t('common.state.capturing'),
      error: i18n.t('common.state.error'),
    }),
    [localeVersion],
  );

  const [activeTab, setActiveTab] = useState<PopupTab>('translate');

  const [sourceLang, setSourceLang] = useState('en');
  const [targetLang, setTargetLang] = useState('zh');
  const [modelId, setModelId] = useState<WhisperModelId>('onnx-community/whisper-base');
  const [quantization, setQuantization] = useState<WhisperQuantization>('auto');

  const [status, setStatus] = useState<StatusPayload>(() => ({
    state: 'idle',
    tabId: null,
    config: {
      sourceLang: 'en',
      targetLang: 'zh',
      modelId: 'onnx-community/whisper-base',
      quantization: 'auto',
    },
    message: i18n.t('status.ready'),
  }));

  const [apiStatus, setApiStatus] = useState<ApiStatus>('checking');
  const [localError, setLocalError] = useState<string | null>(null);
  const [prewarmProgress, setPrewarmProgress] = useState<number | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [currentWindowId, setCurrentWindowId] = useState<number | null>(null);
  const startAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      startAbortRef.current?.abort();
    };
  }, []);

  // Settings tab state
  const [overlaySettings, setOverlaySettings] = useState<OverlaySettings>(
    DEFAULT_OVERLAY_SETTINGS,
  );
  const overlaySettingsRef = useRef<OverlaySettings>(DEFAULT_OVERLAY_SETTINGS);
  const [toggleShortcut, setToggleShortcut] = useState<string>('');
  const [whisperModels, setWhisperModels] = useState<CachedWhisperModel[]>([]);
  const [isLoadingSettings, setIsLoadingSettings] = useState(false);
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const updateOverlaySettings = useCallback((patch: Partial<OverlaySettings>) => {
    const next: OverlaySettings = { ...overlaySettingsRef.current, ...patch };
    overlaySettingsRef.current = next;
    setOverlaySettings(next);
    const msg: ExtensionMessage = {
      target: 'background',
      type: 'UPDATE_OVERLAY_SETTINGS',
      settings: next,
    };
    browser.runtime.sendMessage(msg).catch(() => {});
  }, []);

  const refreshModels = useCallback(async () => {
    setIsLoadingSettings(true);
    try {
      const cachedWhisper = await listCachedWhisperModels();
      setWhisperModels(cachedWhisper);
    } finally {
      setIsLoadingSettings(false);
    }
  }, []);

  const refreshShortcuts = useCallback(async () => {
    try {
      const commands = await browser.commands.getAll();
      const cmd = commands.find((c) => c.name === TOGGLE_CAPTURE_COMMAND);
      setToggleShortcut(cmd?.shortcut ?? '');
    } catch {
      setToggleShortcut('');
    }
  }, []);

  // Sync initial status from background and listen for updates
  useEffect(() => {
    const getStatusMsg: ExtensionMessage = {
      target: 'background',
      type: 'GET_STATUS',
    };
    browser.runtime
      .sendMessage(getStatusMsg)
      .then((res: StatusPayload | undefined) => {
        if (res) {
          setStatus(res);
          setSourceLang(res.config.sourceLang);
          setTargetLang(res.config.targetLang);
          setModelId(res.config.modelId);
          setQuantization(res.config.quantization ?? 'auto');
        }
      })
      .catch(() => {});

    const getSettingsMsg: ExtensionMessage = {
      target: 'background',
      type: 'GET_OVERLAY_SETTINGS',
    };
    browser.runtime
      .sendMessage(getSettingsMsg)
      .then((res: OverlaySettings | undefined) => {
        if (res) {
          overlaySettingsRef.current = res;
          setOverlaySettings(res);
        }
      })
      .catch(() => {});

    browser.tabs
      .query({ active: true, currentWindow: true })
      .then(([tab]) => {
        if (typeof tab?.windowId === 'number') {
          setCurrentWindowId(tab.windowId);
        }
      })
      .catch(() => {});

    const listener = (rawMsg: unknown) => {
      const msg = rawMsg as ExtensionMessage | undefined;
      if (msg?.target !== 'popup') return;
      if (msg.type === 'STATUS_UPDATE') {
        setStatus(msg.status);
      } else if (msg.type === 'OVERLAY_SETTINGS_UPDATE') {
        overlaySettingsRef.current = msg.settings;
        setOverlaySettings(msg.settings);
      }
    };
    browser.runtime.onMessage.addListener(listener);
    return () => browser.runtime.onMessage.removeListener(listener);
  }, []);

  // Load model inventory and shortcuts when switching to Settings tab
  useEffect(() => {
    if (activeTab === 'settings') {
      setSettingsNotice(null);
      void refreshModels();
      void refreshShortcuts();
    }
  }, [activeTab, refreshModels, refreshShortcuts]);

  // Check Chrome Built-in Translator API availability whenever language pair changes
  useEffect(() => {
    let cancelled = false;
    setLocalError(null);

    if (sourceLang === targetLang) {
      setApiStatus('same_lang');
      return;
    }

    if (isChineseScriptPair(sourceLang, targetLang)) {
      setApiStatus('local_convert');
      return;
    }

    const TranslatorAPI = window.Translator;
    if (!TranslatorAPI) {
      setApiStatus('missing');
      return;
    }

    setApiStatus('checking');
    TranslatorAPI.availability({
      sourceLanguage: sourceLang,
      targetLanguage: targetLang,
    })
      .then((avail) => {
        if (!cancelled) setApiStatus(avail);
      })
      .catch(() => {
        if (!cancelled) setApiStatus('unavailable');
      });

    return () => {
      cancelled = true;
    };
  }, [sourceLang, targetLang]);

  const isRunning =
    status.state === 'capturing' || status.state === 'loading_models' || isStarting;

  const syncCaptureConfig = useCallback((config: CaptureConfig) => {
    const msg: ExtensionMessage = {
      target: 'background',
      type: 'UPDATE_CAPTURE_CONFIG',
      config,
    };
    browser.runtime.sendMessage(msg).catch(() => {});
  }, []);

  function handleSourceLangChange(nextLang: string) {
    const nextModelId =
      nextLang === 'en' ? modelId : toMultilingualModel(modelId);
    setSourceLang(nextLang);
    if (nextModelId !== modelId) {
      setModelId(nextModelId);
    }
    syncCaptureConfig({
      sourceLang: nextLang,
      targetLang,
      modelId: nextModelId,
      quantization,
    });
  }

  function handleTargetLangChange(nextLang: string) {
    setTargetLang(nextLang);
    syncCaptureConfig({
      sourceLang,
      targetLang: nextLang,
      modelId,
      quantization,
    });
  }

  function handleModelChange(nextModelId: WhisperModelId) {
    setModelId(nextModelId);
    syncCaptureConfig({
      sourceLang,
      targetLang,
      modelId: nextModelId,
      quantization,
    });
  }

  function handleQuantizationChange(nextQuantization: WhisperQuantization) {
    setQuantization(nextQuantization);
    syncCaptureConfig({
      sourceLang,
      targetLang,
      modelId,
      quantization: nextQuantization,
    });
  }

  async function handleStart() {
    setLocalError(null);
    setIsStarting(true);
    const controller = new AbortController();
    startAbortRef.current = controller;

    try {
      // 1. Pre-warm / download Chrome Translator language pack inside user gesture
      if (sourceLang !== targetLang && !isChineseScriptPair(sourceLang, targetLang)) {
        const TranslatorAPI = window.Translator;
        if (!TranslatorAPI) {
          throw new Error(i18n.t('status.errors.translatorUnavailable'));
        }

        const avail = await TranslatorAPI.availability({
          sourceLanguage: sourceLang,
          targetLanguage: targetLang,
        });
        if (controller.signal.aborted) return;

        if (avail === 'unavailable') {
          throw new Error(
            i18n.t('status.errors.pairUnsupported', [
              sourceLang.toUpperCase(),
              targetLang.toUpperCase(),
            ]),
          );
        }

        if (avail === 'downloadable' || avail === 'downloading') {
          setPrewarmProgress(0);
          const tempTranslator = await TranslatorAPI.create({
            sourceLanguage: sourceLang,
            targetLanguage: targetLang,
            signal: controller.signal,
            monitor(m) {
              m.addEventListener('downloadprogress', (e) => {
                if (!controller.signal.aborted) {
                  setPrewarmProgress(Math.round(e.loaded * 100));
                }
              });
            },
          });
          tempTranslator.destroy();
          setPrewarmProgress(null);
          if (controller.signal.aborted) return;
          setApiStatus('available');
        }
      }

      // 2. Get active tab and request background to start tabCapture + offscreen
      const [tab] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (controller.signal.aborted) return;

      if (!tab?.id) {
        throw new Error(i18n.t('status.errors.noActiveTab'));
      }

      const effectiveModelId =
        sourceLang === 'en' ? modelId : toMultilingualModel(modelId);
      const config: CaptureConfig = {
        sourceLang,
        targetLang,
        modelId: effectiveModelId,
        quantization,
      };
      const msg: ExtensionMessage = {
        target: 'background',
        type: 'START_CAPTURE_REQUEST',
        tabId: tab.id,
        config,
      };
      await browser.runtime.sendMessage(msg);
    } catch (err) {
      setPrewarmProgress(null);
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        return;
      }
      setLocalError(
        err instanceof Error ? err.message : i18n.t('status.errors.failedToStart'),
      );
    } finally {
      if (startAbortRef.current === controller) {
        startAbortRef.current = null;
      }
      setIsStarting(false);
    }
  }

  async function handleStop() {
    startAbortRef.current?.abort();
    setPrewarmProgress(null);
    setLocalError(null);
    const msg: ExtensionMessage = {
      target: 'background',
      type: 'STOP_CAPTURE_REQUEST',
    };
    await browser.runtime.sendMessage(msg);
  }

  function handleOpenSidePanel() {
    if (currentWindowId === null) return;
    setLocalError(null);
    void browser.sidePanel
      .open({ windowId: currentWindowId })
      .then(() => {
        window.close();
      })
      .catch((err) => {
        setLocalError(
          err instanceof Error
            ? err.message
            : i18n.t('status.errors.failedToOpenSidePanel'),
        );
      });
  }

  function handleOpenChromeTranslatorInternals() {
    void browser.tabs.create({
      url: 'chrome://on-device-translation-internals',
    });
  }

  function handleOpenChromeShortcuts() {
    void browser.tabs.create({
      url: 'chrome://extensions/shortcuts',
    });
  }

  async function handleDeleteWhisper(
    model: CachedWhisperModel,
    isReload: boolean,
  ) {
    const key = `wh-${model.modelId}`;
    setBusyKey(key);
    setSettingsNotice(null);
    try {
      await deleteCachedWhisperModel(model.modelId);
      const resetMsg: ExtensionMessage = {
        target: 'background',
        type: 'RESET_OFFSCREEN_MODELS',
        scope: 'whisper',
      };
      await browser.runtime.sendMessage(resetMsg).catch(() => {});
      setSettingsNotice(
        isReload
          ? i18n.t('popup.settings.noticeCleared', [model.label])
          : i18n.t('popup.settings.noticeDeleted', [model.label]),
      );
      await refreshModels();
    } catch (err) {
      setSettingsNotice(
        err instanceof Error
          ? err.message
          : i18n.t('popup.settings.noticeClearFailed'),
      );
    } finally {
      setBusyKey(null);
    }
  }

  const displayMessage =
    localError ??
    (prewarmProgress !== null
      ? i18n.t('status.downloadingTranslatorPack', [String(prewarmProgress)])
      : status.message);

  const displayProgress = prewarmProgress ?? status.progress;

  const canStart =
    !isRunning &&
    apiStatus !== 'missing' &&
    apiStatus !== 'unavailable' &&
    apiStatus !== 'checking';

  const totalWhisperBytes = whisperModels.reduce(
    (sum, m) => sum + m.sizeBytes,
    0,
  );

  return (
    <div className="popup-root">
      <header className="popup-header">
        <div className="title-row">
          <h1>AnySub</h1>
          <div className="header-badges">
            {status.device && (
              <span
                className={`badge badge-device badge-${status.device}`}
                title={
                  status.device === 'webgpu'
                    ? i18n.t('common.device.webgpuTitle')
                    : i18n.t('common.device.wasmTitle')
                }
              >
                {status.device === 'webgpu' ? 'WebGPU' : 'WASM'}
              </span>
            )}
            <span className={`badge badge-${status.state}`}>
              {stateLabels[status.state]}
            </span>
          </div>
        </div>
        <p className="subtitle">{i18n.t('popup.subtitle')}</p>
      </header>

      <nav className="tab-bar" role="tablist">
        <button
          role="tab"
          aria-selected={activeTab === 'translate'}
          className={`tab-btn ${activeTab === 'translate' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('translate')}
        >
          {i18n.t('popup.tabs.translate')}
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'settings'}
          className={`tab-btn ${activeTab === 'settings' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('settings')}
        >
          {i18n.t('popup.tabs.settings')}
        </button>
      </nav>

      {activeTab === 'translate' ? (
        <div className="tab-panel">
          <section className="controls">
            <label className="field">
              <span>{i18n.t('popup.fields.sourceLang')}</span>
              <select
                value={sourceLang}
                disabled={isRunning}
                onChange={(e) => handleSourceLangChange(e.target.value)}
              >
                {localizedLanguages.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span>{i18n.t('popup.fields.targetLang')}</span>
              <select
                value={targetLang}
                disabled={isRunning}
                onChange={(e) => handleTargetLangChange(e.target.value)}
              >
                {localizedLanguages.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span>{i18n.t('popup.fields.whisperModel')}</span>
              <select
                value={modelId}
                disabled={isRunning}
                onChange={(e) =>
                  handleModelChange(e.target.value as WhisperModelId)
                }
              >
                {sourceLang === 'en' ? (
                  <>
                    <optgroup label={i18n.t('popup.modelGroups.englishOnly')}>
                      {englishModelOptions.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label={i18n.t('popup.modelGroups.multilingual')}>
                      {multilingualModelOptions.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </optgroup>
                  </>
                ) : (
                  multilingualModelOptions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))
                )}
              </select>
            </label>

            <div className="field">
              <span>{i18n.t('popup.fields.modelPrecision')}</span>
              <div
                className="segmented-control"
                role="radiogroup"
                aria-label={i18n.t('popup.fields.modelPrecisionAria')}
              >
                {quantizationOptions.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={quantization === opt.value}
                    disabled={isRunning}
                    title={opt.hint}
                    className={`segmented-btn ${quantization === opt.value ? 'is-active' : ''}`}
                    onClick={() => handleQuantizationChange(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <div className={`api-pill api-${apiStatus}`}>
            {apiStatus === 'checking' && i18n.t('popup.api.checking')}
            {apiStatus === 'same_lang' && i18n.t('popup.api.sameLang')}
            {apiStatus === 'local_convert' && i18n.t('popup.api.localConvert')}
            {apiStatus === 'available' && i18n.t('popup.api.available')}
            {apiStatus === 'downloadable' && i18n.t('popup.api.downloadable')}
            {apiStatus === 'downloading' && i18n.t('popup.api.downloading')}
            {apiStatus === 'unavailable' && i18n.t('popup.api.unavailable')}
            {apiStatus === 'missing' && i18n.t('popup.api.missing')}
          </div>

          <div className="actions">
            {!isRunning ? (
              <button
                className="btn btn-primary"
                disabled={!canStart}
                onClick={handleStart}
              >
                {i18n.t('popup.actions.startSubtitles')}
              </button>
            ) : (
              <button className="btn btn-danger" onClick={handleStop}>
                {i18n.t('common.actions.stop')}
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sidepanel"
              disabled={currentWindowId === null}
              title={i18n.t('popup.actions.openTranscriptTitle')}
              onClick={handleOpenSidePanel}
            >
              <svg
                className="btn-icon"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="2" y="2.5" width="12" height="11" rx="2" />
                <line x1="10" y1="2.5" x2="10" y2="13.5" />
              </svg>
              <span>{i18n.t('popup.actions.transcript')}</span>
            </button>
          </div>

          <footer
            className={`status-box ${localError || status.state === 'error' ? 'is-error' : ''}`}
          >
            <div className="status-text" title={displayMessage}>
              {displayMessage}
            </div>
            <div
              className={`progress-track ${typeof displayProgress === 'number' ? 'is-active' : ''}`}
            >
              <div
                className="progress-fill"
                style={{
                  width: `${typeof displayProgress === 'number' ? Math.min(100, Math.max(0, displayProgress)) : 0}%`,
                }}
              />
            </div>
          </footer>
        </div>
      ) : (
        <div className="tab-panel settings-panel">
          <div className="settings-section">
            <div className="section-header">
              <h2>{i18n.t('popup.settings.interfaceLanguage')}</h2>
            </div>
            <div className="field">
              <select
                aria-label={i18n.t('popup.settings.interfaceLanguage')}
                value={localeSetting}
                onChange={(e) => setLocale(e.target.value as UILocaleSetting)}
              >
                <option value="auto">
                  {i18n.t('popup.settings.languageAuto')}
                </option>
                {MANUAL_LOCALE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="settings-section">
            <div className="section-header">
              <h2>{i18n.t('popup.settings.overlayAppearance')}</h2>
              <div className="section-actions">
                <button
                  className="mini-btn"
                  onClick={() => updateOverlaySettings(DEFAULT_OVERLAY_SETTINGS)}
                >
                  {i18n.t('common.actions.reset')}
                </button>
              </div>
            </div>

            <div className="appearance-card">
              <div className="appearance-row">
                <div className="appearance-label">
                  <span>{i18n.t('popup.settings.displayMode')}</span>
                </div>
                <div
                  className="segmented-control"
                  role="radiogroup"
                  aria-label={i18n.t('popup.settings.displayModeAria')}
                >
                  {displayModeOptions.map((opt) => (
                    <button
                      key={opt.mode}
                      type="button"
                      role="radio"
                      aria-checked={overlaySettings.displayMode === opt.mode}
                      className={`segmented-btn ${overlaySettings.displayMode === opt.mode ? 'is-active' : ''}`}
                      onClick={() => updateOverlaySettings({ displayMode: opt.mode })}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="appearance-row">
                <div className="appearance-label">
                  <span>{i18n.t('popup.settings.fontSize')}</span>
                  <span className="appearance-value">{overlaySettings.fontSize}px</span>
                </div>
                <input
                  type="range"
                  className="range-slider"
                  min={14}
                  max={32}
                  step={1}
                  value={overlaySettings.fontSize}
                  onChange={(e) =>
                    updateOverlaySettings({ fontSize: Number(e.target.value) })
                  }
                />
              </label>

              <label className="appearance-row">
                <div className="appearance-label">
                  <span>{i18n.t('popup.settings.backgroundOpacity')}</span>
                  <span className="appearance-value">
                    {Math.round(overlaySettings.opacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  className="range-slider"
                  min={20}
                  max={95}
                  step={5}
                  value={Math.round(overlaySettings.opacity * 100)}
                  onChange={(e) =>
                    updateOverlaySettings({ opacity: Number(e.target.value) / 100 })
                  }
                />
              </label>
            </div>
          </div>

          <div className="settings-section">
            <div className="section-header">
              <h2>{i18n.t('popup.settings.keyboardShortcuts')}</h2>
              <div className="section-actions">
                <button
                  className="mini-btn"
                  onClick={handleOpenChromeShortcuts}
                >
                  {i18n.t('popup.settings.customize')}
                </button>
              </div>
            </div>

            <div className="shortcut-card">
              <span className="shortcut-label">
                {i18n.t('popup.settings.toggleSubtitlesLabel')}
              </span>
              <kbd className={`shortcut-kbd ${toggleShortcut ? '' : 'is-unset'}`}>
                {toggleShortcut || i18n.t('popup.settings.shortcutNotSet')}
              </kbd>
            </div>
          </div>

          <div className="settings-section">
            <div className="section-header">
              <h2>{i18n.t('popup.settings.translatorPacks')}</h2>
            </div>
            <button
              className="btn btn-secondary"
              onClick={handleOpenChromeTranslatorInternals}
            >
              {i18n.t('popup.settings.manageTranslatorPacks')}
            </button>
            <p className="hint-text">
              {i18n.t('popup.settings.translatorPacksHint')}
            </p>
          </div>

          <div className="settings-section">
            <div className="section-header">
              <h2>
                {i18n.t('popup.settings.whisperCache', [
                  formatBytes(totalWhisperBytes),
                ])}
              </h2>
              <div className="section-actions">
                <button
                  className="mini-btn"
                  disabled={isLoadingSettings}
                  onClick={() => void refreshModels()}
                >
                  {i18n.t('common.actions.refresh')}
                </button>
              </div>
            </div>

            {isLoadingSettings ? (
              <div className="empty-state">
                {i18n.t('popup.settings.calculatingCache')}
              </div>
            ) : whisperModels.length === 0 ? (
              <div className="empty-state">
                {i18n.t('popup.settings.noCachedModels')}
              </div>
            ) : (
              <ul className="model-list">
                {whisperModels.map((model) => {
                  const key = `wh-${model.modelId}`;
                  const busy = busyKey === key;
                  return (
                    <li key={model.modelId} className="model-item">
                      <div className="model-meta">
                        <span className="model-name">{model.label}</span>
                        <span className="model-sub">
                          {formatBytes(model.sizeBytes)} ·{' '}
                          {i18n.t('popup.settings.fileCount', model.fileCount)}
                        </span>
                      </div>
                      <div className="model-actions">
                        <button
                          className="mini-btn"
                          disabled={busy || isRunning}
                          onClick={() => void handleDeleteWhisper(model, true)}
                        >
                          {busy ? '...' : i18n.t('common.actions.reload')}
                        </button>
                        <button
                          className="mini-btn mini-btn-danger"
                          disabled={busy || isRunning}
                          onClick={() => void handleDeleteWhisper(model, false)}
                        >
                          {i18n.t('common.actions.delete')}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {settingsNotice && (
            <div className="settings-notice" title={settingsNotice}>
              {settingsNotice}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
