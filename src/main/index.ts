import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  shell,
  session,
  webContents
} from 'electron'
import { appendFileSync, existsSync, mkdirSync, promises as fs } from 'fs'
import { dirname, join } from 'path'
import * as mediaCache from './media-cache'
import { sendFeedback } from './feedback'
import * as lyric from './lyric-window'
import * as pet from './pet-window'
import { readLibrary, writeLibrary } from './music/store'
import * as service from './music/service'
import type { Song, TasteProfile } from './music/types'
import { disposeRecommendEngine, initRecommendEngine } from './recommend/engine'
import type { AudioFeaturePayload } from './recommend/types'
import {
  setMediaDispatcher,
  syncShortcuts,
  unregisterShortcuts,
  type MediaCommand
} from './shortcuts'
import { initThumbar, setThumbarPlaying } from './thumbar'
import { createTray, destroyTray, refreshTrayMenu, setTrayPlaying } from './tray'
import { checkUpdate } from './update'
import * as share from './share'
import type { ShareTarget } from '../shared/share'

/**
 * 绿色版（portable）数据跟随 exe：electron-builder 的 portable 目标会把双击的 exe 所在目录
 * 写进 PORTABLE_EXECUTABLE_DIR，把它下面的 data 设为 userData，整包拷到别的机器时
 * 收藏、缓存、反馈配置一起搬走。目录不可写（只读介质、受保护目录）时保持系统默认位置。
 */
function applyPortableUserData(): void {
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR
  if (!portableDir) return
  const dataDir = join(portableDir, 'data')
  try {
    mkdirSync(dataDir, { recursive: true })
    app.setPath('userData', dataDir)
    // webview（B 站 / 抖音 / YouTube）的登录态与本地存储也跟着走
    app.setPath('sessionData', dataDir)
  } catch {
    // 落到默认的 %APPDATA%\bd-music，至少应用还能启动
  }
}

applyPortableUserData()

// 自定义缓存协议必须在 app ready 之前注册
mediaCache.registerMediaScheme()
// bdmusic:// 分享链接的系统注册：macOS 挂 open-url 监听，Windows 写注册表
share.registerShareProtocol()

let mainWindow: BrowserWindow | null = null
/** 窗口内是否有输入框 / textarea / contenteditable 正在编辑（由渲染层回报） */
let editableFocused = false

/** 没有在播放时使用的默认窗口标题 */
const DEFAULT_WINDOW_TITLE = 'BD Music'

interface NowPlayingTitle {
  name?: string
  album?: string
}

interface PlaybackState {
  isPlaying?: boolean
  nowPlaying?: NowPlayingTitle | null
}

/**
 * Windows 任务栏的悬停气泡和缩略图预览标题都直接读窗口标题，
 * 所以播放中显示「专辑 · 歌名」，暂停 / 停止 / 没有歌曲时回到默认标题。
 */
function windowTitleFor(state: PlaybackState): string {
  if (!state.isPlaying) return DEFAULT_WINDOW_TITLE
  const name = state.nowPlaying?.name?.trim()
  if (!name) return DEFAULT_WINDOW_TITLE
  const album = state.nowPlaying?.album?.trim()
  return album ? `${album} · ${name}` : name
}

function applyWindowTitle(title: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.setTitle(title)
}

/** 任务栏缩略图裁剪区（当前歌曲封面），null 表示显示整窗 */
let thumbnailClip: Electron.Rectangle | null = null

/** 把裁剪区重新应用到任务栏缩略图；窗口重新显示、任务栏按钮重建后也要补一次 */
function applyThumbnailClip(): void {
  if (process.platform !== 'win32') return
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.setThumbnailClip(thumbnailClip ?? { x: 0, y: 0, width: 0, height: 0 })
}

/** 渲染层上报的是窗口客户区的 DIP 坐标（Electron 内部再换算物理像素），这里只做校验与取整 */
function normalizeThumbnailClip(value: unknown): Electron.Rectangle | null {
  if (!value || typeof value !== 'object') return null
  const rect = value as Partial<Electron.Rectangle>
  const values = [rect.x, rect.y, rect.width, rect.height]
  if (!values.every((item) => Number.isFinite(item))) return null
  const width = Math.round(rect.width as number)
  const height = Math.round(rect.height as number)
  if (width <= 0 || height <= 0) return null
  return {
    x: Math.max(0, Math.round(rect.x as number)),
    y: Math.max(0, Math.round(rect.y as number)),
    width,
    height
  }
}

