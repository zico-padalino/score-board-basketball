import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { TeamLogo } from '../components/TeamLogo'
import { setCountdownSound, useCountdownSoundEnabled } from '../hooks/useCountdownVoice'
import { sendSoundCue, snapshot } from '../hooks/useScoreboardSync'
import { unlockAudio } from '../utils/buzzer'
import { courtLabel, gameId } from '../lib/gameRoom'
import { SONGS, songById } from '../lib/songs'
import { finalizeMatch } from '../lib/tournamentApi'
import { useGameStore } from '../store/gameStore'
import type { Player, TeamId } from '../types/game'
import {
  formatClock,
  formatClockInput,
  formatShotClock,
  parseClockInput,
  periodLabel,
  periodsOf,
} from '../utils/format'
import { teamFoulsInPeriod, teamScore } from '../utils/stats'

type Toast = { id: number; text: string; tone: 'ok' | 'warn' | 'err' }

export function OperatorPage() {
  const state = useGameStore()
  const [selected, setSelected] = useState<{
    teamId: TeamId
    playerId: string
  } | null>(null)
  const [benchOpen, setBenchOpen] = useState<{ home: boolean; away: boolean }>({
    home: false,
    away: false,
  })
  const [mobileTeam, setMobileTeam] = useState<TeamId>('home')
  const [toast, setToast] = useState<Toast | null>(null)
  const [flash, setFlash] = useState(0)
  /** Bench player waiting to replace someone on court */
  const [pendingSubIn, setPendingSubIn] = useState<{
    teamId: TeamId
    playerId: string
  } | null>(null)

  const homeScore = teamScore(state.scoreEvents, 'home')
  const awayScore = teamScore(state.scoreEvents, 'away')
  const homeFouls = teamFoulsInPeriod(state, 'home', state.period)
  const awayFouls = teamFoulsInPeriod(state, 'away', state.period)
  const shotOn = state.config.shotClockEnabled !== false
  const shotPaused = shotOn && state.shotClockRunning === false
  const shotLow = state.shotClockMs <= 5000
  const clockLow = state.clockMs <= 10000

  const selectedPlayer = useMemo(() => {
    if (!selected) return null
    const team = selected.teamId === 'home' ? state.home : state.away
    return team.players.find((p) => p.id === selected.playerId) ?? null
  }, [selected, state.home, state.away])

  const selectedStats = selected
    ? state.playerStats[selected.playerId]
    : null

  const recent = useMemo(
    () =>
      [...state.events]
        .filter((e) =>
          [
            'fg2_made',
            'fg3_made',
            'ft_made',
            'foul_personal',
            'foul_technical',
            'foul_unsportsmanlike',
            'timeout',
            'ast',
            'reb_off',
            'reb_def',
            'stl',
            'blk',
            'tov',
            'score_adjust',
          ].includes(e.type),
        )
        .slice(-8)
        .reverse(),
    [state.events],
  )

  const showToast = (text: string, tone: Toast['tone'] = 'ok') => {
    const id = Date.now()
    setToast({ id, text, tone })
    setFlash((n) => n + 1)
  }

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 1800)
    return () => window.clearTimeout(t)
  }, [toast])

  const [savingResult, setSavingResult] = useState(false)
  const [scoreEdit, setScoreEdit] = useState<{ teamId: TeamId; value: string } | null>(null)
  const [adjustOpen, setAdjustOpen] = useState(false)
  const [songId, setSongId] = useState(SONGS[0].id)
  const [playingSong, setPlayingSong] = useState<string | null>(null)
  const songTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(songTimer.current), [])
  const playSongOnDisplay = (id: string) => {
    window.clearTimeout(songTimer.current)
    sendSoundCue('play', id)
    setPlayingSong(id)
    songTimer.current = window.setTimeout(() => setPlayingSong(null), songById(id).durationMs)
  }
  const stopSongOnDisplay = () => {
    window.clearTimeout(songTimer.current)
    sendSoundCue('stop')
    setPlayingSong(null)
  }
  const [scorePicker, setScorePicker] = useState<{
    teamId: TeamId
    points: 1 | 2 | 3 | -1
  } | null>(null)
  const soundOn = useCountdownSoundEnabled()

  const finish = async () => {
    const match = state.match
    if (!match) {
      state.finishGame()
      showToast('Game selesai', 'warn')
      return
    }
    if (homeScore === awayScore) {
      showToast('Skor imbang — lanjutkan overtime dulu', 'warn')
      return
    }
    const ok = window.confirm(
      `Akhiri laga dan simpan hasil?\n${state.home.name} ${homeScore} – ${awayScore} ${state.away.name}`,
    )
    if (!ok) return
    state.finishGame()
    setSavingResult(true)
    try {
      await finalizeMatch(match.id, snapshot(useGameStore.getState()))
      showToast('Hasil tersimpan ke jadwal', 'ok')
    } catch {
      showToast('Gagal menyimpan hasil — cek koneksi', 'err')
    } finally {
      setSavingResult(false)
    }
  }

  const requirePlayer = () => {
    if (!selected) {
      showToast('Pilih pemain dulu', 'warn')
      return null
    }
    return selected
  }

  const withPlayer = (
    fn: (sel: NonNullable<typeof selected>) => void,
    label: string,
    tone: Toast['tone'] = 'ok',
  ) => {
    const sel = requirePlayer()
    if (!sel) return
    fn(sel)
    const p = findPlayer(sel.teamId, sel.playerId)
    showToast(p ? `${label} · #${p.number} ${p.name}` : label, tone)
    // aksi berikutnya wajib memilih pemain lagi
    setSelected(null)
  }

  const toggleClock = () => {
    const s = useGameStore.getState()
    if (s.status === 'ready' || s.status === 'setup') {
      s.startGame()
      showToast('Jam dimulai')
    } else {
      const wasRunning = s.clockRunning
      s.toggleClock()
      showToast(wasRunning ? 'Jam di-pause' : 'Jam jalan')
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      const s = useGameStore.getState()

      if (e.code === 'Space') {
        e.preventDefault()
        toggleClock()
        return
      }
      const shotOn = s.config.shotClockEnabled !== false
      if (e.key === '4' && shotOn) {
        s.resetShotClock()
        showToast('Shot clock 24')
        return
      }
      if (e.key === '5' && shotOn) {
        s.resetShotClock(14_000)
        showToast('Shot clock 14')
        return
      }
      if (e.key === '6' && shotOn) {
        e.preventDefault()
        s.resetShotClock(12_000)
        showToast('Shot clock 12')
        return
      }
      if ((e.key === 'p' || e.key === 'P') && shotOn) {
        e.preventDefault()
        const paused = s.shotClockRunning === false
        s.toggleShotClock()
        showToast(paused ? 'Shot clock jalan' : 'Shot clock di-pause', paused ? 'ok' : 'warn')
        return
      }
      if (e.key === 'z' || e.key === 'Z') {
        s.undoLastScore()
        showToast('Undo skor', 'warn')
        return
      }
      const actionKey = ['1', '2', '3', 'f', 'F'].includes(e.key)
      if (!actionKey) return
      if (!selected) {
        showToast('Pilih pemain dulu', 'warn')
        return
      }
      const team = selected.teamId === 'home' ? s.home : s.away
      const p = team.players.find((x) => x.id === selected.playerId)
      const who = p ? ` · #${p.number} ${p.name}` : ''
      if (e.key === '1') {
        s.recordScore(selected.teamId, 1, selected.playerId)
        showToast(`+1 FT${who}`)
      } else if (e.key === '2') {
        s.recordScore(selected.teamId, 2, selected.playerId)
        showToast(`+2${who}`)
      } else if (e.key === '3') {
        s.recordScore(selected.teamId, 3, selected.playerId)
        showToast(`+3${who}`)
      } else {
        s.recordFoul(selected.teamId, selected.playerId)
        showToast(`Foul${who}`, 'err')
      }
      setSelected(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected])

  const eventLabel = (type: string) => {
    const map: Record<string, string> = {
      fg2_made: '+2',
      fg3_made: '+3',
      ft_made: '+1',
      foul_personal: 'FOUL',
      foul_technical: 'FOUL T',
      foul_unsportsmanlike: 'FOUL U',
      timeout: 'TIMEOUT',
      ast: 'AST',
      reb_off: 'OREB',
      reb_def: 'DREB',
      stl: 'STL',
      blk: 'BLK',
      tov: 'TOV',
    }
    return map[type] ?? type
  }

  const findPlayer = (teamId: TeamId, playerId: string | null) => {
    if (!playerId) return null
    const team = teamId === 'home' ? state.home : state.away
    return team.players.find((p) => p.id === playerId) ?? null
  }

  const renderFoulDots = (count: number, max = 5) => (
    <div className="foul-dots" aria-label={`${count} fouls`}>
      {Array.from({ length: max }, (_, i) => (
        <span key={i} className={i < count ? 'on' : ''} />
      ))}
    </div>
  )

  const startSubIn = (teamId: TeamId, playerId: string) => {
    const team = teamId === 'home' ? state.home : state.away
    const onCourt = team.players.filter((p) => p.active)
    const player = team.players.find((p) => p.id === playerId)
    if (!player || player.active) return

    // Ada slot kosong → langsung masuk
    if (onCourt.length < state.config.playersOnCourt) {
      const ok = state.togglePlayerActive(teamId, playerId)
      if (ok) {
        setSelected({ teamId, playerId })
        setPendingSubIn(null)
        showToast(`#${player.number} masuk court`)
      }
      return
    }

    // Lapangan penuh → pilih pemain yang diganti
    setSelected({ teamId, playerId })
    setPendingSubIn({ teamId, playerId })
    setBenchOpen((s) => ({ ...s, [teamId]: true }))
    showToast('Pilih pemain ON COURT yang diganti', 'warn')
  }

  const handlePlayerClick = (teamId: TeamId, p: Player) => {
    // Mode ganti: klik pemain on court untuk diganti
    if (
      pendingSubIn &&
      pendingSubIn.teamId === teamId &&
      p.active &&
      p.id !== pendingSubIn.playerId
    ) {
      const team = teamId === 'home' ? state.home : state.away
      const inn = team.players.find((x) => x.id === pendingSubIn.playerId)
      const ok = state.substitutePlayers(
        teamId,
        pendingSubIn.playerId,
        p.id,
      )
      if (ok) {
        showToast(`Sub: #${inn?.number ?? '?'} masuk · #${p.number} keluar`)
        setSelected({ teamId, playerId: pendingSubIn.playerId })
        setPendingSubIn(null)
      } else {
        showToast('Gagal ganti pemain', 'err')
      }
      return
    }

    setSelected({ teamId, playerId: p.id })
    setMobileTeam(teamId)
    if (pendingSubIn && pendingSubIn.playerId !== p.id) {
      setPendingSubIn(null)
    }
  }

  const renderPlayerBtn = (teamId: TeamId, p: Player) => {
    const st = state.playerStats[p.id]
    const isSelected =
      selected?.teamId === teamId && selected.playerId === p.id
    const fouledOut = (st?.pf ?? 0) >= state.config.maxPersonalFouls
    const isPendingIn =
      pendingSubIn?.teamId === teamId && pendingSubIn.playerId === p.id
    const isSwapTarget =
      Boolean(pendingSubIn) &&
      pendingSubIn?.teamId === teamId &&
      p.active &&
      !isPendingIn

    return (
      <button
        key={p.id}
        type="button"
        className={[
          'jersey',
          isSelected ? 'selected' : '',
          !p.active ? 'bench' : '',
          fouledOut ? 'fouled-out' : '',
          isPendingIn ? 'pending-in' : '',
          isSwapTarget ? 'swap-target' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onClick={() => handlePlayerClick(teamId, p)}
        disabled={fouledOut && !isSwapTarget}
        title={
          isSwapTarget
            ? `Ganti keluar: #${p.number}`
            : fouledOut
              ? 'Foul out'
              : `#${p.number} ${p.name}`
        }
      >
        <span className="jersey-num">{p.number}</span>
        <span className="jersey-meta">
          <span className="jersey-name">{p.name}</span>
          <span className="jersey-stats">
            {st?.pts ?? 0}p · {st?.pf ?? 0}f
            {isSwapTarget ? ' · klik untuk keluar' : ''}
          </span>
        </span>
        {renderFoulDots(st?.pf ?? 0)}
      </button>
    )
  }

  /** Skor dari kartu tim: masuk ke pemain terpilih, atau tanya siapa pencetaknya. */
  /** Poin tim yang tercatat tanpa pemain (data lama / edit skor). */
  const teamOnlyPoints = (teamId: TeamId) => {
    const team = teamId === 'home' ? state.home : state.away
    const total = teamId === 'home' ? homeScore : awayScore
    return total - team.players.reduce((s, p) => s + (state.playerStats[p.id]?.pts ?? 0), 0)
  }

  /**
   * Skor dari kartu tim: kalau tim punya daftar pemain, pemain wajib dipilih
   * (langsung bila sudah dipilih, kalau belum lewat jendela pilih pemain).
   * Tim tanpa daftar pemain langsung dicatat ke skor tim.
   */
  const teamScoreAction = (teamId: TeamId, points: 1 | 2 | 3 | -1) => {
    const team = teamId === 'home' ? state.home : state.away
    if (team.players.length === 0) {
      applyTeamScore(teamId, points, null)
      return
    }
    if (selected?.teamId === teamId) {
      applyTeamScore(teamId, points, selected.playerId)
      return
    }
    setScorePicker({ teamId, points })
  }

  const applyTeamScore = (teamId: TeamId, points: 1 | 2 | 3 | -1, playerId: string | null) => {
    const team = teamId === 'home' ? state.home : state.away
    const player = playerId ? team.players.find((p) => p.id === playerId) : null
    const who = player ? `#${player.number} ${player.name}` : team.shortName
    if (points === -1) {
      state.correctScore(teamId, -1, playerId)
      showToast(`${who} −1`, 'warn')
    } else {
      state.recordScore(teamId, points, playerId)
      showToast(`${who} +${points}${points === 1 ? ' FT' : ''}`)
    }
    setScorePicker(null)
    setSelected(null)
  }

  const editClock = () => {
    const s = useGameStore.getState()
    const input = window.prompt(
      'Waktu pertandingan (contoh 5:30, 0:45, atau 12.5 detik):',
      formatClockInput(s.clockMs),
    )
    if (input === null) return
    const ms = parseClockInput(input)
    if (ms === null) {
      showToast('Format waktu salah. Contoh: 5:30 atau 45', 'err')
      return
    }
    const max = 99 * 60_000 + 59_000
    s.setClockMs(Math.min(ms, max))
    showToast(`Waktu jadi ${formatClock(Math.min(ms, max))}`)
  }

  const editShotClock = () => {
    const s = useGameStore.getState()
    const input = window.prompt('Shot clock (detik, contoh 24 atau 8.5):', formatClockInput(s.shotClockMs))
    if (input === null) return
    const ms = parseClockInput(input)
    if (ms === null || ms > 99_000) {
      showToast('Shot clock harus 0–99 detik', 'err')
      return
    }
    s.setShotClockMs(ms)
    showToast(`Shot clock jadi ${formatShotClock(ms)}`)
  }

  const editScore = (teamId: TeamId) => {
    const current = teamId === 'home' ? homeScore : awayScore
    setScoreEdit({ teamId, value: String(current) })
  }

  const applyScoreEdit = () => {
    if (!scoreEdit) return
    const team = scoreEdit.teamId === 'home' ? state.home : state.away
    const value = Number.parseInt(scoreEdit.value.trim(), 10)
    if (!Number.isFinite(value) || value < 0) {
      showToast('Skor harus angka 0 atau lebih', 'err')
      return
    }
    state.setTeamScore(scoreEdit.teamId, value)
    showToast(`Skor ${team.shortName} jadi ${value}`, 'warn')
    setScoreEdit(null)
  }

  const renderTeamCol = (teamId: TeamId) => {
    const team = teamId === 'home' ? state.home : state.away
    const scoreVal = teamId === 'home' ? homeScore : awayScore
    const fouls = teamId === 'home' ? homeFouls : awayFouls
    const onCourt = team.players.filter((p) => p.active)
    const bench = team.players.filter((p) => !p.active)
    const showBench = benchOpen[teamId]

    return (
      <section
        className={`op-team op-team-${teamId}`}
        style={{ ['--team-color' as string]: team.color }}
      >
        <header className="op-team-head">
          <div className="op-team-title">
            <TeamLogo team={team} size="md" />
            <div>
              <div className="op-team-label">
                {teamId === 'home' ? 'HOME' : 'AWAY'}
                {state.possession === teamId && (
                  <span className="pos-pill">BALL</span>
                )}
                {fouls >= 5 && <span className="bonus-pill">BONUS</span>}
              </div>
              <h2>{team.name}</h2>
            </div>
          </div>
          <button
            type="button"
            className="op-team-score"
            title="Ketuk untuk edit skor"
            onClick={() => editScore(teamId)}
          >
            {scoreVal}
          </button>
        </header>
        {scoreEdit?.teamId === teamId && (
          <form
            className="op-score-edit"
            onSubmit={(e) => {
              e.preventDefault()
              applyScoreEdit()
            }}
          >
            <label>
              Skor {team.name}
              <input
                type="number"
                inputMode="numeric"
                min={0}
                autoFocus
                value={scoreEdit.value}
                onChange={(e) => setScoreEdit({ teamId, value: e.target.value })}
              />
            </label>
            <button type="submit" className="btn btn-sm btn-primary">
              Simpan
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setScoreEdit(null)}>
              Batal
            </button>
          </form>
        )}

        <div className="op-team-meta">
          <div>
            <span className="meta-label">Team fouls</span>
            {renderFoulDots(Math.min(fouls, 5))}
            <strong>{fouls}</strong>
            <button
              type="button"
              className="btn btn-sm btn-ghost op-foul-minus"
              aria-label={`Kurangi foul ${team.name}`}
              title="Hapus foul terakhir di babak ini"
              disabled={fouls === 0}
              onClick={() => {
                if (useGameStore.getState().undoLastFoul(teamId, state.period)) {
                  showToast(`Foul terakhir ${team.shortName} dikurangi`, 'warn')
                }
              }}
            >
              −
            </button>
          </div>
          <div>
            <span className="meta-label">Timeout</span>
            <strong>
              {team.timeoutsUsed}/{state.config.timeoutsPerTeam}
            </strong>
          </div>
        </div>

        <div className="op-team-quick">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              state.recordTimeout(teamId)
              showToast(`Timeout ${team.name}`, 'warn')
            }}
          >
            Timeout
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              state.setPossession(teamId)
              showToast(`Possession ${team.shortName}`)
            }}
          >
            Ball
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => teamScoreAction(teamId, 2)}
          >
            +2
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => teamScoreAction(teamId, 3)}
          >
            +3
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost op-minus"
            disabled={scoreVal <= 0}
            title="Kurangi 1 poin dari pemain / tim"
            onClick={() => teamScoreAction(teamId, -1)}
          >
            −1
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            title="+1 lemparan bebas"
            onClick={() => teamScoreAction(teamId, 1)}
          >
            +1
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost op-edit-score"
            onClick={() => editScore(teamId)}
          >
            Edit skor
          </button>
        </div>

        <div className="op-section-label">
          On court
          {pendingSubIn?.teamId === teamId && (
            <span className="sub-hint"> — klik pemain yang diganti</span>
          )}
        </div>
        <div className="jersey-grid">{onCourt.map((p) => renderPlayerBtn(teamId, p))}</div>

        <button
          type="button"
          className="bench-toggle"
          onClick={() =>
            setBenchOpen((s) => ({ ...s, [teamId]: !s[teamId] }))
          }
        >
          Bench ({bench.length}) {showBench ? '▴' : '▾'}
        </button>
        {showBench && (
          <div className="jersey-grid bench-grid">
            {bench.map((p) => renderPlayerBtn(teamId, p))}
          </div>
        )}
      </section>
    )
  }

  const hasPlayer = Boolean(selected && selectedPlayer)

  return (
    <main className="page wide op-page">
      {toast && (
        <div className={`op-toast ${toast.tone}`} key={toast.id}>
          {toast.text}
        </div>
      )}

      {scorePicker && (() => {
        const team = scorePicker.teamId === 'home' ? state.home : state.away
        const minus = scorePicker.points === -1
        const ordered = [...team.players].sort((a, b) => Number(b.active) - Number(a.active))
        return (
          <div className="score-picker-backdrop" onClick={() => setScorePicker(null)}>
            <div
              className="score-picker"
              role="dialog"
              aria-label="Pilih pencetak poin"
              style={{ ['--team-color' as string]: team.color }}
              onClick={(e) => e.stopPropagation()}
            >
              <header>
                <strong>
                  {minus ? 'Kurangi 1 poin dari' : `Siapa yang mencetak +${scorePicker.points}?`}
                </strong>
                <span>{team.name}</span>
              </header>
              <div className="score-picker-grid">
                {ordered.map((p) => {
                  const pts = state.playerStats[p.id]?.pts ?? 0
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`score-picker-player ${p.active ? 'on-court' : 'bench'}`}
                      disabled={minus && pts <= 0}
                      onClick={() => applyTeamScore(scorePicker.teamId, scorePicker.points, p.id)}
                    >
                      <b>{p.number}</b>
                      <span>{p.name}</span>
                      <small>
                        {pts} pts{p.active ? '' : ' · bench'}
                      </small>
                    </button>
                  )
                })}
              </div>
              <div className="score-picker-actions">
                {minus && teamOnlyPoints(scorePicker.teamId) > 0 ? (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    title="Kurangi dari poin tim yang belum tercatat per pemain"
                    onClick={() => applyTeamScore(scorePicker.teamId, -1, null)}
                  >
                    Kurangi dari poin tim ({teamOnlyPoints(scorePicker.teamId)})
                  </button>
                ) : (
                  <span className="muted picker-hint">Pilih pemain yang mencetak poin.</span>
                )}
                <button type="button" className="btn btn-ghost" onClick={() => setScorePicker(null)}>
                  Batal
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {state.match && (
        <div className="op-match-banner">
          <span>
            <strong>Laga turnamen</strong> {state.match.label}
          </span>
          <div className="btn-row">
            <Link className="btn btn-sm btn-ghost" to={`/admin/turnamen/${state.match.tournamentId}`}>
              Jadwal
            </Link>
            {state.status === 'finished' ? (
              <span className="tag ready">Hasil tersimpan</span>
            ) : (
              <button
                type="button"
                className="btn btn-sm btn-success"
                disabled={savingResult}
                onClick={() => void finish()}
              >
                Akhiri & simpan hasil
              </button>
            )}
          </div>
        </div>
      )}

      <div className="operator">
        <header className={`op-toolbar ${adjustOpen ? 'adjust-open' : ''} ${shotOn ? '' : 'no-shot'}`}>
          <div className="op-toolbar-left">
            <span className={`tag ${state.status === 'live' ? 'live' : 'ready'}`}>
              {state.status}
            </span>
            <span className="op-period">{periodLabel(state.period, periodsOf(state.config))}</span>
            <span className="op-court" title="Semua perangkat admin di lapangan ini sinkron">
              {courtLabel(gameId)}
            </span>
          </div>

          <div className="op-clock-block">
            <button
              type="button"
              className={`op-main-clock ${clockLow ? 'low' : ''} ${
                state.clockRunning ? 'running' : ''
              }`}
              onClick={toggleClock}
              title="Space: start/pause waktu pertandingan"
            >
              {formatClock(state.clockMs)}
            </button>
            {shotOn && (
              <button
                type="button"
                className={`op-shot ${shotLow ? 'low' : ''} ${shotPaused ? 'paused' : ''}`}
                title="Pause / lanjutkan shot clock"
                onClick={() => {
                  state.toggleShotClock()
                  showToast(shotPaused ? 'Shot clock jalan' : 'Shot clock di-pause', shotPaused ? 'ok' : 'warn')
                }}
              >
                <span>{shotPaused ? 'PAUSE' : 'SHOT'}</span>
                <strong>{formatShotClock(state.shotClockMs)}</strong>
              </button>
            )}
          </div>

          <div className="op-toolbar-actions">
            <button
              type="button"
              className={`btn btn-sm op-start ${state.clockRunning ? 'btn-danger' : 'btn-primary'}`}
              onClick={toggleClock}
            >
              {state.clockRunning ? 'Pause waktu' : 'Start waktu'}
            </button>
            {shotOn && (
              <button
                type="button"
                className={`btn btn-sm op-shot-pause ${shotPaused ? 'on' : ''}`}
                title="Pause / lanjutkan shot clock · tombol P"
                onClick={() => {
                  state.toggleShotClock()
                  showToast(shotPaused ? 'Shot clock jalan' : 'Shot clock di-pause', shotPaused ? 'ok' : 'warn')
                }}
              >
                {shotPaused ? 'Lanjut shot' : 'Pause shot'}
              </button>
            )}
            <button
              type="button"
              className={`btn btn-sm op-shot-toggle ${shotOn ? 'on' : 'off'}`}
              aria-pressed={shotOn}
              title="Aktifkan / matikan shot clock 24 & 14"
              onClick={() => {
                state.setShotClockEnabled(!shotOn)
                showToast(shotOn ? 'Shot clock dimatikan' : 'Shot clock aktif', shotOn ? 'warn' : 'ok')
              }}
            >
              Shot {shotOn ? 'ON' : 'OFF'}
            </button>
            {shotOn && (
              <>
                <button
                  type="button"
                  className="btn btn-sm btn-navy"
                  onClick={() => {
                    state.resetShotClock()
                    showToast('Shot 24')
                  }}
                >
                  24
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-navy"
                  onClick={() => {
                    state.resetShotClock(14_000)
                    showToast('Shot 14')
                  }}
                >
                  14
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-navy"
                  title="Shot clock 12 · tombol 6"
                  onClick={() => {
                    state.resetShotClock(12_000)
                    showToast('Shot 12')
                  }}
                >
                  12
                </button>
              </>
            )}
            <div className="op-song">
              <select
                value={songId}
                title="Pilih lagu untuk layar penonton"
                onChange={(e) => {
                  setSongId(e.target.value)
                  if (playingSong) playSongOnDisplay(e.target.value)
                }}
              >
                {SONGS.map((song) => (
                  <option key={song.id} value={song.id}>
                    {song.label} · {song.title}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={`btn btn-sm op-hype ${playingSong ? 'on' : ''}`}
                title="Putar / hentikan lagu di layar penonton"
                onClick={() => (playingSong ? stopSongOnDisplay() : playSongOnDisplay(songId))}
              >
                {playingSong ? '■ Stop' : '🔊 Play'}
              </button>
            </div>
            <button
              type="button"
              className={`btn btn-sm btn-ghost op-adjust-toggle ${adjustOpen ? 'open' : ''}`}
              aria-expanded={adjustOpen}
              title="Ganti babak & koreksi jam"
              onClick={() => setAdjustOpen((v) => !v)}
            >
              {adjustOpen ? '✕' : '⋯'}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost op-secondary"
              title="Babak sebelumnya"
              onClick={state.prevPeriod}
            >
              ← Babak
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost op-secondary"
              title="Babak berikutnya"
              onClick={state.nextPeriod}
            >
              Babak →
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost op-secondary"
              onClick={() => state.setClockMs(state.clockMs + 1000)}
            >
              +1s
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost op-secondary"
              onClick={() => state.setClockMs(Math.max(0, state.clockMs - 1000))}
            >
              −1s
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost op-secondary op-edit-clock"
              title="Ketik waktu pertandingan"
              onClick={editClock}
            >
              Edit waktu
            </button>
            {shotOn && (
              <button
                type="button"
                className="btn btn-sm btn-ghost op-secondary op-edit-shot"
                title="Ketik shot clock"
                onClick={editShotClock}
              >
                Edit shot
              </button>
            )}
            <button
              type="button"
              className={`btn btn-sm btn-ghost op-secondary op-sound ${soundOn ? 'on' : ''}`}
              title="Suara hitung mundur 10 detik terakhir di perangkat ini"
              onClick={() => {
                void unlockAudio()
                setCountdownSound(!soundOn)
                showToast(soundOn ? 'Suara hitung mundur mati' : 'Suara hitung mundur aktif')
              }}
            >
              Suara {soundOn ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost op-secondary op-reset"
              title="Ulang laga dari 0–0 dengan tim yang sama"
              onClick={() => {
                const label = `${state.home.name} vs ${state.away.name}`
                if (!window.confirm(`Reset skor ${label} ke 0–0?\nJam, foul, timeout, dan statistik pemain ikut diulang.`)) return
                state.restartGame()
                setAdjustOpen(false)
                showToast('Skor direset ke 0–0', 'warn')
              }}
            >
              Reset skor
            </button>
          </div>

          <div className="op-toolbar-links">
            <Link
              className="btn btn-sm btn-navy"
              to={`/display?game=${gameId}`}
              target="_blank"
              title={`Layar penonton ${courtLabel(gameId)}`}
            >
              Layar
            </Link>
            <Link className="btn btn-sm btn-ghost" to="/admin/scoresheet">
              Sheet
            </Link>
            <Link className="btn btn-sm btn-ghost" to="/admin/boxscore">
              Box
            </Link>
          </div>
        </header>

        <div className="op-scorestrip">
          <button
            type="button"
            className={`strip-team home ${mobileTeam === 'home' ? 'active' : ''}`}
            onClick={() => setMobileTeam('home')}
          >
            <TeamLogo team={state.home} size="sm" />
            <span>{state.home.name}</span>
            <strong>{homeScore}</strong>
          </button>
          <div className="strip-vs">vs</div>
          <button
            type="button"
            className={`strip-team away ${mobileTeam === 'away' ? 'active' : ''}`}
            onClick={() => setMobileTeam('away')}
          >
            <strong>{awayScore}</strong>
            <span>{state.away.name}</span>
            <TeamLogo team={state.away} size="sm" />
          </button>
        </div>

        <div className={`op-mobile-tabs`} role="tablist" aria-label="Pilih tim">
          <button
            type="button"
            role="tab"
            aria-selected={mobileTeam === 'home'}
            className={mobileTeam === 'home' ? 'active' : ''}
            onClick={() => setMobileTeam('home')}
            style={{ ['--team-color' as string]: state.home.color }}
          >
            <TeamLogo team={state.home} size="sm" />
            Home · {homeScore}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTeam === 'away'}
            className={mobileTeam === 'away' ? 'active' : ''}
            onClick={() => setMobileTeam('away')}
            style={{ ['--team-color' as string]: state.away.color }}
          >
            Away · {awayScore}
            <TeamLogo team={state.away} size="sm" />
          </button>
        </div>

        <div className={`op-main showing-${mobileTeam}`}>
          {renderTeamCol('home')}

          <section className={`op-console ${hasPlayer ? 'ready' : ''} flash-${flash % 2}`}>
            <div className="console-player">
              {hasPlayer && selected && selectedPlayer ? (
                <>
                  <div
                    className="console-jersey"
                    style={{
                      background:
                        selected.teamId === 'home'
                          ? state.home.color
                          : state.away.color,
                    }}
                  >
                    #{selectedPlayer.number}
                  </div>
                  <div>
                    <div className="console-name">{selectedPlayer.name}</div>
                    <div className="console-sub">
                      {(selected.teamId === 'home'
                        ? state.home
                        : state.away
                      ).name}{' '}
                      · {selectedStats?.pts ?? 0} PTS · {selectedStats?.pf ?? 0}{' '}
                      PF
                    </div>
                  </div>
                  {selectedPlayer.active ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => {
                        const ok = state.togglePlayerActive(
                          selected.teamId,
                          selected.playerId,
                        )
                        if (ok) {
                          setPendingSubIn(null)
                          showToast(`#${selectedPlayer.number} ke bench`, 'warn')
                        }
                      }}
                    >
                      Sub out
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() =>
                        startSubIn(selected.teamId, selected.playerId)
                      }
                    >
                      Sub in
                    </button>
                  )}
                </>
              ) : (
                <div className="console-empty">
                  <strong>Pilih pemain</strong>
                  <span>Lalu catat skor / statistik</span>
                </div>
              )}
            </div>

            {pendingSubIn && (
              <div className="sub-banner">
                <div>
                  <strong>Mode ganti pemain</strong>
                  <span>
                    Klik pemain di <em>On court</em> yang mau diganti, atau
                    batalkan.
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    setPendingSubIn(null)
                    showToast('Ganti dibatalkan', 'warn')
                  }}
                >
                  Batal
                </button>
              </div>
            )}

            <div className="op-action-dock">
              <div className="dock-player">
                {hasPlayer && selectedPlayer ? (
                  <>
                    <strong>#{selectedPlayer.number}</strong>
                    <span>{selectedPlayer.name}</span>
                  </>
                ) : (
                  <span className="muted">Pilih pemain dulu</span>
                )}
              </div>
              <div className="score-btns">
                <button
                  className="btn btn-success"
                  type="button"
                  disabled={!hasPlayer}
                  onClick={() =>
                    withPlayer(
                      (sel) => state.recordScore(sel.teamId, 1, sel.playerId),
                      '+1 FT',
                    )
                  }
                >
                  +1
                  <small>FT</small>
                </button>
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={!hasPlayer}
                  onClick={() =>
                    withPlayer(
                      (sel) => state.recordScore(sel.teamId, 2, sel.playerId),
                      '+2',
                    )
                  }
                >
                  +2
                  <small>FG</small>
                </button>
                <button
                  className="btn btn-navy"
                  type="button"
                  disabled={!hasPlayer}
                  onClick={() =>
                    withPlayer(
                      (sel) => state.recordScore(sel.teamId, 3, sel.playerId),
                      '+3',
                    )
                  }
                >
                  +3
                  <small>3PT</small>
                </button>
              </div>
              <div className="dock-controls">
                <button
                  className="btn btn-danger"
                  type="button"
                  disabled={!hasPlayer}
                  onClick={() =>
                    withPlayer(
                      (sel) => state.recordFoul(sel.teamId, sel.playerId),
                      'Foul',
                      'err',
                    )
                  }
                >
                  FOUL
                </button>
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() => {
                    state.undoLastScore()
                    showToast('Undo skor', 'warn')
                  }}
                >
                  Undo
                </button>
              </div>
            </div>

            <div className="console-group console-score-desktop">
              <div className="group-label">Skor</div>
              <div className="score-btns">
                <button
                  className="btn btn-success"
                  type="button"
                  disabled={!hasPlayer}
                  onClick={() =>
                    withPlayer(
                      (sel) => state.recordScore(sel.teamId, 1, sel.playerId),
                      '+1 FT',
                    )
                  }
                >
                  +1
                  <small>FT</small>
                </button>
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={!hasPlayer}
                  onClick={() =>
                    withPlayer(
                      (sel) => state.recordScore(sel.teamId, 2, sel.playerId),
                      '+2',
                    )
                  }
                >
                  +2
                  <small>FG</small>
                </button>
                <button
                  className="btn btn-navy"
                  type="button"
                  disabled={!hasPlayer}
                  onClick={() =>
                    withPlayer(
                      (sel) => state.recordScore(sel.teamId, 3, sel.playerId),
                      '+3',
                    )
                  }
                >
                  +3
                  <small>3PT</small>
                </button>
              </div>
            </div>

            <details className="console-more" open>
              <summary className="group-label">Miss &amp; Statistik</summary>
              <div className="console-group">
                <div className="stat-btns three">
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={!hasPlayer}
                    onClick={() =>
                      withPlayer(
                        (sel) => state.recordMiss(sel.teamId, '1', sel.playerId),
                        'Miss FT',
                      )
                    }
                  >
                    Miss FT
                  </button>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={!hasPlayer}
                    onClick={() =>
                      withPlayer(
                        (sel) => state.recordMiss(sel.teamId, '2', sel.playerId),
                        'Miss 2',
                      )
                    }
                  >
                    Miss 2
                  </button>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={!hasPlayer}
                    onClick={() =>
                      withPlayer(
                        (sel) => state.recordMiss(sel.teamId, '3', sel.playerId),
                        'Miss 3',
                      )
                    }
                  >
                    Miss 3
                  </button>
                </div>
              </div>
              <div className="console-group">
                <div className="stat-btns">
                  {(
                    [
                      ['reb_off', 'OREB'],
                      ['reb_def', 'DREB'],
                      ['ast', 'AST'],
                      ['stl', 'STL'],
                      ['blk', 'BLK'],
                      ['tov', 'TOV'],
                    ] as const
                  ).map(([type, label]) => (
                    <button
                      key={type}
                      className="btn btn-ghost"
                      type="button"
                      disabled={!hasPlayer}
                      onClick={() =>
                        withPlayer(
                          (sel) =>
                            state.recordStat(type, sel.teamId, sel.playerId),
                          label,
                        )
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </details>

            <div className="console-group console-control-desktop">
              <div className="group-label">Kontrol</div>
              <div className="stat-btns three">
                <button
                  className="btn btn-danger"
                  type="button"
                  disabled={!hasPlayer}
                  onClick={() =>
                    withPlayer(
                      (sel) => state.recordFoul(sel.teamId, sel.playerId),
                      'Foul',
                      'err',
                    )
                  }
                >
                  FOUL
                </button>
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() => {
                    state.undoLastScore()
                    showToast('Undo skor', 'warn')
                  }}
                >
                  Undo skor
                </button>
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() => void finish()}
                >
                  Akhiri
                </button>
              </div>
            </div>

            <div className="console-group points-group">
              <div className="group-label">Poin pemain</div>
              <div className="points-board">
                {(['home', 'away'] as const).map((side) => {
                  const team = state[side]
                  const total = side === 'home' ? homeScore : awayScore
                  const rows = team.players
                    .map((p) => ({ p, pts: state.playerStats[p.id]?.pts ?? 0, pf: state.playerStats[p.id]?.pf ?? 0 }))
                    .filter((r) => r.pts > 0)
                    .sort((a, b) => b.pts - a.pts || Number(a.p.number) - Number(b.p.number))
                  const teamOnly = total - rows.reduce((s, r) => s + r.pts, 0)
                  return (
                    <div key={side} className="points-team" style={{ ['--team-color' as string]: team.color }}>
                      <header>
                        <strong>{team.name}</strong>
                        <b>{total}</b>
                      </header>
                      {rows.length === 0 && teamOnly === 0 && <p className="muted">Belum ada poin</p>}
                      <ul>
                        {rows.map(({ p, pts, pf }) => (
                          <li key={p.id}>
                            <span className="pt-num">#{p.number}</span>
                            <span className="pt-name">{p.name}</span>
                            {pf > 0 && <span className="pt-pf">{pf}F</span>}
                            <strong>{pts}</strong>
                          </li>
                        ))}
                        {teamOnly !== 0 && (
                          <li className="pt-team-only" title="Poin tanpa pemain (skor tim / koreksi)">
                            <span className="pt-num">—</span>
                            <span className="pt-name">Poin tim</span>
                            <strong>{teamOnly}</strong>
                          </li>
                        )}
                      </ul>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="console-group recent-group">
              <div className="group-label">Play terakhir</div>
              <ul className="recent-list">
                {recent.length === 0 && (
                  <li className="muted">Belum ada aksi</li>
                )}
                {recent.map((e) => {
                  const p = findPlayer(e.teamId, e.playerId)
                  const team = e.teamId === 'home' ? state.home : state.away
                  const isAdjust = e.type === 'score_adjust'
                  const isFoul = [
                    'foul_personal',
                    'foul_technical',
                    'foul_unsportsmanlike',
                  ].includes(e.type)
                  const isScore =
                    isAdjust || e.type === 'fg2_made' || e.type === 'fg3_made' || e.type === 'ft_made'
                  const adj = e.points ?? 0
                  return (
                    <li key={e.id} className={isAdjust ? `adjust ${adj < 0 ? 'minus' : ''}` : undefined}>
                      <span className="recent-tag">
                        {isAdjust ? `${adj > 0 ? '+' : '−'}${Math.abs(adj)}` : eventLabel(e.type)}
                      </span>
                      <span className="recent-who">
                        <b style={{ color: team.color }}>{team.name}</b>
                        {p
                          ? ` · #${p.number} ${p.name}`
                          : isAdjust
                            ? ' · koreksi skor tim'
                            : isScore
                              ? ' · tanpa pemain'
                              : ''}
                        {isAdjust && p ? ' (koreksi)' : ''}
                      </span>
                      {p && isScore && (
                        <span className="recent-pts">{state.playerStats[p.id]?.pts ?? 0} pts</span>
                      )}
                      <span className="muted">{periodLabel(e.period, periodsOf(state.config))}</span>
                      {isFoul && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost recent-foul-remove"
                          title="Hapus foul ini dan koreksi statistik pemain serta tim"
                          onClick={() => {
                            if (
                              !window.confirm(
                                `Hapus foul ${p ? `#${p.number} ${p.name}` : state[e.teamId].name} dari ${periodLabel(e.period, periodsOf(state.config))}?`,
                              )
                            ) {
                              return
                            }
                            if (useGameStore.getState().removeFoul(e.id)) {
                              showToast('Foul dan statistik terkait dikoreksi', 'warn')
                            }
                          }}
                        >
                          Hapus foul
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>

            <p className="op-hints">
              Shortcut: <kbd>Space</kbd> pause/play · <kbd>1</kbd>
              <kbd>2</kbd>
              <kbd>3</kbd> skor · <kbd>F</kbd> foul · <kbd>4</kbd>/<kbd>5</kbd>/<kbd>6</kbd>{' '}
              shot 24/14/12 · <kbd>P</kbd> pause shot · <kbd>Z</kbd> undo
            </p>
          </section>

          {renderTeamCol('away')}
        </div>
      </div>
    </main>
  )
}
