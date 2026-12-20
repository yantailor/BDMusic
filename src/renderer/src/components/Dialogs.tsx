import { Check, ListPlus, Plus, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useAppStore } from '../store'
import type { Song } from '../types'
import Cover from './Cover'

interface ModalProps {
  title: string
  onClose: () => void
  children: ReactNode
  width?: number
}

/** 弹窗内可聚焦元素：Tab 只在里面循环 */
const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function Modal({ title, onClose, children, width }: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  // 父组件的 onClose 通常是内联箭头函数，用 ref 存住避免每次渲染都重挂监听
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const node = dialogRef.current
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    // 打开后把焦点移进弹窗（已经有 autoFocus 元素时保持不动）
    const frame = requestAnimationFrame(() => {
      if (!node || node.contains(document.activeElement)) return
      node.focus()
    })

    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        closeRef.current()
        return
      }
      if (event.key !== 'Tab' || !node) return
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (item) => item.offsetParent !== null
      )
      if (!items.length) {
        event.preventDefault()
        node.focus()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (event.shiftKey && (active === first || active === node)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('keydown', onKeyDown)
      // 关闭后把焦点还给打开弹窗的那个元素
      if (previous && document.contains(previous)) previous.focus()
    }
  }, [])

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={{ width }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h3 id={titleId}>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  )
}

interface PlaylistPickerProps {
  songs: Song[]
  onClose: () => void
}

export function PlaylistPicker({ songs, onClose }: PlaylistPickerProps) {
  const playlists = useAppStore((state) => state.playlists)
  const createPlaylist = useAppStore((state) => state.createPlaylist)
  const addToPlaylist = useAppStore((state) => state.addToPlaylist)
  const addToQueue = useAppStore((state) => state.addToQueue)
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)

  const submitCreate = (): void => {
    const id = createPlaylist(name)
    if (!id) return
    addToPlaylist(id, songs)
    setName('')
    setCreating(false)
    onClose()
  }

  return (
    <Modal title={`添加 ${songs.length > 1 ? `${songs.length} 首歌曲` : '歌曲'} 到`} onClose={onClose} width={420}>
      <button
        className="picker-row"
        onClick={() => {
          addToQueue(songs, true)
          onClose()
        }}
      >
        <span className="picker-icon">
          <ListPlus size={18} />
        </span>
        <span>
          <strong>下一首播放</strong>
          <small>插入到当前播放之后</small>
        </span>
      </button>
      {playlists.length > 0 && <div className="picker-divider">我的歌单</div>}
      <div className="picker-list">
        {playlists.map((playlist) => (
          <button
            key={playlist.id}
            className="picker-row"
            onClick={() => {
              addToPlaylist(playlist.id, songs)
              onClose()
            }}
          >
            <Cover
              src={playlist.songs[0]?.picUrl || playlist.songs[0]?.album?.picUrl}
              alt={playlist.name}
              seed={playlist.id}
              className="picker-cover"
              iconSize={16}
            />
            <span>
              <strong>{playlist.name}</strong>
              <small>{playlist.songs.length} 首歌曲</small>
            </span>
            <Check size={16} className="picker-check" />
          </button>
        ))}
      </div>
      {creating ? (
        <div className="picker-create">
          <input
            autoFocus
            value={name}
            maxLength={40}
            placeholder="给歌单起个名字"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submitCreate()
              if (event.key === 'Escape') setCreating(false)
            }}
          />
          <button className="primary-btn small" onClick={submitCreate} disabled={!name.trim()}>
            创建并添加
          </button>
        </div>
      ) : (
        <button className="picker-new" onClick={() => setCreating(true)}>
          <Plus size={16} />
          新建歌单
        </button>
      )}
    </Modal>
  )
}

interface CreatePlaylistDialogProps {
  onClose: () => void
}

export function CreatePlaylistDialog({ onClose }: CreatePlaylistDialogProps) {
  const createPlaylist = useAppStore((state) => state.createPlaylist)
  const navigate = useAppStore((state) => state.navigate)
  const [name, setName] = useState('')

  const submit = (): void => {
    const id = createPlaylist(name)
    if (!id) return
    onClose()
    navigate({ page: 'playlist', id, title: name.trim() })
  }

  return (
    <Modal title="新建歌单" onClose={onClose} width={380}>
      <div className="create-form">
        <label>歌单名称</label>
        <input
          autoFocus
          value={name}
          maxLength={40}
          placeholder="例如：深夜通勤"
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') submit()
            if (event.key === 'Escape') onClose()
          }}
        />
        <div className="create-actions">
          <button className="ghost-btn" onClick={onClose}>
            取消
          </button>
          <button className="primary-btn" onClick={submit} disabled={!name.trim()}>
            创建
          </button>
        </div>
      </div>
    </Modal>
  )
}

interface ConfirmDialogProps {
  title: string
  message: string
  confirmText?: string
  onConfirm: () => void
  onClose: () => void
}

export function ConfirmDialog({ title, message, confirmText = '确认', onConfirm, onClose }: ConfirmDialogProps) {
  return (
    <Modal title={title} onClose={onClose} width={380}>
      <p className="confirm-message">{message}</p>
      <div className="create-actions">
        <button className="ghost-btn" onClick={onClose}>
          取消
        </button>
        <button
          className="primary-btn"
          onClick={() => {
            onConfirm()
            onClose()
          }}
        >
          {confirmText}
        </button>
      </div>
    </Modal>
  )
}
