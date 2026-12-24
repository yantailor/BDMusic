import type { RecommendEvent, Song } from '../types'

/**
 * 渲染层行为采集：把「播放 / 完播 / 跳过 / 喜欢 / 加入歌单 / 搜索点击」按会话整理成事件，
 * 批量上报给主进程写入 user_events.jsonl。
 *
 * 完播率用本次实际播放到的最大进度 / 音频总时长估算；
 * 加载失败、用户取消加载这类不算用户行为，直接丢弃会话，不产生 play/skip。
 */

const FLUSH_DELAY = 2500
const MAX_QUEUE = 30

let queue: RecommendEvent[] = []
let timer: number | null = null

interface PlaybackSession {
  song: Song
  startedAt: number
  /** 本次播放到达过的最大位置（毫秒） */
  maxPosition: number
  durationMs: number
}

let session: PlaybackSession | null = null

function artistText(song: Song): string {
  return song.artists.map((artist) => artist.name).filter(Boolean).join(' / ')
}

function enqueue(event: RecommendEvent): void {
  queue.push(event)
  if (queue.length >= MAX_QUEUE) {
    flushEvents()
    return
  }
  if (timer !== null) return
  timer = window.setTimeout(() => {
    timer = null
    flushEvents()
  }, FLUSH_DELAY)
}

export function flushEvents(): void {
  if (timer !== null) {
    window.clearTimeout(timer)
    timer = null
  }
  if (!queue.length) return
  const batch = queue
  queue = []
  try {
    window.bdMusic.logRecommendEvents(batch)
  } catch {
    /* 通道不可用时丢弃本批，不影响播放 */
  }
}

/** 开始播放一首歌：上一首还没收尾就先按切歌结算 */
export function startTrackSession(song: Song, durationMs = 0): void {
  finishTrackSession('switch', song.id)
  session = {
    song,
    startedAt: Date.now(),
    maxPosition: 0,
    durationMs: Math.max(0, durationMs || song.duration || 0)
  }
  enqueue({
    track_id: song.id,
    timestamp: Date.now(),
    event_type: 'play',
    play_duration: 0,
    completion_rate: 0,
    artist: artistText(song)
  })
}

export function updatePlaybackProgress(positionMs: number, durationMs: number): void {
  if (!session) return
  const position = Number.isFinite(positionMs) ? positionMs : 0
  if (position > session.maxPosition) session.maxPosition = position
  if (Number.isFinite(durationMs) && durationMs > 0) session.durationMs = durationMs
}

/**
 * 收尾当前会话：
 * - ended 或完播率 ≥ 0.8 → complete
 * - 播放不足 30 秒或完播率 < 0.3 → skip
 * - 两者之间只记 play（已经在上报里了）
 */
export function finishTrackSession(reason: 'ended' | 'switch' | 'error' | 'cancel', nextSongId?: string): void {
  const current = session
  if (!current) return
  // 同一首歌重新加载（音源重试）不结算，避免把一次播放拆成多段
  if (nextSongId && nextSongId === current.song.id) {
    session = null
    return
  }
  session = null
  if (reason === 'error' || reason === 'cancel') return

  const listened = current.maxPosition
  const duration = current.durationMs
  const completion = duration > 0 ? Math.min(1, listened / duration) : 0
  const base = {
    track_id: current.song.id,
    timestamp: Date.now(),
    play_duration: Math.round(listened),
    artist: artistText(current.song)
  }
  if (reason === 'ended' || completion >= 0.8) {
    enqueue({ ...base, event_type: 'complete', completion_rate: completion || 1 })
    return
  }
  if (listened < 30_000 || completion < 0.3) {
    enqueue({
      ...base,
      event_type: 'skip',
      completion_rate: completion,
      play_duration: Math.round(Math.min(listened, 30_000))
    })
  }
}

/** 尚未结束就换了播放上下文（清空队列、取消加载）时直接丢弃会话 */
export function discardTrackSession(): void {
  session = null
}

export function noteLike(song: Song, liked: boolean): void {
  if (!liked) return
  enqueue({
    track_id: song.id,
    timestamp: Date.now(),
    event_type: 'like',
    play_duration: 0,
    completion_rate: 1,
    artist: artistText(song)
  })
}

/** 「不喜欢」：强负向事件，主进程据此排除该曲目并压低相似特征 / 同歌手候选 */
export function noteDislike(song: Song): void {
  enqueue({
    track_id: song.id,
    timestamp: Date.now(),
    event_type: 'dislike',
    play_duration: 0,
    completion_rate: 0,
    artist: artistText(song)
  })
}

/** 撤销「不喜欢」：主进程把这首歌从负向画像与硬性排除里移除 */
export function noteDislikeUndo(trackId: string, artist = ''): void {
  enqueue({
    track_id: trackId,
    timestamp: Date.now(),
    event_type: 'dislike_undo',
    play_duration: 0,
    completion_rate: 0,
    artist
  })
}

/** 立即把已排队的事件发给主进程（不喜欢这类强信号不等批量） */
export function flushEventsNow(): void {
  flushEvents()
}

export function noteAddedToPlaylist(songs: Song[]): void {  for (const song of songs) {
    enqueue({
      track_id: song.id,
      timestamp: Date.now(),
      event_type: 'add_to_playlist',
      play_duration: 0,
      completion_rate: 1,
      artist: artistText(song)
    })
  }
}

export function noteSearchClick(song: Song): void {
  enqueue({
    track_id: song.id,
    timestamp: Date.now(),
    event_type: 'search_click',
    play_duration: 0,
    completion_rate: 0,
    artist: artistText(song)
  })
}
