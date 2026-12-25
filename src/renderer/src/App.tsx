import { Component, useEffect, useLayoutEffect, useRef, useState, type ErrorInfo, type ReactNode } from 'react'
import PlayerBar from './components/PlayerBar'
import QueueDrawer from './components/QueueDrawer'
import Sidebar from './components/Sidebar'
import Toast from './components/Toast'
import UpdatePrompt from './components/UpdatePrompt'
import TopBar from './components/TopBar'
import NowPlaying from './components/NowPlaying'
import LyricBridge from './components/LyricBridge'
import XmasTree from './components/XmasTree'
import { initPlayer, runMediaCommand } from './player'
import { openSharedSong } from './actions'
import { initThumbnailCover } from './thumbnail'
import { SHORTCUT_DEFS, isCapturingShortcut, matchCombo } from './shortcuts'
import { useAppStore, type PageName } from './store'
import HomePage from './pages/Home'
import ForYouPage from './pages/ForYou'
import RadioPage from './pages/Radio'
import DailyPage from './pages/Daily'
import SearchPage from './pages/Search'
import PlaylistPage from './pages/Playlist'
import ArtistPage from './pages/Artist'
import AlbumPage from './pages/Album'
import BilibiliPage from './pages/Bilibili'
import DouyinPage from './pages/Douyin'
import YoutubePage from './pages/Youtube'
import SettingsPage from './pages/Settings'
import { LikesPage, LocalPage, RecentPage } from './pages/Library'
import { BackgroundArt, PHOTO_BACKGROUNDS } from './backgrounds'
import logo from './assets/logo.png'

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('renderer error', error, info)
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="crash">
          <h1>页面出了点问题</h1>
          <p>{this.state.error.message}</p>
          <button className="primary-btn" onClick={() => this.setState({ error: null })}>
            重试
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

function PersistLibrary() {
  const hydrated = useAppStore((state) => state.hydrated)
  const likes = useAppStore((state) => state.likes)
  const playlists = useAppStore((state) => state.playlists)
  const albumLikes = useAppStore((state) => state.albumLikes)
  const artistFollows = useAppStore((state) => state.artistFollows)
  const history = useAppStore((state) => state.history)
  const stats = useAppStore((state) => state.stats)
  const theme = useAppStore((state) => state.theme)
  const username = useAppStore((state) => state.username)
  const avatar = useAppStore((state) => state.avatar)
  const showToast = useAppStore((state) => state.showToast)
  // 保存失败只提示一次，恢复成功后才允许再次提示，避免每次改动都弹
  const saveErrorNotified = useRef(false)

  useEffect(() => {
    if (!hydrated) return
    const timer = setTimeout(() => {
      void window.bdMusic
        .saveLibrary({ version: 1, likes, playlists, albumLikes, artistFollows, history, stats, theme, username, avatar })
        .then(
          () => {
            saveErrorNotified.current = false
          },
          () => {
            if (saveErrorNotified.current) return
            saveErrorNotified.current = true
            showToast('收藏和歌单保存失败，请检查磁盘空间或文件权限')
          }
        )
    }, 500)
    return () => clearTimeout(timer)
  }, [hydrated, likes, playlists, albumLikes, artistFollows, history, stats, theme, username, avatar, showToast])

  return null
}

function RouteView() {
  const route = useAppStore((state) => state.navStack[state.navIndex])
  switch (route.page) {
    case 'home':
      return <HomePage />
    case 'foryou':
      return <ForYouPage />
    case 'radio':
      return <RadioPage />
    case 'daily':
      return <DailyPage />
    case 'search':
      return <SearchPage />
    case 'playlist':
      return <PlaylistPage />
    case 'artist':
      return <ArtistPage />
    case 'album':
      return <AlbumPage />
    case 'likes':
      return <LikesPage />
    case 'recent':
      return <RecentPage />
    case 'local':
      return <LocalPage />
    case 'settings':
      return <SettingsPage />
    case 'bilibili':
    case 'douyin':
    case 'youtube':
      // 内嵌站点常驻在 WebviewStack 里，这里不渲染，避免切换时卸载重建
      return null
    default:
      return <HomePage />
  }
}

