import { cached } from './cache'
import { getCachedAudioUrl, readLyricCache, warmAudioCache, writeLyricCache } from '../media-cache'
import { getMetingLyric } from './meting'
import * as netease from './netease'
import {
  buildNeteaseCandidates,
  probeNeteaseCandidate,
  resolveGdStudioAudio,
  resolveMiguAudio,
  type ResolvedAudio
} from './sources'
import type {
  AlbumPageData,
  ArtistPageData,
  ArtistSongsPage,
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

/** 列表里最多探测多少首，避免长歌单请求过多 */
const TRIAL_HINT_LIMIT = 150

/**
 * 批量标注「官方仅提供试听」的曲目：
 * 只多打一次网易云接口（50 首/次），用于列表上的小标签。
 */
async function markTrialSongs(songs: Song[]): Promise<Song[]> {
  const ids = songs
    .slice(0, TRIAL_HINT_LIMIT)
    .map((song) => song.id)
    .filter((id) => /^\d+$/.test(id))
  if (!ids.length) return songs
  try {
    const metas = await netease.getPlayUrlMetas(ids)
    if (!metas.size) return songs
    return songs.map((song) => {
      const meta = metas.get(song.id)
      if (!meta || meta.trialEnd <= 0) return song
      return { ...song, trial: true, trialSeconds: meta.trialEnd }
    })
  } catch {
    return songs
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
      songs = await markTrialSongs(songs)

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

function sourceRank(source: string): number {
  if (source.includes('qijieya')) return 0
  if (source === 'netease:gdstudio') return 1
  if (source.includes('injahow')) return 2
  if (source === 'netease:outer') return 3
  if (source === 'migu') return 4
  return 5
}

function dedupeByUrl(items: ResolvedAudio[]): ResolvedAudio[] {
  const seen = new Set<string>()
  const output: ResolvedAudio[] = []
  for (const item of items) {
    if (seen.has(item.candidate.url)) continue
    seen.add(item.candidate.url)
    output.push(item)
  }
  return output
}

/**
 * 并发探测所有音源，谁先给出「整曲」就先返回，避免用户干等；
 * 拿到第一份整曲后再留一小段宽限期，给优先级更高的镜像一点机会。
 */
async function collectCandidates(song: Song): Promise<ResolvedAudio[]> {
  const neteaseCount = buildNeteaseCandidates(song).length
  const tasks: Array<{ priority: number; promise: Promise<ResolvedAudio | null> }> = []
  for (let index = 0; index < neteaseCount; index++) {
    tasks.push({ priority: index, promise: probeNeteaseCandidate(song, index) })
  }
  // GD Studio 镜像能直接返回整曲直链，排在备用试听源之前
  tasks.push({ priority: 5, promise: resolveGdStudioAudio(song) })
  // 咪咕作为跨平台兜底，优先级排在网易云各镜像之后
  tasks.push({
    priority: 10,
    promise: resolveMiguAudio(song).then((list) => list[0] || null)
  })

  const collected: ResolvedAudio[] = []
  return new Promise<ResolvedAudio[]>((resolve) => {
    let settled = 0
    let closed = false
    let graceTimer: ReturnType<typeof setTimeout> | null = null
    const finish = (): void => {
      if (closed) return
      closed = true
      if (graceTimer) clearTimeout(graceTimer)
      clearTimeout(hardTimer)
      resolve([...collected])
    }
    const hardTimer = setTimeout(finish, 5500)

    for (const task of tasks) {
      task.promise
        .then((item) => {
          if (!item) return
          collected.push(item)
          if (item.full !== true) return
          // 最高优先级镜像的整曲直接采用；其他来源先留 700ms 给更高优先级
          if (task.priority === 0) finish()
          else if (!graceTimer) graceTimer = setTimeout(finish, 700)
        })
        .catch(() => undefined)
        .finally(() => {
          settled += 1
          if (settled === tasks.length) finish()
        })
    }
  })
}

/**
 * 多源并发解析：网易云直链/Meting 镜像优先，咪咕音乐兜底。
 * 只有「整曲」候选排在最前面，试听片段仅在没有整曲时才返回并打上标记。
 */
async function resolveAcrossSources(song: Song): Promise<ResolvePlayResult> {
  const all = await collectCandidates(song)
  const byRank = (a: ResolvedAudio, b: ResolvedAudio): number =>
    sourceRank(a.candidate.source) - sourceRank(b.candidate.source)
  const ordered = dedupeByUrl([
    ...all.filter((item) => item.full === true).sort(byRank),
    ...all.filter((item) => item.full === null).sort(byRank),
    ...all.filter((item) => item.full === false).sort(byRank)
  ])

  if (ordered.length) {
    const onlyTrial = !ordered.some((item) => item.full !== false)
    const seconds = ordered.find((item) => item.full === false && item.seconds)?.seconds
    if (onlyTrial) {
      for (const item of ordered) {
        item.candidate.label = item.seconds
          ? `仅试听 ${item.seconds} 秒 · ${item.candidate.label}`
          : `仅试听片段 · ${item.candidate.label}`
      }
    }
    return {
      candidates: ordered.map((item) => item.candidate).slice(0, 4),
      available: true,
      trial: onlyTrial,
      trialSeconds: onlyTrial ? seconds : undefined,
      resolvedSource: ordered[0].candidate.source
    }
  }

  // 探测全部失败时仍返回网易云候选，交给播放器做最后一次尝试（与旧行为一致）
  return { candidates: buildNeteaseCandidates(song), available: false }
}

export async function resolvePlay(song: Song): Promise<ResolvePlayResult> {
  const artistKey = song.artists.map((a) => a.name).join('/')
  const key = `play:${song.id}:${song.name}:${artistKey}`
  // 旧版本可能把 30 秒试听片段缓存到了备用镜像地址下，这类曲目不能直接吃缓存
  let trialHint = song.trial === true || song.fee === 1 || song.fee === 4
  if (!trialHint && song.fee === undefined) {
    try {
      const meta = (await netease.getPlayUrlMetas([song.id])).get(song.id)
      trialHint = Boolean(meta && meta.trialEnd > 0)
    } catch {
      /* 查不到时按非试听处理 */
    }
  }

  // 先查磁盘缓存：命中直接走本地文件，秒开且不重复消耗流量
  const localCandidates: PlayUrlCandidate[] = []
  for (const candidate of buildNeteaseCandidates(song)) {
    if (trialHint && candidate.source.includes('injahow')) continue
    const localUrl = await getCachedAudioUrl(candidate.url)
    if (localUrl) {
      localCandidates.push({ url: localUrl, source: 'local-cache', label: `本地缓存 · ${candidate.label}` })
    }
  }
  if (localCandidates.length) return { candidates: localCandidates, available: true }

  const result = await cached(key, 8 * MINUTE, () => resolveAcrossSources(song), { allowStale: false })

  // 播放的同时把音频落到本地磁盘，下次切到这首直接读文件（试听片段不缓存）
  if (result.available && result.candidates.length && !result.trial) {
    warmAudioCache(result.candidates[0].url)
  }
  return result
}

export async function getLyricForSong(song: Song): Promise<LyricPayload> {
  const cachedLyric = await readLyricCache(song.id)
  if (cachedLyric) {
    try {
      return JSON.parse(cachedLyric) as LyricPayload
    } catch {
      /* 缓存损坏时重新拉取 */
    }
  }

  let payload: LyricPayload = { raw: '', translated: '', source: 'none' }
  try {
    const direct = await netease.getLyric(song.id)
    if (direct.raw) payload = direct
  } catch {
    /* 走备用音源 */
  }
  if (!payload.raw) {
    try {
      const raw = await getMetingLyric(song.id)
      if (raw) payload = { raw, translated: '', source: 'meting' }
    } catch {
      /* 保留空歌词，同样写入缓存避免反复请求 */
    }
  }
  await writeLyricCache(song.id, JSON.stringify(payload))
  return payload
}

export async function getArtistPage(id: string): Promise<ArtistPageData> {
  return cached(
    `artist:${id}`,
    3600 * 1000,
    async () => {
      try {
        const page = await netease.getArtistPage(id)
        return { ...page, songs: await markTrialSongs(page.songs) }
      } catch {
        return { artist: null, songs: [], albums: [], available: false }
      }
    },
    { allowStale: true }
  )
}

/**
 * 歌手全部歌曲分页（每页最多 100 首）。
 * 首屏才探测「仅试听」标记，后续分页跳过探测，避免翻页时多打一堆接口。
 */
export async function getArtistSongsPage(
  id: string,
  offset = 0,
  limit = 100,
  markTrial = false
): Promise<ArtistSongsPage> {
  return cached(
    `artist-songs:${id}:${offset}:${limit}:${markTrial ? 'trial' : 'plain'}`,
    30 * MINUTE,
    async () => {
      const page = await netease.getArtistSongsPage(id, offset, limit)
      if (!markTrial || !page.songs.length) return page
      return { ...page, songs: await markTrialSongs(page.songs) }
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
        const page = await netease.getAlbumPage(id)
        return { ...page, songs: await markTrialSongs(page.songs) }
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
          songs: await markTrialSongs(detail.songs),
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
