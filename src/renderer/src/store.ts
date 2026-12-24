import { create } from 'zustand'
import { subscribeWithSelector } from 'zustand/middleware'
import { noteAddedToPlaylist, noteLike } from './recommend/events'
import {
  SHORTCUT_DEFS,
  comboLabel,
  defaultShortcuts,
  persistShortcuts,
  readShortcuts,
  type ShortcutId,
  type ShortcutMap
} from './shortcuts'
import type { LyricLine, Song, TasteProfile } from './types'

export type PageName =
  | 'home'
  | 'foryou'
  | 'radio'
  | 'search'
  | 'daily'
  | 'playlist'
  | 'artist'
  | 'album'
  | 'likes'
  | 'recent'
  | 'local'
  | 'queue'
  | 'settings'
  | 'bilibili'
  | 'douyin'
  | 'youtube'

export interface Route {
  page: PageName
  id?: string
  keyword?: string
  title?: string
  tab?: string
}

export interface LocalPlaylist {
  id: string
  name: string
  createdAt: number
  songs: Song[]
}

/** 收藏的整张专辑：连同曲目一起存，推荐侧把专辑曲目当作次要偏好信号 */
export interface LibraryAlbum {
  id: string
  name: string
  cover?: string
  artistName?: string
  songs: Song[]
  createdAt: number
}

/** 关注 / 收藏的歌手：只做整体偏好倾斜，权重低于单曲喜欢与专辑收藏 */
export interface LibraryArtist {
  id?: string
  name: string
  picUrl?: string
  createdAt: number
}

export interface ArtistStat {
  name: string
  count: number
}

export interface SongStat {
  name: string
  artist: string
  count: number
}

export interface Stats {
  artists: Record<string, ArtistStat>
  songs: Record<string, SongStat>
}

export type PlayMode = 'order' | 'shuffle' | 'single'

export type ThemeName = 'dark' | 'light' | 'skeuo'

export type BackgroundId =
  | 'none'
  | 'dj'
  | 'sleep'
  | 'sign'
  | 'cry'
  | 'photo1'
  | 'photo2'
  | 'photo3'
  | 'photo4'
  | 'custom'

export type PhotoPosition = 'center' | 'right' | 'left'

const THEME_KEY = 'bd-theme'
const THEME_ORDER: ThemeName[] = ['dark', 'light', 'skeuo']
const BACKGROUND_KEY = 'bd-background'
const PHOTO_POSITION_KEY = 'bd-photo-position'
const BACKGROUND_IDS: BackgroundId[] = [
  'none',
  'dj',
  'sleep',
  'sign',
  'cry',
  'photo1',
  'photo2',
  'photo3',
  'photo4',
  'custom'
]

function parseTheme(value: unknown): ThemeName | null {
  return value === 'dark' || value === 'light' || value === 'skeuo' ? value : null
}

function parseBackground(value: unknown): BackgroundId | null {
  return BACKGROUND_IDS.includes(value as BackgroundId) ? (value as BackgroundId) : null
}

export function readTheme(): ThemeName {
  try {
    return parseTheme(localStorage.getItem(THEME_KEY)) || 'dark'
  } catch {
    return 'dark'
  }
}

export function readBackground(): BackgroundId {
  try {
    return parseBackground(localStorage.getItem(BACKGROUND_KEY)) || 'none'
  } catch {
    return 'none'
  }
}

export function readPhotoPosition(): PhotoPosition {
  try {
    const value = localStorage.getItem(PHOTO_POSITION_KEY)
    return value === 'center' || value === 'right' || value === 'left' ? value : 'center'
  } catch {
    return 'center'
  }
}

/**
 * 主题样式按需加载：深色主题就是 styles.css 的默认变量，浅色 / 拟物各是一个 CSS 分块。
 * 只有切到对应主题时才下载并解析，启动时不再一次性加载三套主题的全部规则。
 */
const themeCssLoaders: Record<ThemeName, (() => Promise<unknown>) | null> = {
  dark: null,
  light: () => import('./theme-light.css'),
  skeuo: () => import('./theme-skeuo.css')
}
const themeCssPending = new Map<ThemeName, Promise<void>>()

