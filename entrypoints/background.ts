import {
  getUILocaleSetting,
  i18n,
  initI18n,
  loadExtensionLocaleBundle,
  sanitizeUILocale,
  subscribeI18n,
} from '@/lib/i18n';
import {
  DEFAULT_OVERLAY_SETTINGS,
  SIDEPANEL_PORT_NAME,
  SUPPORTED_LANGUAGES,
  TOGGLE_CAPTURE_COMMAND,
  toMultilingualModel,
  type CaptureConfig,
  type CaptureState,
  type ExtensionMessage,
  type OverlaySettings,
  type StatusPayload,
  type WhisperModelId,
  type WhisperQuantization,
} from '@/lib/messages';
import {
  MAX_TRANSCRIPT_ENTRIES,
  TRANSCRIPT_STORAGE_KEY,
  createEmptyTranscriptSession,
  getTranscriptSessionMeta,
  normalizeUrlForSession,
  sanitizeTranscriptSession,
  type TranscriptEntry,
  type TranscriptSession,
} from '@/lib/transcript';

const OVERLAY_SETTINGS_STORAGE_KEY = 'overlaySettings';
const CAPTURE_CONFIG_STORAGE_KEY = 'captureConfig';
const CAPTURE_STATUS_STORAGE_KEY = 'captureStatus';
const CAPTURE_SEQ_STORAGE_KEY = 'captureRequestSeq';

const VALID_LANG_CODES = new Set(SUPPORTED_LANGUAGES.map((l) => l.code));
const VALID_MODEL_IDS = new Set<WhisperModelId>([
  'onnx-community/whisper-tiny',
  'onnx-community/whisper-tiny.en',
  'onnx-community/whisper-base',
  'onnx-community/whisper-base.en',
  'onnx-community/whisper-small',
  'onnx-community/whisper-small.en',
]);

const DEFAULT_CONFIG: CaptureConfig = {
  sourceLang: 'en',
  targetLang: 'zh',
  modelId: 'onnx-community/whisper-base',
  quantization: 'auto',
};

let currentStatus: StatusPayload = {
  state: 'idle',
  tabId: null,
  config: DEFAULT_CONFIG,
  message: '',
};

let overlaySettings: OverlaySettings = { ...DEFAULT_OVERLAY_SETTINGS };
let hasLiveConfigUpdate = false;
let hasLiveStatusUpdate = false;
let captureRequestSeq = 0;

let transcriptSession: TranscriptSession = createEmptyTranscriptSession(
  DEFAULT_CONFIG.sourceLang,
  DEFAULT_CONFIG.targetLang,
);
let nextEntryId = 1;
let hasLiveTranscriptUpdate = false;
const sidePanelPorts = new Set<ReturnType<typeof browser.runtime.connect>>();

function sanitizeCaptureConfig(raw: unknown): CaptureConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CONFIG };
  const input = raw as Partial<CaptureConfig>;
  const sourceLang =
    typeof input.sourceLang === 'string' && VALID_LANG_CODES.has(input.sourceLang)
      ? input.sourceLang
      : DEFAULT_CONFIG.sourceLang;
  const targetLang =
    typeof input.targetLang === 'string' && VALID_LANG_CODES.has(input.targetLang)
      ? input.targetLang
      : DEFAULT_CONFIG.targetLang;
  const rawModelId =
    typeof input.modelId === 'string' &&
    VALID_MODEL_IDS.has(input.modelId as WhisperModelId)
      ? (input.modelId as WhisperModelId)
      : DEFAULT_CONFIG.modelId;
  const modelId =
    sourceLang === 'en' ? rawModelId : toMultilingualModel(rawModelId);
  const quantization: WhisperQuantization =
    input.quantization === 'auto' ||
    input.quantization === 'quantized' ||
    input.quantization === 'fp32'
      ? input.quantization
      : DEFAULT_CONFIG.quantization;
  return { sourceLang, targetLang, modelId, quantization };
}

