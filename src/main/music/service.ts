import { fnvHash } from '../../shared/hash'
import { cached } from './cache'
import { getCachedAudioUrl, readLyricCache, warmAudioCache, writeLyricCache } from '../media-cache'
import { getMetingLyric } from './meting'
import * as netease from './netease'
import {
  buildNeteaseCandidates,
  checkAllSources,
  getRecentSourceStatuses,
  probeNeteaseCandidate,
  resolveGdStudioAudio,
  resolveMiguAudio,
  type ResolvedAudio
} from './sources'
import type {
  AlbumPageData,
  AlbumSummary,
  ArtistInfo,
  ArtistPageData,
  ArtistSongsPage,
  HomeData,
  LyricPayload,
  PlaylistDetail,
  PlaylistSummary,
  PlayUrlCandidate,
  RecommendResult,
  ResolvePlayResult,
  SearchAlbumsPage,
  SearchArtistsPage,
  SearchPlaylistsPage,
  SearchResult,
  SearchSongsPage,
  Song,
  SourceStatus,
  TasteProfile
} from './types'
import { vkeysSearch } from './vkeys'

const MINUTE = 60 * 1000

/** 搜索结果每页数量：单曲翻页体量大，卡片类一屏能放下的更多 */
const SEARCH_SONGS_PAGE_SIZE = 50
const SEARCH_CARDS_PAGE_SIZE = 24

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
  let state = fnvHash(seed) || 1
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
  const start = fnvHash(date) % DEFAULT_SEEDS.length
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
  return pool[(fnvHash(`${todayKey()}:${page}`) + page) % pool.length]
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
    return {
      songs: [],
      artists: [],
      albums: [],
      playlists: [],
      songsTotal: 0,
      artistsTotal: 0,
      albumsTotal: 0,
      playlistsTotal: 0,
      source: 'none'
    }
  }
  return cached(
    `search:${kw}`,
    10 * MINUTE,
    async () => {
      const [songsResult, artistsResult, albumsResult, playlistsResult] = await Promise.allSettled([
        netease.searchSongsPage(kw, 0, SEARCH_SONGS_PAGE_SIZE),
        netease.searchArtistsPage(kw, 0, SEARCH_CARDS_PAGE_SIZE),
        netease.searchAlbumsPage(kw, 0, SEARCH_CARDS_PAGE_SIZE),
        netease.searchPlaylistsPage(kw, 0, SEARCH_CARDS_PAGE_SIZE)
      ])

      const songsPage =
        songsResult.status === 'fulfilled'
          ? songsResult.value
          : { songs: [] as Song[], total: 0, hasMore: false }
      let songs = songsPage.songs
      let songsTotal = Math.max(songsPage.total, songs.length)
      let source = 'netease'
      if (!songs.length) {
        try {
          songs = await vkeysSearch(kw, 30)
          songsTotal = songs.length
          source = songs.length ? 'vkeys' : 'none'
        } catch {
          source = 'none'
        }
      }

      const artistsPage =
        artistsResult.status === 'fulfilled'
          ? artistsResult.value
          : { artists: [] as ArtistInfo[], total: 0, hasMore: false }
      const albumsPage =
        albumsResult.status === 'fulfilled'
          ? albumsResult.value
          : { albums: [] as AlbumSummary[], total: 0, hasMore: false }
      const playlistsPage =
        playlistsResult.status === 'fulfilled'
          ? playlistsResult.value
          : { playlists: [] as PlaylistSummary[], total: 0, hasMore: false }

      const artists = artistsPage.artists
      const albums = albumsPage.albums
      const playlists = playlistsPage.playlists

      return {
        songs,
        artists,
        albums,
        playlists,
        songsTotal: Math.max(songsTotal, songs.length),
        artistsTotal: Math.max(artistsPage.total, artists.length),
        albumsTotal: Math.max(albumsPage.total, albums.length),
        playlistsTotal: Math.max(playlistsPage.total, playlists.length),
        source
      }
    },
    { allowStale: true }
  )
}