export function ensureThemeStyles(theme: ThemeName): Promise<void> {
  const loader = themeCssLoaders[theme]
  if (!loader) return Promise.resolve()
  const existing = themeCssPending.get(theme)
  if (existing) return existing
  const task = loader()
    .then(() => undefined)
    .catch(() => undefined)
  themeCssPending.set(theme, task)
  return task
}

export function applyTheme(theme: ThemeName): void {
  document.documentElement.dataset.theme = theme
  void ensureThemeStyles(theme)
  try {
    localStorage.setItem(THEME_KEY, theme)
  } catch {
    /* 存储不可用时仅切换当前会话 */
  }
}

export function applyBackground(background: BackgroundId): void {
  document.documentElement.dataset.bg = background
  try {
    localStorage.setItem(BACKGROUND_KEY, background)
  } catch {
    /* 存储不可用时仅切换当前会话 */
  }
}

interface AppState {
  theme: ThemeName
  setTheme: (theme: ThemeName) => void
  toggleTheme: () => void

  background: BackgroundId
  setBackground: (background: BackgroundId) => void
  /** 原图预设的摆放位置 */
  photoPosition: PhotoPosition
  setPhotoPosition: (position: PhotoPosition) => void
  /** 用户自选背景图（压缩后的 data URL），空字符串表示尚未选择 */
  customBackground: string
  setCustomBackground: (dataUrl: string) => void

  navStack: Route[]
  navIndex: number
  navigate: (route: Route, replace?: boolean) => void
  back: () => void
  forward: () => void

  username: string
  setUsername: (name: string) => void
  /** 自定义头像，存为压缩后的 data URL；空字符串表示用默认图标 */
  avatar: string
  setAvatar: (dataUrl: string) => void

  likes: Song[]
  playlists: LocalPlaylist[]
  history: Song[]
  stats: Stats
  hydrated: boolean
  hydrateLibrary: (data: unknown) => void
  toggleLike: (song: Song) => void
  /** 收藏 / 取消收藏整张专辑（连同曲目） */
  albumLikes: LibraryAlbum[]
  toggleAlbumLike: (album: { id: string; name: string; cover?: string; artistName?: string; songs: Song[] }) => void
  /** 关注 / 取消关注歌手 */
  artistFollows: LibraryArtist[]
  toggleArtistFollow: (artist: { id?: string; name: string; picUrl?: string }) => void
  createPlaylist: (name: string) => string | null
  renamePlaylist: (id: string, name: string) => void
  deletePlaylist: (id: string) => void
  addToPlaylist: (id: string, songs: Song[]) => void
  removeFromPlaylist: (id: string, songId: string) => void
  recordPlay: (song: Song) => void

  queue: Song[]
  currentIndex: number
  loadToken: number
  isPlaying: boolean
  isLoading: boolean
  progress: number
  duration: number
  trialSeconds: number
  playSource: { source: string; label: string } | null
  volume: number
  mode: PlayMode
  radioActive: boolean
  showQueue: boolean
  showNowPlaying: boolean
  /** 圣诞树彩蛋覆盖层（点左上角标识进入，不影响播放器） */
  showXmasTree: boolean
  lyrics: LyricLine[]
  lyricsRaw: string
  lyricLoading: boolean

  setQueue: (songs: Song[], index: number) => void
  setIndex: (index: number) => void
  setPlaying: (value: boolean) => void
  setLoading: (value: boolean) => void
  setProgress: (value: number) => void
  setDuration: (value: number) => void
  setTrialSeconds: (value: number) => void
  setPlaySource: (value: { source: string; label: string } | null) => void
  setVolume: (value: number) => void
  cycleMode: () => void
  setMode: (mode: PlayMode) => void
  setRadioActive: (value: boolean) => void
  addToQueue: (songs: Song[], playNext?: boolean) => void
  appendQueue: (songs: Song[]) => void
  removeFromQueue: (index: number) => void
  clearQueue: () => void
  setShowQueue: (value: boolean) => void
  setShowNowPlaying: (value: boolean) => void
  setShowXmasTree: (value: boolean) => void
  setLyrics: (lines: LyricLine[], raw: string) => void
  setLyricLoading: (value: boolean) => void