function saveCaptureConfig(config: CaptureConfig) {
  hasLiveConfigUpdate = true;
  currentStatus = {
    ...currentStatus,
    config,
  };
  void browser.storage.local
    .set({ [CAPTURE_CONFIG_STORAGE_KEY]: config })
    .catch(() => {});
}

function sanitizeOverlaySettings(raw: unknown): OverlaySettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_OVERLAY_SETTINGS };
  const input = raw as Partial<OverlaySettings>;
  const displayMode =
    input.displayMode === 'bilingual' ||
    input.displayMode === 'translated' ||
    input.displayMode === 'original'
      ? input.displayMode
      : DEFAULT_OVERLAY_SETTINGS.displayMode;
  const fontSize =
    typeof input.fontSize === 'number' && Number.isFinite(input.fontSize)
      ? Math.min(32, Math.max(14, Math.round(input.fontSize)))
      : DEFAULT_OVERLAY_SETTINGS.fontSize;
  const opacity =
    typeof input.opacity === 'number' && Number.isFinite(input.opacity)
      ? Math.min(0.95, Math.max(0.2, Math.round(input.opacity * 100) / 100))
      : DEFAULT_OVERLAY_SETTINGS.opacity;
  return { displayMode, fontSize, opacity };
}

function sanitizeStoredStatus(
  raw: unknown,
  fallbackConfig: CaptureConfig,
): StatusPayload {
  if (!raw || typeof raw !== 'object') {
    return {
      state: 'idle',
      tabId: null,
      config: fallbackConfig,
      message: i18n.t('status.ready'),
    };
  }
  const input = raw as Partial<StatusPayload>;
  const state: CaptureState =
    input.state === 'idle' ||
    input.state === 'loading_models' ||
    input.state === 'capturing' ||
    input.state === 'error'
      ? input.state
      : 'idle';
  const tabId =
    typeof input.tabId === 'number' && Number.isFinite(input.tabId)
      ? input.tabId
      : null;
  const message =
    typeof input.message === 'string' && input.message.length > 0
      ? input.message
      : i18n.t('status.ready');
  const progress =
    typeof input.progress === 'number' && Number.isFinite(input.progress)
      ? input.progress
      : undefined;
  const device =
    input.device === 'webgpu' || input.device === 'wasm'
      ? input.device
      : undefined;
  return {
    state,
    tabId,
    config: input.config ? sanitizeCaptureConfig(input.config) : fallbackConfig,
    message,
    progress,
    device,
  };
}

function persistStatusNow() {
  void browser.storage.session
    .set({
      [CAPTURE_STATUS_STORAGE_KEY]: currentStatus,
      [CAPTURE_SEQ_STORAGE_KEY]: captureRequestSeq,
    })
    .catch(() => {});
}

