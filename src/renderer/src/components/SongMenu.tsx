import { Check, ChevronRight, X } from 'lucide-react'
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject
} from 'react'
import { createPortal } from 'react-dom'
import { SOURCE_LABELS } from '../../../shared/constants'
import { copySongShareText, copySongWebLink } from '../actions'
import { playSong, startRadioFromSong } from '../player'
import { isDisliked, markSongDislike, sweepSongDislikes, undoSongDislike } from '../recommend/dislikes'
import { useAppStore } from '../store'
import type { Song } from '../types'
import { cn, formatTime } from '../utils'
import Cover from './Cover'
import { PlaylistPicker } from './Dialogs'
import './song-menu.css'

/**
 * 歌曲右键菜单（参照 Apple Music 的单曲菜单）：
 * 纯文本行 + 分组分隔线 + 二级子菜单，列表 / 网格 / 播放条 / 正在播放页共用同一套。
 * 键盘可用：↑↓ 选择、Enter 确认、→ 展开子菜单、← 收起、Esc 关闭，点击外部同样关闭。
 */

interface SongMenuTarget {
  song: Song
  /** 右键来源所在的歌曲上下文，作为「播放」时的队列 */
  context?: Song[]
  x: number
  y: number
}

interface SongInfoTarget {
  song: Song
  x: number
  y: number
}

export interface SongMenuApi {
  menu: SongMenuTarget | null
  info: SongInfoTarget | null
  picker: Song[] | null
  open: (song: Song, event: ReactMouseEvent<HTMLElement>, context?: Song[]) => void
  openInfo: (song: Song, x: number, y: number) => void
  closeMenu: () => void
  closeInfo: () => void
  closePicker: () => void
  pickSongs: (songs: Song[]) => void
}

export function useSongMenu(): SongMenuApi {
  const [menu, setMenu] = useState<SongMenuTarget | null>(null)
  const [info, setInfo] = useState<SongInfoTarget | null>(null)
  const [picker, setPicker] = useState<Song[] | null>(null)

  const open = useCallback((song: Song, event: ReactMouseEvent<HTMLElement>, context?: Song[]) => {
    event.preventDefault()
    event.stopPropagation()
    // 打开菜单时顺手清理衰减到失效的「不感兴趣」
    sweepSongDislikes()
    setInfo(null)
    setMenu({ song, context, x: event.clientX, y: event.clientY })
  }, [])

  const closeMenu = useCallback(() => setMenu(null), [])
  const closeInfo = useCallback(() => setInfo(null), [])
  const closePicker = useCallback(() => setPicker(null), [])
  const openInfo = useCallback((song: Song, x: number, y: number) => setInfo({ song, x, y }), [])
  const pickSongs = useCallback((songs: Song[]) => {
    setMenu(null)
    setPicker(songs)
  }, [])

  return { menu, info, picker, open, openInfo, closeMenu, closeInfo, closePicker, pickSongs }
}

/** 浮层定位：贴边时向内收，下方放不下就整体上移，避免被窗口裁掉 */
function usePanelPosition(
  x: number,
  y: number,
  ref: RefObject<HTMLDivElement>,
  deps: unknown[]
): { left: number; top: number } {
  const [pos, setPos] = useState({ left: x, top: y })
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    const margin = 8
    const left =
      x + rect.width > window.innerWidth - margin
        ? Math.max(margin, window.innerWidth - rect.width - margin)
        : Math.max(margin, x)
    const top =
      y + rect.height > window.innerHeight - margin
        ? Math.max(margin, window.innerHeight - rect.height - margin)
        : Math.max(margin, y)
    setPos({ left, top })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return pos
}

/** 菜单行：submenu 表示二级菜单入口，separator 表示这一行上方画一条分组线 */
interface MenuItem {
  key: string
  label: string
  hint?: string
  danger?: boolean
  disabled?: boolean
  checked?: boolean
  separator?: boolean
  submenu?: 'playlists' | 'artists'
  onSelect?: () => void
}

