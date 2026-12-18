import { NET_EASE_HEADERS, request } from './http'
import type {
  AlbumPageData,
  AlbumSummary,
  ArtistInfo,
  ArtistPageData,
  ArtistRef,
  ArtistSongsPage,
  ChartSummary,
  LyricPayload,
  PlaylistSummary,
  SearchAlbumsPage,
  SearchArtistsPage,
  SearchPlaylistsPage,
  SearchSongsPage,
  Song
} from './types'

const BASE = 'https://music.163.com'

const toHttps = (url?: string | null): string | undefined => {
  if (!url) return undefined
  return url.replace(/^http:\/\//, 'https://')
}

function artistRefs(raw: any): ArtistRef[] {
  const list = raw?.ar || raw?.artists || raw?.artist || []
  const arr = Array.isArray(list) ? list : [list]
  return arr
    .filter((a) => a && a.name)
    .map((a) => ({ id: a.id ? String(a.id) : undefined, name: String(a.name) }))
}

export function mapSong(raw: any): Song | null {
  if (!raw) return null
  const id = raw.id ?? raw.songId
  if (!id) return null
  const albumRaw = raw.al || raw.album || {}
  const picUrl = toHttps(albumRaw.picUrl || albumRaw.blurPicUrl || raw.picUrl)
  return {
    id: String(id),
    name: raw.name || raw.songname || '未知歌曲',
    artists: artistRefs(raw),
    album: {
      id: albumRaw.id ? String(albumRaw.id) : undefined,
      name: albumRaw.name || '未知专辑',
      picUrl
    },
    duration: Number(raw.dt || raw.duration || 0),
    picUrl,
    source: 'netease',
    fee: typeof raw.fee === 'number' ? raw.fee : undefined
  }
}

async function enrichSongCovers(songs: Song[]): Promise<Song[]> {
  const missing = songs.filter((s) => !s.picUrl).map((s) => s.id)
  if (!missing.length) return songs
  try {
    const ids = encodeURIComponent(JSON.stringify(missing.slice(0, 120)))
    const data = await request<any>(`${BASE}/api/song/detail?ids=${ids}`, {
      headers: NET_EASE_HEADERS,
      retries: 1,
      timeout: 10000
    })
    const map = new Map<string, any>((data?.songs || []).map((s: any) => [String(s.id), s]))
    return songs.map((song) => {
      const detail = map.get(song.id)
      if (!detail) return song
      const mapped = mapSong(detail)
      if (!mapped) return song
      return {
        ...song,
        picUrl: mapped.picUrl || song.picUrl,
        duration: song.duration || mapped.duration,
        album: { ...song.album, picUrl: mapped.picUrl || song.album.picUrl }
      }
    })
  } catch {
    return songs
  }
}

/** 搜索接口：type=1 单曲 / 100 歌手 / 10 专辑 / 1000 歌单 */
async function searchWeb(keyword: string, type: number, offset: number, limit: number): Promise<any> {
  const url = `${BASE}/api/search/get/web?s=${encodeURIComponent(keyword)}&type=${type}&limit=${limit}&offset=${offset}`
  return request<any>(url, { headers: NET_EASE_HEADERS, timeout: 12000 })
}

/**
 * 分页元信息：接口给的总数为准，同时兜底「已翻到的位置」，
 * 避免某些关键词下 total 缺失或小于实际偏移导致进度条错乱。
 */
function pageMeta(count: unknown, offset: number, length: number): { total: number; hasMore: boolean } {
  const total = Math.max(Number(count) || 0, offset + length)
  return { total, hasMore: length > 0 && offset + length < total }
}

function clampLimit(limit: number, fallback: number): number {
  return Math.max(1, Math.min(Math.floor(limit) || fallback, 100))
}

function clampOffset(offset: number): number {
  return Math.max(0, Math.floor(offset) || 0)
}

export async function searchSongsPage(keyword: string, offset = 0, limit = 50): Promise<SearchSongsPage> {
  const safeOffset = clampOffset(offset)
  const safeLimit = clampLimit(limit, 50)
  const data = await searchWeb(keyword, 1, safeOffset, safeLimit)
  const raw = Array.isArray(data?.result?.songs) ? data.result.songs.slice(0, safeLimit) : []
  const songs = raw.map(mapSong).filter(Boolean) as Song[]
  const enriched = await enrichSongCovers(songs)
  return { songs: enriched, ...pageMeta(data?.result?.songCount, safeOffset, enriched.length) }
}

export async function searchSongs(keyword: string, limit = 30, offset = 0): Promise<Song[]> {
  return (await searchSongsPage(keyword, offset, limit)).songs
}

export function mapArtist(raw: any): ArtistInfo {
  return {
    id: String(raw.id),
    name: raw.name || '未知歌手',
    alias: (raw.alias || raw.alia || []).filter((x: unknown) => typeof x === 'string' && x),
    picUrl: toHttps(raw.picUrl || raw.img1v1Url),
    briefDesc: raw.briefDesc || raw.description || '',
    musicSize: raw.musicSize,
    albumSize: raw.albumSize,
    mvSize: raw.mvSize,
    fansCount: typeof raw.fansSize === 'number' ? raw.fansSize : undefined,
    country: raw.country || raw.nationality || undefined
  }
}

export async function searchArtistsPage(keyword: string, offset = 0, limit = 24): Promise<SearchArtistsPage> {
  const safeOffset = clampOffset(offset)
  const safeLimit = clampLimit(limit, 24)
  const data = await searchWeb(keyword, 100, safeOffset, safeLimit)
  const raw = Array.isArray(data?.result?.artists) ? data.result.artists.slice(0, safeLimit) : []
  const artists = raw.map(mapArtist)
  return { artists, ...pageMeta(data?.result?.artistCount, safeOffset, artists.length) }
}

export async function searchArtists(keyword: string, limit = 12): Promise<ArtistInfo[]> {
  return (await searchArtistsPage(keyword, 0, limit)).artists
}

function mapAlbum(raw: any, fallbackArtist?: ArtistInfo): AlbumSummary {
  const refs = artistRefs(raw)
  const artistName = refs.map((a) => a.name).join(' / ') || fallbackArtist?.name
  const artistId = refs[0]?.id || fallbackArtist?.id
  return {
    id: String(raw.id),
    name: raw.name || '未知专辑',
    cover: toHttps(raw.picUrl || raw.img1v1Url || raw.coverImgUrl) || '',
    artistName,
    artistId,
    size: raw.size,
    publishTime: raw.publishTime,
    type: raw.type,
    subType: raw.subType
  }
}

export async function searchAlbumsPage(keyword: string, offset = 0, limit = 24): Promise<SearchAlbumsPage> {
  const safeOffset = clampOffset(offset)
  const safeLimit = clampLimit(limit, 24)
  const data = await searchWeb(keyword, 10, safeOffset, safeLimit)
  const raw = Array.isArray(data?.result?.albums) ? data.result.albums.slice(0, safeLimit) : []
  const albums = raw.map((a: any) => mapAlbum(a))
  return { albums, ...pageMeta(data?.result?.albumCount, safeOffset, albums.length) }
}

export function mapPlaylist(raw: any): PlaylistSummary {
  return {
    id: String(raw.id),
    name: raw.name || '未命名歌单',
    cover: toHttps(raw.coverImgUrl || raw.picUrl || raw.cover) || '',
    description: raw.description || raw.copywriter || '',
    playCount: raw.playCount ?? raw.playcount ?? raw.subscribedCount,
    trackCount: raw.trackCount ?? raw.trackcount ?? raw.size,
    creator: raw.creator?.nickname,
    updateFrequency: raw.updateFrequency,
    tags: raw.tags
  }
}

export async function searchPlaylistsPage(
  keyword: string,
  offset = 0,
  limit = 24
): Promise<SearchPlaylistsPage> {
  const safeOffset = clampOffset(offset)
  const safeLimit = clampLimit(limit, 24)
  const data = await searchWeb(keyword, 1000, safeOffset, safeLimit)
  const raw = Array.isArray(data?.result?.playlists) ? data.result.playlists.slice(0, safeLimit) : []
  const playlists = raw.map(mapPlaylist)
  return { playlists, ...pageMeta(data?.result?.playlistCount, safeOffset, playlists.length) }
}

export async function getArtistDetail(id: string): Promise<{ artist: ArtistInfo; songs: Song[] }> {
  const data = await request<any>(`${BASE}/api/artist/${encodeURIComponent(id)}`, {
    headers: NET_EASE_HEADERS,
    timeout: 12000
  })
  if (!data?.artist) throw new Error('歌手信息不存在')
  const songs = (data.hotSongs || []).map(mapSong).filter(Boolean) as Song[]
  return { artist: mapArtist(data.artist), songs: await enrichSongCovers(songs) }
}

/**
 * 通过专辑搜索接口获取某歌手的全部专辑。
 * 原 /api/artist/albums/{id} 已下线（返回 404），改用搜索 + artist.id 过滤方案。
 */
export async function getArtistAlbums(
  artistName: string,
  artistId?: string,
  maxPages = 6
): Promise<AlbumSummary[]> {
  const seen = new Set<string>()
  const all: AlbumSummary[] = []
  for (let page = 0; page < maxPages; page++) {
    const url = `${BASE}/api/search/get/web?s=${encodeURIComponent(artistName)}&type=10&limit=50&offset=${page * 50}`
    const data = await request<any>(url, { headers: NET_EASE_HEADERS, timeout: 12000 }).catch(() => null)
    if (!data?.result?.albums?.length) break
    let hitThisPage = false
    for (const raw of data.result.albums as any[]) {
      const albumArtistId = raw.artist?.id ? String(raw.artist.id) : undefined
      // 有 artistId 就严格匹配，否则按歌手名包含判断
      const match = artistId && albumArtistId
        ? albumArtistId === artistId
        : !!(raw.artist?.name && raw.artist.name.toLowerCase().includes(artistName.toLowerCase()))
      if (!match) continue
      const album = mapAlbum(raw)
      if (seen.has(album.id)) continue
      seen.add(album.id)
      all.push(album)
      hitThisPage = true
    }
    // 50 条里一条都没命中，说明后面页也不会有了
    if (!hitThisPage) break
  }
  // 按发行日期最新优先
  return all.sort((a, b) => (b.publishTime || 0) - (a.publishTime || 0))
}

export async function getArtistSongs(id: string): Promise<Song[]> {
  const data = await request<any>(`${BASE}/api/v1/artist/songs?id=${encodeURIComponent(id)}&limit=50&offset=0`, {
    headers: NET_EASE_HEADERS
  })
  const songs = (data?.songs || []).map(mapSong).filter(Boolean) as Song[]
  return enrichSongCovers(songs)
}

/**
 * 歌手全部歌曲分页：接口单页最多返回 100 首（实测 limit 大于 100 时
 * total / more 会不可靠），因此固定按 100 首切页，offset 递增翻到底。
 */
export async function getArtistSongsPage(
  id: string,
  offset = 0,
  limit = 100
): Promise<ArtistSongsPage> {
  const safeLimit = Math.max(1, Math.min(Math.floor(limit) || 100, 100))
  const safeOffset = Math.max(0, Math.floor(offset) || 0)
  const url = `${BASE}/api/v1/artist/songs?id=${encodeURIComponent(id)}&limit=${safeLimit}&offset=${safeOffset}`
  const data = await request<any>(url, { headers: NET_EASE_HEADERS, timeout: 15000 })

  const seen = new Set<string>()
  const songs: Song[] = []
  for (const raw of Array.isArray(data?.songs) ? data.songs : []) {
    const song = mapSong(raw)
    if (!song || seen.has(song.id)) continue
    seen.add(song.id)
    songs.push(song)
  }

  // total 偶尔缺失或小于实际偏移，兜底用「已翻到的位置」保证进度显示正确
  const total = Math.max(Number(data?.total) || 0, safeOffset + songs.length)
  return {
    songs: await enrichSongCovers(songs),
    total,
    hasMore: Boolean(data?.more) && songs.length > 0
  }
}

export async function getArtistPage(id: string): Promise<ArtistPageData> {
  let artist: ArtistInfo | null = null
  let songs: Song[] = []
  let albums: AlbumSummary[] = []

  try {
    const detail = await getArtistDetail(id)
    artist = detail.artist
    songs = detail.songs

    if (songs.length < 10) {
      try {
        const more = await getArtistSongs(id)
        if (more.length) songs = more
      } catch {
        /* keep hot songs */
      }
    }

    const currentArtist = artist
    if (!currentArtist.fansCount) {
      try {
        const found = (await searchArtists(currentArtist.name, 3)).find((a) => a.id === currentArtist.id)
        if (found?.fansCount) artist.fansCount = found.fansCount
      } catch {
        /* optional */
      }
    }

    // 串行：有 artistName 才能拉专辑
    try {
      albums = await getArtistAlbums(artist.name, artist.id)
    } catch {
      albums = []
    }
  } catch {
    artist = null
  }

  return { artist, songs, albums, available: Boolean(artist) }
}

export async function getAlbumPage(id: string): Promise<AlbumPageData> {
  const data = await request<any>(`${BASE}/api/v1/album/${encodeURIComponent(id)}`, {
    headers: NET_EASE_HEADERS,
    timeout: 12000
  })
  const raw = data?.album
  if (!raw) throw new Error('专辑信息不存在')
  const songs = (data.songs || data.album?.songs || []).map(mapSong).filter(Boolean) as Song[]
  const refs = artistRefs(raw)
  return {
    album: {
      id: String(raw.id),
      name: raw.name || '未知专辑',
      cover: toHttps(raw.picUrl) || '',
      description: raw.description || raw.briefDesc || '',
      publishTime: raw.publishTime,
      company: raw.company,
      artists: refs
    },
    songs: await enrichSongCovers(songs),
    available: songs.length > 0
  }
}

export async function getPlaylistDetail(id: string): Promise<{
  playlist: PlaylistSummary
  songs: Song[]
}> {
  // v6 接口会返回完整歌单信息；trackIds 才是完整曲目列表（tracks 常被截断）
  const data = await request<any>(
    `${BASE}/api/v6/playlist/detail?id=${encodeURIComponent(id)}&n=1000&s=0`,
    { headers: NET_EASE_HEADERS, timeout: 18000 }
  )
  const raw = data?.playlist
  if (!raw) throw new Error('歌单不存在')

  const byId = new Map<string, any>()
  for (const track of raw.tracks || []) byId.set(String(track.id), track)

  const trackIds: string[] = (raw.trackIds || []).map((item: any) => String(item.id))
  const missing = trackIds.filter((trackId) => !byId.has(trackId)).slice(0, 600)
  for (let index = 0; index < missing.length; index += 180) {
    const chunk = missing.slice(index, index + 180)
    try {
      const detail = await request<any>(
        `${BASE}/api/song/detail?ids=${encodeURIComponent(JSON.stringify(chunk))}`,
        { headers: NET_EASE_HEADERS, timeout: 15000, retries: 1 }
      )
      for (const song of detail?.songs || []) byId.set(String(song.id), song)
    } catch {
      // 单批失败不影响其余曲目
    }
  }

  const ordered = trackIds.length
    ? trackIds.map((trackId) => byId.get(trackId)).filter(Boolean)
    : (raw.tracks || [])
  const songs = (ordered.map(mapSong).filter(Boolean) as Song[]).map((song) => {
    const source = byId.get(song.id)
    const pic = source?.album?.picUrl || source?.al?.picUrl
    if (pic && !song.picUrl) {
      song.picUrl = toHttps(pic)
      song.album.picUrl = song.picUrl
    }
    return song
  })
  return { playlist: mapPlaylist(raw), songs: await enrichSongCovers(songs) }
}

export async function getPersonalizedPlaylists(limit = 12): Promise<PlaylistSummary[]> {
  const data = await request<any>(`${BASE}/api/personalized/playlist?limit=${limit}`, {
    headers: NET_EASE_HEADERS
  })
  return (data?.result || []).map((p: any) => mapPlaylist({ ...p, coverImgUrl: p.picUrl, playCount: p.playCount }))
}

export async function getHotPlaylists(limit = 12): Promise<PlaylistSummary[]> {
  const data = await request<any>(
    `${BASE}/api/playlist/list?cat=${encodeURIComponent('全部')}&order=hot&offset=0&total=true&limit=${limit}`,
    { headers: NET_EASE_HEADERS }
  )
  return (data?.playlists || []).map(mapPlaylist)
}

export async function getToplist(): Promise<ChartSummary[]> {
  const data = await request<any>(`${BASE}/api/toplist`, { headers: NET_EASE_HEADERS })
  return (data?.list || []).slice(0, 8).map((item: any) => ({
    id: String(item.id),
    name: item.name,
    cover: toHttps(item.coverImgUrl) || '',
    playCount: item.playCount,
    updateFrequency: item.updateFrequency,
    trackCount: item.trackCount
  }))
}

export async function getNewSongs(limit = 12): Promise<Song[]> {
  const data = await request<any>(`${BASE}/api/personalized/newsong?limit=${limit}`, {
    headers: NET_EASE_HEADERS
  })
  const songs = (data?.result || [])
    .map((item: any) => {
      const song = mapSong(item.song || item)
      if (song && item.picUrl && !song.picUrl) {
        song.picUrl = toHttps(item.picUrl)
        song.album.picUrl = song.picUrl
      }
      return song
    })
    .filter(Boolean) as Song[]
  return enrichSongCovers(songs)
}

export async function getLyric(id: string): Promise<LyricPayload> {
  const data = await request<any>(`${BASE}/api/song/lyric?id=${encodeURIComponent(id)}&lv=-1&kv=-1&tv=-1`, {
    headers: NET_EASE_HEADERS,
    timeout: 12000
  })
  return {
    raw: data?.lrc?.lyric || '',
    translated: data?.tlyric?.lyric || '',
    source: 'netease'
  }
}

export interface PlayUrlMeta {
  /** 官方返回的播放地址，null 表示无版权/不可播 */
  url: string | null
  /** 试听片段结束秒数，0 表示不是试听 */
  trialEnd: number
}

const playUrlMetaCache = new Map<string, { exp: number; meta: PlayUrlMeta }>()
const PLAY_URL_META_TTL = 10 * 60 * 1000

/**
 * 批量查询网易云播放信息，用于判断哪些曲目官方只给试听片段。
 * 一次请求最多 50 首，速度快（实测 50 首约 100ms）。
 */
export async function getPlayUrlMetas(ids: string[]): Promise<Map<string, PlayUrlMeta>> {
  const result = new Map<string, PlayUrlMeta>()
  const now = Date.now()
  const missing: string[] = []
  for (const id of ids) {
    const hit = playUrlMetaCache.get(id)
    if (hit && hit.exp > now) result.set(id, hit.meta)
    else missing.push(id)
  }

  const chunks: string[][] = []
  for (let index = 0; index < missing.length; index += 50) chunks.push(missing.slice(index, index + 50))

  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const data = await request<any>(
          `${BASE}/api/song/enhance/player/url?ids=${encodeURIComponent(JSON.stringify(chunk))}&br=320000`,
          { headers: NET_EASE_HEADERS, timeout: 5000, retries: 0 }
        )
        const list = Array.isArray(data?.data) ? data.data : []
        for (const raw of list) {
          const id = String(raw?.id ?? '')
          if (!id) continue
          const meta: PlayUrlMeta = {
            url: raw?.url ? String(raw.url) : null,
            trialEnd: Number(raw?.freeTrialInfo?.end) || 0
          }
          playUrlMetaCache.set(id, { exp: now + PLAY_URL_META_TTL, meta })
          result.set(id, meta)
        }
      } catch {
        // 单批失败不影响列表展示
      }
    })
  )

  return result
}
