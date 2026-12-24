import type { Song } from '../types'
import { flushEvents, noteDislike, noteDislikeUndo } from './events'

/**
 * 「不感兴趣」的负反馈账本。
 *
 * 主进程收到一条 dislike 就会把曲目硬性排除，一次误点等于长期拉黑，
 * 所以强度、上限与衰减都由这里的账本负责，主进程只负责按事件结算：
 * - 上限：同一首歌最多累计 MAX_MARKS 次标记，再点不会继续加强；
 * - 衰减：每次标记按 HALF_LIFE 半衰期衰减，综合强度低于 EXPIRE_SCORE 时自动失效；
 * - 撤销：手动取消或衰减到失效时补发一条 dislike_undo 事件，
 *   主进程据此把这首歌从负向画像与硬性排除里移除。
 */

const STORAGE_KEY = 'bd-song-dislikes'
/** 单次标记的强度半衰期：7 天后只剩一半 */
const HALF_LIFE = 7 * 24 * 3600 * 1000
/** 单曲最多累计的标记次数，超出的点击不再加强负反馈 */
const MAX_MARKS = 3
/** 账本最多记住多少首歌，超出后淘汰最早标记的那些（已上报的会连带撤销） */
const MAX_ENTRIES = 300
/** 综合强度达到这里才真正上报给推荐模块 */
const REPORT_SCORE = 0.5
/** 衰减到这个强度以下视为失效，自动撤销 */
const EXPIRE_SCORE = 0.25

interface DislikeEntry {
  id: string
  name: string
  artist: string
  /** 每次标记的时间戳，最多 MAX_MARKS 条 */
  marks: number[]
  /** 是否已经把 dislike 事件报给推荐模块 */
  reported: boolean
}

type Ledger = Record<string, DislikeEntry>

let ledger: Ledger = load()

function load(): Ledger {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
    if (!raw || typeof raw !== 'object') return {}
    const now = Date.now()
    const output: Ledger = {}
    for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!id || !value || typeof value !== 'object') continue
      const record = value as Record<string, unknown>
      const marks = Array.isArray(record.marks)
        ? record.marks
            .map((item) => Number(item))
            .filter((item) => Number.isFinite(item) && item > 0 && item <= now)
            .slice(-MAX_MARKS)
        : []
      if (!marks.length) continue
      output[id] = {
        id,
        name: typeof record.name === 'string' ? record.name : '',
        artist: typeof record.artist === 'string' ? record.artist : '',
        marks,
        reported: record.reported === true
      }
    }
    return output
  } catch {
    return {}
  }
}

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ledger))
  } catch {
    /* 存储不可用时只在当前会话生效 */
  }
}

function artistText(song: Song): string {
  return song.artists.map((artist) => artist.name).filter(Boolean).join(' / ')
}

/** 综合强度：所有标记按半衰期累加，并受 MAX_MARKS 封顶 */
function strengthOf(entry: DislikeEntry, now: number): number {
  let score = 0
  for (const mark of entry.marks) {
    score += Math.pow(0.5, Math.max(0, now - mark) / HALF_LIFE)
  }
  return Math.min(score, MAX_MARKS)
}

/** 这首歌当前是否处在「不感兴趣」状态（只读，不产生副作用） */
export function isDisliked(songId: string): boolean {
  const entry = ledger[songId]
  if (!entry) return false
  return strengthOf(entry, Date.now()) >= EXPIRE_SCORE
}

/**
 * 记一次「不感兴趣」：达到上报阈值就同步给推荐模块。
 * 返回 capped 表示这首歌已经记满上限，本次点击没有产生新标记。
 */
export function markSongDislike(song: Song): 'marked' | 'capped' {
  const now = Date.now()
  const current = ledger[song.id]
  if (current && current.marks.length >= MAX_MARKS) return 'capped'
  const entry: DislikeEntry = current
    ? { ...current, name: song.name, artist: artistText(song), marks: [...current.marks, now] }
    : { id: song.id, name: song.name, artist: artistText(song), marks: [now], reported: false }
  ledger[song.id] = entry
  if (!entry.reported && strengthOf(entry, now) >= REPORT_SCORE) {
    noteDislike(song)
    entry.reported = true
    // 强负向信号不等批量，立刻交给主进程结算
    flushEvents()
  }
  trim()
  persist()
  return 'marked'
}

/** 撤销「不感兴趣」：已上报的补发撤销事件，让推荐权重恢复原样 */
export function undoSongDislike(songId: string): boolean {
  const entry = ledger[songId]
  if (!entry) return false
  if (entry.reported) {
    noteDislikeUndo(songId, entry.artist)
    flushEvents()
  }
  delete ledger[songId]
  persist()
  return true
}

/** 清理衰减到失效的标记：自动撤销，避免一次误点长期影响推荐 */
export function sweepSongDislikes(): number {
  const now = Date.now()
  let removed = 0
  for (const [id, entry] of Object.entries(ledger)) {
    if (strengthOf(entry, now) >= EXPIRE_SCORE) continue
    if (entry.reported) noteDislikeUndo(id, entry.artist)
    delete ledger[id]
    removed += 1
  }
  if (removed) {
    flushEvents()
    persist()
  }
  return removed
}

/** 账本超额时淘汰最早标记的条目，已上报的连带撤销，避免负反馈被永久留在推荐里 */
function trim(): void {
  const ids = Object.keys(ledger)
  if (ids.length <= MAX_ENTRIES) return
  const oldestFirst = ids.sort((a, b) => lastMark(ledger[a]) - lastMark(ledger[b]))
  let revoked = false
  for (const id of oldestFirst) {
    if (Object.keys(ledger).length <= MAX_ENTRIES) break
    const entry = ledger[id]
    if (entry?.reported) {
      noteDislikeUndo(id, entry.artist)
      revoked = true
    }
    delete ledger[id]
  }
  if (revoked) flushEvents()
}

function lastMark(entry: DislikeEntry | undefined): number {
  if (!entry || !entry.marks.length) return 0
  return entry.marks[entry.marks.length - 1]
}