/** 搜索单曲分页：每页 50 首，offset 递增翻到底 */
export async function searchSongsPage(
  keyword: string,
  offset: number,
  limit = SEARCH_SONGS_PAGE_SIZE
): Promise<SearchSongsPage> {
  const kw = keyword.trim()
  if (!kw) return { songs: [], total: 0, hasMore: false }
  try {
    const page = await netease.searchSongsPage(kw, offset, limit)
    if (page.songs.length) return page
    // 网易云翻页失败时尝试备用音源（仅首页兜底）
    if (offset > 0) return page
    const fallback = await vkeysSearch(kw, Math.min(limit, 30))
    return { songs: fallback, total: fallback.length, hasMore: false }
  } catch {
    if (offset > 0) throw new Error('搜索分页失败')
    const fallback = await vkeysSearch(kw, Math.min(limit, 30)).catch(() => [] as Song[])
    return { songs: fallback, total: fallback.length, hasMore: false }
  }
}

export async function searchArtistsPage(
  keyword: string,
  offset: number,
  limit = SEARCH_CARDS_PAGE_SIZE
): Promise<SearchArtistsPage> {
  const kw = keyword.trim()
  if (!kw) return { artists: [], total: 0, hasMore: false }
  return netease.searchArtistsPage(kw, offset, limit)
}

export async function searchAlbumsPage(
  keyword: string,
  offset: number,
  limit = SEARCH_CARDS_PAGE_SIZE
): Promise<SearchAlbumsPage> {
  const kw = keyword.trim()
  if (!kw) return { albums: [], total: 0, hasMore: false }
  return netease.searchAlbumsPage(kw, offset, limit)
}

export async function searchPlaylistsPage(
  keyword: string,
  offset: number,
  limit = SEARCH_CARDS_PAGE_SIZE
): Promise<SearchPlaylistsPage> {
  const kw = keyword.trim()
  if (!kw) return { playlists: [], total: 0, hasMore: false }
  return netease.searchPlaylistsPage(kw, offset, limit)
}

// batch > 0 表示用户点了「刷新」：换一页搜索结果并用新的批次洗牌，避免每次都拿到同一批
async function buildDaily(profile?: TasteProfile | null, batch = 0): Promise<Song[]> {
  const date = todayKey()
  const seeds = pickSeeds(profile)
  const offset = Math.min(Math.max(batch, 0), 4) * 30
  return cached(
    `daily:${date}:${seeds.join('|')}:${batch}`,
    12 * 3600 * 1000,
    async () => {
      const lists = await Promise.allSettled(seeds.map((seed) => searchWithFallback(seed, 30, offset)))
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
      if (!merged.length) merged = await searchWithFallback(pickDefaultSeeds(date)[0], 30, offset)
      return seededShuffle(merged, `${date}:${batch}`).slice(0, 30)
    },
    { allowStale: true }
  )
}

/** 首页每批展示的卡片数量、候选池大小，以及一共准备几批可轮换的内容 */
const HOME_BATCH_SIZE = 12
const HOME_POOL_SIZE = 60
const HOME_MAX_BATCH = 5

/** 按批次取一段窗口：池子不够长时从头部补，保证每批都能拿满且内容会变 */
function batchWindow<T>(list: T[], round: number, count: number): T[] {
  if (!list.length) return []
  const start = (Math.max(round, 0) * count) % list.length
  return [...list.slice(start), ...list.slice(0, start)].slice(0, count)
}

