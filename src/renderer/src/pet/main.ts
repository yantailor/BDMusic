import type { PetWindowState } from '../../../main/pet-window'
import bodySource from '../assets/pet/naiwa-body.webp'
import blinkSource from '../assets/pet/naiwa-blink.webp'
import armRelaxedSource from '../assets/pet/naiwa-arm-relaxed.webp'
import armReachSource from '../assets/pet/naiwa-arm-reach.webp'
import laughSource from '../assets/pet/naiwa-laugh.webm'
import './pet.css'

/**
 * 桌面宠物的渲染进程：一块透明画布，角色沿用 NaiwaMagicPet 的原版美术素材
 * （body / blink / arm-relaxed / arm-reach / laugh 动画），图层装配与全部动画逻辑都是本仓库自己写的。
 *
 * 玩法：
 * - 打字：跟着应用内的按键左右手交替伸向"键盘"，头顶只留最近 6 个按键胶囊；
 * - 连击：1.2 秒内敲满 8 次进入 3.2 秒暴走，彩虹残影 + 笑声粒子 + 原版狂笑动画；
 * - 单击：后仰笑一下并说句怪话；双击：直接暴走；
 * - 拖动：按住角色拖动，窗口位置由主进程记住；
 * - 右键：换一套配色（黄 / 抹茶 / 粉 / 冰蓝）；
 * - 播放中：跟着节奏轻轻晃动，暂停就回到待机。
 *
 * 性能：30fps 上限，静置 2 秒自动降到 ~11fps，页面不可见时整帧停掉；
 * 狂笑视频只在笑的时候播放，其余时间暂停，避免常驻解码。
 */

const ACTIVE_FRAME = 1000 / 30
const IDLE_FRAME = 1000 / 11
const COMBO_WINDOW = 1200
const COMBO_COUNT = 8
const RAGE_MS = 3200
const RAGE_COOLDOWN = 3600
const LAUGH_MS = 1100
const BUBBLE_LIFE = 1600
const MAX_BUBBLES = 6
/** 伸手动作的持续时间：一次敲击后手臂在这一段时间里收回 */
const REACH_MS = 170
/** 拖动期间多久没有指针移动就认为这次拖动已经结束（pointerup 丢失时的兜底） */
const DRAG_STALE_MS = 1200

const LAUGH_WORDS = ['哈', '呱', '嘿', '吼', '嘎', '嘻']
const CLICK_QUIPS = ['哈哈哈哈哈！', '你点了个啥？笑到肚皮疼', '肚皮要笑裂啦', '呱——呱呱呱！']
const RAGE_QUIPS = ['键盘冒烟啦！', '手速已经脱离人类！', '奶蛙疯了，你也别停！', '哈哈哈哈哈哈呱！']

/** 图层布局：都以"脚底中点"为原点，按身体高度的比例摆放 */
const BODY_ASPECT = 468 / 567
const BODY_H_RATIO = 0.7
const ARM_W = 207
const ARM_H = 625
const ARM_PIVOT = { x: 103, y: 24 }
const ARM_LEN_RATIO = 0.62
const SHOULDER = { x: 0.29, y: 0.4 }
const ARM_OUTWARD = 0.14
const ARM_INWARD = 0.34

/** 右键轮换的配色：只换叠加色，不改素材本身 */
const TINTS: Array<{ name: string; filter: string }> = [
  { name: 'classic', filter: 'none' },
  { name: 'matcha', filter: 'hue-rotate(58deg) saturate(0.86) brightness(1.02)' },
  { name: 'peach', filter: 'hue-rotate(-16deg) saturate(1.25) brightness(1.03)' },
  { name: 'ice', filter: 'hue-rotate(178deg) saturate(0.72) brightness(1.06)' }
]

interface Bubble {
  label: string
  at: number
}

interface Particle {
  text: string
  x: number
  y: number
  vx: number
  vy: number
  born: number
  life: number
  hue: number
}

