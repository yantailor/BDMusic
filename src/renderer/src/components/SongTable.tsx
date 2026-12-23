import { Globe, Heart, ListPlus, Play, Share2, ThumbsDown, Trash2 } from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { copySongShareText, copySongWebLink } from '../actions'
import { dislikeSong, playSong } from '../player'
import { useAppStore } from '../store'
import type { Song } from '../types'
import { artistsText, cn, formatTime } from '../utils'
import Cover from './Cover'
import { PlaylistPicker } from './Dialogs'

interface SongMenuState {
  song: Song
  x: number
  y: number
}

/** 歌曲右键菜单：分享（分享码 + 分享页链接）与「不喜欢」 */
function SongContextMenu({ state, onClose }: { state: SongMenuState | null; onClose: () => void }) {
  useEffect(() => {
    if (!state) return
    const close = () => onClose()
    window.addEventListener('click', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('contextmenu', close)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('contextmenu', close)
      window.removeEventListener('resize', close)
    }
  }, [state, onClose])

  if (!state) return null
  return (
    <div className="song-menu" style={{ left: state.x, top: state.y }} onClick={(event) => event.stopPropagation()}>
      <button
        className="song-menu-item"
        onClick={() => {
          void copySongShareText(state.song)
          onClose()
        }}
      >
        <Share2 size={14} />
        复制分享文本
      </button>
      <button
        className="song-menu-item"
        onClick={() => {
          void copySongWebLink(state.song)
          onClose()
        }}
      >
        <Globe size={14} />
        复制网页链接
      </button>
      <button
        className="song-menu-item danger"
        onClick={() => {
          dislikeSong(state.song)
          onClose()
        }}
      >
        <ThumbsDown size={14} />
        不喜欢
      </button>
    </div>
  )
}

function useSongMenu(): {
  state: SongMenuState | null
  open: (song: Song, event: React.MouseEvent) => void
  close: () => void
} {
  const [state, setState] = useState<SongMenuState | null>(null)
  const open = (song: Song, event: React.MouseEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    setState({
      song,
      // 贴边时向内收，菜单不会被窗口裁掉
      x: Math.min(event.clientX, Math.max(8, window.innerWidth - 168)),
      y: Math.min(event.clientY, Math.max(8, window.innerHeight - 150))
    })
  }
  return { state, open, close: () => setState(null) }
}

function Equalizer({ playing }: { playing: boolean }) {
  return (
    <span className={cn('eq', !playing && 'is-paused')} aria-hidden>
      <i />
      <i />
      <i />
      <i />
    </span>
  )
}

interface SongTableProps {
  songs: Song[]
  context?: Song[]
  showAlbum?: boolean
  showCover?: boolean
  showIndex?: boolean
  onRemove?: (song: Song) => void
  emptyText?: string
  compact?: boolean
}

