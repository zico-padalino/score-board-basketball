export type Song = {
  id: string
  label: string
  title: string
  url: string
  durationMs: number
}

export const SONGS: Song[] = [
  { id: '10s', label: "Song 10'S", title: 'NBA Sound', url: '/sounds/nba.mp3', durationMs: 13_300 },
  { id: '1', label: 'Song 1', title: 'LA Lakers Organ', url: '/sounds/song-1.mp3', durationMs: 545_500 },
  { id: '2', label: 'Song 2', title: 'Golden State Warriors Arena (2015–25)', url: '/sounds/song-2.mp3', durationMs: 530_700 },
  { id: '3', label: 'Song 3', title: 'Golden State Warriors NBA2K Arena', url: '/sounds/song-3.mp3', durationMs: 415_200 },
  { id: '4', label: 'Song 4', title: 'LA Lakers Defense Chants', url: '/sounds/song-4.mp3', durationMs: 368_800 },
  { id: '5', label: 'Song 5', title: 'MPBL Official Theme', url: '/sounds/song-5.mp3', durationMs: 188_100 },
  { id: '6', label: 'Song 6', title: 'New York Knicks Arena', url: '/sounds/song-6.mp3', durationMs: 94_300 },
  { id: '7', label: 'Song 7', title: 'Sige Lang (New Version)', url: '/sounds/song-7.mp3', durationMs: 294_300 },
  { id: '8', label: 'Song 8', title: 'Starting Lineups', url: '/sounds/song-8.mp3', durationMs: 189_900 },
  { id: '9', label: 'Song 9', title: 'TD Garden Organ', url: '/sounds/song-9.mp3', durationMs: 103_200 },
  { id: '10', label: 'Song 10', title: 'Chicago Bulls Theme', url: '/sounds/song-10.mp3', durationMs: 214_700 },
]

export function songById(id: string | undefined) {
  return SONGS.find((song) => song.id === id) ?? SONGS[0]
}
