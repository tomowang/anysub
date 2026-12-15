class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetSampleRate = 16000;
    // Silero VAD v5 native frame size: 512 samples (32ms at 16kHz)
    this.frameSize = 512;
    this.buffer = new Float32Array(this.frameSize);
    this.bufferIndex = 0;
    this.resampleOffset = 0;
    this.monoScratch = new Float32Array(128);

    // 2nd-order Butterworth low-pass anti-aliasing filter (Direct Form II Transposed)
    // applied before downsampling whenever input sampleRate > 16kHz.
    this.useLowPass = sampleRate > this.targetSampleRate;
    this.z1 = 0;
    this.z2 = 0;
    if (this.useLowPass) {
      const fc = this.targetSampleRate * 0.45; // 7.2kHz (below 8kHz Nyquist)
      const w0 = (2 * Math.PI * fc) / sampleRate;
      const cosW0 = Math.cos(w0);
      const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
      const a0 = 1 + alpha;
      this.b0 = ((1 - cosW0) * 0.5) / a0;
      this.b1 = (1 - cosW0) / a0;
      this.b2 = this.b0;
      this.a1 = (-2 * cosW0) / a0;
      this.a2 = (1 - alpha) / a0;
    }
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) return true;

    const left = input[0];
    const right = input[1];
    const len = left.length;

    if (this.monoScratch.length < len) {
      this.monoScratch = new Float32Array(len);
    }

    const mono = this.monoScratch;
    if (this.useLowPass) {
      const { b0, b1, b2, a1, a2 } = this;
      let z1 = this.z1;
      let z2 = this.z2;
      for (let i = 0; i < len; i++) {
        const x = right ? (left[i] + right[i]) * 0.5 : left[i];
        const y = b0 * x + z1;
        z1 = b1 * x - a1 * y + z2;
        z2 = b2 * x - a2 * y;
        mono[i] = y;
      }
      this.z1 = z1;
      this.z2 = z2;
    } else if (right) {
      for (let i = 0; i < len; i++) {
        mono[i] = (left[i] + right[i]) * 0.5;
      }
    } else {
      mono.set(left);
    }

    const ratio = sampleRate / this.targetSampleRate;
    let pos = this.resampleOffset;
    while (pos < len) {
      const idx = Math.floor(pos);
      const nextIdx = Math.min(idx + 1, len - 1);
      const frac = pos - idx;

      const s0 = mono[idx];
      const s1 = mono[nextIdx];
      this.buffer[this.bufferIndex++] = s0 + (s1 - s0) * frac;

      if (this.bufferIndex === this.frameSize) {
        const frame = this.buffer;
        this.port.postMessage(frame, [frame.buffer]);
        this.buffer = new Float32Array(this.frameSize);
        this.bufferIndex = 0;
      }

      pos += ratio;
    }

    this.resampleOffset = pos - len;
    return true;
  }
}

registerProcessor('pcm-processor', PCMProcessor);
