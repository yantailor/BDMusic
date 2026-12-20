import { FileJson, FolderOpen, Github, HardDrive, Keyboard, Loader2, Palette, RotateCcw, RotateCw, Send, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { FEEDBACK_MAX_LENGTH } from '../../../shared/constants'
import BackgroundPicker from '../components/BackgroundPicker'
import { ConfirmDialog } from '../components/Dialogs'
import {
  SHORTCUT_DEFS,
  comboFromEvent,
  comboKeys,
  setShortcutCapture,
  type ShortcutDef,
  type ShortcutId
} from '../shortcuts'
import { useAppStore } from '../store'
import { BACKGROUNDS } from '../backgrounds'
import type { CacheInfo } from '../types'
import { cn, formatBytes } from '../utils'

const LIMITS = [512 * 1024 * 1024, 1024 * 1024 * 1024, 2 * 1024 * 1024 * 1024, 4 * 1024 * 1024 * 1024, 8 * 1024 * 1024 * 1024]

function bytesOf(info: CacheInfo | null, kind: string): number {
  return info?.kinds.find((item) => item.kind === kind)?.bytes || 0
}

function ShortcutRow({
  def,
  capturing,
  onCapture
}: {
  def: ShortcutDef
  capturing: boolean
  onCapture: (id: ShortcutId | null) => void
}) {
  const combo = useAppStore((state) => state.shortcuts[def.id])
  const setShortcut = useAppStore((state) => state.setShortcut)

  useEffect(() => {
    if (!capturing) return
    setShortcutCapture(true)
    const onKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      if (event.code === 'Escape') {
        onCapture(null)
        return
      }
      const next = comboFromEvent(event)
      if (!next) return
      if (setShortcut(def.id, next)) onCapture(null)
    }
    window.addEventListener('keydown', onKeyDown, true)
    // 点击录制按钮以外的位置即退出录制
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as HTMLElement | null
      if (target?.closest('.shortcut-btn')) return
      onCapture(null)
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
      setShortcutCapture(false)
    }
  }, [capturing, def.id, onCapture, setShortcut])

  return (
    <div className="settings-row">
      <div className="settings-label">
        <strong>{def.label}</strong>
        <small>{def.hint}</small>
      </div>
      <div className="settings-control shortcut-control">
        <button
          className={cn('shortcut-btn', capturing && 'is-capturing')}
          onClick={() => onCapture(capturing ? null : def.id)}
          title="点击后按下新的快捷键，按 Esc 取消"
          aria-label={`修改${def.label}快捷键`}
        >
          {capturing ? (
            <span className="shortcut-tip">按下新的快捷键…</span>
          ) : (
            comboKeys(combo).map((key, index) => (
              <kbd key={`${key}-${index}`} className="keycap">
                {key}
              </kbd>
            ))
          )}
        </button>
        <button
          className="ghost-btn shortcut-reset"
          onClick={() => setShortcut(def.id, def.defaultCombo)}
          disabled={combo === def.defaultCombo}
          title="恢复默认快捷键"
          aria-label="恢复默认快捷键"
        >
          <RotateCcw size={13} />
        </button>
      </div>
    </div>
  )
}