const canvas = document.getElementById('pet') as HTMLCanvasElement
const ctx = canvas.getContext('2d')
if (!ctx) throw new Error('pet canvas context unavailable')

let state: PetWindowState = { enabled: true, glaze: 'classic', size: 'normal', sound: false }
let viewWidth = 240
let viewHeight = 260
let playing = false
let lastInputAt = -Infinity
let hopAt = -Infinity
let laughUntil = -Infinity
let rageUntil = -Infinity
let lastRageAt = -Infinity
let leftReachAt = -Infinity
let rightReachAt = -Infinity
let typingSide = 1
let hits: number[] = []
let bubbles: Bubble[] = []
let particles: Particle[] = []
let speech = { text: '', until: 0 }
let drag: { id: number; startScreenX: number; startScreenY: number; grabX: number; grabY: number } | null = null
let dragMoved = false
/** 拖动过程中最近一次指针移动的时间：用来判断 pointerup 是不是丢了 */
let dragMoveAt = 0
let queuedMove: { x: number; y: number } | null = null
let moveFrame = 0
let lastClickAt = -Infinity
let pointerLookX = 0
let pointerLookY = 0
let insidePet = false
let hitAreaInteractive = false
let blinkStart = -Infinity
let nextBlinkAt = 0

const sprites: { body?: HTMLImageElement; blink?: HTMLImageElement; relaxed?: HTMLImageElement; reach?: HTMLImageElement } = {}
/** 原版狂笑动画：挂在文档里（1px 透明）保证解码正常，只在笑的时候播放 */
const video = document.createElement('video')
video.muted = true
video.loop = true
video.playsInline = true
video.preload = 'auto'
video.src = laughSource
video.style.position = 'absolute'
video.style.width = '1px'
video.style.height = '1px'
video.style.opacity = '0'
video.style.pointerEvents = 'none'
video.setAttribute('aria-hidden', 'true')
document.body.appendChild(video)

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(`pet sprite failed: ${src}`))
    image.src = src
  })
}

function tintFilter(): string {
  const index = TINTS.findIndex((item) => item.name === state.glaze)
  return TINTS[index < 0 ? 0 : index].filter
}

function sizeCanvas(): void {
  const dpr = window.devicePixelRatio || 1
  viewWidth = window.innerWidth
  viewHeight = window.innerHeight
  canvas.width = Math.round(viewWidth * dpr)
  canvas.height = Math.round(viewHeight * dpr)
  ctx!.setTransform(dpr, 0, 0, dpr, 0, 0)
}

function roundRect(x: number, y: number, width: number, height: number, radius: number): void {
  const r = Math.min(radius, width / 2, height / 2)
  ctx!.beginPath()
  ctx!.moveTo(x + r, y)
  ctx!.arcTo(x + width, y, x + width, y + height, r)
  ctx!.arcTo(x + width, y + height, x, y + height, r)
  ctx!.arcTo(x, y + height, x, y, r)
  ctx!.arcTo(x, y, x + width, y, r)
  ctx!.closePath()
}

/** 角色在画布上的落点：脚底中点，用来做命中判定与所有图层的基准 */
function bodyBox(): { cx: number; groundY: number; width: number; height: number } {
  const height = viewHeight * BODY_H_RATIO
  return {
    cx: viewWidth / 2,
    groundY: viewHeight * 0.97,
    width: height * BODY_ASPECT,
    height
  }
}

function hitPet(x: number, y: number): boolean {
  const box = bodyBox()
  const rx = box.width * 0.5
  const ry = box.height * 0.55
  const dx = (x - box.cx) / rx
  const dy = (y - (box.groundY - box.height * 0.5)) / ry
  const d = dx * dx + dy * dy
  // 两个阈值做出滞回，指针贴边抖动时不会来回切换穿透
  return d <= (insidePet ? 1.16 : 0.94)
}

function updateHitArea(next: boolean): void {
  if (next === hitAreaInteractive) return
  hitAreaInteractive = next
  window.bdMusic.setPetHitArea(next)
}

