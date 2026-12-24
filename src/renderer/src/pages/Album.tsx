import { CalendarDays, Heart, ListPlus, Play } from 'lucide-react'
import { Fragment, useEffect, useState } from 'react'
import { EmptyState, NoCopyright, PageLoading } from '../components/Cards'
import Cover from '../components/Cover'
import { LoadMoreBar, useProgressiveList } from '../components/SongTable'
import { playSongs } from '../player'
import { useAppStore } from '../store'
import type { AlbumPageData, Song } from '../types'
import { cn, formatTime } from '../utils'

type AlbumTab = 'songs' | 'info'

export default function AlbumPage() {
  const route = useAppStore((state) => state.navStack[state.navIndex])
  const navigate = useAppStore((state) => state.navigate)
  const addToQueue = useAppStore((state) => state.addToQueue)
  const toggleLike = useAppStore((state) => state.toggleLike)
  const likes = useAppStore((state) => state.likes)
  const albumLikes = useAppStore((state) => state.albumLikes)
  const toggleAlbumLike = useAppStore((state) => state.toggleAlbumLike)
  const setIndex = useAppStore((state) => state.setIndex)
  const queue = useAppStore((state) => state.queue)
  const id = route.id || ''

  const [data, setData] = useState<AlbumPageData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<AlbumTab>('songs')
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    if (!id) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setError('')
    setTab('songs')
    void window.bdMusic
      .getAlbum(id)
      .then((result) => {
        if (!cancelled) setData(result)
      })
      .catch(() => {
        if (!cancelled) setError('专辑加载失败，请检查网络')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [id, reloadKey])

  const songs = data?.songs || []
  // 长专辑分批渲染，滚到底部再追加
  const {
    visible: visibleSongs,
    loaded: loadedTracks,
    total: trackTotal,
    hasMore: tracksHasMore,
    loadMore: loadMoreTracks
  } = useProgressiveList(songs, 80, id)

  if (loading) return <PageLoading rows={12} />

  const album = data?.album || null
  const title = album?.name || route.title || '专辑'
  const publishDate = album?.publishTime
    ? new Date(album.publishTime).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
    : ''

  if (!album) {
    // 区分「网络/接口失败」与「接口确实没返回这张专辑」，不再一律标成无版权
    return (
      <div className="page">
        {error ? (
          <EmptyState
            title="专辑加载失败"
            description={error}
            action={
              <button className="primary-btn" onClick={() => setReloadKey((value) => value + 1)}>
                重新加载
              </button>
            }
          />
        ) : (
          <EmptyState
            title="专辑信息暂缺"
            description="第三方接口没有返回这张专辑的信息，可以试试搜索其他版本"
            action={
              <button className="primary-btn" onClick={() => navigate({ page: 'search' })}>
                去搜索
              </button>
            }
          />
        )}
      </div>
    )
  }

  const isLiked = (s: Song): boolean => likes.some((l) => l.id === s.id)
  const inQueue = (s: Song): boolean => queue.some((q) => q.id === s.id)
  const albumCollected = albumLikes.some((item) => item.id === id)
  const albumArtistName = album.artists.map((artist) => artist.name).join(' / ')

  return (
    <div className="page album-page">
      {/* ===== Hero ===== */}
      <div className="album-head">
        <div className="album-cover-wrap">
          <Cover src={album.cover} alt={title} seed={id} className="album-cover" iconSize={52} />
          {songs.length > 0 && (
            <button className="card-play" onClick={() => playSongs(songs, 0)} aria-label="播放专辑">
              <Play size={22} fill="currentColor" />
            </button>
          )}
        </div>
        <div className="album-info">
          <span className="badge badge-blue">专辑</span>
          <h1 className="album-title">{title}</h1>

          <div className="album-artists">
            {album.artists.length ? (
              album.artists.map((artist, index) => (
                <Fragment key={`${artist.name}-${index}`}>
                  {index > 0 && <span> / </span>}
                  {artist.id ? (
                    <button
                      className="link"
                      onClick={() => navigate({ page: 'artist', id: artist.id, title: artist.name })}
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

          <div className="album-meta">
            {publishDate && (
              <span>
                <CalendarDays size={14} />
                {publishDate}
              </span>
            )}
            {album.company && <span>{album.company}</span>}
            <span>{songs.length} 首歌曲</span>
          </div>

          <div className="pl-actions">
            <button className="primary-btn" disabled={!songs.length} onClick={() => playSongs(songs, 0)}>
              <Play size={16} fill="currentColor" />
              播放全部
            </button>
            <button
              className={cn('ghost-btn album-collect-btn', albumCollected && 'is-collected')}
              aria-pressed={albumCollected}
              onClick={() =>
                toggleAlbumLike({
                  id,
                  name: title,
                  cover: album.cover,
                  artistName: albumArtistName,
                  songs
                })
              }
            >
              <Heart size={16} fill={albumCollected ? 'currentColor' : 'none'} />
              {albumCollected ? '已收藏专辑' : '收藏专辑'}
            </button>
            <button className="ghost-btn" disabled={!songs.length} onClick={() => addToQueue(songs, false)}>
              <ListPlus size={16} />
              加入队列
            </button>
          </div>
        </div>
      </div>

      {/* ===== Tab 栏 ===== */}
      <div className="album-tabs">
        <button
          className={cn('tab', tab === 'songs' && 'is-active')}
          onClick={() => setTab('songs')}
        >
          歌曲
          <small>{songs.length}</small>
        </button>
        <button
          className={cn('tab', tab === 'info' && 'is-active')}
          onClick={() => setTab('info')}
        >
          专辑信息
        </button>
      </div>

      {/* ===== 歌曲列表 ===== */}
      {tab === 'songs' &&
        (songs.length ? (
          <>
            <div className="album-tracklist">
              {visibleSongs.map((song, i) => {
              const liked = isLiked(song)
              return (
                <div
                  key={song.id}
                  className={cn('album-track', inQueue(song) && 'in-queue')}
                >
                  <button
                    className="track-play"
                    aria-label={`播放 ${song.name}`}
                    onClick={() => playSongs(songs, i)}
                  >
                    <Play size={14} fill="currentColor" />
                  </button>
                  <button
                    className={cn('track-like', liked && 'is-liked')}
                    aria-label={liked ? '取消收藏' : '收藏'}
                    onClick={() => toggleLike(song)}
                  >
                    <Heart size={14} fill={liked ? 'currentColor' : 'none'} />
                  </button>
                  <button
                    className="track-queue"
                    aria-label="加入队列"
                    onClick={() => {
                      addToQueue([song], false)
                    }}
                  >
                    <ListPlus size={14} />
                  </button>
                  <div
                    className="track-main"
                    role="button"
                    tabIndex={0}
                    onClick={() => playSongs(songs, i)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') playSongs(songs, i)
                    }}
                  >
                    <span className="track-num">{String(i + 1).padStart(2, '0')}</span>
                    <div className="track-name-wrap">
                      <span className="track-name">{song.name}</span>
                      {liked && <Heart size={11} className="track-liked-icon" />}
                    </div>
                    {song.fee !== undefined && song.fee > 0 && (
                      <span className="vip-tag">VIP</span>
                    )}
                  </div>
                  <div className="track-artists">
                    {song.artists.map((a) => a.name).join(' / ')}
                  </div>
                  <div className="track-duration">{formatTime(song.duration)}</div>
                </div>
              )
            })}
            </div>
            <LoadMoreBar
              loaded={loadedTracks}
              total={trackTotal}
              hasMore={tracksHasMore}
              onLoadMore={loadMoreTracks}
              unit="首"
            />
          </>
        ) : (
          <NoCopyright detail="该专辑暂无可播放曲目（第三方接口无版权数据）" />
        ))}

      {/* ===== 专辑信息 ===== */}
      {tab === 'info' && (
        <section className="section album-info-tab">
          <div className="album-info-rows">
            {publishDate && (
              <div className="info-row">
                <span className="info-label">发行日期</span>
                <span className="info-value">{publishDate}</span>
              </div>
            )}
            {album.company && (
              <div className="info-row">
                <span className="info-label">唱片公司</span>
                <span className="info-value">{album.company}</span>
              </div>
            )}
            {album.artists.length > 0 && (
              <div className="info-row">
                <span className="info-label">艺人</span>
                <span className="info-value">
                  {album.artists.map((a) => a.name).join(' / ')}
                </span>
              </div>
            )}
            <div className="info-row">
              <span className="info-label">曲目数量</span>
              <span className="info-value">{songs.length} 首</span>
            </div>
          </div>

          {album.description && (
            <div className="album-desc-block">
              <h3>专辑介绍</h3>
              <p>{album.description}</p>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