const storageReady = Promise.all([
  initI18n().catch(() => {}),
  browser.storage.local
    .get([OVERLAY_SETTINGS_STORAGE_KEY, CAPTURE_CONFIG_STORAGE_KEY])
    .catch(() => ({}) as Record<string, unknown>),
  browser.storage.session
    .get([CAPTURE_STATUS_STORAGE_KEY, CAPTURE_SEQ_STORAGE_KEY])
    .catch(() => ({}) as Record<string, unknown>),
  browser.runtime
    .getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })
    .catch(() => []),
])
  .then(([, localRes, sessionRes, offscreenContexts]) => {
    overlaySettings = sanitizeOverlaySettings(
      localRes[OVERLAY_SETTINGS_STORAGE_KEY],
    );
    const hasSavedConfig = Boolean(localRes[CAPTURE_CONFIG_STORAGE_KEY]);
    const savedConfig = hasSavedConfig
      ? sanitizeCaptureConfig(localRes[CAPTURE_CONFIG_STORAGE_KEY])
      : currentStatus.config;

    const storedSeq = sessionRes[CAPTURE_SEQ_STORAGE_KEY];
    if (
      captureRequestSeq === 0 &&
      typeof storedSeq === 'number' &&
      Number.isFinite(storedSeq)
    ) {
      captureRequestSeq = storedSeq;
    }

    if (!hasLiveStatusUpdate && sessionRes[CAPTURE_STATUS_STORAGE_KEY]) {
      const restored = sanitizeStoredStatus(
        sessionRes[CAPTURE_STATUS_STORAGE_KEY],
        savedConfig,
      );
      const isRestoredActive =
        restored.state === 'capturing' || restored.state === 'loading_models';
      if (isRestoredActive && offscreenContexts.length === 0) {
        currentStatus = {
          state: 'idle',
          tabId: null,
          config: hasLiveConfigUpdate ? currentStatus.config : savedConfig,
          message: i18n.t('status.ready'),
        };
        persistStatusNow();
      } else {
        currentStatus = {
          ...restored,
          config: hasLiveConfigUpdate
            ? currentStatus.config
            : isRestoredActive
              ? restored.config
              : hasSavedConfig
                ? savedConfig
                : restored.config,
        };
      }
      updateBadge(currentStatus.state);
    } else if (!hasLiveConfigUpdate && hasSavedConfig) {
      currentStatus = {
        ...currentStatus,
        config: savedConfig,
      };
    }
  })
  .catch(() => {});

const transcriptReady = browser.storage.session
  .get(TRANSCRIPT_STORAGE_KEY)
  .then((res) => {
    if (hasLiveTranscriptUpdate) return;
    if (res[TRANSCRIPT_STORAGE_KEY]) {
      transcriptSession = sanitizeTranscriptSession(
        res[TRANSCRIPT_STORAGE_KEY],
        currentStatus.config.sourceLang,
        currentStatus.config.targetLang,
      );
      const maxId = transcriptSession.entries.reduce(
        (max, entry) => (entry.id > max ? entry.id : max),
        0,
      );
      nextEntryId = Math.max(nextEntryId, maxId + 1);
    }
  })
  .catch(() => {});

function persistTranscriptNow() {
  void browser.storage.session
    .set({ [TRANSCRIPT_STORAGE_KEY]: transcriptSession })
    .catch(() => {});
}

function broadcastToSidePanel(msg: ExtensionMessage) {
  browser.runtime.sendMessage(msg).catch(() => {
    // Side panel may be closed; ignore receiving end errors
  });
}

function syncTranscriptToSidePanel() {
  broadcastToSidePanel({
    target: 'sidepanel',
    type: 'TRANSCRIPT_SYNC',
    session: transcriptSession,
  });
}

async function hasOpenSidePanel(): Promise<boolean> {
  if (sidePanelPorts.size > 0) return true;
  try {
    const contexts = await browser.runtime.getContexts({
      contextTypes: ['SIDE_PANEL'],
    });
    return contexts.length > 0;
  } catch {
    return false;
  }
}

function sendOverlaySuppressed(tabId: number | null, suppressed: boolean) {
  sendToTab(tabId, {
    target: 'content',
    type: 'SET_OVERLAY_SUPPRESSED',
    suppressed,
  });
}

function broadcastOverlaySettings(senderTabId?: number) {
  const contentMsg: ExtensionMessage = {
    target: 'content',
    type: 'APPLY_OVERLAY_SETTINGS',
    settings: overlaySettings,
  };
  if (currentStatus.tabId !== null) {
    sendToTab(currentStatus.tabId, contentMsg);
  }
  if (typeof senderTabId === 'number' && senderTabId !== currentStatus.tabId) {
    sendToTab(senderTabId, contentMsg);
  }

  const popupMsg: ExtensionMessage = {
    target: 'popup',
    type: 'OVERLAY_SETTINGS_UPDATE',
    settings: overlaySettings,
  };
  browser.runtime.sendMessage(popupMsg).catch(() => {});
}

