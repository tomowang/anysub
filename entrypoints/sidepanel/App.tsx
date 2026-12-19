import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { i18n } from '@/lib/i18n';
import { useI18n } from '@/lib/use-i18n';
import {
  SIDEPANEL_PORT_NAME,
  isChineseScriptPair,
  toMultilingualModel,
  type CaptureConfig,
  type ExtensionMessage,
  type OverlaySettings,
  type StatusPayload,
  type SubtitleDisplayMode,
} from '@/lib/messages';
import {
  MAX_TRANSCRIPT_ENTRIES,
  buildExportFilename,
  createEmptyTranscriptSession,
  entryMatchesQuery,
  formatClockTime,
  formatEntryText,
  formatEntryTimestamp,
  formatTranscriptForExport,
  splitHighlightSegments,
  type TimestampFormat,
  type TranscriptEntry,
  type TranscriptSession,
} from '@/lib/transcript';
import './App.css';

const AUTO_SCROLL_THRESHOLD_PX = 48;
const WAVE_BAR_COUNT = 28;
const TIMESTAMP_CYCLE: TimestampFormat[] = ['elapsed', 'clock', 'hidden'];

async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Isolated audio meter component so 12Hz AUDIO_LEVEL updates do not re-render
 * the full transcript list.
 */
const AudioWave = memo(function AudioWave({
  active,
  title,
}: {
  active: boolean;
  title: string;
}) {
  const [samples, setSamples] = useState<number[]>(() =>
    new Array<number>(WAVE_BAR_COUNT).fill(0),
  );

  useEffect(() => {
    if (!active) {
      setSamples(new Array<number>(WAVE_BAR_COUNT).fill(0));
      return;
    }

    let decayTimer: ReturnType<typeof setInterval> | null = null;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;

    const stopTimers = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (decayTimer) {
        clearInterval(decayTimer);
        decayTimer = null;
      }
    };

    const pushSample = (val: number) => {
      const clamped = Math.min(1, Math.max(0, val));
      setSamples((prev) => [...prev.slice(1), clamped]);
    };

    const startDecay = () => {
      if (decayTimer) return;
      decayTimer = setInterval(() => {
        setSamples((prev) => {
          const next = [...prev.slice(1), 0];
          if (next.every((n) => n === 0) && decayTimer) {
            clearInterval(decayTimer);
            decayTimer = null;
          }
          return next;
        });
      }, 90);
    };

    const listener = (rawMsg: unknown) => {
      const msg = rawMsg as ExtensionMessage | undefined;
      if (msg?.target !== 'sidepanel' || msg.type !== 'AUDIO_LEVEL') return;

      if (msg.level > 0) {
        stopTimers();
        pushSample(msg.level);
        idleTimer = setTimeout(() => {
          idleTimer = null;
          startDecay();
        }, 180);
      } else {
        if (idleTimer) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
        pushSample(0);
        startDecay();
      }
    };

    browser.runtime.onMessage.addListener(listener);
    return () => {
      stopTimers();
      browser.runtime.onMessage.removeListener(listener);
    };
  }, [active]);

  if (!active) return null;

  return (
    <div
      className="sp-wave-row"
      aria-hidden="true"
      title={title}
    >
      <div className="sp-wave">
        {samples.map((sample, idx) => (
          <span
            key={idx}
            className={`sp-wave-bar ${sample > 0.02 ? 'is-active' : ''}`}
            style={{ height: `${2 + Math.round(sample * 14)}px` }}
          />
        ))}
      </div>
    </div>
  );
});

