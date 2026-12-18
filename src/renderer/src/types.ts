export type {
  AlbumPageData,
  AlbumSummary,
  ArtistInfo,
  ArtistPageData,
  ArtistRef,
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
