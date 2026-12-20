import type { LyricStyle, LyricWindowPayload, LyricWindowState } from '../../../main/lyric-window'
import { mountLyricMenu } from './menu'
import './lyric.css'

/**
 * 桌面歌词浮窗的渲染进程，一份入口带两个文档：
 * - lyric.html      歌词浮窗本体：画歌词、悬停工具条、拖动、右键唤起菜单
 * - lyric.html#menu 右键菜单本体：在独立小窗口里渲染，位置由主进程按光标摆放
 *
 * 歌词解析和当前行计算都在主窗口里完成，这里只负责画出来和就地控制。
 * 所有改动都先本地生效再写回主进程，设置页与浮窗因此始终保持一致。
 */

const FONT_MIN = 14
const FONT_MAX = 72
const FONT_STEP = 2
const STYLES: LyricStyle[] = ['minimal', 'double', 'card']

function clampFont(value: number): number {
  return Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(value)))
}

function mountLyricWindow(): void {
  const root = document.documentElement
  const surface = document.getElementById('lyric') as HTMLDivElement
  const mainLine = document.getElementById('line-main') as HTMLDivElement
  const subLine = document.getElementById('line-sub') as HTMLDivElement
  const toolbar = document.getElementById('toolbar') as HTMLDivElement

  let state: LyricWindowState | null = null
  let shownText = ''

  /** 拖动时的起始快照：光标屏幕坐标 + 窗口左上角，位移全部按绝对值算，拖动中窗口移动也不漂 */
  let drag: { id: number; screenX: number; screenY: number; winX: number; winY: number } | null = null
  let queued: { x: number; y: number } | null = null
  let frame = 0

  function flushMove(): void {
    frame = 0
    if (!queued) return
    window.bdMusic.moveLyricWindow(queued.x, queued.y)
    queued = null
  }

  function applyState(next: LyricWindowState): void {
    state = next
    root.dataset.style = next.style
    root.dataset.theme = next.theme
    root.dataset.color = next.color
    root.dataset.locked = String(next.locked)
    root.style.setProperty('--lyric-size', `${next.fontSize}px`)
    // 锁定后窗口鼠标穿透，不会再有 hover 事件，顺手把工具条状态复位
    if (next.locked) root.dataset.hover = 'false'
  }

  function applyFont(value: number): void {
    if (!state) return
    const next = clampFont(value)
    if (next === state.fontSize) return
    applyState({ ...state, fontSize: next })
    void window.bdMusic.setLyricFontSize(next)
  }

  function cycleStyle(): void {
    if (!state) return
    const next = STYLES[(STYLES.indexOf(state.style) + 1) % STYLES.length]
    void window.bdMusic.setLyricStyle(next)
  }

  function render(payload: LyricWindowPayload): void {
    const empty = !payload.text
    surface.classList.toggle('is-empty', empty)
    surface.classList.toggle('is-paused', !payload.isPlaying)

    const text = empty ? '暂无歌词' : payload.text
    if (text !== shownText) {
      shownText = text
      mainLine.textContent = text
      // 换行时轻轻上浮一下，节奏感和主窗口歌词一致
      if (!empty && typeof mainLine.animate === 'function') {
        mainLine.animate(
          [
            { opacity: 0, transform: 'translateY(8px)' },
            { opacity: 1, transform: 'none' }
          ],
          { duration: 260, easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)' }
        )
      }
    }

    // 双行与卡片式：优先显示译文，没有译文就显示下一行
    subLine.textContent = empty ? '' : payload.translation || payload.nextText
  }

  // 鼠标进出歌词窗口：工具条淡入 / 淡出（拖动过程中光标跑出窗口也不收起）
  document.body.addEventListener('mouseenter', () => {
    root.dataset.hover = 'true'
  })
  document.body.addEventListener('mouseleave', () => {
    if (drag) return
    root.dataset.hover = 'false'
  })

  toolbar.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest('button[data-act]') as HTMLButtonElement | null
    if (!button || !state) return
    const act = button.dataset.act
    if (act === 'font-down') applyFont(state.fontSize - FONT_STEP)
    else if (act === 'font-up') applyFont(state.fontSize + FONT_STEP)
    else if (act === 'style') cycleStyle()
    else if (act === 'lock') void window.bdMusic.setLyricLocked(true)
    else if (act === 'close') void window.bdMusic.setLyricVisible(false)
  })

  // 拖动：原生拖拽区（-webkit-app-region: drag）会把右键事件一起吞掉，
  // 这里改成渲染层接管，按住歌词用指针位移逐帧把窗口位置交给主进程
  surface.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !state || state.locked) return
    drag = {
      id: event.pointerId,
      screenX: event.screenX,
      screenY: event.screenY,
      winX: window.screenX,
      winY: window.screenY
    }
    root.dataset.dragging = 'true'
    surface.setPointerCapture(event.pointerId)
  })

  surface.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return
    queued = {
      x: drag.winX + (event.screenX - drag.screenX),
      y: drag.winY + (event.screenY - drag.screenY)
    }
    if (!frame) frame = requestAnimationFrame(flushMove)
  })

  const endDrag = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.id) return
    drag = null
    if (frame) {
      cancelAnimationFrame(frame)
      flushMove()
    }
    root.dataset.dragging = 'false'
    if (surface.hasPointerCapture(event.pointerId)) surface.releasePointerCapture(event.pointerId)
  }

  surface.addEventListener('pointerup', endDrag)
  surface.addEventListener('pointercancel', endDrag)

  // 右键：弹出就地控制菜单（锁定态收不到事件，主进程也会再挡一次）
  window.addEventListener('contextmenu', (event) => {
    event.preventDefault()
    if (!state || state.locked) return
    void window.bdMusic.openLyricMenu({ x: event.clientX, y: event.clientY })
  })

  window.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey || !state) return
      event.preventDefault()
      applyFont(state.fontSize + (event.deltaY < 0 ? FONT_STEP : -FONT_STEP))
    },
    { passive: false }
  )

  window.bdMusic.onLyricState(applyState)
  window.bdMusic.onLyricPayload(render)
  void window.bdMusic.getLyricState().then(applyState)
}

if (location.hash === '#menu') {
  document.body.dataset.mode = 'menu'
  mountLyricMenu()
} else {
  document.body.dataset.mode = 'lyric'
  mountLyricWindow()
}
