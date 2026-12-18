import { NET_EASE_HEADERS, request } from './http'
import type {
  AlbumPageData,
  AlbumSummary,
  ArtistInfo,
  ArtistPageData,
  ArtistRef,
  ChartSummary,
  LyricPayload,
  PlaylistSummary,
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

export async function searchSongs(keyword: string, limit = 30, offset = 0): Promise<Song[]> {
  const url = `${BASE}/api/search/get/web?s=${encodeURIComponent(keyword)}&type=1&limit=${limit}&offset=${offset}`
  const data = await request<any>(url, { headers: NET_EASE_HEADERS, timeout: 12000 })
  const songs = (data?.result?.songs || []).map(mapSong).filter(Boolean) as Song[]
  return enrichSongCovers(songs)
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

export async function searchArtists(keyword: string, limit = 12): Promise<ArtistInfo[]> {
  const url = `${BASE}/api/search/get/web?s=${encodeURIComponent(keyword)}&type=100&limit=${limit}&offset=0`
  const data = await request<any>(url, { headers: NET_EASE_HEADERS })
  return (data?.result?.artists || []).map(mapArtist)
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

export async function searchAlbums(keyword: string, limit = 12): Promise<AlbumSummary[]> {
  const url = `${BASE}/api/search/get/web?s=${encodeURIComponent(keyword)}&type=10&limit=${limit}&offset=0`
  const data = await request<any>(url, { headers: NET_EASE_HEADERS })
  return (data?.result?.albums || []).map((a: any) => mapAlbum(a))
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

export async function searchPlaylists(keyword: string, limit = 9): Promise<PlaylistSummary[]> {
  const url = `${BASE}/api/search/get/web?s=${encodeURIComponent(keyword)}&type=1000&limit=${limit}&offset=0`
  const data = await request<any>(url, { headers: NET_EASE_HEADERS })
  return (data?.result?.playlists || []).map(mapPlaylist)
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
