import { useState } from 'react'
import type { Match, TournamentTeam } from '../../types/tournament'
import { fromLocalInput, toLocalInput } from '../../utils/datetime'

export type BracketMatchEdit = {
  roundLabel: string
  scheduledAt: string | null
  venue: string
  homeId: string | null
  awayId: string | null
  homeScore: number | null
  awayScore: number | null
}

export function BracketMatchEditor({
  match,
  teams,
  swapTargets,
  onSave,
  onSwap,
  onDelete,
}: {
  match: Match
  teams: TournamentTeam[]
  /** Laga lain di babak yang sama, untuk tukar posisi. */
  swapTargets: Match[]
  onSave: (match: Match, edit: BracketMatchEdit) => Promise<void>
  onSwap: (match: Match, target: Match) => Promise<void>
  onDelete: (match: Match) => Promise<void>
}) {
  const [roundLabel, setRoundLabel] = useState(match.round_label)
  const [when, setWhen] = useState(toLocalInput(match.scheduled_at))
  const [venue, setVenue] = useState(match.venue)
  const [homeId, setHomeId] = useState(match.home_team_id ?? '')
  const [awayId, setAwayId] = useState(match.away_team_id ?? '')
  const [homeScore, setHomeScore] = useState(String(match.home_score))
  const [awayScore, setAwayScore] = useState(String(match.away_score))
  const [targetId, setTargetId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const started = match.status !== 'scheduled'

  const run = async (task: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await task()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menyimpan')
    } finally {
      setBusy(false)
    }
  }

  const save = () =>
    run(async () => {
      if (homeId && homeId === awayId) throw new Error('Tim 1 dan Tim 2 tidak boleh sama.')
      let h: number | null = null
      let a: number | null = null
      if (started) {
        h = Number.parseInt(homeScore, 10)
        a = Number.parseInt(awayScore, 10)
        if (!Number.isFinite(h) || !Number.isFinite(a) || h < 0 || a < 0) {
          throw new Error('Skor harus angka 0 atau lebih.')
        }
        if (match.status === 'finished' && h === a) {
          throw new Error('Laga gugur yang selesai tidak boleh imbang.')
        }
      }
      await onSave(match, {
        roundLabel: roundLabel.trim() || match.round_label,
        scheduledAt: fromLocalInput(when),
        venue: venue.trim(),
        homeId: homeId || null,
        awayId: awayId || null,
        homeScore: h,
        awayScore: a,
      })
    })

  const teamSelect = (value: string, onChange: (v: string) => void) => (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Menunggu pemenang / kosong</option>
      {teams.map((team) => (
        <option key={team.id} value={team.id}>
          {team.name}
        </option>
      ))}
    </select>
  )

  return (
    <div className="bk-editor-fields">
      <label>
        Nama babak
        <input value={roundLabel} onChange={(e) => setRoundLabel(e.target.value)} />
      </label>
      <label>
        Tanggal & jam
        <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
      </label>
      <label>
        Lapangan
        <input value={venue} onChange={(e) => setVenue(e.target.value)} />
      </label>
      <label>
        Tim 1
        {teamSelect(homeId, setHomeId)}
      </label>
      <label>
        Tim 2
        {teamSelect(awayId, setAwayId)}
      </label>
      <button
        className="btn btn-sm btn-ghost"
        type="button"
        onClick={() => {
          setHomeId(awayId)
          setAwayId(homeId)
          setHomeScore(awayScore)
          setAwayScore(homeScore)
        }}
      >
        ⇅ Tukar Tim 1 & Tim 2
      </button>
      {started && (
        <div className="bk-editor-scores">
          <label>
            Skor Tim 1
            <input
              type="number"
              inputMode="numeric"
              min={0}
              value={homeScore}
              onChange={(e) => setHomeScore(e.target.value)}
            />
          </label>
          <label>
            Skor Tim 2
            <input
              type="number"
              inputMode="numeric"
              min={0}
              value={awayScore}
              onChange={(e) => setAwayScore(e.target.value)}
            />
          </label>
        </div>
      )}
      <button className="btn btn-sm btn-primary" type="button" disabled={busy} onClick={() => void save()}>
        {busy ? 'Menyimpan…' : 'Simpan perubahan'}
      </button>

      {swapTargets.length > 0 && (
        <>
          <label>
            Tukar posisi dengan laga lain
            <select value={targetId} onChange={(e) => setTargetId(e.target.value)}>
              <option value="">Pilih laga</option>
              {swapTargets.map((target) => (
                <option key={target.id} value={target.id}>
                  Game {target.bracket_index + 1}
                </option>
              ))}
            </select>
          </label>
          <button
            className="btn btn-sm btn-navy"
            type="button"
            disabled={busy || !targetId}
            onClick={() => {
              const target = swapTargets.find((item) => item.id === targetId)
              if (target) void run(() => onSwap(match, target)).then(() => setTargetId(''))
            }}
          >
            Tukar posisi
          </button>
        </>
      )}

      <button className="btn btn-sm btn-danger" type="button" disabled={busy} onClick={() => void run(() => onDelete(match))}>
        Hapus laga
      </button>
      {error && <p className="logo-error">{error}</p>}
    </div>
  )
}
