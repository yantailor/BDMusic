import { CalendarDays, ListPlus, Play, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { EmptyState, PageLoading } from '../components/Cards'
import Cover from '../components/Cover'
import SongTable from '../components/SongTable'
import { playSongs } from '../player'
import { buildTasteProfile, useAppStore } from '../store'
import type { Song } from '../types'

export default function DailyPage() {
  const addToQueue = useAppStore((state) => state.addToQueue)
  const [songs, setSongs] = useState<Song[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // 每次点「刷新」+1，主进程据此换一批结果
  const batchRef = useRef(0)
  // 连点刷新时只认最后一次请求，旧响应直接丢弃
  const requestId = useRef(0)

  const load = async (refresh = false): Promise<void> => {
    if (refresh) batchRef.current += 1
    const id = ++requestId.current
    setLoading(true)
    setError('')
    try {
      const data = await window.bdMusic.getDaily(buildTasteProfile(useAppStore.getState()), batchRef.current)
      if (id !== requestId.current) return
      setSongs(data)
      if (!data.length) setError('今日推荐暂时没有内容')
    } catch {
      if (id === requestId.current) setError('今日推荐加载失败，请检查网络')
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  if (loading && !songs.length) return <PageLoading rows={10} />

  const dateLabel = new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
    weekday: 'long'
  }).format(new Date())

  return (
    <div className="page">
      <div className="daily-head">
        <div className="daily-head-art">
          <Cover src={songs[0]?.picUrl} alt="每日推荐" seed={songs[0]?.id || 'daily'} className="daily-head-cover" iconSize={44} />
          {songs[0] && (
            <button className="card-play" onClick={() => playSongs(songs, 0)} aria-label="播放每日推荐">
              <Play size={22} fill="currentColor" />
            </button>
          )}
        </div>
        <div className="daily-head-info">
          <span className="eyebrow">
            <CalendarDays size={14} />
            每日推荐
          </span>
          <h1>今天，听这 {songs.length || 30} 首</h1>
          <p>{dateLabel} · 每天 00:00 根据你的口味更新</p>
          <div className="head-actions">
            <button className="primary-btn" disabled={!songs.length} onClick={() => playSongs(songs, 0)}>
              <Play size={16} fill="currentColor" />
              播放全部
            </button>
            <button className="ghost-btn" disabled={!songs.length} onClick={() => addToQueue(songs, false)}>
              <ListPlus size={16} />
              加入队列
            </button>
            <button className="ghost-btn" onClick={() => void load(true)} disabled={loading}>
              <RefreshCw size={15} className={loading ? 'spin' : ''} />
              换一批
            </button>
          </div>
        </div>
      </div>

      {songs.length ? (
        <SongTable songs={songs} showAlbum emptyText="暂无推荐" />
      ) : (
        <EmptyState
          title="今天还没有推荐"
          description={error || '多听几首歌，明天再来看看'}
          action={
            <button className="primary-btn" onClick={() => void load()}>
              重新加载
            </button>
          }
        />
      )}
    </div>
  )
}
