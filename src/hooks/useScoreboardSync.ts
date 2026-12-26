import { useEffect } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { useGameStore } from '../store/gameStore'
import type { GameState } from '../types/game'
import { supabase } from '../lib/supabase'
import { gameId } from '../lib/gameRoom'
import { saveMatchProgress } from '../lib/tournamentApi'
import { songById } from '../lib/songs'
import { playSong, stopSong } from '../utils/buzzer'

const CHANNEL = 'halcion-state-v2'
const TABLE = 'games'
const LOCAL_GAP_MS = 80
const REMOTE_CLOCK_GAP_MS = 500
const SAVE_GAP_MS = 2000

type SyncKey = Pick<
  GameState,
  | 'home'
  | 'away'
  | 'period'
  | 'clockRunning'
  | 'shotClockRunning'
  | 'possession'
  | 'status'
  | 'scoreEvents'
  | 'events'
  | 'config'
  | 'match'
  | 'clockEditedAt'
>

type ClockPayload = Pick<GameState, 'clockMs' | 'shotClockMs'> & {
  matchId?: string | null
}

/**
 * `full` = state lengkap (setiap perubahan selain jam).
 * `clock` = hanya angka jam; sengaja tanpa `clockRunning` supaya pesan jam
 * yang terlambat dari perangkat lain tidak menjalankan ulang jam yang di-pause.
 */
type SoundCue = 'play' | 'stop'

type SyncMessage =
  | { kind: 'full'; data: GameState & { sentAt?: number } }
  | { kind: 'clock'; data: ClockPayload & { sentAt?: number } }
  | { kind: 'sound'; data: SoundMessage }

type SoundMessage = { cue: SoundCue; song?: string }

function keyOf(state: GameState): SyncKey {
  return {
    home: state.home,
    away: state.away,
    period: state.period,
    clockRunning: state.clockRunning,
    shotClockRunning: state.shotClockRunning !== false,
    possession: state.possession,
    status: state.status,
    scoreEvents: state.scoreEvents,
    events: state.events,
    config: state.config,
    match: state.match,
    clockEditedAt: state.clockEditedAt,
  }
}

function isClockOnlyChange(a: SyncKey, b: SyncKey) {
  return (Object.keys(a) as (keyof SyncKey)[]).every((k) => a[k] === b[k])
}

function clockOf(state: GameState): ClockPayload {
  return { clockMs: state.clockMs, shotClockMs: state.shotClockMs, matchId: state.match?.id ?? null }
}

function openedAt(state: Pick<GameState, 'matchOpenedAt'> | undefined) {
  return state?.matchOpenedAt ?? 0
}

/** Pesan dari perangkat yang masih memegang laga lama tidak boleh mengganti laga yang sedang jalan. */
function isStaleMatch(incoming: Pick<GameState, 'match' | 'matchOpenedAt'>) {
  const local = useGameStore.getState()
  const incomingId = incoming.match?.id ?? null
  const localId = local.match?.id ?? null
  if (incomingId === localId) return false
  return openedAt(incoming) <= openedAt(local)
}

export function snapshot(state: GameState): GameState {
  return {
    status: state.status,
    match: state.match,
    config: state.config,
    home: state.home,
    away: state.away,
    period: state.period,
    clockMs: state.clockMs,
    shotClockMs: state.shotClockMs,
    clockRunning: state.clockRunning,
    shotClockRunning: state.shotClockRunning !== false,
    possession: state.possession,
    scoreEvents: state.scoreEvents,
    events: state.events,
    playerStats: state.playerStats,
    createdAt: state.createdAt,
    clockEditedAt: state.clockEditedAt,
    matchOpenedAt: state.matchOpenedAt,
  }
}

/** Batas koreksi jeda jaringan, supaya selisih jam antar perangkat tidak membuat jam melompat jauh. */
const MAX_LAG_MS = 1500

/** Kurangi jam yang sedang berjalan sebesar umur pesan (jeda jaringan). */
function compensate<T extends ClockPayload>(
  data: T,
  running: boolean,
  sentAt?: number,
  shotRunning = true,
): T {
  if (!running || typeof sentAt !== 'number') return data
  const lag = Math.min(MAX_LAG_MS, Math.max(0, Date.now() - sentAt))
  if (lag === 0) return data
  return {
    ...data,
    clockMs: Math.max(0, data.clockMs - lag),
    shotClockMs: shotRunning ? Math.max(0, data.shotClockMs - lag) : data.shotClockMs,
  }
}