function queueMove(x: number, y: number): void {
  queuedMove = { x, y }
  if (moveFrame) return
  moveFrame = requestAnimationFrame(() => {
    moveFrame = 0
    if (!queuedMove) return
    window.bdMusic.movePetWindow(queuedMove.x, queuedMove.y)
    queuedMove = null
  })
}

function blinkValue(now: number): number {
  const span = 150
  const elapsed = now - blinkStart
  if (elapsed < 0 || elapsed > span) return 0
  return Math.sin((elapsed / span) * Math.PI)
}

function say(text: string, now: number): void {
  speech = { text, until: now + 1700 }
}

function spawnWords(now: number, count: number, rainbow: boolean): void {
  const box = bodyBox()
  for (let i = 0; i < count; i += 1) {
    particles.push({
      text: LAUGH_WORDS[Math.floor(Math.random() * LAUGH_WORDS.length)],
      x: box.cx + (Math.random() - 0.5) * box.width,
      y: box.groundY - box.height * (0.5 + Math.random() * 0.45),
      vx: (Math.random() - 0.5) * 0.4,
      vy: -0.55 - Math.random() * 0.5,
      born: now,
      life: 900 + Math.random() * 600,
      hue: rainbow ? Math.floor(Math.random() * 360) : 0
    })
  }
  if (particles.length > 40) particles = particles.slice(-40)
}

function startLaughVideo(): void {
  if (video.readyState >= 2 && video.paused) {
    video.currentTime = 0
    void video.play().catch(() => undefined)
  }
}

function stopLaughVideo(): void {
  if (!video.paused) video.pause()
}

function startRage(now: number): void {
  rageUntil = now + RAGE_MS
  lastRageAt = now
  laughUntil = now + RAGE_MS
  hits = []
  say(RAGE_QUIPS[Math.floor(Math.random() * RAGE_QUIPS.length)], now)
  startLaughVideo()
}

function handleTyping(label: string, now: number): void {
  lastInputAt = now
  hopAt = now
  typingSide = -typingSide
  if (typingSide > 0) rightReachAt = now
  else leftReachAt = now
  bubbles.push({ label, at: now })
  if (bubbles.length > MAX_BUBBLES) bubbles = bubbles.slice(-MAX_BUBBLES)
  hits.push(now)
  hits = hits.filter((time) => now - time <= COMBO_WINDOW)
  if (hits.length >= COMBO_COUNT && now - lastRageAt >= RAGE_COOLDOWN) startRage(now)
  else if (now < rageUntil) spawnWords(now, 1, true)
}

function drawArm(now: number, side: -1 | 1, reachAt: number, box: ReturnType<typeof bodyBox>): void {
  const image = typeof sprites.relaxed === 'undefined' ? undefined : sprites.relaxed
  const reachImage = sprites.reach
  if (!image || !reachImage) return
  const reach = Math.max(0, 1 - (now - reachAt) / REACH_MS)
  const eased = reach * reach * (3 - 2 * reach)
  const source = eased > 0.45 ? reachImage : image
  const angle = side * (ARM_OUTWARD - (ARM_OUTWARD + ARM_INWARD) * eased)
  const scale = (box.height * ARM_LEN_RATIO) / ARM_H
  ctx!.save()
  ctx!.translate(box.cx + side * box.width * SHOULDER.x, box.groundY - box.height * (1 - SHOULDER.y))
  ctx!.rotate(angle)
  if (side < 0) ctx!.scale(-1, 1)
  ctx!.drawImage(
    source,
    -ARM_PIVOT.x * scale,
    -ARM_PIVOT.y * scale,
    ARM_W * scale,
    ARM_H * scale
  )
  ctx!.restore()
}

