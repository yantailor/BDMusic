import { cached } from './cache'
import { headRequest } from './http'
import { buildDirectCandidate, buildMetingCandidates, getMetingLyric } from './meting'
import * as netease from './netease'
import type {
  AlbumPageData,
  ArtistPageData,
  HomeData,
  LyricPayload,
  PlaylistDetail,
  PlayUrlCandidate,
  RecommendResult,
  ResolvePlayResult,
  SearchResult,
  Song,
  TasteProfile
} from './types'
import { vkeysSearch } from './vkeys'

const DAY = 24 * 3600 * 1000
const MINUTE = 60 * 1000

const DEFAULT_SEEDS = [
  '周杰伦',
  '林俊杰',
  '邓紫棋',
  '陈奕迅',
  '孙燕姿',
  '五月天',
  '李荣浩',
  '毛不易',
  '薛之谦',
  '王菲',
  '张学友',
  '陶喆',
  '梁静茹',
  '陈粒',
  '告五人'
]

function todayKey(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())
}

function hashString(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

function uniqueSongs(songs: Song[]): Song[] {
  const seen = new Set<string>()
  const output: Song[] = []
  for (const song of songs) {
    if (!song || !song.id || seen.has(song.id)) continue
    seen.add(song.id)
    output.push(song)
  }
  return output
}

function interleave(lists: Song[][]): Song[] {
  const output: Song[] = []
  const max = Math.max(0, ...lists.map((list) => list.length))
  for (let i = 0; i < max; i++) {
    for (const list of lists) {
      if (list[i]) output.push(list[i])
    }
  }
  return output
}

function seededShuffle<T>(items: T[], seed: string): T[] {
  const arr = [...items]
  let state = hashString(seed) || 1
  const random = (): number => {
    state ^= state << 13
    state ^= state >>> 7
    state ^= state << 17
    return Math.abs(state) / 2147483647
  }
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

function pickDefaultSeeds(date: string, count = 3): string[] {
  const start = hashString(date) % DEFAULT_SEEDS.length
  return Array.from({ length: count }, (_, i) => DEFAULT_SEEDS[(start + i) % DEFAULT_SEEDS.length])
}

export function pickSeeds(profile?: TasteProfile | null): string[] {
  const cleaned = (profile?.seeds || []).filter((s) => typeof s === 'string' && s.trim()).slice(0, 3)
  if (cleaned.length) return cleaned
  return pickDefaultSeeds(todayKey())
}

function discoverySeed(seeds: string[], page: number): string | null {
  const pool = DEFAULT_SEEDS.filter((item) => !seeds.includes(item))
  if (!pool.length) return null
  return pool[(hashString(`${todayKey()}:${page}`) + page) % pool.length]
}

async function searchWithFallback(keyword: string, limit: number, offset: number): Promise<Song[]> {
  try {
    const songs = await netease.searchSongs(keyword, limit, offset)
    if (songs.length) return songs
  } catch {
    /* try vkeys */
  }
  try {
    return await vkeysSearch(keyword, Math.min(limit, 30))
  } catch {
    return []
  }
}

export async function searchAll(keyword: string): Promise<SearchResult> {
  const kw = keyword.trim()
  if (!kw) {
    return { songs: [], artists: [], albums: [], playlists: [], source: 'none' }
  }
  return cached(
    `search:${kw}`,
    10 * MINUTE,
    async () => {
      const [songsResult, artistsResult, albumsResult, playlistsResult] = await Promise.allSettled([
        netease.searchSongs(kw, 30),
        netease.searchArtists(kw, 12),
        netease.searchAlbums(kw, 12),
        netease.searchPlaylists(kw, 9)
      ])

      let songs = songsResult.status === 'fulfilled' ? songsResult.value : []
      let source = 'netease'
      if (!songs.length) {
        try {
          songs = await vkeysSearch(kw, 30)
          source = songs.length ? 'vkeys' : 'none'
        } catch {
          source = 'none'
        }
      }

      return {
        songs,
        artists: artistsResult.status === 'fulfilled' ? artistsResult.value : [],
        albums: albumsResult.status === 'fulfilled' ? albumsResult.value : [],
        playlists: playlistsResult.status === 'fulfilled' ? playlistsResult.value : [],
        source
      }
    },
    { allowStale: true }
  )
}

async function buildDaily(profile?: TasteProfile | null): Promise<Song[]> {
  const date = todayKey()
  const seeds = pickSeeds(profile)
  return cached(
    `daily:${date}:${seeds.join('|')}`,
    12 * 3600 * 1000,
    async () => {
      const lists = await Promise.allSettled(seeds.map((seed) => searchWithFallback(seed, 30, 0)))
      let merged = interleave(
        lists.filter((item): item is PromiseFulfilledResult<Song[]> => item.status === 'fulfilled').map((item) => item.value)
      )
      try {
        const fresh = await netease.getNewSongs(10)
        merged = merged.concat(fresh)
      } catch {
        /* optional */
      }
      merged = uniqueSongs(merged).filter((song) => Boolean(song.name))
      if (!merged.length) merged = await searchWithFallback(pickDefaultSeeds(date)[0], 30, 0)
      return seededShuffle(merged, date).slice(0, 30)
    },
    { allowStale: true }
  )
}

export async function getHome(profile?: TasteProfile | null): Promise<HomeData> {
  const [personalized, hot, charts, newSongs, daily] = await Promise.allSettled([
    cached('home:personalized', 30 * MINUTE, () => netease.getPersonalizedPlaylists(12), { allowStale: true }),
    cached('home:hot-playlists', 60 * MINUTE, () => netease.getHotPlaylists(12), { allowStale: true }),
    cached('home:toplist', 60 * MINUTE, () => netease.getToplist(), { allowStale: true }),
    cached('home:new-songs', 30 * MINUTE, () => netease.getNewSongs(12), { allowStale: true }),
    buildDaily(profile)
  ])

  let playlists = personalized.status === 'fulfilled' && personalized.value.length ? personalized.value : []
  if (!playlists.length && hot.status === 'fulfilled') playlists = hot.value
  playlists = playlists.filter((item) => item.cover && item.name)

  const dailySongs = daily.status === 'fulfilled' ? daily.value : []
  const chartList = charts.status === 'fulfilled' ? charts.value : []
  const freshSongs = newSongs.status === 'fulfilled' ? newSongs.value : []

  let hero = playlists[0] || null
  if (!hero && dailySongs.length) {
    hero = {
      id: 'daily',
      name: '今日为你推荐',
      cover: dailySongs[0].picUrl || '',
      description: '根据你的听歌口味，今天为你挑选了这些歌',
      trackCount: dailySongs.length,
      playCount: undefined
    }
  }

  return {
    hero,
    playlists: playlists.slice(0, 12),
    charts: chartList.slice(0, 6),
    newSongs: freshSongs.slice(0, 12),
    recommendedSongs: dailySongs.slice(0, 12),
    daily: dailySongs,
    dailyDate: todayKey()
  }
}

async function fetchRecommendPool(seeds: string[], page: number): Promise<Song[]> {
  return cached(
    `rec:${seeds.join('|')}:${page}`,
    20 * MINUTE,
    async () => {
      const offsetBase = (page - 1) * 20
      const lists = await Promise.allSettled(
        seeds.map((seed, index) => searchWithFallback(seed, 30, (offsetBase + index * 7) % 90))
      )
      let merged = interleave(
        lists.filter((item): item is PromiseFulfilledResult<Song[]> => item.status === 'fulfilled').map((item) => item.value)
      )
      const discovery = discoverySeed(seeds, page)
      if (discovery) {
        try {
          merged = merged.concat(await searchWithFallback(discovery, 20, (page * 11) % 60))
        } catch {
          /* optional */
        }
      }
      return uniqueSongs(merged).filter((song) => song.name)
    },
    { allowStale: true }
  )
}

export async function getRecommend(profile: TasteProfile | null | undefined, page = 1, limit = 30): Promise<RecommendResult> {
  const seeds = pickSeeds(profile)
  const exclude = new Set(profile?.excludeIds || [])
  let pool: Song[] = []
  try {
    pool = await fetchRecommendPool(seeds, page)
  } catch {
    pool = []
  }
  let filtered = pool.filter((song) => !exclude.has(song.id))
  if (filtered.length < Math.min(limit, 12)) {
    try {
      const second = await fetchRecommendPool(seeds, page + 1)
      filtered = uniqueSongs(filtered.concat(second.filter((song) => !exclude.has(song.id))))
    } catch {
      /* ignore */
    }
  }
  if (!filtered.length) {
    try {
      const fallback = await searchWithFallback(seeds[0], 30, 0)
      filtered = fallback.filter((song) => !exclude.has(song.id))
    } catch {
      filtered = []
    }
  }
  return {
    songs: filtered.slice(0, limit),
    reason: seeds.length ? `因为你常听 ${seeds.slice(0, 2).join('、')}` : '根据你的听歌口味精选',
    seeds,
    source: 'netease'
  }
}

async function probeCandidate(candidate: PlayUrlCandidate, order: number): Promise<{
  candidate: PlayUrlCandidate
  audio: boolean
  order: number
  length: number
}> {
  const info = await headRequest(candidate.url)
  const type = info.contentType
  const isHtml = type.includes('html') || type.includes('json')
  const audio = info.ok && !isHtml && (type.includes('audio') || type.includes('mpeg') || type.includes('octet-stream') || info.length > 50000)
  const plausible = info.length === 0 || info.length > 30000
  return { candidate, audio: audio && plausible, order, length: info.length }
}

function normalizeTitle(text: string): string {
  return text
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]|（.*?）|【.*?】/g, '')
    .replace(/\s+/g, '')
}