/** 把音乐控制命令交给渲染层，与窗口内快捷键执行同一段播放逻辑 */
function sendMediaCommand(command: MediaCommand): void {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return
  mainWindow.webContents.send('media:command', command)
}

/**
 * 系统级热键的出口。热键被注册后会先被系统截走，渲染层的键盘监听收不到这次按键，
 * 所以窗口在前台时也由这里转发；只在上面两种「正在输入」的场景让路。
 */
function dispatchGlobalCommand(command: MediaCommand): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isFocused()) {
    // 输入框、textarea、contenteditable 里正在打字时不打断输入
    if (editableFocused) return
    // 焦点在 <webview> 里（内嵌站点的输入、播放页）时一并让路
    const focused = webContents.getFocusedWebContents()
    if (focused && focused !== mainWindow.webContents) return
  }
  sendMediaCommand(command)
}

function toggleMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (app.isReady()) createWindow()
    return
  }
  // 最小化时点击托盘只做恢复，不隐藏
  if (mainWindow.isMinimized()) {
    mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    return
  }
  if (mainWindow.isVisible()) {
    mainWindow.hide()
    return
  }
  mainWindow.show()
  mainWindow.focus()
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (app.isReady()) createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

/**
 * 分享链接的统一出口：唤出窗口并通知渲染层播放。
 * 冷启动时渲染层还没挂监听，这里只做暂存，等它启动后主动来取。
 */
let pendingShareTarget: ShareTarget | null = null

function deliverShareTarget(target: ShareTarget): void {
  pendingShareTarget = target
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (app.isReady()) createWindow()
  } else if (!mainWindow.webContents.isLoading()) {
    // 冷启动时页面还在加载，交给 ready-to-show 展示，避免闪出空白窗口
    showMainWindow()
  }
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return
  mainWindow.webContents.send('share:available')
}

/** 崩溃日志统一落在 userData/crash.log，方便用户反馈问题时提供 */
function crashLogPath(): string {
  return join(app.getPath('userData'), 'crash.log')
}

function logCrash(scope: string, detail?: unknown): void {
  try {
    const text =
      detail instanceof Error
        ? detail.stack || detail.message
        : typeof detail === 'string'
          ? detail
          : JSON.stringify(detail)
    const path = crashLogPath()
    mkdirSync(dirname(path), { recursive: true })
    appendFileSync(path, `[${new Date().toISOString()}] ${scope} ${text}\n`, 'utf8')
  } catch {
    // 日志写不进去也不能影响主流程
  }
}

let crashNoticeShown = false

/** 主进程级异常只提示一次，避免同一个故障反复弹框 */
function notifyMainCrash(message: string): void {
  if (crashNoticeShown) return
  crashNoticeShown = true
  try {
    void dialog
      .showMessageBox({
        type: 'error',
        title: 'BD Music 遇到异常',
        message,
        detail: `应用会尝试继续运行，详细信息已记录到：\n${crashLogPath()}`
      })
      .catch(() => undefined)
  } catch {
    // 应用还没 ready 时弹不出窗口，日志已经写过
  }
}

// 主进程兜底：未捕获异常 / 未处理的 Promise 拒绝都先落盘，不再让进程静默退出
process.on('uncaughtException', (error) => {
  logCrash('uncaughtException', error)
  notifyMainCrash('主进程出现未捕获异常，部分功能可能不可用。')
})

process.on('unhandledRejection', (reason) => {
  logCrash('unhandledRejection', reason)
})

/**
 * 应用图标：打包后在 resources/icon.png（electron-builder extraResources），
 * 直接跑构建产物时在仓库的 build/icon.png，两处都试一次。
 */
function appIconPath(): string | undefined {
  const candidates = [join(process.resourcesPath, 'icon.png'), join(__dirname, '../../build/icon.png')]
  return candidates.find((path) => existsSync(path))
}

// 自定义背景图：压到合理尺寸后存成 JPEG，避免大图占用内存与存储
const CUSTOM_BG_MAX_WIDTH = 1920

function customBackgroundPath(): string {
  return join(app.getPath('userData'), 'custom-background.jpg')
}

