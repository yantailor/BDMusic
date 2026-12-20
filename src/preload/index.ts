import { contextBridge, ipcRenderer } from 'electron'
import type { FeedbackResult } from '../main/feedback'
import type {
  LyricWindowPayload,
  LyricStyle,
  LyricTheme,
  LyricWindowState
} from '../main/lyric-window'
import type { MediaCommand, ShortcutStatus } from '../main/shortcuts'
import type { UpdateInfo } from '../main/update'
import type {
  AlbumPageData,
  ArtistPageData,
  ArtistSongsPage,
  CacheInfo,
  HomeData,
  LyricPayload,
  PlaylistDetail,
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
} from '../main/music/types'

const api = {
  platform: process.platform,
  getHome: (profile: TasteProfile | null, batch?: number): Promise<HomeData> =>
    ipcRenderer.invoke('music:home', profile, batch ?? 0),
  search: (keyword: string): Promise<SearchResult> => ipcRenderer.invoke('music:search', keyword),
  searchSongs: (keyword: string, offset: number, limit: number): Promise<SearchSongsPage> =>
    ipcRenderer.invoke('music:search-songs', keyword, offset, limit),
  searchArtists: (keyword: string, offset: number, limit: number): Promise<SearchArtistsPage> =>
    ipcRenderer.invoke('music:search-artists', keyword, offset, limit),
  searchAlbums: (keyword: string, offset: number, limit: number): Promise<SearchAlbumsPage> =>
    ipcRenderer.invoke('music:search-albums', keyword, offset, limit),
  searchPlaylists: (keyword: string, offset: number, limit: number): Promise<SearchPlaylistsPage> =>
    ipcRenderer.invoke('music:search-playlists', keyword, offset, limit),
  getRecommend: (profile: TasteProfile | null, page: number): Promise<RecommendResult> =>
    ipcRenderer.invoke('music:recommend', profile, page),
  getRadio: (profile: TasteProfile | null): Promise<RecommendResult> => ipcRenderer.invoke('music:radio', profile),
  getDaily: (profile: TasteProfile | null, batch?: number): Promise<Song[]> =>
    ipcRenderer.invoke('music:daily', profile, batch ?? 0),
  resolvePlay: (song: Song, options?: { warmCache?: boolean }): Promise<ResolvePlayResult> =>
    ipcRenderer.invoke('music:resolve', song, options),
  checkSources: (song: Song, force?: boolean): Promise<SourceStatus[]> =>
    ipcRenderer.invoke('music:sources', song, Boolean(force)),
  getLyric: (song: Song): Promise<LyricPayload> => ipcRenderer.invoke('music:lyric', song),
  getArtist: (id: string): Promise<ArtistPageData> => ipcRenderer.invoke('music:artist', id),
  getArtistSongs: (id: string, offset: number, limit: number): Promise<ArtistSongsPage> =>
    ipcRenderer.invoke('music:artist-songs', id, offset, limit),
  getAlbum: (id: string): Promise<AlbumPageData> => ipcRenderer.invoke('music:album', id),
  getPlaylist: (id: string): Promise<PlaylistDetail | null> => ipcRenderer.invoke('music:playlist', id),
  getLibrary: (): Promise<unknown> => ipcRenderer.invoke('library:get'),
  saveLibrary: (data: unknown): Promise<void> => ipcRenderer.invoke('library:save', data),
  getCustomBackground: (): Promise<string> => ipcRenderer.invoke('background:get'),
  chooseCustomBackground: (): Promise<string> => ipcRenderer.invoke('background:choose'),
  clearCustomBackground: (): Promise<void> => ipcRenderer.invoke('background:clear'),
  getCacheInfo: (): Promise<CacheInfo> => ipcRenderer.invoke('cache:info'),
  chooseCacheDir: (): Promise<CacheInfo | null> => ipcRenderer.invoke('cache:choose-dir'),
  setCacheLimit: (bytes: number): Promise<CacheInfo> => ipcRenderer.invoke('cache:set-limit', bytes),
  clearCache: (): Promise<CacheInfo> => ipcRenderer.invoke('cache:clear'),
  openCacheDir: (): Promise<string> => ipcRenderer.invoke('cache:open-dir'),
  minimize: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
  toggleMaximize: (): Promise<boolean> => ipcRenderer.invoke('window:toggle-maximize'),
  closeWindow: (): Promise<void> => ipcRenderer.invoke('window:close'),
  isMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:is-maximized'),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('app:open-external', url),
  getVersion: (): Promise<string> => ipcRenderer.invoke('app:version'),
  checkUpdate: (): Promise<UpdateInfo | null> => ipcRenderer.invoke('update:check'),
  sendFeedback: (content: string): Promise<FeedbackResult> => ipcRenderer.invoke('feedback:send', content),
  syncShortcuts: (map: Record<string, string>): Promise<ShortcutStatus> =>
    ipcRenderer.invoke('shortcuts:sync', map),
  setPlaybackState: (isPlaying: boolean): void => ipcRenderer.send('playback:state', { isPlaying }),
  setEditableFocus: (value: boolean): void => ipcRenderer.send('input:focus', value),
  getLyricState: (): Promise<LyricWindowState> => ipcRenderer.invoke('lyric:get-state'),
  setLyricVisible: (value: boolean): Promise<void> => ipcRenderer.invoke('lyric:set-visible', value),
  setLyricLocked: (value: boolean): Promise<void> => ipcRenderer.invoke('lyric:set-locked', value),
  setLyricStyle: (style: LyricStyle): Promise<void> => ipcRenderer.invoke('lyric:set-style', style),
  setLyricFontSize: (size: number): Promise<void> => ipcRenderer.invoke('lyric:set-font-size', size),
  setLyricTheme: (theme: LyricTheme): Promise<void> => ipcRenderer.invoke('lyric:set-theme', theme),
  /** 主窗口把「当前行 / 译文 / 下一行 / 播放状态」交给主进程，再转给歌词窗口 */
  pushLyric: (payload: LyricWindowPayload): void => ipcRenderer.send('lyric:push', payload),
  onLyricState: (callback: (state: LyricWindowState) => void): (() => void) => {
    const listener = (_event: unknown, state: LyricWindowState): void => callback(state)
    ipcRenderer.on('lyric:state', listener)
    return () => ipcRenderer.removeListener('lyric:state', listener)
  },
  onLyricPayload: (callback: (payload: LyricWindowPayload) => void): (() => void) => {
    const listener = (_event: unknown, payload: LyricWindowPayload): void => callback(payload)
    ipcRenderer.on('lyric:payload', listener)
    return () => ipcRenderer.removeListener('lyric:payload', listener)
  },
  onMediaCommand: (callback: (command: MediaCommand) => void): (() => void) => {
    const listener = (_event: unknown, command: MediaCommand): void => callback(command)
    ipcRenderer.on('media:command', listener)
    return () => ipcRenderer.removeListener('media:command', listener)
  },
  onMaximized: (callback: (value: boolean) => void): (() => void) => {
    const listener = (_event: unknown, value: boolean): void => callback(value)
    ipcRenderer.on('window:maximized', listener)
    return () => ipcRenderer.removeListener('window:maximized', listener)
  }
}

contextBridge.exposeInMainWorld('bdMusic', api)

export type BDMusicApi = typeof api