  shortcuts: ShortcutMap
  setShortcut: (id: ShortcutId, combo: string) => boolean
  resetShortcuts: () => void
  /** 系统层注册失败（被其他程序占用）的快捷键，由主进程回报 */
  shortcutConflicts: ShortcutId[]
  setShortcutStatus: (status: { global: ShortcutId[]; conflicts: ShortcutId[] }) => void

  toast: { id: number; text: string } | null
  showToast: (text: string) => void
}
const defaultRoute: Route = { page: 'home' }

/** 昵称未设置时展示的默认名字 */
export const DEFAULT_USERNAME = '本地用户'
export const USERNAME_MAX = 16

export function sanitizeUsername(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim().slice(0, USERNAME_MAX)
}

/** 头像只接受压缩后的图片 data URL，超长内容直接丢弃，避免把 library.json 撑爆 */
export const AVATAR_MAX_CHARS = 400_000

export function sanitizeAvatar(value: unknown): string {
  if (typeof value !== 'string') return ''
  if (!/^data:image\/(png|jpeg|webp);base64,/.test(value)) return ''
  return value.length <= AVATAR_MAX_CHARS ? value : ''
}

const initialVolume = (() => {
  const value = Number(localStorage.getItem('bd-volume'))
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : 0.75
})()

function sanitizeSong(value: any): Song | null {
  if (!value || !value.id || !value.name) return null
  return {
    id: String(value.id),
    name: String(value.name),
    artists: Array.isArray(value.artists)
      ? value.artists.filter((a: any) => a && a.name).map((a: any) => ({ id: a.id ? String(a.id) : undefined, name: String(a.name) }))
      : [],
    album: {
      id: value.album?.id ? String(value.album.id) : undefined,
      name: value.album?.name ? String(value.album.name) : '未知专辑',
      picUrl: value.album?.picUrl || value.picUrl
    },
    duration: Number(value.duration) || 0,
    picUrl: value.picUrl || value.album?.picUrl,
    source: value.source || 'netease',
    fee: value.fee
  }
}

function sanitizeSongs(value: unknown): Song[] {
  if (!Array.isArray(value)) return []
  return value.map(sanitizeSong).filter(Boolean) as Song[]
}

/** 收藏专辑上限：库文件里最多保留这么多张，超出后淘汰最早收藏的 */
const ALBUM_LIKE_MAX = 300
/** 单张专辑记住的曲目上限，避免超长专辑把 library.json 撑大 */
const ALBUM_TRACK_MAX = 200
/** 关注歌手上限 */
const ARTIST_FOLLOW_MAX = 300

function sanitizeAlbumLikes(value: unknown): LibraryAlbum[] {
  if (!Array.isArray(value)) return []
  const output: LibraryAlbum[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    const item = raw as any
    if (!item || !item.id || !item.name) continue
    const id = String(item.id)
    if (seen.has(id)) continue
    seen.add(id)
    output.push({
      id,
      name: String(item.name),
      cover: typeof item.cover === 'string' ? item.cover : undefined,
      artistName: typeof item.artistName === 'string' ? item.artistName : undefined,
      songs: sanitizeSongs(item.songs).slice(0, ALBUM_TRACK_MAX),
      createdAt: Number(item.createdAt) || Date.now()
    })
    if (output.length >= ALBUM_LIKE_MAX) break
  }
  return output
}

