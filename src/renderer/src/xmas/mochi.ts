/**
 * 麻薯青蛙（Mochi Frog）贴图与五官装配。
 *
 * 移植自 MochiTree —— https://github.com/xjsbx8/mochi-tree
 * Copyright (c) 2026 MochiServe Studio，MIT License：
 *
 *   Permission is hereby granted, free of charge, to any person obtaining a copy of this
 *   software and associated documentation files (the "Software"), to deal in the Software
 *   without restriction, including without limitation the rights to use, copy, modify,
 *   merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
 *   permit persons to whom the Software is furnished to do so, subject to the following
 *   conditions: The above copyright notice and this permission notice shall be included in
 *   all copies or substantial portions of the Software. The software is provided "as is",
 *   without warranty of any kind, express or implied.
 *
 * 原项目用 9 帧 360° 转台贴图做出「转视角」的立体感，眼睛是贴图里没有的，
 * 由代码按转台表逐帧画上去；这里保留同样的做法，只是在 canvas 上重画。
 */
import frame0 from '../assets/mochi/frame-0.webp'
import frame1 from '../assets/mochi/frame-1.webp'
import frame2 from '../assets/mochi/frame-2.webp'
import frame3 from '../assets/mochi/frame-3.webp'
import frame4 from '../assets/mochi/frame-4.webp'
import frame5 from '../assets/mochi/frame-5.webp'
import frame6 from '../assets/mochi/frame-6.webp'
import frame7 from '../assets/mochi/frame-7.webp'
import frame8 from '../assets/mochi/frame-8.webp'

export const FRAME_SRC = [frame0, frame1, frame2, frame3, frame4, frame5, frame6, frame7, frame8]

/** 贴图原始单元格尺寸（450 × 460，脚底在 450 处） */
const CELL_W = 450
const CELL_H = 460
/** 转台表是 900 × 920 的实测值，除以 2 对齐到 450 × 460 */
const RIG_SCALE = 0.5
const EYE_BASE_RX = 14.2 * RIG_SCALE
const MAX_EYE_OFFSET = 7.4 * RIG_SCALE

export type GlazeKey = 'classic' | 'matcha' | 'cocoa' | 'berry'

/** 釉色：原项目用 source-atop 平涂给同一张贴图染出不同配色 */
export const GLAZES: Record<GlazeKey, { color: string; alpha: number; lid: string }> = {
  classic: { color: '#f5e4c3', alpha: 0.11, lid: '#f7e589' },
  matcha: { color: '#78ad83', alpha: 0.32, lid: '#a5cf9e' },
  cocoa: { color: '#ad7344', alpha: 0.3, lid: '#d9ab6c' },
  berry: { color: '#cf7c91', alpha: 0.3, lid: '#ebaab7' }
}

export const GLAZE_KEYS: GlazeKey[] = ['classic', 'matcha', 'cocoa', 'berry']

interface EyeMeta {
  x: number
  y: number
  rx: number
  ry: number
  vis: number
}

const HIDDEN: EyeMeta = { x: 0, y: 0, rx: 0, ry: 0, vis: 0 }

/** 0° 背面 → 90° 侧面 → 180° 正面的实测眼睛位置（已缩放到 450 × 460） */
const TURN_EYE_TABLE: Array<{ re: EyeMeta; le: EyeMeta }> = [
  { re: { x: 283.75, y: 60.4, rx: 1.9, ry: 7.1, vis: 0 }, le: HIDDEN },
  { re: { x: 280.1, y: 60.4, rx: 1.9, ry: 7.1, vis: 0 }, le: HIDDEN },
  { re: { x: 270.25, y: 60.4, rx: 2.35, ry: 7.1, vis: 0.062 }, le: HIDDEN },
  { re: { x: 259.05, y: 60.4, rx: 5.31, ry: 7.1, vis: 0.531 }, le: HIDDEN },
  { re: { x: 254.0, y: 60.4, rx: 6.5, ry: 7.1, vis: 1 }, le: HIDDEN },
  { re: { x: 240.5, y: 60.45, rx: 6.59, ry: 7.1, vis: 1 }, le: { x: 281.95, y: 60.85, rx: 2.97, ry: 7.1, vis: 0.177 } },
  { re: { x: 219.3, y: 60.65, rx: 6.8, ry: 7.1, vis: 1 }, le: { x: 272.75, y: 61.15, rx: 5.11, ry: 7.1, vis: 0.451 } },
  { re: { x: 200.25, y: 60.85, rx: 7.01, ry: 7.1, vis: 1 }, le: { x: 264.35, y: 61.5, rx: 6.58, ry: 7.1, vis: 0.726 } },
  { re: { x: 193.0, y: 60.9, rx: 7.1, ry: 7.1, vis: 1 }, le: { x: 261.05, y: 61.6, rx: 7.1, ry: 7.1, vis: 1 } }
]

