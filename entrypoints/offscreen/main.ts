import { pipeline, env } from '@huggingface/transformers';
import { i18n, initI18n, sanitizeUILocale, syncUILocale } from '@/lib/i18n';
import {
  getWhisperLanguageName,
  isChineseScriptPair,
  isEnglishOnlyModel,
  type CaptureConfig,
  type CaptureState,
  type ExtensionMessage,
  type InferenceDevice,
  type WhisperModelId,
  type WhisperQuantization,
} from '@/lib/messages';
import { normalizeChineseScript } from '@/lib/chinese';
import { SileroVADChunker } from '@/lib/vad';

const ORT_WASM_PATHS = new URL(
  '/ort/',
  browser.runtime.getURL('/offscreen.html'),
).href;
const VAD_MODEL_URL = new URL(
  '/vad/silero_vad_v5.onnx',
  browser.runtime.getURL('/offscreen.html'),
).href;

// Configure Transformers.js for MV3 extension environment
env.allowLocalModels = false;
env.useBrowserCache = true;
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.wasmPaths = ORT_WASM_PATHS;
}

type ASRResult = { text?: string } | Array<{ text?: string }>;
type ASRPipeline = ((
  audio: Float32Array,
  options?: Record<string, unknown>,
) => Promise<ASRResult>) & {
  dispose?: () => Promise<void> | void;
};

const MAX_VAD_FRAMES_QUEUED = 200; // ~6.4s safety cap
const MAX_PENDING_SEGMENTS = 3; // Cap queued sentences to keep live latency low
const MAX_CONSECUTIVE_SPEECH_ERRORS = 3;
const SILENCE_RMS_THRESHOLD = 0.005;
const AUDIO_LEVEL_INTERVAL_MS = 80;

const i18nReady = initI18n();

let vad: SileroVADChunker | null = null;
let transcriber: ASRPipeline | null = null;
let loadedModelKey: string | null = null;
let activeDevice: InferenceDevice | null = null;

let translator: ChromeTranslator | null = null;
let loadedLangPair: string | null = null;

let audioCtx: AudioContext | null = null;
let mediaStream: MediaStream | null = null;
let workletNode: AudioWorkletNode | null = null;

let vadFrameQueue: Float32Array[] = [];
let isRunningVad = false;

let speechSegmentQueue: Float32Array[] = [];
let isTranscribing = false;
let consecutiveSpeechErrors = 0;

let isCapturing = false;
let captureSessionId = 0;
let activeBackgroundSessionId: number | undefined;
let activeTabId: number | null = null;
let activeConfig: CaptureConfig | null = null;
let lastAudioLevelSentAt = 0;
let peakRmsSinceLastEmit = 0;
let wasAudioActive = false;

async function disposePipeline(p: ASRPipeline | null) {
  if (!p?.dispose) return;
  try {
    await p.dispose();
  } catch {
    // Ignore disposal errors
  }
}

function notifyStatus(
  state: CaptureState,
  message: string,
  progress?: number,
  device?: InferenceDevice,
  bgSessionId = activeBackgroundSessionId,
) {
  const msg: ExtensionMessage = {
    target: 'background',
    type: 'OFFSCREEN_STATUS',
    state,
    message,
    progress,
    device,
    sessionId: bgSessionId,
  };
  browser.runtime.sendMessage(msg).catch(() => {});
}