function firstEnabled(items: MenuItem[]): number {
  const index = items.findIndex((item) => !item.disabled)
  return index < 0 ? 0 : index
}

/** 上下键在可用行之间循环移动 */
function stepIndex(items: MenuItem[], current: number, delta: number): number {
  if (!items.length) return 0
  let index = current
  for (let attempt = 0; attempt < items.length; attempt += 1) {
    index = (index + delta + items.length) % items.length
    if (!items[index].disabled) return index
  }
  return current
}

function MenuRows({
  items,
  active,
  onHover,
  onPick
}: {
  items: MenuItem[]
  active: number
  onHover: (index: number) => void
  onPick: (index: number) => void
}) {
  return (
    <>
      {items.map((item, index) => (
        <Fragment key={item.key}>
          {item.separator && index > 0 && <div className="ctx-menu-sep" role="separator" />}
          <button
            type="button"
            role="menuitem"
            data-key={item.submenu === 'playlists' ? 'playlist' : item.submenu === 'artists' ? 'artist' : item.key}
            className={cn(
              'ctx-menu-item',
              index === active && 'is-active',
              item.danger && 'is-danger',
              item.disabled && 'is-disabled'
            )}
            aria-disabled={item.disabled}
            aria-haspopup={item.submenu ? 'menu' : undefined}
            onMouseEnter={() => onHover(index)}
            onClick={() => onPick(index)}
          >
            <span className="ctx-menu-label">{item.label}</span>
            {item.hint && <span className="ctx-menu-hint">{item.hint}</span>}
            {item.checked && <Check size={13} className="ctx-menu-check" />}
            {item.submenu && <ChevronRight size={13} className="ctx-menu-arrow" />}
          </button>
        </Fragment>
      ))}
    </>
  )
}

