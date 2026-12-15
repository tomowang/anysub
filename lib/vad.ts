import * as ort from 'onnxruntime-web/webgpu';

const SAMPLE_RATE = 16000;
export const VAD_FRAME_SAMPLES = 512; // 32ms at 16kHz
const CONTEXT_SAMPLES = 64; // Silero VAD v5 context window

export interface SileroVADOptions {
  /** URL to silero_vad_v5.onnx (e.g. browser.runtime.getURL('/vad/silero_vad_v5.onnx')) */
  modelUrl: string;
  /** URL prefix to local ONNX Runtime Wasm files (must end with '/') */
  wasmPaths: string;
  /** Probability threshold to detect speech start (default: 0.5) */
  positiveSpeechThreshold?: number;
  /** Probability threshold below which a frame is considered silence (default: 0.35) */
  negativeSpeechThreshold?: number;
  /** Frames of audio kept before speech onset so word starts aren't clipped (default: 6 ≈ 192ms) */
  preSpeechPadFrames?: number;
  /** Consecutive silent frames before ending a sentence segment (default: 10 ≈ 320ms) */
  redemptionFrames?: number;
  /** Minimum speech frames required to emit a segment (default: 8 ≈ 256ms) */
  minSpeechFrames?: number;
  /** Soft cap after which a brief dip triggers a clause split (default: 110 ≈ 3.5s) */
  softMaxSpeechFrames?: number;
  /** Hard cap forcing a flush on continuous speech without pauses (default: 156 ≈ 5.0s) */
  hardMaxSpeechFrames?: number;
}

function createZeroState(): ort.Tensor {
  return new ort.Tensor('float32', new Float32Array(2 * 128), [2, 1, 128]);
}

function concatFrames(frames: Float32Array[]): Float32Array {
  let total = 0;
  for (const f of frames) total += f.length;
  const out = new Float32Array(total);
  let offset = 0;
  for (const f of frames) {
    out.set(f, offset);
    offset += f.length;
  }
  return out;
}

/**
 * Streaming Silero VAD v5 sentence-boundary chunker.
 *
 * Accepts 512-sample (32ms) 16kHz Float32 PCM frames and emits complete speech
 * segments when the speaker pauses (sentence boundary) or reaches the max
 * segment duration cap.
 */
export class SileroVADChunker {
  private session: ort.InferenceSession;
  private state: ort.Tensor;
  private readonly srTensor: ort.Tensor;
  private context: Float32Array = new Float32Array(CONTEXT_SAMPLES);

  private readonly positiveSpeechThreshold: number;
  private readonly negativeSpeechThreshold: number;
  private readonly preSpeechPadFrames: number;
  private readonly redemptionFrames: number;
  private readonly minSpeechFrames: number;
  private readonly softMaxSpeechFrames: number;
  private readonly hardMaxSpeechFrames: number;

  private preSpeechBuffer: Float32Array[] = [];
  private speechFrames: Float32Array[] = [];
  private isSpeaking = false;
  private activeSpeechFrameCount = 0;
  private silenceFrameCount = 0;

  private inFlightInfer: Promise<void> | null = null;
  private pendingReset = false;
  private released = false;
  private resetEpoch = 0;

  private constructor(
    session: ort.InferenceSession,
    options: SileroVADOptions,
  ) {
    this.session = session;
    this.state = createZeroState();
    this.srTensor = new ort.Tensor(
      'int64',
      BigInt64Array.from([BigInt(SAMPLE_RATE)]),
      [1],
    );

    this.positiveSpeechThreshold = options.positiveSpeechThreshold ?? 0.5;
    this.negativeSpeechThreshold = options.negativeSpeechThreshold ?? 0.35;
    this.preSpeechPadFrames = options.preSpeechPadFrames ?? 6;
    this.redemptionFrames = options.redemptionFrames ?? 10;
    this.minSpeechFrames = options.minSpeechFrames ?? 8;
    this.softMaxSpeechFrames = options.softMaxSpeechFrames ?? 110;
    this.hardMaxSpeechFrames = options.hardMaxSpeechFrames ?? 156;
  }

  static async create(options: SileroVADOptions): Promise<SileroVADChunker> {
    ort.env.wasm.wasmPaths = options.wasmPaths;
    // Keep VAD single-threaded on Wasm to avoid spawning extra worker threads in Offscreen
    ort.env.wasm.numThreads = 1;

    const response = await fetch(options.modelUrl);
    if (!response.ok) {
      throw new Error(
        `Failed to fetch Silero VAD model (${response.status}): ${options.modelUrl}`,
      );
    }
    const modelBuffer = await response.arrayBuffer();
    const session = await ort.InferenceSession.create(modelBuffer, {
      executionProviders: ['wasm'],
    });

    return new SileroVADChunker(session, options);
  }

