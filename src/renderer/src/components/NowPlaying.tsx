import {
  ChevronDown,
  Heart,
  ListMusic,
  Loader2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2
} from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef } from 'react'
import { advance, previous, seek, togglePlay } from '../player'
import { useAppStore } from '../store'
import type { LyricLine } from '../types'
import { cn, coverCacheUrl, formatTime } from '../utils'
import BeatBars from './BeatBars'
import Cover from './Cover'
import Slider from './Slider'
import { SongMenuLayer, useSongMenu } from './SongMenu'

function activeLyricIndex(lines: LyricLine[], progress: number): number {
  let index = -1
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time <= progress + 120) index = i
    else break
  }
  return index
}

function LyricsView({
  lines,
  loading,
  progress,
  onSeek
}: {
  lines: LyricLine[]
  loading: boolean
  progress: number
  onSeek: (time: number) => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const activeRef = useRef<HTMLDivElement>(null)
  const activeIndex = useMemo(() => activeLyricIndex(lines, progress), [lines, progress])

  useEffect(() => {
    const container = containerRef.current
    const active = activeRef.current
    if (!container || !active) return
    container.scrollTo({
      top: active.offsetTop - container.clientHeight / 2 + active.clientHeight / 2,
      behavior: 'smooth'
    })
  }, [activeIndex])

  if (loading && !lines.length) {
    return (
      <div className="lyrics-loading">
        <Loader2 size={20} className="spin" />
        歌词加载中…
      </div>
    )
  }

  if (!lines.length) {
    return (
      <div className="lyrics-empty">
        <p>暂无歌词</p>
        <span>静享此刻的旋律</span>
      </div>
    )
  }

  return (
    <div className="lyrics-scroll" ref={containerRef}>
      <div className="lyrics-pad" />
      {lines.map((line, index) => (
        <div
          key={`${line.time}-${index}`}
          ref={index === activeIndex ? activeRef : undefined}
          className={cn('lyric-line', index === activeIndex && 'is-active')}
          onClick={() => onSeek(line.time)}
        >
          <div className="lyric-text">{line.text}</div>
          {line.translation && <div className="lyric-trans">{line.translation}</div>}
        </div>
      ))}
      <div className="lyrics-pad" />
    </div>
  )
}

export default function NowPlaying() {
  const show = useAppStore((state) => state.showNowPlaying)
  const song = useAppStore((state) => state.queue[state.currentIndex])
  const isPlaying = useAppStore((state) => state.isPlaying)
  const isLoading = useAppStore((state) => state.isLoading)
  const progress = useAppStore((state) => state.progress)
  const duration = useAppStore((state) => state.duration)
  const trialSeconds = useAppStore((state) => state.trialSeconds)
  const playSource = useAppStore((state) => state.playSource)
  const volume = useAppStore((state) => state.volume)
  const lyrics = useAppStore((state) => state.lyrics)
  const lyricLoading = useAppStore((state) => state.lyricLoading)
  const likes = useAppStore((state) => state.likes)
  const toggleLike = useAppStore((state) => state.toggleLike)
  const setVolume = useAppStore((state) => state.setVolume)
  const setShowNowPlaying = useAppStore((state) => state.setShowNowPlaying)
  const setShowQueue = useAppStore((state) => state.setShowQueue)
  const navigate = useAppStore((state) => state.navigate)
  const songMenu = useSongMenu()

  useEffect(() => {
    if (!show) return
    const handler = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setShowNowPlaying(false)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [show, setShowNowPlaying])

  if (!show) return null

  const total = duration || song?.duration || 0
  const isLiked = Boolean(song && likes.some((item) => item.id === song.id))
  const cover = song?.picUrl || song?.album?.picUrl
  // 模糊背景同样走本地封面缓存，避免和唱片封面重复下载、离线时背景空白
  const backdrop = coverCacheUrl(cover)

  return (
    <div className="np-layer">
      <div
        className="np-backdrop"
        style={backdrop ? { backgroundImage: `url("${backdrop}")` } : undefined}
      />
      <div className="np-content">
        <header className="np-head">
          <button className="icon-btn" onClick={() => setShowNowPlaying(false)} aria-label="收起">
            <ChevronDown size={22} />
          </button>
          <div className="np-head-title">
            <span>正在播放</span>
            <strong className="text-ellipsis">{song?.name || '未播放'}</strong>
          </div>
          <div className="np-head-actions">
            <button
              className={cn('icon-btn', isLiked && 'is-liked')}
              disabled={!song}
              onClick={() => song && toggleLike(song)}
              aria-label="喜欢"
            >
              <Heart size={19} fill={isLiked ? 'currentColor' : 'none'} />
            </button>
            <button className="icon-btn" onClick={() => setShowQueue(true)} aria-label="播放队列">
              <ListMusic size={20} />
            </button>
          </div>
        </header>

        <div className="np-body">
          <div className="np-left" onContextMenu={(event) => song && songMenu.open(song, event)}>
            <div className={cn('np-disc', isPlaying && !isLoading && 'is-playing')}>
              {cover ? (
                <Cover src={cover} alt={song?.name || ''} seed={song?.id} className="np-cover" iconSize={40} />
              ) : (
                <Cover alt={song?.name || 'BD Music'} seed="bd-music" className="np-cover" iconSize={40} />
              )}
              <span className="np-disc-hole" />
              {isLoading && (
                <span className="np-cover-loading">
                  <Loader2 size={26} className="spin" />
                  <small>正在加载</small>
                </span>
              )}
            </div>
            <div className="np-track-swap" key={song?.id || 'empty'}>
              <div className="np-song-title-row">
                {song && <BeatBars playing={isPlaying && !isLoading} bars={5} className="np-beat" />}
                <h1 className="np-song-title">{song?.name || '选择一首歌'}</h1>
              </div>
              <div className="np-song-artists">
                {!song
                  ? '—'
                  : song.artists.length
                    ? song.artists.map((artist, index) => (
                        <Fragment key={`${artist.name}-${index}`}>
                          {index > 0 && <span> / </span>}
                          {artist.id ? (
                            <button
                              className="np-song-link"
                              onClick={() => {
                                setShowNowPlaying(false)
                                navigate({ page: 'artist', id: artist.id, title: artist.name })
                              }}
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
              {song?.album?.name && (
                <div className="np-song-album">
                  {song.album.id ? (
                    <button
                      className="np-song-link"
                      onClick={() => {
                        setShowNowPlaying(false)
                        navigate({ page: 'album', id: song.album.id, title: song.album.name })
                      }}
                      title={`查看专辑：${song.album.name}`}
                    >
                      {song.album.name}
                    </button>
                  ) : (
                    song.album.name
                  )}
                </div>
              )}
            </div>
            <div className="np-tags">
              {/* 只展示当前真实播放到的音源，不再写死「多源音源 / 自动降级」 */}
              {playSource && <span title={`当前音源：${playSource.label}`}>{playSource.label}</span>}
              {trialSeconds > 0 && <span className="np-trial-tag">试听 {trialSeconds} 秒</span>}
            </div>
          </div>

          <div className="np-right">
            <div className="np-lyrics-head">
              <span>歌词</span>
              <small>{lyricLoading ? '加载中' : lyrics.length ? '滚动歌词' : '暂无歌词'}</small>
            </div>
            <LyricsView
              lines={lyrics}
              loading={lyricLoading}
              progress={progress}
              onSeek={(time) => seek(time)}
            />
          </div>
        </div>

        <footer className="np-footer">
          <div className="np-progress">
            <span className="time">{formatTime(progress)}</span>
            <Slider
              value={Math.min(progress, total || progress)}
              max={total || 0}
              onCommit={(value) => seek(value)}
              className="progress-slider"
              ariaLabel="播放进度"
            />
            <span className="time">{formatTime(total)}</span>
          </div>
          <div className="np-controls">
            <button className="icon-btn" onClick={previous} aria-label="上一首">
              <SkipBack size={24} fill="currentColor" />
            </button>
            <button className="np-play" onClick={togglePlay} disabled={!song} aria-label={isPlaying ? '暂停' : '播放'}>
              {isLoading ? <Loader2 size={26} className="spin" /> : isPlaying ? <Pause size={25} fill="currentColor" /> : <Play size={25} fill="currentColor" className="play-glyph" />}
            </button>
            <button className="icon-btn" onClick={() => advance(true)} aria-label="下一首">
              <SkipForward size={24} fill="currentColor" />
            </button>
            <div className="np-volume">
              <Volume2 size={18} />
              <Slider value={volume} max={1} onInput={(value) => setVolume(value)} onCommit={(value) => setVolume(value)} className="volume-slider" ariaLabel="音量" />
            </div>
          </div>
        </footer>
      </div>
      <SongMenuLayer api={songMenu} />
    </div>
  )
}
