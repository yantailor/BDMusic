import { globalShortcut } from 'electron'

/** 音乐控制动作：全局热键、托盘菜单和渲染层快捷键共用同一套命令 */
export type MediaCommand = 'playPause' | 'previous' | 'next' | 'volumeUp' | 'volumeDown' | 'mute'

export type ShortcutId = MediaCommand

export interface ShortcutStatus {
  /** 已在系统层注册成功 */
  global: ShortcutId[]
  /** 系统层注册失败（多半被其他程序占用），渲染层需要退回窗口内生效 */
  conflicts: ShortcutId[]
}

const SHORTCUT_IDS: ShortcutId[] = ['playPause', 'previous', 'next', 'volumeUp', 'volumeDown', 'mute']

/** 播放/暂停额外尝试系统媒体键，注册不上不算失败 */
const MEDIA_KEYS: Partial<Record<ShortcutId, string>> = { playPause: 'MediaPlayPause' }

const MODIFIERS: Record<string, string> = {
  Ctrl: 'Control',
  Alt: 'Alt',
  Shift: 'Shift',
  Meta: 'Super'
}

const KEY_ALIASES: Record<string, string> = {
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  Space: 'Space',
  Escape: 'Escape',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  MediaPlayPause: 'MediaPlayPause',
  MediaNextTrack: 'MediaNextTrack',
  MediaPreviousTrack: 'MediaPreviousTrack',
  MediaStop: 'MediaStop'
}

/** KeyboardEvent.code 转 Electron accelerator 里的按键名 */
function keyOf(code: string): string | null {
  if (KEY_ALIASES[code]) return KEY_ALIASES[code]
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit\d$/.test(code)) return code.slice(5)
  if (/^Numpad\d$/.test(code)) return `num${code.slice(6)}`
  if (/^F([1-9]|1\d|2[0-4])$/.test(code)) return code
  return null
}

/**
 * 渲染层的组合键（KeyboardEvent.code 形式）转 Electron accelerator。
 * 不带修饰键的组合（空格、纯字母等）返回 null：这类键注册到系统层会在任何软件里抢键，
 * 只允许留在窗口内生效。
 */
export function acceleratorOf(combo: string): string | null {
  if (typeof combo !== 'string' || !combo) return null
  const parts = combo.split('+')
  const key = keyOf(parts[parts.length - 1])
  if (!key) return null
  const modifiers = parts.slice(0, -1).map((part) => MODIFIERS[part])
  if (!modifiers.length || modifiers.some((modifier) => !modifier)) return null
  return [...modifiers, key].join('+')
}

let dispatch: (command: MediaCommand) => void = () => undefined

/** 由主进程注入命令出口（写进渲染层，与窗口内快捷键执行同一段播放逻辑） */
export function setMediaDispatcher(fn: (command: MediaCommand) => void): void {
  dispatch = fn
}

function register(accelerator: string, command: MediaCommand): boolean {
  try {
    return globalShortcut.register(accelerator, () => dispatch(command))
  } catch {
    return false
  }
}

/**
 * 按渲染层同步过来的快捷键表重新注册系统级热键。
 * 每次先全部释放再注册，改键后不会残留旧组合。
 */
export function syncShortcuts(map: Partial<Record<ShortcutId, string>>): ShortcutStatus {
  globalShortcut.unregisterAll()
  const status: ShortcutStatus = { global: [], conflicts: [] }

  for (const id of SHORTCUT_IDS) {
    const accelerator = acceleratorOf(map[id] || '')
    // 无修饰键 / 不支持的组合：不进入系统层，只由窗口内键盘监听处理
    if (!accelerator) continue
    if (register(accelerator, id)) status.global.push(id)
    else status.conflicts.push(id)
  }

  for (const [id, accelerator] of Object.entries(MEDIA_KEYS) as [ShortcutId, string][]) {
    if (!globalShortcut.isRegistered(accelerator)) register(accelerator, id)
  }

  return status
}

export function unregisterShortcuts(): void {
  globalShortcut.unregisterAll()
}
