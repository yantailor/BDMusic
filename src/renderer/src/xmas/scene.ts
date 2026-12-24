/**
 * 圣诞树彩蛋的 canvas 引擎。
 *
 * 这是对 MochiTree（MIT）的 React 原生重绘：沿用原项目的空间关系与玩法
 * —— 8 层雪松塔、沿 6.5 圈螺旋挂 64 只麻薯青蛙、转台贴图 + 逐帧五官、
 * 拖拽转视角、滚轮缩放、戳肚子回弹、合唱波、星盘光环与雪。
 * 原项目是 three.js 全场景，这里改成一整套 2D 投影 + 画家算法，
 * 好处是不依赖 WebGL / 远程脚本，断网也能跑满帧。
 */
import { GLAZE_KEYS, MochiAtlas, frameFromYaw, type GlazeKey, type MochiLook } from './mochi'
import { withAlpha, type XmasPalette } from './theme'

const TAU = Math.PI * 2
const TREE_H = 6.9
const BASE_R = 2.86
const TIERS = 8
const MOCHI_COUNT = 64
const SPIRAL_TURNS = 6.5

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v)
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

interface Point3 {
  x: number
  y: number
  z: number
}

interface ScreenPoint {
  x: number
  y: number
  /** 每世界单位对应的屏幕像素 */
  s: number
  /** 相机深度，越大越远 */
  d: number
}

interface Mochi {
  h: number
  pos: Point3
  size: number
  phase: number
  glaze: GlazeKey
  squish: number
  squishVel: number
  hop: number
  hopVel: number
  blink: number
  blinkTimer: number
  lookX: number
  lookY: number
  hover: number
  hopped: boolean
  hanger: number
  screen: ScreenPoint | null
}

interface Bulb {
  pos: Point3
  phase: number
  size: number
  /** 灯色在 palette.lights 里的下标 */
  tint: number
}

interface Decor {
  pos: Point3
  kind: 'finial' | 'icicle' | 'berry'
  scale: number
  phase: number
}

interface Flake {
  x: number
  y: number
  r: number
  vy: number
  drift: number
  phase: number
}

interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  max: number
  size: number
  color: string
  gravity: number
  kind: 'dust' | 'firework' | 'ring'
}

export interface XmasSceneCallbacks {
  /** 戳到麻薯 */
  onPoke: (index: number) => void
  /** 鼠标移到 / 移出麻薯 */
  onHover: (info: { index: number; glaze: GlazeKey; x: number; y: number } | null) => void
}

export class XmasScene {
  private readonly ctx: CanvasRenderingContext2D
  private readonly callbacks: XmasSceneCallbacks
  private palette: XmasPalette
  private atlas: MochiAtlas | null = null

  private width = 0
  private height = 0
  private dpr = 1

  /** 相机 */
  private yaw = -0.35
  private yawVel = 0
  private pitch = 0.13
  private zoom = 1
  private lastInput = 0

  private mochis: Mochi[] = []
  private bulbs: Bulb[] = []
  private decors: Decor[] = []
  private flakes: Flake[] = []
  private sparks: Spark[] = []
  private stars: Array<{ x: number; y: number; r: number; phase: number }> = []

  private time = 0
  private raf = 0
  private lastFrame = 0
  private disposed = false
  private resizeObserver: ResizeObserver | null = null
  /** 预渲染的发光贴图：灯串与麻薯光晕每帧复用，避免大量渐变对象 */
  private lightSprites: HTMLCanvasElement[] = []
  private auraSprite: HTMLCanvasElement | null = null
  private hovered = -1
  private pointer = { x: 0, y: 0, inside: false }
  private drag: { id: number; x: number; y: number; moved: number } | null = null
  private choirStart = -99
  private pokeCount = 0
  private hitTargets: Array<{ index: number; x: number; y: number; r: number; d: number }> = []

  constructor(
    private readonly canvas: HTMLCanvasElement,
    palette: XmasPalette,
    callbacks: XmasSceneCallbacks
  ) {
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error('canvas 2d unavailable')
    this.ctx = ctx
    this.palette = palette
    this.callbacks = callbacks
    this.buildSprites()
    this.buildScene()
    this.bindEvents()
    this.resize()
  }

  async load(): Promise<void> {
    this.atlas = await MochiAtlas.load()
  }

  setPalette(palette: XmasPalette): void {
    this.palette = palette
    this.buildSprites()
  }

  /** 把柔光贴图烘焙成小画布：画布上最贵的其实就是每帧 new 渐变 */
  private buildSprites(): void {
    const makeGlow = (color: string): HTMLCanvasElement => {
      const size = 96
      const canvas = document.createElement('canvas')
      canvas.width = size
      canvas.height = size
      const ctx = canvas.getContext('2d')
      if (ctx) {
        const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
        grad.addColorStop(0, withAlpha(color, 0.95))
        grad.addColorStop(0.28, withAlpha(color, 0.42))
        grad.addColorStop(1, withAlpha(color, 0))
        ctx.fillStyle = grad
        ctx.fillRect(0, 0, size, size)
      }
      return canvas
    }
    this.lightSprites = this.palette.lights.map(makeGlow)
    this.auraSprite = makeGlow(this.palette.gold)
  }

  start(): void {
    if (this.raf) return
    this.lastFrame = performance.now()
    const loop = (now: number): void => {
      if (this.disposed) return
      const dt = clamp((now - this.lastFrame) / 1000, 0, 0.05)
      this.lastFrame = now
      this.time += dt
      this.update(dt)
      this.draw()
      this.raf = requestAnimationFrame(loop)
    }
    this.raf = requestAnimationFrame(loop)
  }

  dispose(): void {
    this.disposed = true
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
    this.unbindEvents()
  }

  /** 合唱波：麻薯按螺旋顺序依次弹一下 */
  triggerChoir(): void {
    this.choirStart = this.time
    for (const mochi of this.mochis) mochi.hopped = false
  }

