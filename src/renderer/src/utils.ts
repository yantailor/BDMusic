import type { LyricLine, Song } from './types'

export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

export function formatTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '00:00'
  const total = Math.floor(ms / 1000)
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function formatCount(value?: number): string {
  const num = Number(value || 0)
  if (!num) return '0'
  if (num >= 100000000) return `${(num / 100000000).toFixed(1).replace(/\.0$/, '')}亿`
  if (num >= 10000) return `${(num / 10000).toFixed(1).replace(/\.0$/, '')}万`
  return String(num)
}

export function formatDate(value?: number): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function formatBytes(bytes: number): string {
  const value = Number(bytes) || 0
  if (value < 1024) return `${Math.max(0, Math.round(value))} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let size = value / 1024
  let index = 0
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024
    index += 1
  }
  return `${size >= 100 ? Math.round(size) : size.toFixed(1).replace(/\.0$/, '')} ${units[index]}`
}

export function artistsText(song: Song): string {
  return song.artists.map((artist) => artist.name).join(' / ') || '未知歌手'
}

export function coverOf(song: Song): string | undefined {
  return song.picUrl || song.album?.picUrl
}

/** 把远程封面地址换成主进程的本地缓存协议地址 */
export function coverCacheUrl(src?: string): string | undefined {
  if (!src) return undefined
  if (!/^https?:\/\//i.test(src)) return src
  return `bdmusic://cover/${encodeURIComponent(src)}`
}

function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

export function fallbackGradient(seed: string): string {
  const h = hash(seed || 'bd-music')
  const hue = h % 360
  const hue2 = (hue + 55) % 360
  return `linear-gradient(135deg, hsl(${hue} 48% 34%), hsl(${hue2} 58% 17%))`
}

interface RawLine {
  time: number
  text: string
  translation?: string
}

function parseTimedLines(raw: string): RawLine[] {
  if (!raw) return []
  const output: RawLine[] = []
  for (const line of raw.split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)]
    if (!stamps.length) continue
    const content = line.replace(/\[[^\]]*\]/g, '').trim()
    if (!content) continue
    for (const stamp of stamps) {
      const minutes = Number(stamp[1] || 0)
      const seconds = Number(stamp[2] || 0)
      let millis = 0
      if (stamp[3]) {
        millis = Number(stamp[3].padEnd(3, '0').slice(0, 3))
      }
      output.push({ time: minutes * 60000 + seconds * 1000 + millis, text: content })
    }
  }
  return output
}

export function parseLrc(raw: string, translatedRaw = ''): LyricLine[] {
  const main = parseTimedLines(raw).sort((a, b) => a.time - b.time)
  if (!main.length) return []
  const translated = parseTimedLines(translatedRaw)
  if (translated.length) {
    for (const item of translated) {
      let best: RawLine | null = null
      let bestDiff = Infinity
      for (const line of main) {
        const diff = Math.abs(line.time - item.time)
        if (diff < bestDiff) {
          bestDiff = diff
          best = line
        }
      }
      if (best && bestDiff <= 700) {
        best.translation = item.text
      }
    }
  }
  return main.map((line) => ({ time: line.time, text: line.text, translation: line.translation }))
}

export function isSameSong(a: Song | null | undefined, b: Song | null | undefined): boolean {
  return Boolean(a && b && a.id === b.id)
}
