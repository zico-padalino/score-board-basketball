let ctx: AudioContext | null = null
const CHANNEL = 'courtside-buzzer'

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null
  if (!ctx) {
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext
    if (!AC) return null
    ctx = new AC()
  }
  return ctx
}

let speechUnlocked = false

/** Unlock audio after a user gesture (click/tap). Call once from UI. */
export async function unlockAudio() {
  if (!speechUnlocked && typeof window !== 'undefined' && 'speechSynthesis' in window) {
    // iOS Safari baru mengizinkan suara setelah satu utterance dari gesture pengguna
    const warmup = new SpeechSynthesisUtterance(' ')
    warmup.volume = 0
    window.speechSynthesis.speak(warmup)
    speechUnlocked = true
  }
  const audio = getCtx()
  if (!audio) return
  loadBuzzer(audio)
  if (audio.state === 'suspended') {
    try {
      await audio.resume()
    } catch {
      /* ignore */
    }
  }
}

function pickVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices()
  return (
    voices.find((v) => v.lang.toLowerCase().startsWith('id')) ??
    voices.find((v) => v.lang.toLowerCase().startsWith('ms')) ??
    null
  )
}

/** Hitung mundur 10 detik terakhir: ucapkan angka, atau beep bila suara tidak tersedia. */
export function announceCountdown(n: number) {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    const synth = window.speechSynthesis
    const voice = pickVoice()
    synth.cancel()
    const u = new SpeechSynthesisUtterance(String(n))
    u.lang = voice?.lang ?? 'id-ID'
    if (voice) u.voice = voice
    u.rate = 1.15
    u.volume = 1
    synth.speak(u)
    return
  }
  const audio = getCtx()
  if (!audio) return
  void audio.resume()
  tone(audio, {
    frequency: n <= 3 ? 1046 : 784,
    duration: 0.14,
    type: 'sine',
    gain: 0.3,
  })
}

function broadcast(kind: 'shot' | 'period') {
  try {
    const bc = new BroadcastChannel(CHANNEL)
    bc.postMessage({ kind })
    bc.close()
  } catch {
    /* ignore */
  }
}

/** Listen for buzzers from other tabs (e.g. layar penonton). */
export function subscribeBuzzerBroadcast() {
  try {
    const bc = new BroadcastChannel(CHANNEL)
    bc.onmessage = (ev: MessageEvent<{ kind?: string }>) => {
      if (ev.data?.kind === 'period') playPeriodBuzzer(false)
      else if (ev.data?.kind === 'shot') playShotClockBuzzer(false)
    }
    return () => bc.close()
  } catch {
    return () => undefined
  }
}

function tone(
  audio: AudioContext,
  {
    frequency,
    duration,
    type = 'sawtooth',
    gain = 0.22,
    startAt = 0,
  }: {
    frequency: number
    duration: number
    type?: OscillatorType
    gain?: number
    startAt?: number
  },
) {
  const osc = audio.createOscillator()
  const g = audio.createGain()
  osc.type = type
  osc.frequency.value = frequency
  g.gain.value = gain
  const t0 = audio.currentTime + startAt
  g.gain.setValueAtTime(gain, t0)
  g.gain.exponentialRampToValueAtTime(0.001, t0 + duration)
  osc.connect(g)
  g.connect(audio.destination)
  osc.start(t0)
  osc.stop(t0 + duration + 0.02)
}

const BUZZER_URL = '/sounds/buzzer.mp3'
let buzzerBuffer: AudioBuffer | null = null
let buzzerLoading: Promise<void> | null = null

function loadBuzzer(audio: AudioContext) {
  if (buzzerBuffer || buzzerLoading) return
  buzzerLoading = fetch(BUZZER_URL)
    .then((res) => res.arrayBuffer())
    .then((data) => audio.decodeAudioData(data))
    .then((buffer) => {
      buzzerBuffer = buffer
    })
    .catch(() => {
      buzzerLoading = null
    })
}

/** Putar file buzzer; false bila belum termuat supaya pemanggil bisa pakai nada cadangan. */
function playBuzzerSample(audio: AudioContext): boolean {
  loadBuzzer(audio)
  if (!buzzerBuffer) return false
  const src = audio.createBufferSource()
  src.buffer = buzzerBuffer
  src.connect(audio.destination)
  src.start()
  return true
}

if (typeof window !== 'undefined') {
  const audio = getCtx()
  if (audio) loadBuzzer(audio)
}

const HYPE_URL = '/sounds/nba.mp3'
let hypeBuffer: Promise<AudioBuffer> | null = null
let hypeSource: AudioBufferSourceNode | null = null
const hypeListeners = new Set<() => void>()

export function isHypePlaying() {
  return hypeSource !== null
}

export function subscribeHype(cb: () => void) {
  hypeListeners.add(cb)
  return () => {
    hypeListeners.delete(cb)
  }
}

function setHypeSource(src: AudioBufferSourceNode | null) {
  hypeSource = src
  hypeListeners.forEach((l) => l())
}

export function preloadHype() {
  const audio = getCtx()
  if (!audio || hypeBuffer) return
  hypeBuffer = fetch(HYPE_URL)
    .then((res) => res.arrayBuffer())
    .then((data) => audio.decodeAudioData(data))
  hypeBuffer.catch(() => {
    hypeBuffer = null
  })
}

/** Putar sound NBA dari awal (menghentikan yang sedang berbunyi). */
export async function playHype() {
  const audio = getCtx()
  if (!audio) return
  void audio.resume()
  preloadHype()
  const buffer = await hypeBuffer
  if (!buffer) return
  stopHype()
  const src = audio.createBufferSource()
  src.buffer = buffer
  src.connect(audio.destination)
  src.onended = () => {
    if (hypeSource === src) setHypeSource(null)
  }
  src.start()
  setHypeSource(src)
}

export function stopHype() {
  const src = hypeSource
  if (!src) return
  setHypeSource(null)
  try {
    src.stop()
  } catch {
    /* sudah berhenti */
  }
}

/** Shot clock violation */
export function playShotClockBuzzer(relay = true) {
  const audio = getCtx()
  if (!audio) return
  void audio.resume()
  if (playBuzzerSample(audio)) {
    if (relay) broadcast('shot')
    return
  }
  tone(audio, { frequency: 880, duration: 0.18, type: 'square', gain: 0.2 })
  tone(audio, {
    frequency: 660,
    duration: 0.22,
    type: 'square',
    gain: 0.18,
    startAt: 0.16,
  })
  tone(audio, {
    frequency: 880,
    duration: 0.28,
    type: 'square',
    gain: 0.2,
    startAt: 0.36,
  })
  if (relay) broadcast('shot')
}

/** Period / game clock end */
export function playPeriodBuzzer(relay = true) {
  const audio = getCtx()
  if (!audio) return
  void audio.resume()
  if (playBuzzerSample(audio)) {
    if (relay) broadcast('period')
    return
  }
  tone(audio, { frequency: 220, duration: 0.55, type: 'sawtooth', gain: 0.28 })
  tone(audio, {
    frequency: 180,
    duration: 0.55,
    type: 'square',
    gain: 0.16,
    startAt: 0,
  })
  tone(audio, {
    frequency: 220,
    duration: 0.65,
    type: 'sawtooth',
    gain: 0.26,
    startAt: 0.5,
  })
  tone(audio, {
    frequency: 160,
    duration: 0.65,
    type: 'square',
    gain: 0.14,
    startAt: 0.5,
  })
  if (relay) broadcast('period')
}
