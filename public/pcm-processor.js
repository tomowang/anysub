class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetSampleRate = 16000;
    // Silero VAD v5 native frame size: 512 samples (32ms at 16kHz)
    this.frameSize = 512;
    this.buffer = new Float32Array(this.frameSize);
    this.bufferIndex = 0;
    this.resampleOffset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) return true;

    const left = input[0];
    const right = input[1];
    const ratio = sampleRate / this.targetSampleRate;

    let pos = this.resampleOffset;
    while (pos < left.length) {
      const idx = Math.floor(pos);
      const nextIdx = Math.min(idx + 1, left.length - 1);
      const frac = pos - idx;

      const s0 = right ? (left[idx] + right[idx]) * 0.5 : left[idx];
      const s1 = right ? (left[nextIdx] + right[nextIdx]) * 0.5 : left[nextIdx];
      this.buffer[this.bufferIndex++] = s0 + (s1 - s0) * frac;

      if (this.bufferIndex === this.frameSize) {
        const frame = this.buffer;
        this.port.postMessage(frame, [frame.buffer]);
        this.buffer = new Float32Array(this.frameSize);
        this.bufferIndex = 0;
      }

      pos += ratio;
    }

    this.resampleOffset = pos - left.length;
    return true;
  }
}

registerProcessor('pcm-processor', PCMProcessor);
