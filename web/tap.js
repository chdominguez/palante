// Runs on the audio thread: hands the sound over in pieces of 32 ms at 16 kHz.
registerProcessor('tap', class extends AudioWorkletProcessor {
  frame = new Float32Array(512)
  size = 0
  process([[channel]]) {
    for (const sample of channel ?? []) {
      this.frame[this.size++] = sample
      if (this.size === 512) { this.port.postMessage(this.frame); this.size = 0 }
    }
    return true
  }
})
