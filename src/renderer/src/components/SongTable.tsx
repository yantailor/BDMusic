import { Heart, ListPlus, Play, Trash2 } from 'lucide-react'
import { Fragment, useMemo, useState } from 'react'
import { playSong } from '../player'
import { useAppStore } from '../store'
import type { Song } from '../types'
import { artistsText, cn, formatTime } from '../utils'
import Cover from './Cover'
import { PlaylistPicker } from './Dialogs'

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
              onDoubleClick={() => playSong(song, context || songs)}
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

  if (!songs.length) return <div className="empty-inline">{emptyText}</div>

  return (
    <div className="song-grid">
      {songs.map((song) => {
        const isLiked = liked.has(song.id)
        const active = currentId === song.id
        return (
          <div
            key={song.id}
            className={cn('song-grid-item', active && 'is-current')}
            onDoubleClick={() => playSong(song, context || songs)}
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
              <div className="song-grid-title text-ellipsis">{song.name}</div>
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
  )
}
