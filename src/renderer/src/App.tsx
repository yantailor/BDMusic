import { Component, useEffect, useRef, type ErrorInfo, type ReactNode } from 'react'
import PlayerBar from './components/PlayerBar'
import QueueDrawer from './components/QueueDrawer'
import Sidebar from './components/Sidebar'
import Toast from './components/Toast'
import TopBar from './components/TopBar'
import NowPlaying from './components/NowPlaying'
import { initPlayer, togglePlay } from './player'
import { useAppStore } from './store'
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
  const history = useAppStore((state) => state.history)
  const stats = useAppStore((state) => state.stats)
  const theme = useAppStore((state) => state.theme)
  const username = useAppStore((state) => state.username)

  useEffect(() => {
    if (!hydrated) return
    const timer = setTimeout(() => {
      void window.bdMusic
        .saveLibrary({ version: 1, likes, playlists, history, stats, theme, username })
        .catch(() => undefined)
    }, 500)
    return () => clearTimeout(timer)
  }, [hydrated, likes, playlists, history, stats, theme, username])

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
      return <BilibiliPage />
    case 'douyin':
      return <DouyinPage />
    case 'youtube':
      return <YoutubePage />
    default:
      return <HomePage />
  }
}

export default function App() {
  const hydrated = useAppStore((state) => state.hydrated)
  const hydrate = useAppStore((state) => state.hydrateLibrary)
  const route = useAppStore((state) => state.navStack[state.navIndex])
  const navIndex = useAppStore((state) => state.navIndex)
  const theme = useAppStore((state) => state.theme)
  const contentRef = useRef<HTMLElement>(null)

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

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      const editing =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (editing) return
      if (event.code === 'Space') {
        event.preventDefault()
        togglePlay()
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
  }, [])

  useEffect(() => {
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
        <Sidebar />
        <TopBar />
        <main className="content" ref={contentRef}>
          <div className="content-glow" />
          <div
            className="route-view"
            key={`${route.page}-${route.id || ''}-${route.keyword || ''}`}
          >
            <RouteView />
          </div>
        </main>
        <PlayerBar />
        <NowPlaying />
        <QueueDrawer />
        <Toast />
        <PersistLibrary />
      </div>
    </ErrorBoundary>
  )
}
