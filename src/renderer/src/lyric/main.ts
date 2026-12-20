import type { LyricWindowPayload, LyricWindowState } from '../../../main/lyric-window'
import './lyric.css'

/**
 * 桌面歌词浮窗的渲染进程：只做三件事——按主进程下发的状态换样式、把歌词画出来、
 * 处理 Ctrl+滚轮 改字号。歌词解析和当前行计算都在主窗口里完成。
 */

const FONT_MIN = 14
const FONT_MAX = 72

const root = document.documentElement
const surface = document.getElementById('lyric') as HTMLDivElement
const mainLine = document.getElementById('line-main') as HTMLDivElement
const subLine = document.getElementById('line-sub') as HTMLDivElement

let state: LyricWindowState | null = null
let shownText = ''

function applyState(next: LyricWindowState): void {
  state = next
  root.dataset.style = next.style
  root.dataset.theme = next.theme
  root.dataset.locked = String(next.locked)
  root.style.setProperty('--lyric-size', `${next.fontSize}px`)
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

window.addEventListener(
  'wheel',
  (event) => {
    if (!event.ctrlKey || !state) return
    event.preventDefault()
    const next = Math.min(FONT_MAX, Math.max(FONT_MIN, state.fontSize + (event.deltaY < 0 ? 2 : -2)))
    if (next === state.fontSize) return
    applyState({ ...state, fontSize: next })
    void window.bdMusic.setLyricFontSize(next)
  },
  { passive: false }
)

window.bdMusic.onLyricState(applyState)
window.bdMusic.onLyricPayload(render)
void window.bdMusic.getLyricState().then(applyState)