function applyMessage(msg: SyncMessage | undefined): boolean {
  if (msg?.kind === 'full' && msg.data?.home && msg.data?.away) {
    const { sentAt, ...state } = msg.data
    if (isStaleMatch(state)) return false
    useGameStore.setState(
      compensate(state, state.clockRunning, sentAt, state.shotClockRunning !== false),
    )
    return true
  }
  if (msg?.kind === 'clock' && typeof msg.data?.clockMs === 'number') {
    const { sentAt, matchId, ...clock } = msg.data
    const live = useGameStore.getState()
    if (matchId !== undefined && matchId !== (live.match?.id ?? null)) return false
    useGameStore.setState(
      compensate(clock, live.clockRunning, sentAt, live.shotClockRunning !== false),
    )
    return true
  }
  return false
}

function openLocalChannel() {
  try {
    return new BroadcastChannel(`${CHANNEL}:${gameId}`)
  } catch {
    return null
  }
}

function openRemoteChannel() {
  return supabase?.channel(`game:${gameId}`, {
    config: { broadcast: { self: false } },
  })
}

function listenRemote(channel: RealtimeChannel, onMessage: (msg: SyncMessage) => void) {
  return channel
    .on('broadcast', { event: 'full' }, ({ payload }) =>
      onMessage({ kind: 'full', data: payload as GameState & { sentAt?: number } }),
    )
    .on('broadcast', { event: 'clock' }, ({ payload }) =>
      onMessage({
        kind: 'clock',
        data: payload as ClockPayload & { sentAt?: number },
      }),
    )
    .on('broadcast', { event: 'sound' }, ({ payload }) =>
      onMessage({ kind: 'sound', data: payload as SoundMessage }),
    )
}

let sendCue: ((msg: SoundMessage) => void) | null = null

/** Putar / hentikan lagu di layar penonton. */
export function sendSoundCue(cue: SoundCue, song?: string) {
  sendCue?.({ cue, song })
}

/** State terakhir dari database; jam yang berjalan dikoreksi sesuai umur data. */
async function fetchRemoteState(): Promise<GameState | null> {
  if (!supabase) return null
  const { data, error } = await supabase
    .from(TABLE)
    .select('state, updated_at')
    .eq('id', gameId)
    .maybeSingle()
  if (error || !data?.state?.home || !data?.state?.away) return null
  const state = data.state as GameState
  const savedAt = data.updated_at ? new Date(data.updated_at as string).getTime() : undefined
  return compensate(state, state.clockRunning, savedAt, state.shotClockRunning !== false)
}

let flushPending: (() => void) | null = null

/** Simpan state sekarang ke Supabase tanpa menunggu jeda (mis. sebelum ganti laga). */
export function flushGameSave() {
  flushPending?.()
}

function saveMatch(state: GameState) {
  if (!supabase || !state.match || state.status === 'setup') return
  saveMatchProgress(state.match.id, snapshot(state)).catch((e: Error) =>
    console.warn('Gagal menyimpan skor laga:', e.message),
  )
}

/**
 * Sinkron scoreboard per kode lapangan: antar tab via BroadcastChannel,
 * antar perangkat via Supabase Realtime, dan state disimpan ke tabel `games`.
 * Mode `broadcast` (admin) mengirim sekaligus menerima perubahan operator lain;
 * mode `receive` (layar penonton) hanya menerima.
 */
export function useScoreboardSync(mode: 'broadcast' | 'receive') {
  const clockRunning = useGameStore((s) => s.clockRunning)

  useEffect(() => {
    const bc = openLocalChannel()
    const channel = openRemoteChannel()
    return mode === 'receive' ? receive(bc, channel) : broadcast(bc, channel)
  }, [mode])

  useEffect(() => {
    if (mode !== 'receive' || !clockRunning) return
    let last: number | null = null
    const timer = window.setInterval(() => {
      const now = performance.now()
      if (last !== null) {
        const delta = now - last
        if (delta > 0 && delta < 250) useGameStore.getState().tick(delta)
      }
      last = now
    }, 100)
    return () => window.clearInterval(timer)
  }, [mode, clockRunning])
}

function receive(bc: BroadcastChannel | null, channel?: RealtimeChannel) {
  let gotLive = false
  const apply = (msg: SyncMessage | undefined) => {
    if (msg?.kind === 'sound') {
      if (msg.data?.cue === 'play') playSong(songById(msg.data.song).url)
      else if (msg.data?.cue === 'stop') stopSong()
      return
    }
    if (applyMessage(msg)) gotLive = true
  }

  if (bc) bc.onmessage = (ev: MessageEvent<SyncMessage>) => apply(ev.data)

  if (channel) {
    listenRemote(channel, apply).subscribe()
    void fetchRemoteState().then((state) => {
      if (state && !gotLive) useGameStore.setState(state)
    })
  }

  return () => {
    bc?.close()
    if (channel) void supabase?.removeChannel(channel)
  }
}

