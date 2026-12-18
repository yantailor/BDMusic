import {
  Clock3,
  Compass,
  Download,
  Heart,
  Home,
  ListMusic,
  Monitor,
  Music2,
  Pencil,
  Plus,
  Radio as RadioIcon,
  Search,
  Sparkles,
  Disc3,
  PlayCircle,
  Settings as SettingsIcon,
  Youtube
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { DEFAULT_USERNAME, USERNAME_MAX, useAppStore } from '../store'
import { cn } from '../utils'
import Cover from './Cover'
import { CreatePlaylistDialog } from './Dialogs'
import logo from '../assets/logo.png'

/** 侧栏底部的昵称：点击就地编辑，回车保存、Esc 取消 */
function InlineUserName({
  value,
  variant,
  onSave
}: {
  value: string
  variant: 'bar' | 'rail'
  onSave: (name: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const activeRef = useRef(false)

  useEffect(() => {
    if (!editing) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [editing])

  const start = (): void => {
    activeRef.current = true
    setDraft(value)
    setEditing(true)
  }

  const finish = (save: boolean): void => {
    if (!activeRef.current) return
    activeRef.current = false
    setEditing(false)
    if (save) onSave(draft)
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        className="user-name-input"
        value={draft}
        maxLength={USERNAME_MAX}
        placeholder={DEFAULT_USERNAME}
        spellCheck={false}
        aria-label="昵称"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            finish(true)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            finish(false)
          }
        }}
      />
    )
  }

  return (
    <button
      type="button"
      className={variant === 'rail' ? 'rail-user' : 'user-name'}
      onClick={start}
      title="点击修改昵称"
    >
      <span>{value || DEFAULT_USERNAME}</span>
      <Pencil size={variant === 'rail' ? 9 : 11} />
    </button>
  )
}

