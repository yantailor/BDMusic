import { Pause, Play, Radio as RadioIcon, RefreshCw, Sparkles } from 'lucide-react'
import Cover from '../components/Cover'
import { EmptyState } from '../components/Cards'
import SongTable from '../components/SongTable'
import { playSongs, refreshRadio, startRadio, togglePlay } from '../player'
import { useAppStore } from '../store'
import { coverCacheUrl } from '../utils'

export default function RadioPage() {
  const queue = useAppStore((state) => state.queue)
  const currentIndex = useAppStore((state) => state.currentIndex)
  const radioActive = useAppStore((state) => state.radioActive)
  const isPlaying = useAppStore((state) => state.isPlaying)
  const isLoading = useAppStore((state) => state.isLoading)

  const current = queue[currentIndex]
  const upcoming = queue.slice(currentIndex + 1)
  // Hero 模糊背景复用本地封面缓存，与下方唱片封面共用同一张图
  const backdrop = coverCacheUrl(current?.picUrl)

  return (
    <div className="page radio-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <RadioIcon size={14} />
            PRIVATE RADIO
          </span>
          <h1>私人电台</h1>
          <p>从你的口味出发，顺着听下去，永远有下一首</p>
        </div>
        <div className="head-actions">
          <button className="primary-btn" onClick={() => (radioActive ? togglePlay() : startRadio())}>
            {radioActive ? (
              isPlaying ? (
                <>
                  <Pause size={16} fill="currentColor" />
                  暂停电台
                </>
              ) : (
                <>
                  <Play size={16} fill="currentColor" />
                  继续播放
                </>
              )
            ) : (
              <>
                <Play size={16} fill="currentColor" />
                开启电台
              </>
            )}
          </button>
          <button className="ghost-btn" onClick={() => refreshRadio()} disabled={isLoading}>
            <RefreshCw size={15} className={isLoading ? 'spin' : ''} />
            换一批
          </button>
        </div>
      </div>

      <section className="radio-hero">
        <div className="radio-hero-bg" style={backdrop ? { backgroundImage: `url("${backdrop}")` } : undefined} />
        <div className="radio-hero-shade" />
        <div className="radio-hero-inner">
          <div className="radio-disc-wrap">
            <Cover
              src={current?.picUrl || current?.album?.picUrl}
              alt={current?.name || '私人电台'}
              seed={current?.id || 'radio'}
              className="radio-disc"
              iconSize={44}
            />
            <span className="radio-disc-ring" />
          </div>
          <div className="radio-hero-info">
            <span className="radio-live">
              <span className="dot" />
              {radioActive ? '电台直播中' : '待开启'}
            </span>
            <h2>{current?.name || '让算法替你选一首'}</h2>
            <p>
              {current
                ? `${current.artists.map((artist) => artist.name).join(' / ')}${current.album?.name ? ` · ${current.album.name}` : ''}`
                : '根据你的喜欢与最近播放，实时生成一条不会停的歌单。'}
            </p>
            <div className="radio-actions">
              <button
                className="hero-play"
                onClick={() => {
                  if (!radioActive) startRadio()
                  else if (queue.length) playSongs(queue, currentIndex)
                  else togglePlay()
                }}
              >
                <Play size={18} fill="currentColor" />
                {radioActive ? '从头播放' : '开启私人电台'}
              </button>
              {upcoming.length > 0 && <span className="radio-upcoming">接下来还有 {upcoming.length} 首</span>}
            </div>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <div className="section-title-wrap">
            <h2>电台歌单</h2>
            <span className="section-sub">
              <Sparkles size={13} />
              根据你的听歌行为实时调整
            </span>
          </div>
        </div>
        {queue.length ? (
          <SongTable songs={queue} context={queue} showAlbum emptyText="电台还没有歌曲" />
        ) : (
          <EmptyState
            icon="radio"
            title="私人电台还没开始"
            description="点一下「开启电台」，我们会用你的口味铺满整条播放队列"
            action={
              <button className="primary-btn" onClick={startRadio}>
                <RadioIcon size={16} />
                开启私人电台
              </button>
            }
          />
        )}
      </section>
    </div>
  )
}
