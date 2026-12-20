import { app } from 'electron'
import { createHash } from 'crypto'
import { promises as fs } from 'fs'
import { join } from 'path'

interface CacheEntry {
  exp: number
  val: unknown
}

const memory = new Map<string, CacheEntry>()
/** 内存缓存条目上限：过期条目优先清理，仍超限时按写入顺序淘汰最早的 */
const MEMORY_LIMIT = 200
let cacheDir = ''
let cleaned = false

function remember(key: string, entry: CacheEntry): void {
  if (memory.has(key)) memory.delete(key)
  memory.set(key, entry)
  if (memory.size <= MEMORY_LIMIT) return
  const now = Date.now()
  for (const [itemKey, item] of memory) {
    if (item.exp <= now) memory.delete(itemKey)
  }
  while (memory.size > MEMORY_LIMIT) {
    const oldest = memory.keys().next().value
    if (oldest === undefined) break
    memory.delete(oldest)
  }
}

function getCacheDir(): string {
  if (!cacheDir) {
    cacheDir = join(app.getPath('userData'), 'api-cache')
  }
  return cacheDir
}

function fileFor(key: string): string {
  const hash = createHash('sha1').update(key).digest('hex')
  return join(getCacheDir(), `${hash}.json`)
}

async function cleanOldFiles(): Promise<void> {
  if (cleaned) return
  cleaned = true
  try {
    const dir = getCacheDir()
    const names = await fs.readdir(dir)
    const now = Date.now()
    await Promise.all(
      names.map(async (name) => {
        if (!name.endsWith('.json')) return
        const full = join(dir, name)
        try {
          const stat = await fs.stat(full)
          if (now - stat.mtimeMs > 7 * 24 * 3600 * 1000) await fs.unlink(full)
        } catch {
          /* ignore */
        }
      })
    )
  } catch {
    /* directory may not exist yet */
  }
}

export async function cached<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
  options: { allowStale?: boolean } = {}
): Promise<T> {
  const { allowStale = true } = options
  const now = Date.now()
  const hit = memory.get(key)
  if (hit && hit.exp > now) return hit.val as T

  let diskEntry: CacheEntry | undefined
  try {
    const raw = await fs.readFile(fileFor(key), 'utf8')
    diskEntry = JSON.parse(raw) as CacheEntry
  } catch {
    diskEntry = undefined
  }
  if (diskEntry && diskEntry.exp > now) {
    remember(key, diskEntry)
    return diskEntry.val as T
  }

  try {
    const value = await loader()
    const entry: CacheEntry = { exp: now + ttlMs, val: value }
    remember(key, entry)
    void fs
      .mkdir(getCacheDir(), { recursive: true })
      .then(() => fs.writeFile(fileFor(key), JSON.stringify(entry), 'utf8'))
      .then(() => cleanOldFiles())
      .catch(() => undefined)
    return value
  } catch (err) {
    if (allowStale) {
      if (diskEntry) return diskEntry.val as T
      if (hit) return hit.val as T
    }
    throw err
  }
}
