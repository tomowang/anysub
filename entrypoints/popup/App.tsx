import { useEffect, useState } from 'react';
import {
  SUPPORTED_LANGUAGES,
  type CaptureConfig,
  type ExtensionMessage,
  type StatusPayload,
  type WhisperModelId,
} from '@/lib/messages';
import './App.css';

type ApiStatus =
  | 'checking'
  | 'missing'
  | 'same_lang'
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable';

const MODEL_OPTIONS: Array<{ id: WhisperModelId; label: string }> = [
  { id: 'onnx-community/whisper-tiny', label: 'Whisper Tiny (~40MB, fastest)' },
  { id: 'onnx-community/whisper-base', label: 'Whisper Base (~75MB, balanced)' },
  { id: 'onnx-community/whisper-small', label: 'Whisper Small (~250MB, best accuracy)' },
];

export default function App() {
  const [sourceLang, setSourceLang] = useState('es');
  const [targetLang, setTargetLang] = useState('zh');
  const [modelId, setModelId] = useState<WhisperModelId>('onnx-community/whisper-base');

  const [status, setStatus] = useState<StatusPayload>({
    state: 'idle',
    tabId: null,
    config: { sourceLang: 'es', targetLang: 'zh', modelId: 'onnx-community/whisper-base' },
    message: 'Ready',
  });

  const [apiStatus, setApiStatus] = useState<ApiStatus>('checking');
  const [localError, setLocalError] = useState<string | null>(null);
  const [prewarmProgress, setPrewarmProgress] = useState<number | null>(null);
  const [isStarting, setIsStarting] = useState(false);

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
        }
      })
      .catch(() => {});

    const listener = (rawMsg: unknown) => {
      const msg = rawMsg as ExtensionMessage | undefined;
      if (msg?.target === 'popup' && msg.type === 'STATUS_UPDATE') {
        setStatus(msg.status);
      }
    };
    browser.runtime.onMessage.addListener(listener);
    return () => browser.runtime.onMessage.removeListener(listener);
  }, []);

  // Check Chrome Built-in Translator API availability whenever language pair changes
  useEffect(() => {
    let cancelled = false;
    setLocalError(null);

    if (sourceLang === targetLang) {
      setApiStatus('same_lang');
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

  async function handleStart() {
    setLocalError(null);
    setIsStarting(true);

    try {
      // 1. Pre-warm / download Chrome Translator language pack inside user gesture
      if (sourceLang !== targetLang) {
        const TranslatorAPI = window.Translator;
        if (!TranslatorAPI) {
          throw new Error(
            'Chrome Built-in Translator API is unavailable. Please use Chrome 138+.',
          );
        }

        const avail = await TranslatorAPI.availability({
          sourceLanguage: sourceLang,
          targetLanguage: targetLang,
        });

        if (avail === 'unavailable') {
          throw new Error(
            `Translation pair ${sourceLang.toUpperCase()} → ${targetLang.toUpperCase()} is not supported offline by Chrome.`,
          );
        }

        if (avail === 'downloadable' || avail === 'downloading') {
          setPrewarmProgress(0);
          const tempTranslator = await TranslatorAPI.create({
            sourceLanguage: sourceLang,
            targetLanguage: targetLang,
            monitor(m) {
              m.addEventListener('downloadprogress', (e) => {
                setPrewarmProgress(Math.round(e.loaded * 100));
              });
            },
          });
          tempTranslator.destroy();
          setPrewarmProgress(null);
          setApiStatus('available');
        }
      }

      // 2. Get active tab and request background to start tabCapture + offscreen
      const [tab] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });

      if (!tab?.id) {
        throw new Error('No active tab found.');
      }

      const config: CaptureConfig = { sourceLang, targetLang, modelId };
      const msg: ExtensionMessage = {
        target: 'background',
        type: 'START_CAPTURE_REQUEST',
        tabId: tab.id,
        config,
      };
      await browser.runtime.sendMessage(msg);
    } catch (err) {
      setPrewarmProgress(null);
      setLocalError(err instanceof Error ? err.message : 'Failed to start');
    } finally {
      setIsStarting(false);
    }
  }

  async function handleStop() {
    setLocalError(null);
    const msg: ExtensionMessage = {
      target: 'background',
      type: 'STOP_CAPTURE_REQUEST',
    };
    await browser.runtime.sendMessage(msg);
  }

  const displayMessage =
    localError ??
    (prewarmProgress !== null
      ? `Downloading Chrome Translator pack (${prewarmProgress}%)...`
      : status.message);

  const displayProgress = prewarmProgress ?? status.progress;

  const canStart =
    !isRunning &&
    apiStatus !== 'missing' &&
    apiStatus !== 'unavailable' &&
    apiStatus !== 'checking';

  return (
    <div className="popup-root">
      <header className="popup-header">
        <div className="title-row">
          <h1>AnySub</h1>
          <span className={`badge badge-${status.state}`}>{status.state}</span>
        </div>
        <p className="subtitle">Local Whisper + Chrome Built-in Translator</p>
      </header>

      <section className="controls">
        <label className="field">
          <span>Video Audio Language</span>
          <select
            value={sourceLang}
            disabled={isRunning}
            onChange={(e) => setSourceLang(e.target.value)}
          >
            {SUPPORTED_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>Subtitle Translation Language</span>
          <select
            value={targetLang}
            disabled={isRunning}
            onChange={(e) => setTargetLang(e.target.value)}
          >
            {SUPPORTED_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>Whisper Model (Local)</span>
          <select
            value={modelId}
            disabled={isRunning}
            onChange={(e) => setModelId(e.target.value as WhisperModelId)}
          >
            {MODEL_OPTIONS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      </section>

      <div className={`api-pill api-${apiStatus}`}>
        {apiStatus === 'checking' && 'Checking Chrome Translator API...'}
        {apiStatus === 'same_lang' && 'Transcription only (same source & target)'}
        {apiStatus === 'available' && 'Chrome Translator ready (offline)'}
        {apiStatus === 'downloadable' && 'Translator pack will download on Start'}
        {apiStatus === 'downloading' && 'Translator pack downloading...'}
        {apiStatus === 'unavailable' && 'Language pair unavailable in Chrome Translator'}
        {apiStatus === 'missing' && 'Chrome Translator API not found (needs Chrome 138+)'}
      </div>

      <div className="actions">
        {!isRunning ? (
          <button
            className="btn btn-primary"
            disabled={!canStart}
            onClick={handleStart}
          >
            Start Live Subtitles
          </button>
        ) : (
          <button className="btn btn-danger" onClick={handleStop}>
            Stop
          </button>
        )}
      </div>

      <footer className={`status-box ${localError || status.state === 'error' ? 'is-error' : ''}`}>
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
  );
}
