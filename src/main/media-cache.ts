import { app, BrowserWindow, dialog, protocol } from 'electron'
import { createHash } from 'crypto'
import { createReadStream, createWriteStream, promises as fs } from 'fs'
import { join, resolve, sep } from 'path'
import { Readable, Transform } from 'stream'
import { pipeline } from 'stream/promises'
import type { CacheInfo, CacheKind, CacheKindStat } from './music/types'

/**
 * 本地媒体缓存：音频、封面、歌词统一落到磁盘，由主进程读写。
 * 通过自定义协议 bdmusic:// 把本地文件交给渲染层，避免 file:// 在 http 上下文被拦截。
 */

const SCHEME = 'bdmusic'
const KINDS: CacheKind[] = ['audio', 'cover', 'lyric']
const SETTINGS_FILE = 'media-cache.json'
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024 * 1024
const MIN_MAX_BYTES = 128 * 1024 * 1024
const MAX_MAX_BYTES = 32 * 1024 * 1024 * 1024
const MAX_AUDIO_BYTES = 48 * 1024 * 1024
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_LYRIC_BYTES = 2 * 1024 * 1024
const EVICT_TARGET_RATIO = 0.9
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

interface CacheEntry {
  id: string
  kind: CacheKind
  path: string
  size: number
  usedAt: number
}

interface CacheSettings {
  dir?: string
  maxBytes?: number
}

const entries = new Map<string, CacheEntry>()
const coverPending = new Map<string, Promise<CacheEntry | null>>()
const audioWarming = new Map<string, Promise<void>>()

/** 音频下载和封面下载各用一条并发队列，避免封面把音频缓存挤在后面 */
interface DownloadLane {
  limit: number
  active: number
  waiting: Array<() => void>
}

const audioLane: DownloadLane = { limit: 2, active: 0, waiting: [] }
const imageLane: DownloadLane = { limit: 4, active: 0, waiting: [] }

let cacheDir = ''
let maxBytes = DEFAULT_MAX_BYTES
/** 切换缓存目录后仍可继续读取的旧目录 */
let retiredDirs: string[] = []
let readyPromise: Promise<void> | null = null
let enforceTimer: NodeJS.Timeout | null = null

function defaultCacheDir(): string {
  return join(app.getPath('userData'), 'media-cache')
}

function hashKey(key: string): string {
  return createHash('sha1').update(key).digest('hex')
}

function entryId(kind: CacheKind, key: string): string {
  return `${kind}:${hashKey(key)}`
}

function settingsPath(): string {
  return join(app.getPath('userData'), SETTINGS_FILE)
}

function kindDir(kind: CacheKind): string {
  return join(cacheDir, kind)
}

function mediaUrl(entry: CacheEntry): string {
  return `${SCHEME}://media/${entry.kind}/${encodeURIComponent(entry.path.slice(kindDir(entry.kind).length + 1))}`
}

function clampMaxBytes(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_MAX_BYTES
  return Math.max(MIN_MAX_BYTES, Math.min(MAX_MAX_BYTES, Math.round(value)))
}