function broadcast(bc: BroadcastChannel | null, channel?: RealtimeChannel) {
  let disposed = false
  let ready = false
  let hydrated = !supabase
  let applying = false
  /** Hanya perangkat yang menekan Start yang mengirim angka jam selama jam berjalan. */
  let ownsClock = false
  let lastLocal = 0
  let lastClock = 0
  let prev: SyncKey | null = keyOf(useGameStore.getState())
  let clockTimer: number | undefined
  let saveTimer: number | undefined

  const send = (msg: SyncMessage) => {
    if (!channel || !ready || !hydrated) return
    void channel.send({
      type: 'broadcast',
      event: msg.kind,
      payload: { ...msg.data, sentAt: Date.now() },
    })
  }

  const sendFull = () => {
    window.clearTimeout(clockTimer)
    clockTimer = undefined
    lastClock = performance.now()
    send({ kind: 'full', data: snapshot(useGameStore.getState()) })
  }

  const sendClock = () => {
    clockTimer = undefined
    const state = useGameStore.getState()
    if (state.clockRunning && !ownsClock) return
    lastClock = performance.now()
    send({ kind: 'clock', data: clockOf(state) })
  }

  const save = () => {
    window.clearTimeout(saveTimer)
    saveTimer = undefined
    if (!supabase || !hydrated) return
    void supabase
      .from(TABLE)
      .select('state')
      .eq('id', gameId)
      .maybeSingle()
      .then(({ data }) => {
        const court = data?.state as GameState | undefined
        const latest = useGameStore.getState()
        if (
          court?.home &&
          court.match?.id !== latest.match?.id &&
          openedAt(court) >= openedAt(latest)
        ) {
          applyRemote({ kind: 'full', data: court })
          return
        }
        saveMatch(latest)
        return supabase!
          .from(TABLE)
          .upsert({
            id: gameId,
            state: snapshot(latest),
            updated_at: new Date().toISOString(),
          })
          .then(({ error }) => {
            if (error) console.warn('Gagal menyimpan game ke Supabase:', error.message)
          })
      })
  }
  flushPending = save

  const scheduleSave = () => {
    if (supabase && saveTimer === undefined) {
      saveTimer = window.setTimeout(save, SAVE_GAP_MS)
    }
  }

  /** Terapkan perubahan dari operator lain tanpa memantulkannya kembali. */
  const applyRemote = (msg: SyncMessage | undefined) => {
    const wasRunning = useGameStore.getState().clockRunning
    applying = true
    try {
      if (!applyMessage(msg)) return false
    } finally {
      applying = false
    }
    if (msg?.kind === 'full' && msg.data.clockRunning !== wasRunning) ownsClock = false
    prev = keyOf(useGameStore.getState())
    return true
  }

  const unsub = useGameStore.subscribe((state) => {
    if (applying) return
    const key = keyOf(state)
    const clockOnly = prev !== null && isClockOnlyChange(prev, key)
    if (prev && !prev.clockRunning && key.clockRunning) ownsClock = true
    prev = key
    const now = performance.now()

    if (bc && (!clockOnly || now - lastLocal >= LOCAL_GAP_MS)) {
      lastLocal = now
      bc.postMessage(
        clockOnly
          ? ({ kind: 'clock', data: clockOf(state) } satisfies SyncMessage)
          : ({ kind: 'full', data: snapshot(state) } satisfies SyncMessage),
      )
    }

    if (channel) {
      const wait = REMOTE_CLOCK_GAP_MS - (now - lastClock)
      if (!clockOnly) sendFull()
      else if (wait <= 0) sendClock()
      else if (clockTimer === undefined) clockTimer = window.setTimeout(sendClock, wait)
    }

    scheduleSave()
  })

  if (bc) bc.onmessage = (ev: MessageEvent<SyncMessage>) => applyRemote(ev.data)

  if (channel) {
    listenRemote(channel, (msg) => {
      if (applyRemote(msg) && msg.kind === 'full') hydrated = true
    }).subscribe((status) => {
      if (status !== 'SUBSCRIBED') return
      ready = true
      if (hydrated) sendFull()
    })
  }

  if (supabase) {
    void fetchRemoteState().then((state) => {
      if (disposed || hydrated) return
      if (state && openedAt(state) >= openedAt(useGameStore.getState())) {
        applyRemote({ kind: 'full', data: state })
      }
      hydrated = true
      if (!state) {
        save()
        sendFull()
      }
    })
  }

  const cue = (data: SoundMessage) => {
    bc?.postMessage({ kind: 'sound', data } satisfies SyncMessage)
    if (channel && ready) {
      void channel.send({ type: 'broadcast', event: 'sound', payload: data })
    }
  }
  sendCue = cue

  const onHide = () => save()
  window.addEventListener('pagehide', onHide)

  return () => {
    disposed = true
    if (flushPending === save) flushPending = null
    if (sendCue === cue) sendCue = null
    unsub()
    window.removeEventListener('pagehide', onHide)
    window.clearTimeout(clockTimer)
    if (saveTimer !== undefined) save()
    bc?.close()
    if (channel) void supabase?.removeChannel(channel)
  }
}
