import { useAppStore } from './store'

/**
 * 任务栏缩略图裁剪：Windows 悬停任务栏图标时显示的是窗口缩略图，
 * 这里把界面里当前歌曲的封面元素位置上报给主进程，用 setThumbnailClip
 * 只截取封面区域，而不是整窗截图。
 */

type ClipRect = { x: number; y: number; width: number; height: number }

/** 当前歌曲封面：播放栏的小封面，以及「正在播放」页的大封面（打开时取更大的那个） */
const COVER_SELECTOR = '.player-cover, .np-cover'

let resizeObserver: ResizeObserver | null = null
let observedCover: HTMLElement | null = null
let frame = 0
let lastKey = ''

function coverImage(element: HTMLElement): HTMLImageElement | null {
  const image = element.querySelector('img')
  return image instanceof HTMLImageElement ? image : null
}

function isVisible(element: HTMLElement): boolean {
  const check = (
    element as HTMLElement & {
      checkVisibility?: (options?: { checkOpacity?: boolean; checkVisibilityCSS?: boolean }) => boolean
    }
  ).checkVisibility
  if (typeof check === 'function') return check.call(element, { checkVisibilityCSS: true })
  const rect = element.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

/** 选出界面里面积最大、且已经加载出图片的封面（正在播放页打开时优先用大封面） */
function pickCover(): HTMLElement | null {
  let best: HTMLElement | null = null
  let bestArea = 0
  document.querySelectorAll<HTMLElement>(COVER_SELECTOR).forEach((element) => {
    const image = coverImage(element)
    if (!image || image.naturalWidth === 0 || !isVisible(element)) return
    const rect = element.getBoundingClientRect()
    const area = rect.width * rect.height
    if (area > bestArea) {
      best = element
      bestArea = area
    }
  })
  return best
}

/**
 * 换算成窗口客户区内的 DIP 坐标。
 *
 * getBoundingClientRect 是 CSS 像素（也就是窗口客户区里的 DIP），
 * setThumbnailClip 接收的是窗口客户区的 DIP 坐标，Electron 内部会按当前显示器
 * 的缩放再换算成物理像素（见 TaskbarHost::SetThumbnailClip 的 DIPToScreenRect），
 * 所以这里直接上报 CSS 像素，不能再乘 devicePixelRatio，否则高 DPI 下会被二次放大。
 * 「正在播放」页的封面在旋转，直接用矩形会随动画抖动，这里取中心 + 布局尺寸拼出稳定方框。
 */
function clipRectOf(element: HTMLElement): ClipRect | null {
  const image = coverImage(element)
  if (!image || image.naturalWidth === 0) return null
  const box = image.getBoundingClientRect()
  const width = image.offsetWidth
  const height = image.offsetHeight
  if (box.width <= 0 || box.height <= 0 || width <= 0 || height <= 0) return null

  const left = box.left + box.width / 2 - width / 2
  const top = box.top + box.height / 2 - height / 2
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight

  let x = Math.round(left)
  let y = Math.round(top)
  let w = Math.round(width)
  let h = Math.round(height)
  // 夹在窗口客户区里，避免封面贴近边缘时算出窗口外的裁剪区
  x = Math.max(0, Math.min(x, Math.round(viewportWidth) - 1))
  y = Math.max(0, Math.min(y, Math.round(viewportHeight) - 1))
  w = Math.max(1, Math.min(w, Math.round(viewportWidth) - x))
  h = Math.max(1, Math.min(h, Math.round(viewportHeight) - y))
  return { x, y, width: w, height: h }
}

function emit(rect: ClipRect | null): void {
  const key = rect ? `${rect.x},${rect.y},${rect.width},${rect.height}` : ''
  if (key === lastKey) return
  lastKey = key
  window.bdMusic.setThumbnailClip(rect)
}

function sync(): void {
  const state = useAppStore.getState()
  const song = state.queue[state.currentIndex]
  // 没有歌曲、取不到封面时清掉裁剪，恢复整窗缩略图
  const cover = song ? pickCover() : null
  if (cover !== observedCover) {
    resizeObserver?.disconnect()
    observedCover = cover
    if (cover && resizeObserver) resizeObserver.observe(cover)
  }
  emit(cover ? clipRectOf(cover) : null)
}

function schedule(): void {
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    sync()
  })
}

/** 开始跟随封面元素：切歌、主题切换、窗口/封面尺寸变化都会重新上报裁剪区 */
export function initThumbnailCover(): () => void {
  if (typeof window.bdMusic?.setThumbnailClip !== 'function') return () => undefined

  resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null

  const mutation = new MutationObserver(schedule)
  // 主题切换挂在 <html data-theme> 上
  mutation.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'data-theme']
  })
  // 切歌 / 打开「正在播放」页 / 图片地址变化都会改 DOM
  mutation.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src', 'class', 'style']
  })

  let dprQuery: MediaQueryList | null = null
  function onDprChange(): void {
    watchDpr()
    schedule()
  }
  function watchDpr(): void {
    dprQuery?.removeEventListener('change', onDprChange)
    dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    dprQuery.addEventListener('change', onDprChange)
  }

  window.addEventListener('resize', schedule)
  // 封面图片异步加载完成 / 失败后重新判断是否还能裁剪
  document.addEventListener('load', schedule, true)
  document.addEventListener('error', schedule, true)
  watchDpr()
  schedule()

  return () => {
    mutation.disconnect()
    resizeObserver?.disconnect()
    resizeObserver = null
    observedCover = null
    window.removeEventListener('resize', schedule)
    document.removeEventListener('load', schedule, true)
    document.removeEventListener('error', schedule, true)
    dprQuery?.removeEventListener('change', onDprChange)
    if (frame) cancelAnimationFrame(frame)
    frame = 0
  }
}