function HighlightedText({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const segments = splitHighlightSegments(text, query);
  return (
    <>
      {segments.map((seg, idx) =>
        seg.isMatch ? (
          <mark key={idx} className="sp-mark">
            {seg.text}
          </mark>
        ) : (
          <span key={idx}>{seg.text}</span>
        ),
      )}
    </>
  );
}

interface TranscriptRowProps {
  entry: TranscriptEntry;
  displayMode: SubtitleDisplayMode;
  timestampFormat: TimestampFormat;
  searchQuery: string;
  isMatch: boolean;
  isActiveMatch: boolean;
  isLatestLive: boolean;
  registerNode: (id: number, el: HTMLElement | null) => void;
  onCopyEntry: (entry: TranscriptEntry) => void;
  isCopied: boolean;
  localeVersion: number;
}

const TranscriptRow = memo(function TranscriptRow({
  entry,
  displayMode,
  timestampFormat,
  searchQuery,
  isMatch,
  isActiveMatch,
  isLatestLive,
  registerNode,
  onCopyEntry,
  isCopied,
  localeVersion: _localeVersion,
}: TranscriptRowProps) {
  const isSameLang = !entry.original || entry.original === entry.translated;
  const tsText = formatEntryTimestamp(entry, timestampFormat);
  const clockTooltip = formatClockTime(entry.timestamp);

  const showTranslated =
    displayMode === 'bilingual' ||
    displayMode === 'translated' ||
    isSameLang;
  const showOriginal =
    !isSameLang &&
    (displayMode === 'bilingual' || displayMode === 'original');

  const rowClasses = [
    'sp-entry',
    isLatestLive ? 'is-latest' : '',
    isMatch ? 'is-match' : '',
    isActiveMatch ? 'is-active-match' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <article
      ref={(el) => registerNode(entry.id, el)}
      className={rowClasses}
      data-entry-id={entry.id}
    >
      <div className="sp-entry-meta">
        {tsText ? (
          <time
            className="sp-entry-time"
            title={i18n.t('sidepanel.recordedAt', [clockTooltip])}
          >
            {tsText}
          </time>
        ) : (
          <span className="sp-entry-time-spacer" />
        )}
        <button
          type="button"
          className={`sp-entry-copy ${isCopied ? 'is-copied' : ''}`}
          title={i18n.t('sidepanel.copyLineTitle')}
          aria-label={i18n.t('sidepanel.copyLineTitle')}
          onClick={() => onCopyEntry(entry)}
        >
          {isCopied ? i18n.t('common.actions.copied') : i18n.t('common.actions.copy')}
        </button>
      </div>

      <div className="sp-entry-body">
        {showTranslated && (
          <p className="sp-entry-primary" dir="auto">
            <HighlightedText text={entry.translated} query={searchQuery} />
          </p>
        )}
        {showOriginal && (
          <p
            dir="auto"
            className={
              displayMode === 'original'
                ? 'sp-entry-primary'
                : 'sp-entry-secondary'
            }
          >
            <HighlightedText text={entry.original} query={searchQuery} />
          </p>
        )}
      </div>
    </article>
  );
});

export default function App() {
  const { resolvedLocale, localeVersion } = useI18n();

  useEffect(() => {
    document.documentElement.lang = resolvedLocale;
    document.title = i18n.t('sidepanel.pageTitle');
  }, [resolvedLocale, localeVersion]);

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

  const timestampLabels = useMemo<
    Record<TimestampFormat, { label: string; title: string }>
  >(
    () => ({
      elapsed: {
        label: i18n.t('sidepanel.timestamps.elapsedLabel'),
        title: i18n.t('sidepanel.timestamps.elapsedTitle'),
      },
      clock: {
        label: i18n.t('sidepanel.timestamps.clockLabel'),
        title: i18n.t('sidepanel.timestamps.clockTitle'),
      },
      hidden: {
        label: i18n.t('sidepanel.timestamps.hiddenLabel'),
        title: i18n.t('sidepanel.timestamps.hiddenTitle'),
      },
    }),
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

  const [session, setSession] = useState<TranscriptSession>(() =>
    createEmptyTranscriptSession(),
  );
  const [displayMode, setDisplayMode] =
    useState<SubtitleDisplayMode>('bilingual');
  const [timestampFormat, setTimestampFormat] =
    useState<TimestampFormat>('elapsed');

  const [searchQuery, setSearchQuery] = useState('');
  const deferredQuery = useDeferredValue(searchQuery);
  const [filterOnlyMatches, setFilterOnlyMatches] = useState(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const [isFollowing, setIsFollowing] = useState(true);
  const [unreadCount, setUnreadCount] = useState(0);
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedEntryId, setCopiedEntryId] = useState<number | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [prewarmProgress, setPrewarmProgress] = useState<number | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const entryNodesRef = useRef<Map<number, HTMLElement>>(new Map());
  const isFollowingRef = useRef(true);
  const copyAllTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyEntryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startAbortRef = useRef<AbortController | null>(null);

  const isRunning =
    status.state === 'capturing' ||
    status.state === 'loading_models' ||
    isStarting;

  const trimmedQuery = deferredQuery.trim();
  const normalizedQuery = trimmedQuery.toLowerCase();
  const hasSearch = normalizedQuery.length > 0;

  // Keep presence port open so background streams live audio levels only while open
  useEffect(() => {
    const port = browser.runtime.connect({ name: SIDEPANEL_PORT_NAME });
    return () => {
      try {
        port.disconnect();
      } catch {
        // Ignore already disconnected port
      }
    };
  }, []);

  // Load initial status, transcript session, and display mode preference
  useEffect(() => {
    const getStatusMsg: ExtensionMessage = {
      target: 'background',
      type: 'GET_STATUS',
    };
    browser.runtime
      .sendMessage(getStatusMsg)
      .then((res: StatusPayload | undefined) => {
        if (res) setStatus(res);
      })
      .catch(() => {});

    const getTranscriptMsg: ExtensionMessage = {
      target: 'background',
      type: 'GET_TRANSCRIPT',
    };
    browser.runtime
      .sendMessage(getTranscriptMsg)
      .then((res: TranscriptSession | undefined) => {
        if (res) setSession(res);
      })
      .catch(() => {});

    const getSettingsMsg: ExtensionMessage = {
      target: 'background',
      type: 'GET_OVERLAY_SETTINGS',
    };
    browser.runtime
      .sendMessage(getSettingsMsg)
      .then((res: OverlaySettings | undefined) => {
        if (res?.displayMode) setDisplayMode(res.displayMode);
      })
      .catch(() => {});

    const listener = (rawMsg: unknown) => {
      const msg = rawMsg as ExtensionMessage | undefined;
      if (msg?.target !== 'sidepanel') return;

      if (msg.type === 'STATUS_UPDATE') {
        setStatus(msg.status);
        if (msg.status.state !== 'error') {
          setLocalError(null);
        }
      } else if (msg.type === 'TRANSCRIPT_SYNC') {
        setSession(msg.session);
        setUnreadCount(0);
        if (msg.session.entries.length === 0) {
          isFollowingRef.current = true;
          setIsFollowing(true);
        }
      } else if (msg.type === 'TRANSCRIPT_META_UPDATE') {
        setSession((prev) => ({
          ...prev,
          ...msg.meta,
        }));
      } else if (msg.type === 'TRANSCRIPT_APPEND') {
        setSession((prev) => {
          if (prev.entries.some((e) => e.id === msg.entry.id)) {
            return { ...prev, ...msg.meta };
          }
          const nextEntries = [...prev.entries, msg.entry];
          if (nextEntries.length > MAX_TRANSCRIPT_ENTRIES) {
            nextEntries.splice(0, nextEntries.length - MAX_TRANSCRIPT_ENTRIES);
          }
          return {
            ...prev,
            ...msg.meta,
            entries: nextEntries,
          };
        });
        if (!isFollowingRef.current) {
          setUnreadCount((c) => c + 1);
        }
      }
    };

    browser.runtime.onMessage.addListener(listener);
    return () => {
      browser.runtime.onMessage.removeListener(listener);
    };
  }, []);

  // Cleanup copy feedback timers and in-flight pre-warm on unmount
  useEffect(() => {
    return () => {
      if (copyAllTimerRef.current) clearTimeout(copyAllTimerRef.current);
      if (copyEntryTimerRef.current) clearTimeout(copyEntryTimerRef.current);
      startAbortRef.current?.abort();
    };
  }, []);

  // Global keyboard shortcuts inside the Side Panel: Cmd/Ctrl+F or '/' focuses search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }
      if (
        e.key === '/' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Compute search matches over transcript entries
  const { matchIds, matchIdSet, visibleEntries } = useMemo(() => {
    if (!hasSearch) {
      return {
        matchIds: [] as number[],
        matchIdSet: new Set<number>(),
        visibleEntries: session.entries,
      };
    }

    const ids: number[] = [];
    const filtered: TranscriptEntry[] = [];
    for (const entry of session.entries) {
      if (entryMatchesQuery(entry, normalizedQuery, displayMode)) {
        ids.push(entry.id);
        if (filterOnlyMatches) {
          filtered.push(entry);
        }
      }
    }

    return {
      matchIds: ids,
      matchIdSet: new Set(ids),
      visibleEntries: filterOnlyMatches ? filtered : session.entries,
    };
  }, [session.entries, hasSearch, normalizedQuery, displayMode, filterOnlyMatches]);

  // Clamp activeMatchIdx when match count changes
  const clampedMatchIdx =
    matchIds.length > 0 ? Math.min(activeMatchIdx, matchIds.length - 1) : 0;
  const activeMatchEntryId =
    matchIds.length > 0 ? (matchIds[clampedMatchIdx] ?? null) : null;

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [normalizedQuery, displayMode]);

  // Scroll active search match into view when navigating search results
  const scrollToEntry = useCallback((entryId: number | null) => {
    if (entryId === null) return;
    const el = entryNodesRef.current.get(entryId);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, []);

  useEffect(() => {
    if (!hasSearch || activeMatchEntryId === null) return;
    scrollToEntry(activeMatchEntryId);
  }, [hasSearch, activeMatchEntryId, clampedMatchIdx, scrollToEntry]);

  // Auto-scroll to bottom when new entries arrive and follow mode is active
  const latestEntryId =
    session.entries[session.entries.length - 1]?.id ?? null;

  useEffect(() => {
    if (!isFollowingRef.current || hasSearch) return;
    const container = listRef.current;
    if (!container) return;
    container.scrollTop = container.scrollHeight;
  }, [latestEntryId, hasSearch, displayMode]);

  const registerNode = useCallback((id: number, el: HTMLElement | null) => {
    if (el) {
      entryNodesRef.current.set(id, el);
    } else {
      entryNodesRef.current.delete(id);
    }
  }, []);

  const handleListScroll = useCallback(() => {
    const container = listRef.current;
    if (!container) return;
    const nearBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight <=
      AUTO_SCROLL_THRESHOLD_PX;
    if (nearBottom !== isFollowingRef.current) {
      isFollowingRef.current = nearBottom;
      setIsFollowing(nearBottom);
      if (nearBottom) {
        setUnreadCount(0);
      }
    }
  }, []);

  const handleJumpToLatest = useCallback(() => {
    const container = listRef.current;
    if (!container) return;
    isFollowingRef.current = true;
    setIsFollowing(true);
    setUnreadCount(0);
    container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
  }, []);

  const handlePrevMatch = useCallback(() => {
    if (matchIds.length === 0) return;
    const nextIdx = (clampedMatchIdx - 1 + matchIds.length) % matchIds.length;
    if (nextIdx === clampedMatchIdx) {
      scrollToEntry(matchIds[nextIdx] ?? null);
    } else {
      setActiveMatchIdx(nextIdx);
    }
  }, [matchIds, clampedMatchIdx, scrollToEntry]);

  const handleNextMatch = useCallback(() => {
    if (matchIds.length === 0) return;
    const nextIdx = (clampedMatchIdx + 1) % matchIds.length;
    if (nextIdx === clampedMatchIdx) {
      scrollToEntry(matchIds[nextIdx] ?? null);
    } else {
      setActiveMatchIdx(nextIdx);
    }
  }, [matchIds, clampedMatchIdx, scrollToEntry]);

  const handleSearchKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && matchIds.length > 0) {
      e.preventDefault();
      if (e.shiftKey) {
        handlePrevMatch();
      } else {
        handleNextMatch();
      }
    } else if (e.key === 'Escape') {
      if (searchQuery) {
        e.preventDefault();
        setSearchQuery('');
      } else {
        searchInputRef.current?.blur();
      }
    }
  };

  const handleCycleTimestamp = () => {
    const idx = TIMESTAMP_CYCLE.indexOf(timestampFormat);
    const next = TIMESTAMP_CYCLE[(idx + 1) % TIMESTAMP_CYCLE.length] ?? 'elapsed';
    setTimestampFormat(next);
  };

  const handleCopyEntry = useCallback(
    (entry: TranscriptEntry) => {
      const text = formatEntryText(entry, displayMode);
      void copyToClipboard(text).then((ok) => {
        if (!ok) return;
        setCopiedEntryId(entry.id);
        if (copyEntryTimerRef.current) clearTimeout(copyEntryTimerRef.current);
        copyEntryTimerRef.current = setTimeout(() => {
          setCopiedEntryId(null);
          copyEntryTimerRef.current = null;
        }, 1400);
      });
    },
    [displayMode],
  );

  const handleCopyAll = () => {
    const targetEntries =
      hasSearch && filterOnlyMatches ? visibleEntries : session.entries;
    const text = formatTranscriptForExport(
      targetEntries,
      displayMode,
      timestampFormat,
    );
    void copyToClipboard(text).then((ok) => {
      if (!ok) return;
      setCopiedAll(true);
      if (copyAllTimerRef.current) clearTimeout(copyAllTimerRef.current);
      copyAllTimerRef.current = setTimeout(() => {
        setCopiedAll(false);
        copyAllTimerRef.current = null;
      }, 1500);
    });
  };

  const handleExport = () => {
    const targetEntries =
      hasSearch && filterOnlyMatches ? visibleEntries : session.entries;
    if (targetEntries.length === 0) return;
    const text = formatTranscriptForExport(
      targetEntries,
      displayMode,
      timestampFormat,
    );
    downloadTextFile(buildExportFilename(session), text);
  };

  const handleClear = () => {
    const msg: ExtensionMessage = {
      target: 'background',
      type: 'CLEAR_TRANSCRIPT',
    };
    browser.runtime
      .sendMessage(msg)
      .then((res: TranscriptSession | undefined) => {
        if (res) setSession(res);
      })
      .catch(() => {});
    setUnreadCount(0);
    isFollowingRef.current = true;
    setIsFollowing(true);
  };

  async function handleStartCapture() {
    setLocalError(null);
    setIsStarting(true);
    const controller = new AbortController();
    startAbortRef.current = controller;

    try {
      const { sourceLang, targetLang, modelId, quantization } = status.config;

      if (
        sourceLang !== targetLang &&
        !isChineseScriptPair(sourceLang, targetLang)
      ) {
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
        }
      }

      const [tab] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (controller.signal.aborted) return;

      if (!tab?.id) {
        throw new Error(i18n.t('status.errors.noActiveTabInWindow'));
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

  async function handleStopCapture() {
    startAbortRef.current?.abort();
    setPrewarmProgress(null);
    setLocalError(null);
    const msg: ExtensionMessage = {
      target: 'background',
      type: 'STOP_CAPTURE_REQUEST',
    };
    await browser.runtime.sendMessage(msg);
  }

  const displayProgress = prewarmProgress ?? status.progress;
  const statusBannerMessage =
    localError ??
    (prewarmProgress !== null
      ? i18n.t('status.downloadingTranslatorPack', [String(prewarmProgress)])
      : status.state === 'loading_models' || status.state === 'error'
        ? status.message
        : null);

  const langSource = (
    session.entries.length > 0 || isRunning
      ? session.sourceLang
      : status.config.sourceLang
  ).toUpperCase();
  const langTarget = (
    session.entries.length > 0 || isRunning
      ? session.targetLang
      : status.config.targetLang
  ).toUpperCase();
  const langPairText =
    langSource === langTarget ? langSource : `${langSource} → ${langTarget}`;

  const tsMeta = timestampLabels[timestampFormat];
  const hasEntries = session.entries.length > 0;
  const showJumpToLatest = !isFollowing && hasEntries && !hasSearch;

  return (
    <div className="sp-root">
      <header className="sp-header">
        <div className="sp-header-top">
          <div className="sp-brand">
            <h1>AnySub</h1>
            <span className="sp-brand-sub">{i18n.t('sidepanel.brandSub')}</span>
          </div>

          <div className="sp-header-right">
            {status.device && (
              <span
                className={`sp-badge sp-badge-device sp-badge-${status.device}`}
                title={
                  status.device === 'webgpu'
                    ? i18n.t('common.device.webgpuTitle')
                    : i18n.t('common.device.wasmTitle')
                }
              >
                {status.device === 'webgpu' ? 'WebGPU' : 'WASM'}
              </span>
            )}
            <span className={`sp-badge sp-badge-${status.state}`}>
              {status.state === 'capturing' && <span className="sp-live-dot" />}
              {stateLabels[status.state]}
            </span>
            {!isRunning ? (
              <button
                type="button"
                className="sp-ctrl-btn sp-ctrl-start"
                onClick={() => void handleStartCapture()}
                title={i18n.t('sidepanel.startTitle')}
              >
                {i18n.t('common.actions.start')}
              </button>
            ) : (
              <button
                type="button"
                className="sp-ctrl-btn sp-ctrl-stop"
                onClick={() => void handleStopCapture()}
                title={i18n.t('sidepanel.stopTitle')}
              >
                {i18n.t('common.actions.stop')}
              </button>
            )}
          </div>
        </div>

        {(session.tabTitle || hasEntries || isRunning) && (
          <div className="sp-session-bar">
            <span
              className="sp-session-title"
              title={session.tabTitle || i18n.t('sidepanel.activeTabFallback')}
            >
              {session.tabTitle || i18n.t('sidepanel.activeTabFallback')}
            </span>
            <div className="sp-session-meta">
              <span className="sp-meta-chip">{langPairText}</span>
              <span className="sp-meta-count">
                {i18n.t('sidepanel.lineCount', session.entries.length)}
              </span>
            </div>
          </div>
        )}

        {statusBannerMessage && (
          <div
            className={`sp-status-banner ${localError || status.state === 'error' ? 'is-error' : ''}`}
          >
            <span className="sp-status-text" title={statusBannerMessage}>
              {statusBannerMessage}
            </span>
            {typeof displayProgress === 'number' && (
              <div className="sp-progress-track">
                <div
                  className="sp-progress-fill"
                  style={{
                    width: `${Math.min(100, Math.max(0, displayProgress))}%`,
                  }}
                />
              </div>
            )}
          </div>
        )}
      </header>

      <AudioWave
        active={status.state === 'capturing'}
        title={i18n.t('sidepanel.audioWaveTitle')}
      />

      <section
        className="sp-controls"
        aria-label={i18n.t('sidepanel.controlsAria')}
      >
        <div className="sp-search-row">
          <div className="sp-search-box">
            <svg
              className="sp-search-icon"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="7" cy="7" r="4.5" />
              <path d="M10.5 10.5 14 14" />
            </svg>
            <input
              ref={searchInputRef}
              type="search"
              className="sp-search-input"
              placeholder={i18n.t('sidepanel.searchPlaceholder')}
              aria-label={i18n.t('sidepanel.searchAria')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
            />
            {searchQuery && (
              <button
                type="button"
                className="sp-search-clear"
                aria-label={i18n.t('sidepanel.clearSearchAria')}
                title={i18n.t('sidepanel.clearSearchTitle')}
                onClick={() => {
                  setSearchQuery('');
                  searchInputRef.current?.focus();
                }}
              >
                ×
              </button>
            )}
          </div>

          {hasSearch && (
            <div className="sp-search-nav">
              <span
                className={`sp-match-count ${matchIds.length === 0 ? 'is-zero' : ''}`}
              >
                {matchIds.length > 0
                  ? `${clampedMatchIdx + 1}/${matchIds.length}`
                  : '0'}
              </span>
              <button
                type="button"
                className="sp-icon-btn"
                disabled={matchIds.length === 0}
                onClick={handlePrevMatch}
                title={i18n.t('sidepanel.prevMatchTitle')}
                aria-label={i18n.t('sidepanel.prevMatchAria')}
              >
                ↑
              </button>
              <button
                type="button"
                className="sp-icon-btn"
                disabled={matchIds.length === 0}
                onClick={handleNextMatch}
                title={i18n.t('sidepanel.nextMatchTitle')}
                aria-label={i18n.t('sidepanel.nextMatchAria')}
              >
                ↓
              </button>
            </div>
          )}

          <button
            type="button"
            className={`sp-filter-btn ${filterOnlyMatches ? 'is-active' : ''}`}
            aria-pressed={filterOnlyMatches}
            title={
              filterOnlyMatches
                ? i18n.t('sidepanel.filterActiveTitle')
                : i18n.t('sidepanel.filterInactiveTitle')
            }
            onClick={() => setFilterOnlyMatches((v) => !v)}
          >
            {i18n.t('sidepanel.filter')}
          </button>
        </div>

        <div className="sp-toolbar-row">
          <div
            className="sp-segmented"
            role="radiogroup"
            aria-label={i18n.t('sidepanel.displayModeAria')}
          >
            {displayModeOptions.map((opt) => (
              <button
                key={opt.mode}
                type="button"
                role="radio"
                aria-checked={displayMode === opt.mode}
                className={`sp-seg-btn ${displayMode === opt.mode ? 'is-active' : ''}`}
                onClick={() => setDisplayMode(opt.mode)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="sp-toolbar-actions">
            <button
              type="button"
              className="sp-mini-btn"
              title={tsMeta.title}
              onClick={handleCycleTimestamp}
            >
              {tsMeta.label}
            </button>
            <button
              type="button"
              className={`sp-mini-btn ${copiedAll ? 'is-copied' : ''}`}
              disabled={!hasEntries || (hasSearch && filterOnlyMatches && visibleEntries.length === 0)}
              title={
                hasSearch && filterOnlyMatches
                  ? i18n.t('sidepanel.copyMatchingTitle')
                  : i18n.t('sidepanel.copyAllTitle')
              }
              onClick={handleCopyAll}
            >
              {copiedAll ? '✓' : i18n.t('common.actions.copy')}
            </button>
            <button
              type="button"
              className="sp-mini-btn"
              disabled={!hasEntries || (hasSearch && filterOnlyMatches && visibleEntries.length === 0)}
              title={
                hasSearch && filterOnlyMatches
                  ? i18n.t('sidepanel.exportMatchingTitle')
                  : i18n.t('sidepanel.exportAllTitle')
              }
              onClick={handleExport}
            >
              {i18n.t('common.actions.export')}
            </button>
            <button
              type="button"
              className="sp-mini-btn sp-mini-danger"
              disabled={!hasEntries}
              title={i18n.t('sidepanel.clearTitle')}
              onClick={handleClear}
            >
              {i18n.t('common.actions.clear')}
            </button>
          </div>
        </div>
      </section>

      <main className="sp-body">
        <div
          ref={listRef}
          className="sp-list"
          role="log"
          aria-live="polite"
          onScroll={handleListScroll}
        >
          {!hasEntries ? (
            <div className="sp-empty">
              {status.state === 'capturing' ? (
                <>
                  <div className="sp-listening-pulse" aria-hidden="true" />
                  <p className="sp-empty-title">
                    {i18n.t('sidepanel.empty.listeningTitle')}
                  </p>
                  <p className="sp-empty-sub">
                    {i18n.t('sidepanel.empty.listeningSub')}
                  </p>
                </>
              ) : status.state === 'loading_models' ? (
                <>
                  <p className="sp-empty-title">
                    {i18n.t('sidepanel.empty.loadingTitle')}
                  </p>
                  <p className="sp-empty-sub">{status.message}</p>
                </>
              ) : (
                <>
                  <p className="sp-empty-title">
                    {i18n.t('sidepanel.empty.idleTitle')}
                  </p>
                  <p className="sp-empty-sub">
                    {i18n.t('sidepanel.empty.idleSub')}
                  </p>
                  <button
                    type="button"
                    className="sp-empty-cta"
                    disabled={isRunning}
                    onClick={() => void handleStartCapture()}
                  >
                    {i18n.t('sidepanel.empty.startCta', [langPairText])}
                  </button>
                </>
              )}
            </div>
          ) : visibleEntries.length === 0 ? (
            <div className="sp-empty">
              <p className="sp-empty-title">
                {i18n.t('sidepanel.empty.noMatchesTitle')}
              </p>
              <p className="sp-empty-sub">
                {i18n.t('sidepanel.empty.noMatchesSub', [trimmedQuery])}
              </p>
              <button
                type="button"
                className="sp-mini-btn"
                onClick={() => setSearchQuery('')}
              >
                {i18n.t('sidepanel.empty.clearSearchBtn')}
              </button>
            </div>
          ) : (
            visibleEntries.map((entry) => (
              <TranscriptRow
                key={entry.id}
                entry={entry}
                displayMode={displayMode}
                timestampFormat={timestampFormat}
                searchQuery={trimmedQuery}
                isMatch={hasSearch && matchIdSet.has(entry.id)}
                isActiveMatch={hasSearch && entry.id === activeMatchEntryId}
                isLatestLive={
                  status.state === 'capturing' && entry.id === latestEntryId
                }
                registerNode={registerNode}
                onCopyEntry={handleCopyEntry}
                isCopied={copiedEntryId === entry.id}
                localeVersion={localeVersion}
              />
            ))
          )}
        </div>

        {showJumpToLatest && (
          <button
            type="button"
            className="sp-jump-btn"
            onClick={handleJumpToLatest}
          >
            ↓{' '}
            {unreadCount > 0
              ? i18n.t('sidepanel.newLines', unreadCount)
              : i18n.t('sidepanel.jumpToLatest')}
          </button>
        )}
      </main>
    </div>
  );
}
