import {
  ChevronDown,
  FolderOpen,
  Github,
  HardDrive,
  Keyboard,
  Loader2,
  Monitor,
  Palette,
  RotateCcw,
  RotateCw,
  Send,
  Sparkles,
  Trash2,
  X
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { FEEDBACK_MAX_LENGTH } from '../../../shared/constants'
import type { LyricStyle, LyricWindowState } from '../../../main/lyric-window'
import type { PetWindowState } from '../../../main/pet-window'
import BackgroundPicker from '../components/BackgroundPicker'
import { ConfirmDialog } from '../components/Dialogs'
import Slider from '../components/Slider'
import { UpdateDialog } from '../components/UpdatePrompt'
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
import type { CacheInfo, RecommendStats, UpdateInfo } from '../types'
import { cn, formatBytes } from '../utils'

const LIMITS = [512 * 1024 * 1024, 1024 * 1024 * 1024, 2 * 1024 * 1024 * 1024, 4 * 1024 * 1024 * 1024, 8 * 1024 * 1024 * 1024]

/** 桌面歌词的三种样式，和歌词窗口里的 data-style 一一对应 */
const LYRIC_STYLES: Array<{ id: LyricStyle; name: string; hint: string }> = [
  { id: 'minimal', name: '极简', hint: '只显示当前行，居中并带一圈细描边' },
  { id: 'double', name: '双行', hint: '当前行加粗，下一行或译文半透明显示' },
  { id: 'card', name: '卡片', hint: '半透明圆角底，更有分量、也更不挑背景' }
]

const LYRIC_FONT_MIN = 14
const LYRIC_FONT_MAX = 72

/** 桌宠玩法说明：和 pet/main.ts 里实际实现的动作一一对应，默认收起 */
const PET_GUIDE: Array<{ action: string; effect: string }> = [
  { action: '拖动', effect: '按住奶蛙拖到任意位置，松手后记住坐标，下次启动回到原位；拖动全程尺寸不变，画面冻结不重绘' },
  { action: '单击', effect: '后仰笑一下，头顶冒一句怪话' },
  { action: '双击', effect: '直接进入 3.2 秒暴走：彩虹残影 + 满屏笑声粒子 + 原版狂笑动画' },
  { action: '打字', effect: '在 BD Music 里打字（含 B 站 / 抖音 / YouTube 内嵌页），奶蛙左右手交替伸向键盘，头顶只留最近 6 个按键' },
  { action: '连击', effect: '1.2 秒内敲满 8 次触发一次暴走，冷却 3.6 秒，避免一直发疯' },
  { action: '右键', effect: '换一套配色（黄 / 抹茶 / 蜜桃 / 冰蓝），选择会被记住' },
  { action: '尺寸', effect: '四档尺寸即时生效并记住，窗口与角色同步缩放，以脚底为锚点不会乱跳' },
  { action: '音效', effect: '默认静音；打开后只有狂笑/暴走会放出原版笑声，其余时间完全不出声' },
  { action: '放音乐', effect: '播放中跟着节奏轻轻晃动，暂停就回到待机' },
  { action: '鼠标穿透', effect: '透明区域点击会穿透到桌面，只有压在奶蛙身上才是可点的，不挡主窗口操作' }
]

/** 桌宠尺寸档位：值与主进程 PET_SCALES 对应 */
const PET_SIZE_OPTIONS: Array<{ id: PetWindowState['size']; name: string }> = [
  { id: 'small', name: '小' },
  { id: 'normal', name: '标准' },
  { id: 'large', name: '大' },
  { id: 'huge', name: '特大' }
]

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
  const conflict = useAppStore((state) => state.shortcutConflicts.includes(def.id))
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
        {conflict && <small className="shortcut-conflict">该组合被其他程序占用</small>}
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
  const [recommend, setRecommend] = useState<RecommendStats | null>(null)
  const [version, setVersion] = useState('')
  const [busy, setBusy] = useState('')
  const [checking, setChecking] = useState(false)
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [capturingId, setCapturingId] = useState<ShortcutId | null>(null)
  const setCapturing = useCallback((id: ShortcutId | null) => setCapturingId(id), [])
  const [feedback, setFeedback] = useState('')
  const [sending, setSending] = useState(false)

  // 桌面歌词的状态由主进程持有，设置页只做展示与转发
  const lyricSupported = typeof window.bdMusic?.getLyricState === 'function'
  const [lyricState, setLyricState] = useState<LyricWindowState | null>(null)
  const [lyricSize, setLyricSize] = useState(28)

  // 桌面宠物同样由主进程持有（开关 / 釉色 / 位置），这里只同步显示
  const petSupported = typeof window.bdMusic?.getPetState === 'function'
  const [petState, setPetState] = useState<PetWindowState | null>(null)

  useEffect(() => {
    if (typeof window.bdMusic?.getPetState !== 'function') return undefined
    let alive = true
    void window.bdMusic
      .getPetState()
      .then((state) => {
        if (alive) setPetState(state)
      })
      .catch(() => undefined)
    const off = window.bdMusic.onPetState((state) => setPetState(state))
    return () => {
      alive = false
      off()
    }
  }, [])

  useEffect(() => {
    if (typeof window.bdMusic?.getLyricState !== 'function') return undefined
    let alive = true
    void window.bdMusic
      .getLyricState()
      .then((state) => {
        if (!alive) return
        setLyricState(state)
        setLyricSize(state.fontSize)
      })
      .catch(() => undefined)
    const off = window.bdMusic.onLyricState((state) => {
      setLyricState(state)
      setLyricSize(state.fontSize)
    })
    return () => {
      alive = false
      off()
    }
  }, [])

  const changeLyricSize = useCallback((value: number) => {
    const size = Math.round(Math.min(LYRIC_FONT_MAX, Math.max(LYRIC_FONT_MIN, value)))
    setLyricSize(size)
    if (typeof window.bdMusic?.setLyricFontSize === 'function') void window.bdMusic.setLyricFontSize(size)
  }, [])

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

  // 个性化推荐的本机状态：曲库 / 特征覆盖 / 行为条数 / 召回权重
  const refreshRecommend = useCallback(async () => {
    if (typeof window.bdMusic?.getRecommendStats !== 'function') return
    try {
      setRecommend(await window.bdMusic.getRecommendStats())
    } catch {
      /* 状态读取失败不影响设置页其它功能 */
    }
  }, [])

  useEffect(() => {
    void refreshRecommend()
  }, [refreshRecommend])

  const resetRecommend = async (): Promise<void> => {
    if (typeof window.bdMusic?.resetRecommendConfig !== 'function') return
    try {
      setRecommend(await window.bdMusic.resetRecommendConfig())
      showToast('推荐权重已恢复默认')
    } catch {
      showToast('推荐权重重置失败')
    }
  }

  const clearDislikes = async (): Promise<void> => {
    if (typeof window.bdMusic?.clearRecommendDislikes !== 'function') return
    try {
      setRecommend(await window.bdMusic.clearRecommendDislikes())
      showToast('已清除「不喜欢」记录')
    } catch {
      showToast('清除失败')
    }
  }

  useEffect(() => {
    if (typeof window.bdMusic?.getVersion !== 'function') return
    window.bdMusic
      .getVersion()
      .then((value) => setVersion(value))
      .catch(() => setVersion(''))
  }, [])

  // 手动检查更新：不看「不再提醒」记录，也不写入它
  const checkUpdates = useCallback(async (): Promise<void> => {
    if (checking) return
    setChecking(true)
    try {
      if (typeof window.bdMusic?.checkUpdate !== 'function') {
        showToast('检查更新失败，请稍后再试')
        return
      }
      const result = await window.bdMusic.checkUpdate()
      if (result.status === 'update') {
        setUpdateInfo(result.info)
      } else if (result.status === 'latest') {
        showToast(`已是最新版本 v${result.currentVersion}`)
      } else {
        showToast('检查更新失败，请稍后再试')
      }
    } catch {
      showToast('检查更新失败，请稍后再试')
    } finally {
      setChecking(false)
    }
  }, [checking, showToast])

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
          <button
            className="ghost-btn"
            onClick={() => void checkUpdates()}
            disabled={checking}
            title="检查更新"
            aria-label="检查更新"
          >
            {checking ? <Loader2 size={14} className="spin" /> : <RotateCw size={14} />}
            {checking ? '检查中…' : '刷新'}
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
            <h2>桌面歌词</h2>
            <p>独立浮窗常驻桌面最上层，只显示歌词；锁定后鼠标穿透，不会挡住桌面上的操作</p>
          </div>
          <span className="badge badge-blue">
            <Monitor size={12} />
            {lyricState?.visible ? '显示中' : '已关闭'}
          </span>
        </div>

        <div className="settings-row">
          <div className="settings-label">
            <strong>显示桌面歌词</strong>
            <small>在屏幕底部弹出歌词浮窗，不进任务栏；没有歌词时显示「暂无歌词」</small>
          </div>
          <div className="settings-control">
            <button
              className={cn('switch', lyricState?.visible && 'is-on')}
              role="switch"
              aria-checked={lyricState?.visible ?? false}
              aria-label="显示桌面歌词"
              disabled={!lyricSupported}
              onClick={() => void window.bdMusic.setLyricVisible(!lyricState?.visible)}
            >
              <span className="switch-knob" />
            </button>
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-label">
            <strong>锁定歌词窗口</strong>
            <small>锁定后窗口不响应鼠标，点击会穿透到下面的窗口；解锁后按住歌词即可拖动，位置自动记住</small>
          </div>
          <div className="settings-control">
            <button
              className={cn('switch', lyricState?.locked && 'is-on')}
              role="switch"
              aria-checked={lyricState?.locked ?? false}
              aria-label="锁定歌词窗口"
              disabled={!lyricSupported || !lyricState?.visible}
              onClick={() => void window.bdMusic.setLyricLocked(!lyricState?.locked)}
            >
              <span className="switch-knob" />
            </button>
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-label">
            <strong>歌词样式</strong>
            <small>{LYRIC_STYLES.find((item) => item.id === lyricState?.style)?.hint || '选择歌词浮窗的排版风格'}</small>
          </div>
          <div className="settings-control limit-options">
            {LYRIC_STYLES.map((item) => (
              <button
                key={item.id}
                className={cn('limit-chip', lyricState?.style === item.id && 'is-active')}
                title={item.hint}
                disabled={!lyricSupported}
                onClick={() => void window.bdMusic.setLyricStyle(item.id)}
              >
                {item.name}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-label">
            <strong>歌词字号</strong>
            <small>{LYRIC_FONT_MIN}–{LYRIC_FONT_MAX}px 即时生效并记住，也能在歌词窗口里用 Ctrl+滚轮 调节</small>
          </div>
          <div className="settings-control lyric-size-control">
            <Slider
              value={lyricSize}
              min={LYRIC_FONT_MIN}
              max={LYRIC_FONT_MAX}
              onInput={changeLyricSize}
              onCommit={changeLyricSize}
              className="lyric-size-slider"
              ariaLabel="歌词字号"
            />
            <span className="lyric-size-value">{Math.round(lyricSize)} px</span>
          </div>
        </div>
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>桌面宠物</h2>
            <p>一只独立浮窗的奶蛙，透明无边框、置顶、不抢焦点，退出主程序时一起关掉</p>
          </div>
          <span className="badge badge-blue">
            <Sparkles size={12} />
            {petState?.enabled ? '待机中' : '已关闭'}
          </span>
        </div>

        <div className="settings-row">
          <div className="settings-label">
            <strong>显示桌面宠物</strong>
            <small>
              默认关闭，开启后立刻出现在屏幕右下角；位置和配色都会被记住，托盘右键菜单也能直接开关
            </small>
          </div>
          <div className="settings-control">
            <button
              className={cn('switch', petState?.enabled && 'is-on')}
              role="switch"
              aria-checked={petState?.enabled ?? false}
              aria-label="显示桌面宠物"
              disabled={!petSupported}
              onClick={() => void window.bdMusic.setPetEnabled(!petState?.enabled)}
            >
              <span className="switch-knob" />
            </button>
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-label">
            <strong>尺寸</strong>
            <small>四档尺寸即时生效并记住；切换时以脚底为锚点缩放，窗口与画面同步</small>
          </div>
          <div className="settings-control limit-options">
            {PET_SIZE_OPTIONS.map((item) => (
              <button
                key={item.id}
                className={cn('limit-chip', (petState?.size ?? 'normal') === item.id && 'is-active')}
                aria-pressed={(petState?.size ?? 'normal') === item.id}
                disabled={!petSupported}
                onClick={() => void window.bdMusic.setPetSize(item.id)}
              >
                {item.name}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-label">
            <strong>桌宠音效</strong>
            <small>默认关闭。打开后只在狂笑 / 暴走时放出原版笑声，其余动作与待机完全静音</small>
          </div>
          <div className="settings-control">
            <button
              className={cn('switch', petState?.sound && 'is-on')}
              role="switch"
              aria-checked={petState?.sound ?? false}
              aria-label="桌宠音效"
              disabled={!petSupported}
              onClick={() => void window.bdMusic.setPetSound(!petState?.sound)}
            >
              <span className="switch-knob" />
            </button>
          </div>
        </div>

        <details className="settings-disclosure">
          <summary>
            <span className="disclosure-title">玩法说明</span>
            <span className="disclosure-hint">怎么拖动、怎么互动、有哪些动作</span>
            <ChevronDown size={14} className="disclosure-arrow" />
          </summary>
          <dl className="pet-guide">
            {PET_GUIDE.map((item) => (
              <div className="pet-guide-row" key={item.action}>
                <dt>{item.action}</dt>
                <dd>{item.effect}</dd>
              </div>
            ))}
          </dl>
        </details>

        <p className="settings-note pet-credit">
          角色素材：NaiwaMagicPet by xjsbx8 · 作者授权个人非商业使用；图层装配与全部动画交互均在本项目内独立实现
        </p>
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
            <h2>个性化推荐</h2>
            <p>推荐按「音频特征 + 本地共现 + 短期兴趣」多路召回，权重存在本机 JSON 文件里，可随时恢复默认</p>
          </div>
          <span className="badge badge-blue">
            {recommend?.model.trained ? '完播模型已训练' : '规则打分'}
          </span>
        </div>

        <div className="settings-row">
          <div className="settings-label">
            <strong>本机数据</strong>
            <small>
              曲库 {recommend?.catalogTracks ?? 0} 首 · 已提取特征 {recommend?.featureTracks ?? 0} 首（其中真实音频特征{' '}
              {recommend?.audioFeatureTracks ?? 0} 首）· 行为记录 {recommend?.events ?? 0} 条
            </small>
          </div>
          <div className="settings-control">
            <span className="badge badge-blue">完播 {recommend?.completes ?? 0} 首</span>
            <span className="badge badge-blue">不喜欢 {recommend?.dislikes ?? 0} 首</span>
            <span className="badge badge-blue">共现 {recommend?.cooccurrencePairs ?? 0} 对</span>
            <span className="badge badge-blue">
              风格簇 {recommend?.clusters.k ?? 0} 个 / {recommend?.clusters.assigned ?? 0} 首
            </span>
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-label">
            <strong>召回权重</strong>
            <small>
              相似度 {recommend?.weights.i2i.toFixed(2) ?? '—'} · 共现{' '}
              {recommend?.weights.cooccurrence.toFixed(2) ?? '—'} · 相近歌手{' '}
              {recommend?.weights.artist.toFixed(2) ?? '—'} · 短期情绪 {recommend?.weights.mood.toFixed(2) ?? '—'}
            </small>
            <small>不喜欢降权幅度写在 recommend_config.json 里，重启后生效并从文件恢复</small>
          </div>
          <div className="settings-control">
            <button className="ghost-btn small" onClick={() => void refreshRecommend()}>
              <RotateCw size={13} />
              刷新
            </button>
            <button className="ghost-btn small" onClick={() => void resetRecommend()}>
              <RotateCcw size={13} />
              恢复默认权重
            </button>
            <button className="ghost-btn small" onClick={() => void clearDislikes()}>
              <X size={13} />
              清除不喜欢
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
            <p>带 Ctrl / Shift / Alt / Win 的组合在其他软件里也能控制音乐；空格等无修饰键的键只在窗口内生效，输入框聚焦时自动让路</p>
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
        </div>
      </section>

      {updateInfo && (
        <UpdateDialog info={updateInfo} onClose={() => setUpdateInfo(null)} allowSkip={false} />
      )}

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