let creatingOffscreenPromise: Promise<void> | null = null;

async function ensureOffscreenDocument(): Promise<void> {
  if (creatingOffscreenPromise) {
    return creatingOffscreenPromise;
  }

  creatingOffscreenPromise = (async () => {
    const existingContexts = await browser.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
    });

    if (existingContexts.length > 0) return;

    await browser.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
      justification:
        'Capture tab audio for local Whisper speech recognition and Chrome Built-in Translator',
    });
  })();

  try {
    await creatingOffscreenPromise;
  } finally {
    creatingOffscreenPromise = null;
  }
}

function updateBadge(state: CaptureState) {
  if (state === 'capturing') {
    void browser.action.setBadgeText({ text: 'ON' });
    void browser.action.setBadgeBackgroundColor({ color: '#10B981' });
  } else if (state === 'loading_models') {
    void browser.action.setBadgeText({ text: '...' });
    void browser.action.setBadgeBackgroundColor({ color: '#F59E0B' });
  } else if (state === 'error') {
    void browser.action.setBadgeText({ text: 'ERR' });
    void browser.action.setBadgeBackgroundColor({ color: '#EF4444' });
  } else {
    void browser.action.setBadgeText({ text: '' });
  }
}

function broadcastStatus() {
  hasLiveStatusUpdate = true;
  persistStatusNow();
  updateBadge(currentStatus.state);
  const popupMsg: ExtensionMessage = {
    target: 'popup',
    type: 'STATUS_UPDATE',
    status: currentStatus,
  };
  browser.runtime.sendMessage(popupMsg).catch(() => {
    // Popup may be closed; ignore receiving end errors
  });
  broadcastToSidePanel({
    target: 'sidepanel',
    type: 'STATUS_UPDATE',
    status: currentStatus,
  });
}

function sendToTab(tabId: number | null, msg: ExtensionMessage) {
  if (tabId === null) return;
  browser.tabs.sendMessage(tabId, msg).catch(() => {
    // Content script may not be injected on restricted pages (e.g. chrome://)
  });
}

async function getTabPageInfo(
  tabId: number,
): Promise<{ title?: string; url?: string } | undefined> {
  try {
    const res = (await browser.tabs.sendMessage(tabId, {
      target: 'content',
      type: 'GET_PAGE_INFO',
    } satisfies ExtensionMessage)) as { title?: string; url?: string } | undefined;
    return res;
  } catch {
    return undefined;
  }
}

async function formatStartCaptureError(err: unknown): Promise<string> {
  const raw =
    err instanceof Error ? err.message : i18n.t('status.errors.failedToStartCapture');
  if (/not been invoked|activeTab/i.test(raw)) {
    let shortcut = '';
    try {
      const commands = await browser.commands.getAll();
      shortcut =
        commands.find((c) => c.name === TOGGLE_CAPTURE_COMMAND)?.shortcut ?? '';
    } catch {
      shortcut = '';
    }
    return shortcut
      ? i18n.t('status.errors.clickIconOrShortcut', [shortcut])
      : i18n.t('status.errors.clickIcon');
  }
  return raw;
}