  /** 烟花：在夜空里放几朵 */
  triggerFireworks(): void {
    const bursts = 3
    for (let b = 0; b < bursts; b++) {
      const cx = this.width * (0.18 + Math.random() * 0.64)
      const cy = this.height * (0.12 + Math.random() * 0.3)
      const hue = [this.palette.gold, this.palette.snow, this.palette.berry, this.palette.accent][b % 4]
      const count = 46
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * TAU + Math.random() * 0.2
        const speed = 90 + Math.random() * 150
        this.sparks.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: 0,
          max: 1.1 + Math.random() * 0.7,
          size: 1.2 + Math.random() * 1.8,
          color: hue,
          gravity: 46,
          kind: 'firework'
        })
      }
      this.sparks.push({
        x: cx,
        y: cy,
        vx: 0,
        vy: 0,
        life: 0,
        max: 0.5,
        size: 40,
        color: hue,
        gravity: 0,
        kind: 'ring'
      })
    }
  }

  resetView(): void {
    this.yaw = -0.35
    this.pitch = 0.13
    this.zoom = 1
    this.yawVel = 0
    this.lastInput = this.time
  }

  getPokeCount(): number {
    return this.pokeCount
  }

  // ---------------------------------------------------------------- 场景构建

  private buildScene(): void {
    for (let i = 0; i < MOCHI_COUNT; i++) {
      const t = i / (MOCHI_COUNT - 1)
      const h = lerp(0.16, 0.955, t)
      const y = lerp(0.9, 6.38, Math.pow(t, 0.96))
      const radius = Math.max(0.78, BASE_R * Math.pow(1 - h, 0.88) * 1.1)
      const theta = h * SPIRAL_TURNS * TAU + (i % 2) * 0.32
      this.mochis.push({
        h,
        pos: { x: Math.sin(theta) * radius, y, z: Math.cos(theta) * radius },
        size: lerp(0.66, 0.5, t),
        phase: i * 1.73,
        glaze: GLAZE_KEYS[i % GLAZE_KEYS.length],
        squish: 0,
        squishVel: 0,
        hop: 0,
        hopVel: 0,
        blink: 0,
        blinkTimer: 1.6 + (i % 7) * 0.72,
        lookX: 0,
        lookY: 0,
        hover: 0,
        hopped: true,
        hanger: lerp(0.2, 0.13, t),
        screen: null
      })
    }

    const tints = this.palette.lights
    for (let tier = 0; tier < TIERS; tier++) {
      const tNorm = tier / (TIERS - 1)
      const yc = 0.95 + tNorm * 5.5
      const rTier = lerp(2.74, 0.5, Math.pow(tNorm, 0.88))
      const hTier = lerp(1.42, 0.82, tNorm)
      const lobes = tier < 3 ? 13 : tier < 6 ? 11 : 9
      const rimY = yc - hTier * 0.34
      const droop = hTier * 0.3
      for (let li = 0; li < lobes; li++) {
        const theta = (li / lobes) * TAU + (tier % 2) * (Math.PI / lobes)
        const r = rTier * 0.99
        // 灯串：每个叶尖一盏
        this.bulbs.push({
          pos: { x: Math.sin(theta) * r, y: rimY - droop * 0.18, z: Math.cos(theta) * r },
          phase: tier * 0.9 + li * 0.55,
          size: lerp(1.9, 1.3, tNorm),
          tint: (tier + li) % tints.length
        })
        // 装饰：玻璃坠 / 冰凌 / 冬青果交替
        const kind: Decor['kind'] = (li + tier) % 3 === 0 ? 'finial' : (li + tier) % 3 === 1 ? 'icicle' : 'berry'
        this.decors.push({
          pos: {
            x: Math.sin(theta) * rTier * 0.93,
            y: rimY - droop * 0.62,
            z: Math.cos(theta) * rTier * 0.93
          },
          kind,
          scale: lerp(1.05, 0.62, tNorm),
          phase: theta
        })
      }
    }

    for (let i = 0; i < 190; i++) {
      this.flakes.push({
        x: Math.random(),
        y: Math.random(),
        r: 0.9 + Math.random() * 2.4,
        vy: 0.012 + Math.random() * 0.05,
        drift: (Math.random() - 0.5) * 0.02,
        phase: Math.random() * TAU
      })
    }

    for (let i = 0; i < 150; i++) {
      this.stars.push({
        x: Math.random(),
        y: Math.random() * 0.62,
        r: 0.5 + Math.random() * 1.5,
        phase: Math.random() * TAU
      })
    }
  }

  // ------------------------------------------------------------------ 事件

  private onPointerDown = (event: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    const hit = this.pick(x, y)
    if (hit) {
      const mochi = this.mochis[hit]
      mochi.squishVel += 5.6
      mochi.hopVel += 1.9
      this.spawnDust(mochi)
      this.pokeCount += 1
      this.callbacks.onPoke(hit)
      return
    }
    this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: 0 }
    this.canvas.setPointerCapture(event.pointerId)
    this.lastInput = this.time
  }

  private onPointerMove = (event: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect()
    this.pointer.x = event.clientX - rect.left
    this.pointer.y = event.clientY - rect.top
    this.pointer.inside = true

    if (this.drag && this.drag.id === event.pointerId) {
      const dx = event.clientX - this.drag.x
      const dy = event.clientY - this.drag.y
      this.drag.x = event.clientX
      this.drag.y = event.clientY
      this.drag.moved += Math.abs(dx) + Math.abs(dy)
      this.yaw -= dx * 0.007
      this.yawVel = -dx * 0.35
      this.pitch = clamp(this.pitch + dy * 0.0025, -0.12, 0.52)
      this.lastInput = this.time
      return
    }

    const hit = this.pick(this.pointer.x, this.pointer.y)
    this.hovered = hit === null ? -1 : hit
    this.canvas.style.cursor = hit === null ? 'grab' : 'pointer'
    if (hit === null) {
      this.callbacks.onHover(null)
    } else {
      const mochi = this.mochis[hit]
      this.callbacks.onHover({
        index: hit,
        glaze: mochi.glaze,
        x: this.pointer.x,
        y: this.pointer.y
      })
    }
  }

  private onPointerUp = (event: PointerEvent): void => {
    if (this.drag && this.drag.id === event.pointerId) {
      this.drag = null
      this.lastInput = this.time
      try {
        this.canvas.releasePointerCapture(event.pointerId)
      } catch {
        /* 指针已释放 */
      }
    }
  }

  private onPointerLeave = (): void => {
    this.pointer.inside = false
    this.hovered = -1
    this.callbacks.onHover(null)
  }

  private onWheel = (event: WheelEvent): void => {
    event.preventDefault()
    this.zoom = clamp(this.zoom * (1 + (event.deltaY > 0 ? 0.08 : -0.08)), 0.66, 1.6)
    this.lastInput = this.time
  }

  private onDoubleClick = (): void => {
    this.resetView()
  }

  private bindEvents(): void {
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(this.canvas)
    this.canvas.addEventListener('pointerdown', this.onPointerDown)
    this.canvas.addEventListener('pointermove', this.onPointerMove)
    this.canvas.addEventListener('pointerup', this.onPointerUp)
    this.canvas.addEventListener('pointercancel', this.onPointerUp)
    this.canvas.addEventListener('pointerleave', this.onPointerLeave)
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false })
    this.canvas.addEventListener('dblclick', this.onDoubleClick)
  }

  private unbindEvents(): void {
    this.resizeObserver?.disconnect()
    this.canvas.removeEventListener('pointerdown', this.onPointerDown)
    this.canvas.removeEventListener('pointermove', this.onPointerMove)
    this.canvas.removeEventListener('pointerup', this.onPointerUp)
    this.canvas.removeEventListener('pointercancel', this.onPointerUp)
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave)
    this.canvas.removeEventListener('wheel', this.onWheel)
    this.canvas.removeEventListener('dblclick', this.onDoubleClick)
  }

  private pick(x: number, y: number): number | null {
    let best: number | null = null
    let bestDepth = Infinity
    for (const target of this.hitTargets) {
      if (Math.abs(target.x - x) > target.r || Math.abs(target.y - y) > target.r) continue
      const dx = target.x - x
      const dy = target.y - y
      if (dx * dx + dy * dy > target.r * target.r) continue
      if (target.d < bestDepth) {
        bestDepth = target.d
        best = target.index
      }
    }
    return best
  }

  private spawnDust(mochi: Mochi): void {
    const screen = mochi.screen
    if (!screen) return
    const colors = [this.palette.gold, this.palette.snow, withAlpha(this.palette.berry, 0.9)]
    for (let i = 0; i < 16; i++) {
      const angle = Math.random() * TAU
      const speed = 40 + Math.random() * 130
      this.sparks.push({
        x: screen.x + (Math.random() - 0.5) * mochi.size * screen.s * 0.6,
        y: screen.y - mochi.size * screen.s * 0.5,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 40,
        life: 0,
        max: 0.5 + Math.random() * 0.5,
        size: 1 + Math.random() * 1.8,
        color: colors[i % colors.length],
        gravity: 150,
        kind: 'dust'
      })
    }
  }

  // ------------------------------------------------------------------ 相机

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect()
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.width = Math.max(320, rect.width)
    this.height = Math.max(240, rect.height)
    this.canvas.width = Math.round(this.width * this.dpr)
    this.canvas.height = Math.round(this.height * this.dpr)
  }

  private get focal(): number {
    return Math.min(this.width * 0.72, this.height * 0.98)
  }

  private get targetY(): number {
    return 3.6
  }

  private get dist(): number {
    return 10.8 / this.zoom
  }

  private project(p: Point3): ScreenPoint | null {
    const ca = Math.cos(this.yaw)
    const sa = Math.sin(this.yaw)
    const X = p.x * ca - p.z * sa
    const Z = p.x * sa + p.z * ca
    const cp = Math.cos(this.pitch)
    const sp = Math.sin(this.pitch)
    const camY = this.targetY + this.dist * sp
    const camZ = this.dist * cp
    const dy = p.y - camY
    const dz = Z - camZ
    const depth = -dy * sp - dz * cp
    if (depth < 0.35) return null
    const up = dy * cp - dz * sp
    const f = this.focal / depth
    return {
      x: this.width / 2 + X * f,
      y: this.height * 0.55 - up * f,
      s: f,
      d: depth
    }
  }

  /** 是否在朝向相机的一侧（决定被树挡住还是挡在树前） */
  private isFront(p: Point3): boolean {
    return p.x * Math.sin(this.yaw) + p.z * Math.cos(this.yaw) > 0
  }

  // ------------------------------------------------------------------ 更新

  private update(dt: number): void {
    // 空闲时缓慢自转，交互后停一会儿
    if (!this.drag && this.time - this.lastInput > 2.2) {
      this.yaw += dt * 0.085
    }
    if (!this.drag) {
      this.yaw += this.yawVel * dt
      this.yawVel *= Math.pow(0.02, dt)
    }

    for (const mochi of this.mochis) {
      // 挤压弹簧
      const acc = -mochi.squish * 150 - mochi.squishVel * 11
      mochi.squishVel += acc * dt
      mochi.squish = clamp(mochi.squish + mochi.squishVel * dt, -0.4, 0.5)
      // 弹跳
      const hopAcc = -mochi.hop * 95 - mochi.hopVel * 7.5
      mochi.hopVel += hopAcc * dt
      mochi.hop += mochi.hopVel * dt
      // 眨眼
      mochi.blinkTimer -= dt
      if (mochi.blinkTimer <= 0) {
        mochi.blinkTimer = 2.6 + Math.random() * 3.4
        mochi.blink = 1
      }
      if (mochi.blink > 0) mochi.blink = Math.max(0, mochi.blink - dt * 5.5)
      // 视线与腮红
      mochi.hover = clamp(mochi.hover + (this.isHovered(mochi) ? dt * 6 : -dt * 5), 0, 1)
      const screen = mochi.screen
      let lookX = 0
      let lookY = 0
      if (screen && this.pointer.inside) {
        const radius = Math.max(40, mochi.size * screen.s * 2)
        lookX = clamp((this.pointer.x - screen.x) / radius, -1, 1)
        lookY = clamp((this.pointer.y - (screen.y - mochi.size * screen.s * 0.6)) / radius, -1, 1)
      } else {
        lookX = Math.sin(this.time * 0.7 + mochi.phase) * 0.25
        lookY = Math.sin(this.time * 0.9 + mochi.phase * 1.3) * 0.15
      }
      mochi.lookX += (lookX - mochi.lookX) * Math.min(1, dt * 9)
      mochi.lookY += (lookY - mochi.lookY) * Math.min(1, dt * 9)
    }

    // 合唱波：按顺序逐个弹起
    const choirElapsed = this.time - this.choirStart
    if (choirElapsed >= 0 && choirElapsed < 4) {
      for (let i = 0; i < this.mochis.length; i++) {
        const mochi = this.mochis[i]
        if (!mochi.hopped && choirElapsed > (i / this.mochis.length) * 1.9) {
          mochi.hopped = true
          mochi.hopVel += 3.4
          mochi.squishVel += 3.2
        }
      }
    }

    // 雪
    for (const flake of this.flakes) {
      flake.y += flake.vy * dt
      flake.x += (flake.drift + Math.sin(this.time * 0.6 + flake.phase) * 0.006) * dt
      if (flake.y > 1.04) {
        flake.y = -0.04
        flake.x = Math.random()
      }
      if (flake.x > 1.04) flake.x -= 1.08
      if (flake.x < -0.04) flake.x += 1.08
    }

    // 粒子
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const spark = this.sparks[i]
      spark.life += dt
      if (spark.life >= spark.max) {
        this.sparks.splice(i, 1)
        continue
      }
      spark.x += spark.vx * dt
      spark.y += spark.vy * dt
      spark.vy += spark.gravity * dt
      spark.vx *= Math.pow(0.35, dt)
    }
  }

  private isHovered(mochi: Mochi): boolean {
    return this.hovered >= 0 && this.mochis[this.hovered] === mochi
  }

  // ------------------------------------------------------------------ 绘制

  private draw(): void {
    const { ctx } = this
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    ctx.clearRect(0, 0, this.width, this.height)
    this.drawSky()
    this.drawGround()
    this.drawTreeGlow()

    // 先算一遍所有麻薯的屏幕位置，供命中检测与前后分层使用
    this.hitTargets = []
    for (let i = 0; i < this.mochis.length; i++) {
      const mochi = this.mochis[i]
      const bob = Math.sin(this.time * 1.5 + mochi.phase) * 0.022 + mochi.hop
      const screen = this.project({ x: mochi.pos.x, y: mochi.pos.y + bob, z: mochi.pos.z })
      mochi.screen = screen
      if (screen) {
        const hpx = mochi.size * screen.s
        this.hitTargets.push({
          index: i,
          x: screen.x,
          y: screen.y - hpx * 0.5,
          r: hpx * 0.52,
          d: screen.d
        })
      }
    }

    const back: Mochi[] = []
    const front: Mochi[] = []
    for (const mochi of this.mochis) {
      if (!mochi.screen) continue
      if (this.isFront(mochi.pos)) front.push(mochi)
      else back.push(mochi)
    }
    back.sort((a, b) => (b.screen?.d || 0) - (a.screen?.d || 0))
    front.sort((a, b) => (b.screen?.d || 0) - (a.screen?.d || 0))

    this.drawDecorations(false)
    for (const mochi of back) this.drawMochi(mochi, 0.55)

    // 树干
    this.drawTrunk()
    // 树冠：从下往上叠
    for (let tier = 0; tier < TIERS; tier++) this.drawTier(tier)

    this.drawDecorations(true)
    for (const mochi of front) this.drawMochi(mochi, 1)

    this.drawStar()
    this.drawSparks()
    this.drawFlakes()
    this.drawVignette()
  }

  private drawSky(): void {
    const { ctx, palette } = this
    const grad = ctx.createLinearGradient(0, 0, this.width * 0.35, this.height)
    grad.addColorStop(0, palette.sky[0])
    grad.addColorStop(0.55, palette.sky[1])
    grad.addColorStop(1, palette.sky[2])
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, this.width, this.height)

    // 星空
    ctx.save()
    for (const star of this.stars) {
      const twinkle = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(this.time * 1.1 + star.phase))
      ctx.globalAlpha = palette.starAlpha * twinkle
      ctx.fillStyle = palette.star
      ctx.beginPath()
      ctx.arc(star.x * this.width, star.y * this.height, star.r, 0, TAU)
      ctx.fill()
    }
    ctx.restore()

    // 月亮
    const moonX = this.width * 0.8
    const moonY = this.height * 0.16
    const moonR = Math.max(16, this.width * 0.019)
    const halo = ctx.createRadialGradient(moonX, moonY, moonR * 0.5, moonX, moonY, moonR * 5)
    halo.addColorStop(0, withAlpha(palette.moon, palette.light ? 0.34 : 0.2))
    halo.addColorStop(0.45, withAlpha(palette.moon, palette.light ? 0.12 : 0.07))
    halo.addColorStop(1, withAlpha(palette.moon, 0))
    ctx.fillStyle = halo
    ctx.beginPath()
    ctx.arc(moonX, moonY, moonR * 5, 0, TAU)
    ctx.fill()
    const moonFace = ctx.createRadialGradient(
      moonX - moonR * 0.3,
      moonY - moonR * 0.35,
      moonR * 0.1,
      moonX,
      moonY,
      moonR
    )
    moonFace.addColorStop(0, withAlpha('#ffffff', palette.light ? 0.9 : 0.95))
    moonFace.addColorStop(1, withAlpha(palette.moon, palette.light ? 0.6 : 0.72))
    ctx.fillStyle = moonFace
    ctx.beginPath()
    ctx.arc(moonX, moonY, moonR, 0, TAU)
    ctx.fill()
    ctx.fillStyle = withAlpha(palette.sky[1], 0.16)
    ctx.beginPath()
    ctx.arc(moonX - moonR * 0.3, moonY - moonR * 0.22, moonR * 0.16, 0, TAU)
    ctx.arc(moonX + moonR * 0.32, moonY + moonR * 0.16, moonR * 0.1, 0, TAU)
    ctx.fill()

    // 极光：三条缓慢起伏的光带
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    palette.aurora.forEach((color, index) => {
      const baseY = this.height * (0.13 + index * 0.06)
      const amp = this.height * (0.03 + index * 0.008)
      const grad2 = ctx.createLinearGradient(0, baseY - amp * 2, 0, baseY + amp * 2.2)
      grad2.addColorStop(0, withAlpha(color, 0))
      grad2.addColorStop(0.5, withAlpha(color, palette.auroraAlpha * (index === 0 ? 0.9 : 0.62)))
      grad2.addColorStop(1, withAlpha(color, 0))
      ctx.fillStyle = grad2
      ctx.beginPath()
      ctx.moveTo(0, baseY)
      const steps = 26
      for (let i = 0; i <= steps; i++) {
        const t = i / steps
        const y =
          baseY +
          Math.sin(t * 5.2 + this.time * 0.16 + index * 1.7) * amp +
          Math.sin(t * 11.4 - this.time * 0.1 + index) * amp * 0.3
        ctx.lineTo(t * this.width, y)
      }
      ctx.lineTo(this.width, baseY + amp * 1.8)
      ctx.lineTo(0, baseY + amp * 1.8)
      ctx.closePath()
      ctx.fill()
    })
    ctx.restore()
  }

  private drawGround(): void {
    const { ctx, palette } = this
    const base = this.project({ x: 0, y: 0, z: 0 })
    if (!base) return
    const rx = BASE_R * 1.62 * base.s
    const ry = rx * (0.2 + this.pitch * 0.8)

    // 远处雪原：一条柔和的雪线，让树有落脚的地面
    const field = ctx.createLinearGradient(0, base.y - this.height * 0.16, 0, this.height)
    field.addColorStop(0, withAlpha(palette.snow, 0))
    field.addColorStop(0.45, withAlpha(palette.snow, palette.light ? 0.85 : 0.28))
    field.addColorStop(1, withAlpha(palette.ground, palette.light ? 0.7 : 0.16))
    ctx.beginPath()
    ctx.moveTo(0, base.y - this.height * 0.02)
    const steps = 8
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const wave = Math.sin(t * 3.1 + 0.6) * this.height * 0.02
      ctx.lineTo(t * this.width, base.y - this.height * 0.06 + wave)
    }
    ctx.lineTo(this.width, this.height)
    ctx.lineTo(0, this.height)
    ctx.closePath()
    ctx.fillStyle = field
    ctx.fill()

    // 树根落地的影子
    ctx.beginPath()
    ctx.ellipse(base.x, base.y + ry * 0.1, rx * 0.72, ry * 0.62, 0, 0, TAU)
    const shadow = ctx.createRadialGradient(base.x, base.y, 0, base.x, base.y, rx * 0.72)
    shadow.addColorStop(0, withAlpha(palette.groundShade, palette.light ? 0.42 : 0.34))
    shadow.addColorStop(1, withAlpha(palette.groundShade, 0))
    ctx.fillStyle = shadow
    ctx.fill()

    // 雪台：一圈柔和的积雪
    const grad = ctx.createRadialGradient(base.x, base.y - ry * 0.3, rx * 0.05, base.x, base.y, rx)
    grad.addColorStop(0, withAlpha(palette.snow, palette.light ? 0.98 : 0.72))
    grad.addColorStop(0.55, withAlpha(palette.ground, palette.light ? 0.85 : 0.4))
    grad.addColorStop(1, withAlpha(palette.groundShade, 0))
    ctx.beginPath()
    ctx.ellipse(base.x, base.y, rx, ry * 1.35, 0, 0, TAU)
    ctx.fillStyle = grad
    ctx.fill()

    // 雪台压出的一条浅影，避免整体发飘
    ctx.beginPath()
    ctx.ellipse(base.x, base.y + ry * 0.45, rx * 0.82, ry * 0.5, 0, 0, TAU)
    ctx.fillStyle = withAlpha(palette.groundShade, palette.light ? 0.2 : 0.14)
    ctx.fill()

    // 黄铜底环
    ctx.beginPath()
    ctx.ellipse(base.x, base.y, rx * 0.46, ry * 0.46, 0, 0, TAU)
    ctx.strokeStyle = withAlpha(palette.gold, palette.light ? 0.42 : 0.34)
    ctx.lineWidth = Math.max(1.4, rx * 0.012)
    ctx.stroke()
  }

  private drawTreeGlow(): void {
    const { ctx, palette } = this
    const cx = this.width / 2
    const cy = this.height * 0.5
    const radius = Math.max(this.width, this.height) * 0.52
    const grad = ctx.createRadialGradient(cx, cy, radius * 0.08, cx, cy, radius)
    grad.addColorStop(0, withAlpha(palette.gold, palette.light ? 0.07 : 0.13))
    grad.addColorStop(0.45, withAlpha(palette.foliageTip, palette.light ? 0.05 : 0.08))
    grad.addColorStop(1, withAlpha(palette.gold, 0))
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, this.width, this.height)
  }

  private drawTrunk(): void {
    const { ctx, palette } = this
    const bottom = this.project({ x: 0, y: 0, z: 0 })
    const top = this.project({ x: 0, y: 1.2, z: 0 })
    if (!bottom || !top) return
    const wBottom = 0.26 * bottom.s
    const wTop = 0.16 * top.s
    const grad = ctx.createLinearGradient(bottom.x - wBottom, 0, bottom.x + wBottom, 0)
    grad.addColorStop(0, withAlpha(palette.trunk, 0.35))
    grad.addColorStop(0.42, palette.trunk)
    grad.addColorStop(1, withAlpha(palette.trunk, 0.5))
    ctx.beginPath()
    ctx.moveTo(bottom.x - wBottom, bottom.y)
    ctx.lineTo(top.x - wTop, top.y)
    ctx.lineTo(top.x + wTop, top.y)
    ctx.lineTo(bottom.x + wBottom, bottom.y)
    ctx.closePath()
    ctx.fillStyle = grad
    ctx.fill()
  }

  private drawTier(tier: number): void {
    const { ctx, palette } = this
    const tNorm = tier / (TIERS - 1)
    const yc = 0.95 + tNorm * 5.5
    const rTier = lerp(2.74, 0.5, Math.pow(tNorm, 0.88))
    const lobes = tier < 3 ? 13 : tier < 6 ? 11 : 9
    const center = this.project({ x: 0, y: yc, z: 0 })
    if (!center) return

    const rx = rTier * center.s
    // 略微俯视的雪松层：横向是真实半径，纵向是压扁的分层厚度
    const ry = rx * (0.2 + this.pitch * 0.85)
    const wobble = 0.055

    /** 一层松枝的轮廓：下缘按叶数起伏，像积雪压弯的枝尖 */
    const trace = (): void => {
      const steps = lobes * 6
      ctx.beginPath()
      for (let i = 0; i <= steps; i++) {
        const theta = (i / steps) * TAU
        const lobe = 0.5 + 0.5 * Math.cos(lobes * theta + (tier % 2) * 0.5)
        const radius = rx * (1 - wobble + wobble * lobe)
        const sin = Math.sin(theta)
        const droop = Math.max(0, sin) * ry * (0.05 + 0.13 * lobe)
        const x = center.x + Math.cos(theta) * radius
        const y = center.y + sin * ry + droop
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.closePath()
    }

    const top = center.y - ry
    const bottom = center.y + ry * 1.18
    const grad = ctx.createLinearGradient(0, top, 0, bottom)
    grad.addColorStop(0, palette.foliageMid)
    grad.addColorStop(0.28, palette.foliageDeep)
    grad.addColorStop(0.82, palette.foliageMid)
    grad.addColorStop(1, palette.foliageDeep)
    trace()
    ctx.fillStyle = grad
    ctx.fill()

    ctx.save()
    trace()
    ctx.clip()
    // 左上方受光
    const sheen = ctx.createRadialGradient(
      center.x - rx * 0.42,
      top + ry * 0.5,
      rx * 0.05,
      center.x - rx * 0.2,
      center.y,
      rx * 1.15
    )
    sheen.addColorStop(0, withAlpha(palette.foliageLight, palette.light ? 0.34 : 0.3))
    sheen.addColorStop(0.55, withAlpha(palette.foliageTip, 0.05))
    sheen.addColorStop(1, withAlpha(palette.foliageDeep, 0.2))
    ctx.fillStyle = sheen
    ctx.fillRect(center.x - rx * 1.4, top - ry, rx * 2.8, ry * 4)

    // 层底压暗，层与层之间才有厚度
    const shade = ctx.createLinearGradient(0, center.y, 0, bottom)
    shade.addColorStop(0, withAlpha(palette.foliageDeep, 0))
    shade.addColorStop(1, withAlpha(palette.foliageDeep, 0.55))
    ctx.fillStyle = shade
    ctx.fillRect(center.x - rx * 1.4, center.y, rx * 2.8, ry * 2)

    // 枝隙
    ctx.globalAlpha = palette.light ? 0.14 : 0.2
    ctx.strokeStyle = palette.foliageDeep
    ctx.lineWidth = Math.max(1, rx * 0.012)
    for (let li = 0; li < lobes; li++) {
      const theta = (li / lobes) * TAU + (tier % 2) * (Math.PI / lobes)
      ctx.beginPath()
      ctx.moveTo(center.x + Math.cos(theta) * rx * 0.12, center.y - ry * 0.25)
      ctx.lineTo(center.x + Math.cos(theta) * rx * 0.98, center.y + Math.sin(theta) * ry + ry * 0.16)
      ctx.stroke()
    }
    ctx.restore()

    // 积雪：沿上缘压一条亮边
    ctx.save()
    ctx.beginPath()
    const arcSteps = lobes * 6
    for (let i = 0; i <= arcSteps; i++) {
      const theta = Math.PI + (i / arcSteps) * Math.PI
      const lobe = 0.5 + 0.5 * Math.cos(lobes * theta + (tier % 2) * 0.5)
      const radius = rx * (1 - wobble + wobble * lobe)
      const x = center.x + Math.cos(theta) * radius
      const y = center.y + Math.sin(theta) * ry
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.strokeStyle = withAlpha(palette.snow, palette.light ? 0.9 : 0.62)
    ctx.lineWidth = Math.max(1.2, rx * 0.028)
    ctx.lineCap = 'round'
    ctx.stroke()
    ctx.restore()
  }

  private drawDecorations(frontPass: boolean): void {
    const { ctx, palette } = this
    for (const decor of this.decors) {
      if (this.isFront(decor.pos) !== frontPass) continue
      const p = this.project(decor.pos)
      if (!p) continue
      const alpha = frontPass ? 1 : 0.45
      const s = decor.scale * p.s
      ctx.save()
      ctx.globalAlpha = alpha
      if (decor.kind === 'finial') {
        const w = Math.max(2, s * 0.075)
        const h = Math.max(4, s * 0.24)
        const grad = ctx.createLinearGradient(p.x - w, p.y, p.x + w, p.y + h)
        grad.addColorStop(0, withAlpha(palette.glass, 0.95))
        grad.addColorStop(0.5, withAlpha(palette.snow, 0.75))
        grad.addColorStop(1, withAlpha(palette.glass, 0.45))
        ctx.fillStyle = grad
        ctx.beginPath()
        ctx.moveTo(p.x, p.y - h * 0.1)
        ctx.bezierCurveTo(p.x + w, p.y + h * 0.35, p.x + w * 0.72, p.y + h, p.x, p.y + h * 1.06)
        ctx.bezierCurveTo(p.x - w * 0.72, p.y + h, p.x - w, p.y + h * 0.35, p.x, p.y - h * 0.1)
        ctx.closePath()
        ctx.fill()
        ctx.fillStyle = withAlpha(palette.gold, 0.9)
        ctx.fillRect(p.x - w * 0.5, p.y - h * 0.22, w, Math.max(1, h * 0.14))
        ctx.fillStyle = withAlpha(palette.snow, 0.8)
        ctx.beginPath()
        ctx.ellipse(p.x - w * 0.34, p.y + h * 0.34, Math.max(0.6, w * 0.2), Math.max(1, h * 0.16), -0.4, 0, TAU)
        ctx.fill()
      } else if (decor.kind === 'icicle') {
        const w = Math.max(1.1, s * 0.032)
        const h = Math.max(4, s * 0.2)
        const grad = ctx.createLinearGradient(p.x, p.y, p.x, p.y + h)
        grad.addColorStop(0, withAlpha(palette.glass, 0.68))
        grad.addColorStop(0.6, withAlpha(palette.glass, 0.3))
        grad.addColorStop(1, withAlpha(palette.glass, 0.04))
        ctx.fillStyle = grad
        ctx.beginPath()
        ctx.moveTo(p.x - w, p.y)
        ctx.lineTo(p.x + w, p.y)
        ctx.lineTo(p.x, p.y + h)
        ctx.closePath()
        ctx.fill()
      } else {
        const r = Math.max(1.2, s * 0.052)
        ctx.fillStyle = palette.berry
        for (const offset of [
          [-0.8, 0.2],
          [0.8, 0.1],
          [0, -0.7]
        ]) {
          ctx.beginPath()
          ctx.arc(p.x + offset[0] * r, p.y + offset[1] * r, r, 0, TAU)
          ctx.fill()
        }
        ctx.fillStyle = withAlpha(palette.snow, 0.6)
        ctx.beginPath()
        ctx.arc(p.x - 0.8 * r - r * 0.3, p.y + 0.2 * r - r * 0.35, r * 0.3, 0, TAU)
        ctx.fill()
      }
      ctx.restore()
    }

    // 灯串：亮起的暖光点
    for (const bulb of this.bulbs) {
      if (this.isFront(bulb.pos) !== frontPass) continue
      const p = this.project(bulb.pos)
      if (!p) continue
      const pulse = 0.42 + 0.58 * (0.5 + 0.5 * Math.sin(this.time * 2.1 + bulb.phase))
      const radius = Math.max(1.2, bulb.size * p.s * 0.1)
      const alpha = (frontPass ? 1 : 0.42) * pulse
      const sprite = this.lightSprites[bulb.tint % Math.max(1, this.lightSprites.length)]
      const glowSize = radius * 9
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      ctx.globalAlpha = alpha
      if (sprite) ctx.drawImage(sprite, p.x - glowSize / 2, p.y - glowSize / 2, glowSize, glowSize)
      ctx.fillStyle = withAlpha(palette.light ? palette.lights[bulb.tint % palette.lights.length] : '#fff6e2', 0.9)
      ctx.beginPath()
      ctx.arc(p.x, p.y, radius * 0.66, 0, TAU)
      ctx.fill()
      ctx.restore()
    }
  }

  private drawMochi(mochi: Mochi, alpha: number): void {
    const { ctx, atlas } = this
    const screen = mochi.screen
    if (!atlas || !screen) return

    const theta = Math.atan2(mochi.pos.x, mochi.pos.z)
    const sway = Math.sin(this.time * 0.9 + mochi.phase) * 0.16
    const frame = frameFromYaw(theta - this.yaw + sway)

    const w = mochi.size * screen.s
    const h = w * (460 / 450)
    const squishX = 1 + mochi.squish * 0.22
    const squishY = 1 - mochi.squish * 0.2

    // 挂绳
    const anchor = this.project({
      x: mochi.pos.x * 0.985,
      y: mochi.pos.y + mochi.hanger + 0.3,
      z: mochi.pos.z * 0.985
    })
    if (anchor) {
      ctx.save()
      ctx.globalAlpha = alpha * 0.75
      ctx.strokeStyle = withAlpha(this.palette.goldDeep, 0.85)
      ctx.lineWidth = Math.max(0.8, screen.s * 0.012)
      ctx.beginPath()
      ctx.moveTo(anchor.x, anchor.y)
      ctx.lineTo(screen.x, screen.y - h * squishY)
      ctx.stroke()
      ctx.fillStyle = withAlpha(this.palette.gold, 0.95)
      ctx.beginPath()
      ctx.arc(screen.x, screen.y - h * squishY, Math.max(1, screen.s * 0.014), 0, TAU)
      ctx.fill()
      ctx.restore()
    }

    // 接地阴影 / 光晕
    if (this.auraSprite) {
      const aura = h * 1.7
      ctx.save()
      ctx.globalAlpha = alpha * (0.5 + mochi.hover * 0.7)
      ctx.drawImage(this.auraSprite, screen.x - aura / 2, screen.y - h * 0.5 - aura / 2, aura, aura)
      ctx.restore()
    }

    ctx.save()
    ctx.translate(screen.x, screen.y)
    ctx.rotate(Math.sin(this.time * 0.7 + mochi.phase) * 0.035)
    ctx.scale(squishX, squishY)
    const look: MochiLook = {
      lookX: mochi.lookX,
      lookY: mochi.lookY,
      blink: mochi.blink,
      blush: 0.2 + mochi.hover * 0.5,
      glaze: mochi.glaze
    }
    atlas.draw(ctx, frame, look, w, h, alpha)
    ctx.restore()
  }

  private drawStar(): void {
    const { ctx, palette } = this
    const p = this.project({ x: 0, y: TREE_H + 0.26, z: 0 })
    if (!p) return
    const r = Math.max(14, p.s * 0.52)
    const pulse = 0.85 + 0.15 * Math.sin(this.time * 1.6)

    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    const halo = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 5)
    halo.addColorStop(0, withAlpha(palette.gold, 0.55 * pulse))
    halo.addColorStop(0.35, withAlpha(palette.gold, 0.22 * pulse))
    halo.addColorStop(1, withAlpha(palette.gold, 0))
    ctx.fillStyle = halo
    ctx.beginPath()
    ctx.arc(p.x, p.y, r * 5, 0, TAU)
    ctx.fill()
    ctx.restore()

    // 星盘光环：两圈被投影成椭圆的细环
    ctx.save()
    ctx.globalAlpha = 0.8
    ctx.strokeStyle = withAlpha(palette.gold, 0.55)
    ctx.lineWidth = Math.max(1, r * 0.06)
    for (const ring of [
      { radius: 0.95, tilt: 0.9, speed: 0.24 },
      { radius: 0.66, tilt: -0.75, speed: -0.36 }
    ]) {
      const pts: Array<{ x: number; y: number }> = []
      for (let i = 0; i <= 60; i++) {
        const theta = (i / 60) * TAU
        const rr = ring.radius
        const x = Math.sin(theta) * rr
        const z = Math.cos(theta) * rr * Math.cos(ring.tilt + Math.sin(this.time * ring.speed) * 0.3)
        const y = TREE_H + 0.26 + z * 0.55
        const q = this.project({ x, y, z: z * 0.6 })
        if (q) pts.push({ x: q.x, y: q.y })
      }
      if (pts.length > 4) {
        ctx.beginPath()
        tracePath(ctx, pts, true)
        ctx.stroke()
      }
    }
    ctx.restore()

    // 八角星
    ctx.save()
    ctx.translate(p.x, p.y)
    const grad = ctx.createRadialGradient(0, 0, r * 0.1, 0, 0, r * 1.1)
    grad.addColorStop(0, withAlpha('#fffaf0', 1))
    grad.addColorStop(0.55, withAlpha(palette.gold, 0.98))
    grad.addColorStop(1, withAlpha(palette.goldDeep, 0.95))
    ctx.fillStyle = grad
    ctx.beginPath()
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * TAU - Math.PI / 2
      const radius = i % 2 === 0 ? r : r * 0.36
      const x = Math.cos(angle) * radius
      const y = Math.sin(angle) * radius
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }

  private drawSparks(): void {
    const { ctx } = this
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    for (const spark of this.sparks) {
      const t = spark.life / spark.max
      const alpha = Math.max(0, 1 - t)
      if (spark.kind === 'ring') {
        ctx.strokeStyle = withAlpha(spark.color, alpha * 0.5)
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(spark.x, spark.y, spark.size * (0.3 + t * 2.2), 0, TAU)
        ctx.stroke()
        continue
      }
      ctx.fillStyle = withAlpha(spark.color, alpha * 0.9)
      ctx.beginPath()
      ctx.arc(spark.x, spark.y, spark.size * (1 - t * 0.5), 0, TAU)
      ctx.fill()
    }
    ctx.restore()
  }

  private drawFlakes(): void {
    const { ctx, palette } = this
    ctx.save()
    const scale = Math.min(this.width, this.height) / 900
    for (const flake of this.flakes) {
      const x = flake.x * this.width
      const y = flake.y * this.height
      const r = flake.r * scale * (1 + 0.4 * Math.sin(this.time * 0.8 + flake.phase))
      ctx.globalAlpha = palette.light ? 0.7 : 0.55
      ctx.fillStyle = palette.snow
      ctx.beginPath()
      ctx.arc(x, y, Math.max(0.6, r), 0, TAU)
      ctx.fill()
    }
    ctx.restore()
  }

  private drawVignette(): void {
    const { ctx, palette } = this
    const grad = ctx.createRadialGradient(
      this.width / 2,
      this.height * 0.52,
      Math.min(this.width, this.height) * 0.28,
      this.width / 2,
      this.height * 0.52,
      Math.max(this.width, this.height) * 0.78
    )
    if (palette.light) {
      grad.addColorStop(0, 'rgba(255, 255, 255, 0)')
      grad.addColorStop(1, withAlpha(palette.sky[2], 0.38))
    } else {
      grad.addColorStop(0, 'rgba(0, 0, 0, 0)')
      grad.addColorStop(1, 'rgba(0, 2, 8, 0.6)')
    }
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, this.width, this.height)
  }
}

function tracePath(
  ctx: CanvasRenderingContext2D,
  points: Array<{ x: number; y: number }>,
  close: boolean
): void {
  if (points.length < 2) return
  ctx.moveTo(points[0].x, points[0].y)
  for (let i = 1; i < points.length - 1; i++) {
    const mx = (points[i].x + points[i + 1].x) / 2
    const my = (points[i].y + points[i + 1].y) / 2
    ctx.quadraticCurveTo(points[i].x, points[i].y, mx, my)
  }
  const last = points[points.length - 1]
  ctx.lineTo(last.x, last.y)
  if (close) ctx.closePath()
}