async function hasWebGPU(): Promise<boolean> {
  try {
    const nav = navigator as Navigator & {
      gpu?: { requestAdapter(): Promise<unknown> };
    };
    if (!nav.gpu) return false;
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function initVAD() {
  if (vad) {
    vad.reset();
    return;
  }

  notifyStatus('loading_models', i18n.t('status.loadingVad'));
  vad = await SileroVADChunker.create({
    modelUrl: VAD_MODEL_URL,
    wasmPaths: ORT_WASM_PATHS,
  });
}

type WhisperDtype =
  | 'fp32'
  | 'q8'
  | 'q4'
  | { encoder_model: 'fp32'; decoder_model_merged: 'q4' };

function resolveWhisperDtype(
  device: InferenceDevice,
  quantization: WhisperQuantization,
): WhisperDtype {
  if (quantization === 'fp32') return 'fp32';
  if (quantization === 'quantized') return 'q4';
  return device === 'webgpu'
    ? { encoder_model: 'fp32', decoder_model_merged: 'q4' }
    : 'q8';
}

async function initWhisper(
  modelId: WhisperModelId,
  quantization: WhisperQuantization,
  sessionId: number,
) {
  const modelKey = `${modelId}:${quantization}`;
  const shortModelName = modelId.split('/').pop() ?? modelId;
  if (transcriber && loadedModelKey === modelKey && activeDevice) {
    notifyStatus(
      'loading_models',
      i18n.t('status.usingCachedWhisper', [
        shortModelName,
        activeDevice.toUpperCase(),
      ]),
      undefined,
      activeDevice,
    );
    return;
  }

  await disposePipeline(transcriber);
  transcriber = null;
  loadedModelKey = null;
  activeDevice = null;

  const useWebGPU = await hasWebGPU();
  if (sessionId !== captureSessionId) return;
  let attemptDevice: InferenceDevice = useWebGPU ? 'webgpu' : 'wasm';
  notifyStatus(
    'loading_models',
    i18n.t('status.loadingWhisper', [
      shortModelName,
      attemptDevice.toUpperCase(),
    ]),
    0,
    attemptDevice,
  );

  const progressCallback = (info: {
    status?: string;
    progress?: number;
    file?: string;
  }) => {
    if (sessionId !== captureSessionId) return;
    if (info.status === 'progress' && typeof info.progress === 'number') {
      const fileName =
        info.file?.split('/').pop() ?? i18n.t('status.weightsFallback');
      const pct = Math.round(info.progress);
      notifyStatus(
        'loading_models',
        i18n.t('status.downloadingFile', [fileName, String(pct)]),
        pct,
        attemptDevice,
      );
    }
  };

  let loadedPipeline: ASRPipeline;
  try {
    loadedPipeline = (await pipeline('automatic-speech-recognition', modelId, {
      device: attemptDevice,
      dtype: resolveWhisperDtype(attemptDevice, quantization),
      progress_callback: progressCallback,
    })) as unknown as ASRPipeline;
  } catch (err) {
    if (attemptDevice === 'webgpu') {
      if (sessionId !== captureSessionId) return;
      console.warn('WebGPU init failed, falling back to WASM:', err);
      attemptDevice = 'wasm';
      notifyStatus(
        'loading_models',
        i18n.t('status.webgpuFallback'),
        undefined,
        'wasm',
      );
      loadedPipeline = (await pipeline('automatic-speech-recognition', modelId, {
        device: 'wasm',
        dtype: resolveWhisperDtype('wasm', quantization),
        progress_callback: progressCallback,
      })) as unknown as ASRPipeline;
    } else {
      throw err;
    }
  }

  if (sessionId !== captureSessionId) {
    await disposePipeline(loadedPipeline);
    return;
  }

  transcriber = loadedPipeline;
  loadedModelKey = modelKey;
  activeDevice = attemptDevice;
}

async function initTranslator(
  sourceLang: string,
  targetLang: string,
  sessionId: number,
) {
  if (sourceLang === targetLang || isChineseScriptPair(sourceLang, targetLang)) {
    translator?.destroy();
    translator = null;
    loadedLangPair = null;
    return;
  }

  const pairKey = `${sourceLang}->${targetLang}`;
  if (translator && loadedLangPair === pairKey) return;

  const TranslatorAPI = window.Translator;
  if (!TranslatorAPI) {
    throw new Error(i18n.t('status.errors.translatorUnavailable'));
  }

  const availability = await TranslatorAPI.availability({
    sourceLanguage: sourceLang,
    targetLanguage: targetLang,
  });
  if (sessionId !== captureSessionId) return;

  if (availability === 'unavailable') {
    throw new Error(
      i18n.t('status.errors.pairUnsupported', [
        sourceLang.toUpperCase(),
        targetLang.toUpperCase(),
      ]),
    );
  }

  notifyStatus(
    'loading_models',
    i18n.t('status.initializingTranslator', [sourceLang, targetLang]),
  );

  translator?.destroy();
  translator = null;
  loadedLangPair = null;
  let created: ChromeTranslator;
  try {
    created = await TranslatorAPI.create({
      sourceLanguage: sourceLang,
      targetLanguage: targetLang,
      monitor(m) {
        m.addEventListener('downloadprogress', (e) => {
          if (sessionId !== captureSessionId) return;
          const pct = Math.round(e.loaded * 100);
          notifyStatus(
            'loading_models',
            i18n.t('status.downloadingTranslatorModel', [String(pct)]),
            pct,
          );
        });
      },
    });
  } catch (err) {
    if (availability === 'downloadable') {
      throw new Error(
        i18n.t('status.errors.translatorPackNeedsDownload', [
          sourceLang,
          targetLang,
        ]),
      );
    }
    throw err;
  }

  if (sessionId !== captureSessionId) {
    created.destroy();
    return;
  }

  translator = created;
  loadedLangPair = pairKey;
}

function computeRMS(samples: Float32Array): number {
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] ?? 0;
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / samples.length);
}

