import { appendJsonl, readJsonl } from './persist'
import type { ArtistPlayStat, RecommendEvent, RecommendEventType, TrackPlayStat } from './types'

/**
 * 行为日志（user_events.jsonl）。
 *
 * 每行一条事件：track_id / timestamp / event_type / play_duration / completion_rate。
 * 启动时全量读进内存，运行期只改内存，定时（5 分钟）与退出时把新事件追加回 JSONL。
 * 同一条事件只追加一次，不做整文件重写，避免把历史日志写坏。
 */

const FILE = 'user_events.jsonl'
const FLUSH_INTERVAL = 5 * 60 * 1000
/** 内存里保留的最近事件条数 */
const MAX_MEMORY_EVENTS = 50_000

const EVENT_TYPES: RecommendEventType[] = [
  'play',
  'complete',
  'skip',
  'like',
  'dislike',
  'dislike_undo',
  'add_to_playlist',
  'search_click'
]

/** 画像与共现都带权：喜欢 > 完播 > 播放 > 跳过；「不喜欢」是强负向，撤销本身不占权重 */
export function eventWeight(type: RecommendEventType): number {
  switch (type) {
    case 'like':
      return 1
    case 'add_to_playlist':
      return 0.9
    case 'complete':
      return 0.8
    case 'play':
      return 0.5
    case 'search_click':
      return 0.3
    case 'skip':
      return 0.15
    case 'dislike':
      return -2
    default:
      return 0
  }
}

/**
 * 已经被撤销的「不喜欢」曲目：每首歌只看最近一次 dislike / dislike_undo。
 * 撤销后这条 dislike 既不进负向画像，也不计入曲目与歌手的 dislikes 统计，
 * 相当于把这次负反馈整体回滚。
 */
function undoneDislikeTracks(source: RecommendEvent[] = events): Set<string> {
  const decided = new Set<string>()
  const undone = new Set<string>()
  for (let index = source.length - 1; index >= 0; index -= 1) {
    const event = source[index]
    if (event.event_type !== 'dislike' && event.event_type !== 'dislike_undo') continue
    if (decided.has(event.track_id)) continue
    decided.add(event.track_id)
    if (event.event_type === 'dislike_undo') undone.add(event.track_id)
  }
  return undone
}

let events: RecommendEvent[] = []
let pendingLines: string[] = []
let timer: NodeJS.Timeout | null = null

function sanitizeEvent(raw: unknown): RecommendEvent | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const trackId = typeof record.track_id === 'string' ? record.track_id.trim() : ''
  if (!trackId) return null
  const type = EVENT_TYPES.includes(record.event_type as RecommendEventType)
    ? (record.event_type as RecommendEventType)
    : 'play'
  const timestamp = Number(record.timestamp)
  const playDuration = Number(record.play_duration)
  const completion = Number(record.completion_rate)
  return {
    track_id: trackId,
    timestamp: Number.isFinite(timestamp) && timestamp > 0 ? Math.round(timestamp) : Date.now(),
    event_type: type,
    play_duration: Number.isFinite(playDuration) ? Math.max(0, Math.round(playDuration)) : 0,
    completion_rate: Number.isFinite(completion) ? Math.max(0, Math.min(1, completion)) : 0,
    artist: typeof record.artist === 'string' ? record.artist : ''
  }
}

export async function initEvents(): Promise<void> {
  const loaded = await readJsonl<RecommendEvent>(FILE, MAX_MEMORY_EVENTS)
  const valid: RecommendEvent[] = []
  for (const item of loaded) {
    const event = sanitizeEvent(item)
    if (event) valid.push(event)
  }
  valid.sort((a, b) => a.timestamp - b.timestamp)
  events = valid.slice(-MAX_MEMORY_EVENTS)
  if (!timer) {
    timer = setInterval(() => {
      void flushEvents()
    }, FLUSH_INTERVAL)
    // 定时器不能阻止进程退出
    timer.unref?.()
  }
}

export function getEventList(): RecommendEvent[] {
  return events
}

export function ingestEvents(rawList: unknown): number {
  if (!Array.isArray(rawList)) return 0
  let added = 0
  for (const raw of rawList.slice(0, 200)) {
    const event = sanitizeEvent(raw)
    if (!event) continue
    events.push(event)
    pendingLines.push(JSON.stringify(event))
    added += 1
  }
  if (events.length > MAX_MEMORY_EVENTS) events = events.slice(-MAX_MEMORY_EVENTS)
  return added
}

export async function flushEvents(): Promise<void> {
  if (!pendingLines.length) return
  const lines = pendingLines
  pendingLines = []
  await appendJsonl(FILE, lines)
}

export async function disposeEvents(): Promise<void> {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  await flushEvents()
}

/** 按事件汇总出的播放统计：每次推荐前增量刷新画像与完播模型都用它 */
export interface EventAggregates {
  trackStats: Record<string, TrackPlayStat>
  artistStats: Record<string, ArtistPlayStat>
  totalCompletes: number
  totalPlays: number
}

