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
