import { flushGameSave } from '../hooks/useScoreboardSync'
import { useGameStore } from '../store/gameStore'
import type { GameState, Player, Team } from '../types/game'
import type { Match, Tournament, TournamentTeam } from '../types/tournament'
import { blankRoster, resolveSettings } from './tournament'
import { gameId } from './gameRoom'
import { supabase } from './supabase'
import { getMatch, getMatchState, listTeams, saveMatchProgress } from './tournamentApi'
import { emptyStats, teamScore } from '../utils/stats'
import { uid } from '../utils/format'

function rosterFor(team: TournamentTeam, prefix: string): Player[] {
  const players = team.players?.length ? team.players : blankRoster()
  return players.map((p, i) => ({
    ...p,
    id: uid(`${prefix}_p`),
    active: i < 5,
  }))
}

function isPlaceholder(player: Player) {
  return /^Pemain \d+$/i.test(player.name.trim())
}

function playerUsed(state: GameState, playerId: string) {
  const stats = state.playerStats[playerId]
  if (
    stats &&
    (stats.pts || stats.oreb || stats.dreb || stats.ast || stats.stl || stats.blk || stats.tov || stats.pf)
  ) {
    return true
  }
  return (
    state.scoreEvents.some((e) => e.playerId === playerId) ||
    state.events.some((e) => e.playerId === playerId)
  )
}

function sameRoster(a: Player[], b: Player[]) {
  return (
    a.length === b.length &&
    a.every((p, i) => p.name === b[i].name && p.number === b[i].number)
  )
}

/**
 * Samakan roster scoreboard dengan roster turnamen.
 * ID pemain lama dipertahankan supaya statistik yang sudah tercatat tidak putus.
 */
export function mergeRoster(
  current: Player[],
  source: Player[],
  prefix: string,
  state: GameState,
): Player[] | null {
  if (!source.length || sameRoster(current, source)) return null

  const used = new Set<string>()
  const next: Player[] = source.map((src, i) => {
    const byIdentity = current.find(
      (p) => !used.has(p.id) && p.number === src.number && p.name === src.name,
    )
    const byIndex = current[i] && !used.has(current[i].id) ? current[i] : undefined
    const sameLength = current.length === source.length || current.every(isPlaceholder)
    const keep =
      byIdentity ??
      (byIndex && (isPlaceholder(byIndex) || sameLength) ? byIndex : undefined)
    if (keep) used.add(keep.id)
    return {
      id: keep?.id ?? uid(`${prefix}_p`),
      name: src.name,
      number: src.number,
      active: keep?.active ?? i < 5,
    }
  })

  for (const player of current) {
    if (!used.has(player.id) && playerUsed(state, player.id)) next.push(player)
  }

  if (!next.some((p) => p.active)) {
    next.forEach((p, i) => {
      p.active = i < 5
    })
  }
  return next
}

function withTeam(state: GameState, side: 'home' | 'away', team: TournamentTeam): GameState {
  const current = state[side]
  const shortName = team.short_name || team.name.slice(0, 3).toUpperCase()
  if (
    current.name === team.name &&
    current.shortName === shortName &&
    current.color === team.color &&
    current.logo === team.logo
  ) {
    return state
  }
  const next: Team = {
    ...current,
    name: team.name,
    shortName,
    color: team.color,
    logo: team.logo,
  }
  return { ...state, [side]: next }
}

function withRoster(state: GameState, side: 'home' | 'away', players: Player[]): GameState {
  const team = state[side]
  const playerStats = { ...state.playerStats }
  for (const player of players) {
    playerStats[player.id] ??= emptyStats(player.id)
  }
  return {
    ...state,
    [side]: { ...team, players },
    playerStats,
  }
}

