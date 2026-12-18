import { Clock3, Play, Search, Sparkles, TrendingUp } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlbumCard, ArtistCard, EmptyState, PageLoading, PlaylistCard } from '../components/Cards'
import SongTable, { LoadMoreBar } from '../components/SongTable'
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

/** 各 Tab 每次远程翻页的数量 */
const PAGE_SIZE: Record<SearchTab, number> = { songs: 50, artists: 24, albums: 24, playlists: 24 }

/** 追加一页结果并按 id 去重（接口排序抖动时会返回少量重复项） */
function mergeById<T extends { id: string }>(prev: T[], next: T[]): T[] {
  const seen = new Set(prev.map((item) => item.id))
  const merged = [...prev]
  for (const item of next) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    merged.push(item)
  }
  return merged
}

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
  // 各 Tab 的翻页请求谓词独立，切 Tab 时不会互相卡住自动加载
  const loadingRef = useRef<Set<SearchTab>>(new Set())
  const [loadingTabs, setLoadingTabs] = useState<SearchTab[]>([])
  const playAllToken = useRef(0)

  const markLoading = (target: SearchTab, value: boolean): void => {
    if (value) loadingRef.current.add(target)
    else loadingRef.current.delete(target)
    setLoadingTabs(Array.from(loadingRef.current))
  }

  useEffect(() => {
    setTab('songs')
    // 换关键词时重置分页状态，避免把上一个关键词的进度带进新结果
    loadingRef.current = new Set()
    setLoadingTabs([])
    playAllToken.current += 1
    if (!keyword) {
      requestId.current += 1
      setResult(null)
      setError('')
      setLoading(false)
      return
    }
    const id = ++requestId.current
    setLoading(true)
    setError('')
    setResult(null)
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

  /** 各分类的真实总数：来自接口，未加载完也可以继续翻页 */
  const totals = useMemo<Record<SearchTab, number>>(
    () => ({
      // 兜底旧版缓存里没有 total 字段的搜索结果
      songs: result?.songsTotal || result?.songs.length || 0,
      artists: result?.artistsTotal || result?.artists.length || 0,
      albums: result?.albumsTotal || result?.albums.length || 0,
      playlists: result?.playlistsTotal || result?.playlists.length || 0
    }),
    [result]
  )

  /** 加载某一 Tab 的下一页 */
  const loadMore = async (target: SearchTab): Promise<void> => {
    if (!result || loadingRef.current.has(target)) return
    const offset = result[target].length
    const total = totals[target]
    if (offset >= total) return
    const seq = requestId.current
    markLoading(target, true)
    try {
      if (target === 'songs') {
        const page = await window.bdMusic.searchSongs(keyword, offset, PAGE_SIZE.songs)
        if (seq !== requestId.current) return
        setResult((prev) => {
          if (!prev) return prev
          const songs = mergeById(prev.songs, page.songs)
          // 一页全是重复项说明已经翻到底，把总数对齐到实际数量，避免无限加载
          const songsTotal =
            songs.length > prev.songs.length ? Math.max(page.total, songs.length) : songs.length
          return { ...prev, songs, songsTotal }
        })
      } else if (target === 'artists') {
        const page = await window.bdMusic.searchArtists(keyword, offset, PAGE_SIZE.artists)
        if (seq !== requestId.current) return
        setResult((prev) => {
          if (!prev) return prev
          const artists = mergeById(prev.artists, page.artists)
          const artistsTotal =
            artists.length > prev.artists.length ? Math.max(page.total, artists.length) : artists.length
          return { ...prev, artists, artistsTotal }
        })
      } else if (target === 'albums') {
        const page = await window.bdMusic.searchAlbums(keyword, offset, PAGE_SIZE.albums)
        if (seq !== requestId.current) return
        setResult((prev) => {
          if (!prev) return prev
          const albums = mergeById(prev.albums, page.albums)
          const albumsTotal =
            albums.length > prev.albums.length ? Math.max(page.total, albums.length) : albums.length
          return { ...prev, albums, albumsTotal }
        })
      } else {
        const page = await window.bdMusic.searchPlaylists(keyword, offset, PAGE_SIZE.playlists)
        if (seq !== requestId.current) return
        setResult((prev) => {
          if (!prev) return prev
          const playlists = mergeById(prev.playlists, page.playlists)
          const playlistsTotal =
            playlists.length > prev.playlists.length
              ? Math.max(page.total, playlists.length)
              : playlists.length
          return { ...prev, playlists, playlistsTotal }
        })
      }
    } catch {
      // 保留已加载内容，底部按钮可再次重试
    } finally {
      if (seq === requestId.current) markLoading(target, false)
    }
  }

  /**
   * 播放全部：先用当前已加载的歌曲开播，再在后台逐页补齐队列，
   * 保证「播放全部」覆盖接口返回的全部歌曲，而不只是当前这一页。
   */
  const playAll = async (): Promise<void> => {
    if (!result || !result.songs.length) return
    const store = useAppStore.getState()
    const token = ++playAllToken.current
    const seq = requestId.current
    const first = result.songs
    playSongs(first, 0)
    const total = Math.max(totals.songs, first.length)
    if (first.length >= total) {
      store.showToast(`开始播放「${keyword}」的 ${first.length} 首歌曲`)
      return
    }
    store.showToast(`开始播放，正在后台载入全部 ${total} 首…`)
    const anchor = first[0].id
    const added = new Set(first.map((song) => song.id))
    let offset = first.length
    while (offset < total) {
      const page = await window.bdMusic
        .searchSongs(keyword, offset, PAGE_SIZE.songs)
        .catch(() => null)
      if (token !== playAllToken.current || seq !== requestId.current) return
      if (!page) {
        store.showToast(`已载入 ${added.size} 首，剩余歌曲载入失败`)
        return
      }
      const latest = useAppStore.getState()
      // 队列已被用户换成别的歌单时停止补全，避免污染当前播放
      if (latest.queue[0]?.id !== anchor) return
      const fresh = page.songs.filter((song) => !added.has(song.id))
      for (const song of fresh) added.add(song.id)
      if (fresh.length) latest.appendQueue(fresh)
      if (!page.songs.length || !page.hasMore) break
      offset += page.songs.length
    }
    if (token === playAllToken.current) {
      const latest = useAppStore.getState()
      if (latest.queue[0]?.id === anchor) latest.showToast(`已将全部 ${added.size} 首加入播放队列`)
    }
  }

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
    { key: 'songs', label: '单曲', count: totals.songs },
    { key: 'artists', label: '歌手', count: totals.artists },
    { key: 'albums', label: '专辑', count: totals.albums },
    { key: 'playlists', label: '歌单', count: totals.playlists }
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
              : `共找到 ${formatCount(totals.songs)} 首歌曲、${formatCount(totals.artists)} 位歌手、${formatCount(totals.albums)} 张专辑、${formatCount(totals.playlists)} 个歌单`}
          </p>
        </div>
        {(result?.songs.length ?? 0) > 0 && (
          <button className="primary-btn" onClick={() => void playAll()}>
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
      ) : !result || (!totals.songs && !totals.artists && !totals.albums && !totals.playlists) ? (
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
            <>
              <SongTable songs={result.songs} showAlbum emptyText="没有找到歌曲，换个关键词试试" />
              <LoadMoreBar
                loaded={result.songs.length}
                total={totals.songs}
                hasMore={result.songs.length < totals.songs}
                loading={loadingTabs.includes('songs')}
                onLoadMore={() => void loadMore('songs')}
                unit="首"
              />
            </>
          )}
          {tab === 'artists' && (
            <>
              <div className="card-grid artist-grid">
                {result.artists.map((artist) => (
                  <ArtistCard key={artist.id} item={artist} />
                ))}
                {!result.artists.length && <EmptyState title="没有找到歌手" />}
              </div>
              <LoadMoreBar
                loaded={result.artists.length}
                total={totals.artists}
                hasMore={result.artists.length < totals.artists}
                loading={loadingTabs.includes('artists')}
                onLoadMore={() => void loadMore('artists')}
                unit="位"
              />
            </>
          )}
          {tab === 'albums' && (
            <>
              <div className="card-grid">
                {result.albums.map((album) => (
                  <AlbumCard key={album.id} item={album} />
                ))}
                {!result.albums.length && <EmptyState title="没有找到专辑" />}
              </div>
              <LoadMoreBar
                loaded={result.albums.length}
                total={totals.albums}
                hasMore={result.albums.length < totals.albums}
                loading={loadingTabs.includes('albums')}
                onLoadMore={() => void loadMore('albums')}
                unit="张"
              />
            </>
          )}
          {tab === 'playlists' && (
            <>
              <div className="card-grid">
                {result.playlists.map((playlist) => (
                  <PlaylistCard key={playlist.id} item={playlist} />
                ))}
                {!result.playlists.length && <EmptyState title="没有找到歌单" />}
              </div>
              <LoadMoreBar
                loaded={result.playlists.length}
                total={totals.playlists}
                hasMore={result.playlists.length < totals.playlists}
                loading={loadingTabs.includes('playlists')}
                onLoadMore={() => void loadMore('playlists')}
                unit="个"
              />
            </>
          )}
        </section>
      )}
    </div>
  )
}
