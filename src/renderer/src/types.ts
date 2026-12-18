export type {
  AlbumPageData,
  AlbumSummary,
  ArtistInfo,
  ArtistPageData,
  ArtistRef,
  CacheInfo,
  CacheKindStat,
  ChartSummary,
  HomeData,
  LyricPayload,
  PlaylistDetail,
  PlaylistSummary,
  RecommendResult,
  ResolvePlayResult,
  SearchResult,
  Song,
  TasteProfile
} from '../../main/music/types'

export interface LyricLine {
  time: number
  text: string
  translation?: string
}
