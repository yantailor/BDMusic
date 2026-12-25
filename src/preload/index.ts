import { contextBridge, ipcRenderer } from 'electron'
import type { FeedbackResult } from '../main/feedback'
import type {
  LyricColor,
  LyricWindowPayload,
  LyricStyle,
  LyricTheme,
  LyricWindowState
} from '../main/lyric-window'
import type { PetInput, PetWindowState } from '../main/pet-window'
import type { MediaCommand, ShortcutStatus } from '../main/shortcuts'
import type { UpdateCheckResult } from '../main/update'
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
import type {
  AudioFeaturePayload,
  RecommendEvent,
  RecommendStats
} from '../main/recommend/types'
import type { ShareTarget } from '../shared/share'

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
  /** 行为事件上报：play / complete / skip / like / add_to_playlist / search_click */
  logRecommendEvents: (events: RecommendEvent[]): void => ipcRenderer.send('recommend:events', events),
  /** 音频特征回传：渲染层用 Web Audio 解码计算后交给主进程写特征库 */
  saveAudioFeatures: (payload: AudioFeaturePayload): Promise<void> =>
    ipcRenderer.invoke('recommend:audio-features', payload),
  /** 分析前先要本地缓存音频的原始字节，返回 null 表示暂无可用音频 */
  getAudioFeatureSource: (song: Song): Promise<Uint8Array | null> =>
    ipcRenderer.invoke('recommend:audio-source', song),
  /** 启动后补算历史曲目的特征 */
  getFeatureBacklog: (limit: number): Promise<Song[]> => ipcRenderer.invoke('recommend:backlog', limit),
  getRecommendStats: (): Promise<RecommendStats> => ipcRenderer.invoke('recommend:stats'),
  resetRecommendConfig: (): Promise<RecommendStats> => ipcRenderer.invoke('recommend:reset'),
  clearRecommendDislikes: (): Promise<RecommendStats> => ipcRenderer.invoke('recommend:clear-dislikes'),
  getArtist: (id: string): Promise<ArtistPageData> => ipcRenderer.invoke('music:artist', id),
  getArtistSongs: (id: string, offset: number, limit: number): Promise<ArtistSongsPage> =>
    ipcRenderer.invoke('music:artist-songs', id, offset, limit),
  getAlbum: (id: string): Promise<AlbumPageData> => ipcRenderer.invoke('music:album', id),
  getPlaylist: (id: string): Promise<PlaylistDetail | null> => ipcRenderer.invoke('music:playlist', id),
  /** 分享链接 / 分享码按 id 取单曲详情 */
  getSong: (id: string, source?: string): Promise<Song | null> =>
    ipcRenderer.invoke('music:song', id, source),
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
  /** 分享链接 / 分享码走系统剪贴板，避免依赖渲染层的安全上下文权限 */
  copyText: (text: string): Promise<void> => ipcRenderer.invoke('clipboard:write', text),
  /** 取走主进程暂存的分享目标（冷启动时链接比渲染层先到） */
  takeShareTarget: (): Promise<ShareTarget | null> => ipcRenderer.invoke('share:take'),
  onShareAvailable: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on('share:available', listener)
    return () => ipcRenderer.removeListener('share:available', listener)
  },
  getVersion: (): Promise<string> => ipcRenderer.invoke('app:version'),
  checkUpdate: (): Promise<UpdateCheckResult> => ipcRenderer.invoke('update:check'),
  sendFeedback: (content: string): Promise<FeedbackResult> => ipcRenderer.invoke('feedback:send', content),
  syncShortcuts: (map: Record<string, string>): Promise<ShortcutStatus> =>
    ipcRenderer.invoke('shortcuts:sync', map),
  setPlaybackState: (isPlaying: boolean, nowPlaying?: { name?: string; album?: string } | null): void =>
    ipcRenderer.send('playback:state', { isPlaying, nowPlaying }),
  /** 任务栏缩略图裁剪：渲染层上报封面元素的窗口内 DIP 矩形，null 恢复整窗 */
  setThumbnailClip: (rect: { x: number; y: number; width: number; height: number } | null): void =>
    ipcRenderer.send('window:thumbnail-clip', rect),
  setEditableFocus: (value: boolean): void => ipcRenderer.send('input:focus', value),
  getLyricState: (): Promise<LyricWindowState> => ipcRenderer.invoke('lyric:get-state'),
  setLyricVisible: (value: boolean): Promise<void> => ipcRenderer.invoke('lyric:set-visible', value),
  setLyricLocked: (value: boolean): Promise<void> => ipcRenderer.invoke('lyric:set-locked', value),
  setLyricStyle: (style: LyricStyle): Promise<void> => ipcRenderer.invoke('lyric:set-style', style),
  setLyricFontSize: (size: number): Promise<void> => ipcRenderer.invoke('lyric:set-font-size', size),
  setLyricTheme: (theme: LyricTheme): Promise<void> => ipcRenderer.invoke('lyric:set-theme', theme),
  setLyricColor: (color: LyricColor): Promise<void> => ipcRenderer.invoke('lyric:set-color', color),
  /** 歌词窗口拖动：拖拽区会吞掉右键，改由渲染层按住指针、逐帧把窗口位置交给主进程 */
  moveLyricWindow: (x: number, y: number): void => ipcRenderer.send('lyric:move', x, y),
  /** 打开歌词右键菜单（主进程按右键落点摆一个独立小窗口） */
  openLyricMenu: (anchor?: { x: number; y: number }): Promise<void> =>
    ipcRenderer.invoke('lyric:menu-open', anchor),
  /** 菜单量好自身尺寸后回报，主进程据此定窗口大小 */
  fitLyricMenu: (width: number, height: number): void => ipcRenderer.send('lyric:menu-fit', width, height),
  closeLyricMenu: (): void => ipcRenderer.send('lyric:menu-close'),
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
  /** 桌面宠物：开关与釉色由主进程持有，设置页 / 托盘 / 宠物窗口共用同一份状态 */
  getPetState: (): Promise<PetWindowState> => ipcRenderer.invoke('pet:get-state'),
  setPetEnabled: (value: boolean): Promise<void> => ipcRenderer.invoke('pet:set-enabled', value),
  /** 宠物窗口拖动：渲染层按住指针把新的窗口左上角交过去 */
  movePetWindow: (x: number, y: number): void => ipcRenderer.send('pet:move', x, y),
  /** 指针是否落在角色身上：据此在「鼠标穿透 / 可点击」之间切换，透明区域不挡桌面 */
  setPetHitArea: (interactive: boolean): void => ipcRenderer.send('pet:hit-area', interactive),
  cyclePetGlaze: (): void => ipcRenderer.send('pet:cycle-glaze'),
  /** 尺寸档位与音效开关：都由主进程落盘，宠物窗口通过状态回调同步 */
  setPetSize: (size: PetWindowState['size']): Promise<void> => ipcRenderer.invoke('pet:set-size', size),
  setPetSound: (enabled: boolean): Promise<void> => ipcRenderer.invoke('pet:set-sound', enabled),
  onPetState: (callback: (state: PetWindowState) => void): (() => void) => {
    const listener = (_event: unknown, state: PetWindowState): void => callback(state)
    ipcRenderer.on('pet:state', listener)
    return () => ipcRenderer.removeListener('pet:state', listener)
  },
  /** 宠物窗口的输入流：按键胶囊与播放状态 */
  onPetInput: (callback: (input: PetInput) => void): (() => void) => {
    const listener = (_event: unknown, input: PetInput): void => callback(input)
    ipcRenderer.on('pet:input', listener)
    return () => ipcRenderer.removeListener('pet:input', listener)
  },
  /**
   * 主窗口把「应用内刚按下的字符」交给桌宠。
   * 输入法组字时主进程的 before-input-event 收不到 keyDown，这条是那段的兜底。
   */
  sendPetKey: (label: string): void => ipcRenderer.send('pet:key', label),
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