async function readSettings(): Promise<CacheSettings> {
  try {
    const raw = await fs.readFile(settingsPath(), 'utf8')
    const parsed = JSON.parse(raw) as CacheSettings
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

async function writeSettings(): Promise<void> {
  const payload: CacheSettings = { dir: cacheDir, maxBytes }
  try {
    await fs.mkdir(app.getPath('userData'), { recursive: true })
    await fs.writeFile(settingsPath(), JSON.stringify(payload), 'utf8')
  } catch {
    /* 设置写入失败不影响本次会话 */
  }
}

async function ensureDirs(): Promise<void> {
  await Promise.all(KINDS.map((kind) => fs.mkdir(kindDir(kind), { recursive: true })))
}

async function scanKind(kind: CacheKind): Promise<void> {
  let names: string[] = []
  try {
    names = await fs.readdir(kindDir(kind))
  } catch {
    return
  }
  await Promise.all(
    names.map(async (name) => {
      if (name.endsWith('.tmp')) {
        void fs.unlink(join(kindDir(kind), name)).catch(() => undefined)
        return
      }
      const full = join(kindDir(kind), name)
      try {
        const stat = await fs.stat(full)
        if (!stat.isFile() || !stat.size) return
        const id = `${kind}:${name.replace(/\.[^.]+$/, '')}`
        entries.set(id, { id, kind, path: full, size: stat.size, usedAt: stat.mtimeMs })
      } catch {
        /* 单个文件统计失败忽略 */
      }
    })
  )
}

async function scan(): Promise<void> {
  entries.clear()
  await Promise.all(KINDS.map((kind) => scanKind(kind)))
}

async function init(): Promise<void> {
  const settings = await readSettings()
  cacheDir = settings.dir && settings.dir.trim() ? resolve(settings.dir) : defaultCacheDir()
  maxBytes = clampMaxBytes(settings.maxBytes || DEFAULT_MAX_BYTES)
  await ensureDirs()
  await scan()
  if (usedBytes() > maxBytes) scheduleEnforce()
}

export function ensureCacheReady(): Promise<void> {
  if (!readyPromise) readyPromise = init().catch(() => undefined)
  return readyPromise
}

function usedBytes(): number {
  let total = 0
  for (const entry of entries.values()) total += entry.size
  return total
}

function scheduleEnforce(protectId?: string): void {
  if (enforceTimer) clearTimeout(enforceTimer)
  enforceTimer = setTimeout(() => {
    enforceTimer = null
    void enforceLimit(protectId)
  }, 1200)
}

function touch(entry: CacheEntry): void {
  entry.usedAt = Date.now()
  const now = new Date()
  void fs.utimes(entry.path, now, now).catch(() => undefined)
}

async function enforceLimit(protectId?: string): Promise<void> {
  let used = usedBytes()
  if (used <= maxBytes) return
  const target = Math.floor(maxBytes * EVICT_TARGET_RATIO)
  const ordered = [...entries.values()].sort((a, b) => a.usedAt - b.usedAt)
  for (const entry of ordered) {
    if (used <= target) break
    if (entry.id === protectId) continue
    try {
      await fs.unlink(entry.path)
      entries.delete(entry.id)
      used -= entry.size
    } catch {
      /* 正在被播放的文件在 Windows 上可能无法删除，留到下次清理 */
    }
  }
}

function extensionFor(kind: CacheKind, contentType: string, sourceUrl: string): string {
  const type = contentType.toLowerCase()
  if (kind === 'lyric') return 'json'
  if (kind === 'audio') {
    if (type.includes('mpeg') || type.includes('mp3')) return 'mp3'
    if (type.includes('aac')) return 'aac'
    if (type.includes('flac')) return 'flac'
    if (type.includes('wav')) return 'wav'
    if (type.includes('mp4') || type.includes('m4a')) return 'm4a'
    if (type.includes('ogg') || type.includes('opus')) return 'ogg'
    return 'mp3'
  }
  if (type.includes('png')) return 'png'
  if (type.includes('webp')) return 'webp'
  if (type.includes('gif')) return 'gif'
  if (type.includes('bmp')) return 'bmp'
  if (type.includes('avif')) return 'avif'
  if (type.includes('jpeg') || type.includes('jpg')) return 'jpg'
  const matched = /\.(png|webp|gif|bmp|avif|jpe?g)(?:[?#]|$)/i.exec(sourceUrl)
  return matched ? matched[1].replace('jpeg', 'jpg').toLowerCase() : 'jpg'
}

function contentTypeFor(path: string): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  switch (ext) {
    case 'mp3':
      return 'audio/mpeg'
    case 'm4a':
      return 'audio/mp4'
    case 'aac':
      return 'audio/aac'
    case 'flac':
      return 'audio/flac'
    case 'wav':
      return 'audio/wav'
    case 'ogg':
      return 'audio/ogg'
    case 'png':
      return 'image/png'
    case 'webp':
      return 'image/webp'
    case 'gif':
      return 'image/gif'
    case 'bmp':
      return 'image/bmp'
    case 'avif':
      return 'image/avif'
    case 'json':
      return 'application/json; charset=utf-8'
    default:
      return 'image/jpeg'
  }
}

function requestHeaders(url: string): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': UA,
    Accept: '*/*',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
  }
  try {
    const host = new URL(url).hostname
    if (/music\.163\.com|music\.126\.net|126\.net$/.test(host)) {
      headers.Referer = 'https://music.163.com/'
    } else if (/vkeys\.cn$/.test(host)) {
      headers.Referer = 'https://api.vkeys.cn/'
    }
  } catch {
    /* URL 解析失败时不带 Referer */
  }
  return headers
}

async function fetchBinary(
  url: string,
  options: { timeout: number; minBytes: number; maxBytes: number }
): Promise<{ data: Buffer; type: string } | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeout)
  try {
    const res = await fetch(url, {
      headers: requestHeaders(url),
      redirect: 'follow',
      signal: controller.signal
    })
    if (!res.ok) return null
    const type = (res.headers.get('content-type') || '').toLowerCase()
    if (type.includes('text/html') || type.includes('application/json')) return null
    const declared = Number(res.headers.get('content-length') || 0)
    if (declared > options.maxBytes) return null
    const data = Buffer.from(await res.arrayBuffer())
    if (data.length < options.minBytes || data.length > options.maxBytes) return null
    return { data, type }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 音频流式写盘：边下边写临时文件，峰值内存只有一个数据块（约 64KB），
 * 下载完成后原子重命名进缓存目录。超过上限立即中止，不会先把整首读进内存。
 */
async function cacheStreamToDisk(
  kind: CacheKind,
  key: string,
  url: string,
  options: { timeout: number; minBytes: number; maxBytes: number }
): Promise<CacheEntry | null> {
  await ensureCacheReady()
  await fs.mkdir(kindDir(kind), { recursive: true })
  const hash = hashKey(key)
  const tempPath = join(kindDir(kind), `${hash}.${process.pid}-${Date.now()}.tmp`)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeout)
  let written = 0
  try {
    const res = await fetch(url, {
      headers: requestHeaders(url),
      redirect: 'follow',
      signal: controller.signal
    })
    if (!res.ok || !res.body) return null
    const type = (res.headers.get('content-type') || '').toLowerCase()
    if (type.includes('text/html') || type.includes('application/json')) {
      await res.body.cancel().catch(() => undefined)
      return null
    }
    const declared = Number(res.headers.get('content-length') || 0)
    if (declared > options.maxBytes) {
      await res.body.cancel().catch(() => undefined)
      return null
    }

    const counter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        written += chunk.length
        if (written > options.maxBytes) {
          callback(new Error('缓存文件超过大小上限'))
          return
        }
        callback(null, chunk)
      }
    })
    await pipeline(
      Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]),
      counter,
      createWriteStream(tempPath)
    )
    if (written < options.minBytes) {
      void fs.unlink(tempPath).catch(() => undefined)
      return null
    }

    const ext = extensionFor(kind, type, url)
    const finalPath = join(kindDir(kind), `${hash}.${ext}`)
    await fs.rename(tempPath, finalPath)
    const id = `${kind}:${hash}`
    const entry: CacheEntry = { id, kind, path: finalPath, size: written, usedAt: Date.now() }
    entries.set(id, entry)
    scheduleEnforce(id)
    return entry
  } catch {
    void fs.unlink(tempPath).catch(() => undefined)
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function withDownloadSlot<T>(lane: DownloadLane, task: () => Promise<T>): Promise<T> {
  if (lane.active >= lane.limit) {
    await new Promise<void>((resolveSlot) => lane.waiting.push(resolveSlot))
  }
  lane.active += 1
  try {
    return await task()
  } finally {
    lane.active -= 1
    lane.waiting.shift()?.()
  }
}

async function cacheGet(kind: CacheKind, key: string): Promise<CacheEntry | null> {
  await ensureCacheReady()
  const id = entryId(kind, key)
  const entry = entries.get(id)
  if (!entry) return null
  try {
    const stat = await fs.stat(entry.path)
    if (!stat.size) {
      entries.delete(id)
      return null
    }
    entry.size = stat.size
  } catch {
    entries.delete(id)
    return null
  }
  touch(entry)
  return entry
}

async function cachePut(kind: CacheKind, key: string, data: Buffer, ext: string): Promise<CacheEntry | null> {
  await ensureCacheReady()
  await fs.mkdir(kindDir(kind), { recursive: true })
  const hash = hashKey(key)
  const finalPath = join(kindDir(kind), `${hash}.${ext}`)
  const tempPath = join(kindDir(kind), `${hash}.${process.pid}-${Date.now()}.tmp`)
  try {
    await fs.writeFile(tempPath, data)
    await fs.rename(tempPath, finalPath)
  } catch {
    void fs.unlink(tempPath).catch(() => undefined)
    return null
  }
  const id = `${kind}:${hash}`
  const entry: CacheEntry = { id, kind, path: finalPath, size: data.length, usedAt: Date.now() }
  entries.set(id, entry)
  scheduleEnforce(id)
  return entry
}

/** 只查缓存、不触发下载：补算历史特征时用，避免为了分析而大量后台下载 */
export function peekCachedAudioUrl(remoteUrl: string): Promise<string | null> {
  return getCachedAudioUrl(remoteUrl)
}

/** 音频是否已缓存，返回可直接播放的本地地址 */
export async function getCachedAudioUrl(remoteUrl: string): Promise<string | null> {
  const entry = await cacheGet('audio', remoteUrl)
  return entry ? mediaUrl(entry) : null
}

/** 后台把音频流式下载到本地，供下次播放直接命中缓存 */
export function warmAudioCache(remoteUrl: string): void {
  if (!/^https?:\/\//i.test(remoteUrl)) return
  if (audioWarming.has(remoteUrl)) return
  const task = (async () => {
    const cached = await cacheGet('audio', remoteUrl)
    if (cached) return
    await withDownloadSlot(audioLane, () =>
      cacheStreamToDisk('audio', remoteUrl, remoteUrl, {
        timeout: 45000,
        minBytes: 24000,
        maxBytes: MAX_AUDIO_BYTES
      })
    )
  })()
    .catch(() => undefined)
    .finally(() => audioWarming.delete(remoteUrl))
  audioWarming.set(remoteUrl, task)
}

/**
 * 推荐模块做音频特征分析前，确保音频已经在本地缓存里，返回可直接 fetch 的本地地址。
 * 已缓存时立即返回；未缓存时等下载完成（带超时），失败返回 null。
 */
export async function ensureCachedAudioUrl(remoteUrl: string, timeoutMs = 15_000): Promise<string | null> {
  if (!/^https?:\/\//i.test(remoteUrl)) return null
  const cached = await getCachedAudioUrl(remoteUrl)
  if (cached) return cached
  warmAudioCache(remoteUrl)
  const task = audioWarming.get(remoteUrl)
  if (task) {
    await Promise.race([task, new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))])
  }
  return getCachedAudioUrl(remoteUrl)
}

/**
 * 读取本地缓存音频的原始字节：渲染层的 Web Audio 需要 PCM，走 IPC 拿字节比
 * 自定义协议 fetch 更稳（不受渲染层跨协议限制），也省掉一次重复下载。
 */
export async function readCachedAudio(remoteUrl: string, timeoutMs = 15_000): Promise<Buffer | null> {
  // 单首音频上限 24MB，超出时放弃分析，避免一次 IPC 传输过大
  const MAX_ANALYZE_BYTES = 24 * 1024 * 1024
  const local = await ensureCachedAudioUrl(remoteUrl, timeoutMs)
  if (!local) return null
  let relative = ''
  try {
    relative = decodeURIComponent(new URL(local).pathname).replace(/^\/+/, '')
  } catch {
    return null
  }
  const root = resolve(cacheDir)
  const target = resolve(join(root, relative))
  if (target !== root && !target.startsWith(root + sep)) return null
  try {
    const stat = await fs.stat(target)
    if (!stat.isFile() || stat.size > MAX_ANALYZE_BYTES) return null
    return await fs.readFile(target)
  } catch {
    return null
  }
}

/** 封面地址转本地缓存地址；失败返回 null 由渲染层回退到远程地址 */
async function ensureCoverEntry(remoteUrl: string): Promise<CacheEntry | null> {
  if (!/^https?:\/\//i.test(remoteUrl)) return null
  const cached = await cacheGet('cover', remoteUrl)
  if (cached) return cached
  const existing = coverPending.get(remoteUrl)
  if (existing) return existing
  const task = withDownloadSlot(imageLane, async () => {
    const bin = await fetchBinary(remoteUrl, { timeout: 12000, minBytes: 400, maxBytes: MAX_IMAGE_BYTES })
    if (!bin) return null
    return cachePut('cover', remoteUrl, bin.data, extensionFor('cover', bin.type, remoteUrl))
  })
    .catch(() => null)
    .finally(() => coverPending.delete(remoteUrl))
  coverPending.set(remoteUrl, task)
  return task
}

export async function readLyricCache(songId: string): Promise<string | null> {
  const entry = await cacheGet('lyric', `lyric:${songId}`)
  if (!entry) return null
  try {
    return await fs.readFile(entry.path, 'utf8')
  } catch {
    return null
  }
}

export async function writeLyricCache(songId: string, payload: string): Promise<void> {
  const data = Buffer.from(payload, 'utf8')
  if (data.length > MAX_LYRIC_BYTES) return
  await cachePut('lyric', `lyric:${songId}`, data, 'json').catch(() => undefined)
}

export async function getCacheInfo(): Promise<CacheInfo> {
  await ensureCacheReady()
  const kinds: CacheKindStat[] = KINDS.map((kind) => {
    let count = 0
    let bytes = 0
    for (const entry of entries.values()) {
      if (entry.kind !== kind) continue
      count += 1
      bytes += entry.size
    }
    return { kind, count, bytes }
  })
  return {
    dir: cacheDir,
    maxBytes,
    usedBytes: kinds.reduce((sum, item) => sum + item.bytes, 0),
    count: kinds.reduce((sum, item) => sum + item.count, 0),
    kinds
  }
}

export async function setCacheMaxBytes(value: number): Promise<CacheInfo> {
  await ensureCacheReady()
  maxBytes = clampMaxBytes(value)
  await writeSettings()
  if (usedBytes() > maxBytes) await enforceLimit()
  return getCacheInfo()
}

export async function setCacheDir(dir: string): Promise<CacheInfo> {
  await ensureCacheReady()
  const next = resolve(dir)
  await fs.mkdir(next, { recursive: true })
  if (cacheDir && resolve(cacheDir) !== next) {
    // 旧目录保留可读，避免切换目录时正在播放的缓存文件突然 404
    retiredDirs = [resolve(cacheDir), ...retiredDirs.filter((item) => item !== resolve(cacheDir))].slice(0, 3)
  }
  cacheDir = next
  await ensureDirs()
  entries.clear()
  await scan()
  await writeSettings()
  if (usedBytes() > maxBytes) await enforceLimit()
  return getCacheInfo()
}

export async function pickCacheDir(win: BrowserWindow | null): Promise<CacheInfo | null> {
  await ensureCacheReady()
  const options = {
    title: '选择缓存存储位置',
    defaultPath: cacheDir,
    properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'>
  }
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (result.canceled || !result.filePaths.length) return null
  return setCacheDir(result.filePaths[0])
}

export async function clearCache(): Promise<CacheInfo> {
  await ensureCacheReady()
  entries.clear()
  const roots = [cacheDir, ...retiredDirs]
  retiredDirs = []
  for (const root of roots) {
    for (const kind of KINDS) {
      try {
        await fs.rm(join(root, kind), { recursive: true, force: true })
      } catch {
        /* 正在被占用的文件留到下次清理 */
      }
    }
  }
  await ensureDirs()
  await scan()
  return getCacheInfo()
}

/** 必须在 app ready 之前调用 */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        bypassCSP: true,
        corsEnabled: true
      }
    }
  ])
}

