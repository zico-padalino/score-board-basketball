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
  primeSong()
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

let songEl: HTMLAudioElement | null = null
let songPrimed = false

/** Satu elemen audio dipakai ulang; lagu panjang di-stream, tidak di-decode ke memori. */
function getSongEl() {
  if (!songEl && typeof Audio !== 'undefined') {
    songEl = new Audio()
    songEl.preload = 'auto'
  }
  return songEl
}

/** iOS hanya mengizinkan elemen audio yang pernah diputar dari gesture pengguna. */
function primeSong() {
  const el = getSongEl()
  if (!el || songPrimed || !el.paused) return
  songPrimed = true
  el.muted = true
  el.src = BUZZER_URL
  el.play()
    .then(() => {
      el.pause()
      el.muted = false
    })
    .catch(() => {
      el.muted = false
      songPrimed = false
    })
}

export function playSong(url: string) {
  const el = getSongEl()
  if (!el) return
  el.pause()
  el.muted = false
  el.src = url
  el.currentTime = 0
  void el.play().catch((e: Error) => console.warn('Lagu tidak bisa diputar:', e.message))
}

export function stopSong() {
  const el = getSongEl()
  if (!el) return
  el.pause()
  el.removeAttribute('src')
  el.load()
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
