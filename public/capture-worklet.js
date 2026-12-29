// Sends mono microphone samples to the page, each batch stamped with its exact position on the audio clock.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 2048;
    this.buf = new Float32Array(this.size);
    this.n = 0;
    this.frame = 0;
  }
  process([input]) {
    if (this.n === 0) this.frame = currentFrame;
    const len = input[0]?.length ?? 128;
    for (let i = 0; i < len; i++) {
      let v = 0;
      for (const ch of input) v += ch[i];
      this.buf[this.n + i] = input.length ? v / input.length : 0;
    }
    this.n += len;
    if (this.n >= this.size) {
      this.port.postMessage({ time: this.frame / sampleRate, data: this.buf }, [this.buf.buffer]);
      this.buf = new Float32Array(this.size);
      this.n = 0;
    }
    return true;
  }
}
registerProcessor('capture', Capture);