function SongMenuPanel({
  target,
  onClose,
  onShowInfo,
  onPickSongs
}: {
  target: SongMenuTarget
  onClose: () => void
  onShowInfo: (song: Song, x: number, y: number) => void
  onPickSongs: (songs: Song[]) => void
}) {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const song = target.song
  const likes = useAppStore((state) => state.likes)
  const playlists = useAppStore((state) => state.playlists)
  const toggleLike = useAppStore((state) => state.toggleLike)
  const addToQueue = useAppStore((state) => state.addToQueue)
  const addToPlaylist = useAppStore((state) => state.addToPlaylist)
  const navigate = useAppStore((state) => state.navigate)
  const showToast = useAppStore((state) => state.showToast)
  const showNowPlaying = useAppStore((state) => state.showNowPlaying)
  const setShowNowPlaying = useAppStore((state) => state.setShowNowPlaying)

  const [active, setActive] = useState(0)
  const [sub, setSub] = useState<'playlists' | 'artists' | null>(null)
  const [subActive, setSubActive] = useState(0)
  const [subTop, setSubTop] = useState(0)
  const [flip, setFlip] = useState(false)
  const position = usePanelPosition(target.x, target.y, menuRef, [target.x, target.y])

  const liked = likes.some((item) => item.id === song.id)
  const disliked = isDisliked(song.id)
  const artistRefs = song.artists.filter((artist) => Boolean(artist.id))
  const primaryArtist = artistRefs[0] || song.artists[0]

  // 从正在播放页打开菜单后跳转页面，先把播放页收起来
  const leaveNowPlaying = (): void => {
    if (showNowPlaying) setShowNowPlaying(false)
  }

  const goToAlbum = (): void => {
    if (!song.album?.id) return
    leaveNowPlaying()
    navigate({ page: 'album', id: song.album.id, title: song.album.name })
  }

  const goToArtist = (artist?: { id?: string; name: string }): void => {
    if (!artist?.id) {
      showToast('这首歌没有关联的歌手信息')
      return
    }
    leaveNowPlaying()
    navigate({ page: 'artist', id: artist.id, title: artist.name })
  }

  const toggleDislike = (): void => {
    if (disliked) {
      undoSongDislike(song.id)
      showToast('已撤销不感兴趣，这首歌会重新参与推荐')
      return
    }
    if (markSongDislike(song) === 'capped') {
      showToast('这首歌已经记过不感兴趣了')
      return
    }
    showToast('已减少这首歌的推荐，可在同一菜单撤销')
  }

  const items: MenuItem[] = [
    { key: 'play', label: '播放', onSelect: () => playSong(song, target.context) },
    { key: 'next', label: '下一首播放', onSelect: () => addToQueue([song], true) },
    { key: 'playlist', label: '添加到播放列表', submenu: 'playlists' },
    { key: 'radio', label: '创建电台', separator: true, onSelect: () => startRadioFromSong(song) },
    {
      key: 'like',
      label: liked ? '取消喜欢' : '喜欢',
      separator: true,
      checked: liked,
      onSelect: () => toggleLike(song)
    },
    {
      key: 'dislike',
      label: disliked ? '取消不感兴趣' : '不感兴趣',
      danger: !disliked,
      onSelect: toggleDislike
    },
    {
      key: 'album',
      label: '查看专辑',
      separator: true,
      disabled: !song.album?.id,
      onSelect: goToAlbum
    }
  ]
  if (artistRefs.length > 1) {
    items.push({ key: 'artist', label: '查看歌手', submenu: 'artists' })
  } else {
    items.push({
      key: 'artist',
      label: '查看歌手',
      disabled: !primaryArtist?.id,
      onSelect: () => goToArtist(primaryArtist)
    })
  }
  items.push({ key: 'info', label: '歌曲信息', onSelect: () => onShowInfo(song, target.x, target.y) })
  items.push({
    key: 'share-text',
    label: '复制分享文本',
    separator: true,
    onSelect: () => void copySongShareText(song)
  })
  items.push({ key: 'share-web', label: '复制网页链接', onSelect: () => void copySongWebLink(song) })

  const subItems: MenuItem[] =
    sub === 'artists'
      ? artistRefs.map((artist) => ({
          key: `artist-${artist.id}`,
          label: artist.name,
          onSelect: () => goToArtist(artist)
        }))
      : sub === 'playlists'
        ? [
            ...playlists.map((playlist) => ({
              key: `playlist-${playlist.id}`,
              label: playlist.name,
              hint: `${playlist.songs.length} 首`,
              onSelect: () => addToPlaylist(playlist.id, [song])
            })),
            {
              key: 'playlist-new',
              label: '新建歌单…',
              separator: playlists.length > 0,
              onSelect: () => onPickSongs([song])
            }
          ]
        : []

  const openSub = (kind: 'playlists' | 'artists'): void => {
    const rowKey = kind === 'playlists' ? 'playlist' : 'artist'
    const row = menuRef.current?.querySelector<HTMLElement>(`[data-key="${rowKey}"]`)
    setSubTop(row ? row.offsetTop - 5 : 0)
    setSub(kind)
    setSubActive(0)
  }

  const activate = (index: number): void => {
    const item = items[index]
    if (!item || item.disabled) return
    if (item.submenu) {
      openSub(item.submenu)
      return
    }
    item.onSelect?.()
    onClose()
  }

  const runSub = (index: number): void => {
    const item = subItems[index]
    if (!item) return
    item.onSelect?.()
    onClose()
  }

  // 键盘交互统一在 window 捕获阶段处理，避免同时触发全局播放快捷键
  const latest = useRef({ items, subItems, active, subActive, sub, activate, runSub, openSub, onClose })
  latest.current = { items, subItems, active, subActive, sub, activate, runSub, openSub, onClose }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const keys = [
        'Escape',
        'ArrowDown',
        'ArrowUp',
        'ArrowLeft',
        'ArrowRight',
        'Enter',
        ' ',
        'Home',
        'End',
        'Tab'
      ]
      if (!keys.includes(event.key)) return
      event.preventDefault()
      event.stopPropagation()
      const current = latest.current
      if (event.key === 'Escape') {
        if (current.sub) setSub(null)
        else current.onClose()
        return
      }
      if (current.sub) {
        if (event.key === 'ArrowLeft') {
          setSub(null)
          return
        }
        if (event.key === 'ArrowDown' || event.key === 'Tab') {
          setSubActive(stepIndex(current.subItems, current.subActive, 1))
          return
        }
        if (event.key === 'ArrowUp') {
          setSubActive(stepIndex(current.subItems, current.subActive, -1))
          return
        }
        if (event.key === 'Home') {
          setSubActive(firstEnabled(current.subItems))
          return
        }
        if (event.key === 'End') {
          setSubActive(Math.max(0, current.subItems.length - 1))
          return
        }
        if (event.key === 'Enter' || event.key === ' ') current.runSub(current.subActive)
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'Tab') {
        setActive(stepIndex(current.items, current.active, 1))
        return
      }
      if (event.key === 'ArrowUp') {
        setActive(stepIndex(current.items, current.active, -1))
        return
      }
      if (event.key === 'Home') {
        setActive(firstEnabled(current.items))
        return
      }
      if (event.key === 'End') {
        setActive(Math.max(0, current.items.length - 1))
        return
      }
      if (event.key === 'ArrowRight') {
        const item = current.items[current.active]
        if (item?.submenu) current.openSub(item.submenu)
        return
      }
      if (event.key === 'Enter' || event.key === ' ') current.activate(current.active)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  // 点击外部、滚动、缩放都关闭菜单
  useEffect(() => {
    const onPointerDown = (event: MouseEvent): void => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) onClose()
    }
    const onScroll = (): void => onClose()
    document.addEventListener('mousedown', onPointerDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    return () => {
      document.removeEventListener('mousedown', onPointerDown, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [onClose])

  // 右侧放不下子菜单时翻到左侧展开
  useLayoutEffect(() => {
    if (!sub) {
      setFlip(false)
      return
    }
    const root = menuRef.current
    if (!root) return
    const rect = root.getBoundingClientRect()
    setFlip(rect.right + 220 > window.innerWidth - 8)
  }, [sub])

  return (
    <div
      className="ctx-menu"
      ref={menuRef}
      role="menu"
      aria-label="歌曲操作"
      style={{ left: position.left, top: position.top }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <MenuRows
        items={items}
        active={active}
        onHover={(index) => {
          setActive(index)
          if (sub && items[index]?.submenu !== sub) setSub(null)
        }}
        onPick={activate}
      />
      {sub && (
        <div
          className={cn('ctx-menu', 'ctx-submenu', flip && 'is-flipped')}
          role="menu"
          aria-label="二级菜单"
          style={{ top: subTop }}
          onContextMenu={(event) => event.preventDefault()}
        >
          <MenuRows
            items={subItems}
            active={subActive}
            onHover={setSubActive}
            onPick={runSub}
          />
        </div>
      )}
    </div>
  )
}

/** 歌曲信息小面板：版式与「多源音源」面板保持一致 */
function SongInfoPanel({ state, onClose }: { state: SongInfoTarget; onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement | null>(null)
  const song = state.song
  const currentId = useAppStore((store) => store.queue[store.currentIndex]?.id)
  const playSource = useAppStore((store) => store.playSource)
  const trialSeconds = useAppStore((store) => store.trialSeconds)
  const isLoading = useAppStore((store) => store.isLoading)
  const liveDuration = useAppStore((store) => store.duration)
  const navigate = useAppStore((store) => store.navigate)
  const position = usePanelPosition(state.x, state.y, panelRef, [state.x, state.y])

  const live = currentId === song.id
  const sourceLabel = live && playSource
    ? SOURCE_LABELS[playSource.source] || playSource.label || playSource.source
    : ''
  const cached = live && playSource?.source === 'local-cache'

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    const onPointerDown = (event: MouseEvent): void => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('mousedown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('mousedown', onPointerDown, true)
    }
  }, [onClose])

  return (
    <div
      className="song-info-panel"
      ref={panelRef}
      role="dialog"
      aria-label="歌曲信息"
      style={{ left: position.left, top: position.top }}
    >
      <div className="song-info-head">
        <div className="song-info-title">
          <strong>歌曲信息</strong>
          <span className="text-ellipsis">{song.name}</span>
        </div>
        <button className="song-info-close" onClick={onClose} aria-label="关闭">
          <X size={14} />
        </button>
      </div>

      <div className="song-info-main">
        <Cover
          src={song.picUrl || song.album?.picUrl}
          alt={song.name}
          seed={song.id}
          className="song-info-cover"
          iconSize={18}
        />
        <div className="song-info-meta">
          <strong className="text-ellipsis" title={song.name}>
            {song.name}
          </strong>
          {song.album?.id ? (
            <button
              className="link text-ellipsis"
              onClick={() => {
                onClose()
                navigate({ page: 'album', id: song.album.id as string, title: song.album.name })
              }}
            >
              {song.album.name}
            </button>
          ) : (
            <span className="text-ellipsis">{song.album?.name || '未知专辑'}</span>
          )}
          <div className="song-info-artists">
            {song.artists.length ? (
              song.artists.map((artist, index) => (
                <Fragment key={`${artist.name}-${index}`}>
                  {index > 0 && <span className="slash"> / </span>}
                  {artist.id ? (
                    <button
                      className="link"
                      onClick={() => {
                        onClose()
                        navigate({ page: 'artist', id: artist.id as string, title: artist.name })
                      }}
                    >
                      {artist.name}
                    </button>
                  ) : (
                    <span>{artist.name}</span>
                  )}
                </Fragment>
              ))
            ) : (
              <span>未知歌手</span>
            )}
          </div>
        </div>
      </div>

      <div className="song-info-rows">
        <div className="song-info-row">
          <span>时长</span>
          <strong>{formatTime(live && liveDuration ? liveDuration : song.duration)}</strong>
        </div>
        <div className="song-info-row">
          <span>当前音源</span>
          <strong>
            {sourceLabel
              ? sourceLabel
              : live
                ? isLoading
                  ? '正在解析音源…'
                  : '尚未开始播放'
                : '未播放，播放后显示'}
          </strong>
        </div>
        <div className="song-info-row">
          <span>缓存状态</span>
          {live && cached ? (
            <span className="song-info-badge">已缓存 · 本地文件</span>
          ) : (
            <strong>{live ? '未缓存 · 在线播放' : '—'}</strong>
          )}
        </div>
      </div>

      {live && trialSeconds > 0 && (
        <p className="song-info-note">当前音源只提供 {trialSeconds} 秒试听片段</p>
      )}
    </div>
  )
}

/** 四处入口共用的挂载点：菜单、歌曲信息面板、歌单选择弹窗 */
export function SongMenuLayer({ api }: { api: SongMenuApi }) {
  useEffect(() => {
    // 启动时清理一次过期的「不感兴趣」，让衰减后的负反馈自动失效
    sweepSongDislikes()
  }, [])

  return (
    <>
      {api.menu &&
        createPortal(
          <SongMenuPanel
            target={api.menu}
            onClose={api.closeMenu}
            onShowInfo={api.openInfo}
            onPickSongs={api.pickSongs}
          />,
          document.body
        )}
      {api.info &&
        createPortal(<SongInfoPanel state={api.info} onClose={api.closeInfo} />, document.body)}
      {api.picker && <PlaylistPicker songs={api.picker} onClose={api.closePicker} />}
    </>
  )
}
