const BEFORE = 12   // frames of 32 ms kept from before a phrase, so its first sound is not lost
const START = 4     // loud frames that start one
const PAUSE = 24    // quiet frames that end one
const LONGEST = 780

/** Cuts sound into phrases by how loud it is against the room. */
export class Phrases {
  #floor = 0.01
  #frames = []
  #open = false
  #loud = 0
  #quiet = 0

  /** Takes one frame. Returns 'start' or 'end' when a phrase does. */
  feed(frame) {
    this.level = Math.sqrt(frame.reduce((sum, x) => sum + x * x, 0) / frame.length)
    if (!this.#open) {
      if (this.#quiet) { this.#frames = []; this.#quiet = 0 }
      this.#floor += (this.level - this.#floor) * (this.level < this.#floor ? 0.3 : 0.01)
      this.#frames.push(frame)
      if (this.#frames.length > BEFORE) this.#frames.shift()
      this.#loud = this.level > Math.max(this.#floor * 3, 0.004) ? this.#loud + 1 : 0
      if (this.#loud < START) return
      this.#open = true
      return 'start'
    }
    this.#frames.push(frame)
    this.#quiet = this.level < Math.max(this.#floor * 2, 0.003) ? this.#quiet + 1 : 0
    const long = this.#frames.length >= LONGEST
    if (this.#quiet < PAUSE && !long) return
    // Sound that never stops is the room, not a person.
    if (long) this.#floor = this.level
    this.#open = false
    this.#loud = 0
    this.#quiet = 1
    return 'end'
  }

  /** The phrase so far, or the one that just ended, as 16-bit samples. */
  get pcm() {
    const out = new Int16Array(this.#frames.length * 512)
    this.#frames.forEach((frame, i) => frame.forEach((x, j) => { out[i * 512 + j] = Math.max(-1, Math.min(1, x)) * 32767 }))
    return out
  }
}

/** Opens the microphone. `heard(event, phrases)` runs on every frame. Returns a function that closes it. */
export async function listen(heard, lost) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  const context = new AudioContext({ sampleRate: 16_000 })
  let open = true
  const close = () => {
    open = false
    for (const track of stream.getTracks()) track.stop()
    context.close().catch(() => {})
  }
  try {
    await context.audioWorklet.addModule('/tap.js')
    await context.resume()
  } catch (error) {
    close()
    throw error
  }
  const tap = new AudioWorkletNode(context, 'tap', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' })
  const phrases = new Phrases()
  tap.port.onmessage = ({ data }) => { if (open) heard(phrases.feed(data), phrases) }
  context.createMediaStreamSource(stream).connect(tap)
  // A call or another app can take the microphone away.
  stream.getAudioTracks()[0].addEventListener('ended', () => { if (open) { close(); lost() } })
  return close
}
