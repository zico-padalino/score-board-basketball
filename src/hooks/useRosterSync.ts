import { useEffect } from 'react'
import { syncLiveRoster } from '../lib/matchLauncher'

/** Tarik nama pemain terbaru dari turnamen ke operator dan layar admin. */
export function useRosterSync() {
  useEffect(() => {
    const run = () => {
      void syncLiveRoster().catch(() => undefined)
    }
    run()
    const timer = window.setInterval(run, 8000)
    window.addEventListener('focus', run)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', run)
    }
  }, [])
}
