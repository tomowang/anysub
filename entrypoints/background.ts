import {
  DEFAULT_OVERLAY_SETTINGS,
  TOGGLE_OVERLAY_COMMAND,
  type CaptureConfig,
  type CaptureState,
  type ExtensionMessage,
  type OverlaySettings,
  type StatusPayload,
} from '@/lib/messages';

const OVERLAY_SETTINGS_STORAGE_KEY = 'overlaySettings';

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
  message: 'Ready',
};

let overlaySettings: OverlaySettings = { ...DEFAULT_OVERLAY_SETTINGS };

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

const settingsReady = browser.storage.local
  .get(OVERLAY_SETTINGS_STORAGE_KEY)
  .then((res) => {
    overlaySettings = sanitizeOverlaySettings(res[OVERLAY_SETTINGS_STORAGE_KEY]);
  })
  .catch(() => {});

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

async function ensureOffscreenDocument(): Promise<void> {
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
  updateBadge(currentStatus.state);
  const msg: ExtensionMessage = {
    target: 'popup',
    type: 'STATUS_UPDATE',
    status: currentStatus,
  };
  browser.runtime.sendMessage(msg).catch(() => {
    // Popup may be closed; ignore receiving end errors
  });
}

function sendToTab(tabId: number | null, msg: ExtensionMessage) {
  if (tabId === null) return;
  browser.tabs.sendMessage(tabId, msg).catch(() => {
    // Content script may not be injected on restricted pages (e.g. chrome://)
  });
}

async function handleStartCapture(tabId: number, config: CaptureConfig) {
  currentStatus = {
    state: 'loading_models',
    tabId,
    config,
    message: 'Starting audio capture...',
    device: undefined,
  };
  broadcastStatus();

  try {
    await settingsReady;
    sendToTab(tabId, {
      target: 'content',
      type: 'APPLY_OVERLAY_SETTINGS',
      settings: overlaySettings,
    });

    await ensureOffscreenDocument();

    const streamId = await new Promise<string>((resolve, reject) => {
      browser.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
        if (browser.runtime.lastError || !id) {
          reject(
            new Error(
              browser.runtime.lastError?.message ??
                'Failed to get tab media stream ID',
            ),
          );
          return;
        }
        resolve(id);
      });
    });

    const startMsg: ExtensionMessage = {
      target: 'offscreen',
      type: 'START_CAPTURE',
      streamId,
      tabId,
      config,
    };
    await browser.runtime.sendMessage(startMsg);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to start capture';
    currentStatus = {
      ...currentStatus,
      state: 'error',
      message,
    };
    broadcastStatus();
  }
}

async function handleStopCapture() {
  const prevTabId = currentStatus.tabId;

  const stopMsg: ExtensionMessage = {
    target: 'offscreen',
    type: 'STOP_CAPTURE',
  };
  await browser.runtime.sendMessage(stopMsg).catch(() => {});

  sendToTab(prevTabId, {
    target: 'content',
    type: 'CLEAR_SUBTITLE',
  });

  currentStatus = {
    ...currentStatus,
    state: 'idle',
    tabId: null,
    message: 'Stopped',
    progress: undefined,
    device: undefined,
  };
  broadcastStatus();
}

export default defineBackground(() => {
  browser.commands.onCommand.addListener((command) => {
    if (command !== TOGGLE_OVERLAY_COMMAND) return;
    if (currentStatus.state === 'idle' || currentStatus.tabId === null) return;
    sendToTab(currentStatus.tabId, {
      target: 'content',
      type: 'TOGGLE_OVERLAY',
    });
  });

  browser.tabs.onRemoved.addListener((removedTabId) => {
    if (currentStatus.tabId === removedTabId && currentStatus.state !== 'idle') {
      void handleStopCapture();
    }
  });

  browser.runtime.onMessage.addListener((rawMsg: unknown, sender, sendResponse) => {
    const msg = rawMsg as ExtensionMessage | undefined;
    if (!msg || msg.target !== 'background') return;

    switch (msg.type) {
      case 'GET_STATUS': {
        sendResponse(currentStatus);
        return;
      }
      case 'GET_OVERLAY_SETTINGS': {
        void settingsReady.then(() => {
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
      case 'START_CAPTURE_REQUEST': {
        void handleStartCapture(msg.tabId, msg.config).then(() => {
          sendResponse({ ok: true });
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
        return;
      }
      case 'SUBTITLE_RESULT': {
        sendToTab(msg.tabId, {
          target: 'content',
          type: 'RENDER_SUBTITLE',
          original: msg.original,
          translated: msg.translated,
        });
        return;
      }
      case 'AUDIO_LEVEL': {
        sendToTab(msg.tabId, {
          target: 'content',
          type: 'AUDIO_LEVEL',
          level: msg.level,
        });
        return;
      }
    }
  });
});