async function readCustomBackground(): Promise<string> {
  try {
    const buffer = await fs.readFile(customBackgroundPath())
    return `data:image/jpeg;base64,${buffer.toString('base64')}`
  } catch {
    return ''
  }
}

async function chooseCustomBackground(): Promise<string> {
  if (!mainWindow) return ''
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择背景图片',
    properties: ['openFile'],
    filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'] }]
  })
  const file = result.filePaths[0]
  if (result.canceled || !file) return ''
  const image = nativeImage.createFromPath(file)
  if (image.isEmpty()) return ''
  const { width } = image.getSize()
  const scaled = width > CUSTOM_BG_MAX_WIDTH ? image.resize({ width: CUSTOM_BG_MAX_WIDTH, quality: 'good' }) : image
  const jpeg = scaled.toJPEG(88)
  await fs.writeFile(customBackgroundPath(), jpeg)
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`
}

async function clearCustomBackground(): Promise<void> {
  await fs.rm(customBackgroundPath(), { force: true })
}

// 内嵌页面缩放：zoomLevel 每 +1 约放大 20%，范围限制在 70% ~ 300% 之间
const ZOOM_MIN_LEVEL = -3
const ZOOM_MAX_LEVEL = 5
const ZOOM_STEP = 0.5

// Chromium 只会把 Ctrl+滚轮 转成 zoom-changed 事件，真正改缩放要应用自己处理
function applyWheelZoom(contents: Electron.WebContents, direction: 'in' | 'out'): void {
  const delta = direction === 'in' ? ZOOM_STEP : -ZOOM_STEP
  const next = Math.min(ZOOM_MAX_LEVEL, Math.max(ZOOM_MIN_LEVEL, contents.getZoomLevel() + delta))
  contents.setZoomLevel(next)
}

function createWindow(): void {
  const isMac = process.platform === 'darwin'
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    frame: isMac,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 16, y: 17 } : undefined,
    backgroundColor: '#0a1230',
    title: 'BD Music',
    icon: appIconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      webSecurity: true,
      autoplayPolicy: 'no-user-gesture-required',
      // 允许渲染层 <webview> 标签嵌入外部网站（B站等）
      webviewTag: true,
      // 让 webview 能访问 window.open 等窗口相关 API
      javascript: true
    }
  })

  // 页面自带的 <title> 会在加载完成时覆盖窗口标题，标题统一由播放状态维护
  mainWindow.on('page-title-updated', (event) => event.preventDefault())

  // 应用内的按键转给桌宠：只在主窗口 / 内嵌 webview 里打字时联动，不挂全局键鼠钩子
  mainWindow.webContents.on('before-input-event', (_event, input) => pet.pushKeyInput(input))

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
    // 任务栏缩略图按钮要等窗口真正出现在任务栏之后再挂
    if (mainWindow) {
      initThumbar(mainWindow, sendMediaCommand)
      applyThumbnailClip()
    }
  })

  // 从托盘隐藏再显示时任务栏按钮会重建，这里补挂一次缩略图按钮并恢复裁剪区
  mainWindow.on('show', () => {
    if (mainWindow) {
      initThumbar(mainWindow, sendMediaCommand)
      applyThumbnailClip()
    }
  })

  // 渲染进程崩溃（白屏）：先自动重载，连续崩溃才打断用户
  let rendererReloads = 0
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    logCrash('render-process-gone', `${details.reason} exitCode=${details.exitCode}`)
    if (details.reason === 'clean-exit') return
    if (!mainWindow || mainWindow.isDestroyed()) return
    rendererReloads += 1
    if (rendererReloads <= 2) {
      mainWindow.reload()
      return
    }
    void dialog
      .showMessageBox(mainWindow, {
        type: 'error',
        title: 'BD Music 界面已崩溃',
        message: '播放界面连续崩溃，已停止自动重载。',
        detail: `崩溃原因：${details.reason}\n日志：${crashLogPath()}`,
        buttons: ['重新加载', '退出'],
        defaultId: 0,
        cancelId: 1
      })
      .then((result) => {
        if (!mainWindow || mainWindow.isDestroyed()) return
        if (result.response === 0) {
          rendererReloads = 0
          mainWindow.reload()
        } else {
          app.quit()
        }
      })
      .catch(() => undefined)
  })

  mainWindow.on('maximize', () => mainWindow?.webContents.send('window:maximized', true))
  mainWindow.on('unmaximize', () => mainWindow?.webContents.send('window:maximized', false))

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  const smokePath = process.env.BD_SMOKE_PATH
  if (smokePath) {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          if (!mainWindow) return
          const theme = process.env.BD_SMOKE_THEME
          if (theme) {
            const applied = await mainWindow.webContents.executeJavaScript(
              `document.documentElement.dataset.theme = ${JSON.stringify(theme)}; String(document.documentElement.dataset.theme) + '|' + getComputedStyle(document.querySelector('.sidebar')).backgroundImage.slice(0, 40)`
            )
            console.log('smoke theme applied:', applied)
          }
          const script = process.env.BD_SMOKE_JS
          if (script) console.log('smoke js result:', await mainWindow.webContents.executeJavaScript(script))
          const wait = Number(process.env.BD_SMOKE_WAIT || 0)
          if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
          // 强制重绘，避免软件渲染下 capturePage 拿到旧帧
          mainWindow.show()
          mainWindow.focus()
          const [width, height] = mainWindow.getSize()
          mainWindow.setSize(width, height + 1)
          mainWindow.setSize(width, height)
          await new Promise((resolve) => setTimeout(resolve, 600))
          const image = await mainWindow.webContents.capturePage()
          await fs.writeFile(smokePath, image.toPNG())

          // 桌面歌词等其他窗口一起截图，便于核对三种样式与主题
          const extras = BrowserWindow.getAllWindows().filter(
            (item) => item !== mainWindow && !item.isDestroyed()
          )
          const demo = process.env.BD_SMOKE_LYRIC_DEMO
          if (extras.length && demo) {
            for (const extra of extras) extra.webContents.send('lyric:payload', JSON.parse(demo))
            await new Promise((resolve) => setTimeout(resolve, 400))
          }
          for (const [index, extra] of extras.entries()) {
            const shot = await extra.webContents.capturePage()
            const suffix = extras.length > 1 ? `-${index + 1}` : ''
            await fs.writeFile(smokePath.replace(/\.png$/i, `${suffix}-lyric.png`), shot.toPNG())
          }
        } catch (err) {
          console.error('smoke capture failed', err)
        } finally {
          app.quit()
        }
      }, 7000)
    })
  }

  mainWindow.on('closed', () => {
    mainWindow = null
    // 新窗口的渲染层会重新上报裁剪区，旧值不能留着
    thumbnailClip = null
    // 主窗口关掉后歌词浮窗不能单独留着，否则会变成关不掉的孤儿窗口
    lyric.destroyLyricWindow()
    // 桌宠同理：主程序退出时一起关掉
    pet.destroyPetWindow()
  })

  // 内嵌站点（B 站 / YouTube）加固：不给站点 Node 能力，preload 只允许我们自己的
  // 「网页出声 → 暂停音乐」探针（渲染层传入的 preload 一律丢弃）
  mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    webPreferences.preload = join(__dirname, '../preload/webview-media.js')
    webPreferences.nodeIntegration = false
    webPreferences.contextIsolation = true
    webPreferences.webSecurity = true
    webPreferences.allowRunningInsecureContent = false
    if (!/^https?:\/\//i.test(params.src)) event.preventDefault()
  })

  // 内嵌视频站：站内链接（target=_blank / window.open）留在 webview 内跳转，站外才交给系统浏览器
  mainWindow.webContents.on('did-attach-webview', (_event, contents) => {
    const siteHosts = embedHostsForSession(contents.session)
    contents.setWindowOpenHandler(({ url }) => {
      if (isEmbedHost(siteHosts, url)) {
        void contents.loadURL(url).catch(() => {
          void shell.openExternal(url)
        })
        return { action: 'deny' }
      }
      if (/^https?:\/\//i.test(url)) {
        void shell.openExternal(url)
      }
      return { action: 'deny' }
    })
    contents.on('will-navigate', (event, url) => {
      // webview 里的 https 站内 / 站外跳转照走在应用内；非 http(s) 协议交给系统处理
      if (!/^https?:\/\//i.test(url)) {
        event.preventDefault()
        void shell.openExternal(url)
      }
    })
    contents.on('enter-html-full-screen', () => mainWindow?.setFullScreen(true))
    contents.on('leave-html-full-screen', () => mainWindow?.setFullScreen(false))

    // 内嵌站点里的按键同样喂给桌宠（B 站搜索框、YouTube 搜索等）
    contents.on('before-input-event', (_event, input) => pet.pushKeyInput(input))

    // Ctrl/Cmd + 滚轮缩放内嵌页面，行为对齐浏览器
    contents.on('zoom-changed', (_zoomEvent, zoomDirection) => {
      applyWheelZoom(contents, zoomDirection)
    })

    // Ctrl/Cmd + 0 还原到 100%
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      if (!input.control && !input.meta) return
      if (input.key !== '0') return
      event.preventDefault()
      contents.setZoomLevel(0)
    })
  })
}

function registerIpc(): void {
  ipcMain.handle('music:home', (_event, profile: TasteProfile | null, batch?: number) =>
    service.getHome(profile, batch ?? 0)
  )
  ipcMain.handle('music:search', (_event, keyword: string) => service.searchAll(keyword))
  ipcMain.handle('music:search-songs', (_event, keyword: string, offset: number, limit: number) =>
    service.searchSongsPage(keyword, offset, limit)
  )
  ipcMain.handle('music:search-artists', (_event, keyword: string, offset: number, limit: number) =>
    service.searchArtistsPage(keyword, offset, limit)
  )
  ipcMain.handle('music:search-albums', (_event, keyword: string, offset: number, limit: number) =>
    service.searchAlbumsPage(keyword, offset, limit)
  )
  ipcMain.handle('music:search-playlists', (_event, keyword: string, offset: number, limit: number) =>
    service.searchPlaylistsPage(keyword, offset, limit)
  )
  ipcMain.handle('music:recommend', (_event, profile: TasteProfile | null, page: number) =>
    service.getRecommend(profile, page, 30)
  )
  ipcMain.handle('music:radio', (_event, profile: TasteProfile | null) => service.getRadio(profile))
  ipcMain.handle('music:daily', (_event, profile: TasteProfile | null, batch?: number) =>
    service.getDaily(profile, batch ?? 0)
  )
  ipcMain.handle('music:resolve', (_event, song: Song, options?: { warmCache?: boolean }) =>
    service.resolvePlay(song, options)
  )
  ipcMain.handle('music:sources', (_event, song: Song, force?: boolean) =>
    service.checkSources(song, Boolean(force))
  )
  ipcMain.handle('music:lyric', (_event, song: Song) => service.getLyricForSong(song))
  ipcMain.handle('music:artist', (_event, id: string) => service.getArtistPage(id))
  ipcMain.handle(
    'music:artist-songs',
    (_event, id: string, offset: number, limit: number) => service.getArtistSongsPage(id, offset, limit)
  )
  ipcMain.handle('music:album', (_event, id: string) => service.getAlbumPage(id))
  ipcMain.handle('music:playlist', (_event, id: string) => service.getPlaylistPage(id))
  // 分享链接 / 分享码按 id 取单曲详情，来源只作为解码结果透传
  ipcMain.handle('music:song', (_event, id: string) => service.getSongById(id))

  ipcMain.handle('library:get', () => readLibrary())
  ipcMain.handle('library:save', (_event, data: unknown) => writeLibrary(data))

  // 个性化推荐：行为事件只上报不阻塞，音频特征由渲染层解码计算后回传
  ipcMain.on('recommend:events', (_event, events: unknown) => service.recordUserEvents(events))
  ipcMain.handle('recommend:audio-features', (_event, payload: AudioFeaturePayload | null) =>
    service.recordAudioFeatures(payload)
  )
  ipcMain.handle('recommend:audio-source', (_event, song: Song) => service.audioFeatureSample(song))
  ipcMain.handle('recommend:backlog', (_event, limit: number) => service.pendingFeatureSongs(limit))
  ipcMain.handle('recommend:stats', () => service.statsOfRecommend())
  ipcMain.handle('recommend:reset', () => service.resetRecommend())
  ipcMain.handle('recommend:clear-dislikes', () => service.clearRecommendDislikes())

  ipcMain.handle('background:get', () => readCustomBackground())
  ipcMain.handle('background:choose', () => chooseCustomBackground())
  ipcMain.handle('background:clear', () => clearCustomBackground())

  ipcMain.handle('cache:info', () => mediaCache.getCacheInfo())
  ipcMain.handle('cache:choose-dir', () => mediaCache.pickCacheDir(mainWindow))
  ipcMain.handle('cache:set-limit', (_event, bytes: number) => mediaCache.setCacheMaxBytes(bytes))
  ipcMain.handle('cache:clear', () => mediaCache.clearCache())
  ipcMain.handle('cache:open-dir', async () => {
    const info = await mediaCache.getCacheInfo()
    return shell.openPath(info.dir)
  })

  ipcMain.handle('window:minimize', () => mainWindow?.minimize())
  ipcMain.handle('window:toggle-maximize', () => {
    if (!mainWindow) return false
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
    return mainWindow.isMaximized()
  })
  ipcMain.handle('window:close', () => mainWindow?.close())
  ipcMain.handle('window:is-maximized', () => mainWindow?.isMaximized() ?? false)

  ipcMain.handle('shortcuts:sync', (_event, map: Partial<Record<string, string>>) =>
    syncShortcuts(map || {})
  )
  // 输入焦点：热键触发时据此判断是否该让路
  ipcMain.on('input:focus', (_event, value: boolean) => {
    editableFocused = Boolean(value)
  })
  // 渲染层播放状态变化：刷新托盘菜单文案与任务栏缩略图按钮，并同步窗口标题
  ipcMain.on('playback:state', (_event, state: PlaybackState) => {
    const isPlaying = Boolean(state?.isPlaying)
    setTrayPlaying(isPlaying)
    // 任务栏缩略图按钮的图标跟着播放状态换（播放中显示暂停图标）
    setThumbarPlaying(isPlaying)
    // 悬停气泡与缩略图预览共用窗口标题
    applyWindowTitle(windowTitleFor({ isPlaying, nowPlaying: state?.nowPlaying }))
    // 桌宠跟着播放状态摇摆，暂停就回到待机
    pet.setPetPlayback(isPlaying)
  })
  // 任务栏缩略图裁剪：渲染层按封面元素的窗口内坐标上报，null 表示恢复整窗缩略图
  ipcMain.on('window:thumbnail-clip', (_event, rect: unknown) => {
    thumbnailClip = normalizeThumbnailClip(rect)
    applyThumbnailClip()
  })

  // 桌面歌词：开关、样式、字号、主题都由主进程保存，歌词内容由主窗口渲染层推进来
  ipcMain.handle('lyric:get-state', () => lyric.getLyricState())
  ipcMain.handle('lyric:set-visible', (_event, value: boolean) => lyric.setLyricVisible(Boolean(value)))
  ipcMain.handle('lyric:set-locked', (_event, value: boolean) => lyric.setLyricLocked(Boolean(value)))
  ipcMain.handle('lyric:set-style', (_event, style: string) => lyric.setLyricStyle(style))
  ipcMain.handle('lyric:set-font-size', (_event, size: number) => lyric.setLyricFontSize(size))
  ipcMain.handle('lyric:set-theme', (_event, theme: string) => lyric.setLyricTheme(theme))
  ipcMain.handle('lyric:set-color', (_event, color: string) => lyric.setLyricColor(color))
  ipcMain.on('lyric:push', (_event, payload: lyric.LyricWindowPayload | null) => lyric.pushLyric(payload))
  // 歌词窗口就地控制：拖动、右键菜单
  ipcMain.on('lyric:move', (_event, x: number, y: number) => lyric.moveLyricWindow(Number(x), Number(y)))
  ipcMain.handle('lyric:menu-open', (_event, anchor?: { x: number; y: number }) => lyric.openLyricMenu(anchor))
  ipcMain.on('lyric:menu-fit', (_event, width: number, height: number) =>
    lyric.fitLyricMenu(Number(width), Number(height))
  )
  ipcMain.on('lyric:menu-close', () => lyric.closeLyricMenu())

  // 桌面宠物：开关与釉色由主进程保存，位置拖动由渲染层逐帧上报
  ipcMain.handle('pet:get-state', () => pet.getPetState())
  ipcMain.handle('pet:set-enabled', (_event, value: boolean) => pet.setPetEnabled(Boolean(value)))
  ipcMain.on('pet:move', (_event, x: number, y: number) => pet.movePetWindow(Number(x), Number(y)))
  ipcMain.on('pet:hit-area', (_event, interactive: boolean) => pet.setPetHitArea(Boolean(interactive)))
  ipcMain.on('pet:cycle-glaze', () => pet.cyclePetGlaze())
  // 输入法组字时 before-input-event 收不到 keyDown，由渲染层把字符补过来
  ipcMain.on('pet:key', (_event, label: unknown) => pet.pushKeyInput({ type: 'keyDown', key: String(label ?? '') }))
  ipcMain.handle('pet:set-size', (_event, size: unknown) => pet.setPetSize(size as pet.PetSize))
  ipcMain.handle('pet:set-sound', (_event, value: boolean) => pet.setPetSound(Boolean(value)))

  ipcMain.handle('app:open-external', (_event, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) return shell.openExternal(url)
    return undefined
  })
  // 分享链接（bdmusic://）交给渲染层：取走即清空，避免重复播放
  ipcMain.handle('share:take', () => {
    const target = pendingShareTarget
    pendingShareTarget = null
    return target
  })
  ipcMain.handle('clipboard:write', (_event, text: string) => {
    if (typeof text === 'string' && text) clipboard.writeText(text)
  })
  ipcMain.handle('app:version', () => app.getVersion())
  ipcMain.handle('update:check', () => checkUpdate())

  ipcMain.handle('feedback:send', (_event, content: string) => sendFeedback(content))
}

// 内嵌视频站使用的独立会话分区（登录态 / Cookie 各自隔离，且不和音乐接口共用）
const EMBED_PARTITIONS = ['persist:bilibili', 'persist:douyin', 'persist:youtube']
// 各站点的“站内域名”：命中这些域名（含子域）的链接留在应用内跳转，其余算站外
const EMBED_SITE_HOSTS: Record<string, string[]> = {
  'persist:bilibili': ['bilibili.com', 'bilibili.tv', 'b23.tv', 'hdslb.com'],
  // 抖音除主站外还有视频 CDN（douyinvod 等）与图片/静态资源域，站内跳转一并放行
  'persist:douyin': [
    'douyin.com',
    'iesdouyin.com',
    'douyinvod.com',
    'douyinpic.com',
    'douyinstatic.com',
    'douyincdn.com',
    'snssdk.com'
  ],
  'persist:youtube': ['youtube.com', 'youtu.be', 'youtube-nocookie.com']
}
// 只放行播放需要的权限：全屏、指针锁定、写剪贴板；摄像头 / 麦克风 / 定位等一律拒绝
const EMBED_ALLOWED_PERMISSIONS = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write'])

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}

// 判断 url 是否属于给定域名列表（含子域）
function isEmbedHost(hosts: string[], url: string): boolean {
  const host = hostnameOf(url)
  if (!host) return false
  return hosts.some((item) => host === item || host.endsWith(`.${item}`))
}

// 根据 webview 所属会话分区返回该站点的站内域名列表（比按当前地址猜测可靠）
function embedHostsForSession(guestSession: Electron.Session): string[] {
  for (const partition of EMBED_PARTITIONS) {
    if (session.fromPartition(partition) === guestSession) return EMBED_SITE_HOSTS[partition] ?? []
  }
  return []
}

function desktopUserAgent(userAgent: string): string {
  // 去掉 Electron / 应用名标识，站点会按普通 Chrome 处理（否则部分站点判为不支持的内嵌浏览器）
  return userAgent
    .replace(/\sElectron\/[\d.]+/g, '')
    .replace(/\sbd-music\/[\d.]+/gi, '')
    .trim()
}

function configureEmbedPartitions(): void {
  for (const partition of EMBED_PARTITIONS) {
    const embedSession = session.fromPartition(partition)
    embedSession.setUserAgent(desktopUserAgent(embedSession.getUserAgent()))
    embedSession.setPermissionRequestHandler((_contents, permission, callback) => {
      callback(EMBED_ALLOWED_PERMISSIONS.has(permission))
    })
    embedSession.setPermissionCheckHandler((_contents, permission) =>
      EMBED_ALLOWED_PERMISSIONS.has(permission)
    )
  }
}

function hardenSession(): void {
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders }
    if (/music\.126\.net|music\.163\.com/.test(details.url)) {
      headers.Referer = 'https://music.163.com/'
    }
    if (!headers['User-Agent']) {
      headers['User-Agent'] =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
    }
    callback({ requestHeaders: headers })
  })
}

// 单实例锁：两个进程同时写 library.json 会互相覆盖收藏和歌单
const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  // 已有实例在运行：直接退出，把窗口控制权交给已有实例
  app.quit()
} else {
  // 第二个实例被拉起时，先从参数里取分享链接（bdmusic://），再唤起并聚焦已有窗口
  app.on('second-instance', (_event, argv) => {
    const link = share.extractShareLink(argv)
    if (link) share.handleShareUrl(link)
    if (!mainWindow || mainWindow.isDestroyed()) {
      if (app.isReady()) createWindow()
      return
    }
    if (mainWindow.isMinimized()) mainWindow.restore()
    if (!mainWindow.isVisible()) mainWindow.show()
    mainWindow.focus()
  })

  // GPU / 渲染 / 工具进程退出都记一笔，便于定位白屏和环境问题
  app.on('child-process-gone', (_event, details) => {
    logCrash('child-process-gone', `${details.type} ${details.reason} exitCode=${details.exitCode}`)
  })

  app.whenReady().then(() => {
    // macOS 保留系统菜单（Cmd+Q / 复制粘贴等），Windows 隐藏菜单栏
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
    app.setAppUserModelId('com.bdmusic.desktop')
    hardenSession()
    configureEmbedPartitions()
    mediaCache.registerMediaProtocol()
    void mediaCache.ensureCacheReady()
    // 推荐引擎启动即读入特征库 / 共现 / 画像 / 配置，后续只操作内存
    void initRecommendEngine()
    registerIpc()
    setMediaDispatcher(dispatchGlobalCommand)
    // 托盘勾选状态、设置页开关都跟着歌词窗口状态走
    lyric.onLyricStateChange(() => {
      refreshTrayMenu()
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send('lyric:state', lyric.getLyricState())
      }
    })
    // 桌宠开关（设置页 / 托盘 / 右键换色）变化时刷新托盘勾选并通知设置页
    pet.onPetStateChange(() => {
      refreshTrayMenu()
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send('pet:state', pet.getPetState())
      }
    })
    createWindow()
    // 分享链接统一入口：窗口就绪后接管，再把冷启动参数里的链接补投一次
    share.setShareTargetHandler(deliverShareTarget)
    const startupShareLink = share.extractShareLink(process.argv)
    if (startupShareLink) share.handleShareUrl(startupShareLink)
    createTray({
      iconPath: appIconPath(),
      onCommand: sendMediaCommand,
      onToggleWindow: toggleMainWindow,
      onShowWindow: showMainWindow,
      isLyricVisible: () => lyric.getLyricState().visible,
      isLyricLocked: () => lyric.getLyricState().locked,
      onToggleLyric: () => lyric.setLyricVisible(!lyric.getLyricState().visible),
      onToggleLyricLock: () => lyric.setLyricLocked(!lyric.getLyricState().locked),
      isPetEnabled: () => pet.getPetState().enabled,
      onTogglePet: () => pet.setPetEnabled(!pet.getPetState().enabled)
    })
    // 上次退出时歌词是开着的话，这次启动直接恢复
    lyric.initLyricWindow()
    // 桌宠默认关闭，只有上次开着才恢复
    pet.initPetWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// 退出前释放系统级热键、托盘图标与歌词浮窗，避免残留占用和幽灵窗口
app.on('will-quit', () => {
  // 恢复默认标题，退出后不在任务栏残留歌曲信息
  applyWindowTitle(DEFAULT_WINDOW_TITLE)
  unregisterShortcuts()
  destroyTray()
  lyric.destroyLyricWindow()
  pet.destroyPetWindow()
})

// 退出前把推荐模块的内存状态（画像 / 共现 / 配置 / 行为日志）刷回文件
let recommendFlushed = false
app.on('before-quit', (event) => {
  if (recommendFlushed) return
  recommendFlushed = true
  event.preventDefault()
  // 兜底 2 秒：磁盘异常也不能卡住退出
  void Promise.race([disposeRecommendEngine(), new Promise<void>((resolve) => setTimeout(resolve, 2000))]).finally(
    () => app.quit()
  )
})
