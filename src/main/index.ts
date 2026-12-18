import { app, BrowserWindow, ipcMain, Menu, shell, session } from 'electron'
import { existsSync, promises as fs } from 'fs'
import { join } from 'path'
import { readLibrary, writeLibrary } from './music/store'
import * as service from './music/service'
import type { Song, TasteProfile } from './music/types'

let mainWindow: BrowserWindow | null = null

function appIconPath(): string | undefined {
  const path = app.isPackaged
    ? join(process.resourcesPath, 'icon.png')
    : join(__dirname, '../../build/icon.png')
  return existsSync(path) ? path : undefined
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

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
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
  })

  // 内嵌站点（B 站 / YouTube）加固：不给站点 preload / Node 能力
  mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload
    webPreferences.nodeIntegration = false
    webPreferences.contextIsolation = true
    webPreferences.webSecurity = true
    webPreferences.allowRunningInsecureContent = false
    if (!/^https?:\/\//i.test(params.src)) event.preventDefault()
  })

  // webview 新开窗口一律交给系统浏览器；站内视频全屏时同步窗口全屏
  mainWindow.webContents.on('did-attach-webview', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) {
        void shell.openExternal(url)
      }
      return { action: 'deny' }
    })
    contents.on('will-navigate', (event, url) => {
      // webview 里的 https 内部跳转允许
      if (!/^https?:\/\//i.test(url)) {
        event.preventDefault()
        void shell.openExternal(url)
      }
    })
    contents.on('enter-html-full-screen', () => mainWindow?.setFullScreen(true))
    contents.on('leave-html-full-screen', () => mainWindow?.setFullScreen(false))
  })
}

function registerIpc(): void {
  ipcMain.handle('music:home', (_event, profile: TasteProfile | null) => service.getHome(profile))
  ipcMain.handle('music:search', (_event, keyword: string) => service.searchAll(keyword))
  ipcMain.handle('music:recommend', (_event, profile: TasteProfile | null, page: number) =>
    service.getRecommend(profile, page, 30)
  )
  ipcMain.handle('music:radio', (_event, profile: TasteProfile | null) => service.getRadio(profile))
  ipcMain.handle('music:daily', (_event, profile: TasteProfile | null) => service.getDaily(profile))
  ipcMain.handle('music:resolve', (_event, song: Song) => service.resolvePlay(song))
  ipcMain.handle('music:lyric', (_event, song: Song) => service.getLyricForSong(song))
  ipcMain.handle('music:artist', (_event, id: string) => service.getArtistPage(id))
  ipcMain.handle('music:album', (_event, id: string) => service.getAlbumPage(id))
  ipcMain.handle('music:playlist', (_event, id: string) => service.getPlaylistPage(id))

  ipcMain.handle('library:get', () => readLibrary())
  ipcMain.handle('library:save', (_event, data: unknown) => writeLibrary(data))

  ipcMain.handle('window:minimize', () => mainWindow?.minimize())
  ipcMain.handle('window:toggle-maximize', () => {
    if (!mainWindow) return false
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
    return mainWindow.isMaximized()
  })
  ipcMain.handle('window:close', () => mainWindow?.close())
  ipcMain.handle('window:is-maximized', () => mainWindow?.isMaximized() ?? false)

  ipcMain.handle('app:open-external', (_event, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) return shell.openExternal(url)
    return undefined
  })
  ipcMain.handle('app:version', () => app.getVersion())
}

// 内嵌视频站使用的独立会话分区（登录态 / Cookie 各自隔离，且不和音乐接口共用）
const EMBED_PARTITIONS = ['persist:bilibili', 'persist:youtube']
// 只放行播放需要的权限：全屏、指针锁定、写剪贴板；摄像头 / 麦克风 / 定位等一律拒绝
const EMBED_ALLOWED_PERMISSIONS = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write'])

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

app.whenReady().then(() => {
  // macOS 保留系统菜单（Cmd+Q / 复制粘贴等），Windows 隐藏菜单栏
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
  app.setAppUserModelId('com.bdmusic.desktop')
  hardenSession()
  configureEmbedPartitions()
  registerIpc()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
