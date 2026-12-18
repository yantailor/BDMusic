import { app } from 'electron'
import { createHash } from 'crypto'
import { promises as fs } from 'fs'
import { join } from 'path'

interface CacheEntry {
  exp: number
  val: unknown
}

const memory = new Map<string, CacheEntry>()
let cacheDir = ''
let cleaned = false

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
    memory.set(key, diskEntry)
    return diskEntry.val as T
  }

  try {
    const value = await loader()
    const entry: CacheEntry = { exp: now + ttlMs, val: value }
    memory.set(key, entry)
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

export function dropCache(key: string): void {
  memory.delete(key)
  void fs.unlink(fileFor(key)).catch(() => undefined)
}