function drawBodyLayer(now: number, alpha: number, filter: string): void {
  const box = bodyBox()
  const laughing = now < laughUntil
  const useVideo = laughing && video.readyState >= 2 && video.videoWidth > 0
  ctx!.save()
  ctx!.globalAlpha = alpha
  if (filter !== 'none') ctx!.filter = filter
  if (useVideo) {
    const aspect = video.videoWidth / video.videoHeight
    const height = box.height
    const width = height * (BODY_ASPECT || aspect) * 1.04
    ctx!.drawImage(video, box.cx - width / 2, box.groundY - height, width, height)
    ctx!.restore()
    return
  }
  if (sprites.body) ctx!.drawImage(sprites.body, box.cx - box.width / 2, box.groundY - box.height, box.width, box.height)
  if (alpha > 0.5) {
    // 手臂画在身体之上：待机时双手垂在脚背上方，敲键时轮流伸向键盘
    drawArm(now, -1, leftReachAt, box)
    drawArm(now, 1, rightReachAt, box)
  }
  if (alpha > 0.5 && blinkValue(now) > 0.35 && sprites.blink) {
    ctx!.drawImage(sprites.blink, box.cx - box.width / 2, box.groundY - box.height, box.width, box.height)
  }
  ctx!.restore()
}

function drawBubbles(now: number): void {
  const live = bubbles.filter((bubble) => now - bubble.at <= BUBBLE_LIFE)
  if (live.length !== bubbles.length) bubbles = live
  if (!live.length) return
  ctx!.save()
  ctx!.font = '600 11px "Microsoft YaHei UI", "Segoe UI", system-ui, sans-serif'
  ctx!.textAlign = 'center'
  ctx!.textBaseline = 'middle'
  const metrics = live.map((bubble) => ({ ...bubble, width: Math.max(24, ctx!.measureText(bubble.label).width + 14) }))
  const gap = 4
  const total = metrics.reduce((sum, item) => sum + item.width, 0) + gap * (metrics.length - 1)
  let x = viewWidth / 2 - total / 2
  const baseY = viewHeight * 0.13
  for (const item of metrics) {
    const age = (now - item.at) / BUBBLE_LIFE
    const alpha = age < 0.7 ? 1 : 1 - (age - 0.7) / 0.3
    const y = baseY - age * 10
    ctx!.globalAlpha = Math.max(0, alpha) * 0.95
    ctx!.fillStyle = '#ffffff'
    roundRect(x, y - 10, item.width, 20, 8)
    ctx!.fill()
    ctx!.fillStyle = '#1f2a3d'
    ctx!.fillText(item.label, x + item.width / 2, y + 0.5)
    x += item.width + gap
  }
  ctx!.restore()
}

function drawSpeech(now: number): void {
  if (!speech.text || now > speech.until) return
  ctx!.save()
  ctx!.font = '600 11.5px "Microsoft YaHei UI", "Segoe UI", system-ui, sans-serif'
  ctx!.textAlign = 'center'
  ctx!.textBaseline = 'middle'
  const text = speech.text
  const width = Math.min(viewWidth - 10, ctx!.measureText(text).width + 20)
  const x = viewWidth / 2 - width / 2
  const y = viewHeight * 0.05
  const fade = Math.min(1, (speech.until - now) / 260)
  ctx!.globalAlpha = Math.max(0, fade) * 0.96
  ctx!.fillStyle = 'rgba(16, 24, 40, 0.86)'
  roundRect(x, y - 11, width, 22, 11)
  ctx!.fill()
  ctx!.fillStyle = '#eaf2ff'
  ctx!.fillText(text, viewWidth / 2, y + 0.5, width - 12)
  ctx!.restore()
}

function drawParticles(now: number): void {
  if (!particles.length) return
  ctx!.save()
  ctx!.textAlign = 'center'
  ctx!.textBaseline = 'middle'
  const alive: Particle[] = []
  for (const item of particles) {
    const age = (now - item.born) / item.life
    if (age >= 1) continue
    alive.push(item)
    const x = item.x + item.vx * (now - item.born) * 0.12
    const y = item.y + item.vy * (now - item.born) * 0.12
    ctx!.globalAlpha = (1 - age) * 0.9
    ctx!.font = `700 ${Math.round(15 + (1 - age) * 6)}px "Microsoft YaHei UI", "Segoe UI", system-ui, sans-serif`
    ctx!.fillStyle = item.hue ? `hsl(${item.hue} 88% 62%)` : 'rgba(255, 226, 128, 0.95)'
    ctx!.fillText(item.text, x, y)
  }
  particles = alive
  ctx!.restore()
}

