import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Music4, Sparkles, Volume2, VolumeX, Wind } from 'lucide-react'
import { useAppStore } from '../store'
import { playXmasCarol } from '../player'
import { XmasScene } from '../xmas/scene'
import { XmasSfx } from '../xmas/audio'
import { xmasPalette } from '../xmas/theme'
import '../xmas-tree.css'

/**
 * 「点左上角 BD Music 标识」进入的圣诞树彩蛋。
 *
 * 场景移植自 MochiTree（MIT，Copyright (c) 2026 MochiServe Studio），
 * 用 canvas 2D 在项目里原生重绘，不嵌 iframe、不依赖远程脚本。
 * 作为覆盖层渲染，不接管底下的播放器。
 *
 * 进入时会把《All I Want for Christmas Is You》按歌名 + 歌手搜出来，
 * 插到当前曲目的下一位并播放（不替换用户的播放列表）；搜不到就静默不播。
 * 这里的音效开关只控制彩蛋自己的拟音，默认关闭，与音乐互不干扰。
 */
export default function XmasTree() {
  const open = useAppStore((state) => state.showXmasTree)
  const setOpen = useAppStore((state) => state.setShowXmasTree)
  const theme = useAppStore((state) => state.theme)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sceneRef = useRef<XmasScene | null>(null)
  const sfxRef = useRef<XmasSfx | null>(null)
  const [sound, setSound] = useState(false)
  const [pokes, setPokes] = useState(0)
  const [tip, setTip] = useState<{ label: string; x: number; y: number } | null>(null)
  const [ready, setReady] = useState(false)

  const close = useCallback(() => setOpen(false), [setOpen])

  // 场景生命周期跟着开合走：关掉就销毁，避免后台空转
  useEffect(() => {
    if (!open) return undefined
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const sfx = new XmasSfx()
    sfxRef.current = sfx
    let disposed = false
    const scene = new XmasScene(canvas, xmasPalette(useAppStore.getState().theme), {
      onPoke: (index) => {
        setPokes((value) => value + 1)
        sfx.poke(index)
      },
      onHover: (info) => {
        setTip(info ? { label: `麻薯 #${String(info.index + 1).padStart(2, '0')}`, x: info.x, y: info.y } : null)
      }
    })
    sceneRef.current = scene
    void scene
      .load()
      .then(() => {
        if (disposed) return
        setReady(true)
        scene.start()
      })
      .catch(() => {
        if (!disposed) setReady(false)
      })
    return () => {
      disposed = true
      scene.dispose()
      sfx.dispose()
      sceneRef.current = null
      sfxRef.current = null
      setReady(false)
      setTip(null)
    }
  }, [open])

  useEffect(() => {
    sceneRef.current?.setPalette(xmasPalette(theme))
  }, [theme])

  useEffect(() => {
    sfxRef.current?.setEnabled(sound)
  }, [sound])

  // 进入彩蛋就点播圣诞歌；已经在放同一首就保持原位，搜不到则什么也不发生
  useEffect(() => {
    if (!open) return
    void playXmasCarol()
  }, [open])

  // Esc 退出，且不触发底层的快捷键
  useEffect(() => {
    if (!open) return undefined
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, setOpen])

  if (!open) return null

  const choir = (): void => {
    sceneRef.current?.triggerChoir()
    sfxRef.current?.chime()
  }

  const fireworks = (): void => {
    sceneRef.current?.triggerFireworks()
    sfxRef.current?.chime()
  }

  return (
    <div className="xmas-overlay" role="dialog" aria-modal="true" aria-label="BD Music 圣诞树彩蛋">
      <canvas ref={canvasRef} className="xmas-canvas" />

      <div className="xmas-chrome">
        <div className="xmas-head">
          <div className="xmas-title">
            <span className="xmas-badge">
              <Sparkles size={13} />
            </span>
            <div>
              <strong>星盘奇境 · Mochi Tree</strong>
              <small>64 只麻薯青蛙挂在松塔上，等你戳一下</small>
            </div>
          </div>
          <div className="xmas-actions">
            <button type="button" className="xmas-chip" onClick={choir} title="所有麻薯按顺序弹一遍">
              <Music4 size={14} />
              <span>合唱波</span>
            </button>
            <button type="button" className="xmas-chip" onClick={fireworks} title="放一场烟花">
              <Wind size={14} />
              <span>烟花</span>
            </button>
            <button
              type="button"
              className={sound ? 'xmas-chip is-on' : 'xmas-chip'}
              onClick={() => setSound((value) => !value)}
              title={sound ? '关闭彩蛋音效（音乐会照常播放）' : '打开彩蛋音效（音乐继续播放）'}
              aria-pressed={sound}
            >
              {sound ? <Volume2 size={14} /> : <VolumeX size={14} />}
              <span>{sound ? '音效开' : '音效关'}</span>
            </button>
            <button type="button" className="xmas-back" onClick={close} title="返回（Esc）">
              <ArrowLeft size={15} />
              <span>返回</span>
              <kbd>Esc</kbd>
            </button>
          </div>
        </div>

        <div className="xmas-foot">
          <span className="xmas-hint">拖动旋转 · 滚轮缩放 · 双击复位 · 点麻薯戳一下</span>
          <span className="xmas-stats">
            {pokes > 0 ? `已戳 ${pokes} 次` : '彩蛋 · 只插一首圣诞歌，播放列表不变'}
          </span>
          <span className="xmas-credit">场景移植自 MochiTree · MIT · MochiServe Studio</span>
        </div>
      </div>

      {tip && (
        <div className="xmas-tip" style={{ left: tip.x, top: tip.y }}>
          {tip.label}
        </div>
      )}

      {!ready && (
        <div className="xmas-loading">
          <span className="xmas-loading-dot" />
          正在把麻薯挂上树…
        </div>
      )}
    </div>
  )
}