function parseRange(header: string, size: number): { start: number; end: number } | null {
  const matched = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!matched) return null
  const rawStart = matched[1]
  const rawEnd = matched[2]
  if (!rawStart && !rawEnd) return null
  let start: number
  let end: number
  if (!rawStart) {
    const suffix = Number(rawEnd)
    if (!Number.isFinite(suffix) || suffix <= 0) return null
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(rawStart)
    end = rawEnd ? Number(rawEnd) : size - 1
    if (!Number.isFinite(start)) return null
    if (!Number.isFinite(end) || end >= size) end = size - 1
  }
  if (start > end || start >= size) return null
  return { start, end }
}

function fileStream(path: string, range?: { start: number; end: number }): ReadableStream {
  const nodeStream = range ? createReadStream(path, range) : createReadStream(path)
  return Readable.toWeb(nodeStream) as unknown as ReadableStream
}

async function serveFile(request: Request, filePath: string, cacheControl: string): Promise<Response> {
  const stat = await fs.stat(filePath).catch(() => null)
  if (!stat || !stat.isFile()) return new Response('缓存文件不存在', { status: 404 })

  const headers = new Headers({
    'Content-Type': contentTypeFor(filePath),
    'Accept-Ranges': 'bytes',
    'Cache-Control': cacheControl,
    // 渲染层要把音频接进 Web Audio 取频谱，本地协议也必须显式放开跨域读取
    'Access-Control-Allow-Origin': '*'
  })
  const rangeHeader = request.headers.get('range')
  if (rangeHeader) {
    const range = parseRange(rangeHeader, stat.size)
    if (!range) {
      headers.set('Content-Range', `bytes */${stat.size}`)
      return new Response(null, { status: 416, headers })
    }
    headers.set('Content-Length', String(range.end - range.start + 1))
    headers.set('Content-Range', `bytes ${range.start}-${range.end}/${stat.size}`)
    return new Response(fileStream(filePath, range), { status: 206, headers })
  }
  headers.set('Content-Length', String(stat.size))
  return new Response(fileStream(filePath), { status: 200, headers })
}

/** 必须在 app ready 之后调用 */
export function registerMediaProtocol(): void {
  protocol.handle(SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      await ensureCacheReady()

      // bdmusic://cover/<encodeURIComponent(远程地址)>：封面懒加载时按需下载并缓存
      if (url.hostname === 'cover') {
        const remoteUrl = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
        if (!/^https?:\/\//i.test(remoteUrl)) return new Response('非法封面地址', { status: 400 })
        const entry = await ensureCoverEntry(remoteUrl)
        if (!entry) return new Response('封面缓存失败', { status: 404 })
        return serveFile(request, entry.path, 'public, max-age=86400')
      }

      if (url.hostname !== 'media') return new Response('不支持缓存地址', { status: 400 })
      const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '')
      for (const root of [resolve(cacheDir), ...retiredDirs]) {
        const target = resolve(join(root, relative))
        if (target !== root && !target.startsWith(root + sep)) continue
        const stat = await fs.stat(target).catch(() => null)
        if (!stat || !stat.isFile()) continue
        return serveFile(request, target, 'no-store')
      }
      return new Response('缓存文件不存在', { status: 404 })
    } catch {
      return new Response('缓存读取失败', { status: 500 })
    }
  })
}
