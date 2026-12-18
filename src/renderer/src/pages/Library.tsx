import { Clock3, Download, FolderOpen, Heart, History, Play, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { EmptyState } from '../components/Cards'
import { ConfirmDialog } from '../components/Dialogs'
import SongTable, { LoadMoreBar, useProgressiveList } from '../components/SongTable'
import { playSongs } from '../player'
import { useAppStore } from '../store'

export function LikesPage() {
  const likes = useAppStore((state) => state.likes)
  const navigate = useAppStore((state) => state.navigate)
  const {
    visible: visibleLikes,
    loaded: loadedLikes,
    total: likesTotal,
    hasMore: likesHasMore,
    loadMore: loadMoreLikes
  } = useProgressiveList(likes, 80, 'likes')

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <Heart size={14} />
            MY FAVORITES
          </span>
          <h1>我喜欢的音乐</h1>
          <p>{likes.length} 首歌曲 · 点歌名右侧的爱心即可收藏</p>
        </div>
        <button className="primary-btn" disabled={!likes.length} onClick={() => playSongs(likes, 0)}>
          <Play size={16} fill="currentColor" />
          播放全部
        </button>
      </div>
      {likes.length ? (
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
      )}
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
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <Download size={14} />
            LOCAL & DOWNLOAD
          </span>
          <h1>本地和下载</h1>
          <p>本地音乐管理将在后续版本开放</p>
        </div>
      </div>
      <div className="local-panel">
        <div className="local-icon">
          <FolderOpen size={30} />
        </div>
        <h3>还没有本地音乐</h3>
        <p>当前版本专注于在线多源播放。后续会支持扫描本地 music 文件夹与离线缓存。</p>
        <div className="local-tips">
          <span>
            <History size={14} />
            在线播放记录会自动保存
          </span>
          <span>
            <Heart size={14} />
            喜欢的歌曲随时可听
          </span>
        </div>
      </div>
    </div>
  )
}
