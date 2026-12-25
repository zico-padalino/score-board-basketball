import { useEffect } from 'react'
import { useGameStore } from '../store/gameStore'
import { playPeriodBuzzer, playShotClockBuzzer, unlockAudio } from '../utils/buzzer'

/** Jam yang di-nolkan manual dari angka besar tidak dianggap habis. */
const NEAR_ZERO_MS = 1500

/** Buzzer di layar penonton: bunyi saat jam/shot clock yang berjalan mencapai 0. */
export function useDisplayBuzzer(enabled: boolean) {
  useEffect(() => {
    const unlock = () => void unlockAudio()
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [])

  useEffect(() => {
    if (!enabled) return
    return useGameStore.subscribe((s, prev) => {
      const ran = s.clockRunning || prev.clockRunning
      if (!ran) return
      const expired = (now: number, before: number) =>
        before > 0 && before <= NEAR_ZERO_MS && now === 0
      if (expired(s.clockMs, prev.clockMs)) playPeriodBuzzer(false)
      else if (s.config.shotClockEnabled !== false && expired(s.shotClockMs, prev.shotClockMs)) {
        playShotClockBuzzer(false)
      }
    })
  }, [enabled])
}
