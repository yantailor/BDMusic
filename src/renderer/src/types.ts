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
  RecommendMetrics,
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

export type { FeedbackResult } from '../../main/feedback'

export type {
  AudioFeatureBlock,
  AudioFeaturePayload,
  RecommendEvent,
  RecommendStats
} from '../../main/recommend/types'

export type { MediaCommand, ShortcutStatus } from '../../main/shortcuts'

export type { UpdateCheckResult, UpdateInfo } from '../../main/update'

export interface LyricLine {
  time: number
  text: string
  translation?: string
}