export async function getHome(profile?: TasteProfile | null, batch = 0): Promise<HomeData> {
  // batch 由首页「换一批」按钮递增：既参与缓存键，也决定从候选池里取哪一段
  const round = Math.abs(Math.floor(Number(batch) || 0)) % HOME_MAX_BATCH
  const [personalized, hot, charts, newSongs, daily] = await Promise.allSettled([
    cached(`home:personalized:${round}`, 30 * MINUTE, () => netease.getPersonalizedPlaylists(HOME_POOL_SIZE), {
      allowStale: true
    }),
    cached(`home:hot-playlists:${round}`, 60 * MINUTE, () => netease.getHotPlaylists(HOME_POOL_SIZE), {
      allowStale: true
    }),
    cached('home:toplist', 60 * MINUTE, () => netease.getToplist(), { allowStale: true }),
    cached(`home:new-songs:${round}`, 30 * MINUTE, () => netease.getNewSongs(HOME_POOL_SIZE), { allowStale: true }),
    buildDaily(profile, round)
  ])

  let playlists =
    personalized.status === 'fulfilled' && personalized.value.length
      ? batchWindow(personalized.value, round, HOME_BATCH_SIZE)
      : []
  if (!playlists.length && hot.status === 'fulfilled') playlists = batchWindow(hot.value, round, HOME_BATCH_SIZE)
  playlists = playlists.filter((item) => item.cover && item.name)

  const dailySongs = daily.status === 'fulfilled' ? daily.value : []
  const chartList = charts.status === 'fulfilled' ? charts.value : []
  const freshSongs = newSongs.status === 'fulfilled' ? batchWindow(newSongs.value, round, HOME_BATCH_SIZE) : []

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
      // 每个候选带上自己的试听信息，播放器据此只对真正播到的试听流做提示
      candidates: ordered.slice(0, 4).map((item) => ({
        ...item.candidate,
        trial: item.full === false,
        trialSeconds: item.full === false ? item.seconds : undefined
      })),
      available: true,
      trial: onlyTrial,
      trialSeconds: onlyTrial ? seconds : undefined,
      resolvedSource: ordered[0].candidate.source
    }
  }

  // 探测全部失败时仍返回网易云候选，交给播放器做最后一次尝试（与旧行为一致）
  return { candidates: buildNeteaseCandidates(song), available: false }
}

export async function resolvePlay(
  song: Song,
  options: { warmCache?: boolean } = {}
): Promise<ResolvePlayResult> {
  const artistKey = song.artists.map((a) => a.name).join('/')
  const key = `play:${song.id}:${song.name}:${artistKey}`
  // 旧版本可能把 30 秒试听片段缓存到了备用镜像地址下，这类曲目不能直接吃缓存
  let trialHint = song.fee === 1 || song.fee === 4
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
  // 预取下一首只解析地址，不预热缓存，避免和正在播放的音频抢带宽
  if (options.warmCache !== false && result.available && result.candidates.length && !result.trial) {
    warmAudioCache(result.candidates[0].url)
  }
  return result
}

const sourceStatusCache = new Map<string, { exp: number; list: SourceStatus[] }>()
const SOURCE_STATUS_TTL = 30 * 1000
/** 面板结果缓存上限：过期条目优先清理，仍超限时淘汰最早写入的 */
const SOURCE_STATUS_CACHE_MAX = 100

function rememberSourceStatus(key: string, list: SourceStatus[]): void {
  const now = Date.now()
  for (const [itemKey, item] of sourceStatusCache) {
    if (item.exp <= now) sourceStatusCache.delete(itemKey)
  }
  if (sourceStatusCache.has(key)) sourceStatusCache.delete(key)
  sourceStatusCache.set(key, { exp: now + SOURCE_STATUS_TTL, list })
  while (sourceStatusCache.size > SOURCE_STATUS_CACHE_MAX) {
    const oldest = sourceStatusCache.keys().next().value
    if (oldest === undefined) break
    sourceStatusCache.delete(oldest)
  }
}

/** 「多源资源」面板：返回本次歌曲各音源的探测状态，30 秒内复用上一次结果 */
export async function checkSources(song: Song, force = false): Promise<SourceStatus[]> {
  const key = `${song.id}:${song.name}`
  const hit = sourceStatusCache.get(key)
  if (!force && hit && hit.exp > Date.now()) return hit.list

  // 播放时已经探测过的话直接展示最近一次真实结果，不用再等一轮
  if (!force) {
    const recent = getRecentSourceStatuses(song.id)
    if (recent.length >= 5) {
      rememberSourceStatus(key, recent)
      return recent
    }
  }

  const list = await checkAllSources(song)
  rememberSourceStatus(key, list)
  return list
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
        return await netease.getArtistPage(id)
      } catch {
        return { artist: null, songs: [], albums: [], available: false }
      }
    },
    { allowStale: true }
  )
}

/** 歌手全部歌曲分页（每页最多 100 首） */
export async function getArtistSongsPage(id: string, offset = 0, limit = 100): Promise<ArtistSongsPage> {
  return cached(
    `artist-songs:${id}:${offset}:${limit}`,
    30 * MINUTE,
    () => netease.getArtistSongsPage(id, offset, limit),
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
  const page = (fnvHash(`${Date.now()}`) % 5) + 1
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

export async function getDaily(profile?: TasteProfile | null, batch = 0): Promise<Song[]> {
  return buildDaily(profile, batch)
}