/** Ambil roster terbaru dari turnamen dan terapkan ke state laga. */
export async function applyLatestRoster(state: GameState, matchId: string): Promise<GameState> {
  const match = await getMatch(matchId)
  if (!match?.tournament_id) return state
  const teams = await listTeams(match.tournament_id)
  const home = teams.find((t) => t.id === match.home_team_id)
  const away = teams.find((t) => t.id === match.away_team_id)
  let next = state
  if (home) next = withTeam(next, 'home', home)
  if (away) next = withTeam(next, 'away', away)
  if (home?.players?.length) {
    const players = mergeRoster(next.home.players, home.players, 'home', next)
    if (players) next = withRoster(next, 'home', players)
  }
  if (away?.players?.length) {
    const players = mergeRoster(next.away.players, away.players, 'away', next)
    if (players) next = withRoster(next, 'away', players)
  }
  return next
}

async function courtMovedOn(state: GameState) {
  if (!supabase || !state.match?.id) return false
  const { data } = await supabase.from('games').select('state').eq('id', gameId).maybeSingle()
  const court = data?.state as GameState | undefined
  if (!court?.match?.id || court.match.id === state.match.id) return false
  return (court.matchOpenedAt ?? 0) >= (state.matchOpenedAt ?? 0)
}

/** Kalau laga turnamen sedang dibuka, tarik roster terbaru ke scoreboard. */
export async function syncLiveRoster() {
  const state = useGameStore.getState()
  const matchId = state.match?.id
  if (!matchId || state.status === 'setup') return false
  if (await courtMovedOn(state)) return false
  const rostered = await applyLatestRoster(state, matchId)
  const remote = await getMatchState(matchId)
  let next = rostered
  if (
    remote &&
    (teamScore(remote.scoreEvents, 'home') !== teamScore(rostered.scoreEvents, 'home') ||
      teamScore(remote.scoreEvents, 'away') !== teamScore(rostered.scoreEvents, 'away'))
  ) {
    const remoteAt = remote.scoreEvents.at(-1)?.timestamp ?? 0
    const localAt = rostered.scoreEvents.at(-1)?.timestamp ?? 0
    if (remoteAt > localAt) {
      next = { ...rostered, scoreEvents: remote.scoreEvents, playerStats: remote.playerStats }
    }
  }
  if (next === state) return false
  useGameStore.setState({
    home: next.home,
    away: next.away,
    playerStats: next.playerStats,
    scoreEvents: next.scoreEvents,
  })
  flushGameSave()
  if (state.match) {
    await saveMatchProgress(matchId, useGameStore.getState()).catch(() => undefined)
  }
  return true
}

/** True kalau scoreboard sedang memainkan game lain yang belum selesai. */
export function hasUnfinishedOtherGame(matchId: string) {
  const s = useGameStore.getState()
  const busy = s.status === 'live' || s.status === 'paused'
  return busy && s.match?.id !== matchId
}

/** Muat laga ke scoreboard; laga yang sudah pernah dibuka dilanjutkan dari state terakhir. */
export async function openMatchInScoreboard(
  match: Match,
  home: TournamentTeam,
  away: TournamentTeam,
  tournament: Tournament,
) {
  flushGameSave()
  const saved = await getMatchState(match.id)
  const link = {
    id: match.id,
    tournamentId: tournament.id,
    label: `${tournament.name} · ${match.round_label}`,
  }

  if (saved?.home && saved?.away) {
    const synced = await applyLatestRoster({ ...saved, match: link, matchOpenedAt: Date.now() }, match.id)
    useGameStore.setState(synced)
    return
  }

  const settings = resolveSettings(tournament.settings)
  const store = useGameStore.getState()
  store.setupTeams({
    homeName: home.name,
    awayName: away.name,
    homeColor: home.color,
    awayColor: away.color,
    homeLogo: home.logo,
    awayLogo: away.logo,
    homePlayers: rosterFor(home, 'home'),
    awayPlayers: rosterFor(away, 'away'),
    config: {
      periods: settings.periods,
      shotClockEnabled: settings.shotClock,
      periodLengthMs: settings.periodMinutes * 60 * 1000,
    },
    match: link,
  })
  const s = useGameStore.getState()
  useGameStore.setState({
    home: { ...s.home, logo: home.logo, shortName: home.short_name || s.home.shortName },
    away: { ...s.away, logo: away.logo, shortName: away.short_name || s.away.shortName },
  })
}
