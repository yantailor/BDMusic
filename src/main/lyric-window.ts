import { app, BrowserWindow, screen } from 'electron'
import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'

/**
 * 桌面歌词浮窗：独立渲染入口、无边框透明、置顶在屏幕保护层之上、不进任务栏。
 *
 * 主进程持有全部设置（显示 / 锁定 / 样式 / 字号 / 位置 / 主题）并落盘到
 * userData/lyric-window.json；歌词内容由主窗口渲染层算好后经 IPC 推进来，这里只做转发。
 */

export type LyricStyle = 'minimal' | 'double' | 'card'
export type LyricTheme = 'dark' | 'light' | 'skeuo'

export interface LyricWindowState {
  visible: boolean
  locked: boolean
  style: LyricStyle
  fontSize: number
  theme: LyricTheme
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

const DEFAULTS: StoredSettings = {
  visible: false,
  locked: false,
  style: 'double',
  fontSize: 28,
  theme: 'dark',
  x: null,
  y: null
}

let settings: StoredSettings = { ...DEFAULTS }
let loaded = false
let win: BrowserWindow | null = null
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
    theme: settings.theme
  }
}

function emit(): void {
  const state = snapshot()
  for (const listener of listeners) listener(state)
  sendState()
}

function sendState(): void {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return
  win.webContents.send('lyric:state', snapshot())
}

/** 设置页与托盘都靠这个回调同步当前状态 */
export function onLyricStateChange(listener: (state: LyricWindowState) => void): void {
  listeners.push(listener)
}

export function getLyricState(): LyricWindowState {
  ensureLoaded()
  return snapshot()
}

/** 窗口大小随样式和字号走：单行矮、双行更高、卡片再留出内边距 */
function sizeOf(): { width: number; height: number } {
  const { fontSize, style } = settings
  const area = screen.getPrimaryDisplay().workArea
  const width = Math.round(Math.min(1320, Math.max(420, fontSize * 16)))
  const height =
    style === 'minimal'
      ? Math.round(fontSize * 1.5) + 22
      : Math.round(fontSize * 2.5) + (style === 'card' ? 46 : 28)
  return {
    width: Math.min(width, area.width - 24),
    height: Math.min(height, area.height - 24)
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

export function destroyLyricWindow(): void {
  if (moveTimer) {
    clearTimeout(moveTimer)
    moveTimer = null
    persist()
  }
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
  if (win && !win.isDestroyed()) win.setIgnoreMouseEvents(locked)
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
