import type { LyricColor, LyricStyle, LyricWindowState } from '../../../main/lyric-window'

/**
 * 歌词右键菜单：和歌词浮窗共用一份 HTML / CSS，靠 location.hash 分流到 menu 模式。
 * 菜单本身是独立的小窗口（主进程按光标摆放），所以这里只管画内容、量尺寸、发指令。
 */

const FONT_MIN = 14
const FONT_MAX = 72
const FONT_STEP = 2
/** 菜单四周留一圈透明边，圆角和投影才不会被窗口边缘切掉 */
const MENU_MARGIN = 16

export function mountLyricMenu(): void {
  const root = document.documentElement
  const menu = document.getElementById('menu') as HTMLDivElement
  const sizeLabel = document.getElementById('menu-size') as HTMLSpanElement
  const styleGroup = document.getElementById('menu-styles') as HTMLDivElement
  const colorGroup = document.getElementById('menu-colors') as HTMLDivElement
  const fontDown = menu.querySelector('[data-act="font-down"]') as HTMLButtonElement
  const fontUp = menu.querySelector('[data-act="font-up"]') as HTMLButtonElement

  let state: LyricWindowState | null = null
  let reported = { width: 0, height: 0 }

  function report(): void {
    const rect = menu.getBoundingClientRect()
    const width = Math.ceil(rect.width) + MENU_MARGIN * 2
    const height = Math.ceil(rect.height) + MENU_MARGIN * 2
    if (width === reported.width && height === reported.height) return
    reported = { width, height }
    window.bdMusic.fitLyricMenu(width, height)
  }

  function applyState(next: LyricWindowState): void {
    state = next
    root.dataset.style = next.style
    root.dataset.theme = next.theme
    root.dataset.color = next.color
    sizeLabel.textContent = String(next.fontSize)
    fontDown.disabled = next.fontSize <= FONT_MIN
    fontUp.disabled = next.fontSize >= FONT_MAX
    for (const chip of Array.from(styleGroup.querySelectorAll<HTMLButtonElement>('.menu-chip'))) {
      chip.classList.toggle('is-active', chip.dataset.style === next.style)
    }
    for (const swatch of Array.from(colorGroup.querySelectorAll<HTMLButtonElement>('.menu-swatch'))) {
      swatch.classList.toggle('is-active', swatch.dataset.color === next.color)
    }
    report()
  }

  function applyFont(value: number): void {
    if (!state) return
    const next = Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(value)))
    if (next === state.fontSize) return
    applyState({ ...state, fontSize: next })
    void window.bdMusic.setLyricFontSize(next)
  }

  menu.addEventListener('click', (event) => {
    const target = event.target as HTMLElement

    // 样式 / 颜色：改完就收起菜单，让用户立刻看到歌词的变化
    const chip = target.closest('.menu-chip') as HTMLButtonElement | null
    if (chip?.dataset.style) {
      void window.bdMusic.setLyricStyle(chip.dataset.style as LyricStyle)
      window.bdMusic.closeLyricMenu()
      return
    }
    const swatch = target.closest('.menu-swatch') as HTMLButtonElement | null
    if (swatch?.dataset.color) {
      void window.bdMusic.setLyricColor(swatch.dataset.color as LyricColor)
      window.bdMusic.closeLyricMenu()
      return
    }

    if (!state) return
    const act = (target.closest('[data-act]') as HTMLElement | null)?.dataset.act
    if (act === 'font-down') applyFont(state.fontSize - FONT_STEP)
    else if (act === 'font-up') applyFont(state.fontSize + FONT_STEP)
    else if (act === 'lock') {
      void window.bdMusic.setLyricLocked(true)
      window.bdMusic.closeLyricMenu()
    } else if (act === 'close') {
      void window.bdMusic.setLyricVisible(false)
      window.bdMusic.closeLyricMenu()
    }
  })

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') window.bdMusic.closeLyricMenu()
  })
  // 菜单窗口里右键不再弹系统菜单
  window.addEventListener('contextmenu', (event) => event.preventDefault())

  window.bdMusic.onLyricState(applyState)
  void window.bdMusic.getLyricState().then(applyState)
}
