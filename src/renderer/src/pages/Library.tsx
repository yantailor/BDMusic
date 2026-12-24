import { Clock3, Download, FolderOpen, HardDrive, Heart, Play, RefreshCw, Search, Trash2, UserRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { playAlbumById } from '../actions'
import { EmptyState } from '../components/Cards'
import Cover from '../components/Cover'
import { ConfirmDialog } from '../components/Dialogs'
import SongTable, { LoadMoreBar, useProgressiveList } from '../components/SongTable'
import { playSongs } from '../player'
import { useAppStore, type LibraryAlbum, type LibraryArtist } from '../store'
import type { CacheInfo } from '../types'
import { cn, formatBytes } from '../utils'

type LikesTab = 'songs' | 'albums' | 'artists'

const LIKES_TABS: Array<{ key: LikesTab; label: string }> = [
  { key: 'songs', label: '歌曲' },
  { key: 'albums', label: '专辑' },
  { key: 'artists', label: '艺人' }
]

function normalizeLikesTab(value?: string): LikesTab {
  return value === 'albums' || value === 'artists' ? value : 'songs'
}

function LikedAlbumCard({ album }: { album: LibraryAlbum }) {
  const navigate = useAppStore((state) => state.navigate)
  return (
    <div
      className="likes-grid-item"
      role="button"
      tabIndex={0}
      onClick={() => navigate({ page: 'album', id: album.id, title: album.name })}
      onKeyDown={(event) => {
        if (event.key === 'Enter') navigate({ page: 'album', id: album.id, title: album.name })
      }}
    >
      <div className="likes-grid-cover-wrap">
        <Cover src={album.cover} alt={album.name} seed={album.id} className="likes-grid-cover" iconSize={30} />
        <button
          className="card-play"
          aria-label={`播放 ${album.name}`}
          onClick={(event) => {
            event.stopPropagation()
            void playAlbumById(album.id)
          }}
        >
          <Play size={18} fill="currentColor" />
        </button>
      </div>
      <div className="likes-grid-title">{album.name}</div>
      <div className="likes-grid-sub">
        {album.artistName || '未知歌手'}
        {album.songs.length > 0 && <span className="likes-grid-count">{album.songs.length} 首</span>}
      </div>
    </div>
  )
}

function FollowedArtistCard({ artist }: { artist: LibraryArtist }) {
  const navigate = useAppStore((state) => state.navigate)
  return (
    <div
      className="likes-grid-item likes-artist-item"
      role="button"
      tabIndex={0}
      onClick={() => navigate({ page: 'artist', id: artist.id, title: artist.name })}
      onKeyDown={(event) => {
        if (event.key === 'Enter') navigate({ page: 'artist', id: artist.id, title: artist.name })
      }}
    >
      <div className="likes-grid-cover-wrap likes-artist-cover-wrap">
        <Cover
          src={artist.picUrl}
          alt={artist.name}
          seed={artist.id || artist.name}
          className="likes-grid-cover likes-artist-cover"
          iconSize={28}
        />
      </div>
      <div className="likes-grid-title">{artist.name}</div>
      <div className="likes-grid-sub">已关注</div>
    </div>
  )
}

export function LikesPage() {
  const route = useAppStore((state) => state.navStack[state.navIndex])
  const likes = useAppStore((state) => state.likes)
  const albumLikes = useAppStore((state) => state.albumLikes)
  const artistFollows = useAppStore((state) => state.artistFollows)
  const navigate = useAppStore((state) => state.navigate)
  const [tab, setTab] = useState<LikesTab>(normalizeLikesTab(route.tab))

  // 侧栏「专辑 / 艺人 / 歌曲」直接跳转到对应分类
  useEffect(() => {
    setTab(normalizeLikesTab(route.tab))
  }, [route.tab])

  const {
    visible: visibleLikes,
    loaded: loadedLikes,
    total: likesTotal,
    hasMore: likesHasMore,
    loadMore: loadMoreLikes
  } = useProgressiveList(likes, 80, 'likes')

  return (
    <div className="page likes-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <Heart size={14} />
            MY LIBRARY
          </span>
          <h1>我喜欢的音乐</h1>
          <p>
            {likes.length} 首歌曲 · {albumLikes.length} 张专辑 · {artistFollows.length} 位艺人
          </p>
        </div>
        {tab === 'songs' && (
          <button className="primary-btn" disabled={!likes.length} onClick={() => playSongs(likes, 0)}>
            <Play size={16} fill="currentColor" />
            播放全部
          </button>
        )}
      </div>

      <div className="likes-tabs" role="tablist" aria-label="收藏分类">
        {LIKES_TABS.map((item) => {
          const count = item.key === 'songs' ? likes.length : item.key === 'albums' ? albumLikes.length : artistFollows.length
          return (
            <button
              key={item.key}
              role="tab"
              aria-selected={tab === item.key}
              className={cn('likes-tab', tab === item.key && 'is-active')}
              onClick={() => setTab(item.key)}
            >
              {item.label}
              <small>{count}</small>
            </button>
          )
        })}
      </div>

      {tab === 'songs' &&
        (likes.length ? (
          <>
            <SongTable songs={visibleLikes} context={likes} showAlbum emptyText="还没有喜欢的歌曲" />
            <LoadMoreBar
              loaded={loadedLikes}
              total={likesTotal}
              hasMore={likesHasMore}
              onLoadMore={loadMoreLikes}
              unit="首"
            />
          </>
        ) : (
          <EmptyState
            title="还没有喜欢的歌曲"
            description="听到喜欢的歌，点一下爱心就会出现在这里"
            action={
              <button className="primary-btn" onClick={() => navigate({ page: 'search' })}>
                <Search size={16} />
                去发现音乐
              </button>
            }
          />
        ))}

      {tab === 'albums' &&
        (albumLikes.length ? (
          <>
            <div className="likes-shelf-title">专辑</div>
            <div className="likes-grid">
              {albumLikes.map((album) => (
                <LikedAlbumCard key={album.id} album={album} />
              ))}
            </div>
          </>
        ) : (
          <EmptyState
            title="还没有收藏的专辑"
            description="在专辑页点「收藏专辑」，整张专辑就会收进这里"
            action={
              <button className="primary-btn" onClick={() => navigate({ page: 'search' })}>
                <Search size={16} />
                去找专辑
              </button>
            }
          />
        ))}

      {tab === 'artists' &&
        (artistFollows.length ? (
          <>
            <div className="likes-shelf-title">艺人</div>
            <div className="likes-grid">
              {artistFollows.map((artist) => (
                <FollowedArtistCard key={artist.id || artist.name} artist={artist} />
              ))}
            </div>
          </>
        ) : (
          <EmptyState
            title="还没有关注的艺人"
            description="在歌手页点「关注」，喜欢的艺人就会出现在这里"
            action={
              <button className="primary-btn" onClick={() => navigate({ page: 'search' })}>
                <UserRound size={16} />
                去找歌手
              </button>
            }
          />
        ))}
    </div>
  )
}

export function RecentPage() {
  const history = useAppStore((state) => state.history)
  const navigate = useAppStore((state) => state.navigate)
  const [clearOpen, setClearOpen] = useState(false)
  const {
    visible: visibleHistory,
    loaded: loadedHistory,
    total: historyTotal,
    hasMore: historyHasMore,
    loadMore: loadMoreHistory
  } = useProgressiveList(history, 80, 'history')

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <Clock3 size={14} />
            RECENT PLAY
          </span>
          <h1>最近播放</h1>
          <p>{history.length} 首歌曲 · 只保留最近 200 首</p>
        </div>
        <div className="head-actions">
          <button className="primary-btn" disabled={!history.length} onClick={() => playSongs(history, 0)}>
            <Play size={16} fill="currentColor" />
            播放全部
          </button>
          {history.length > 0 && (
            <button className="ghost-btn" onClick={() => setClearOpen(true)}>
              <Trash2 size={15} />
              清空记录
            </button>
          )}
        </div>
      </div>
      {history.length ? (
        <>
          <SongTable songs={visibleHistory} context={history} showAlbum emptyText="还没有播放记录" />
          <LoadMoreBar
            loaded={loadedHistory}
            total={historyTotal}
            hasMore={historyHasMore}
            onLoadMore={loadMoreHistory}
            unit="首"
          />
        </>
      ) : (
        <EmptyState
          title="还没有播放记录"
          description="听过的歌曲会自动出现在这里"
          action={
            <button className="primary-btn" onClick={() => navigate({ page: 'home' })}>
              <Play size={16} />
              去听歌
            </button>
          }
        />
      )}
      {clearOpen && (
        <ConfirmDialog
          title="清空播放记录"
          message="确定清空最近播放记录吗？该操作不可撤销。"
          confirmText="清空"
          onClose={() => setClearOpen(false)}
          onConfirm={() => useAppStore.setState({ history: [] })}
        />
      )}
    </div>
  )
}

