import {
  Clock3,
  Compass,
  Download,
  Heart,
  Home,
  ImagePlus,
  ListMusic,
  Monitor,
  Music2,
  Pencil,
  Plus,
  Radio as RadioIcon,
  RotateCcw,
  Search,
  Sparkles,
  Disc3,
  Settings as SettingsIcon,
  Tv,
  UserRound,
  X,
  Youtube
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { createPortal } from 'react-dom'
import { DEFAULT_USERNAME, USERNAME_MAX, useAppStore } from '../store'
import { cn } from '../utils'
import Cover from './Cover'
import { CreatePlaylistDialog } from './Dialogs'
import logo from '../assets/logo.png'

/** 头像最终输出尺寸（像素） */
const AVATAR_SIZE = 256
/** 裁剪预览区的边长（像素） */
const CROP_VIEW = 240

interface AvatarCropDialogProps {
  src: string
  onCancel: () => void
  onDone: (dataUrl: string) => void
}

/** 圆形裁剪：拖动图片选位置、拉滑块缩放，确定后输出圆形 PNG（圆外透明） */
function AvatarCropDialog({ src, onCancel, onDone }: AvatarCropDialogProps) {
  const imgRef = useRef<HTMLImageElement>(null)
  const dragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null)
  const [natural, setNatural] = useState({ w: 0, h: 0 })
  const [zoom, setZoom] = useState(1)
  const [pos, setPos] = useState({ x: 0, y: 0 })

  // 覆盖预览区的基准缩放：保证图片始终填满圆形
  const baseScale = natural.w && natural.h ? Math.max(CROP_VIEW / natural.w, CROP_VIEW / natural.h) : 1
  const scale = baseScale * zoom
  const width = natural.w * scale
  const height = natural.h * scale

  const clampPos = (x: number, y: number, nextScale = scale): { x: number; y: number } => {
    const w = natural.w * nextScale
    const h = natural.h * nextScale
    return { x: Math.min(0, Math.max(CROP_VIEW - w, x)), y: Math.min(0, Math.max(CROP_VIEW - h, y)) }
  }

  // 图片加载完先居中
  useEffect(() => {
    if (!natural.w || !natural.h) return
    const base = Math.max(CROP_VIEW / natural.w, CROP_VIEW / natural.h)
    setZoom(1)
    setPos({
      x: (CROP_VIEW - natural.w * base) / 2,
      y: (CROP_VIEW - natural.h * base) / 2
    })
  }, [natural])

  const applyZoom = (next: number): void => {
    const nextScale = baseScale * next
    // 以预览框中心为锚点缩放，避免缩放时画面往一角跑
    const anchorX = (CROP_VIEW / 2 - pos.x) / scale
    const anchorY = (CROP_VIEW / 2 - pos.y) / scale
    setPos(clampPos(CROP_VIEW / 2 - anchorX * nextScale, CROP_VIEW / 2 - anchorY * nextScale, nextScale))
    setZoom(next)
  }

  const confirm = (): void => {
    const image = imgRef.current
    if (!image || !natural.w) return
    const canvas = document.createElement('canvas')
    canvas.width = AVATAR_SIZE
    canvas.height = AVATAR_SIZE
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const ratio = AVATAR_SIZE / CROP_VIEW
    ctx.beginPath()
    ctx.arc(AVATAR_SIZE / 2, AVATAR_SIZE / 2, AVATAR_SIZE / 2, 0, Math.PI * 2)
    ctx.closePath()
    ctx.clip()
    ctx.drawImage(image, pos.x * ratio, pos.y * ratio, width * ratio, height * ratio)
    onDone(canvas.toDataURL('image/png'))
  }

  return (
    <div className="modal-backdrop" onMouseDown={onCancel}>
      <div className="modal avatar-modal" style={{ width: 320 }} onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <h3>调整头像</h3>
          <button className="icon-btn" onClick={onCancel} aria-label="关闭">
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">
          <div
            className="avatar-stage"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId)
              dragRef.current = { x: event.clientX, y: event.clientY, px: pos.x, py: pos.y }
            }}
            onPointerMove={(event) => {
              if (!dragRef.current) return
              setPos(
                clampPos(dragRef.current.px + event.clientX - dragRef.current.x, dragRef.current.py + event.clientY - dragRef.current.y)
              )
            }}
            onPointerUp={() => {
              dragRef.current = null
            }}
            onPointerCancel={() => {
              dragRef.current = null
            }}
          >
            <img
              ref={imgRef}
              src={src}
              alt="头像预览"
              draggable={false}
              style={
                natural.w
                  ? { width, height, transform: `translate(${pos.x}px, ${pos.y}px)` }
                  : { opacity: 0 }
              }
              onLoad={(event) =>
                setNatural({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })
              }
            />
            <span className="avatar-mask" />
          </div>
          <label className="avatar-zoom">
            <span>缩放</span>
            <input
              type="range"
              min="1"
              max="3"
              step="0.01"
              value={zoom}
              onChange={(event) => applyZoom(Number(event.target.value))}
            />
          </label>
          <div className="create-actions">
            <button className="ghost-btn" onClick={onCancel}>
              取消
            </button>
            <button className="primary-btn" onClick={confirm} disabled={!natural.w}>
              确定
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** 读成 data URL：CSP 只放行了 data:，不能用 blob: 预览 */
function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('read failed'))
    reader.onload = () => resolve(String(reader.result))
    reader.readAsDataURL(file)
  })
}