function emitAudioLevelIfDue(frame: Float32Array) {
  const rms = computeRMS(frame);
  if (rms > peakRmsSinceLastEmit) {
    peakRmsSinceLastEmit = rms;
  }

  const now = performance.now();
  if (now - lastAudioLevelSentAt < AUDIO_LEVEL_INTERVAL_MS) return;

  const peak = peakRmsSinceLastEmit;
  peakRmsSinceLastEmit = 0;
  lastAudioLevelSentAt = now;

  const level =
    peak < SILENCE_RMS_THRESHOLD
      ? 0
      : Math.min(1, Math.pow((peak - SILENCE_RMS_THRESHOLD) / 0.12, 0.6));

  if ((level > 0 || wasAudioActive) && activeTabId !== null) {
    wasAudioActive = level > 0;
    const msg: ExtensionMessage = {
      target: 'background',
      type: 'AUDIO_LEVEL',
      tabId: activeTabId,
      level,
    };
    browser.runtime.sendMessage(msg).catch(() => {});
  }
}

function isHallucinationOrEmpty(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return true;
  // Filter pure bracketed non-speech tokens like [BLANK_AUDIO], (music), [Music]
  if (/^[\[\(].*[\]\)]$/.test(cleaned)) return true;
  return false;
}

/**
 * Sequentially feed 512-sample (32ms) frames into Silero VAD to preserve RNN
 * state ordering and emit sentence-bounded speech segments.
 */
async function drainVadQueue() {
  if (isRunningVad || !vad || !isCapturing) return;
  const sessionId = captureSessionId;
  isRunningVad = true;

  try {
    while (
      isCapturing &&
      sessionId === captureSessionId &&
      vadFrameQueue.length > 0 &&
      vad
    ) {
      const frame = vadFrameQueue.shift();
      if (!frame) break;

      const segment = await vad.processFrame(frame);
      if (segment && isCapturing && sessionId === captureSessionId) {
        speechSegmentQueue.push(segment);
        if (speechSegmentQueue.length > MAX_PENDING_SEGMENTS) {
          speechSegmentQueue.shift();
        }
        void drainSpeechQueue();
      }
    }
  } catch (err) {
    console.error('[AnySub Offscreen] VAD processing error:', err);
  } finally {
    isRunningVad = false;
    if (isCapturing && vadFrameQueue.length > 0) {
      void drainVadQueue();
    }
  }
}

