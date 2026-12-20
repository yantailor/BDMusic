import { BrowserWindow, nativeImage } from 'electron'
import type { MediaCommand } from './shortcuts'

/**
 * Windows 任务栏缩略图按钮：上一首 / 播放暂停 / 下一首。
 *
 * 图标是 16×16 的代码绘制位图，颜色与仓库里的奶娃图标一致（奶油黄主体 + 深墨描边），
 * 这样不额外引入图片资源，打包时也不用改 extraResources；同一套画法在深浅色任务栏上都看得清。
 */

const SIZE = 16
/** 4×4 超采样，保证 16px 下三角和圆角的边缘不锯齿 */
const SAMPLES = 4

type Rgb = [number, number, number]

/** 奶娃主体奶油黄：上亮下暗，和 logo 的受光方向一致 */
const CREAM_TOP: Rgb = [252, 238, 190]
const CREAM_BOTTOM: Rgb = [226, 196, 112]
/** 描边取 logo 里护手的深灰 */
const INK: Rgb = [38, 46, 64]

/** 圆角矩形（坐标为 16×16 像素空间） */
function roundedRect(x0: number, y0: number, x1: number, y1: number, radius: number) {
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const hw = Math.max(0, (x1 - x0) / 2 - radius)
  const hh = Math.max(0, (y1 - y0) / 2 - radius)
  return (x: number, y: number): boolean => {
    const dx = Math.abs(x - cx) - hw
    const dy = Math.abs(y - cy) - hh
    const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0))
    const inside = Math.min(Math.max(dx, dy), 0)
    return outside + inside - radius <= 0
  }
}

type Inside = (x: number, y: number) => boolean

function triangle(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): Inside {
  const sign = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number =>
    (px - rx) * (qy - ry) - (qx - rx) * (py - ry)
  return (x, y) => {
    const d1 = sign(x, y, ax, ay, bx, by)
    const d2 = sign(x, y, bx, by, cx, cy)
    const d3 = sign(x, y, cx, cy, ax, ay)
    const hasNeg = d1 < 0 || d2 < 0 || d3 < 0
    const hasPos = d1 > 0 || d2 > 0 || d3 > 0
    return !(hasNeg && hasPos)
  }
}

function union(...shapes: Inside[]): Inside {
  return (x, y) => shapes.some((shape) => shape(x, y))
}

/** 每个像素的覆盖度（0~1），用超采样统计形状内点数 */
function rasterize(inside: Inside): Float32Array {
  const coverage = new Float32Array(SIZE * SIZE)
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      let hits = 0
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          if (inside(px + (sx + 0.5) / SAMPLES, py + (sy + 0.5) / SAMPLES)) hits += 1
        }
      }
      coverage[py * SIZE + px] = hits / (SAMPLES * SAMPLES)
    }
  }
  return coverage
}

/** 3×3 邻域膨胀：把填充区域向外扩 1px，膨胀与原图之差就是 1px 描边 */
function dilate(coverage: Float32Array): Float32Array {
  const out = new Float32Array(SIZE * SIZE)
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      let max = 0
      for (let ny = Math.max(0, py - 1); ny <= Math.min(SIZE - 1, py + 1); ny++) {
        for (let nx = Math.max(0, px - 1); nx <= Math.min(SIZE - 1, px + 1); nx++) {
          max = Math.max(max, coverage[ny * SIZE + nx])
        }
      }
      out[py * SIZE + px] = max
    }
  }
  return out
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

/** 按「描边在下、奶油黄在上」合成，再写成 nativeImage 需要的预乘 BGRA 位图 */
function bitmapOf(shape: Inside): Electron.NativeImage {
  const fill = rasterize(shape)
  const outline = dilate(fill)
  const bitmap = Buffer.alloc(SIZE * SIZE * 4)

  for (let py = 0; py < SIZE; py++) {
    const cream = mix(CREAM_TOP, CREAM_BOTTOM, py / (SIZE - 1))
    for (let px = 0; px < SIZE; px++) {
      const index = py * SIZE + px
      const fillAlpha = fill[index]
      const strokeAlpha = Math.max(0, outline[index] - fillAlpha) * 0.92
      // 先画描边，再把奶油黄叠上去
      const alpha = fillAlpha + strokeAlpha * (1 - fillAlpha)
      if (alpha <= 0) continue
      const r = (cream[0] * fillAlpha + INK[0] * strokeAlpha * (1 - fillAlpha)) / alpha
      const g = (cream[1] * fillAlpha + INK[1] * strokeAlpha * (1 - fillAlpha)) / alpha
      const b = (cream[2] * fillAlpha + INK[2] * strokeAlpha * (1 - fillAlpha)) / alpha
      const offset = index * 4
      // 预乘后写入：位图字节序是 BGRA
      bitmap[offset] = Math.round(b * alpha)
      bitmap[offset + 1] = Math.round(g * alpha)
      bitmap[offset + 2] = Math.round(r * alpha)
      bitmap[offset + 3] = Math.round(alpha * 255)
    }
  }

  return nativeImage.createFromBitmap(bitmap, { width: SIZE, height: SIZE, scaleFactor: 1 })
}

const SHAPES = {
  // 上一首：竖条 + 左指三角
  previous: union(
    roundedRect(3, 4.2, 4.8, 11.8, 0.7),
    triangle(12.9, 3.7, 12.9, 12.3, 5.6, 8)
  ),
  // 播放：右指三角
  play: triangle(4.6, 3.4, 13.1, 8, 4.6, 12.6),
  // 暂停：两根圆角竖条
  pause: union(roundedRect(4.2, 3.4, 6.9, 12.6, 1), roundedRect(9.1, 3.4, 11.8, 12.6, 1)),
  // 下一首：右指三角 + 竖条
  next: union(
    triangle(3.1, 3.7, 3.1, 12.3, 10.4, 8),
    roundedRect(11.2, 4.2, 13, 11.8, 0.7)
  )
}

const icons: Partial<Record<keyof typeof SHAPES, Electron.NativeImage>> = {}

function iconOf(kind: keyof typeof SHAPES): Electron.NativeImage {
  const cached = icons[kind]
  if (cached) return cached
  const image = bitmapOf(SHAPES[kind])
  icons[kind] = image
  return image
}

/** 供实测脚本导出图标，正常运行时不会调用 */
export function thumbarIconImages(): Electron.NativeImage[] {
  return [iconOf('previous'), iconOf('play'), iconOf('pause'), iconOf('next')]
}

let target: BrowserWindow | null = null
let playing = false
let send: (command: MediaCommand) => void = () => undefined

/**
 * 绑定窗口并画第一版按钮。
 * 非 Windows 直接跳过：其他平台没有任务栏缩略图工具栏。
 */
export function initThumbar(window: BrowserWindow, onCommand: (command: MediaCommand) => void): void {
  if (process.platform !== 'win32') return
  target = window
  send = onCommand
  sync()
}

/** 播放状态变化时刷新按钮图标（播放中显示暂停图标） */
export function setThumbarPlaying(value: boolean): void {
  if (process.platform !== 'win32') return
  if (playing === value) return
  playing = value
  sync()
}

function sync(): void {
  if (process.platform !== 'win32') return
  if (!target || target.isDestroyed()) return
  target.setThumbarButtons([
    {
      icon: iconOf('previous'),
      tooltip: '上一首',
      click: () => send('previous')
    },
    {
      icon: iconOf(playing ? 'pause' : 'play'),
      tooltip: playing ? '暂停' : '播放',
      click: () => send('playPause')
    },
    {
      icon: iconOf('next'),
      tooltip: '下一首',
      click: () => send('next')
    }
  ])
}
