import { ListMusic, Radio, Trash2, X } from 'lucide-react'
import { useAppStore } from '../store'
import { artistsText, cn, formatTime } from '../utils'
import Cover from './Cover'

export default function QueueDrawer() {
  const show = useAppStore((state) => state.showQueue)
  const queue = useAppStore((state) => state.queue)
  const currentIndex = useAppStore((state) => state.currentIndex)
  const isPlaying = useAppStore((state) => state.isPlaying)
  const radioActive = useAppStore((state) => state.radioActive)
  const setShowQueue = useAppStore((state) => state.setShowQueue)
  const removeFromQueue = useAppStore((state) => state.removeFromQueue)
  const clearQueue = useAppStore((state) => state.clearQueue)
  const setIndex = useAppStore((state) => state.setIndex)
  const setPlaying = useAppStore((state) => state.setPlaying)

  if (!show) return null

  const upcoming = queue.length - currentIndex - 1

  return (
    <div className="drawer-layer" onMouseDown={() => setShowQueue(false)}>
      <aside className="queue-drawer" onMouseDown={(event) => event.stopPropagation()}>
        <div className="drawer-head">
          <div>
            <h3>播放队列</h3>
            <span>
              共 {queue.length} 首{upcoming > 0 ? ` · 接下来 ${upcoming} 首` : ''}
            </span>
          </div>
          <div className="drawer-head-actions">
            {queue.length > 0 && (
              <button className="text-btn" onClick={clearQueue}>
                清空
              </button>
            )}
            <button className="icon-btn" onClick={() => setShowQueue(false)} aria-label="关闭">
              <X size={18} />
            </button>
          </div>
        </div>

        {radioActive && (
          <div className="radio-banner">
            <Radio size={15} />
            私人电台已开启，播完自动续播
          </div>
        )}

        <div className="queue-list">
          {queue.length === 0 && (
            <div className="queue-empty">
              <ListMusic size={30} />
              <p>队列还是空的</p>
              <span>去首页挑一首喜欢的歌吧</span>
            </div>
          )}
          {queue.map((song, index) => {
            const active = index === currentIndex
            return (
              <div
                key={`${song.id}-${index}`}
                className={cn('queue-item', active && 'is-current')}
                onDoubleClick={() => {
                  setIndex(index)
                  setPlaying(true)
                }}
              >
                <button
                  className="queue-item-main"
                  onClick={() => {
                    setIndex(index)
                    setPlaying(true)
                  }}
                >
                  <Cover
                    src={song.picUrl || song.album?.picUrl}
                    alt={song.name}
                    seed={song.id}
                    className="queue-cover"
                    iconSize={15}
                  />
                  <span className="queue-meta">
                    <strong className="text-ellipsis">{song.name}</strong>
                    <small className="text-ellipsis">{artistsText(song)}</small>
                  </span>
                  {active && (
                    <span className={cn('eq', !isPlaying && 'is-paused')} aria-hidden>
                      <i />
                      <i />
                      <i />
                      <i />
                    </span>
                  )}
                  <span className="queue-time">{formatTime(song.duration)}</span>
                </button>
                <button
                  className="icon-btn danger queue-remove"
                  aria-label="移出队列"
                  onClick={() => removeFromQueue(index)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            )
          })}
        </div>
      </aside>
    </div>
  )
}
