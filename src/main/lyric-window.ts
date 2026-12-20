import { app, BrowserWindow, screen } from 'electron'
import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'

/**
 * 桌面歌词浮窗：独立渲染入口、无边框透明、置顶在屏幕保护层之上、不进任务栏。
 *
 * 主进程持有全部设置（显示 / 锁定 / 样式 / 字号 / 位置 / 主题 / 文字颜色）并落盘到
 * userData/lyric-window.json；歌词内容由主窗口渲染层算好后经 IPC 推进来，这里只做转发。
 * 悬停工具条与右键菜单也走这份状态，改完立刻回写，和设置页双向一致。
 */

export type LyricStyle = 'minimal' | 'double' | 'card'
export type LyricTheme = 'dark' | 'light' | 'skeuo'
/** auto 跟随主题取色，其余四档是固定文字色（各自带描边，浅色桌面上也读得清） */
export type LyricColor = 'auto' | 'white' | 'lemon' | 'pink' | 'ice'

export interface LyricWindowState {
  visible: boolean
  locked: boolean
  style: LyricStyle
  fontSize: number
  theme: LyricTheme
  color: LyricColor
}

export interface LyricWindowPayload {
  /** 当前行文本，空字符串表示暂无歌词 */
  text: string
  /** 当前行译文 */
  translation: string
  /** 下一行文本（当前行没有译文时显示它） */
  nextText: string
  isPlaying: boolean
}

interface StoredSettings extends LyricWindowState {
  x: number | null
  y: number | null
}

export const LYRIC_FONT_MIN = 14
export const LYRIC_FONT_MAX = 72

const STYLES: LyricStyle[] = ['minimal', 'double', 'card']
const THEMES: LyricTheme[] = ['dark', 'light', 'skeuo']
const COLORS: LyricColor[] = ['auto', 'white', 'lemon', 'pink', 'ice']

/**
 * 歌词上方常驻的一条透明空档，鼠标移入时工具条在这里淡入。
 * 数值与 lyric.css 的 --toolbar-space 保持一致。
 */
const TOOLBAR_SPACE = 36

/** 歌词右键菜单是独立的小窗口，宽度固定、高度由渲染层量出来后回报 */
const MENU_DEFAULT_SIZE = { width: 250, height: 224 }

const DEFAULTS: StoredSettings = {
  visible: false,
  locked: false,
  style: 'double',
  fontSize: 28,
  theme: 'dark',
  color: 'auto',
  x: null,
  y: null
}

let settings: StoredSettings = { ...DEFAULTS }
let loaded = false
let win: BrowserWindow | null = null
/** 右键菜单窗口：首次打开时创建，之后复用，避免每次都等一次加载 */
let menuWin: BrowserWindow | null = null
let menuSize = { ...MENU_DEFAULT_SIZE }
let menuReady = false
/** 用户已经点了右键，但页面还没加载完，等渲染层量好尺寸再显示 */
let menuPending = false
/** 右键落点（歌词窗口内的坐标），菜单贴着这个点向上展开 */
let menuAnchor: { x: number; y: number } | null = null
let menuShownAt = 0
let menuFocused = false
let moveTimer: NodeJS.Timeout | null = null
/** 最近一次歌词内容：窗口后开或重载时补发，避免开窗后要等下一行才出字 */
let lastPayload: LyricWindowPayload | null = null
const listeners: Array<(state: LyricWindowState) => void> = []

function settingsPath(): string {
  return join(app.getPath('userData'), 'lyric-window.json')
}

function isStyle(value: unknown): value is LyricStyle {
  return STYLES.includes(value as LyricStyle)
}

function isTheme(value: unknown): value is LyricTheme {
  return THEMES.includes(value as LyricTheme)
}

function isColor(value: unknown): value is LyricColor {
  return COLORS.includes(value as LyricColor)
}

function clampFont(value: number): number {
  return Math.min(LYRIC_FONT_MAX, Math.max(LYRIC_FONT_MIN, Math.round(value)))
}

