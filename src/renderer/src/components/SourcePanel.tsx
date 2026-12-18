import { RefreshCw, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useAppStore } from '../store'
import type { SourceStatus } from '../types'
import { cn } from '../utils'

/** 音源标识 → 用户可读的中文名，不暴露内部域名 */
const SOURCE_NAMES: Record<string, string> = {
  'meting:qijieya': 'Meting 镜像 · 主源',
  'meting:injahow': 'Meting 镜像 · 备源',
  'netease:outer': '网易云官方直链',
  'netease:gdstudio': 'GD Studio 镜像',
  migu: '咪咕音乐',
  'local-cache': '本地缓存'
}

function statusText(status: SourceStatus): string {
  if (!status.ok) return status.note || '不可用'
  if (status.full === true) return '可用 · 整曲'
  if (status.full === false) return `可用 · 仅试听 ${status.seconds || 30} 秒`
  return '可用 · 时长未知'
}

export default function SourcePanel({ onClose }: { onClose: () => void }) {
  const song = useAppStore((state) => state.queue[state.currentIndex])
  const playSource = useAppStore((state) => state.playSource)
  const trialSeconds = useAppStore((state) => state.trialSeconds)
  const isLoading = useAppStore((state) => state.isLoading)
  const [statuses, setStatuses] = useState<SourceStatus[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [checkedAt, setCheckedAt] = useState<number | null>(null)
  const songId = song?.id

  const check = useCallback(
    async (force: boolean): Promise<void> => {
      if (!song) return
      setLoading(true)
      setError('')
      try {
        const list = await window.bdMusic.checkSources(song, force)
        setStatuses(list)
        setCheckedAt(Date.now())
      } catch {
        setError('检测失败，请稍后重试')
      } finally {
        setLoading(false)
      }
    },
    [song]
  )

  useEffect(() => {
    setStatuses([])
    setCheckedAt(null)
    if (song) void check(false)
    // 只在切歌时重新检测
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songId])

  const currentName = playSource
    ? SOURCE_NAMES[playSource.source] || playSource.label || '在线音源'
    : ''

  return (
    <div className="source-panel" role="dialog" aria-label="多源音源状态">
      <div className="source-panel-head">
        <div className="source-panel-title">
          <strong>多源音源</strong>
          <span className="text-ellipsis">{song ? song.name : '还没有播放歌曲'}</span>
        </div>
        <div className="source-panel-actions">
          <button
            className="source-refresh"
            onClick={() => void check(true)}
            disabled={loading || !song}
            title="重新检测各音源状态"
          >
            <RefreshCw size={12} className={loading ? 'spin' : undefined} />
            重新检测
          </button>
          <button className="source-close" onClick={onClose} aria-label="关闭">
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="source-current">
        {playSource ? (
          <>
            <span className="source-current-label">当前命中：{currentName}</span>
            {playSource.source === 'local-cache' && <span className="source-badge">缓存命中</span>}
            {trialSeconds > 0 && <span className="source-badge warn">试听 {trialSeconds} 秒</span>}
          </>
        ) : (
          <span className="source-current-empty">
            {song ? (isLoading ? '正在解析音源…' : '尚未开始播放') : '播放歌曲后显示实际命中的音源'}
          </span>
        )}
      </div>

      <ul className="source-list">
        {statuses.map((status) => (
          <li
            key={status.source}
            className={cn(
              'source-item',
              status.ok ? (status.full === false ? 'is-trial' : 'is-ok') : 'is-fail',
              playSource?.source === status.source && 'is-current'
            )}
          >
            <span className="source-dot" />
            <div className="source-item-main">
              <span className="source-name">{status.label}</span>
              <span className="source-detail">{statusText(status)}</span>
            </div>
            <span className="source-ms">{status.ms}ms</span>
          </li>
        ))}
        {loading && !statuses.length && <li className="source-empty">正在检测各音源…</li>}
        {!song && <li className="source-empty">播放歌曲后可查看各音源状态</li>}
        {!loading && !statuses.length && error && <li className="source-empty">{error}</li>}
      </ul>

      <p className="source-note">
        曲库信息来自公开第三方接口，不提供付费独家内容；来源不可用时会自动切换下一个源。
      </p>
      {checkedAt && (
        <span className="source-checked">
          最近检测 {new Date(checkedAt).toLocaleTimeString('zh-CN', { hour12: false })}
        </span>
      )}
    </div>
  )
}
