import { Clock3, Play, Search, Sparkles, TrendingUp } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlbumCard, ArtistCard, EmptyState, PageLoading, PlaylistCard } from '../components/Cards'
import SongTable from '../components/SongTable'
import { playSongs } from '../player'
import { useAppStore } from '../store'
import type { SearchResult } from '../types'
import { cn, formatCount } from '../utils'

type SearchTab = 'songs' | 'artists' | 'albums' | 'playlists'

const HOT_KEYWORDS = [
  '周杰伦',
  '林俊杰',
  '邓紫棋',
  '陈奕迅',
  '孙燕姿',
  '五月天',
  '毛不易',
  '薛之谦',
  '王菲',
  '张学友',
  '华语流行',
  '深夜电台',
  '轻音乐',
  '说唱'
]

const QUICK_ENTRIES = [
  { key: 'foryou', title: '猜你喜欢', desc: '根据听歌行为生成', icon: Sparkles },
  { key: 'radio', title: '私人电台', desc: '不设终点地听下去', icon: TrendingUp },
  { key: 'daily', title: '每日30首', desc: '每天更新一次', icon: Clock3 }
] as const

export default function SearchPage() {
  const activeRoute = useAppStore((state) => state.navStack[state.navIndex])
  const navigate = useAppStore((state) => state.navigate)
  const keyword = activeRoute.page === 'search' ? activeRoute.keyword?.trim() || '' : ''
  const [tab, setTab] = useState<SearchTab>('songs')
  const [result, setResult] = useState<SearchResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [recent, setRecent] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('bd-search-history')
      return raw ? (JSON.parse(raw) as string[]) : []
    } catch {
      return []
    }
  })
  const requestId = useRef(0)

  useEffect(() => {
    setTab('songs')
  }, [keyword])

  useEffect(() => {
    if (!keyword) {
      setResult(null)
      setError('')
      setLoading(false)
      return
    }
    const id = ++requestId.current
    setLoading(true)
    setError('')
    void window.bdMusic
      .search(keyword)
      .then((data) => {
        if (id !== requestId.current) return
        setResult(data)
        setRecent((previous) => {
          const next = [keyword, ...previous.filter((item) => item !== keyword)].slice(0, 8)
          localStorage.setItem('bd-search-history', JSON.stringify(next))
          return next
        })
      })
      .catch(() => {
        if (id === requestId.current) setError('搜索失败，请检查网络后重试')
      })
      .finally(() => {
        if (id === requestId.current) setLoading(false)
      })
  }, [keyword])

  const counts = useMemo(
    () => ({
      songs: result?.songs.length || 0,
      artists: result?.artists.length || 0,
      albums: result?.albums.length || 0,
      playlists: result?.playlists.length || 0
    }),
    [result]
  )

  if (!keyword) {
    return (
      <div className="page search-page">
        <div className="page-head">
          <div>
            <span className="eyebrow">
              <Search size={14} />
              DISCOVER
            </span>
            <h1>发现音乐</h1>
            <p>搜索歌曲、歌手或专辑，也可以从下面的热门里挑一个</p>
          </div>
        </div>

        <section className="section">
          <div className="section-head">
            <div className="section-title-wrap">
              <h2>热门搜索</h2>
              <span className="section-sub">大家都在听</span>
            </div>
          </div>
          <div className="hot-keywords">
            {HOT_KEYWORDS.map((item, index) => (
              <button
                key={item}
                className={cn('hot-keyword', index < 4 && 'is-hot')}
                onClick={() => navigate({ page: 'search', keyword: item })}
              >
                {index < 4 && <TrendingUp size={13} />}
                {item}
              </button>
            ))}
          </div>
        </section>

        {recent.length > 0 && (
          <section className="section">
            <div className="section-head">
              <div className="section-title-wrap">
                <h2>最近搜索</h2>
              </div>
              <button
                className="text-btn"
                onClick={() => {
                  localStorage.removeItem('bd-search-history')
                  setRecent([])
                }}
              >
                清空
              </button>
            </div>
            <div className="hot-keywords">
              {recent.map((item) => (
                <button key={item} className="hot-keyword" onClick={() => navigate({ page: 'search', keyword: item })}>
                  <Clock3 size={13} />
                  {item}
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="section">
          <div className="section-head">
            <div className="section-title-wrap">
              <h2>换种方式听</h2>
            </div>
          </div>
          <div className="quick-grid">
            {QUICK_ENTRIES.map((entry) => {
              const Icon = entry.icon
              return (
                <button key={entry.key} className="quick-card" onClick={() => navigate({ page: entry.key })}>
                  <span className="quick-icon">
                    <Icon size={20} />
                  </span>
                  <span>
                    <strong>{entry.title}</strong>
                    <small>{entry.desc}</small>
                  </span>
                  <Play size={16} className="quick-play" />
                </button>
              )
            })}
          </div>
        </section>
      </div>
    )
  }

  const tabs: Array<{ key: SearchTab; label: string; count: number }> = [
    { key: 'songs', label: '单曲', count: counts.songs },
    { key: 'artists', label: '歌手', count: counts.artists },
    { key: 'albums', label: '专辑', count: counts.albums },
    { key: 'playlists', label: '歌单', count: counts.playlists }
  ]

  return (
    <div className="page search-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <Search size={14} />
            SEARCH RESULT
          </span>
          <h1>
            搜索「{keyword}」
            {result?.source === 'vkeys' && <span className="badge badge-blue source-badge">备用音源</span>}
          </h1>
          <p>
            {loading
              ? '正在全网搜索…'
              : `共找到 ${counts.songs} 首歌曲、${counts.artists} 位歌手、${counts.albums} 张专辑`}
          </p>
        </div>
        {counts.songs > 0 && (
          <button className="primary-btn" onClick={() => playSongs(result?.songs || [], 0)}>
            <Play size={16} fill="currentColor" />
            播放全部
          </button>
        )}
      </div>

      <div className="tabs">
        {tabs.map((item) => (
          <button
            key={item.key}
            className={cn('tab', tab === item.key && 'is-active')}
            onClick={() => setTab(item.key)}
          >
            {item.label}
            {item.count > 0 && <small>{formatCount(item.count)}</small>}
          </button>
        ))}
      </div>

      {loading ? (
        <PageLoading rows={8} />
      ) : error ? (
        <EmptyState
          title="搜索失败"
          description={error}
          action={
            <button className="primary-btn" onClick={() => navigate({ page: 'search', keyword })}>
              重试
            </button>
          }
        />
      ) : !result || (!counts.songs && !counts.artists && !counts.albums && !counts.playlists) ? (
        <EmptyState
          title="没有找到相关内容"
          description="试试更换关键词，或者检查一下网络连接"
          action={
            <button className="primary-btn" onClick={() => navigate({ page: 'search' })}>
              返回发现页
            </button>
          }
        />
      ) : (
        <section className="section search-results">
          {tab === 'songs' && (
            <SongTable songs={result.songs} showAlbum emptyText="没有找到歌曲，换个关键词试试" />
          )}
          {tab === 'artists' && (
            <div className="card-grid artist-grid">
              {result.artists.map((artist) => (
                <ArtistCard key={artist.id} item={artist} />
              ))}
              {!result.artists.length && <EmptyState title="没有找到歌手" />}
            </div>
          )}
          {tab === 'albums' && (
            <div className="card-grid">
              {result.albums.map((album) => (
                <AlbumCard key={album.id} item={album} />
              ))}
              {!result.albums.length && <EmptyState title="没有找到专辑" />}
            </div>
          )}
          {tab === 'playlists' && (
            <div className="card-grid">
              {result.playlists.map((playlist) => (
                <PlaylistCard key={playlist.id} item={playlist} />
              ))}
              {!result.playlists.length && <EmptyState title="没有找到歌单" />}
            </div>
          )}
        </section>
      )}
    </div>
  )
}
