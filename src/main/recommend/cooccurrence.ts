import { playbackSequence } from './events'
import { createDebouncedWriter, readJson, writeJson } from './persist'
import type { CooccurrenceStore } from './types'

/**
 * 序列共现（cooccurrence.json）：统计「歌曲 A 播放后 30 分钟内又播放了 B」的次数。
 * 这是本地版的协同过滤数据源，完全来自本机行为日志，不需要服务端。
 */

const FILE = 'cooccurrence.json'
const WINDOW = 30 * 60 * 1000
/** 每首歌保留的邻居上限，避免字典无限膨胀 */
const MAX_NEIGHBORS = 120

let pairs: Record<string, Record<string, number>> = {}
let lastEventTs = 0
let processed = 0
let ready: Promise<void> | null = null

const writer = createDebouncedWriter(async () => {
  await writeJson(FILE, { version: 1, updatedAt: Date.now(), pairs, lastEventTs } satisfies CooccurrenceStore)
}, 3000)

export function initCooccurrence(): Promise<void> {
  if (!ready) {
    ready = readJson<CooccurrenceStore>(FILE, {
      version: 1,
      updatedAt: Date.now(),
      pairs: {},
      lastEventTs: 0
    }).then((raw) => {
      pairs = sanitizePairs(raw.pairs)
      lastEventTs = Number(raw.lastEventTs) || 0
      // 已有历史数据时只处理上次之后的新事件，避免重复计数
      processed = lastEventTs ? computeProcessed(lastEventTs) : 0
    })
  }
  return ready
}

function sanitizePairs(raw: unknown): Record<string, Record<string, number>> {
  const output: Record<string, Record<string, number>> = {}
  if (!raw || typeof raw !== 'object') return output
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue
    const neighbors: Record<string, number> = {}
    for (const [neighbor, count] of Object.entries(value as Record<string, unknown>)) {
      const num = Number(count)
      if (!neighbor || !Number.isFinite(num) || num <= 0) continue
      neighbors[neighbor] = num
    }
    if (Object.keys(neighbors).length) output[key] = neighbors
  }
  return output
}

function computeProcessed(since: number): number {
  const sequence = playbackSequence()
  let index = 0
  while (index < sequence.length && sequence[index].at <= since) index += 1
  return index
}

function addPair(a: string, b: string): void {
  if (a === b) return
  const row = pairs[a] || {}
  row[b] = (row[b] || 0) + 1
  if (Object.keys(row).length > MAX_NEIGHBORS) {
    const ordered = Object.entries(row).sort((x, y) => y[1] - x[1])
    pairs[a] = Object.fromEntries(ordered.slice(0, MAX_NEIGHBORS))
  } else {
    pairs[a] = row
  }
}

/** 把行为日志里新产生的播放序列并入共现字典（增量，不重扫历史） */
export function updateCooccurrence(): void {
  const sequence = playbackSequence()
  if (!sequence.length) return
  if (processed > sequence.length) {
    // 日志被清空或重置过，从头重建
    processed = 0
    pairs = {}
    lastEventTs = 0
  }
  for (let index = processed; index < sequence.length; index += 1) {
    const current = sequence[index]
    for (let back = index - 1; back >= 0; back -= 1) {
      if (current.at - sequence[back].at > WINDOW) break
      if (sequence[back].id === current.id) continue
      addPair(sequence[back].id, current.id)
      addPair(current.id, sequence[back].id)
    }
  }
  processed = sequence.length
  lastEventTs = sequence[sequence.length - 1].at
  writer.schedule()
}

export function flushCooccurrence(): Promise<void> {
  return writer.flush()
}

/** A 与 B 的共现次数 */
export function countBetween(a: string, b: string): number {
  return pairs[a]?.[b] || 0
}

/** 与给定种子集合共现最多的曲目（排除种子自身） */
export function relatedTracks(seedIds: string[], limit = 30): Array<{ id: string; count: number }> {
  const scores = new Map<string, number>()
  const seedSet = new Set(seedIds)
  for (const seed of seedIds) {
    const row = pairs[seed]
    if (!row) continue
    for (const [id, count] of Object.entries(row)) {
      if (seedSet.has(id)) continue
      scores.set(id, (scores.get(id) || 0) + count)
    }
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id, count]) => ({ id, count }))
}

/** 共现字典里有多少条邻接关系，调试面板展示用 */
export function pairCount(): number {
  let count = 0
  for (const row of Object.values(pairs)) count += Object.keys(row).length
  return count
}

/** 共现强度归一到 0~1：log 压缩后以当前字典最大值为分母 */
export function normalizedStrength(count: number): number {
  if (count <= 0) return 0
  return Math.min(1, Math.log1p(count) / Math.log1p(6))
}
