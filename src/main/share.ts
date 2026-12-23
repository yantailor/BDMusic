import { app } from 'electron'
import { resolve } from 'path'
import { SHARE_PROTOCOL, parseShareLink, type ShareTarget } from '../shared/share'

/**
 * 分享链接的系统侧接入：Windows 走启动参数（冷启动 / second-instance），
 * macOS 走 open-url，两条路径最终都汇到 handleShareUrl 里统一解析。
 */

let deliver: ((target: ShareTarget) => void) | null = null
/** 冷启动时链接往往比窗口先到，先暂存等渲染层来取 */
const queue: ShareTarget[] = []

export function handleShareUrl(raw: string): void {
  const target = parseShareLink(raw)
  if (!target) return
  if (deliver) deliver(target)
  else queue.push(target)
}

/** 进程参数里找分享链接（Windows / Linux 的冷启动与 second-instance 都靠它） */
export function extractShareLink(argv: string[]): string | null {
  if (!Array.isArray(argv)) return null
  return (
    argv.find(
      (arg) => typeof arg === 'string' && arg.toLowerCase().startsWith(`${SHARE_PROTOCOL}://`)
    ) ?? null
  )
}

export function setShareTargetHandler(handler: (target: ShareTarget) => void): void {
  deliver = handler
  for (const target of queue.splice(0)) handler(target)
}

/**
 * Windows 的注册表关联：开发态必须带上应用入口参数，否则会注册到 electron.exe；
 * 绿色版每次启动按 PORTABLE_EXECUTABLE_FILE 重新注册，搬目录后也能自动修好。
 */
function registerWindowsProtocol(): void {
  if (process.platform !== 'win32') return
  const portableExe = process.env.PORTABLE_EXECUTABLE_FILE
  if (portableExe) {
    app.setAsDefaultProtocolClient(SHARE_PROTOCOL, portableExe)
    return
  }
  if (process.defaultApp) {
    if (process.argv.length >= 2) {
      app.setAsDefaultProtocolClient(SHARE_PROTOCOL, process.execPath, [resolve(process.argv[1])])
    }
    return
  }
  app.setAsDefaultProtocolClient(SHARE_PROTOCOL)
}

export function registerShareProtocol(): void {
  // macOS 的链接由系统通过 open-url 投递，必须在启动早期挂上监听
  if (process.platform === 'darwin') {
    app.on('will-finish-launching', () => {
      app.on('open-url', (event, url) => {
        event.preventDefault()
        handleShareUrl(url)
      })
    })
    return
  }
  registerWindowsProtocol()
}
