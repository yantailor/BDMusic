export interface ArtistRef {
  id?: string
  name: string
}

export interface AlbumRef {
  id?: string
  name: string
  picUrl?: string
}

export interface Song {
  id: string
  name: string
  artists: ArtistRef[]
  album: AlbumRef
  duration: number
  picUrl?: string
  source: string
  fee?: number
  available?: boolean
  /** 原平台（网易云）只提供试听片段，列表里给出提示 */
  trial?: boolean
  /** 试听片段时长（秒） */
  trialSeconds?: number
}

export interface PlaylistSummary {
  id: string
  name: string
  cover: string
  description?: string
  playCount?: number
  trackCount?: number
  creator?: string
  updateFrequency?: string
  tags?: string[]
}

export interface ChartSummary {
  id: string
  name: string
  cover: string
  playCount?: number
  updateFrequency?: string
  trackCount?: number
}

export interface AlbumSummary {
  id: string
  name: string
  cover: string
  artistName?: string
  artistId?: string
  size?: number
  publishTime?: number
  /** 专辑大类："专辑" / "EP" / "Single" */
  type?: string
  /** 细分类："录音室版" / "现场版" 等（仅详情接口有） */
  subType?: string
}

export interface ArtistInfo {
  id: string
  name: string
  alias: string[]
  picUrl?: string
  briefDesc?: string
  musicSize?: number
  albumSize?: number
  mvSize?: number
  fansCount?: number
  country?: string
}

export interface HomeData {
  hero: PlaylistSummary | null
  playlists: PlaylistSummary[]
  charts: ChartSummary[]
  newSongs: Song[]
  recommendedSongs: Song[]
  daily: Song[]
  dailyDate: string
}

export interface SearchResult {
  songs: Song[]
  artists: ArtistInfo[]
  albums: AlbumSummary[]
  playlists: PlaylistSummary[]
  source: string
}

export interface PlaylistDetail extends PlaylistSummary {
  songs: Song[]
  songCount: number
}

export interface ArtistPageData {
  artist: ArtistInfo | null
  songs: Song[]
  albums: AlbumSummary[]
  available: boolean
}

/** 歌手全部歌曲的分页结果 */
export interface ArtistSongsPage {
  songs: Song[]
  /** 曲库里该歌手的歌曲总数 */
  total: number
  /** 是否还有下一页 */
  hasMore: boolean
}

export interface AlbumPageData {
  album: {
    id: string
    name: string
    cover: string
    description?: string
    publishTime?: number
    company?: string
    artists: ArtistRef[]
  } | null
  songs: Song[]
  available: boolean
}

export interface LyricPayload {
  raw: string
  translated: string
  source: string
}

export interface PlayUrlCandidate {
  url: string
  source: string
  label: string
}

export interface ResolvePlayResult {
  candidates: PlayUrlCandidate[]
  available: boolean
  /** 所有可用候选都只有试听片段 */
  trial?: boolean
  /** 试听片段秒数（无法判定时为空） */
  trialSeconds?: number
  /** 实际优先使用的音源，如 netease / migu */
  resolvedSource?: string
}

export interface TasteProfile {
  seeds: string[]
  excludeIds: string[]
  likedIds: string[]
  recentIds: string[]
}

export interface RecommendResult {
  songs: Song[]
  reason: string
  seeds: string[]
  source: string
}

/** 本地磁盘缓存分类：音频 / 封面 / 歌词 */
export type CacheKind = 'audio' | 'cover' | 'lyric'

export interface CacheKindStat {
  kind: CacheKind
  count: number
  bytes: number
}

export interface CacheInfo {
  /** 当前缓存根目录（绝对路径） */
  dir: string
  /** 容量上限（字节） */
  maxBytes: number
  /** 已占用空间（字节） */
  usedBytes: number
  /** 缓存文件总数 */
  count: number
  /** 分类明细 */
  kinds: CacheKindStat[]
}