export default function Sidebar() {
  const navStack = useAppStore((state) => state.navStack)
  const navIndex = useAppStore((state) => state.navIndex)
  const navigate = useAppStore((state) => state.navigate)
  const likes = useAppStore((state) => state.likes)
  const history = useAppStore((state) => state.history)
  const queue = useAppStore((state) => state.queue)
  const playlists = useAppStore((state) => state.playlists)
  const setShowQueue = useAppStore((state) => state.setShowQueue)
  const theme = useAppStore((state) => state.theme)
  const username = useAppStore((state) => state.username)
  const setUsername = useAppStore((state) => state.setUsername)
  const [creating, setCreating] = useState(false)

  const route = navStack[navIndex]
  const isActive = (page: string): boolean => route.page === page

  const myMusic = [
    { key: 'likes', label: '喜欢', icon: Heart, count: likes.length, page: 'likes' as const },
    { key: 'recent', label: '最近播放', icon: Clock3, count: history.length, page: 'recent' as const },
    { key: 'local', label: '本地和下载', icon: Download, count: 0, page: 'local' as const }
  ]

  // 拟物主题：Apple Music 式极窄图标导航（不放自建歌单树）
  const railItems = [
    { key: 'search', label: '搜索', icon: Search, page: 'search' as const },
    { key: 'home', label: '主页', icon: Home, page: 'home' as const },
    { key: 'daily', label: '新发现', icon: Compass, page: 'daily' as const },
    { key: 'radio', label: '广播', icon: RadioIcon, page: 'radio' as const },
    { key: 'likes', label: '资料库', icon: Heart, page: 'likes' as const },
    { key: 'video', label: '视频', icon: PlayCircle, page: 'bilibili' as const },
    { key: 'douyin', label: '抖音', icon: Music2, page: 'douyin' as const },
    { key: 'youtube', label: 'YouTube', icon: Youtube, page: 'youtube' as const },
    { key: 'settings', label: '设置', icon: SettingsIcon, page: 'settings' as const }
  ]

  if (theme === 'skeuo') {
    return (
      <aside className="sidebar sidebar-rail">
        <div className="rail-brand" title="BD Music">
          <span className="rail-logo">
            <img src={logo} alt="" />
          </span>
          <span className="rail-word">music</span>
        </div>
        <nav className="rail-nav">
          {railItems.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.key}
                className={cn('rail-item', isActive(item.page) && 'is-active')}
                onClick={() => navigate({ page: item.page })}
              >
                <Icon size={15} />
                <span>{item.label}</span>
              </button>
            )
          })}
        </nav>
        <div className="rail-foot">
          <InlineUserName value={username} variant="rail" onSave={setUsername} />
          <span className="online-dot" title="服务正常" />
        </div>
      </aside>
    )
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <span className="brand-logo">
          <img src={logo} alt="BD Music" />
        </span>
        <div className="brand-text">
          <strong>BD Music</strong>
          <small>听见好心情</small>
        </div>
      </div>

      <div className="sidebar-scroll">
        <div className="nav-card">
          <div className="nav-card-glow" />
          <button
            className={cn('nav-square', isActive('home') && 'is-active')}
            onClick={() => navigate({ page: 'home' })}
            aria-label="首页"
          >
            <Home size={19} />
          </button>
          <button
            className={cn('nav-square', isActive('search') && 'is-active')}
            onClick={() => navigate({ page: 'search' })}
            aria-label="发现音乐"
          >
            <Sparkles size={18} />
          </button>
        </div>

        <nav className="nav-list">
          <button className={cn('nav-item', isActive('home') && 'is-active')} onClick={() => navigate({ page: 'home' })}>
            <Home size={18} />
            <span>首页</span>
          </button>
          <button
            className={cn('nav-item', isActive('foryou') && 'is-active')}
            onClick={() => navigate({ page: 'foryou' })}
          >
            <Sparkles size={18} />
            <span>猜你喜欢</span>
          </button>
          <button
            className={cn('nav-item', isActive('radio') && 'is-active')}
            onClick={() => navigate({ page: 'radio' })}
          >
            <RadioIcon size={18} />
            <span>私人电台</span>
          </button>
          <button className={cn('nav-item', isActive('daily') && 'is-active')} onClick={() => navigate({ page: 'daily' })}>
            <Disc3 size={18} />
            <span>每日推荐</span>
          </button>
        </nav>

        <div className="nav-section-label">看视频</div>
        <nav className="nav-list">
          <button
            className={cn('nav-item', isActive('bilibili') && 'is-active')}
            onClick={() => navigate({ page: 'bilibili' })}
          >
            <PlayCircle size={18} color="#00A1D6" />
            <span>B 站</span>
          </button>
          <button
            className={cn('nav-item', isActive('douyin') && 'is-active')}
            onClick={() => navigate({ page: 'douyin' })}
          >
            <Music2 size={18} color="#FE2C55" />
            <span>抖音</span>
          </button>
          <button
            className={cn('nav-item', isActive('youtube') && 'is-active')}
            onClick={() => navigate({ page: 'youtube' })}
          >
            <Youtube size={18} color="#FF0000" />
            <span>YouTube</span>
          </button>
        </nav>

        <div className="nav-section-label">我的音乐</div>
        <nav className="nav-list">
          {myMusic.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.key}
                className={cn('nav-item', isActive(item.page) && 'is-active')}
                onClick={() => navigate({ page: item.page })}
              >
                <Icon size={18} />
                <span>{item.label}</span>
                {item.count > 0 && <em>{item.count > 999 ? '999+' : item.count}</em>}
              </button>
            )
          })}
          <button className="nav-item" onClick={() => setShowQueue(true)}>
            <ListMusic size={18} />
            <span>试听列表</span>
            {queue.length > 0 && <em>{queue.length}</em>}
          </button>
        </nav>

        <div className="playlist-head">
          <span>自建歌单</span>
          <button className="icon-btn small" onClick={() => setCreating(true)} aria-label="新建歌单">
            <Plus size={16} />
          </button>
        </div>

        <div className="playlist-list">
          {playlists.length === 0 && (
            <button className="playlist-empty" onClick={() => setCreating(true)}>
              <Plus size={14} />
              创建你的第一个歌单
            </button>
          )}
          {playlists.map((playlist) => (
            <button
              key={playlist.id}
              className={cn('playlist-item', route.page === 'playlist' && route.id === playlist.id && 'is-active')}
              onClick={() => navigate({ page: 'playlist', id: playlist.id, title: playlist.name })}
            >
              <Cover
                src={playlist.songs[0]?.picUrl || playlist.songs[0]?.album?.picUrl}
                alt={playlist.name}
                seed={playlist.id}
                className="playlist-cover"
                iconSize={14}
              />
              <span className="playlist-name">{playlist.name}</span>
              <small>{playlist.songs.length}</small>
            </button>
          ))}
        </div>
      </div>

      <div className="sidebar-user">
        <span className="user-avatar">
          <Music2 size={16} />
        </span>
        <div className="user-meta">
          <InlineUserName value={username} variant="bar" onSave={setUsername} />
          <small>多源音源 · 自动缓存</small>
        </div>
        <button
          className={cn('icon-btn', route.page === 'settings' && 'is-on')}
          onClick={() => navigate({ page: 'settings' })}
          aria-label="设置"
          title="设置"
        >
          <SettingsIcon size={16} />
        </button>
        <span className="online-dot" title="服务正常" />
      </div>

      {creating && <CreatePlaylistDialog onClose={() => setCreating(false)} />}
    </aside>
  )
}
