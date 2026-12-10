import { pipeline, env } from '@huggingface/transformers';
import {
  getWhisperLanguageName,
  type CaptureConfig,
  type CaptureState,
  type ExtensionMessage,
  type WhisperModelId,
} from '@/lib/messages';

// Configure Transformers.js for MV3 extension environment
env.allowLocalModels = false;
env.useBrowserCache = true;
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.wasmPaths = new URL(
    '/ort/',
    browser.runtime.getURL('/offscreen.html'),
  ).href;
}

type ASRResult = { text?: string } | Array<{ text?: string }>;
type ASRPipeline = (
  audio: Float32Array,
  options?: Record<string, unknown>,
) => Promise<ASRResult>;

const TARGET_CHUNK_SAMPLES = 40000; // 2.5s at 16kHz
const MAX_QUEUED_CHUNKS = 12; // ~6s cap to avoid runaway latency
const SILENCE_RMS_THRESHOLD = 0.008;

let transcriber: ASRPipeline | null = null;
let loadedModelId: WhisperModelId | null = null;

let translator: ChromeTranslator | null = null;
let loadedLangPair: string | null = null;

let audioCtx: AudioContext | null = null;
let mediaStream: MediaStream | null = null;
let workletNode: AudioWorkletNode | null = null;
let audioBufferQueue: Float32Array[] = [];
let isProcessing = false;
let isCapturing = false;
let activeTabId: number | null = null;
let activeConfig: CaptureConfig | null = null;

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
      notifyStatus(
        'loading_models',
        `Downloading Whisper: ${info.file ?? 'weights'} (${Math.round(info.progress)}%)`,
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

function isHallucinationOrEmpty(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return true;
  // Filter pure bracketed non-speech tokens like [BLANK_AUDIO], (music), [Music]
  if (/^[\[\(].*[\]\)]$/.test(cleaned)) return true;
  return false;
}

async function processAudioQueue() {
  if (!isCapturing || isProcessing || !transcriber || !activeConfig || activeTabId === null) {
    return;
  }

  const totalLength = audioBufferQueue.reduce((acc, arr) => acc + arr.length, 0);
  if (totalLength < TARGET_CHUNK_SAMPLES) return;

  isProcessing = true;
  const tabId = activeTabId;
  const config = activeConfig;

  try {
    const merged = new Float32Array(totalLength);
    let offset = 0;
    while (audioBufferQueue.length > 0) {
      const chunk = audioBufferQueue.shift();
      if (!chunk) break;
      merged.set(chunk, offset);
      offset += chunk.length;
    }

    // Skip silent audio to save compute and avoid Whisper hallucinations
    if (computeRMS(merged) < SILENCE_RMS_THRESHOLD) {
      return;
    }

    const asrRaw = await transcriber(merged, {
      language: getWhisperLanguageName(config.sourceLang),
      task: 'transcribe',
      no_repeat_ngram_size: 3,
    });

    const originalText = (
      Array.isArray(asrRaw) ? asrRaw[0]?.text : asrRaw.text
    )?.trim() ?? '';

    if (isHallucinationOrEmpty(originalText)) return;

    let translatedText = originalText;
    if (translator && config.sourceLang !== config.targetLang) {
      translatedText = (await translator.translate(originalText)).trim();
    }

    if (!isCapturing) return;

    const msg: ExtensionMessage = {
      target: 'background',
      type: 'SUBTITLE_RESULT',
      tabId,
      original: originalText,
      translated: translatedText,
    };
    await browser.runtime.sendMessage(msg);
  } catch (err) {
    console.error('[AnySub Offscreen] Inference/translation error:', err);
  } finally {
    isProcessing = false;
    if (isCapturing && audioBufferQueue.length > 0) {
      void processAudioQueue();
    }
  }
}

async function stopCapture(emitIdle = true) {
  isCapturing = false;
  activeTabId = null;
  activeConfig = null;
  audioBufferQueue = [];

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
      audioBufferQueue.push(event.data);
      if (audioBufferQueue.length > MAX_QUEUED_CHUNKS) {
        audioBufferQueue.shift();
      }
      void processAudioQueue();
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
  }
});
