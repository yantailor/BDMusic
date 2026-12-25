import { app, BrowserWindow, screen } from 'electron'
import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'

/**
 * 桌面宠物浮窗：独立渲染入口、无边框透明、置顶、永远不抢焦点、不进任务栏。
 *
 * 交互玩法（跟着输入做动作、拖动、点击）都在渲染层实现，主进程只做三件事：
 * 1. 持有开关 / 位置 / 釉色并落盘到 userData/pet-window.json，重启后恢复；
 * 2. 把主窗口与内嵌 webview 里收到的按键转发给宠物窗口（只在应用内，不挂钩全局键鼠）；
 * 3. 转发播放状态，播放中宠物会跟着节奏摇摆。
 *
 * 宠物窗口只在开关打开时存在，关掉即销毁，因此关着的时候没有任何绘制与计时开销。
 */

export type PetGlaze = 'classic' | 'matcha' | 'cocoa' | 'berry'
/** 尺寸档位：只按档位换算窗口大小，拖动永远不参与尺寸计算 */
export type PetSize = 'small' | 'normal' | 'large' | 'huge'

export interface PetWindowState {
  enabled: boolean
  glaze: PetGlaze
  size: PetSize
  /** 音效默认关闭：开启后狂笑/暴走会放出原版狂笑动画自带的 Opus 音轨 */
  sound: boolean
}

/** 宠物窗口的输入事件：按键胶囊 + 播放状态 */
export type PetInput =
  | { type: 'key'; label: string }
  | { type: 'playback'; playing: boolean }

interface StoredSettings extends PetWindowState {
  x: number | null
  y: number | null
}

/** 窗口基准尺寸：上方留出头顶按键气泡与说话的位置，角色靠下画在"地面"上 */
const BASE_WIDTH = 240
const BASE_HEIGHT = 260

/** 四档尺寸，窗口与画布按同一比例缩放，角色比例不变 */
const PET_SCALES: Record<PetSize, number> = {
  small: 0.75,
  normal: 1,
  large: 1.25,
  huge: 1.5
}

const GLAZES: PetGlaze[] = ['classic', 'matcha', 'cocoa', 'berry']

const DEFAULTS: StoredSettings = {
  enabled: false,
  glaze: 'classic',
  size: 'normal',
  sound: false,
  x: null,
  y: null
}

let settings: StoredSettings = { ...DEFAULTS }
let loaded = false
let win: BrowserWindow | null = null
let moveTimer: NodeJS.Timeout | null = null
/** 最近一次真正下发的窗口位置，避免拖动时重复 setBounds 引起无谓重绘 */
let lastX: number | null = null
let lastY: number | null = null
/** 正在按档位改尺寸：这段时间里的 resize 事件是我们自己造成的，不再回弹 */
let adjustingSize = false
/** 按键转发的最小间隔：按得再快也不必每个都送一帧，避免空转 */
const INPUT_MIN_GAP = 14
/** 同一个字符在这么短的窗口内重复出现时，视为两条链路上报的同一次按键 */
const INPUT_DUPLICATE_GAP = 40
let lastInputAt = 0
let lastLabel = ''
let lastLabelAt = 0
const listeners: Array<(state: PetWindowState) => void> = []

function settingsPath(): string {
  return join(app.getPath('userData'), 'pet-window.json')
}

function isGlaze(value: unknown): value is PetGlaze {
  return GLAZES.includes(value as PetGlaze)
}

function isSize(value: unknown): value is PetSize {
  return value === 'small' || value === 'normal' || value === 'large' || value === 'huge'
}

/** 档位 → 窗口像素尺寸（DIP），拖动、移动、落盘都只认这一份尺寸 */
function sizeFor(size: PetSize): { width: number; height: number } {
  const scale = PET_SCALES[size] ?? 1
  return { width: Math.round(BASE_WIDTH * scale), height: Math.round(BASE_HEIGHT * scale) }
}

function ensureLoaded(): void {
  if (loaded) return
  loaded = true
  try {
    const raw = JSON.parse(readFileSync(settingsPath(), 'utf8')) as Partial<StoredSettings>
    settings = {
      enabled: raw.enabled === true,
      glaze: isGlaze(raw.glaze) ? raw.glaze : DEFAULTS.glaze,
      size: isSize(raw.size) ? raw.size : DEFAULTS.size,
      sound: raw.sound === true,
      x: typeof raw.x === 'number' && Number.isFinite(raw.x) ? Math.round(raw.x) : null,
      y: typeof raw.y === 'number' && Number.isFinite(raw.y) ? Math.round(raw.y) : null
    }
  } catch {
    // 首次启动或文件损坏都按默认值来
  }
}

