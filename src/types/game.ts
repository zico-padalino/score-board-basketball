export type TeamId = 'home' | 'away'
export type Period = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 // 5+ = OT

export type StatEventType =
  | 'fg2_made'
  | 'fg2_miss'
  | 'fg3_made'
  | 'fg3_miss'
  | 'ft_made'
  | 'ft_miss'
  | 'reb_off'
  | 'reb_def'
  | 'ast'
  | 'stl'
  | 'blk'
  | 'tov'
  | 'foul_personal'
  | 'foul_technical'
  | 'foul_unsportsmanlike'
  | 'timeout'
  | 'period_start'
  | 'period_end'
  | 'sub_in'
  | 'sub_out'
  /** Koreksi skor oleh operator (−1/+1/edit skor); `points` bertanda. */
  | 'score_adjust'

export interface Player {
  id: string
  number: string
  name: string
  active: boolean // on court
}

export interface PlayerStats {
  playerId: string
  pts: number
  fgm: number
  fga: number
  tpm: number
  tpa: number
  ftm: number
  fta: number
  oreb: number
  dreb: number
  ast: number
  stl: number
  blk: number
  tov: number
  pf: number
  plusMinus: number
}

export interface Team {
  id: TeamId
  name: string
  shortName: string
  color: string
  /** URL path or data URL for team logo */
  logo: string
  players: Player[]
  timeoutsUsed: number
  periodFouls: Record<number, number>
}

export interface ScoreEvent {
  id: string
  teamId: TeamId
  playerId: string | null
  points: number
  period: Period
  clockMs: number
  /** 'adj' = koreksi skor tim oleh operator (bisa negatif, tanpa pemain). */
  kind: '1' | '2' | '3' | 'adj'
  timestamp: number
}

export interface GameEvent {
  id: string
  type: StatEventType
  teamId: TeamId
  playerId: string | null
  period: Period
  clockMs: number
  points?: number
  note?: string
  timestamp: number
}

export interface GameConfig {
  /** Jumlah babak reguler (4 = kuarter, 2 = dua babak). */
  periods: number
  periodLengthMs: number
  otLengthMs: number
  /** Shot clock 24/14 aktif; kalau false tidak berjalan & tidak berbunyi. */
  shotClockEnabled: boolean
  shotClockMs: number
  maxPersonalFouls: number
  timeoutsPerTeam: number
  playersOnCourt: number
}

/** Laga turnamen yang sedang dimainkan di scoreboard. */
export interface MatchLink {
  id: string
  tournamentId: string
  label: string
}

export interface GameState {
  status: 'setup' | 'ready' | 'live' | 'paused' | 'finished'
  match: MatchLink | null
  config: GameConfig
  home: Team
  away: Team
  period: Period
  clockMs: number
  shotClockMs: number
  clockRunning: boolean
  /** Shot clock ikut jam pertandingan kecuali di-pause sendiri. Data lama tanpa field ini dianggap jalan. */
  shotClockRunning?: boolean
  possession: TeamId | null
  scoreEvents: ScoreEvent[]
  events: GameEvent[]
  playerStats: Record<string, PlayerStats>
  createdAt: number
  /** Waktu jam/shot clock terakhir diubah manual; dikirim sebagai state penuh ke semua perangkat. */
  clockEditedAt?: number
  /** Kapan laga ini dibuka di scoreboard. Dipakai supaya perangkat lama tidak mengembalikan laga sebelumnya. */
  matchOpenedAt?: number
}

export const DEFAULT_CONFIG: GameConfig = {
  periods: 4,
  periodLengthMs: 10 * 60 * 1000,
  otLengthMs: 5 * 60 * 1000,
  shotClockEnabled: true,
  shotClockMs: 24 * 1000,
  maxPersonalFouls: 5,
  timeoutsPerTeam: 5,
  playersOnCourt: 5,
}
