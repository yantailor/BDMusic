import { FolderOpen, HardDrive, Loader2, RotateCw, Sparkles, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { ConfirmDialog } from '../components/Dialogs'
import { useAppStore } from '../store'
import type { CacheInfo } from '../types'
import { cn, formatBytes } from '../utils'

const LIMITS = [512 * 1024 * 1024, 1024 * 1024 * 1024, 2 * 1024 * 1024 * 1024, 4 * 1024 * 1024 * 1024, 8 * 1024 * 1024 * 1024]

function bytesOf(info: CacheInfo | null, kind: string): number {
  return info?.kinds.find((item) => item.kind === kind)?.bytes || 0
}

export default function SettingsPage() {
  const showToast = useAppStore((state) => state.showToast)
  const [info, setInfo] = useState<CacheInfo | null>(null)
  const [busy, setBusy] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)

  const refresh = useCallback(async () => {
    if (typeof window.bdMusic?.getCacheInfo !== 'function') return
    try {
      setInfo(await window.bdMusic.getCacheInfo())
    } catch {
      showToast('缓存信息读取失败')
    }
  }, [showToast])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const changeDir = async (): Promise<void> => {
    if (busy) return
    setBusy('dir')
    try {
      const next = await window.bdMusic.chooseCacheDir()
      if (!next) return
      setInfo(next)
      showToast('缓存位置已更新，新缓存将写入该目录')
    } catch {
      showToast('切换缓存目录失败')
    } finally {
      setBusy('')
    }
  }

  const openDir = async (): Promise<void> => {
    try {
      const error = await window.bdMusic.openCacheDir()
      if (error) showToast('无法打开缓存目录')
    } catch {
      showToast('无法打开缓存目录')
    }
  }

  const changeLimit = async (bytes: number): Promise<void> => {
    if (busy || info?.maxBytes === bytes) return
    setBusy('limit')
    try {
      setInfo(await window.bdMusic.setCacheLimit(bytes))
      showToast(`容量上限已设为 ${formatBytes(bytes)}`)
    } catch {
      showToast('容量上限设置失败')
    } finally {
      setBusy('')
    }
  }

  const clear = async (): Promise<void> => {
    setBusy('clear')
    try {
      setInfo(await window.bdMusic.clearCache())
      showToast('本地缓存已清空')
    } catch {
      showToast('清空缓存失败')
    } finally {
      setBusy('')
    }
  }

  const used = info?.usedBytes || 0
  const max = info?.maxBytes || 0
  const percent = max > 0 ? Math.min(100, (used / max) * 100) : 0

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <HardDrive size={14} />
            SETTINGS
          </span>
          <h1>设置</h1>
          <p>本地缓存与播放体验</p>
        </div>
        <button className="ghost-btn" onClick={() => void refresh()} disabled={Boolean(busy)}>
          <RotateCw size={14} />
          刷新
        </button>
      </div>

      <section className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>本地缓存</h2>
            <p>音频、封面、歌词都会写入本地磁盘，播放时优先读取缓存</p>
          </div>
          <span className="badge badge-blue">{info?.count ?? 0} 个文件</span>
        </div>

        <div className="settings-row">
          <div className="settings-label">
            <strong>存储位置</strong>
            <small>修改后新缓存写入新目录，原目录中的文件会保留</small>
          </div>
          <div className="settings-control">
            <code className="cache-path" title={info?.dir || ''}>
              {info?.dir || '读取中…'}
            </code>
            <button className="ghost-btn small" onClick={() => void changeDir()} disabled={Boolean(busy)}>
              {busy === 'dir' ? <Loader2 size={14} className="spin" /> : <FolderOpen size={14} />}
              更改位置
            </button>
            <button className="ghost-btn small" onClick={() => void openDir()}>
              打开目录
            </button>
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-label">
            <strong>已占用空间</strong>
            <small>
              音频 {formatBytes(bytesOf(info, 'audio'))} · 封面 {formatBytes(bytesOf(info, 'cover'))} · 歌词{' '}
              {formatBytes(bytesOf(info, 'lyric'))}
            </small>
          </div>
          <div className="settings-control cache-usage">
            <div className="cache-usage-head">
              <span>{formatBytes(used)}</span>
              <span className="muted">/ {formatBytes(max)}</span>
            </div>
            <div className="cache-usage-bar">
              <span style={{ width: `${percent}%` }} />
            </div>
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-label">
            <strong>容量上限</strong>
            <small>超出上限后按最近最少使用自动清理旧缓存</small>
          </div>
          <div className="settings-control limit-options">
            {LIMITS.map((bytes) => (
              <button
                key={bytes}
                className={cn('limit-chip', info?.maxBytes === bytes && 'is-active')}
                disabled={Boolean(busy)}
                onClick={() => void changeLimit(bytes)}
              >
                {formatBytes(bytes)}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-label">
            <strong>清空缓存</strong>
            <small>删除全部本地音频、封面和歌词缓存，不影响收藏与歌单</small>
          </div>
          <div className="settings-control">
            <button className="ghost-btn danger" onClick={() => setConfirmOpen(true)} disabled={Boolean(busy)}>
              {busy === 'clear' ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
              清空缓存
            </button>
          </div>
        </div>
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>播放体验</h2>
            <p>切歌时会先停掉上一首，等新歌缓冲完成再开始播放</p>
          </div>
          <span className="badge badge-green">
            <Sparkles size={12} />
            已启用
          </span>
        </div>
        <p className="settings-note">
          已缓存的歌曲点开即可播放；未缓存的歌曲会在播放的同时自动下载到本地，下次切到这首歌时直接读取磁盘。
        </p>
      </section>

      {confirmOpen && (
        <ConfirmDialog
          title="清空本地缓存"
          message="将删除已缓存的音频、封面和歌词文件，确定继续吗？"
          confirmText="清空"
          onClose={() => setConfirmOpen(false)}
          onConfirm={() => void clear()}
        />
      )}
    </div>
  )
}
