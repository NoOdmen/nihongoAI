const targetRate = 16000;
const chunkSamples = 4000;

export class SenseiPcmEncoder {
  constructor(inputRate, emit) {
    this.inputRate = inputRate;
    this.emit = emit;
    this.weight = 0;
    this.sum = 0;
    this.resetChunk();
  }

  resetChunk() {
    this.length = 0;
    this.bytes = new DataView(new ArrayBuffer(chunkSamples * 2));
  }

  appendSample(value) {
    const clipped = Math.max(-1, Math.min(1, value));
    const pcm = Math.round(clipped * (clipped < 0 ? 32768 : 32767));
    this.bytes.setInt16(this.length * 2, pcm, true);
    this.length += 1;
    if (this.length === chunkSamples) {
      this.emit(this.bytes.buffer);
      this.resetChunk();
    }
  }

  push(channels) {
    for (let frame = 0; frame < (channels[0]?.length ?? 0); frame += 1) {
      let mono = 0;
      for (const channel of channels) mono += channel[frame];
      const value = mono / channels.length;
      // Preserve the phase between render quanta. Area averaging covers every input
      // sample proportionally, including at the fractional 44.1 kHz conversion ratio.
      let available = targetRate;
      while (available > 0) {
        const used = Math.min(available, this.inputRate - this.weight);
        this.weight += used;
        this.sum += value * used;
        available -= used;
        if (this.weight === this.inputRate) {
          this.appendSample(this.sum / this.inputRate);
          this.weight = 0;
          this.sum = 0;
        }
      }
    }
  }

  flush() {
    if (this.weight >= this.inputRate / 2) this.appendSample(this.sum / this.weight);
    if (this.length > 0) this.emit(this.bytes.buffer.slice(0, this.length * 2));
    this.weight = 0;
    this.sum = 0;
    this.resetChunk();
  }
}

if (typeof registerProcessor === 'function') {
  class SenseiStreamProcessor extends AudioWorkletProcessor {
    constructor() {
      super();
      this.active = true;
      this.encoder = new SenseiPcmEncoder(sampleRate, bytes => {
        this.port.postMessage({ type: 'chunk', bytes }, [bytes]);
      });
      this.port.onmessage = ({ data }) => {
        if (data?.type !== 'flush' || !this.active) return;
        this.active = false;
        this.encoder.flush();
        this.port.postMessage({ type: 'flushed' });
      };
    }

    process([input]) {
      if (this.active && input?.length) this.encoder.push(input);
      return this.active;
    }
  }

  registerProcessor('sensei-stream-capture', SenseiStreamProcessor);
}
