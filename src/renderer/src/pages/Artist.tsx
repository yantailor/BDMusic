import { CalendarDays, Disc3, ListPlus, Music2, Play, Star, UserRound } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { playArtistById } from '../actions'
import { AlbumCard, EmptyState, NoCopyright, PageLoading } from '../components/Cards'
import Cover from '../components/Cover'
import SongTable, { SongGrid } from '../components/SongTable'
import { useAppStore } from '../store'
import type { AlbumSummary, ArtistPageData } from '../types'
import { cn, formatCount } from '../utils'

type ArtistTab = 'featured' | 'songs' | 'albums' | 'detail'
type AlbumFilter = 'all' | 'studio' | 'ep' | 'live'
type AlbumSort = 'newest' | 'hottest'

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

function fmtDate(ts?: number): string {
  if (!ts) return ''
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function ArtistPage() {
  const route = useAppStore((state) => state.navStack[state.navIndex])
  const navigate = useAppStore((state) => state.navigate)
  const id = route.id || ''
  const [data, setData] = useState<ArtistPageData | null>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<ArtistTab>('featured')
  const [albumFilter, setAlbumFilter] = useState<AlbumFilter>('all')
  const [albumSort, setAlbumSort] = useState<AlbumSort>('newest')

  useEffect(() => {
    if (!id) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setTab('featured')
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

  if (loading) return <PageLoading rows={12} />

  const artist = data?.artist || null
  const name = artist?.name || route.title || '未知歌手'
  const available = Boolean(data?.available && artist)

  const tabs: Array<{ key: ArtistTab; label: string; count?: number }> = [
    { key: 'featured', label: '精选' },
    { key: 'songs', label: '歌曲', count: artist?.musicSize ?? data?.songs.length },
    { key: 'albums', label: '专辑', count: artist?.albumSize ?? data?.albums.length },
    { key: 'detail', label: '详情' }
  ]

  return (
    <div className="page artist-page">
      {/* ===== 顶部 Hero ===== */}
      <div className="artist-head">
        <div
          className="artist-head-bg"
          style={artist?.picUrl ? { backgroundImage: `url("${artist.picUrl}")` } : undefined}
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
        <NoCopyright detail="第三方接口暂未返回该歌手的详细信息，请稍后再试或搜索其他歌手" />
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
            <NoCopyright detail="第三方接口暂未返回精选歌曲" />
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
                共 {artist?.musicSize ?? data?.songs.length ?? 0} 首
              </span>
            </div>
            {Boolean(data?.songs.length) && (
              <button
                className="primary-btn"
                onClick={() => void playArtistById(id, data?.songs)}
              >
                <Play size={15} fill="currentColor" />
                播放全部
              </button>
            )}
          </div>
          <SongTable
            songs={data?.songs || []}
            showAlbum
            emptyText="暂无歌曲"
          />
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
            <NoCopyright detail={albumFilter === 'all' ? '该歌手暂无可展示的专辑' : '该分类下暂无专辑'} />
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