function ensureLoaded(): void {
  if (loaded) return
  loaded = true
  try {
    const raw = JSON.parse(readFileSync(settingsPath(), 'utf8')) as Partial<StoredSettings>
    settings = {
      visible: raw.visible === true,
      locked: raw.locked === true,
      style: isStyle(raw.style) ? raw.style : DEFAULTS.style,
      fontSize: typeof raw.fontSize === 'number' ? clampFont(raw.fontSize) : DEFAULTS.fontSize,
      theme: isTheme(raw.theme) ? raw.theme : DEFAULTS.theme,
      color: isColor(raw.color) ? raw.color : DEFAULTS.color,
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

function snapshot(): LyricWindowState {
  return {
    visible: settings.visible,
    locked: settings.locked,
    style: settings.style,
    fontSize: settings.fontSize,
    theme: settings.theme,
    color: settings.color
  }
}

function emit(): void {
  const state = snapshot()
  for (const listener of listeners) listener(state)
  sendState()
}

/** 歌词窗口和右键菜单窗口都要跟着同一份状态走 */
function sendState(): void {
  const state = snapshot()
  for (const target of [win, menuWin]) {
    if (!target || target.isDestroyed() || target.webContents.isDestroyed()) continue
    target.webContents.send('lyric:state', state)
  }
}

/** 设置页与托盘都靠这个回调同步当前状态 */
export function onLyricStateChange(listener: (state: LyricWindowState) => void): void {
  listeners.push(listener)
}

export function getLyricState(): LyricWindowState {
  ensureLoaded()
  return snapshot()
}

/** 窗口大小随样式和字号走：单行矮、双行更高、卡片再留出内边距，顶部再留出工具条空档 */
function sizeOf(): { width: number; height: number } {
  const { fontSize, style } = settings
  const area = screen.getPrimaryDisplay().workArea
  const width = Math.round(Math.min(1320, Math.max(420, fontSize * 16)))
  const lines =
    style === 'minimal'
      ? Math.round(fontSize * 1.5) + 22
      : Math.round(fontSize * 2.5) + (style === 'card' ? 46 : 28)
  return {
    width: Math.min(width, area.width - 24),
    height: Math.min(lines + TOOLBAR_SPACE, area.height - 24)
  }
}

function clampInto(x: number, y: number, width: number, height: number): { x: number; y: number } {
  const area = screen.getDisplayMatching({ x, y, width, height }).workArea
  return {
    x: Math.round(Math.min(Math.max(x, area.x), Math.max(area.x, area.x + area.width - width))),
    y: Math.round(Math.min(Math.max(y, area.y), Math.max(area.y, area.y + area.height - height)))
  }
}

function initialPosition(width: number, height: number): { x: number; y: number } {
  if (settings.x === null || settings.y === null) {
    // 默认贴屏幕底部居中，和常见桌面歌词位置一致
    const area = screen.getPrimaryDisplay().workArea
    return {
      x: Math.round(area.x + (area.width - width) / 2),
      y: Math.round(area.y + area.height - height - 120)
    }
  }
  return clampInto(settings.x, settings.y, width, height)
}

function loadEntry(window: BrowserWindow): void {
  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/lyric.html`)
  } else {
    void window.loadFile(join(__dirname, '../renderer/lyric.html'))
  }
}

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
  const { width, height } = sizeOf()
  const { x, y } = initialPosition(width, height)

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
    title: 'BD Music 桌面歌词',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      // 主窗口在后台时歌词仍要跟着进度更新，别让计时器被节流
      backgroundThrottling: false
    }
  })

  // 盖在全屏应用之上，同时保持不进任务栏
  window.setAlwaysOnTop(true, 'screen-saver')
  window.setIgnoreMouseEvents(settings.locked)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.once('ready-to-show', () => window.showInactive())
  window.webContents.on('did-finish-load', () => {
    sendState()
    if (lastPayload) window.webContents.send('lyric:payload', lastPayload)
  })
  window.on('moved', rememberPosition)
  window.on('closed', () => {
    if (win === window) win = null
  })

  win = window
  loadEntry(window)
}

/** 样式 / 字号变化后按新尺寸重排，保持窗口水平中心不动 */
function resizeToSettings(): void {
  if (!win || win.isDestroyed()) return
  const bounds = win.getBounds()
  const { width, height } = sizeOf()
  if (bounds.width === width && bounds.height === height) return
  const centerX = bounds.x + bounds.width / 2
  const next = clampInto(Math.round(centerX - width / 2), bounds.y, width, height)
  win.setBounds({ x: next.x, y: next.y, width, height })
}

/** 右键菜单：独立小窗口，贴着光标向上展开，失焦即收起（和系统菜单一致） */
function menuEntry(window: BrowserWindow): void {
  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/lyric.html#menu`)
  } else {
    void window.loadFile(join(__dirname, '../renderer/lyric.html'), { hash: 'menu' })
  }
}

function ensureMenuWindow(): BrowserWindow {
  if (menuWin && !menuWin.isDestroyed()) return menuWin
  const window = new BrowserWindow({
    width: menuSize.width,
    height: menuSize.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    show: false,
    resizable: false,
    movable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    focusable: true,
    title: 'BD Music 歌词菜单',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  })

  window.setAlwaysOnTop(true, 'screen-saver')
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.on('did-finish-load', () => {
    menuReady = true
    sendState()
  })
  window.on('focus', () => {
    menuFocused = true
  })
  window.on('blur', () => {
    // 刚显示那一下的焦点抖动不算，否则菜单会自己弹走
    if (!menuFocused || Date.now() - menuShownAt < 200) return
    closeLyricMenu()
  })
  window.on('closed', () => {
    if (menuWin !== window) return
    menuWin = null
    menuReady = false
    menuPending = false
    menuFocused = false
  })

  menuWin = window
  menuReady = false
  menuFocused = false
  menuEntry(window)
  return window
}

/** 按右键落点摆好菜单，向上展开，超出屏幕时再往回收 */
function placeMenuWindow(): void {
  if (!menuWin || menuWin.isDestroyed()) return
  // 用右键落点而不是实时光标：菜单属于「点哪儿弹哪儿」，且光标随时会被别的窗口带走
  const base = win && !win.isDestroyed() ? win.getBounds() : null
  const point =
    base && menuAnchor
      ? { x: base.x + menuAnchor.x, y: base.y + menuAnchor.y }
      : screen.getCursorScreenPoint()
  const area = screen.getDisplayNearestPoint(point).workArea
  const width = Math.min(menuSize.width, area.width - 12)
  const height = Math.min(menuSize.height, area.height - 12)
  const x = Math.min(Math.max(point.x - 6, area.x + 6), Math.max(area.x + 6, area.x + area.width - width - 6))
  const y = Math.min(
    Math.max(point.y - height - 10, area.y + 6),
    Math.max(area.y + 6, area.y + area.height - height - 6)
  )
  menuWin.setBounds({ x: Math.round(x), y: Math.round(y), width, height })
}

function showMenuWindow(): void {
  if (!menuWin || menuWin.isDestroyed()) return
  placeMenuWindow()
  menuPending = false
  menuShownAt = Date.now()
  menuFocused = false
  menuWin.show()
  menuWin.focus()
  sendState()
}

export function openLyricMenu(anchor?: { x: number; y: number }): void {
  ensureLoaded()
  // 锁定态鼠标本来就穿透，右键也收不到，这里再挡一层防止误开
  if (settings.locked || !settings.visible) return
  menuAnchor =
    anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)
      ? { x: Number(anchor.x), y: Number(anchor.y) }
      : null
  ensureMenuWindow()
  if (menuReady) showMenuWindow()
  else menuPending = true
}