function draw(now: number): void {
  ctx!.clearRect(0, 0, viewWidth, viewHeight)
  if (!sprites.body) return

  const rage = now < rageUntil
  const laughing = now < laughUntil
  const hopT = (now - hopAt) / 230
  const hop = hopT >= 0 && hopT < 1 ? Math.sin(hopT * Math.PI) * hopT : 0
  const beat = playing ? Math.sin(now / 190) : 0
  const box = bodyBox()
  const squash = hop * 0.05
  const bob = -hop * 12 + beat * 1.4
  const tilt = rage ? Math.sin(now / 55) * 0.055 : laughing ? Math.sin(now / 120) * 0.035 : Math.sin(now / 2400) * 0.014
  const lean = pointerLookX * 0.05

  ctx!.save()
  ctx!.translate(box.cx, box.groundY + bob)
  ctx!.rotate(tilt + lean)
  ctx!.scale(1 + squash * 0.6, 1 - squash)
  ctx!.translate(-box.cx, -box.groundY)

  if (rage) {
    // 彩虹残影：三份错开的副本，色相随时间旋转
    drawBodyLayer(now, 0.26, `hue-rotate(${Math.round((now / 6) % 360)}deg) saturate(1.6)`)
    drawBodyLayer(now, 0.2, `hue-rotate(${Math.round((now / 6 + 120) % 360)}deg) saturate(1.6)`)
    drawBodyLayer(now, 1, `hue-rotate(${Math.round((now / 6 + 240) % 360)}deg) saturate(1.5)`)
    if (Math.random() < 0.5) spawnWords(now, 1, true)
  } else {
    drawBodyLayer(now, 1, tintFilter())
  }
  ctx!.restore()

  drawBubbles(now)
  drawSpeech(now)
  drawParticles(now)
}

let raf = 0
let lastDraw = 0

function loop(now: number): void {
  raf = requestAnimationFrame(loop)
  // 拖动期间冻结重绘：窗口在移动，画布保持上一帧不动，
  // 避免透明窗口边移动边整屏重绘造成的闪烁（松手后自动恢复）。
  // pointerup 有可能落在窗口外面收不到，拖动状态必须有出口：
  // 一段时间没有指针移动就当作已经松手，绝不能让一次丢事件把打字动画永久冻住。
  if (drag && dragMoved) {
    if (now - dragMoveAt < DRAG_STALE_MS) return
    releaseDrag()
  }
  const active =
    now < laughUntil ||
    now < rageUntil ||
    playing ||
    Boolean(drag) ||
    particles.length > 0 ||
    bubbles.length > 0 ||
    now - lastInputAt < 2000
  if (now - lastDraw < (active ? ACTIVE_FRAME : IDLE_FRAME)) return
  lastDraw = now
  draw(now)
}

function startLoop(): void {
  if (raf) return
  lastDraw = 0
  raf = requestAnimationFrame(loop)
}

/** 结束拖动状态：pointerup 丢掉（指针被系统抢走、窗口失焦）时也要能收尾 */
function releaseDrag(): void {
  if (!drag) return
  drag = null
  dragMoved = false
  document.body.classList.remove('is-dragging')
}

canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return
  updateHitArea(true)
  drag = {
    id: event.pointerId,
    startScreenX: event.screenX,
    startScreenY: event.screenY,
    grabX: event.clientX,
    grabY: event.clientY
  }
  dragMoved = false
  dragMoveAt = performance.now()
  document.body.classList.add('is-dragging')
  try {
    canvas.setPointerCapture(event.pointerId)
  } catch {
    // 某些平台拿不到指针捕获，拖动仍按屏幕坐标走
  }
})