type WebviewKey = 'bilibili' | 'douyin' | 'youtube'

const WEBVIEW_PAGES: Array<{ key: WebviewKey; render: (active: boolean) => ReactNode }> = [
  { key: 'bilibili', render: (active) => <BilibiliPage active={active} /> },
  { key: 'douyin', render: (active) => <DouyinPage active={active} /> },
  { key: 'youtube', render: (active) => <YoutubePage active={active} /> }
]

function webviewKeyOf(page: PageName): WebviewKey | null {
  return page === 'bilibili' || page === 'douyin' || page === 'youtube' ? page : null
}

/** 三个内嵌站点常驻：切走只隐藏不卸载，切回时地址、滚动位置和播放进度都还在 */
function WebviewStack({ active }: { active: WebviewKey | null }) {
  // 首次进入某个站点才挂载它的 webview，之后一直留着，避免启动时三份页面一起加载
  const [visited, setVisited] = useState<WebviewKey[]>([])
  useEffect(() => {
    if (!active) return
    setVisited((prev) => (prev.includes(active) ? prev : [...prev, active]))
  }, [active])

  return (
    <div className={active ? 'webview-stack is-active' : 'webview-stack'}>
      {WEBVIEW_PAGES.filter((page) => visited.includes(page.key)).map((page) => (
        <div key={page.key} className={page.key === active ? 'webview-slot is-active' : 'webview-slot'}>
          {page.render(page.key === active)}
        </div>
      ))}
    </div>
  )
}