async function findAlternateCandidates(song: Song): Promise<PlayUrlCandidate[]> {
  const artist = song.artists[0]?.name || ''
  try {
    const found = await netease.searchSongs(`${song.name} ${artist}`.trim(), 10)
    const target = normalizeTitle(song.name)
    const alternatives = found
      .filter((item) => item.id !== song.id && normalizeTitle(item.name).includes(target.slice(0, Math.max(2, Math.floor(target.length * 0.6)))))
      .slice(0, 2)
    return alternatives.flatMap((item) => buildMetingCandidates(item.id, '替代音源'))
  } catch {
    return []
  }
}

export async function resolvePlay(song: Song): Promise<ResolvePlayResult> {
  const artistKey = song.artists.map((a) => a.name).join('/')
  const key = `play:${song.id}:${song.name}:${artistKey}`
  return cached(
    key,
    8 * MINUTE,
    async () => {
      const base: PlayUrlCandidate[] = [...buildMetingCandidates(song.id), buildDirectCandidate(song.id)]
      const probed = await Promise.all(base.map((candidate, index) => probeCandidate(candidate, index)))
      const healthy = probed.filter((item) => item.audio).sort((a, b) => a.order - b.order)

      if (healthy.length) {
        return { candidates: healthy.map((item) => item.candidate).slice(0, 4), available: true }
      }

      const alternates = await findAlternateCandidates(song)
      if (alternates.length) {
        const altProbed = await Promise.all(alternates.map((candidate, index) => probeCandidate(candidate, 10 + index)))
        const altHealthy = altProbed.filter((item) => item.audio)
        if (altHealthy.length) {
          return { candidates: altHealthy.map((item) => item.candidate).slice(0, 4), available: true }
        }
      }

      return { candidates: base, available: false }
    },
    { allowStale: false }
  )
}