/** 侧栏头像：点击弹出菜单，可上传本地图片或恢复默认 */
function UserAvatar() {
  const avatar = useAppStore((state) => state.avatar)
  const setAvatar = useAppStore((state) => state.setAvatar)
  const showToast = useAppStore((state) => state.showToast)
  const [open, setOpen] = useState(false)
  // 选好图片后先进入圆形裁剪，确认了才写入头像
  const [cropSrc, setCropSrc] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const pickFile = (): void => {
    setOpen(false)
    fileRef.current?.click()
  }

  const closeCrop = (): void => {
    setCropSrc('')
  }

  const onFileChange = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    // 清空 value，保证下次选同一张图也能触发 change
    event.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) {
      showToast('请选择图片文件')
      return
    }
    try {
      setCropSrc(await readAsDataUrl(file))
    } catch {
      showToast('这张图片读不出来，换一张试试')
    }
  }

  return (
    <div className="avatar-slot" ref={rootRef}>
      <button
        type="button"
        className="user-avatar"
        onClick={() => setOpen((value) => !value)}
        title="更换头像"
        aria-label="更换头像"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {avatar ? <img src={avatar} alt="头像" /> : <Music2 size={16} />}
      </button>
      {open && (
        <div className="avatar-menu" role="menu">
          <button type="button" role="menuitem" className="avatar-menu-item" onClick={pickFile}>
            <ImagePlus size={15} />
            <span>选择图片…</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="avatar-menu-item"
            disabled={!avatar}
            onClick={() => {
              setOpen(false)
              setAvatar('')
            }}
          >
            <RotateCcw size={15} />
            <span>恢复默认头像</span>
          </button>
        </div>
      )}
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={onFileChange} />
      {cropSrc &&
        createPortal(
          <AvatarCropDialog
            src={cropSrc}
            onCancel={closeCrop}
            onDone={(dataUrl) => {
              setAvatar(dataUrl)
              closeCrop()
            }}
          />,
          document.body
        )}
    </div>
  )
}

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
  const albumLikes = useAppStore((state) => state.albumLikes)
  const artistFollows = useAppStore((state) => state.artistFollows)
  const history = useAppStore((state) => state.history)
  const queue = useAppStore((state) => state.queue)
  const playlists = useAppStore((state) => state.playlists)
  const setShowQueue = useAppStore((state) => state.setShowQueue)
  const theme = useAppStore((state) => state.theme)
  const username = useAppStore((state) => state.username)
  const setUsername = useAppStore((state) => state.setUsername)
  const setShowXmasTree = useAppStore((state) => state.setShowXmasTree)
  const [creating, setCreating] = useState(false)

  const route = navStack[navIndex]
  const isActive = (page: string): boolean => route.page === page

  // 「本地和下载」的数量来自真实的音频缓存目录，而不是写死的 0
  const [cachedAudioCount, setCachedAudioCount] = useState(0)
  useEffect(() => {
    let cancelled = false
    void window.bdMusic
      .getCacheInfo()
      .then((info) => {
        if (!cancelled) setCachedAudioCount(info.kinds.find((item) => item.kind === 'audio')?.count || 0)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [route.page])

  const myMusic = [
    { key: 'likes', label: '喜欢', icon: Heart, count: likes.length, page: 'likes' as const },
    { key: 'recent', label: '最近播放', icon: Clock3, count: history.length, page: 'recent' as const },
    { key: 'local', label: '本地和下载', icon: Download, count: cachedAudioCount, page: 'local' as const }
  ]

  // 拟物（BD Music 浅色）侧栏：分组导航 + 资料库分类 + 自建歌单
  const appleNav = [
    { key: 'home', label: '主页', icon: Home, page: 'home' as const },
    { key: 'daily', label: '新发现', icon: Compass, page: 'daily' as const },
    { key: 'radio', label: '广播', icon: RadioIcon, page: 'radio' as const }
  ]
  const appleLibrary = [
    { key: 'recent', label: '最近添加', icon: Clock3, page: 'recent' as const },
    { key: 'artists', label: '艺人', icon: UserRound, page: 'likes' as const, tab: 'artists' },
    { key: 'albums', label: '专辑', icon: Disc3, page: 'likes' as const, tab: 'albums' },
    { key: 'songs', label: '歌曲', icon: Music2, page: 'likes' as const, tab: 'songs' },
    { key: 'local', label: '本地和下载', icon: Download, page: 'local' as const },
    { key: 'foryou', label: '专属推荐', icon: Sparkles, page: 'foryou' as const }
  ]
  const videoEntries = [
    { key: 'bilibili', label: 'B 站', icon: Tv, color: '#00A1D6', page: 'bilibili' as const },
    { key: 'douyin', label: '抖音', icon: Music2, color: '#FE2C55', page: 'douyin' as const },
    { key: 'youtube', label: 'YouTube', icon: Youtube, color: '#FF0000', page: 'youtube' as const }
  ]
  const navActive = (item: { page: string; tab?: string }): boolean =>
    route.page === item.page && (item.tab ? (route.tab || 'songs') === item.tab : !item.tab)

  if (theme === 'skeuo') {
    return (
      <aside className="sidebar sidebar-apple">
        <button
          type="button"
          className="sidebar-brand apple-brand brand-mark"
          onClick={() => setShowXmasTree(true)}
          title="小彩蛋：点开圣诞树"
          aria-label="打开彩蛋：圣诞树"
        >
          <span className="brand-logo">
            <img src={logo} alt="BD Music" />
          </span>
          <div className="brand-text">
            <strong>BD Music</strong>
            <small>Powered By 奶娃</small>
          </div>
          <span className="brand-egg" aria-hidden="true">
            ✦
          </span>
        </button>

        <div className="sidebar-scroll apple-scroll">
          <div className="apple-group-label">BD Music</div>
          <nav className="apple-nav">
            {appleNav.map((item) => {
              const Icon = item.icon
              return (
                <button
                  key={item.key}
                  className={cn('apple-nav-item', navActive(item) && 'is-active')}
                  onClick={() => navigate({ page: item.page })}
                >
                  <Icon size={15} />
                  <span>{item.label}</span>
                </button>
              )
            })}
          </nav>

          <div className="apple-group-label">资料库</div>
          <nav className="apple-nav">
            {appleLibrary.map((item) => {
              const Icon = item.icon
              return (
                <button
                  key={item.key}
                  className={cn('apple-nav-item', navActive(item) && 'is-active')}
                  onClick={() => navigate({ page: item.page, tab: item.tab })}
                >
                  <Icon size={15} />
                  <span>{item.label}</span>
                  {item.key === 'songs' && likes.length > 0 && <em>{likes.length > 999 ? '999+' : likes.length}</em>}
                  {item.key === 'albums' && albumLikes.length > 0 && <em>{albumLikes.length}</em>}
                  {item.key === 'artists' && artistFollows.length > 0 && <em>{artistFollows.length}</em>}
                </button>
              )
            })}
          </nav>

          <div className="apple-group-row">
            <span className="apple-group-label">播放列表</span>
            <button className="apple-add" onClick={() => setCreating(true)} aria-label="新建歌单">
              <Plus size={13} />
            </button>
          </div>
          <nav className="apple-nav apple-playlists">
            {playlists.length === 0 && (
              <button className="apple-playlist-empty" onClick={() => setCreating(true)}>
                <Plus size={12} />
                新建播放列表
              </button>
            )}
            {playlists.map((playlist) => (
              <button
                key={playlist.id}
                className={cn(
                  'apple-playlist-item',
                  route.page === 'playlist' && route.id === playlist.id && 'is-active'
                )}
                onClick={() => navigate({ page: 'playlist', id: playlist.id, title: playlist.name })}
              >
                <Cover
                  src={playlist.songs[0]?.picUrl || playlist.songs[0]?.album?.picUrl}
                  alt={playlist.name}
                  seed={playlist.id}
                  className="apple-playlist-cover"
                  iconSize={11}
                />
                <span>{playlist.name}</span>
              </button>
            ))}
          </nav>

          <div className="apple-group-label">视频</div>
          <nav className="apple-nav">
            {videoEntries.map((item) => {
              const Icon = item.icon
              return (
                <button
                  key={item.key}
                  className={cn('apple-nav-item', navActive(item) && 'is-active')}
                  onClick={() => navigate({ page: item.page })}
                >
                  <Icon size={15} />
                  <span>{item.label}</span>
                </button>
              )
            })}
          </nav>
        </div>

        <div className="sidebar-user apple-user">
          <UserAvatar />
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
        </div>

        {creating && <CreatePlaylistDialog onClose={() => setCreating(false)} />}
      </aside>
    )
  }

  return (
    <aside className="sidebar">
      <button
        type="button"
        className="sidebar-brand brand-mark"
        onClick={() => setShowXmasTree(true)}
        title="小彩蛋：点开圣诞树"
        aria-label="打开彩蛋：圣诞树"
      >
        <span className="brand-logo">
          <img src={logo} alt="BD Music" />
        </span>
        <div className="brand-text">
          <strong>BD Music</strong>
          <small>听见好心情</small>
        </div>
        <span className="brand-egg" aria-hidden="true">
          ✦
        </span>
      </button>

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
          {videoEntries.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.key}
                className={cn('nav-item', navActive(item) && 'is-active')}
                onClick={() => navigate({ page: item.page })}
              >
                <Icon size={18} color={item.color} />
                <span>{item.label}</span>
              </button>
            )
          })}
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
        <UserAvatar />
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
      </div>

      {creating && <CreatePlaylistDialog onClose={() => setCreating(false)} />}
    </aside>
  )
}