export function closeLyricMenu(): void {
  menuPending = false
  menuFocused = false
  if (!menuWin || menuWin.isDestroyed()) return
  if (menuWin.isVisible()) menuWin.hide()
}

/** 菜单内容量好尺寸后回报：首次打开时也靠它决定窗口该多大 */
export function fitLyricMenu(width: number, height: number): void {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return
  menuSize = {
    width: Math.min(360, Math.max(180, Math.round(width))),
    height: Math.min(520, Math.max(120, Math.round(height)))
  }
  if (menuPending) {
    showMenuWindow()
    return
  }
  if (menuWin && !menuWin.isDestroyed() && menuWin.isVisible()) placeMenuWindow()
}

/** 歌词窗口拖动：走渲染层的指针事件（拖拽区会吞掉右键，所以改由渲染层接管） */
export function moveLyricWindow(x: number, y: number): void {
  if (!win || win.isDestroyed() || settings.locked) return
  if (!Number.isFinite(x) || !Number.isFinite(y)) return
  const bounds = win.getBounds()
  const next = clampInto(Math.round(x), Math.round(y), bounds.width, bounds.height)
  const [currentX, currentY] = win.getPosition()
  if (currentX === next.x && currentY === next.y) return
  win.setPosition(next.x, next.y)
}