export default function App() {
  const hydrated = useAppStore((state) => state.hydrated)
  const hydrate = useAppStore((state) => state.hydrateLibrary)
  const route = useAppStore((state) => state.navStack[state.navIndex])
  const navIndex = useAppStore((state) => state.navIndex)
  const theme = useAppStore((state) => state.theme)
  const background = useAppStore((state) => state.background)
  const customBackground = useAppStore((state) => state.customBackground)
  const setCustomBackground = useAppStore((state) => state.setCustomBackground)
  const photoPosition = useAppStore((state) => state.photoPosition)
  const shortcuts = useAppStore((state) => state.shortcuts)
  const setShortcutStatus = useAppStore((state) => state.setShortcutStatus)
  const isPlaying = useAppStore((state) => state.isPlaying)
  // 当前歌曲变化时把专辑与歌名一起交给主进程，用于任务栏悬停提示
  const currentSong = useAppStore((state) => state.queue[state.currentIndex])
  const photoBg = PHOTO_BACKGROUNDS[background]
  const contentRef = useRef<HTMLElement>(null)
  const webviewKey = webviewKeyOf(route.page)

  useEffect(() => {
    initPlayer()
    if (typeof window.bdMusic?.getLibrary === 'function') {
      void window.bdMusic
        .getLibrary()
        .then((data) => hydrate(data))
        .catch(() => hydrate(null))
    } else {
      hydrate(null)
    }
  }, [hydrate])

  // 自定义背景图存在主进程的 userData 里，启动时读回可用地址
  useEffect(() => {
    if (typeof window.bdMusic?.getCustomBackground !== 'function') return
    void window.bdMusic
      .getCustomBackground()
      .then((dataUrl) => {
        if (dataUrl) setCustomBackground(dataUrl)
      })
      .catch(() => undefined)
  }, [setCustomBackground])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // 设置页正在录制快捷键时，不触发任何播放操作
      if (isCapturingShortcut()) return
      const target = event.target as HTMLElement | null
      const editing =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (editing) return
      const matched = SHORTCUT_DEFS.find((def) => matchCombo(event, shortcuts[def.id]))
      if (matched) {
        event.preventDefault()
        // 音量键支持按住连续调节，其余快捷键只在首次按下时触发
        if (event.repeat && matched.id !== 'volumeUp' && matched.id !== 'volumeDown') return
        runMediaCommand(matched.id)
      }
      if (event.code === 'ArrowLeft' && event.altKey) {
        event.preventDefault()
        useAppStore.getState().back()
      }
      if (event.code === 'ArrowRight' && event.altKey) {
        event.preventDefault()
        useAppStore.getState().forward()
      }
      if (event.code === 'Escape') {
        const state = useAppStore.getState()
        if (state.showQueue) {
          state.setShowQueue(false)
        } else if (state.showNowPlaying) {
          state.setShowNowPlaying(false)
        }
      }
      if (event.code === 'KeyF' && event.ctrlKey) {
        event.preventDefault()
        document.querySelector<HTMLInputElement>('.searchbox input')?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [shortcuts])

  // 快捷键同步到主进程：带修饰键的组合注册为系统级热键，不带修饰键的只留在窗口内
  useEffect(() => {
    if (typeof window.bdMusic?.syncShortcuts !== 'function') return
    void window.bdMusic
      .syncShortcuts(shortcuts)
      .then((status) => setShortcutStatus(status))
      .catch(() => undefined)
  }, [shortcuts, setShortcutStatus])

  // 系统级热键与托盘菜单发来的命令，和窗口内快捷键走同一段播放逻辑
  useEffect(() => {
    if (typeof window.bdMusic?.onMediaCommand !== 'function') return
    return window.bdMusic.onMediaCommand((command) => runMediaCommand(command))
  }, [])

  // 分享链接：主进程通过 bdmusic:// 唤起后暂存目标，这里取走并播放
  useEffect(() => {
    if (typeof window.bdMusic?.takeShareTarget !== 'function') return
    const consume = (): void => {
      void window.bdMusic
        .takeShareTarget()
        .then((target) => {
          if (target) void openSharedSong(target)
        })
        .catch(() => undefined)
    }
    const off = window.bdMusic.onShareAvailable(consume)
    // 冷启动时链接可能比监听先到，挂好监听后再主动取一次
    consume()
    return off
  }, [])

  // 播放状态与当前歌曲回报给主进程：托盘菜单文案、任务栏图标和窗口标题都跟着变
  useEffect(() => {
    if (typeof window.bdMusic?.setPlaybackState !== 'function') return
    window.bdMusic.setPlaybackState(
      isPlaying,
      currentSong ? { name: currentSong.name, album: currentSong.album?.name } : null
    )
  }, [isPlaying, currentSong])

  // 任务栏缩略图只裁剪当前歌曲封面：位置、尺寸、主题变化时持续同步
  useEffect(() => initThumbnailCover(), [])

  // 输入焦点回报给主进程：焦点在输入框里时系统级热键自动让路，不打断打字
  useEffect(() => {
    if (typeof window.bdMusic?.setEditableFocus !== 'function') return
    const update = (): void => {
      const element = document.activeElement as HTMLElement | null
      window.bdMusic.setEditableFocus(
        Boolean(
          element &&
            (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.isContentEditable)
        )
      )
    }
    update()
    document.addEventListener('focusin', update)
    document.addEventListener('focusout', update)
    return () => {
      document.removeEventListener('focusin', update)
      document.removeEventListener('focusout', update)
    }
  }, [])

  // 桌宠打字联动：输入法组字时 Chromium 不会把 keyDown 派发到页面，主进程的
  // before-input-event 也就收不到（只剩 keyUp），所以这里把页面上真正按下的键
  // 再补一路给桌宠；非组字的普通按键由主进程那条链路负责，这里按字符去重
  useEffect(() => {
    if (typeof window.bdMusic?.sendPetKey !== 'function') return
    const send = (char: string): void => {
      if (char) window.bdMusic.sendPetKey(char)
    }
    // 组字期间 e.key 是 "Process"，只有 e.code 还留着物理键位（KeyN / Digit1）
    const keyFromCode = (code: string): string => {
      const letter = /^Key([A-Z])$/.exec(code)
      if (letter) return letter[1].toLowerCase()
      const digit = /^Digit(\d)$/.exec(code)
      return digit ? digit[1] : ''
    }
    let composed = ''
    let codeWorked = false
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.altKey || event.metaKey) return
      if (event.isComposing || event.keyCode === 229) {
        const fromCode = keyFromCode(event.code)
        if (fromCode) codeWorked = true
        send(fromCode)
        return
      }
      if (event.key.length !== 1) return
      send(event.key)
    }
    // 拿不到物理键位时的兜底：按组字串里新增的字符补发，只认字母数字，
    // 跳过输入法自己插入的音节分隔符之类的标点
    const onCompositionUpdate = (event: CompositionEvent): void => {
      const data = event.data ?? ''
      if (!data) {
        composed = ''
        return
      }
      if (!data.startsWith(composed)) {
        composed = data
        return
      }
      const added = data.slice(composed.length)
      composed = data
      if (codeWorked) return
      for (const char of added) {
        if (/^[0-9a-zA-Z]$/.test(char)) send(char)
      }
    }
    const onCompositionEnd = (): void => {
      composed = ''
      codeWorked = false
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('compositionupdate', onCompositionUpdate, true)
    window.addEventListener('compositionend', onCompositionEnd, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('compositionupdate', onCompositionUpdate, true)
      window.removeEventListener('compositionend', onCompositionEnd, true)
    }
  }, [])

  // 切页时在绘制前回到顶部：常驻的内嵌页是绝对定位层，滚动残留会让它错位一帧
  useLayoutEffect(() => {
    contentRef.current?.scrollTo({ top: 0 })
  }, [route.page, route.id, route.keyword, navIndex])

  // 切换主题时回到顶部，避免两套版式高度不同造成“停在中段”的错位感
  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 })
  }, [theme])

  if (!hydrated) {
    return (
      <div className="splash">
        <span className="splash-logo">
          <img src={logo} alt="BD Music" />
        </span>
        <p className="splash-tagline">Powered By 奶娃</p>
        <h1>BD Music</h1>
        <p>正在加载你的音乐世界…</p>
      </div>
    )
  }

  return (
    <ErrorBoundary>
      <div className="app-shell">
        <div className="app-bg" data-bg={background} aria-hidden="true">
          {background === 'custom' ? (
            customBackground ? (
              <div className="app-bg-photo" style={{ backgroundImage: `url("${customBackground}")` }} />
            ) : null
          ) : photoBg ? (
            <div className="app-bg-art" key={background}>
              <img className="app-bg-ambient" src={photoBg.src} alt="" draggable={false} />
              <div className={`app-bg-subject-wrap is-${photoPosition}`}>
                <div className="app-bg-subject-stack" style={{ width: `${Math.round(photoBg.width * 1.5)}px` }}>
                  <span
                    className="app-bg-halo"
                    style={{ background: `radial-gradient(closest-side, ${photoBg.edge}, transparent 72%)` }}
                  />
                  <img className="app-bg-subject" src={photoBg.src} alt="" draggable={false} />
                </div>
              </div>
            </div>
          ) : (
            <div className="app-bg-art" key={background}>
              <BackgroundArt id={background} />
            </div>
          )}
          <div className="app-bg-scrim" />
        </div>
        <Sidebar />
        <TopBar />
        <main className="content" ref={contentRef}>
          <div className="content-glow" />
          {webviewKey ? null : (
            <div
              className="route-view"
              key={`${route.page}-${route.id || ''}-${route.keyword || ''}`}
            >
              <RouteView />
            </div>
          )}
          <WebviewStack active={webviewKey} />
        </main>
        <PlayerBar />
        <NowPlaying />
        <QueueDrawer />
        <Toast />
        <UpdatePrompt />
        <XmasTree />
        <PersistLibrary />
        <LyricBridge />
      </div>
    </ErrorBoundary>
  )
}