export function LocalPage() {
  const navigate = useAppStore((state) => state.navigate)
  const [info, setInfo] = useState<CacheInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = async (): Promise<void> => {
    setLoading(true)
    setError('')
    try {
      setInfo(await window.bdMusic.getCacheInfo())
    } catch {
      setError('缓存信息读取失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const audio = info?.kinds.find((item) => item.kind === 'audio')
  const audioCount = audio?.count || 0

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <Download size={14} />
            LOCAL & DOWNLOAD
          </span>
          <h1>已缓存的音频</h1>
          <p>播放过的歌曲会自动落到本地缓存目录，下次播放直接读磁盘</p>
        </div>
        <button className="ghost-btn" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : ''} />
          刷新
        </button>
      </div>

      {error ? (
        <EmptyState
          title="缓存信息读取失败"
          description={error}
          action={
            <button className="primary-btn" onClick={() => void load()}>
              重新加载
            </button>
          }
        />
      ) : audioCount > 0 ? (
        <div className="local-panel">
          <div className="local-icon">
            <FolderOpen size={30} />
          </div>
          <h3>已缓存 {audioCount} 个音频文件</h3>
          <p>
            共占用 {formatBytes(audio?.bytes || 0)}
            {info?.dir ? ` · 目录：${info.dir}` : ''}
          </p>
          <div className="local-tips">
            <span>
              <HardDrive size={14} />
              容量上限与清理在设置页管理
            </span>
            <span>
              <Play size={14} />
              播放过的歌曲会自动加入这里
            </span>
          </div>
        </div>
      ) : (
        <EmptyState
          title="还没有缓存音频"
          description="播放任意歌曲后会自动缓存到本地，之后切回这首歌就能直接读磁盘"
          action={
            <button className="primary-btn" onClick={() => navigate({ page: 'search' })}>
              <Search size={16} />
              去听歌
            </button>
          }
        />
      )}
    </div>
  )
}
