export type ShortcutId = 'playPause' | 'previous' | 'next' | 'volumeUp' | 'volumeDown' | 'mute'

export interface ShortcutDef {
  id: ShortcutId
  label: string
  hint: string
  defaultCombo: string
}

/** 设置页按此顺序展示，默认值互不冲突；带修饰键的组合会注册到系统层 */
export const SHORTCUT_DEFS: ShortcutDef[] = [
  {
    id: 'playPause',
    label: '播放 / 暂停',
    hint: '空格只在窗口内生效，另外会尝试占用系统媒体键，在其他软件里也能暂停',
    defaultCombo: 'Space'
  },
  {
    id: 'previous',
    label: '上一首',
    hint: '播放超过 4 秒时先回到本曲开头，再按一次切换上一首',
    defaultCombo: 'Ctrl+Shift+ArrowLeft'
  },
  {
    id: 'next',
    label: '下一首',
    hint: '按当前播放模式切换到下一首',
    defaultCombo: 'Ctrl+Shift+ArrowRight'
  },
  {
    id: 'volumeUp',
    label: '音量增加',
    hint: '每次提高 5%，按住可连续调节',
    defaultCombo: 'Ctrl+Shift+ArrowUp'
  },
  {
    id: 'volumeDown',
    label: '音量减小',
    hint: '每次降低 5%，按住可连续调节',
    defaultCombo: 'Ctrl+Shift+ArrowDown'
  },
  {
    id: 'mute',
    label: '静音 / 取消静音',
    hint: '再次按下恢复上一次的音量',
    defaultCombo: 'Ctrl+Shift+KeyM'
  }
]

export type ShortcutMap = Record<ShortcutId, string>

const STORAGE_KEY = 'bd-shortcuts'

export function defaultShortcuts(): ShortcutMap {
  const map = {} as ShortcutMap
  for (const def of SHORTCUT_DEFS) map[def.id] = def.defaultCombo
  return map
}

export function readShortcuts(): ShortcutMap {
  const fallback = defaultShortcuts()
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
    if (!raw || typeof raw !== 'object') return fallback
    const result = { ...fallback }
    for (const def of SHORTCUT_DEFS) {
      const value = (raw as Record<string, unknown>)[def.id]
      if (typeof value === 'string' && isSupportedCombo(value)) result[def.id] = value
    }
    return result
  } catch {
    return fallback
  }
}

export function persistShortcuts(map: ShortcutMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    /* 存储不可用时只在当前会话生效 */
  }
}

const MODIFIER_CODES = new Set([
  'ControlLeft',
  'ControlRight',
  'ShiftLeft',
  'ShiftRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight'
])

const MODIFIER_KEYS = new Set(['Ctrl', 'Alt', 'Shift', 'Meta'])

/** 只按修饰键时返回 null，用于等待真正的按键 */
export function comboFromEvent(event: KeyboardEvent): string | null {
  if (MODIFIER_CODES.has(event.code)) return null
  const parts: string[] = []
  if (event.ctrlKey) parts.push('Ctrl')
  if (event.altKey) parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')
  if (event.metaKey) parts.push('Meta')
  parts.push(event.code)
  return parts.join('+')
}

export function isSupportedCombo(combo: string): boolean {
  const parts = combo.split('+')
  const key = parts[parts.length - 1]
  if (!key) return false
  if (MODIFIER_KEYS.has(key)) return false
  return parts.slice(0, -1).every((part) => MODIFIER_KEYS.has(part))
}

export function matchCombo(event: KeyboardEvent, combo: string): boolean {
  return comboFromEvent(event) === combo
}

const KEY_LABELS: Record<string, string> = {
  Space: '空格',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Escape: 'Esc',
  Backspace: 'Backspace',
  Enter: 'Enter',
  Tab: 'Tab',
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
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Insert: 'Ins',
  Delete: 'Del',
  Home: 'Home',
  End: 'End',
  CapsLock: 'Caps'
}

function keyLabel(part: string): string {
  if (KEY_LABELS[part]) return KEY_LABELS[part]
  if (/^Key[A-Z]$/.test(part)) return part.slice(3)
  if (/^Digit\d$/.test(part)) return part.slice(5)
  return part
}

export function comboKeys(combo: string): string[] {
  return combo.split('+').map(keyLabel)
}

export function comboLabel(combo: string): string {
  return comboKeys(combo).join(' + ')
}

let capturing = false

/** 录制快捷键期间让全局键盘监听失效 */
export function setShortcutCapture(value: boolean): void {
  capturing = value
}

export function isCapturingShortcut(): boolean {
  return capturing
}