export async function getLyricForSong(song: Song): Promise<LyricPayload> {
  return cached(
    `lyric:${song.id}`,
    3 * DAY,
    async () => {
      try {
        const direct = await netease.getLyric(song.id)
        if (direct.raw) return direct
      } catch {
        /* fall through */
      }
      try {
        const raw = await getMetingLyric(song.id)
        return { raw, translated: '', source: 'meting' }
      } catch {
        return { raw: '', translated: '', source: 'none' }
      }
    },
    { allowStale: true }
  )
}

export async function getArtistPage(id: string): Promise<ArtistPageData> {
  return cached(
    `artist:${id}`,
    3600 * 1000,
    async () => {
      try {
        return await netease.getArtistPage(id)
      } catch {
        return { artist: null, songs: [], albums: [], available: false }
      }
    },
    { allowStale: true }
  )
}

export async function getAlbumPage(id: string): Promise<AlbumPageData> {
  return cached(
    `album:${id}`,
    3600 * 1000,
    async () => {
      try {
        return await netease.getAlbumPage(id)
      } catch {
        return { album: null, songs: [], available: false }
      }
    },
    { allowStale: true }
  )
}

export async function getPlaylistPage(id: string): Promise<PlaylistDetail | null> {
  return cached(
    `playlist:${id}`,
    30 * MINUTE,
    async () => {
      try {
        const detail = await netease.getPlaylistDetail(id)
        return {
          ...detail.playlist,
          songs: detail.songs,
          songCount: detail.songs.length
        }
      } catch {
        return null
      }
    },
    { allowStale: true }
  )
}

export async function getRadio(profile: TasteProfile | null | undefined): Promise<RecommendResult> {
  const page = (hashString(`${Date.now()}`) % 5) + 1
  const first = await getRecommend(profile, page, 20)
  if (first.songs.length >= 8) {
    return { ...first, reason: '私人电台 · 越听越懂你' }
  }
  const second = await getRecommend(profile, page + 1, 20)
  return {
    songs: uniqueSongs(first.songs.concat(second.songs)).slice(0, 20),
    reason: '私人电台 · 越听越懂你',
    seeds: first.seeds,
    source: first.source
  }
}

export async function getDaily(profile?: TasteProfile | null): Promise<Song[]> {
  return buildDaily(profile)
}
