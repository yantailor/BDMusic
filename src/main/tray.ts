import { app, Menu, Tray, nativeImage } from 'electron'
import type { MediaCommand } from './shortcuts'

interface TrayOptions {
  iconPath?: string
  /** 与渲染层播放逻辑共用的命令出口 */
  onCommand: (command: MediaCommand) => void
  /** 左键单击托盘：切换主窗口显示 / 隐藏 */
  onToggleWindow: () => void
  onShowWindow: () => void
  /** 桌面歌词的开关状态由歌词窗口模块提供，托盘只负责展示与转发点击 */
  isLyricVisible: () => boolean
  isLyricLocked: () => boolean
  onToggleLyric: () => void
  onToggleLyricLock: () => void
  /** 桌面宠物的开关同样由主进程持有，托盘只展示勾选并转发点击 */
  isPetEnabled: () => boolean
  onTogglePet: () => void
}

/** Windows 托盘区按 32px 取图，系统再缩到任务栏尺寸；其他平台用 18px */
const TRAY_ICON_SIZE = process.platform === 'win32' ? 32 : 18

let tray: Tray | null = null
let options: TrayOptions | null = null
let playing = false

function trayIcon(iconPath?: string): Electron.NativeImage | null {
  if (!iconPath) return null
  const image = nativeImage.createFromPath(iconPath)
  if (image.isEmpty()) return null
  const { width } = image.getSize()
  if (!width) return null
  return image.resize({ width: TRAY_ICON_SIZE, height: TRAY_ICON_SIZE, quality: 'best' })
}

function buildMenu(): Menu {
  const current = options
  const lyricVisible = current?.isLyricVisible() ?? false
  return Menu.buildFromTemplate([
    { label: '上一首', click: () => current?.onCommand('previous') },
    // 文案跟随当前播放状态（状态由渲染层回报）
    { label: playing ? '暂停' : '播放', click: () => current?.onCommand('playPause') },
    { label: '下一首', click: () => current?.onCommand('next') },
    { type: 'separator' },
    {
      label: '显示桌面歌词',
      type: 'checkbox',
      checked: lyricVisible,
      click: () => current?.onToggleLyric()
    },
    {
      label: '锁定桌面歌词',
      type: 'checkbox',
      checked: current?.isLyricLocked() ?? false,
      // 没显示歌词时锁定没有意义
      enabled: lyricVisible,
      click: () => current?.onToggleLyricLock()
    },
    {
      label: '显示桌面宠物',
      type: 'checkbox',
      checked: current?.isPetEnabled() ?? false,
      click: () => current?.onTogglePet()
    },
    { type: 'separator' },
    { label: '显示主窗口', click: () => current?.onShowWindow() },
    { label: '退出', click: () => app.quit() }
  ])
}

export function createTray(next: TrayOptions): void {
  if (tray) return
  const image = trayIcon(next.iconPath)
  if (!image) return
  options = next
  tray = new Tray(image)
  tray.setToolTip('BD Music')
  tray.setContextMenu(buildMenu())
  tray.on('click', () => options?.onToggleWindow())
}

/** 播放状态变化时刷新菜单里的播放 / 暂停文案 */
export function setTrayPlaying(value: boolean): void {
  if (playing === value) return
  playing = value
  if (!tray) return
  tray.setContextMenu(buildMenu())
}

/** 桌面歌词开关 / 锁定状态变化时重建菜单，勾选状态跟着变 */
export function refreshTrayMenu(): void {
  if (!tray) return
  tray.setContextMenu(buildMenu())
}

export function destroyTray(): void {
  if (!tray) return
  tray.destroy()
  tray = null
  options = null
}