function destroyMenuWindow(): void {
  menuPending = false
  menuReady = false
  menuFocused = false
  if (!menuWin || menuWin.isDestroyed()) {
    menuWin = null
    return
  }
  menuWin.destroy()
  menuWin = null
}

export function destroyLyricWindow(): void {
  if (moveTimer) {
    clearTimeout(moveTimer)
    moveTimer = null
    persist()
  }
  destroyMenuWindow()
  if (!win || win.isDestroyed()) {
    win = null
    return
  }
  win.destroy()
  win = null
}

export function setLyricVisible(value: boolean): void {
  ensureLoaded()
  const visible = Boolean(value)
  settings.visible = visible
  if (visible) createWindow()
  else destroyLyricWindow()
  persist()
  emit()
}

export function setLyricLocked(value: boolean): void {
  ensureLoaded()
  const locked = Boolean(value)
  if (settings.locked === locked && win && !win.isDestroyed()) return
  settings.locked = locked
  // 锁定后窗口不吃鼠标事件，已经展开的菜单先收掉，免得留一个点不动的浮层
  if (locked) closeLyricMenu()
  if (win && !win.isDestroyed()) win.setIgnoreMouseEvents(locked)
  persist()
  emit()
}

export function setLyricColor(value: string): void {
  ensureLoaded()
  if (!isColor(value) || settings.color === value) return
  settings.color = value
  persist()
  emit()
}

export function setLyricStyle(value: string): void {
  ensureLoaded()
  if (!isStyle(value) || settings.style === value) return
  settings.style = value
  resizeToSettings()
  persist()
  emit()
}

export function setLyricFontSize(value: number): void {
  ensureLoaded()
  if (!Number.isFinite(value)) return
  const next = clampFont(value)
  if (next === settings.fontSize) return
  settings.fontSize = next
  resizeToSettings()
  persist()
  emit()
}

export function setLyricTheme(value: string): void {
  ensureLoaded()
  if (!isTheme(value) || settings.theme === value) return
  settings.theme = value
  persist()
  emit()
}

function safeText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

/** 歌词内容只往已经开着的歌词窗口里发，窗口不存在时留作开窗后的补发内容 */
export function pushLyric(payload: LyricWindowPayload | null): void {
  const data: LyricWindowPayload = {
    text: safeText(payload?.text, 200),
    translation: safeText(payload?.translation, 200),
    nextText: safeText(payload?.nextText, 200),
    isPlaying: payload?.isPlaying === true
  }
  lastPayload = data
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return
  win.webContents.send('lyric:payload', data)
}

/** 启动时按已保存的开关决定是否直接开窗 */
export function initLyricWindow(): void {
  ensureLoaded()
  if (settings.visible) createWindow()
}