function sanitizeArtistFollows(value: unknown): LibraryArtist[] {
  if (!Array.isArray(value)) return []
  const output: LibraryArtist[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    const item = raw as any
    const name = typeof item?.name === 'string' ? item.name.trim() : ''
    if (!name) continue
    const key = item.id ? `id:${item.id}` : `name:${name.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    output.push({
      id: item.id ? String(item.id) : undefined,
      name,
      picUrl: typeof item.picUrl === 'string' ? item.picUrl : undefined,
      createdAt: Number(item.createdAt) || Date.now()
    })
    if (output.length >= ARTIST_FOLLOW_MAX) break
  }
  return output
}

export const useAppStore = create<AppState>()(
  subscribeWithSelector((set, get) => ({
    navStack: [defaultRoute],
    navIndex: 0,
    navigate: (route, replace = false) => {
      const state = get()
      if (replace) {
        const stack = [...state.navStack]
        stack[state.navIndex] = route
        set({ navStack: stack })
        return
      }
      const current = state.navStack[state.navIndex]
      if (
        current.page === route.page &&
        current.id === route.id &&
        current.keyword === route.keyword &&
        current.tab === route.tab
      ) {
        return
      }
      const stack = [...state.navStack.slice(0, state.navIndex + 1), route]
      set({ navStack: stack, navIndex: stack.length - 1 })
    },
    back: () => {
      const { navIndex } = get()
      if (navIndex > 0) set({ navIndex: navIndex - 1 })
    },
    forward: () => {
      const { navIndex, navStack } = get()
      if (navIndex < navStack.length - 1) set({ navIndex: navIndex + 1 })
    },

    theme: readTheme(),
    setTheme: (theme) => {
      if (get().theme === theme) return
      // 先等对应主题样式就绪再切，避免切换瞬间出现一帧无主题样式的界面
      void ensureThemeStyles(theme).then(() => {
        applyTheme(theme)
        set({ theme })
      })
    },
    toggleTheme: () => {
      const current = THEME_ORDER.indexOf(get().theme)
      const next = THEME_ORDER[(current + 1) % THEME_ORDER.length]
      get().setTheme(next)
    },

    background: readBackground(),
    setBackground: (background) => {
      applyBackground(background)
      set({ background })
    },

    photoPosition: readPhotoPosition(),
    setPhotoPosition: (photoPosition) => {
      try {
        localStorage.setItem(PHOTO_POSITION_KEY, photoPosition)
      } catch {
        /* 存储不可用时仅切换当前会话 */
      }
      set({ photoPosition })
    },

    customBackground: '',
    setCustomBackground: (dataUrl) => set({ customBackground: dataUrl }),

    username: '',
    setUsername: (name) => {
      const next = sanitizeUsername(name)
      if (get().username === next) return
      set({ username: next })
      get().showToast(next ? `昵称已改为「${next}」` : `昵称已恢复为「${DEFAULT_USERNAME}」`)
    },

    avatar: '',
    setAvatar: (dataUrl) => {
      const next = sanitizeAvatar(dataUrl)
      if (get().avatar === next) return
      set({ avatar: next })
      get().showToast(next ? '头像已更新' : '已恢复默认头像')
    },

    likes: [],
    playlists: [],
    albumLikes: [],
    artistFollows: [],
    history: [],
    stats: { artists: {}, songs: {} },
    hydrated: false,
    hydrateLibrary: (data) => {
      const raw = (data || {}) as any
      const storedTheme = parseTheme(raw.theme)
      if (storedTheme) applyTheme(storedTheme)
      const playlists: LocalPlaylist[] = Array.isArray(raw.playlists)
        ? raw.playlists
            .filter((item: any) => item && item.id && item.name)
            .map((item: any) => ({
              id: String(item.id),
              name: String(item.name),
              createdAt: Number(item.createdAt) || Date.now(),
              songs: sanitizeSongs(item.songs)
            }))
        : []
      set({
        username: sanitizeUsername(raw.username),
        avatar: sanitizeAvatar(raw.avatar),
        likes: sanitizeSongs(raw.likes),
        playlists,
        albumLikes: sanitizeAlbumLikes(raw.albumLikes),
        artistFollows: sanitizeArtistFollows(raw.artistFollows),
        history: sanitizeSongs(raw.history).slice(0, 200),
        stats: {
          artists: raw.stats?.artists && typeof raw.stats.artists === 'object' ? raw.stats.artists : {},
          songs: raw.stats?.songs && typeof raw.stats.songs === 'object' ? raw.stats.songs : {}
        },
        theme: storedTheme || get().theme,
        hydrated: true
      })
    },
    toggleLike: (song) => {
      const { likes } = get()
      const exists = likes.some((item) => item.id === song.id)
      set({ likes: exists ? likes.filter((item) => item.id !== song.id) : [song, ...likes].slice(0, 1000) })
      // 只有「加喜欢」才进行为日志，取消喜欢不当作负反馈
      noteLike(song, !exists)
    },
    toggleAlbumLike: (album) => {
      const state = get()
      const exists = state.albumLikes.some((item) => item.id === album.id)
      if (exists) {
        set({ albumLikes: state.albumLikes.filter((item) => item.id !== album.id) })
        state.showToast(`已取消收藏「${album.name}」`)
        return
      }
      const entry: LibraryAlbum = {
        id: album.id,
        name: album.name,
        cover: album.cover,
        artistName: album.artistName,
        songs: album.songs.slice(0, ALBUM_TRACK_MAX),
        createdAt: Date.now()
      }
      set({ albumLikes: [entry, ...state.albumLikes].slice(0, ALBUM_LIKE_MAX) })
      state.showToast(`已收藏专辑「${album.name}」`)
    },
    toggleArtistFollow: (artist) => {
      const state = get()
      const key = artist.id ? `id:${artist.id}` : `name:${artist.name.toLowerCase()}`
      const exists = state.artistFollows.some(
        (item) => (item.id ? `id:${item.id}` : `name:${item.name.toLowerCase()}`) === key
      )
      if (exists) {
        set({
          artistFollows: state.artistFollows.filter(
            (item) => (item.id ? `id:${item.id}` : `name:${item.name.toLowerCase()}`) !== key
          )
        })
        state.showToast(`已取消关注「${artist.name}」`)
        return
      }
      set({
        artistFollows: [
          { id: artist.id, name: artist.name, picUrl: artist.picUrl, createdAt: Date.now() },
          ...state.artistFollows
        ].slice(0, ARTIST_FOLLOW_MAX)
      })
      state.showToast(`已关注「${artist.name}」，推荐会向你倾斜`)
    },
    createPlaylist: (name) => {
      const trimmed = name.trim()
      if (!trimmed) return null
      const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const playlist: LocalPlaylist = { id, name: trimmed.slice(0, 40), createdAt: Date.now(), songs: [] }
      set({ playlists: [playlist, ...get().playlists] })
      return id
    },
    renamePlaylist: (id, name) => {
      const trimmed = name.trim()
      if (!trimmed) return
      set({
        playlists: get().playlists.map((item) => (item.id === id ? { ...item, name: trimmed.slice(0, 40) } : item))
      })
    },
    deletePlaylist: (id) => set({ playlists: get().playlists.filter((item) => item.id !== id) }),
    addToPlaylist: (id, songs) => {
      const target = get().playlists.find((item) => item.id === id)
      if (!target) return
      const ids = new Set(target.songs.map((song) => song.id))
      const added = songs.filter((song) => !ids.has(song.id))
      if (!added.length) {
        get().showToast('这些歌曲已经在歌单里了')
        return
      }
      set({
        playlists: get().playlists.map((item) =>
          item.id === id ? { ...item, songs: [...item.songs, ...added] } : item
        )
      })
      noteAddedToPlaylist(added)
      get().showToast(`已添加 ${added.length} 首到「${target.name}」`)
    },
    removeFromPlaylist: (id, songId) =>
      set({
        playlists: get().playlists.map((item) =>
          item.id === id ? { ...item, songs: item.songs.filter((song) => song.id !== songId) } : item
        )
      }),
    recordPlay: (song) => {
      const state = get()
      const history = [song, ...state.history.filter((item) => item.id !== song.id)].slice(0, 200)
      const artists = { ...state.stats.artists }
      for (const artist of song.artists) {
        if (!artist.name) continue
        const key = artist.name
        artists[key] = { name: key, count: (artists[key]?.count || 0) + 1 }
      }
      const songs = {
        ...state.stats.songs,
        [song.id]: {
          name: song.name,
          artist: song.artists.map((a) => a.name).join(' / '),
          count: (state.stats.songs[song.id]?.count || 0) + 1
        }
      }
      set({ history, stats: { artists, songs } })
    },

    queue: [],
    currentIndex: -1,
    loadToken: 0,
    isPlaying: false,
    isLoading: false,
    progress: 0,
    duration: 0,
    /** 当前实际播放的音频是试听片段时，记录其秒数；0 表示整曲 */
    trialSeconds: 0,
    playSource: null,
    volume: initialVolume,
    mode: (localStorage.getItem('bd-mode') as PlayMode) || 'order',
    radioActive: false,
    showQueue: false,
    showNowPlaying: false,
    showXmasTree: false,
    lyrics: [],
    lyricsRaw: '',
    lyricLoading: false,

    setQueue: (songs, index) => {
      if (!songs.length) return
      const safeIndex = Math.max(0, Math.min(index, songs.length - 1))
      set((state) => ({
        queue: songs,
        currentIndex: safeIndex,
        loadToken: state.loadToken + 1,
        progress: 0,
        duration: 0,
        lyrics: [],
        lyricsRaw: ''
      }))
    },
    setIndex: (index) => {
      const { queue } = get()
      if (index < 0 || index >= queue.length) return
      set((state) => ({
        currentIndex: index,
        loadToken: state.loadToken + 1,
        progress: 0,
        duration: 0,
        lyrics: [],
        lyricsRaw: ''
      }))
    },
    setPlaying: (value) => set({ isPlaying: value }),
    setLoading: (value) => set({ isLoading: value }),
    setProgress: (value) => set({ progress: value }),
    setDuration: (value) => set({ duration: value }),
    setTrialSeconds: (value) => set({ trialSeconds: value > 0 ? Math.round(value) : 0 }),
    setPlaySource: (value) => set({ playSource: value }),
    setVolume: (value) => {
      const clamped = Math.max(0, Math.min(1, value))
      localStorage.setItem('bd-volume', String(clamped))
      set({ volume: clamped })
    },
    cycleMode: () => {
      const order: PlayMode[] = ['order', 'shuffle', 'single']
      const next = order[(order.indexOf(get().mode) + 1) % order.length]
      localStorage.setItem('bd-mode', next)
      set({ mode: next })
      get().showToast(next === 'order' ? '顺序播放' : next === 'shuffle' ? '随机播放' : '单曲循环')
    },
    setMode: (mode) => {
      if (get().mode === mode) return
      localStorage.setItem('bd-mode', mode)
      set({ mode })
      get().showToast(mode === 'order' ? '顺序播放' : mode === 'shuffle' ? '随机播放' : '单曲循环')
    },
    setRadioActive: (value) => set({ radioActive: value }),
    addToQueue: (songs, playNext = false) => {
      const state = get()
      if (!songs.length) return
      if (!state.queue.length) {
        state.setQueue(songs, 0)
        state.setPlaying(true)
        return
      }
      const existing = new Set(state.queue.map((song) => song.id))
      const fresh = songs.filter((song) => !existing.has(song.id))
      if (!fresh.length) {
        state.showToast('歌曲已在播放队列中')
        return
      }
      if (playNext) {
        const insertAt = state.currentIndex + 1
        const queue = [...state.queue.slice(0, insertAt), ...fresh, ...state.queue.slice(insertAt)]
        set({ queue })
      } else {
        set({ queue: [...state.queue, ...fresh] })
      }
      state.showToast(playNext ? '已设为下一首播放' : `已添加 ${fresh.length} 首到播放队列`)
    },
    appendQueue: (songs) => {
      const state = get()
      const existing = new Set(state.queue.map((song) => song.id))
      const fresh = songs.filter((song) => !existing.has(song.id))
      if (fresh.length) set({ queue: [...state.queue, ...fresh] })
    },
    removeFromQueue: (index) => {
      const state = get()
      if (index < 0 || index >= state.queue.length) return
      const queue = state.queue.filter((_, i) => i !== index)
      if (!queue.length) {
        set({ queue: [], currentIndex: -1, isPlaying: false, progress: 0, duration: 0 })
        return
      }
      let currentIndex = state.currentIndex
      if (index < state.currentIndex) currentIndex -= 1
      else if (index === state.currentIndex) currentIndex = Math.min(index, queue.length - 1)
      set({ queue, currentIndex })
      if (index === state.currentIndex) {
        set((s) => ({ loadToken: s.loadToken + 1 }))
      }
    },
    clearQueue: () => set({ queue: [], currentIndex: -1, isPlaying: false, progress: 0, duration: 0, radioActive: false }),
    setShowQueue: (value) => set({ showQueue: value }),
    setShowNowPlaying: (value) => set({ showNowPlaying: value }),
    setShowXmasTree: (value) => set({ showXmasTree: value }),
    setLyrics: (lines, raw) => set({ lyrics: lines, lyricsRaw: raw }),
    setLyricLoading: (value) => set({ lyricLoading: value }),

    shortcuts: readShortcuts(),
    setShortcut: (id, combo) => {
      const state = get()
      const conflict = SHORTCUT_DEFS.find((def) => def.id !== id && state.shortcuts[def.id] === combo)
      if (conflict) {
        state.showToast(`该快捷键已被「${conflict.label}」占用`)
        return false
      }
      if (state.shortcuts[id] === combo) return true
      const shortcuts = { ...state.shortcuts, [id]: combo }
      persistShortcuts(shortcuts)
      set({ shortcuts })
      const def = SHORTCUT_DEFS.find((item) => item.id === id)
      state.showToast(`「${def?.label || '快捷键'}」已设为 ${comboLabel(combo)}`)
      return true
    },
    resetShortcuts: () => {
      const shortcuts = defaultShortcuts()
      persistShortcuts(shortcuts)
      set({ shortcuts })
      get().showToast('音乐快捷键已恢复默认')
    },

    shortcutConflicts: [],
    setShortcutStatus: (status) => set({ shortcutConflicts: status.conflicts }),

    toast: null,
    showToast: (text) => {
      const id = Date.now() + Math.random()
      set({ toast: { id, text } })
      setTimeout(() => {
        if (get().toast?.id === id) set({ toast: null })
      }, 2600)
    }
  }))
)

export function getCurrentSong(state: AppState): Song | null {
  return state.queue[state.currentIndex] || null
}

export function buildTasteProfile(state: AppState): TasteProfile {
  const scores = new Map<string, number>()
  const add = (name: string, score: number): void => {
    if (!name) return
    scores.set(name, (scores.get(name) || 0) + score)
  }
  for (const stat of Object.values(state.stats.artists)) add(stat.name, stat.count * 2)
  for (const song of state.likes) for (const artist of song.artists) add(artist.name, 8)
  for (const song of state.history.slice(0, 50)) for (const artist of song.artists) add(artist.name, 1.5)
  // 收藏专辑：按专辑内实际曲目的歌手计入（整张收藏 > 单曲喜欢之外的次要信号）
  const albumArtists = new Set<string>()
  for (const album of state.albumLikes) {
    const names = new Set<string>()
    for (const song of album.songs) for (const artist of song.artists) if (artist.name) names.add(artist.name)
    if (!names.size && album.artistName) {
      for (const part of album.artistName.split('/')) {
        const name = part.trim()
        if (name) names.add(name)
      }
    }
    for (const name of names) {
      albumArtists.add(name)
      add(name, 2.5)
    }
  }
  // 关注歌手：权重最低，只做整体倾斜
  for (const artist of state.artistFollows) add(artist.name, 4)

  const seeds = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name]) => name)

  const albumTrackIds = [
    ...new Set(state.albumLikes.flatMap((album) => album.songs.map((song) => song.id)))
  ].slice(0, 300)

  const excludeIds = [
    ...new Set([
      ...state.likes.map((song) => song.id),
      ...albumTrackIds,
      ...state.history.slice(0, 40).map((song) => song.id),
      ...state.queue.map((song) => song.id)
    ])
  ]

  return {
    seeds,
    excludeIds,
    likedIds: state.likes.map((song) => song.id),
    recentIds: state.history.slice(0, 40).map((song) => song.id),
    // 推荐 / 电台以当前播放曲目为出发点，同时整体排除当前队列避免自我重复
    currentId: state.queue[state.currentIndex]?.id,
    queueIds: state.queue.map((song) => song.id),
    currentIndex: state.currentIndex,
    albumTrackIds,
    albumArtists: [...albumArtists],
    followedArtists: state.artistFollows.map((artist) => artist.name)
  }
}