  private async inferSpeechProb(frame: Float32Array): Promise<number | null> {
    if (this.released) return null;

    const epoch = this.resetEpoch;
    const withContext = new Float32Array(CONTEXT_SAMPLES + frame.length);
    withContext.set(this.context, 0);
    withContext.set(frame, CONTEXT_SAMPLES);
    this.context = frame.slice(-CONTEXT_SAMPLES);

    const inputTensor = new ort.Tensor('float32', withContext, [
      1,
      withContext.length,
    ]);

    let resolveInFlight!: () => void;
    this.inFlightInfer = new Promise<void>((resolve) => {
      resolveInFlight = resolve;
    });

    try {
      const outputs = await this.session.run({
        input: inputTensor,
        state: this.state,
        sr: this.srTensor,
      });

      const nextState = outputs['stateN'];
      const probTensor = outputs['output'];
      if (!nextState || !probTensor) {
        nextState?.dispose();
        probTensor?.dispose();
        throw new Error('Silero VAD returned unexpected output tensors');
      }

      if (this.released) {
        nextState.dispose();
        probTensor.dispose();
        return null;
      }

      if (this.pendingReset || epoch !== this.resetEpoch) {
        nextState.dispose();
        probTensor.dispose();
        this.state.dispose();
        this.state = createZeroState();
        this.pendingReset = false;
        return null;
      }

      this.state.dispose();
      this.state = nextState;

      const prob = Number(probTensor.data[0] ?? 0);
      probTensor.dispose();
      return prob;
    } finally {
      inputTensor.dispose();
      if (this.pendingReset && !this.released) {
        this.state.dispose();
        this.state = createZeroState();
        this.pendingReset = false;
      }
      this.inFlightInfer = null;
      resolveInFlight();
    }
  }

  /**
   * Process one 512-sample (32ms) 16kHz PCM frame.
   * Returns a complete speech segment when a sentence boundary or duration cap
   * is reached, otherwise returns null.
   */
  async processFrame(frame: Float32Array): Promise<Float32Array | null> {
    const epoch = this.resetEpoch;
    const prob = await this.inferSpeechProb(frame);
    if (prob === null || this.released || epoch !== this.resetEpoch) {
      return null;
    }

    if (!this.isSpeaking) {
      this.preSpeechBuffer.push(frame);
      if (this.preSpeechBuffer.length > this.preSpeechPadFrames) {
        this.preSpeechBuffer.shift();
      }

      if (prob >= this.positiveSpeechThreshold) {
        this.isSpeaking = true;
        this.speechFrames = [...this.preSpeechBuffer];
        this.preSpeechBuffer = [];
        this.activeSpeechFrameCount = 1;
        this.silenceFrameCount = 0;
      }
      return null;
    }

    // Currently inside a speech segment
    this.speechFrames.push(frame);

    if (prob >= this.negativeSpeechThreshold) {
      this.activeSpeechFrameCount++;
      this.silenceFrameCount = 0;
    } else {
      this.silenceFrameCount++;
    }

    const totalFrames = this.speechFrames.length;

    // 1. Natural sentence boundary: speaker paused for redemptionFrames (~320ms)
    const hitSentencePause = this.silenceFrameCount >= this.redemptionFrames;

    // 2. Soft cap (~3.5s): split on any brief clause pause (2 frames = 64ms)
    const hitSoftPause =
      totalFrames >= this.softMaxSpeechFrames && this.silenceFrameCount >= 2;

    // 3. Hard cap (~5.0s): force-emit so subtitles stay real-time on non-stop speech
    const hitHardCap = totalFrames >= this.hardMaxSpeechFrames;

    if (hitSentencePause || hitSoftPause || hitHardCap) {
      const hasEnoughSpeech =
        this.activeSpeechFrameCount >= this.minSpeechFrames;

      // Trim excessive trailing silence while keeping a small 2-frame tail
      const trimCount = Math.max(0, this.silenceFrameCount - 2);
      const endIndex = Math.max(0, this.speechFrames.length - trimCount);
      const segment = hasEnoughSpeech
        ? concatFrames(this.speechFrames.slice(0, endIndex))
        : null;

      // If we hit hard cap mid-speech, keep the last 2 frames in preSpeechBuffer
      // so the next segment starts smoothly without a gap
      const overlapFrames =
        hitHardCap && !hitSentencePause ? this.speechFrames.slice(-2) : [];

      this.isSpeaking = false;
      this.speechFrames = [];
      this.preSpeechBuffer = overlapFrames;
      this.activeSpeechFrameCount = 0;
      this.silenceFrameCount = 0;

      return segment;
    }

    return null;
  }

  /** Flush any in-progress speech segment (e.g., when stopping capture). */
  flush(): Float32Array | null {
    const hasEnoughSpeech =
      this.isSpeaking && this.activeSpeechFrameCount >= this.minSpeechFrames;
    const segment = hasEnoughSpeech ? concatFrames(this.speechFrames) : null;
    this.reset();
    return segment;
  }

  reset(): void {
    this.resetEpoch += 1;
    this.context = new Float32Array(CONTEXT_SAMPLES);
    this.preSpeechBuffer = [];
    this.speechFrames = [];
    this.isSpeaking = false;
    this.activeSpeechFrameCount = 0;
    this.silenceFrameCount = 0;

    if (this.inFlightInfer) {
      this.pendingReset = true;
    } else if (!this.released) {
      this.pendingReset = false;
      this.state.dispose();
      this.state = createZeroState();
    }
  }

  async release(): Promise<void> {
    if (this.released) return;
    this.released = true;
    this.resetEpoch += 1;
    this.pendingReset = false;
    if (this.inFlightInfer) {
      await this.inFlightInfer.catch(() => {});
    }
    this.state.dispose();
    this.srTensor.dispose();
    await this.session.release();
  }
}
