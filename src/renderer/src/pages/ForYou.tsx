import { Play, RefreshCw, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { EmptyState, PageLoading, SectionHead } from '../components/Cards'
import { SongGrid } from '../components/SongTable'
import { playSongs } from '../player'
import { buildTasteProfile, useAppStore } from '../store'
import type { RecommendResult } from '../types'

export default function ForYouPage() {
  const navigate = useAppStore((state) => state.navigate)
  const [result, setResult] = useState<RecommendResult | null>(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // 连点「换一批」时只认最后一次请求，旧响应直接丢弃
  const requestId = useRef(0)

  const load = async (targetPage: number): Promise<void> => {
    const id = ++requestId.current
    setLoading(true)
    setError('')
    try {
      const profile = buildTasteProfile(useAppStore.getState())
      const data = await window.bdMusic.getRecommend(profile, targetPage)
      if (id !== requestId.current) return
      setResult(data)
      setPage(targetPage)
    } catch {
      if (id === requestId.current) setError('推荐加载失败，请检查网络后重试')
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }

  useEffect(() => {
    void load(1)
  }, [])

  if (loading && !result) return <PageLoading rows={10} />

  if (error && !result) {
    return (
      <div className="page">
        <EmptyState
          title="推荐暂时走丢了"
          description={error}
          action={
            <button className="primary-btn" onClick={() => void load(1)}>
              重新加载
            </button>
          }
        />
      </div>
    )
  }

  const songs = result?.songs || []

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <Sparkles size={14} />
            个性化推荐
          </span>
          <h1>猜你喜欢</h1>
          <p>{result?.reason || '根据你的听歌行为实时生成'}</p>
        </div>
        <div className="head-actions">
          <button
            className="primary-btn"
            disabled={!songs.length}
            onClick={() => songs.length && playSongs(songs, 0)}
          >
            <Play size={16} fill="currentColor" />
            播放全部
          </button>
          <button className="ghost-btn" onClick={() => void load(page + 1)} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} />
            换一批
          </button>
        </div>
      </div>

      {result?.seeds?.length ? (
        <div className="seed-row">
          <span>口味种子</span>
          {result.seeds.map((seed) => (
            <button
              key={seed}
              className="seed-chip"
              onClick={() => navigate({ page: 'search', keyword: seed })}
            >
              {seed}
            </button>
          ))}
          <span className="seed-tip">多听、多喜欢，推荐会越来越准</span>
        </div>
      ) : (
        <div className="seed-row">
          <span className="seed-tip">还没有足够的听歌记录，先为你推荐一些热门好歌</span>
        </div>
      )}

      {result?.metrics && songs.length > 0 && (
        <div className="seed-row">
          <span>本批指标</span>
          <span className="seed-chip">歌手 {result.metrics.artistDiversity} 位</span>
          <span className="seed-chip">新面孔 {Math.round(result.metrics.novelty * 100)}%</span>
          <span className="seed-chip">音频特征覆盖 {Math.round(result.metrics.featureCoverage * 100)}%</span>
          {result.metrics.featureCoverage > 0 && (
            <span className="seed-chip">风格相似度 {result.metrics.audioSimilarityMedian.toFixed(2)}</span>
          )}
          <span className="seed-tip">跨歌手按风格 / 情绪 / 节奏挑选，不再只推同一位歌手</span>
        </div>
      )}

      <section className="section">
        <SectionHead title={`第 ${page} 批推荐`} subtitle={`${songs.length} 首`} />
        {songs.length ? (
          <SongGrid songs={songs} emptyText="暂时没有更多推荐了" />
        ) : (
          <EmptyState
            icon="spark"
            title="暂时没有更多推荐了"
            description="去搜索页找几首歌听一听，我们会更懂你"
            action={
              <button className="primary-btn" onClick={() => navigate({ page: 'search' })}>
                去发现音乐
              </button>
            }
          />
        )}
      </section>
    </div>
  )
}