export default function SongTable({
  songs,
  context,
  showAlbum = true,
  showCover = true,
  showIndex = true,
  onRemove,
  emptyText = '暂无歌曲',
  compact = false
}: SongTableProps) {
  const currentId = useAppStore((state) => state.queue[state.currentIndex]?.id)
  const isPlaying = useAppStore((state) => state.isPlaying)
  const likes = useAppStore((state) => state.likes)
  const toggleLike = useAppStore((state) => state.toggleLike)
  const navigate = useAppStore((state) => state.navigate)
  const [pickerSong, setPickerSong] = useState<Song | null>(null)
  const liked = useMemo(() => new Set(likes.map((song) => song.id)), [likes])
  const menu = useSongMenu()

  if (!songs.length) {
    return <div className="empty-inline">{emptyText}</div>
  }

  return (
    <>
      <div className={cn('song-table', !showCover && 'no-cover', compact && 'compact')}>
        {songs.map((song, index) => {
          const active = currentId === song.id
          const isLiked = liked.has(song.id)
          return (
            <div
              key={`${song.id}-${index}`}
              className={cn('song-row', active && 'is-current')}
              onClick={() => playSong(song, context || songs)}
              onContextMenu={(event) => menu.open(song, event)}
            >
              {showIndex && (
                <div className="song-index">
                  <span className="idx">{index + 1}</span>
                  {active && <Equalizer playing={isPlaying} />}
                  <button
                    className="row-play"
                    aria-label="播放"
                    onClick={(event) => {
                      event.stopPropagation()
                      playSong(song, context || songs)
                    }}
                  >
                    <Play size={13} fill="currentColor" />
                  </button>
                </div>
              )}
              {showCover && (
                <Cover
                  src={song.picUrl || song.album?.picUrl}
                  alt={song.name}
                  seed={song.id}
                  className="row-cover"
                  iconSize={16}
                />
              )}
              <div className="song-main">
                <div className="song-title">
                  <span className="text-ellipsis">{song.name}</span>
                </div>
                <div className="song-artist">
                  {song.artists.length ? (
                    song.artists.map((artist, artistIndex) => (
                      <Fragment key={`${artist.name}-${artistIndex}`}>
                        {artistIndex > 0 && <span className="slash"> / </span>}
                        {artist.id ? (
                          <button
                            className="link"
                            onClick={(event) => {
                              event.stopPropagation()
                              navigate({ page: 'artist', id: artist.id, title: artist.name })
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
                    <span>{artistsText(song)}</span>
                  )}
                </div>
              </div>
              {showAlbum && (
                <div className="song-album">
                  {song.album?.id ? (
                    <button
                      className="link text-ellipsis"
                      onClick={(event) => {
                        event.stopPropagation()
                        navigate({ page: 'album', id: song.album.id, title: song.album.name })
                      }}
                    >
                      {song.album.name}
                    </button>
                  ) : (
                    <span className="text-ellipsis">{song.album?.name || '未知专辑'}</span>
                  )}
                </div>
              )}
              <div className="song-duration">{formatTime(song.duration)}</div>
              <div className="row-actions">
                <button
                  className={cn('icon-btn', isLiked && 'is-liked')}
                  aria-label={isLiked ? '取消喜欢' : '喜欢'}
                  onClick={(event) => {
                    event.stopPropagation()
                    toggleLike(song)
                  }}
                >
                  <Heart size={16} fill={isLiked ? 'currentColor' : 'none'} />
                </button>
                <button
                  className="icon-btn"
                  aria-label="添加到歌单"
                  onClick={(event) => {
                    event.stopPropagation()
                    setPickerSong(song)
                  }}
                >
                  <ListPlus size={16} />
                </button>
                {onRemove && (
                  <button
                    className="icon-btn danger"
                    aria-label="移出歌单"
                    onClick={(event) => {
                      event.stopPropagation()
                      onRemove(song)
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
      {pickerSong && <PlaylistPicker songs={[pickerSong]} onClose={() => setPickerSong(null)} />}
      <SongContextMenu state={menu.state} onClose={menu.close} />
    </>
  )
}

interface SongGridProps {
  songs: Song[]
  context?: Song[]
  emptyText?: string
}

export function SongGrid({ songs, context, emptyText = '暂无推荐' }: SongGridProps) {
  const currentId = useAppStore((state) => state.queue[state.currentIndex]?.id)
  const isPlaying = useAppStore((state) => state.isPlaying)
  const likes = useAppStore((state) => state.likes)
  const toggleLike = useAppStore((state) => state.toggleLike)
  const navigate = useAppStore((state) => state.navigate)
  const liked = useMemo(() => new Set(likes.map((song) => song.id)), [likes])
  const menu = useSongMenu()

  if (!songs.length) return <div className="empty-inline">{emptyText}</div>

  return (
    <>
      <div className="song-grid">
        {songs.map((song) => {
          const isLiked = liked.has(song.id)
          const active = currentId === song.id
          return (
            <div
              key={song.id}
              className={cn('song-grid-item', active && 'is-current')}
              onDoubleClick={() => playSong(song, context || songs)}
              onContextMenu={(event) => menu.open(song, event)}
            >
            <div className="song-grid-cover-wrap">
              <Cover
                src={song.picUrl || song.album?.picUrl}
                alt={song.name}
                seed={song.id}
                className="song-grid-cover"
                iconSize={18}
              />
              <button
                className="card-play"
                aria-label="播放"
                onClick={(event) => {
                  event.stopPropagation()
                  playSong(song, context || songs)
                }}
              >
                <Play size={16} fill="currentColor" />
              </button>
              {active && <Equalizer playing={isPlaying} />}
            </div>
            <div className="song-grid-info">
              <div className="song-grid-title">
                <span className="text-ellipsis">{song.name}</span>
              </div>
              <div className="song-grid-artist text-ellipsis">
                {song.artists[0]?.id ? (
                  <button
                    className="link"
                    onClick={(event) => {
                      event.stopPropagation()
                      navigate({ page: 'artist', id: song.artists[0].id, title: song.artists[0].name })
                    }}
                  >
                    {artistsText(song)}
                  </button>
                ) : (
                  artistsText(song)
                )}
              </div>
            </div>
            <button
              className={cn('icon-btn grid-like', isLiked && 'is-liked')}
              aria-label={isLiked ? '取消喜欢' : '喜欢'}
              onClick={(event) => {
                event.stopPropagation()
                toggleLike(song)
              }}
            >
              <Heart size={15} fill={isLiked ? 'currentColor' : 'none'} />
            </button>
          </div>
        )
      })}
      </div>
      <SongContextMenu state={menu.state} onClose={menu.close} />
    </>
  )
}

/** 长列表每批渲染多少行 */
export const LIST_BATCH_SIZE = 80

/**
 * 长列表分批渲染：先渲染前 pageSize 行，滚动到底部再追加一批。
 * 几千首歌时不会一次性挂载所有行，避免首屏卡顿。
 */
export function useProgressiveList<T>(
  items: T[],
  pageSize = LIST_BATCH_SIZE,
  resetKey?: string | number
): { visible: T[]; loaded: number; total: number; hasMore: boolean; loadMore: () => void } {
  const total = items.length
  const [limit, setLimit] = useState(pageSize)

  useEffect(() => {
    setLimit(pageSize)
  }, [resetKey, pageSize])

  const shown = Math.min(limit, total)
  return {
    visible: shown >= total ? items : items.slice(0, shown),
    loaded: shown,
    total,
    hasMore: shown < total,
    loadMore: () => setLimit((value) => Math.min(Math.max(value, pageSize) + pageSize, total))
  }
}

interface LoadMoreBarProps {
  loaded: number
  total: number
  hasMore: boolean
  loading?: boolean
  onLoadMore: () => void
  unit?: string
}

/**
 * 长列表底部：显示「已加载 x / 共 y」，滚动到这里自动加载下一批，
 * 同时保留手动按钮作为兜底（IntersectionObserver 不可用时也能翻页）。
 */
export function LoadMoreBar({
  loaded,
  total,
  hasMore,
  loading = false,
  onLoadMore,
  unit = '首'
}: LoadMoreBarProps) {
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const loadRef = useRef(onLoadMore)
  loadRef.current = onLoadMore

  useEffect(() => {
    const node = sentinelRef.current
    if (!node || !hasMore || loading) return
    if (typeof IntersectionObserver === 'undefined') return
    const scrollRoot = node.closest('.content')
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadRef.current()
      },
      {
        root: scrollRoot instanceof HTMLElement ? scrollRoot : null,
        rootMargin: '600px 0px'
      }
    )
    observer.observe(node)
    return () => observer.disconnect()
    // loaded 变化后重新观察：如果哨兵仍在视口内（列表还没填满），会继续加载下一批
  }, [hasMore, loading, loaded])

  if (!hasMore && total <= 30) return null

  return (
    <div className="list-more" ref={sentinelRef}>
      <span className="list-more-text">
        {hasMore ? `已加载 ${loaded} / ${total} ${unit}` : `已全部加载 · 共 ${total} ${unit}`}
      </span>
      {hasMore && (
        <button className="ghost-btn" onClick={onLoadMore} disabled={loading}>
          {loading ? '加载中…' : '加载更多'}
        </button>
      )}
    </div>
  )
}