/** 图集里每个格子按这个高度预渲染（够清晰又不太吃显存） */
const ATLAS_CELL_H = 184
const ATLAS_CELL_W = Math.round((ATLAS_CELL_H * CELL_W) / CELL_H)

export interface MochiFrame {
  /** 0..8 的连续帧号，帧间按小数部分交叉淡化 */
  frame: number
  /** 视角朝向：yaw 超过 90° 时贴图左右翻转 */
  flipX: boolean
}

/** 由视角角度换算转台帧号，公式同原项目 */
export function frameFromYaw(yaw: number): MochiFrame {
  const norm = Math.atan2(Math.sin(yaw), Math.cos(yaw))
  const absDeg = (Math.abs(norm) * 180) / Math.PI
  const index = Math.min(8, Math.max(0, 8 - absDeg / 22.5))
  return { frame: index, flipX: norm > 0.001 }
}

export interface MochiLook {
  /** -1..1 视线横移 */
  lookX: number
  /** -1..1 视线纵移 */
  lookY: number
  /** 0..1 眨眼（1 为完全闭合） */
  blink: number
  /** 0..1 腮红 */
  blush: number
  glaze: GlazeKey
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`mochi sprite failed: ${src}`))
    img.src = src
  })
}

export class MochiAtlas {
  private constructor(private readonly atlas: HTMLCanvasElement) {}

  /** 载入 9 帧贴图，并按 4 种釉色预染成一张图集（避免每帧逐只上色） */
  static async load(): Promise<MochiAtlas> {
    const images = await Promise.all(FRAME_SRC.map(loadImage))
    const canvas = document.createElement('canvas')
    canvas.width = ATLAS_CELL_W * FRAME_SRC.length
    canvas.height = ATLAS_CELL_H * GLAZE_KEYS.length
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('mochi atlas context unavailable')
    const scratch = document.createElement('canvas')
    scratch.width = ATLAS_CELL_W
    scratch.height = ATLAS_CELL_H
    const sctx = scratch.getContext('2d')
    if (!sctx) throw new Error('mochi scratch context unavailable')

    GLAZE_KEYS.forEach((key, row) => {
      const glaze = GLAZES[key]
      images.forEach((img, col) => {
        sctx.clearRect(0, 0, ATLAS_CELL_W, ATLAS_CELL_H)
        sctx.globalCompositeOperation = 'source-over'
        sctx.drawImage(img, 0, 0, ATLAS_CELL_W, ATLAS_CELL_H)
        // 只染角色本体，透明区域保持透明
        sctx.globalCompositeOperation = 'source-atop'
        sctx.globalAlpha = glaze.alpha
        sctx.fillStyle = glaze.color
        sctx.fillRect(0, 0, ATLAS_CELL_W, ATLAS_CELL_H)
        sctx.globalAlpha = 1
        sctx.globalCompositeOperation = 'source-over'
        ctx.drawImage(scratch, col * ATLAS_CELL_W, row * ATLAS_CELL_H)
      })
    })

    return new MochiAtlas(canvas)
  }

  /**
   * 画一只麻薯。坐标以「脚底中点」为原点：主体从 (-w/2, -h) 画到 (w/2, 0)。
   * 调用方负责 translate / rotate / scale，这里只处理转台帧与五官。
   */
  draw(
    ctx: CanvasRenderingContext2D,
    frame: MochiFrame,
    look: MochiLook,
    width: number,
    height: number,
    alpha: number
  ): void {
    const row = Math.max(0, GLAZE_KEYS.indexOf(look.glaze))
    const f0 = Math.floor(frame.frame)
    const f1 = Math.min(8, f0 + 1)
    const mix = frame.frame - f0
    const x = -width / 2
    const y = -height

    ctx.globalAlpha = alpha
    ctx.drawImage(
      this.atlas,
      f0 * ATLAS_CELL_W,
      row * ATLAS_CELL_H,
      ATLAS_CELL_W,
      ATLAS_CELL_H,
      x,
      y,
      width,
      height
    )
    if (mix > 0.01 && f1 !== f0) {
      ctx.globalAlpha = alpha * mix
      ctx.drawImage(
        this.atlas,
        f1 * ATLAS_CELL_W,
        row * ATLAS_CELL_H,
        ATLAS_CELL_W,
        ATLAS_CELL_H,
        x,
        y,
        width,
        height
      )
    }
    ctx.globalAlpha = 1

    this.drawEyes(ctx, f0, f1, mix, frame.flipX, look, width, height, alpha)
  }

