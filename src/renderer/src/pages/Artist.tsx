import { CalendarDays, Disc3, ListPlus, Music2, Play, Star, UserRound, UserRoundCheck } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { playAllWithQueueFill, playArtistById } from '../actions'
import { AlbumCard, EmptyState, NoCopyright, PageLoading } from '../components/Cards'
import Cover from '../components/Cover'
import SongTable, { LoadMoreBar, SongGrid, useProgressiveList } from '../components/SongTable'
import { useAppStore } from '../store'
import type { AlbumSummary, ArtistPageData, Song } from '../types'
import { cn, coverCacheUrl, formatCount } from '../utils'

type ArtistTab = 'featured' | 'songs' | 'albums' | 'detail'
type AlbumFilter = 'all' | 'studio' | 'ep' | 'live'
type AlbumSort = 'newest' | 'hottest'

/** 歌手歌曲每页拉取数量（第三方接口单页上限 100） */
const SONGS_PAGE_SIZE = 100

const ALBUM_FILTERS: Array<{ key: AlbumFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'studio', label: '录音室专辑' },
  { key: 'ep', label: 'EP / 单曲' },
  { key: 'live', label: '现场专辑' }
]

function classifyAlbumFilter(a: AlbumSummary): AlbumFilter {
  const t = (a.type || '').toLowerCase()
  const sub = (a.subType || '').toLowerCase()
  if (sub.includes('现场') || t.includes('live')) return 'live'
  if (t === 'ep' || t === 'single') return 'ep'
  if (t === '专辑' || t === 'album') return 'studio'
  return 'all'
}

