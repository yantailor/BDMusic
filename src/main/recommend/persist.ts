import { app } from 'electron'
import { promises as fs } from 'fs'
import { join } from 'path'

/**
 * 推荐模块的文件持久化：只写普通 JSON / JSONL 文件。
 * 写入统一走「临时文件 + 原子重命名」，避免进程被杀时留下半个文件。
 */

let baseDir = ''

export function recommendDir(): string {
  if (!baseDir) baseDir = join(app.getPath('userData'), 'recommend')
  return baseDir
}

function filePath(name: string): string {
  return join(recommendDir(), name)
}

async function ensureDir(): Promise<void> {
  await fs.mkdir(recommendDir(), { recursive: true })
}

export async function readJson<T>(name: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath(name), 'utf8')
    const parsed = JSON.parse(raw) as T
    if (parsed && typeof parsed === 'object') return parsed
    return fallback
  } catch {
    return fallback
  }
}

export async function writeJson(name: string, value: unknown): Promise<void> {
  const target = filePath(name)
  const temp = `${target}.${process.pid}.tmp`
  try {
    await ensureDir()
    await fs.writeFile(temp, JSON.stringify(value), 'utf8')
    await fs.rename(temp, target)
  } catch {
    // 写失败时清掉临时文件，文件里保留上一次的完好内容
    await fs.unlink(temp).catch(() => undefined)
  }
}

export async function appendJsonl(name: string, lines: string[]): Promise<void> {
  if (!lines.length) return
  try {
    await ensureDir()
    await fs.appendFile(filePath(name), `${lines.join('\n')}\n`, 'utf8')
  } catch {
    /* 追加失败由下一次 flush 重试 */
  }
}

export async function readJsonl<T>(name: string, limit = 100_000): Promise<T[]> {
  let raw = ''
  try {
    raw = await fs.readFile(filePath(name), 'utf8')
  } catch {
    return []
  }
  const output: T[] = []
  const lines = raw.split('\n')
  // 文件被截断到超大时只保留尾部，避免启动读入过多历史
  const start = Math.max(0, lines.length - limit)
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index].trim()
    if (!line) continue
    try {
      output.push(JSON.parse(line) as T)
    } catch {
      /* 跳过损坏行 */
    }
  }
  return output
}

/** 合并写：把多次变更合并成一次落盘，避免高频写盘 */
export function createDebouncedWriter(task: () => Promise<void>, delayMs: number): {
  schedule: () => void
  flush: () => Promise<void>
} {
  let timer: NodeJS.Timeout | null = null
  let pending: Promise<void> | null = null
  const run = (): Promise<void> => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (pending) return pending
    pending = task()
      .catch(() => undefined)
      .finally(() => {
        pending = null
      })
    return pending
  }
  return {
    schedule: () => {
      if (timer) return
      timer = setTimeout(() => {
        timer = null
        void run()
      }, delayMs)
    },
    flush: run
  }
}