  private drawEyes(
    ctx: CanvasRenderingContext2D,
    f0: number,
    f1: number,
    mix: number,
    flipX: boolean,
    look: MochiLook,
    width: number,
    height: number,
    alpha: number
  ): void {
    const k = width / CELL_W
    const lidColor = GLAZES[look.glaze].lid
    const lidClose = Math.min(1, Math.max(0, look.blink))

    const paint = (meta: EyeMeta, weight: number, side: number): void => {
      if (!meta || meta.vis <= 0.04 || meta.rx <= 0.25 || weight <= 0.01) return
      const ex = (flipX ? CELL_W - meta.x : meta.x) * k - width / 2
      const ey = meta.y * k - height
      const erx = meta.rx * k
      const ery = meta.ry * k
      // 侧面时眼睛被压扁，视线偏移也要按比例收敛，避免"瞳孔跑出眼白"
      const foreshorten = Math.min(1, erx / (EYE_BASE_RX * k))
      const ox = Math.max(-erx * 0.66, Math.min(erx * 0.66, look.lookX * MAX_EYE_OFFSET * k * 1.12 * foreshorten))
      const oy = Math.max(
        -MAX_EYE_OFFSET * k * 0.86,
        Math.min(MAX_EYE_OFFSET * k * 0.86, look.lookY * MAX_EYE_OFFSET * k * 0.86)
      )
      const vis = Math.min(1, meta.vis * 1.25) * weight

      ctx.save()
      ctx.globalAlpha = alpha * vis

      ctx.fillStyle = '#0a0d0e'
      ctx.beginPath()
      ctx.ellipse(ex + ox, ey + oy, erx, ery, 0, 0, Math.PI * 2)
      ctx.fill()

      if (lidClose < 0.55) {
        ctx.fillStyle = 'rgba(255, 250, 238, 0.88)'
        ctx.beginPath()
        ctx.ellipse(
          ex + ox - erx * 0.28,
          ey + oy - ery * 0.3,
          Math.max(0.7, erx * 0.22),
          Math.max(0.7, ery * 0.22),
          0,
          0,
          Math.PI * 2
        )
        ctx.fill()
        ctx.fillStyle = 'rgba(245, 222, 178, 0.45)'
        ctx.beginPath()
        ctx.arc(ex + ox + erx * 0.24, ey + oy + ery * 0.26, Math.max(0.5, erx * 0.11), 0, Math.PI * 2)
        ctx.fill()
      }

      // 眼皮：以放大后的椭圆裁剪，从上往下盖住瞳孔
      if (lidClose > 0.02) {
        ctx.beginPath()
        ctx.ellipse(ex, ey, Math.max(erx * 1.85, 2), Math.max(ery * 1.7, 2), 0, 0, Math.PI * 2)
        ctx.clip()
        ctx.fillStyle = lidColor
        ctx.fillRect(ex - erx * 2.4, ey - ery * 1.2, erx * 4.8, lidClose * ery * 2.4)
      }
      ctx.restore()

      if (look.blush > 0.02 && meta.vis > 0.25) {
        const bx = ex + side * erx * 1.15
        const by = ey + ery * 1.1
        const radius = Math.max(2, erx * 1.9 + 2 * k)
        const grad = ctx.createRadialGradient(bx, by, 0.5, bx, by, radius)
        grad.addColorStop(0, `rgba(228, 114, 118, ${(0.42 * look.blush * meta.vis * alpha).toFixed(3)})`)
        grad.addColorStop(1, 'rgba(228, 114, 118, 0)')
        ctx.save()
        ctx.fillStyle = grad
        ctx.beginPath()
        ctx.arc(bx, by, radius, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }
    }

    const a = TURN_EYE_TABLE[f0]
    const b = TURN_EYE_TABLE[f1]
    paint(a.re, 1 - mix * 0.45, -1)
    paint(a.le, 1 - mix * 0.45, 1)
    if (mix > 0.01 && f1 !== f0) {
      paint(b.re, mix, -1)
      paint(b.le, mix, 1)
    }
  }
}