function persist(): void {
  try {
    const path = settingsPath()
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(settings, null, 2), 'utf8')
  } catch {
    // 设置写不进去也不影响当前会话
  }
}

function snapshot(): PetWindowState {
  return { enabled: settings.enabled, glaze: settings.glaze, size: settings.size, sound: settings.sound }
}

function emit(): void {
  const state = snapshot()
  for (const listener of listeners) listener(state)
  sendState()
}

function sendState(): void {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return
  win.webContents.send('pet:state', snapshot())
}

/** 设置页与托盘都靠这个回调同步当前状态（开着 / 关着） */
export function onPetStateChange(listener: (state: PetWindowState) => void): void {
  listeners.push(listener)
}

export function getPetState(): PetWindowState {
  ensureLoaded()
  return snapshot()
}

function clampInto(x: number, y: number, width: number, height: number): { x: number; y: number } {
  const area = screen.getDisplayMatching({ x, y, width, height }).workArea
  return {
    x: Math.round(Math.min(Math.max(x, area.x), Math.max(area.x, area.x + area.width - width))),
    y: Math.round(Math.min(Math.max(y, area.y), Math.max(area.y, area.y + area.height - height)))
  }
}

function initialPosition(): { x: number; y: number } {
  const { width, height } = sizeFor(settings.size)
  if (settings.x !== null && settings.y !== null) {
    return clampInto(settings.x, settings.y, width, height)
  }
  // 默认贴屏幕右下角，离任务栏和窗口边缘留一点余量
  const area = screen.getPrimaryDisplay().workArea
  return {
    x: Math.round(area.x + area.width - width - 28),
    y: Math.round(area.y + area.height - height - 16)
  }
}

/** 位置变了先记在内存里，停手 240ms 再落盘，避免拖动时每个像素都写一次文件 */
function rememberPosition(): void {
  if (!win || win.isDestroyed()) return
  const [x, y] = win.getPosition()
  settings.x = x
  settings.y = y
  if (moveTimer) clearTimeout(moveTimer)
  moveTimer = setTimeout(() => {
    moveTimer = null
    persist()
  }, 240)
}

