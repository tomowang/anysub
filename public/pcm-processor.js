class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetSampleRate = 16000;
    this.buffer = [];
    this.chunkSize = 8000; // 0.5s at 16kHz
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) return true;

    const left = input[0];
    const right = input[1];
    const ratio = sampleRate / this.targetSampleRate;

    for (let i = 0; i < left.length; i += ratio) {
      const idx = Math.floor(i);
      const sample = right ? (left[idx] + right[idx]) * 0.5 : left[idx];
      this.buffer.push(sample);
    }

    while (this.buffer.length >= this.chunkSize) {
      const chunk = new Float32Array(this.buffer.splice(0, this.chunkSize));
      this.port.postMessage(chunk, [chunk.buffer]);
    }

    return true;
  }
}

registerProcessor('pcm-processor', PCMProcessor);