export default function SettingsPage() {
  const showToast = useAppStore((state) => state.showToast)
  const resetShortcuts = useAppStore((state) => state.resetShortcuts)
  const background = useAppStore((state) => state.background)
  const backgroundName =
    background === 'custom'
      ? '自定义图片'
      : BACKGROUNDS.find((item) => item.id === background)?.name || '无背景'
  const [info, setInfo] = useState<CacheInfo | null>(null)
  const [version, setVersion] = useState('')
  const [busy, setBusy] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [capturingId, setCapturingId] = useState<ShortcutId | null>(null)
  const setCapturing = useCallback((id: ShortcutId | null) => setCapturingId(id), [])
  const [feedback, setFeedback] = useState('')
  const [sending, setSending] = useState(false)
  const [configPath, setConfigPath] = useState('')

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

  useEffect(() => {
    if (typeof window.bdMusic?.getVersion !== 'function') return
    window.bdMusic
      .getVersion()
      .then((value) => setVersion(value))
      .catch(() => setVersion(''))
  }, [])

  useEffect(() => {
    if (typeof window.bdMusic?.getFeedbackConfigPath !== 'function') return
    window.bdMusic
      .getFeedbackConfigPath()
      .then((path) => setConfigPath(path))
      .catch(() => setConfigPath(''))
  }, [])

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

  const submitFeedback = async (): Promise<void> => {
    const content = feedback.trim()
    if (!content || sending) return
    if (typeof window.bdMusic?.sendFeedback !== 'function') {
      showToast('当前版本暂不支持提交反馈')
      return
    }
    setSending(true)
    try {
      const result = await window.bdMusic.sendFeedback(content)
      if (result.ok) {
        setFeedback('')
        showToast('反馈已提交到 GitHub，感谢你的反馈')
      } else {
        showToast(result.message || '反馈提交失败')
      }
    } catch {
      showToast('反馈提交失败，请稍后重试')
    } finally {
      setSending(false)
    }
  }

  const openConfigFile = async (): Promise<void> => {
    if (typeof window.bdMusic?.openFeedbackConfig !== 'function') {
      showToast('当前版本暂不支持打开配置文件')
      return
    }
    try {
      const result = await window.bdMusic.openFeedbackConfig()
      setConfigPath(result.path)
      if (result.error) showToast('无法打开反馈配置文件')
    } catch {
      showToast('无法打开反馈配置文件')
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <HardDrive size={14} />
            SETTINGS
          </span>
          <h1>设置</h1>
          <p>界面背景、本地缓存与音乐快捷键</p>
        </div>
        <div className="settings-card-actions">
          <span className="badge badge-blue" title="当前运行的版本号">
            版本 v{version || '读取中…'}
          </span>
          <button className="ghost-btn" onClick={() => void refresh()} disabled={Boolean(busy)}>
            <RotateCw size={14} />
            刷新
          </button>
        </div>
      </div>

      <section className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>界面背景</h2>
            <p>奶娃插画铺在窗口最底层，遮罩会跟随当前主题自动调节明暗，选中即时生效</p>
          </div>
          <span className="badge badge-blue">
            <Palette size={12} />
            {backgroundName}
          </span>
        </div>
        <BackgroundPicker />
      </section>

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
        </div>
        <p className="settings-note">
          已缓存的歌曲点开即可播放；未缓存的歌曲会在播放的同时自动下载到本地，下次切到这首歌时直接读取磁盘。
        </p>
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>音乐快捷键</h2>
            <p>在播放器任意页面按下即可控制音乐，输入框聚焦时快捷键自动失效</p>
          </div>
          <div className="settings-card-actions">
            <span className="badge badge-blue">
              <Keyboard size={12} />
              {SHORTCUT_DEFS.length} 组
            </span>
            <button className="ghost-btn shortcut-reset-text" onClick={resetShortcuts}>
              <RotateCcw size={13} />
              恢复默认
            </button>
          </div>
        </div>

        {SHORTCUT_DEFS.map((def) => (
          <ShortcutRow
            key={def.id}
            def={def}
            capturing={capturingId === def.id}
            onCapture={setCapturing}
          />
        ))}
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>反馈</h2>
            <p>写下遇到的问题或想要的功能，内容会作为 issue 提交到 GitHub</p>
          </div>
          <span className="badge badge-blue">
            <Github size={12} />
            GitHub Issue
          </span>
        </div>

        <div className="feedback-body">
          <textarea
            className="feedback-input"
            value={feedback}
            maxLength={FEEDBACK_MAX_LENGTH}
            placeholder="例如：某首歌播放时卡顿、某个页面显示异常，或希望新增什么功能…"
            onChange={(event) => setFeedback(event.target.value)}
            disabled={sending}
          />
          <div className="feedback-foot">
            <span className="feedback-count">
              {feedback.length} / {FEEDBACK_MAX_LENGTH}
            </span>
            <button
              className="primary-btn"
              onClick={() => void submitFeedback()}
              disabled={sending || !feedback.trim()}
            >
              {sending ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
              {sending ? '提交中…' : '提交反馈'}
            </button>
          </div>

          <div className="feedback-config">
            <code className="feedback-config-path" title={configPath}>
              {configPath || '读取中…'}
            </code>
            <button className="ghost-btn small" onClick={() => void openConfigFile()}>
              <FileJson size={14} />
              打开配置文件
            </button>
          </div>
          <p className="feedback-config-note">
            token 与仓库地址保存在上面这个文件里，修改后重启应用生效。
          </p>
        </div>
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
