import { pipeline, env } from '@huggingface/transformers';
import {
  getWhisperLanguageName,
  type CaptureConfig,
  type CaptureState,
  type ExtensionMessage,
  type WhisperModelId,
} from '@/lib/messages';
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
type ASRPipeline = (
  audio: Float32Array,
  options?: Record<string, unknown>,
) => Promise<ASRResult>;

const MAX_VAD_FRAMES_QUEUED = 200; // ~6.4s safety cap
const MAX_PENDING_SEGMENTS = 3; // Cap queued sentences to keep live latency low
const SILENCE_RMS_THRESHOLD = 0.005;
const AUDIO_LEVEL_INTERVAL_MS = 80;

let vad: SileroVADChunker | null = null;
let transcriber: ASRPipeline | null = null;
let loadedModelId: WhisperModelId | null = null;

let translator: ChromeTranslator | null = null;
let loadedLangPair: string | null = null;

let audioCtx: AudioContext | null = null;
let mediaStream: MediaStream | null = null;
let workletNode: AudioWorkletNode | null = null;

let vadFrameQueue: Float32Array[] = [];
let isRunningVad = false;

let speechSegmentQueue: Float32Array[] = [];
let isTranscribing = false;

let isCapturing = false;
let activeTabId: number | null = null;
let activeConfig: CaptureConfig | null = null;
let lastAudioLevelSentAt = 0;
let peakRmsSinceLastEmit = 0;
let wasAudioActive = false;

