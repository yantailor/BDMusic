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
  /** 接口返回的真实总数，用于顶部统计与分页 */
  songsTotal: number
  artistsTotal: number
  albumsTotal: number
  playlistsTotal: number
  source: string
}

/** 搜索单曲分页 */
export interface SearchSongsPage {
  songs: Song[]
  total: number
  hasMore: boolean
}

/** 搜索歌手分页 */
export interface SearchArtistsPage {
  artists: ArtistInfo[]
  total: number
  hasMore: boolean
}

/** 搜索专辑分页 */
export interface SearchAlbumsPage {
  albums: AlbumSummary[]
  total: number
  hasMore: boolean
}

/** 搜索歌单分页 */
export interface SearchPlaylistsPage {
  playlists: PlaylistSummary[]
  total: number
  hasMore: boolean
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
  /** 这个候选是否为试听片段（按探测到的音频大小判断） */
  trial?: boolean
  /** 试听片段秒数 */
  trialSeconds?: number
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

/** 单个音源的最近一次探测结果，用于「多源资源」面板 */
export interface SourceStatus {
  /** 内部标识，如 meting:qijieya */
  source: string
  /** 面向用户的中文名 */
  label: string
  /** 是否取到了可播放音频 */
  ok: boolean
  /** true=整曲 false=试听片段 null=无法判定 */
  full: boolean | null
  /** 试听片段秒数 */
  seconds?: number
  /** 本次探测耗时（毫秒） */
  ms: number
  /** 不可用时的原因说明 */
  note?: string
}

export interface TasteProfile {
  seeds: string[]
  excludeIds: string[]
  likedIds: string[]
  recentIds: string[]
  /** 当前正在播放的曲目：i2i 与电台都以它为出发点 */
  currentId?: string
  /** 当前播放队列里的曲目，推荐时整体排除 */
  queueIds?: string[]
  /** 当前播放位置，电台据此判断「又播完一首」 */
  currentIndex?: number
  /** 收藏专辑里的曲目：以低于单曲喜欢、高于关注歌手的权重参与画像 */
  albumTrackIds?: string[]
  /** 收藏专辑涉及到的歌手名 */
  albumArtists?: string[]
  /** 关注 / 收藏的歌手名：只做艺人级偏好倾斜 */
  followedArtists?: string[]
}

/** 推荐结果附带的本机评估指标（歌手多样性 / 新颖度 / 共现命中 / 音频相似度） */
export interface RecommendMetrics {
  artistDiversity: number
  novelty: number
  cooccurrenceHit: number
  audioSimilarityMedian: number
  featureCoverage: number
  coldStart: boolean
}

export interface RecommendResult {
  songs: Song[]
  reason: string
  seeds: string[]
  source: string
  metrics?: RecommendMetrics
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
