import { ListPlus, Pencil, Play, Search, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { EmptyState, NoCopyright, PageLoading } from '../components/Cards'
import Cover from '../components/Cover'
import { ConfirmDialog, Modal } from '../components/Dialogs'
import SongTable, { LoadMoreBar, useProgressiveList } from '../components/SongTable'
import { playSongs } from '../player'
import { useAppStore } from '../store'
import type { PlaylistDetail } from '../types'
import { formatCount } from '../utils'

export default function PlaylistPage() {
  const route = useAppStore((state) => state.navStack[state.navIndex])
  const navigate = useAppStore((state) => state.navigate)
  const playlists = useAppStore((state) => state.playlists)
  const renamePlaylist = useAppStore((state) => state.renamePlaylist)
  const deletePlaylist = useAppStore((state) => state.deletePlaylist)
  const removeFromPlaylist = useAppStore((state) => state.removeFromPlaylist)
  const addToQueue = useAppStore((state) => state.addToQueue)

  const id = route.id || ''
  const isLocal = id.startsWith('local-')
  const localPlaylist = playlists.find((item) => item.id === id)
  const [online, setOnline] = useState<PlaylistDetail | null>(null)
  const [loading, setLoading] = useState(!isLocal)
  const [error, setError] = useState('')
  const [renameOpen, setRenameOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [name, setName] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    if (isLocal || !id) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setError('')
    void window.bdMusic
      .getPlaylist(id)
      .then((data) => {
        if (cancelled) return
        if (data) setOnline(data)
        else setError('歌单暂时无法获取')
      })
      .catch(() => {
        if (!cancelled) setError('歌单加载失败，请检查网络')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [id, isLocal, reloadKey])

  const songs = isLocal ? localPlaylist?.songs || [] : online?.songs || []
  // 歌单可能有上千首，分批渲染 + 滚动加载
  const {
    visible: visibleSongs,
    loaded: loadedSongs,
    total: songTotal,
    hasMore: songsHasMore,
    loadMore: loadMoreSongs
  } = useProgressiveList(songs, 80, id)

  if (loading) return <PageLoading rows={10} />

  const title = isLocal ? localPlaylist?.name || '歌单' : online?.name || route.title || '歌单'
  const cover = isLocal ? songs[0]?.picUrl : online?.cover || songs[0]?.picUrl
  const description = isLocal ? '收藏你喜欢的每一首歌。' : online?.description || ''

  return (
    <div className="page">
      <div className="pl-head">
        <div className="pl-cover-wrap">
          <Cover src={cover} alt={title} seed={id} className="pl-cover" iconSize={52} />
          {songs.length > 0 && (
            <button className="card-play" onClick={() => playSongs(songs, 0)} aria-label="播放歌单">
              <Play size={22} fill="currentColor" />
            </button>
          )}
        </div>
        <div className="pl-info">
          <span className="badge badge-blue">{isLocal ? '自建歌单' : '在线歌单'}</span>
          <h1>{title}</h1>
          <div className="pl-meta">
            <span>{songs.length} 首歌曲</span>
            {!isLocal && online?.creator && <span>创建者：{online.creator}</span>}
            {!isLocal && online?.playCount ? <span>{formatCount(online.playCount)} 次播放</span> : null}
            {!isLocal && <span>第三方接口</span>}
          </div>
          {description && <p className="pl-desc">{description}</p>}
          <div className="pl-actions">
            <button className="primary-btn" disabled={!songs.length} onClick={() => playSongs(songs, 0)}>
              <Play size={16} fill="currentColor" />
              播放全部
            </button>
            <button className="ghost-btn" disabled={!songs.length} onClick={() => addToQueue(songs, false)}>
              <ListPlus size={16} />
              加入队列
            </button>
            {isLocal && (
              <>
                <button
                  className="ghost-btn"
                  onClick={() => {
                    setName(localPlaylist?.name || '')
                    setRenameOpen(true)
                  }}
                >
                  <Pencil size={15} />
                  重命名
                </button>
                <button className="ghost-btn danger" onClick={() => setDeleteOpen(true)}>
                  <Trash2 size={15} />
                  删除
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {isLocal && !songs.length && (
        <EmptyState
          title="歌单还是空的"
          description="搜索喜欢的歌曲，点歌曲右侧的「+」就能加入这个歌单"
          action={
            <button className="primary-btn" onClick={() => navigate({ page: 'search' })}>
              <Search size={16} />
              去搜索歌曲
            </button>
          }
        />
      )}

      {!isLocal && !songs.length && (
        <NoCopyright
          title={error ? '歌单加载失败' : '无版权'}
          detail={error || '第三方接口暂未返回该歌单的可播放曲目'}
          action={
            <button className="ghost-btn" onClick={() => setReloadKey((value) => value + 1)}>
              重新加载
            </button>
          }
        />
      )}

      {songs.length > 0 && (
        <>
          <SongTable
            songs={visibleSongs}
            context={songs}
            showAlbum
            onRemove={isLocal ? (song) => removeFromPlaylist(id, song.id) : undefined}
            emptyText="暂无歌曲"
          />
          <LoadMoreBar
            loaded={loadedSongs}
            total={songTotal}
            hasMore={songsHasMore}
            onLoadMore={loadMoreSongs}
            unit="首"
          />
        </>
      )}

      {renameOpen && (
        <Modal title="重命名歌单" onClose={() => setRenameOpen(false)} width={380}>
          <div className="create-form">
            <label>歌单名称</label>
            <input
              autoFocus
              value={name}
              maxLength={40}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && name.trim()) {
                  renamePlaylist(id, name)
                  setRenameOpen(false)
                }
                if (event.key === 'Escape') setRenameOpen(false)
              }}
            />
            <div className="create-actions">
              <button className="ghost-btn" onClick={() => setRenameOpen(false)}>
                取消
              </button>
              <button
                className="primary-btn"
                disabled={!name.trim()}
                onClick={() => {
                  renamePlaylist(id, name)
                  setRenameOpen(false)
                }}
              >
                保存
              </button>
            </div>
          </div>
        </Modal>
      )}

      {deleteOpen && (
        <ConfirmDialog
          title="删除歌单"
          message={`确定删除「${title}」吗？歌单内的歌曲不会被删除。`}
          confirmText="删除"
          onClose={() => setDeleteOpen(false)}
          onConfirm={() => {
            deletePlaylist(id)
            navigate({ page: 'home' })
          }}
        />
      )}
    </div>
  )
}