async function handleStartCapture(
  tabId: number,
  configOverride?: CaptureConfig,
): Promise<{ ok: boolean; error?: string }> {
  const seq = (captureRequestSeq = Math.max(captureRequestSeq + 1, Date.now()));

  // Request tabCapture streamId immediately before any await so keyboard
  // shortcut / activeTab user activation stays valid in MV3.
  const streamIdPromise = new Promise<string>((resolve, reject) => {
    browser.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
      if (browser.runtime.lastError || !id) {
        reject(
          new Error(
            browser.runtime.lastError?.message ??
              i18n.t('status.errors.failedToGetStreamId'),
          ),
        );
        return;
      }
      resolve(id);
    });
  });
  streamIdPromise.catch(() => {});

  if (configOverride) {
    saveCaptureConfig(sanitizeCaptureConfig(configOverride));
  }

  currentStatus = {
    state: 'loading_models',
    tabId,
    config: currentStatus.config,
    message: i18n.t('status.startingCapture'),
    device: undefined,
  };
  broadcastStatus();

  try {
    const [, , streamId, , tabInfo, pageInfo, sidePanelOpen] = await Promise.all([
      storageReady,
      transcriptReady,
      streamIdPromise,
      ensureOffscreenDocument(),
      browser.tabs.get(tabId).catch(() => undefined),
      getTabPageInfo(tabId),
      hasOpenSidePanel(),
    ]);
    if (seq !== captureRequestSeq) {
      return { ok: false, error: i18n.t('status.cancelled') };
    }

    const config = currentStatus.config;

    const nextTitle = tabInfo?.title || pageInfo?.title || '';
    const nextUrl = tabInfo?.url || pageInfo?.url || '';
    const sameTab = transcriptSession.tabId === tabId;
    const samePage =
      !transcriptSession.tabUrl ||
      !nextUrl ||
      normalizeUrlForSession(transcriptSession.tabUrl) ===
        normalizeUrlForSession(nextUrl);

    hasLiveTranscriptUpdate = true;
    if (transcriptSession.entries.length === 0 || !sameTab || !samePage) {
      transcriptSession = {
        sessionId: transcriptSession.sessionId + 1,
        startedAt: Date.now(),
        tabId,
        tabTitle: nextTitle,
        tabUrl: nextUrl,
        sourceLang: config.sourceLang,
        targetLang: config.targetLang,
        entries: [],
      };
    } else {
      transcriptSession = {
        ...transcriptSession,
        startedAt: transcriptSession.startedAt ?? Date.now(),
        tabId,
        tabTitle: nextTitle || transcriptSession.tabTitle,
        tabUrl: nextUrl || transcriptSession.tabUrl,
        sourceLang: config.sourceLang,
        targetLang: config.targetLang,
      };
    }
    persistTranscriptNow();
    syncTranscriptToSidePanel();

    sendToTab(tabId, {
      target: 'content',
      type: 'APPLY_OVERLAY_SETTINGS',
      settings: overlaySettings,
    });
    sendOverlaySuppressed(tabId, sidePanelOpen);

    const startMsg: ExtensionMessage = {
      target: 'offscreen',
      type: 'START_CAPTURE',
      streamId,
      tabId,
      config,
      sessionId: seq,
    };
    await browser.runtime.sendMessage(startMsg);
    return { ok: true };
  } catch (err) {
    if (seq !== captureRequestSeq) {
      return { ok: false, error: i18n.t('status.cancelled') };
    }
    const message = await formatStartCaptureError(err);
    if (seq !== captureRequestSeq) {
      return { ok: false, error: i18n.t('status.cancelled') };
    }
    currentStatus = {
      ...currentStatus,
      state: 'error',
      tabId: null,
      message,
    };
    broadcastStatus();
    return { ok: false, error: message };
  }
}

async function handleStopCapture() {
  const seq = (captureRequestSeq = Math.max(captureRequestSeq + 1, Date.now()));
  await storageReady;
  if (seq !== captureRequestSeq) return;
  const prevTabId = currentStatus.tabId;

  const stopMsg: ExtensionMessage = {
    target: 'offscreen',
    type: 'STOP_CAPTURE',
  };
  await browser.runtime.sendMessage(stopMsg).catch(() => {});
  if (seq !== captureRequestSeq) return;

  sendToTab(prevTabId, {
    target: 'content',
    type: 'CLEAR_SUBTITLE',
  });

  currentStatus = {
    ...currentStatus,
    state: 'idle',
    tabId: null,
    message: i18n.t('status.stopped'),
    progress: undefined,
    device: undefined,
  };
  persistTranscriptNow();
  broadcastStatus();
}