canvas.addEventListener('pointermove', (event) => {
  if (!drag) {
    const inside = hitPet(event.clientX, event.clientY)
    insidePet = inside
    updateHitArea(inside)
  }
  pointerLookX = Math.max(-1, Math.min(1, (event.clientX / viewWidth - 0.5) * 2.4))
  pointerLookY = Math.max(-1, Math.min(1, (event.clientY / viewHeight - 0.5) * 1.8))
  if (!drag || event.pointerId !== drag.id) return
  dragMoveAt = performance.now()
  const dx = event.screenX - drag.startScreenX
  const dy = event.screenY - drag.startScreenY
  if (!dragMoved && Math.abs(dx) + Math.abs(dy) > 4) dragMoved = true
  if (!dragMoved) return
  queueMove(event.screenX - drag.grabX, event.screenY - drag.grabY)
})

canvas.addEventListener('pointerup', (event) => {
  if (!drag || event.pointerId !== drag.id) return
  const moved = dragMoved
  releaseDrag()
  insidePet = hitPet(event.clientX, event.clientY)
  updateHitArea(insidePet)
  if (moved) return
  const now = performance.now()
  lastInputAt = now
  hopAt = now
  if (now - lastClickAt < 320) {
    startRage(now)
    spawnWords(now, 6, true)
    startLaughVideo()
  } else {
    laughUntil = now + LAUGH_MS
    say(CLICK_QUIPS[Math.floor(Math.random() * CLICK_QUIPS.length)], now)
    spawnWords(now, 3, false)
    startLaughVideo()
  }
  lastClickAt = now
})

// 拖动被系统打断（指针取消 / 失去捕获 / 窗口失焦）时立刻收尾，
// 否则「拖动期间冻结重绘」会一直生效，打字也看不到任何反应
window.addEventListener('pointercancel', releaseDrag)
window.addEventListener('lostpointercapture', releaseDrag)
window.addEventListener('blur', releaseDrag)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) releaseDrag()
})

canvas.addEventListener('pointerleave', () => {
  if (drag) return
  insidePet = false
  updateHitArea(false)
  pointerLookX = 0
  pointerLookY = 0
})

canvas.addEventListener('contextmenu', (event) => {
  event.preventDefault()
  // 右键换一套配色：主进程落盘后再通过状态回调回到这里
  window.bdMusic.cyclePetGlaze()
})

window.addEventListener('resize', sizeCanvas)

function applyState(next: PetWindowState): void {
  state = next
  // 音效开关只控制狂笑视频的音轨；默认静音，绝不和正在播放的音乐抢声道
  video.muted = !next.sound
}

async function boot(): Promise<void> {
  sizeCanvas()
  try {
    applyState(await window.bdMusic.getPetState())
  } catch {
    // 状态读不到就按默认配色画
  }
  window.bdMusic.onPetState(applyState)
  window.bdMusic.onPetInput((input) => {
    if (input.type === 'playback') {
      playing = input.playing
      return
    }
    if (input.type === 'key') handleTyping(input.label, performance.now())
  })
  try {
    const [body, blink, relaxed, reach] = await Promise.all([
      loadImage(bodySource),
      loadImage(blinkSource),
      loadImage(armRelaxedSource),
      loadImage(armReachSource)
    ])
    sprites.body = body
    sprites.blink = blink
    sprites.relaxed = relaxed
    sprites.reach = reach
  } catch {
    // 素材加载失败就留空画布，至少不影响主程序
  }
  video.addEventListener('ended', stopLaughVideo)
  nextBlinkAt = performance.now() + 2400 + Math.random() * 2600
  window.setInterval(() => {
    const now = performance.now()
    if (now >= nextBlinkAt) {
      blinkStart = now
      nextBlinkAt = now + 2600 + Math.random() * 3200
    }
    // 笑完把视频停下来，平时不占解码
    if (now > laughUntil + 200 && !video.paused) stopLaughVideo()
  }, 240)
  startLoop()
}

void boot()