/**
 * Sequentially transcribe VAD-chunked speech segments with Whisper and
 * translate them with Chrome Built-in Translator.
 */
async function drainSpeechQueue() {
  if (
    isTranscribing ||
    !isCapturing ||
    !transcriber ||
    !activeConfig ||
    activeTabId === null
  ) {
    return;
  }

  const sessionId = captureSessionId;
  const bgSessionId = activeBackgroundSessionId;
  isTranscribing = true;

  try {
    while (
      isCapturing &&
      sessionId === captureSessionId &&
      speechSegmentQueue.length > 0 &&
      activeConfig &&
      activeTabId !== null
    ) {
      const currentTranscriber = transcriber as ASRPipeline | null;
      if (!currentTranscriber) break;

      const segment = speechSegmentQueue.shift();
      if (!segment) break;

      if (computeRMS(segment) < SILENCE_RMS_THRESHOLD) {
        continue;
      }

      const tabId = activeTabId;
      const config = activeConfig;
      const currentTranslator = translator;

      const asrOptions: Record<string, unknown> = {
        no_repeat_ngram_size: 3,
      };
      if (!isEnglishOnlyModel(config.modelId)) {
        asrOptions.language = getWhisperLanguageName(config.sourceLang);
        asrOptions.task = 'transcribe';
      }

      const asrRaw = await currentTranscriber(segment, asrOptions);
      if (!isCapturing || sessionId !== captureSessionId) break;

      const rawText =
        (Array.isArray(asrRaw) ? asrRaw[0]?.text : asrRaw.text)?.trim() ?? '';

      if (isHallucinationOrEmpty(rawText)) continue;

      const originalText = normalizeChineseScript(rawText, config.sourceLang);

      let translatedText = originalText;
      if (isChineseScriptPair(config.sourceLang, config.targetLang)) {
        translatedText = normalizeChineseScript(originalText, config.targetLang);
      } else if (currentTranslator && config.sourceLang !== config.targetLang) {
        translatedText = (await currentTranslator.translate(originalText)).trim();
      }

      if (!isCapturing || sessionId !== captureSessionId) break;

      const msg: ExtensionMessage = {
        target: 'background',
        type: 'SUBTITLE_RESULT',
        tabId,
        original: originalText,
        translated: translatedText,
        sessionId: bgSessionId,
      };
      consecutiveSpeechErrors = 0;
      await browser.runtime.sendMessage(msg);
    }
  } catch (err) {
    console.error('[AnySub Offscreen] Inference/translation error:', err);
    if (isCapturing && sessionId === captureSessionId) {
      consecutiveSpeechErrors += 1;
      if (consecutiveSpeechErrors >= MAX_CONSECUTIVE_SPEECH_ERRORS) {
        const message =
          err instanceof Error
            ? i18n.t('status.errors.transcriptionFailed', [err.message])
            : i18n.t('status.errors.repeatedSpeechErrors');
        await stopCapture(false);
        notifyStatus('error', message, undefined, undefined, bgSessionId);
      }
    }
  } finally {
    isTranscribing = false;
    if (isCapturing && speechSegmentQueue.length > 0) {
      void drainSpeechQueue();
    }
  }
}

async function teardownCaptureState() {
  isCapturing = false;
  activeTabId = null;
  activeConfig = null;
  lastAudioLevelSentAt = 0;
  peakRmsSinceLastEmit = 0;
  wasAudioActive = false;
  vadFrameQueue = [];
  speechSegmentQueue = [];
  consecutiveSpeechErrors = 0;
  vad?.reset();

  if (workletNode) {
    workletNode.port.onmessage = null;
    workletNode.disconnect();
    workletNode = null;
  }

  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }

  const ctxToClose = audioCtx;
  audioCtx = null;
  if (ctxToClose) {
    await ctxToClose.close().catch(() => {});
  }
}

