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
  SearchAlbumsPage,
  SearchArtistsPage,
  SearchPlaylistsPage,
  SearchResult,
  SearchSongsPage,
  Song,
  SourceStatus,
  TasteProfile
} from '../../main/music/types'

export type { FeedbackConfigInfo, FeedbackResult } from '../../main/feedback'

export interface LyricLine {
  time: number
  text: string
  translation?: string
}