export function computeAggregates(): EventAggregates {
  const trackStats: Record<string, TrackPlayStat> = {}
  const artistStats: Record<string, ArtistPlayStat> = {}
  let totalCompletes = 0
  let totalPlays = 0
  const undone = undoneDislikeTracks()

  const trackOf = (id: string): TrackPlayStat => {
    const existing = trackStats[id]
    if (existing) return existing
    const created: TrackPlayStat = {
      plays: 0,
      completes: 0,
      skips: 0,
      likes: 0,
      dislikes: 0,
      lastPlayedAt: 0,
      lastDuration: 0
    }
    trackStats[id] = created
    return created
  }
  const artistOf = (name: string): ArtistPlayStat => {
    const existing = artistStats[name]
    if (existing) return existing
    const created: ArtistPlayStat = {
      name,
      plays: 0,
      completes: 0,
      likes: 0,
      skips: 0,
      dislikes: 0,
      score: 0,
      lastPlayedAt: 0
    }
    artistStats[name] = created
    return created
  }

  for (const event of events) {
    const track = trackOf(event.track_id)
    const artistName = event.artist.split('/')[0]?.trim() || ''
    const artist = artistName ? artistOf(artistName) : null
    const isPlayback = event.event_type === 'play' || event.event_type === 'complete' || event.event_type === 'skip'
    if (event.event_type === 'play') {
      track.plays += 1
      totalPlays += 1
      if (artist) artist.plays += 1
    } else if (event.event_type === 'complete') {
      track.completes += 1
      totalCompletes += 1
      if (artist) artist.completes += 1
    } else if (event.event_type === 'skip') {
      track.skips += 1
      if (artist) artist.skips += 1
    } else if (event.event_type === 'like') {
      track.likes += 1
      if (artist) artist.likes += 1
    } else if (event.event_type === 'dislike') {
      // 撤销过的「不喜欢」不再计入曲目 / 歌手的负向统计
      if (!undone.has(event.track_id)) {
        track.dislikes += 1
        if (artist) artist.dislikes += 1
      }
    }
    if (isPlayback) {
      if (event.timestamp > track.lastPlayedAt) {
        track.lastPlayedAt = event.timestamp
        track.lastDuration = event.play_duration
      }
      if (artist && event.timestamp > artist.lastPlayedAt) artist.lastPlayedAt = event.timestamp
    }
    if (artist) {
      const revoked = event.event_type === 'dislike' && undone.has(event.track_id)
      if (!revoked) artist.score += eventWeight(event.event_type)
    }
  }

  return { trackStats, artistStats, totalCompletes, totalPlays }
}

/** 最近一次完播 / 喜欢的曲目（i2i 种子），按时间倒序 */
export function recentSeedTrackIds(limit = 5): string[] {
  const seen = new Set<string>()
  const output: string[] = []
  for (let index = events.length - 1; index >= 0 && output.length < limit; index -= 1) {
    const event = events[index]
    if (event.event_type !== 'complete' && event.event_type !== 'like') continue
    if (seen.has(event.track_id)) continue
    seen.add(event.track_id)
    output.push(event.track_id)
  }
  return output
}

/** 最近 24 小时或最近 N 次播放的曲目（短期兴趣），按时间倒序 */
export function recentPlayedTrackIds(limit = 20, hours = 24): string[] {
  const since = Date.now() - hours * 3600 * 1000
  const seen = new Set<string>()
  const output: string[] = []
  for (let index = events.length - 1; index >= 0 && output.length < limit; index -= 1) {
    const event = events[index]
    if (event.event_type !== 'play' && event.event_type !== 'complete') continue
    if (event.timestamp < since && output.length >= 5) break
    if (seen.has(event.track_id)) continue
    seen.add(event.track_id)
    output.push(event.track_id)
  }
  return output
}

/** 最近一段时间内的播放序列，用于共现统计 */
export function playbackSequence(): Array<{ id: string; at: number }> {
  const output: Array<{ id: string; at: number }> = []
  for (const event of events) {
    if (event.event_type !== 'play' && event.event_type !== 'complete' && event.event_type !== 'skip') continue
    const last = output[output.length - 1]
    // 同一首歌连续事件（play -> complete）只保留一次
    if (last && last.id === event.track_id && event.timestamp - last.at < 30 * 60 * 1000) continue
    output.push({ id: event.track_id, at: event.timestamp })
  }
  return output
}

/** 最近一次播放的曲目：电台以此为出发点 */
export function lastPlayedTrackId(): string | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event.event_type === 'play' || event.event_type === 'complete') return event.track_id
  }
  return null
}

/** 连续 skip 次数：跳过与「不喜欢」+1，完播 / 喜欢清零 */
export function skipStreak(): number {
  let streak = 0
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const type = events[index].event_type
    if (type === 'skip' || type === 'dislike') {
      streak += 1
      continue
    }
    if (type === 'complete' || type === 'like' || type === 'add_to_playlist') break
  }
  return streak
}

/**
 * 被「不喜欢」的曲目（按时间倒序，可指定只看某个时间点之后的事件）。
 * 每首歌只认最近一次 dislike / dislike_undo：撤销之后即使还有更早的 dislike 也不再排除。
 */
export function dislikedTrackIds(since = 0): string[] {
  const decided = new Set<string>()
  const output: string[] = []
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event.event_type !== 'dislike' && event.event_type !== 'dislike_undo') continue
    if (decided.has(event.track_id)) continue
    decided.add(event.track_id)
    if (event.event_type !== 'dislike') continue
    if (event.timestamp < since) continue
    output.push(event.track_id)
  }
  return output
}

/** 每首歌的播放次数，用于发现价值打分 */
export function playCounts(): Map<string, number> {
  const counts = new Map<string, number>()
  for (const event of events) {
    if (event.event_type !== 'play') continue
    counts.set(event.track_id, (counts.get(event.track_id) || 0) + 1)
  }
  return counts
}