async function stopCapture(emitIdle = true) {
  const prevBgSessionId = activeBackgroundSessionId;
  captureSessionId += 1;
  activeBackgroundSessionId = undefined;
  await teardownCaptureState();

  if (emitIdle) {
    notifyStatus(
      'idle',
      i18n.t('status.stopped'),
      undefined,
      undefined,
      prevBgSessionId,
    );
  }
}

async function startCapture(
  streamId: string,
  tabId: number,
  config: CaptureConfig,
  bgSessionId?: number,
) {
  const sessionId = ++captureSessionId;
  activeBackgroundSessionId = bgSessionId;
  const isStale = () => sessionId !== captureSessionId;

  await teardownCaptureState();
  await i18nReady;
  if (isStale()) return;

  try {
    // Consume the tabCapture streamId immediately before downloading models,
    // because Chrome's single-use streamId expires if left unused during downloads.
    const constraints = {
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId,
        },
      },
      video: false,
    } as unknown as MediaStreamConstraints;

    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    if (isStale()) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    mediaStream = stream;

    const ctx = new AudioContext();
    audioCtx = ctx;
    const source = ctx.createMediaStreamSource(stream);

    // Crucial: connect back to destination immediately so the user still hears
    // the tab audio while models load and during capture.
    source.connect(ctx.destination);

    await initTranslator(config.sourceLang, config.targetLang, sessionId);
    if (isStale()) return;

    await initVAD();
    if (isStale()) return;

    await initWhisper(config.modelId, config.quantization, sessionId);
    if (isStale()) return;

    await ctx.audioWorklet.addModule(
      browser.runtime.getURL('/pcm-processor.js'),
    );
    if (isStale()) return;

    workletNode = new AudioWorkletNode(ctx, 'pcm-processor');

    activeTabId = tabId;
    activeConfig = config;
    isCapturing = true;

    workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (!isCapturing || isStale()) return;
      emitAudioLevelIfDue(event.data);
      vadFrameQueue.push(event.data);
      if (vadFrameQueue.length > MAX_VAD_FRAMES_QUEUED) {
        vadFrameQueue.shift();
      }
      void drainVadQueue();
    };

    source.connect(workletNode);

    notifyStatus(
      'capturing',
      i18n.t('status.listening', [
        config.sourceLang.toUpperCase(),
        config.targetLang.toUpperCase(),
      ]),
      undefined,
      activeDevice ?? undefined,
    );
  } catch (err) {
    if (isStale()) return;
    const message =
      err instanceof Error
        ? err.message
        : i18n.t('status.errors.failedToStartCapture');
    console.error('[AnySub Offscreen] startCapture failed:', err);
    await stopCapture(false);
    notifyStatus('error', message, undefined, undefined, bgSessionId);
  }
}

browser.runtime.onMessage.addListener((rawMsg: unknown, _sender, sendResponse) => {
  const msg = rawMsg as ExtensionMessage | undefined;
  if (!msg || msg.target !== 'offscreen') return;

  if (msg.type === 'START_CAPTURE') {
    void startCapture(msg.streamId, msg.tabId, msg.config, msg.sessionId);
    sendResponse({ ok: true });
    return;
  }
  if (msg.type === 'STOP_CAPTURE') {
    void stopCapture(false).finally(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === 'SET_UI_LOCALE') {
    void syncUILocale(sanitizeUILocale(msg.locale)).finally(() =>
      sendResponse({ ok: true }),
    );
    return true;
  }
  if (msg.type === 'RESET_MODELS') {
    void (async () => {
      if (msg.scope === 'translator' || msg.scope === 'all') {
        translator?.destroy();
        translator = null;
        loadedLangPair = null;
      }
      if (msg.scope === 'whisper' || msg.scope === 'all') {
        const prev = transcriber;
        transcriber = null;
        loadedModelKey = null;
        activeDevice = null;
        await disposePipeline(prev);
      }
    })().finally(() => sendResponse({ ok: true }));
    return true;
  }
});
