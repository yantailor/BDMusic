import {
  Check,
  ChevronDown,
  ChevronUp,
  Globe,
  Heart,
  ListMusic,
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Share2,
  Shuffle,
  SkipBack,
  SkipForward,
  ThumbsDown,
  Volume1,
  Volume2,
  VolumeX
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'
import { copySongShareText, copySongWebLink } from '../actions'
import { advance, dislikeSong, previous, seek, togglePlay } from '../player'
import { useAppStore, type PlayMode } from '../store'
import { cn, formatTime } from '../utils'
import BeatBars from './BeatBars'
import Cover from './Cover'
import Slider from './Slider'
import { SongMenuLayer, useSongMenu } from './SongMenu'

const MODE_OPTIONS: { value: PlayMode; label: string; icon: LucideIcon }[] = [
  { value: 'order', label: '顺序播放', icon: Repeat },
  { value: 'shuffle', label: '随机播放', icon: Shuffle },
  { value: 'single', label: '单曲循环', icon: Repeat1 }
]

export default function PlayerBar() {
  const song = useAppStore((state) => state.queue[state.currentIndex])
  const isPlaying = useAppStore((state) => state.isPlaying)
  const isLoading = useAppStore((state) => state.isLoading)
  const progress = useAppStore((state) => state.progress)
  const duration = useAppStore((state) => state.duration)
  const trialSeconds = useAppStore((state) => state.trialSeconds)
  const volume = useAppStore((state) => state.volume)
  const mode = useAppStore((state) => state.mode)
  const queueLength = useAppStore((state) => state.queue.length)
  const likes = useAppStore((state) => state.likes)
  const toggleLike = useAppStore((state) => state.toggleLike)
  const setVolume = useAppStore((state) => state.setVolume)
  const setMode = useAppStore((state) => state.setMode)
  const setShowQueue = useAppStore((state) => state.setShowQueue)
  const setShowNowPlaying = useAppStore((state) => state.setShowNowPlaying)
  const navigate = useAppStore((state) => state.navigate)
  const showToast = useAppStore((state) => state.showToast)
  const lastVolume = useRef(volume || 0.75)
  const [seekPreview, setSeekPreview] = useState<number | null>(null)
  const [modeOpen, setModeOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const modeRef = useRef<HTMLDivElement | null>(null)
  const shareRef = useRef<HTMLDivElement | null>(null)
  const songMenu = useSongMenu()
  const currentMode = MODE_OPTIONS.find((option) => option.value === mode) ?? MODE_OPTIONS[0]

  // 下拉菜单：点空白处或按 Esc 关闭
  useEffect(() => {
    if (!modeOpen && !shareOpen) return
    const onPointerDown = (event: MouseEvent): void => {
      if (modeRef.current && !modeRef.current.contains(event.target as Node)) setModeOpen(false)
      if (shareRef.current && !shareRef.current.contains(event.target as Node)) setShareOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setModeOpen(false)
        setShareOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [modeOpen, shareOpen])

  const isLiked = Boolean(song && likes.some((item) => item.id === song.id))
  const total = duration || song?.duration || 0
  const shownProgress = Math.min(progress, total || progress)

  const openAlbumOrArtist = (): void => {
    if (!song) return
    if (song.album?.id) {
      navigate({ page: 'album', id: song.album.id, title: song.album.name })
      return
    }
    const artist = song.artists.find((item) => item.id)
    if (artist?.id) {
      navigate({ page: 'artist', id: artist.id, title: artist.name })
      return
    }
    showToast('这首歌没有关联的专辑或歌手信息')
  }

  const toggleMute = (): void => {
    if (volume > 0) {
      lastVolume.current = volume
      setVolume(0)
    } else {
      setVolume(lastVolume.current || 0.75)
    }
  }

  const copyShare = (kind: 'text' | 'web'): void => {
    if (!song) return
    setShareOpen(false)
    if (kind === 'text') void copySongShareText(song)
    else void copySongWebLink(song)
  }

  const VolumeIcon = volume === 0 ? VolumeX : volume < 0.45 ? Volume1 : Volume2

  return (
    <footer className="player-bar">
      <div className="player-left" onContextMenu={(event) => song && songMenu.open(song, event)}>
        <button className="player-cover-btn" onClick={() => setShowNowPlaying(true)} aria-label="打开播放页">
          <Cover src={song?.picUrl || song?.album?.picUrl} alt={song?.name || '未播放'} seed={song?.id} className="player-cover" iconSize={18} />
          {isLoading ? (
            <span className="player-cover-loading">
              <Loader2 size={16} className="spin" />
            </span>
          ) : (
            song && (
              <span className="player-cover-hint">
                <ChevronUp size={15} />
              </span>
            )
          )}
        </button>
        <div className="player-meta" key={song?.id || 'empty'}>
          <div className="player-title">
            {song && <BeatBars playing={isPlaying && !isLoading} className="player-beat" />}
            {song ? (
              <button
                className="player-link player-link-title text-ellipsis"
                onClick={openAlbumOrArtist}
                title={song.album?.id ? `查看专辑：${song.album.name}` : '查看歌手'}
              >
                {song.name}
              </button>
            ) : (
              <span className="text-ellipsis">还没有播放歌曲</span>
            )}
            {isLoading && <span className="buffering-chip">加载中</span>}
            {trialSeconds > 0 && (
              <span className="trial-chip" title="当前音源只提供试听片段">
                试听 {trialSeconds} 秒
              </span>
            )}
          </div>
          <div className="player-artist text-ellipsis">
            {!song
              ? '选择一首歌开始享受音乐'
              : song.artists.length
                ? song.artists.map((artist, index) => (
                    <Fragment key={`${artist.name}-${index}`}>
                      {index > 0 && <span className="slash"> / </span>}
                      {artist.id ? (
                        <button
                          className="player-link"
                          onClick={() => navigate({ page: 'artist', id: artist.id, title: artist.name })}
                          title={`查看歌手：${artist.name}`}
                        >
                          {artist.name}
                        </button>
                      ) : (
                        <span>{artist.name}</span>
                      )}
                    </Fragment>
                  ))
                : '未知歌手'}
          </div>
        </div>
        <button
          className={cn('icon-btn player-like', isLiked && 'is-liked')}
          disabled={!song}
          onClick={() => song && toggleLike(song)}
          aria-label="喜欢"
        >
          <Heart size={17} fill={isLiked ? 'currentColor' : 'none'} />
        </button>
        <button
          className="icon-btn player-dislike"
          disabled={!song}
          onClick={() => song && dislikeSong(song)}
          aria-label="不喜欢"
          title="不喜欢：减少同歌手与相似风格推荐"
        >
          <ThumbsDown size={17} />
        </button>
        <div className="mode-select" ref={shareRef}>
          <button
            className={cn('icon-btn', shareOpen && 'is-on')}
            disabled={!song}
            onClick={() => setShareOpen((open) => !open)}
            aria-haspopup="menu"
            aria-expanded={shareOpen}
            aria-label="分享歌曲"
            title="分享歌曲"
          >
            <Share2 size={16} />
          </button>
          {shareOpen && song && (
            <div className="mode-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                className="mode-menu-item"
                onClick={() => copyShare('text')}
              >
                <Share2 size={15} />
                <span>复制分享文本</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="mode-menu-item"
                onClick={() => copyShare('web')}
              >
                <Globe size={15} />
                <span>复制网页链接</span>
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="player-center">
        <div className="player-controls">
          <button className="icon-btn" onClick={previous} aria-label="上一首">
            <SkipBack size={19} fill="currentColor" />
          </button>
          <button
            className="play-toggle"
            onClick={togglePlay}
            disabled={!song && queueLength === 0}
            aria-label={isPlaying ? '暂停' : '播放'}
          >
            {isLoading ? (
              <Loader2 size={20} className="spin" />
            ) : isPlaying ? (
              <Pause size={19} fill="currentColor" />
            ) : (
              <Play size={19} fill="currentColor" className="play-glyph" />
            )}
          </button>
          <button className="icon-btn" onClick={() => advance(true)} aria-label="下一首">
            <SkipForward size={19} fill="currentColor" />
          </button>
        </div>
        <div className={cn('progress-row', isLoading && 'is-loading')}>
          <span className="time">{formatTime(seekPreview ?? shownProgress)}</span>
          <Slider
            value={shownProgress}
            max={total || 0}
            onInput={(value) => setSeekPreview(value)}
            onCommit={(value) => {
              setSeekPreview(null)
              seek(value)
            }}
            className="progress-slider"
            ariaLabel="播放进度"
          />
          <span className="time">{formatTime(total)}</span>
        </div>
      </div>

      <div className="player-right">
        <button className="icon-btn" onClick={toggleMute} aria-label="静音">
          <VolumeIcon size={18} />
        </button>
        <Slider
          value={volume}
          max={1}
          onInput={(value) => setVolume(value)}
          onCommit={(value) => setVolume(value)}
          className="volume-slider"
          ariaLabel="音量"
        />
        <div className="mode-select" ref={modeRef}>
          <button
            className={cn('icon-btn mode-btn', mode !== 'order' && 'is-on')}
            onClick={() => setModeOpen((open) => !open)}
            aria-haspopup="menu"
            aria-expanded={modeOpen}
            aria-label={`播放模式：${currentMode.label}`}
            title={`播放模式：${currentMode.label}`}
          >
            <currentMode.icon size={16} />
            <ChevronDown size={11} className="mode-caret" />
          </button>
          {modeOpen && (
            <div className="mode-menu" role="menu">
              {MODE_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={mode === option.value}
                  className={cn('mode-menu-item', mode === option.value && 'is-active')}
                  onClick={() => {
                    setMode(option.value)
                    setModeOpen(false)
                  }}
                >
                  <option.icon size={15} />
                  <span>{option.label}</span>
                  {mode === option.value && <Check size={14} className="mode-menu-check" />}
                </button>
              ))}
            </div>
          )}
        </div>
        <button className="icon-btn queue-btn" onClick={() => setShowQueue(true)} aria-label="播放队列">
          <ListMusic size={19} />
          {queueLength > 0 && <span className="queue-count">{queueLength > 99 ? '99+' : queueLength}</span>}
        </button>
      </div>
      <SongMenuLayer api={songMenu} />
    </footer>
  )
}
