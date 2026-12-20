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

export type { FeedbackResult } from '../../main/feedback'

export type { MediaCommand, ShortcutStatus } from '../../main/shortcuts'

export type { UpdateCheckResult, UpdateInfo } from '../../main/update'

export interface LyricLine {
  time: number
  text: string
  translation?: string
}