function notifyStatus(state: CaptureState, message: string, progress?: number) {
  const msg: ExtensionMessage = {
    target: 'background',
    type: 'OFFSCREEN_STATUS',
    state,
    message,
    progress,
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

  notifyStatus('loading_models', 'Loading Silero VAD model...');
  vad = await SileroVADChunker.create({
    modelUrl: VAD_MODEL_URL,
    wasmPaths: ORT_WASM_PATHS,
  });
}

async function initWhisper(modelId: WhisperModelId) {
  if (transcriber && loadedModelId === modelId) return;

  const useWebGPU = await hasWebGPU();
  const device = useWebGPU ? 'webgpu' : 'wasm';
  notifyStatus(
    'loading_models',
    `Loading Whisper (${modelId.split('/').pop()}) on ${device.toUpperCase()}...`,
    0,
  );

  const progressCallback = (info: {
    status?: string;
    progress?: number;
    file?: string;
  }) => {
    if (info.status === 'progress' && typeof info.progress === 'number') {
      const fileName = info.file?.split('/').pop() ?? 'weights';
      notifyStatus(
        'loading_models',
        `Downloading ${fileName} (${Math.round(info.progress)}%)`,
        Math.round(info.progress),
      );
    }
  };

  try {
    transcriber = (await pipeline('automatic-speech-recognition', modelId, {
      device,
      progress_callback: progressCallback,
    })) as unknown as ASRPipeline;
  } catch (err) {
    if (device === 'webgpu') {
      console.warn('WebGPU init failed, falling back to WASM:', err);
      notifyStatus(
        'loading_models',
        'WebGPU unavailable, falling back to WASM...',
      );
      transcriber = (await pipeline('automatic-speech-recognition', modelId, {
        device: 'wasm',
        progress_callback: progressCallback,
      })) as unknown as ASRPipeline;
    } else {
      throw err;
    }
  }

  loadedModelId = modelId;
}

async function initTranslator(sourceLang: string, targetLang: string) {
  if (sourceLang === targetLang) {
    translator?.destroy();
    translator = null;
    loadedLangPair = null;
    return;
  }

  const pairKey = `${sourceLang}->${targetLang}`;
  if (translator && loadedLangPair === pairKey) return;

  const TranslatorAPI = window.Translator;
  if (!TranslatorAPI) {
    throw new Error(
      'Chrome Built-in Translator API is not available in this browser (requires Chrome 138+).',
    );
  }

  const availability = await TranslatorAPI.availability({
    sourceLanguage: sourceLang,
    targetLanguage: targetLang,
  });

  if (availability === 'unavailable') {
    throw new Error(
      `Offline translation for ${sourceLang} -> ${targetLang} is unavailable in Chrome.`,
    );
  }

  notifyStatus(
    'loading_models',
    `Initializing Chrome Translator (${sourceLang} → ${targetLang})...`,
  );

  translator?.destroy();
  translator = await TranslatorAPI.create({
    sourceLanguage: sourceLang,
    targetLanguage: targetLang,
    monitor(m) {
      m.addEventListener('downloadprogress', (e) => {
        const pct = Math.round(e.loaded * 100);
        notifyStatus(
          'loading_models',
          `Downloading Translator model (${pct}%)...`,
          pct,
        );
      });
    },
  });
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
  isRunningVad = true;

  try {
    while (isCapturing && vadFrameQueue.length > 0 && vad) {
      const frame = vadFrameQueue.shift();
      if (!frame) break;

      const segment = await vad.processFrame(frame);
      if (segment && isCapturing) {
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

  isTranscribing = true;

  try {
    while (
      isCapturing &&
      speechSegmentQueue.length > 0 &&
      activeConfig &&
      activeTabId !== null
    ) {
      const segment = speechSegmentQueue.shift();
      if (!segment) break;

      if (computeRMS(segment) < SILENCE_RMS_THRESHOLD) {
        continue;
      }

      const tabId = activeTabId;
      const config = activeConfig;

      const asrRaw = await transcriber(segment, {
        language: getWhisperLanguageName(config.sourceLang),
        task: 'transcribe',
        no_repeat_ngram_size: 3,
      });

      const originalText =
        (Array.isArray(asrRaw) ? asrRaw[0]?.text : asrRaw.text)?.trim() ?? '';

      if (isHallucinationOrEmpty(originalText)) continue;

      let translatedText = originalText;
      if (translator && config.sourceLang !== config.targetLang) {
        translatedText = (await translator.translate(originalText)).trim();
      }

      if (!isCapturing) break;

      const msg: ExtensionMessage = {
        target: 'background',
        type: 'SUBTITLE_RESULT',
        tabId,
        original: originalText,
        translated: translatedText,
      };
      await browser.runtime.sendMessage(msg);
    }
  } catch (err) {
    console.error('[AnySub Offscreen] Inference/translation error:', err);
  } finally {
    isTranscribing = false;
    if (isCapturing && speechSegmentQueue.length > 0) {
      void drainSpeechQueue();
    }
  }
}

async function stopCapture(emitIdle = true) {
  isCapturing = false;
  activeTabId = null;
  activeConfig = null;
  lastAudioLevelSentAt = 0;
  peakRmsSinceLastEmit = 0;
  wasAudioActive = false;
  vadFrameQueue = [];
  speechSegmentQueue = [];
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

  if (audioCtx) {
    await audioCtx.close().catch(() => {});
    audioCtx = null;
  }

  if (emitIdle) {
    notifyStatus('idle', 'Stopped.');
  }
}

async function startCapture(
  streamId: string,
  tabId: number,
  config: CaptureConfig,
) {
  await stopCapture(false);

  try {
    await initTranslator(config.sourceLang, config.targetLang);
    await initVAD();
    await initWhisper(config.modelId);

    const constraints = {
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId,
        },
      },
      video: false,
    } as unknown as MediaStreamConstraints;

    mediaStream = await navigator.mediaDevices.getUserMedia(constraints);

    audioCtx = new AudioContext();
    const source = audioCtx.createMediaStreamSource(mediaStream);

    // Crucial: connect back to destination so the user still hears the tab audio
    source.connect(audioCtx.destination);

    await audioCtx.audioWorklet.addModule(
      browser.runtime.getURL('/pcm-processor.js'),
    );
    workletNode = new AudioWorkletNode(audioCtx, 'pcm-processor');

    activeTabId = tabId;
    activeConfig = config;
    isCapturing = true;

    workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (!isCapturing) return;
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
      `Listening (${config.sourceLang.toUpperCase()} → ${config.targetLang.toUpperCase()})`,
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to start capture';
    console.error('[AnySub Offscreen] startCapture failed:', err);
    await stopCapture(false);
    notifyStatus('error', message);
  }
}

browser.runtime.onMessage.addListener((rawMsg: unknown) => {
  const msg = rawMsg as ExtensionMessage | undefined;
  if (!msg || msg.target !== 'offscreen') return;

  if (msg.type === 'START_CAPTURE') {
    void startCapture(msg.streamId, msg.tabId, msg.config);
  } else if (msg.type === 'STOP_CAPTURE') {
    void stopCapture(true);
  } else if (msg.type === 'RESET_MODELS') {
    if (msg.scope === 'translator' || msg.scope === 'all') {
      translator?.destroy();
      translator = null;
      loadedLangPair = null;
    }
    if (msg.scope === 'whisper' || msg.scope === 'all') {
      transcriber = null;
      loadedModelId = null;
    }
  }
});
