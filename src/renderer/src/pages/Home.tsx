import { ArrowRight, ListPlus, Play, Radio, RefreshCw, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { playPlaylistById } from '../actions'
import Cover from '../components/Cover'
import { ChartCard, EmptyState, PageLoading, PlaylistCard, SectionHead } from '../components/Cards'
import { SongGrid } from '../components/SongTable'
import SkeuoHome from '../components/SkeuoHome'
import { buildTasteProfile, useAppStore } from '../store'
import type { HomeData } from '../types'
import { coverCacheUrl, formatCount } from '../utils'

function greeting(): string {
  const hour = new Date().getHours()
  if (hour < 6) return '夜深了'
  if (hour < 12) return '早上好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

export default function HomePage() {
  const navigate = useAppStore((state) => state.navigate)
  const theme = useAppStore((state) => state.theme)
  const username = useAppStore((state) => state.username)
  const [data, setData] = useState<HomeData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // 每次「换一批灵感」递增，透传给主进程换缓存键与推荐池
  const batchRef = useRef(0)
  // 连点刷新时只认最后一次请求，旧响应直接丢弃
  const requestId = useRef(0)

  const load = async (): Promise<void> => {
    const id = ++requestId.current
    setLoading(true)
    setError('')
    try {
      const profile = buildTasteProfile(useAppStore.getState())
      const result = await window.bdMusic.getHome(profile, batchRef.current)
      if (id !== requestId.current) return
      setData(result)
      if (!result.hero && !result.playlists.length && !result.daily.length) {
        setError('内容加载失败，请检查网络后重试')
      }
    } catch {
      if (id === requestId.current) setError('内容加载失败，请检查网络后重试')
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }

  /** 换一批：推进批次号后再请求，避免命中上一批缓存 */
  const refresh = (): void => {
    batchRef.current += 1
    void load()
  }

  useEffect(() => {
    void load()
  }, [])

  if (theme === 'skeuo') {
    return <SkeuoHome data={data} loading={loading} error={error} onReload={refresh} />
  }

  if (loading && !data) return <PageLoading rows={9} />

  if (error && !data) {
    return (
      <div className="page">
        <EmptyState
          title="暂时没有加载出来"
          description={error}
          action={
            <button className="primary-btn" onClick={() => void load()}>
              重新加载
            </button>
          }
        />
      </div>
    )
  }

  const hero = data?.hero
  const heroCover = hero?.cover || data?.daily[0]?.picUrl
  /** 首屏模糊背景复用本地封面缓存，避免与封面卡片重复下载 */
  const heroBackdrop = coverCacheUrl(heroCover)
  const heroDescription =
    hero?.description?.replace(/\s+/g, ' ').slice(0, 70) ||
    '把你的听歌口味交给算法，今天也听点不一样的。'

  return (
    <div className="page home-page">
      <div className="page-head home-head">
        <div>
          <span className="eyebrow">
            <Sparkles size={14} />
            Hi，{username || greeting()}
          </span>
          <h1>今日为你推荐</h1>
          <p>
            {data?.dailyDate || ''} · 已根据你的听歌记录生成 {data?.daily.length || 0} 首今日精选
          </p>
        </div>
        <button className="ghost-btn" onClick={refresh} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : ''} />
          换一批灵感
        </button>
      </div>

      <section className="hero-grid">
        <div className="hero-main">
          {heroBackdrop && <div className="hero-bg" style={{ backgroundImage: `url("${heroBackdrop}")` }} />}
          <div className="hero-shade" />
          <div className="hero-content">
            <span className="hero-eyebrow">
              <Sparkles size={14} />
              今日为你推荐
            </span>
            <h2 className="hero-title">{hero?.name || '从今天开始，听点喜欢的'}</h2>
            <p className="hero-desc">{heroDescription}</p>
            <div className="hero-meta">
              {typeof hero?.trackCount === 'number' && <span>{hero.trackCount} 首</span>}
              {typeof hero?.playCount === 'number' && <span>{formatCount(hero.playCount)} 次播放</span>}
              <span>多源音源保障</span>
            </div>
            <div className="hero-actions">
              <button
                className="hero-play"
                onClick={() =>
                  hero ? void playPlaylistById(hero.id, hero.id === 'daily' ? data?.daily : undefined) : void load()
                }
              >
                <Play size={18} fill="currentColor" />
                立即播放
              </button>
              <button
                className="ghost-btn light"
                onClick={() =>
                  hero
                    ? navigate({ page: 'playlist', id: hero.id, title: hero.name })
                    : navigate({ page: 'search' })
                }
              >
                查看歌单
                <ArrowRight size={15} />
              </button>
            </div>
          </div>
          <div className="hero-art">
            <Cover src={heroCover} alt={hero?.name || '今日推荐'} seed={hero?.id} className="hero-art-cover" iconSize={40} />
            <button
              className="hero-art-play"
              aria-label="播放"
              onClick={() => hero && void playPlaylistById(hero.id, hero.id === 'daily' ? data?.daily : undefined)}
            >
              <Play size={22} fill="currentColor" />
            </button>
          </div>
        </div>

        <button
          className="mini-card mini-daily"
          onClick={() => navigate({ page: 'daily' })}
          onDoubleClick={() => void playPlaylistById('daily', data?.daily)}
        >
          <span className="mini-eyebrow">DAILY 30</span>
          <h3>每日30首</h3>
          <p>按你的口味，每天更新</p>
          <span className="mini-icon">
            <Sparkles size={22} />
          </span>
          <span className="mini-play">
            <Play size={16} fill="currentColor" />
          </span>
        </button>

        <button className="mini-card mini-radio" onClick={() => navigate({ page: 'radio' })}>
          <span className="mini-eyebrow">PRIVATE RADIO</span>
          <h3>私人电台</h3>
          <p>不设终点，一直听下去</p>
          <span className="mini-icon">
            <Radio size={22} />
          </span>
          <span className="mini-play">
            <Play size={16} fill="currentColor" />
          </span>
        </button>
      </section>

      <section className="section">
        <SectionHead
          title="猜你喜欢"
          subtitle={data?.recommendedSongs.length ? '根据你的听歌行为生成' : undefined}
          onMore={() => navigate({ page: 'foryou' })}
          moreText="换一批"
        />
        <SongGrid songs={data?.recommendedSongs || []} emptyText="多听几首歌，推荐会更懂你" />
      </section>

      {Boolean(data?.playlists.length) && (
        <section className="section">
          <SectionHead title="推荐歌单" subtitle="来自第三方接口" onMore={() => navigate({ page: 'search' })} />
          <div className="card-grid">
            {data?.playlists.slice(0, 12).map((item) => (
              <PlaylistCard key={item.id} item={item} />
            ))}
          </div>
        </section>
      )}

      {Boolean(data?.charts.length) && (
        <section className="section">
          <SectionHead title="热门榜单" onMore={() => navigate({ page: 'search' })} />
          <div className="chart-grid">
            {data?.charts.slice(0, 6).map((item) => (
              <ChartCard key={item.id} item={item} />
            ))}
          </div>
        </section>
      )}

      {Boolean(data?.newSongs.length) && (
        <section className="section">
          <SectionHead
            title="新歌速递"
            subtitle="刚刚上新的声音"
            onMore={() => navigate({ page: 'search', keyword: '新歌' })}
          />
          <SongGrid songs={data?.newSongs.slice(0, 9) || []} />
        </section>
      )}

      {Boolean(data?.daily.length) && (
        <section className="section">
          <SectionHead title="今日 30 首" subtitle="每天 00:00 更新" onMore={() => navigate({ page: 'daily' })} />
          <div className="daily-strip">
            <div className="daily-strip-cover">
              <Cover src={data?.daily[0]?.picUrl} alt="每日30首" seed={data?.dailyDate} className="daily-cover" />
              <button
                className="card-play"
                aria-label="播放每日30首"
                onClick={() => void playPlaylistById('daily', data?.daily)}
              >
                <Play size={20} fill="currentColor" />
              </button>
            </div>
            <div className="daily-strip-info">
              <h3>每天 30 首，刚刚好</h3>
              <p>{data?.dailyDate} 的推荐已就绪，共 {data?.daily.length} 首。</p>
              <div className="daily-strip-actions">
                <button className="primary-btn" onClick={() => void playPlaylistById('daily', data?.daily)}>
                  <Play size={16} fill="currentColor" />
                  播放全部
                </button>
                <button
                  className="ghost-btn"
                  onClick={() => {
                    if (data?.daily.length) {
                      useAppStore.getState().addToQueue(data.daily, false)
                    }
                  }}
                >
                  <ListPlus size={16} />
                  加入队列
                </button>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  )
}
