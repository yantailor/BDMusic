import { Disc3, Play, Radio, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { useAppStore } from '../store'
import type { AlbumSummary, ArtistInfo, ChartSummary, PlaylistSummary } from '../types'
import { cn, fallbackGradient, formatCount } from '../utils'
import { playAlbumById, playArtistById, playPlaylistById } from '../actions'
import Cover from './Cover'

export function SectionHead({
  title,
  subtitle,
  onMore,
  moreText
}: {
  title: string
  subtitle?: string
  onMore?: () => void
  moreText?: string
}) {
  return (
    <div className="section-head">
      <div className="section-title-wrap">
        <h2>{title}</h2>
        {subtitle && <span className="section-sub">{subtitle}</span>}
      </div>
      {onMore && (
        <button className="text-btn" onClick={onMore}>
          {moreText || '查看更多'}
        </button>
      )}
    </div>
  )
}

export function PlaylistCard({ item }: { item: PlaylistSummary }) {
  const navigate = useAppStore((state) => state.navigate)
  return (
    <div
      className="media-card"
      role="button"
      tabIndex={0}
      onClick={() => navigate({ page: 'playlist', id: item.id, title: item.name })}
      onKeyDown={(event) => {
        if (event.key === 'Enter') navigate({ page: 'playlist', id: item.id, title: item.name })
      }}
    >
      <div className="media-cover-wrap">
        <Cover src={item.cover} alt={item.name} seed={item.id} className="media-cover" />
        <span className="cover-count">
          <Play size={11} fill="currentColor" />
          {formatCount(item.playCount)}
        </span>
        <button
          className="card-play"
          aria-label={`播放 ${item.name}`}
          onClick={(event) => {
            event.stopPropagation()
            void playPlaylistById(item.id)
          }}
        >
          <Play size={18} fill="currentColor" />
        </button>
      </div>
      <div className="media-title clamp-2">{item.name}</div>
      <div className="media-sub">{item.creator || item.tags?.slice(0, 2).join(' · ') || '精选歌单'}</div>
    </div>
  )
}

export function ChartCard({ item }: { item: ChartSummary }) {
  const navigate = useAppStore((state) => state.navigate)
  return (
    <div
      className="chart-card"
      role="button"
      tabIndex={0}
      onClick={() => navigate({ page: 'playlist', id: item.id, title: item.name })}
      onKeyDown={(event) => {
        if (event.key === 'Enter') navigate({ page: 'playlist', id: item.id, title: item.name })
      }}
    >
      <Cover src={item.cover} alt={item.name} seed={item.id} className="chart-cover" />
      <div className="chart-info">
        <div className="chart-name">{item.name}</div>
        <div className="chart-meta">{item.updateFrequency || '实时更新'}</div>
        <div className="chart-actions">
          <button
            className="round-play"
            aria-label={`播放 ${item.name}`}
            onClick={(event) => {
              event.stopPropagation()
              void playPlaylistById(item.id)
            }}
          >
            <Play size={15} fill="currentColor" />
          </button>
          <span>{formatCount(item.playCount)}</span>
        </div>
      </div>
    </div>
  )
}

export function AlbumCard({ item }: { item: AlbumSummary }) {
  const navigate = useAppStore((state) => state.navigate)
  const publish = item.publishTime
    ? new Date(item.publishTime).toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
    : ''
  return (
    <div
      className="media-card album-card"
      role="button"
      tabIndex={0}
      onClick={() => navigate({ page: 'album', id: item.id, title: item.name })}
      onKeyDown={(event) => {
        if (event.key === 'Enter') navigate({ page: 'album', id: item.id, title: item.name })
      }}
    >
      <div className="media-cover-wrap album-cover-wrap">
        <Cover src={item.cover} alt={item.name} seed={item.id} className="media-cover" />
        <button
          className="card-play"
          aria-label={`播放 ${item.name}`}
          onClick={(event) => {
            event.stopPropagation()
            void playAlbumById(item.id)
          }}
        >
          <Play size={18} fill="currentColor" />
        </button>
      </div>
      <div className="media-title clamp-2 album-title">{item.name}</div>
      <div className="media-sub album-sub">
        {item.artistName || '未知歌手'}
        {publish && <span className="album-date">{publish}</span>}
      </div>
    </div>
  )
}

export function ArtistCard({ item }: { item: ArtistInfo | { id: string; name: string; picUrl?: string; alias?: string[] } }) {
  const navigate = useAppStore((state) => state.navigate)
  const alias = (item as ArtistInfo).alias || []
  return (
    <div
      className="artist-card"
      role="button"
      tabIndex={0}
      onClick={() => navigate({ page: 'artist', id: item.id, title: item.name })}
      onKeyDown={(event) => {
        if (event.key === 'Enter') navigate({ page: 'artist', id: item.id, title: item.name })
      }}
    >
      <div className="artist-avatar-wrap">
        <Cover src={item.picUrl} alt={item.name} seed={item.id} className="artist-avatar" />
        <button
          className="card-play"
          aria-label={`播放 ${item.name}`}
          onClick={(event) => {
            event.stopPropagation()
            void playArtistById(item.id)
          }}
        >
          <Play size={17} fill="currentColor" />
        </button>
      </div>
      <div className="media-title">{item.name}</div>
      <div className="media-sub">{alias.slice(0, 2).join(' / ') || '歌手'}</div>
    </div>
  )
}

export function PageLoading({ rows = 8 }: { rows?: number }) {
  return (
    <div className="page">
      <div className="skeleton skeleton-title" />
      <div className="skeleton skeleton-hero" />
      <div className="skeleton-list">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="skeleton skeleton-row" />
        ))}
      </div>
    </div>
  )
}

export function NoCopyright({ detail, action }: { detail?: string; action?: ReactNode }) {
  return (
    <div className="no-copyright">
      <span className="no-copyright-icon">
        <Disc3 size={26} />
      </span>
      <div>
        <strong>无版权</strong>
        <p>{detail || '第三方音乐接口暂未返回该内容，换个关键词试试'}</p>
      </div>
      {action && <div className="no-copyright-action">{action}</div>}
    </div>
  )
}

export function EmptyState({
  icon = 'music',
  title,
  description,
  action
}: {
  icon?: 'music' | 'radio' | 'spark'
  title: string
  description?: string
  action?: React.ReactNode
}) {
  const Icon = icon === 'radio' ? Radio : icon === 'spark' ? Sparkles : Disc3
  return (
    <div className="empty-state">
      <span className="empty-icon" style={{ background: fallbackGradient(title) }}>
        <Icon size={26} />
      </span>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action}
    </div>
  )
}

export function Badge({ children, tone = 'default' }: { children: React.ReactNode; tone?: 'default' | 'green' | 'blue' }) {
  return <span className={cn('badge', `badge-${tone}`)}>{children}</span>
}