function createWindow(): void {
  if (win && !win.isDestroyed()) return
  if (!app.isReady()) return
  const { x, y } = initialPosition()
  const { width, height } = sizeFor(settings.size)

  const window = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    show: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    // 点桌宠不把焦点从主窗口抢走，输入框里的光标不会掉
    focusable: false,
    acceptFirstMouse: true,
    title: 'BD Music 桌面宠物',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      // 音效开关打开后要在没有点击的场景（打字连击暴走）也能出声
      autoplayPolicy: 'no-user-gesture-required',
      // 窗口被别的应用盖住时也保持动画节奏，交给渲染层自己按需降帧
      backgroundThrottling: false
    }
  })

  // 置顶：Windows 上除 'normal' 以外的层级都会映射成 topmost，macOS 用浮动层，
  // 保证被主窗口盖住时也不会被 Chromium 判成"不可见"而停掉动画
  window.setAlwaysOnTop(true, 'floating')
  if (process.platform === 'darwin') {
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  }
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  // showInactive：出现时不激活窗口，也不影响正在播放的音乐
  window.once('ready-to-show', () => window.showInactive())
  window.webContents.on('did-finish-load', () => sendState())
  // 拖动过程中会连续触发 move，rememberPosition 内部做了 240ms 防抖，停手才落盘
  window.on('move', rememberPosition)
  // 兜底：跨显示器/系统 DPI 变化时 Windows 可能建议一个缩放后的矩形，
  // 这里把它按回档位尺寸，保证"拖动不改尺寸"
  window.on('resize', () => {
    if (adjustingSize || window.isDestroyed()) return
    const target = sizeFor(settings.size)
    const [currentWidth, currentHeight] = window.getSize()
    if (currentWidth === target.width && currentHeight === target.height) return
    adjustingSize = true
    window.setSize(target.width, target.height)
    adjustingSize = false
  })
  window.on('closed', () => {
    if (win === window) win = null
  })

  win = window
  lastX = x
  lastY = y
  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/pet.html`)
  } else {
    void window.loadFile(join(__dirname, '../renderer/pet.html'))
  }
}

export function destroyPetWindow(): void {
  if (moveTimer) {
    clearTimeout(moveTimer)
    moveTimer = null
    persist()
  }
  lastX = null
  lastY = null
  if (!win || win.isDestroyed()) {
    win = null
    return
  }
  win.destroy()
  win = null
}

export function setPetEnabled(value: boolean): void {
  ensureLoaded()
  const enabled = Boolean(value)
  settings.enabled = enabled
  if (enabled) createWindow()
  else destroyPetWindow()
  persist()
  emit()
}

/** 右键换一个釉色：设置页与托盘通过状态回调拿到新值 */
export function cyclePetGlaze(): void {
  ensureLoaded()
  const index = GLAZES.indexOf(settings.glaze)
  settings.glaze = GLAZES[(index + 1) % GLAZES.length]
  persist()
  emit()
}

/**
 * 指针是否落在角色身上：窗口整块是透明的，默认让鼠标穿透到桌面，
 * 只有压在角色身上才切成可点击，站着不动的位置不会挡住主窗口和其他应用。
 */
export function setPetHitArea(interactive: boolean): void {
  if (!win || win.isDestroyed()) return
  win.setIgnoreMouseEvents(!interactive, { forward: true })
}

/** 宠物窗口拖动：渲染层按住指针逐帧把目标位置交过来，这里只做范围收敛 */
export function movePetWindow(x: number, y: number): void {
  if (!win || win.isDestroyed()) return
  if (!Number.isFinite(x) || !Number.isFinite(y)) return
  const { width, height } = sizeFor(settings.size)
  const next = clampInto(Math.round(x), Math.round(y), width, height)
  if (next.x === lastX && next.y === lastY) return
  lastX = next.x
  lastY = next.y
  // 宽高一起下发且取自档位：拖动只改位置，尺寸不会被系统或浮点误差带跑
  win.setBounds({ x: next.x, y: next.y, width, height })
}

/**
 * 切换尺寸档位：以"脚底中点"为锚点放大/缩小，宠物不会跳到别处；
 * 渲染层收到窗口 resize 后按新画布尺寸重算比例，画面与窗口同步。
 */
export function setPetSize(size: PetSize): void {
  ensureLoaded()
  if (!isSize(size) || settings.size === size) return
  settings.size = size
  const target = sizeFor(size)
  if (win && !win.isDestroyed()) {
    const bounds = win.getBounds()
    const anchorX = bounds.x + bounds.width / 2
    const anchorBottom = bounds.y + bounds.height
    const next = clampInto(
      Math.round(anchorX - target.width / 2),
      Math.round(anchorBottom - target.height),
      target.width,
      target.height
    )
    adjustingSize = true
    win.setBounds({ x: next.x, y: next.y, width: target.width, height: target.height })
    adjustingSize = false
    lastX = next.x
    lastY = next.y
    settings.x = next.x
    settings.y = next.y
  }
  persist()
  emit()
}

/** 音效开关：只影响狂笑/暴走这段原版视频的音轨，宠物本身没有其它音源 */
export function setPetSound(enabled: boolean): void {
  ensureLoaded()
  const sound = Boolean(enabled)
  if (settings.sound === sound) return
  settings.sound = sound
  persist()
  emit()
}

function sendInput(input: PetInput): void {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return
  win.webContents.send('pet:input', input)
}

/** 播放状态：播放中宠物会跟着节奏晃，暂停就回到待机 */
export function setPetPlayback(playing: boolean): void {
  if (!win || win.isDestroyed()) return
  sendInput({ type: 'playback', playing: Boolean(playing) })
}

/**
 * 主窗口 / 内嵌 webview 的按键转成头顶的按键胶囊。
 * 只处理可见字符与常用功能键，纯修饰键、自动重复和带 Ctrl/Alt/Cmd 的组合不送，
 * 免得切换快捷键、连续按住时把宠物刷爆。
 *
 * 同一个字符可能来自两条链路（before-input-event 与渲染层补发的 pet:key），
 * 这里按「字符 + 时间窗」去重，让胶囊只出现一次。
 */
export function pushKeyInput(input: {
  type: string
  key: string
  isAutoRepeat?: boolean
  control?: boolean
  alt?: boolean
  meta?: boolean
}): void {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return
  if (input.type !== 'keyDown') return
  if (input.isAutoRepeat) return
  if (input.control || input.alt || input.meta) return
  const label = keyLabel(input.key)
  if (!label) return
  const now = Date.now()
  if (now - lastInputAt < INPUT_MIN_GAP) return
  if (label === lastLabel && now - lastLabelAt < INPUT_DUPLICATE_GAP) return
  lastInputAt = now
  lastLabel = label
  lastLabelAt = now
  sendInput({ type: 'key', label })
}

const NAMED_KEYS: Record<string, string> = {
  ' ': 'Space',
  Enter: '↵',
  Backspace: '⌫',
  Tab: 'Tab',
  Escape: 'Esc',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→'
}

function keyLabel(key: string): string {
  if (!key) return ''
  if (NAMED_KEYS[key]) return NAMED_KEYS[key]
  if (key.length === 1) return key.toUpperCase()
  return ''
}

/** 启动时按已保存的开关决定是否直接开窗（默认关闭） */
export function initPetWindow(): void {
  ensureLoaded()
  if (settings.enabled) createWindow()
}
