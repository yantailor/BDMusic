import {
  ChevronUp,
  Heart,
  ListMusic,
  Loader2,
  Mic2,
  Pause,
  Play,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX
} from 'lucide-react'
import { useRef, useState } from 'react'
import { advance, previous, seek, togglePlay } from '../player'
import { useAppStore } from '../store'
import { artistsText, cn, formatTime } from '../utils'
import Cover from './Cover'
import Slider from './Slider'

export default function PlayerBar() {
  const song = useAppStore((state) => state.queue[state.currentIndex])
  const isPlaying = useAppStore((state) => state.isPlaying)
  const isLoading = useAppStore((state) => state.isLoading)
  const progress = useAppStore((state) => state.progress)
  const duration = useAppStore((state) => state.duration)
  const volume = useAppStore((state) => state.volume)
  const mode = useAppStore((state) => state.mode)
  const queueLength = useAppStore((state) => state.queue.length)
  const likes = useAppStore((state) => state.likes)
  const toggleLike = useAppStore((state) => state.toggleLike)
  const setVolume = useAppStore((state) => state.setVolume)
  const setMode = useAppStore((state) => state.setMode)
  const setShowQueue = useAppStore((state) => state.setShowQueue)
  const setShowNowPlaying = useAppStore((state) => state.setShowNowPlaying)
  const lastVolume = useRef(volume || 0.75)
  const [seekPreview, setSeekPreview] = useState<number | null>(null)

  const isLiked = Boolean(song && likes.some((item) => item.id === song.id))
  const total = duration || song?.duration || 0
  const shownProgress = Math.min(progress, total || progress)

  const toggleMute = (): void => {
    if (volume > 0) {
      lastVolume.current = volume
      setVolume(0)
    } else {
      setVolume(lastVolume.current || 0.75)
    }
  }

  const VolumeIcon = volume === 0 ? VolumeX : volume < 0.45 ? Volume1 : Volume2

  return (
    <footer className="player-bar">
      <div className="player-left">
        <button className="player-cover-btn" onClick={() => setShowNowPlaying(true)} aria-label="打开播放页">
          <Cover src={song?.picUrl || song?.album?.picUrl} alt={song?.name || '未播放'} seed={song?.id} className="player-cover" iconSize={18} />
          {song && (
            <span className="player-cover-hint">
              <ChevronUp size={15} />
            </span>
          )}
        </button>
        <div className="player-meta">
          <div className="player-title text-ellipsis">{song?.name || '还没有播放歌曲'}</div>
          <div className="player-artist text-ellipsis">
            {song ? artistsText(song) : '选择一首歌开始享受音乐'}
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
      </div>

      <div className="player-center">
        <div className="player-controls">
          <button
            className={cn('icon-btn mode-btn', mode === 'shuffle' && 'is-on')}
            onClick={() => setMode(mode === 'shuffle' ? 'order' : 'shuffle')}
            aria-label="随机播放"
            aria-pressed={mode === 'shuffle'}
          >
            <Shuffle size={16} />
          </button>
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
          <button
            className={cn('icon-btn', mode === 'single' && 'is-on')}
            onClick={() => setMode(mode === 'single' ? 'order' : 'single')}
            aria-label="单曲循环"
            aria-pressed={mode === 'single'}
          >
            <Repeat1 size={16} />
          </button>
        </div>
        <div className="progress-row">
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
        <span className="quality-chip">HQ</span>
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
        <button className="icon-btn" onClick={() => setShowNowPlaying(true)} aria-label="歌词">
          <Mic2 size={18} />
        </button>
        <button className="icon-btn queue-btn" onClick={() => setShowQueue(true)} aria-label="播放队列">
          <ListMusic size={19} />
          {queueLength > 0 && <span className="queue-count">{queueLength > 99 ? '99+' : queueLength}</span>}
        </button>
      </div>
    </footer>
  )
}