export default function ArtistPage() {
  const route = useAppStore((state) => state.navStack[state.navIndex])
  const navigate = useAppStore((state) => state.navigate)
  const artistFollows = useAppStore((state) => state.artistFollows)
  const toggleArtistFollow = useAppStore((state) => state.toggleArtistFollow)
  const id = route.id || ''
  const [data, setData] = useState<ArtistPageData | null>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<ArtistTab>('featured')
  const [albumFilter, setAlbumFilter] = useState<AlbumFilter>('all')
  const [albumSort, setAlbumSort] = useState<AlbumSort>('newest')

  // 歌曲 Tab 的数据按页累积，和歌手基本信息分开加载
  const [songs, setSongs] = useState<Song[]>([])
  const [songsTotal, setSongsTotal] = useState(0)
  const [songsHasMore, setSongsHasMore] = useState(false)
  const [songsLoading, setSongsLoading] = useState(false)
  const [songsError, setSongsError] = useState('')
  const songsRef = useRef<Song[]>([])
  const songsSeq = useRef(0)
  const songsInFlight = useRef(false)
  const songsLoadedFor = useRef('')
  const playAllSeq = useRef(0)

  useEffect(() => {
    if (!id) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setTab('featured')
    // 换歌手时清空上一个歌手的歌曲分页状态
    songsSeq.current += 1
    playAllSeq.current += 1
    songsInFlight.current = false
    songsLoadedFor.current = ''
    songsRef.current = []
    setSongs([])
    setSongsTotal(0)
    setSongsHasMore(false)
    setSongsError('')
    setSongsLoading(false)
    void window.bdMusic
      .getArtist(id)
      .then((result) => {
        if (!cancelled) setData(result)
      })
      .catch(() => {
        if (!cancelled) setData({ artist: null, songs: [], albums: [], available: false })
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [id])

  const filteredAlbums = useMemo(() => {
    const albums = data?.albums || []
    let filtered = albums
    if (albumFilter !== 'all') {
      filtered = albums.filter((a) => {
        const c = classifyAlbumFilter(a)
        if (albumFilter === 'live') return c === 'live'
        if (albumFilter === 'ep') return c === 'ep'
        if (albumFilter === 'studio') return c === 'studio'
        return true
      })
    }
    if (albumSort === 'newest') {
      filtered = [...filtered].sort((a, b) => (b.publishTime || 0) - (a.publishTime || 0))
    } else {
      // 最热：优先有 size（曲目数）→ 发行日期作次排序
      filtered = [...filtered].sort((a, b) => {
        if ((b.size || 0) !== (a.size || 0)) return (b.size || 0) - (a.size || 0)
        return (b.publishTime || 0) - (a.publishTime || 0)
      })
    }
    return filtered
  }, [data?.albums, albumFilter, albumSort])

  // 歌曲列表会随翻页累计到上千首：先挂载前 80 行，切回本 Tab 时也从头分批
  const {
    visible: visibleSongs,
    loaded: loadedSongs,
    hasMore: songsLocalMore,
    loadMore: revealMoreSongs
  } = useProgressiveList(songs, 80, `${id}:${tab}`)

  const artist = data?.artist || null
  const name = artist?.name || route.title || '未知歌手'
  const available = Boolean(data?.available && artist)
  /** Hero 模糊背景走本地封面缓存，避免与头像重复下载 */
  const artistBackdrop = coverCacheUrl(artist?.picUrl)
  /** 歌曲总数：优先用歌曲接口返回的总数（更贴近真实可翻页数量） */
  const songsCount = songsTotal || artist?.musicSize || data?.songs?.length || 0
  const followed = artistFollows.some(
    (item) => (id ? item.id === id : item.name.toLowerCase() === name.toLowerCase())
  )

  /** 拉取一页歌曲；reset 表示从第一页重新开始（切换歌手 / 重试） */
  const loadSongsPage = async (reset = false): Promise<void> => {
    if (!id || songsInFlight.current) return
    songsInFlight.current = true
    const seq = reset ? ++songsSeq.current : songsSeq.current
    const offset = reset ? 0 : songsRef.current.length
    setSongsLoading(true)
    setSongsError('')
    try {
      const page = await window.bdMusic.getArtistSongs(id, offset, SONGS_PAGE_SIZE)
      if (seq !== songsSeq.current) return
      const merged = reset ? [] : [...songsRef.current]
      const seen = new Set(merged.map((song) => song.id))
      for (const song of page.songs) {
        if (seen.has(song.id)) continue
        seen.add(song.id)
        merged.push(song)
      }
      const total = Math.max(page.total, merged.length)
      songsRef.current = merged
      songsLoadedFor.current = id
      setSongs(merged)
      setSongsTotal(total)
      setSongsHasMore(page.hasMore && merged.length < total)
    } catch {
      if (seq === songsSeq.current) setSongsError('歌曲列表加载失败，请稍后重试')
    } finally {
      if (seq === songsSeq.current) {
        setSongsLoading(false)
        songsInFlight.current = false
      }
    }
  }

  /** 底部加载更多：先放出已累计的行，行全部露出后再拉下一页，点击总有可见变化 */
  const loadMoreSongs = async (): Promise<void> => {
    if (songsLocalMore) {
      revealMoreSongs()
      return
    }
    if (!songsHasMore) return
    await loadSongsPage(false)
    revealMoreSongs()
  }

  // 切到「歌曲」Tab 时才拉第一页
  useEffect(() => {
    if (tab !== 'songs' || loading || !available) return
    if (songsLoadedFor.current === id) return
    songsLoadedFor.current = id
    void loadSongsPage(true)
    // loadSongsPage 只依赖 id / ref，不需要进依赖数组
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, loading, available, id])

  /**
   * 播放全部：先用第一页立即开播，再在后台逐页补进播放队列，
   * 保证队列最终覆盖该歌手的全部歌曲（而不是当前已加载的几十首）。
   */
  const playAllSongs = async (): Promise<void> => {
    if (!id) return
    const store = useAppStore.getState()
    const token = ++playAllSeq.current
    let first = songsRef.current
    let total = songsCount
    if (!first.length) {
      try {
        const page = await window.bdMusic.getArtistSongs(id, 0, SONGS_PAGE_SIZE)
        if (token !== playAllSeq.current) return
        first = page.songs
        total = Math.max(page.total, first.length)
        songsRef.current = first
        songsLoadedFor.current = id
        setSongs(first)
        setSongsTotal(total)
        setSongsHasMore(page.hasMore && first.length < total)
      } catch {
        store.showToast('歌曲载入失败，请稍后重试')
        return
      }
    }
    total = Math.max(total, first.length)
    if (!first.length) {
      store.showToast('该歌手暂无可播放的歌曲')
      return
    }
    await playAllWithQueueFill({
      firstPage: first,
      total,
      fetchPage: (offset, limit) => window.bdMusic.getArtistSongs(id, offset, limit),
      pageSize: SONGS_PAGE_SIZE,
      isStale: () => token !== playAllSeq.current,
      isLatest: () => token === playAllSeq.current,
      allLoadedText: `开始播放「${name}」全部 ${first.length} 首`
    })
  }

  if (loading) return <PageLoading rows={12} />

  const tabs: Array<{ key: ArtistTab; label: string; count?: number }> = [
    { key: 'featured', label: '精选' },
    { key: 'songs', label: '歌曲', count: songsCount },
    { key: 'albums', label: '专辑', count: artist?.albumSize ?? data?.albums.length },
    { key: 'detail', label: '详情' }
  ]

  return (
    <div className="page artist-page">
      {/* ===== 顶部 Hero ===== */}
      <div className="artist-head">
        <div
          className="artist-head-bg"
          style={artistBackdrop ? { backgroundImage: `url("${artistBackdrop}")` } : undefined}
        />
        <div className="artist-head-shade" />
        <div className="artist-head-inner">
          <div className="artist-portrait-wrap">
            <Cover
              src={artist?.picUrl}
              alt={name}
              seed={id || name}
              className="artist-portrait"
              iconSize={46}
            />
          </div>
          <div className="artist-info">
            <span className="eyebrow">
              <UserRound size={14} />
              ARTIST
            </span>
            <h1>{name}</h1>

            {artist && (
              <div className="artist-facts">
                {artist.alias?.[0] && (
                  <span>
                    <em>外文名</em>
                    {artist.alias.join(' / ')}
                  </span>
                )}
                {artist.country && (
                  <span>
                    <em>国籍</em>
                    {artist.country}
                  </span>
                )}
                {typeof artist.fansCount === 'number' && (
                  <span>
                    <em>粉丝数</em>
                    {formatCount(artist.fansCount)}
                  </span>
                )}
              </div>
            )}

            <div className="artist-actions">
              <button
                className="primary-btn"
                disabled={!data?.songs.length}
                onClick={() => void playArtistById(id, data?.songs)}
              >
                <Play size={16} fill="currentColor" />
                播放热门歌曲
              </button>
              <button
                className={cn('ghost-btn artist-follow-btn', followed && 'is-followed')}
                aria-pressed={followed}
                onClick={() =>
                  toggleArtistFollow({ id: artist?.id || id || undefined, name, picUrl: artist?.picUrl })
                }
              >
                {followed ? <UserRoundCheck size={16} /> : <UserRound size={16} />}
                {followed ? '已关注' : '关注'}
              </button>
              {available && (
                <button className="ghost-btn" onClick={() => navigate({ page: 'search', keyword: name })}>
                  <ListPlus size={16} />
                  搜索更多
                </button>
              )}
            </div>
          </div>
        </div>

        {/* ===== Tab 栏 ===== */}
        <div className="artist-tabs">
          {tabs.map((t) => (
            <button
              key={t.key}
              className={cn('tab', tab === t.key && 'is-active')}
              onClick={() => setTab(t.key)}
            >
              {t.label}
              {typeof t.count === 'number' && t.count > 0 && <small>{formatCount(t.count)}</small>}
            </button>
          ))}
        </div>
      </div>

      {!available && (
        <NoCopyright
          title="暂无歌手信息"
          detail="第三方接口暂未返回该歌手的详细信息，请稍后再试或搜索其他歌手"
        />
      )}

      {/* ===== 精选 Tab ===== */}
      {available && tab === 'featured' && (
        <section className="section">
          <div className="section-head">
            <div className="section-title-wrap">
              <h2>精选歌曲</h2>
              <span className="section-sub">{data?.songs.length ? '根据歌手主页热歌展示' : ''}</span>
            </div>
          </div>
          {data?.songs.length ? (
            <div className="song-grid-wrap">
              <SongGrid songs={data.songs.slice(0, 12)} emptyText="暂无精选歌曲" />
            </div>
          ) : (
            <NoCopyright title="暂无精选歌曲" detail="第三方接口暂未返回精选歌曲" />
          )}
        </section>
      )}

      {/* ===== 歌曲 Tab ===== */}
      {available && tab === 'songs' && (
        <section className="section">
          <div className="section-head">
            <div className="section-title-wrap">
              <h2>全部歌曲</h2>
              <span className="section-sub">
                {songs.length
                  ? `共 ${songsCount} 首 · 已加载 ${songs.length} 首`
                  : songsLoading
                    ? '正在读取歌曲列表…'
                    : `共 ${songsCount} 首`}
              </span>
            </div>
            {Boolean(songs.length) && (
              <button className="primary-btn" onClick={() => void playAllSongs()}>
                <Play size={15} fill="currentColor" />
                播放全部
              </button>
            )}
          </div>

          {songsError && !songs.length ? (
            <NoCopyright
              title="歌曲列表加载失败"
              detail={songsError}
              action={
                <button className="ghost-btn" onClick={() => void loadSongsPage(true)}>
                  重新加载
                </button>
              }
            />
          ) : (
            <>
              <SongTable
                songs={visibleSongs}
                context={songs}
                showAlbum
                emptyText={songsLoading ? '正在加载歌曲…' : '暂无歌曲'}
              />
              <LoadMoreBar
                loaded={loadedSongs}
                total={songsCount}
                hasMore={songsLocalMore || songsHasMore}
                loading={songsLoading}
                onLoadMore={() => void loadMoreSongs()}
                unit="首"
              />
            </>
          )}
        </section>
      )}

      {/* ===== 专辑 Tab ===== */}
      {available && tab === 'albums' && (
        <section className="section">
          <div className="section-head artist-album-head">
            <div className="section-title-wrap">
              <h2>全部专辑</h2>
              <span className="section-sub">
                共 {artist?.albumSize ?? data?.albums.length ?? 0} 张
              </span>
            </div>

            <div className="album-sort">
              <button
                className={cn('text-btn', albumSort === 'newest' && 'is-active')}
                onClick={() => setAlbumSort('newest')}
              >
                <CalendarDays size={13} />
                最新
              </button>
              <span className="sep" />
              <button
                className={cn('text-btn', albumSort === 'hottest' && 'is-active')}
                onClick={() => setAlbumSort('hottest')}
              >
                最热
              </button>
            </div>
          </div>

          <div className="album-sub-tabs">
            {ALBUM_FILTERS.map((f) => (
              <button
                key={f.key}
                className={cn('chip', albumFilter === f.key && 'is-active')}
                onClick={() => setAlbumFilter(f.key)}
              >
                {f.label}
              </button>
            ))}
          </div>

          {filteredAlbums.length ? (
            <div className="artist-album-grid">
              {filteredAlbums.map((album: AlbumSummary) => (
                <AlbumCard key={album.id} item={album} />
              ))}
            </div>
          ) : (
            <NoCopyright
              title="暂无专辑"
              detail={albumFilter === 'all' ? '该歌手暂无可展示的专辑' : '该分类下暂无专辑'}
            />
          )}
        </section>
      )}

      {/* ===== 详情 Tab ===== */}
      {available && tab === 'detail' && (
        <section className="section">
          <div className="section-head">
            <div className="section-title-wrap">
              <h2>歌手详情</h2>
            </div>
          </div>

          <div className="artist-detail">
            <div className="artist-stats">
              <div>
                <strong>{artist?.musicSize ?? '—'}</strong>
                <span>歌曲</span>
              </div>
              <div>
                <strong>{artist?.albumSize ?? '—'}</strong>
                <span>专辑</span>
              </div>
              <div>
                <strong>{artist?.mvSize ?? '—'}</strong>
                <span>MV</span>
              </div>
              <div>
                <strong>
                  {artist?.fansCount ? formatCount(artist.fansCount) : '—'}
                </strong>
                <span>粉丝</span>
              </div>
            </div>

            {artist?.briefDesc?.trim() ? (
              <p>{artist.briefDesc.trim()}</p>
            ) : (
              <p>暂无歌手介绍，第三方接口没有返回该歌手的简介。</p>
            )}
          </div>

          <div className="artist-detail-actions">
            <button
              className="ghost-btn"
              onClick={() => navigate({ page: 'search', keyword: name })}
            >
              <Music2 size={15} />
              搜索相关歌曲
            </button>
            {filteredAlbums.length > 0 && (
              <button
                className="ghost-btn"
                onClick={() => navigate({ page: 'album', id: filteredAlbums[0].id, title: filteredAlbums[0].name })}
              >
                <Disc3 size={15} />
                查看最新专辑
              </button>
            )}
          </div>
        </section>
      )}

      {!data && (
        <EmptyState
          title="歌手信息加载失败"
          description="请检查网络后重试"
          action={
            <button className="primary-btn" onClick={() => navigate({ page: 'search', keyword: name })}>
              搜索歌曲
            </button>
          }
        />
      )}
    </div>
  )
}
