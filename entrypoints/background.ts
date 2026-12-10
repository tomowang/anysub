import type {
  CaptureConfig,
  CaptureState,
  ExtensionMessage,
  StatusPayload,
} from '@/lib/messages';

const DEFAULT_CONFIG: CaptureConfig = {
  sourceLang: 'en',
  targetLang: 'zh',
  modelId: 'onnx-community/whisper-base',
};

let currentStatus: StatusPayload = {
  state: 'idle',
  tabId: null,
  config: DEFAULT_CONFIG,
  message: 'Ready',
};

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
  };
  broadcastStatus();

  try {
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
  };
  broadcastStatus();
}

export default defineBackground(() => {
  browser.tabs.onRemoved.addListener((removedTabId) => {
    if (currentStatus.tabId === removedTabId && currentStatus.state !== 'idle') {
      void handleStopCapture();
    }
  });

  browser.runtime.onMessage.addListener((rawMsg: unknown, _sender, sendResponse) => {
    const msg = rawMsg as ExtensionMessage | undefined;
    if (!msg || msg.target !== 'background') return;

    switch (msg.type) {
      case 'GET_STATUS': {
        sendResponse(currentStatus);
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
        currentStatus = {
          ...currentStatus,
          state: msg.state,
          message: msg.message,
          progress: msg.progress,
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