export default defineBackground(() => {
  void initI18n().then(() => {
    if (!hasLiveStatusUpdate && !currentStatus.message) {
      currentStatus = {
        ...currentStatus,
        message: i18n.t('status.ready'),
      };
    }
  });

  subscribeI18n(() => {
    const syncOffscreenMsg: ExtensionMessage = {
      target: 'offscreen',
      type: 'SET_UI_LOCALE',
      locale: getUILocaleSetting(),
    };
    browser.runtime.sendMessage(syncOffscreenMsg).catch(() => {});

    void storageReady.then(() => {
      if (currentStatus.state === 'idle') {
        currentStatus = {
          ...currentStatus,
          message: i18n.t('status.ready'),
        };
        broadcastStatus();
      }
    });
  });

  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== SIDEPANEL_PORT_NAME) return;
    sidePanelPorts.add(port);
    void storageReady.then(() => {
      if (sidePanelPorts.has(port)) {
        sendOverlaySuppressed(currentStatus.tabId, true);
      }
    });
    port.onDisconnect.addListener(() => {
      sidePanelPorts.delete(port);
      if (sidePanelPorts.size === 0) {
        void storageReady.then(() => {
          if (sidePanelPorts.size === 0) {
            sendOverlaySuppressed(currentStatus.tabId, false);
          }
        });
      }
    });
  });

  browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
    const nextTitle =
      typeof changeInfo.title === 'string' ? changeInfo.title.trim() : '';
    const nextUrl =
      typeof changeInfo.url === 'string' ? changeInfo.url.trim() : '';
    if (!nextTitle && !nextUrl) return;
    void transcriptReady.then(() => {
      if (tabId !== transcriptSession.tabId) return;
      const updatedTitle = nextTitle || transcriptSession.tabTitle;
      const updatedUrl = nextUrl || transcriptSession.tabUrl;
      if (
        updatedTitle !== transcriptSession.tabTitle ||
        updatedUrl !== transcriptSession.tabUrl
      ) {
        transcriptSession = {
          ...transcriptSession,
          tabTitle: updatedTitle,
          tabUrl: updatedUrl,
        };
        persistTranscriptNow();
        broadcastToSidePanel({
          target: 'sidepanel',
          type: 'TRANSCRIPT_META_UPDATE',
          meta: getTranscriptSessionMeta(transcriptSession),
        });
      }
    });
  });

  browser.commands.onCommand.addListener((command, tab) => {
    if (command !== TOGGLE_CAPTURE_COMMAND) return;
    void storageReady.then(async () => {
      if (
        currentStatus.state === 'capturing' ||
        currentStatus.state === 'loading_models'
      ) {
        await handleStopCapture();
        return;
      }

      if (typeof tab?.id === 'number') {
        await handleStartCapture(tab.id);
        return;
      }

      try {
        const [activeTab] = await browser.tabs.query({
          active: true,
          currentWindow: true,
        });
        if (typeof activeTab?.id === 'number') {
          await handleStartCapture(activeTab.id);
        }
      } catch {
        // Ignore tab query errors
      }
    });
  });

  browser.tabs.onRemoved.addListener((removedTabId) => {
    void storageReady.then(() => {
      if (currentStatus.tabId === removedTabId && currentStatus.state !== 'idle') {
        void handleStopCapture();
      }
    });
  });

  browser.runtime.onMessage.addListener((rawMsg: unknown, sender, sendResponse) => {
    const msg = rawMsg as ExtensionMessage | undefined;
    if (!msg || msg.target !== 'background') return;

    switch (msg.type) {
      case 'GET_STATUS': {
        void storageReady.then(() => {
          sendResponse(currentStatus);
        });
        return true;
      }
      case 'UPDATE_CAPTURE_CONFIG': {
        saveCaptureConfig(sanitizeCaptureConfig(msg.config));
        sendResponse(currentStatus.config);
        return;
      }
      case 'GET_OVERLAY_SETTINGS': {
        void storageReady.then(() => {
          sendResponse(overlaySettings);
        });
        return true;
      }
      case 'UPDATE_OVERLAY_SETTINGS': {
        overlaySettings = sanitizeOverlaySettings(msg.settings);
        void browser.storage.local
          .set({ [OVERLAY_SETTINGS_STORAGE_KEY]: overlaySettings })
          .catch(() => {});
        broadcastOverlaySettings(sender.tab?.id);
        sendResponse(overlaySettings);
        return;
      }
      case 'GET_TRANSCRIPT': {
        void transcriptReady.then(() => {
          sendResponse(transcriptSession);
        });
        return true;
      }
      case 'CLEAR_TRANSCRIPT': {
        hasLiveTranscriptUpdate = true;
        const isActive =
          currentStatus.state === 'capturing' ||
          currentStatus.state === 'loading_models';
        transcriptSession = {
          ...transcriptSession,
          sessionId: transcriptSession.sessionId + 1,
          startedAt: isActive ? Date.now() : null,
          entries: [],
        };
        persistTranscriptNow();
        syncTranscriptToSidePanel();
        sendResponse(transcriptSession);
        return;
      }
      case 'GET_OVERLAY_SUPPRESSED': {
        void hasOpenSidePanel().then((suppressed) => {
          sendResponse({ suppressed });
        });
        return true;
      }
      case 'GET_I18N_BUNDLE': {
        const sanitized = sanitizeUILocale(msg.locale);
        if (sanitized === 'auto') {
          sendResponse({ messages: null });
          return;
        }
        void loadExtensionLocaleBundle(sanitized)
          .then((messages) => sendResponse({ messages }))
          .catch(() => sendResponse({ messages: null }));
        return true;
      }
      case 'GET_UI_LOCALE': {
        void initI18n()
          .then(() => sendResponse({ locale: getUILocaleSetting() }))
          .catch(() => sendResponse({ locale: 'auto' }));
        return true;
      }
      case 'OPEN_SIDE_PANEL': {
        const windowId =
          typeof msg.windowId === 'number'
            ? msg.windowId
            : sender.tab?.windowId;
        if (typeof windowId !== 'number') {
          sendResponse({ ok: false, error: i18n.t('status.errors.noTargetWindow') });
          return;
        }
        void browser.sidePanel
          .open({ windowId })
          .then(() => {
            sendOverlaySuppressed(currentStatus.tabId, true);
            if (
              typeof sender.tab?.id === 'number' &&
              sender.tab.id !== currentStatus.tabId
            ) {
              sendOverlaySuppressed(sender.tab.id, true);
            }
            sendResponse({ ok: true });
          })
          .catch((err: unknown) => {
            const error =
              err instanceof Error
                ? err.message
                : i18n.t('status.errors.failedToOpenSidePanel');
            console.warn('[AnySub Background] sidePanel.open failed:', error);
            sendResponse({ ok: false, error });
          });
        return true;
      }
      case 'PAGE_META_UPDATE': {
        const senderTabId = sender.tab?.id;
        if (typeof senderTabId !== 'number') return;
        const nextTitle = msg.title.trim();
        const nextUrl = msg.url.trim();
        if (!nextTitle && !nextUrl) return;
        void transcriptReady.then(() => {
          if (senderTabId !== transcriptSession.tabId) return;
          const updatedTitle = nextTitle || transcriptSession.tabTitle;
          const updatedUrl = nextUrl || transcriptSession.tabUrl;
          if (
            updatedTitle !== transcriptSession.tabTitle ||
            updatedUrl !== transcriptSession.tabUrl
          ) {
            transcriptSession = {
              ...transcriptSession,
              tabTitle: updatedTitle,
              tabUrl: updatedUrl,
            };
            persistTranscriptNow();
            broadcastToSidePanel({
              target: 'sidepanel',
              type: 'TRANSCRIPT_META_UPDATE',
              meta: getTranscriptSessionMeta(transcriptSession),
            });
          }
        });
        return;
      }
      case 'START_CAPTURE_REQUEST': {
        void handleStartCapture(msg.tabId, msg.config).then((result) => {
          sendResponse(result);
        });
        return true;
      }
      case 'STOP_CAPTURE_REQUEST': {
        void handleStopCapture().then(() => {
          sendResponse({ ok: true });
        });
        return true;
      }
      case 'RESET_OFFSCREEN_MODELS': {
        if (msg.scope === 'whisper' || msg.scope === 'all') {
          currentStatus = {
            ...currentStatus,
            device: undefined,
          };
          broadcastStatus();
        }
        const resetMsg: ExtensionMessage = {
          target: 'offscreen',
          type: 'RESET_MODELS',
          scope: msg.scope,
        };
        void browser.runtime
          .sendMessage(resetMsg)
          .catch(() => {})
          .finally(() => sendResponse({ ok: true }));
        return true;
      }
      case 'OFFSCREEN_STATUS': {
        void storageReady.then(() => {
          if (
            typeof msg.sessionId === 'number' &&
            msg.sessionId !== captureRequestSeq
          ) {
            return;
          }
          const isTerminal = msg.state === 'idle' || msg.state === 'error';
          currentStatus = {
            ...currentStatus,
            state: msg.state,
            message: msg.message,
            progress: msg.progress,
            device: isTerminal ? undefined : (msg.device ?? currentStatus.device),
            tabId: msg.state === 'idle' ? null : currentStatus.tabId,
          };
          broadcastStatus();
        });
        return;
      }
      case 'SUBTITLE_RESULT': {
        void Promise.all([storageReady, transcriptReady]).then(() => {
          if (
            typeof msg.sessionId === 'number' &&
            msg.sessionId !== captureRequestSeq
          ) {
            return;
          }

          sendToTab(msg.tabId, {
            target: 'content',
            type: 'RENDER_SUBTITLE',
            original: msg.original,
            translated: msg.translated,
          });

          const now = Date.now();
          hasLiveTranscriptUpdate = true;
          if (transcriptSession.startedAt === null) {
            transcriptSession = {
              ...transcriptSession,
              startedAt: now,
              tabId: msg.tabId,
              sourceLang: currentStatus.config.sourceLang,
              targetLang: currentStatus.config.targetLang,
            };
          }

          const entry: TranscriptEntry = {
            id: nextEntryId++,
            timestamp: now,
            elapsedMs: Math.max(0, now - (transcriptSession.startedAt ?? now)),
            original: msg.original,
            translated: msg.translated,
            sourceLang: currentStatus.config.sourceLang,
            targetLang: currentStatus.config.targetLang,
          };

          transcriptSession.entries.push(entry);
          if (transcriptSession.entries.length > MAX_TRANSCRIPT_ENTRIES) {
            transcriptSession.entries.splice(
              0,
              transcriptSession.entries.length - MAX_TRANSCRIPT_ENTRIES,
            );
          }
          persistTranscriptNow();

          broadcastToSidePanel({
            target: 'sidepanel',
            type: 'TRANSCRIPT_APPEND',
            entry,
            meta: getTranscriptSessionMeta(transcriptSession),
          });
        });
        return;
      }
      case 'AUDIO_LEVEL': {
        sendToTab(msg.tabId, {
          target: 'content',
          type: 'AUDIO_LEVEL',
          level: msg.level,
        });
        if (sidePanelPorts.size > 0) {
          broadcastToSidePanel({
            target: 'sidepanel',
            type: 'AUDIO_LEVEL',
            level: msg.level,
          });
        }
        return;
      }
    }
  });
});
