import { skipStreak } from './events'

/**
 * 个人电台的连续流式状态：电台不是一次性生成 20 首，而是每次从「当前播放的歌」出发
 * 取一小批候选；连续 skip 超过 3 次就换召回路径，每播完 5 首重算短期兴趣向量。
 * 会话状态只放内存（重启后重新从画像与行为日志恢复）。
 */

interface RadioSession {
  startedAt: number
  /** 已经发出去的批次数 */
  batches: number
  /** 上一批发给渲染层的曲目，用于避免下一批重复 */
  lastBatchIds: string[]
  /** 距上次刷新短期兴趣向量后又播了几首 */
  playedSinceRefresh: number
  /** 上次记录过的队列长度，用于探测「又播完一首」 */
  lastQueueIndex: number
  /** 当前是否处于「跳过相似度路径」的破局状态 */
  breaking: boolean
}

let session: RadioSession | null = null

export function ensureRadioSession(): RadioSession {
  if (!session) {
    session = {
      startedAt: Date.now(),
      batches: 0,
      lastBatchIds: [],
      playedSinceRefresh: 0,
      lastQueueIndex: -1,
      breaking: false
    }
  }
  return session
}

export function resetRadioSession(): void {
  session = null
}

export interface RadioPlan {
  /** 是否切换到共现 / 歌手扩展，打破当前相似度路径 */
  breaking: boolean
  /** 当前连续 skip 次数 */
  skipStreak: number
  /** 本批是否要重算短期兴趣向量 */
  refreshProfile: boolean
  /** 本批是否复用上一批的候选池 */
  lastBatchIds: string[]
}

/** 每次向渲染层要下一批时调用，返回本次的召回策略 */
export function planNextBatch(currentIndex: number): RadioPlan {
  const state = ensureRadioSession()
  const streak = skipStreak()
  // 队列索引前进说明又播完了一首：电台每 5 首刷新一次短期兴趣
  if (currentIndex > state.lastQueueIndex && state.lastQueueIndex >= 0) {
    state.playedSinceRefresh += currentIndex - state.lastQueueIndex
  }
  state.lastQueueIndex = currentIndex
  const refreshProfile = state.playedSinceRefresh >= 5
  if (refreshProfile) state.playedSinceRefresh = 0
  state.breaking = streak > 3
  state.batches += 1
  return {
    breaking: state.breaking,
    skipStreak: streak,
    refreshProfile,
    lastBatchIds: state.lastBatchIds
  }
}

export function noteBatch(ids: string[]): void {
  const state = ensureRadioSession()
  state.lastBatchIds = ids.slice(0, 40)
}

export function radioDebug(): { batches: number; breaking: boolean; skipStreak: number } {
  const state = ensureRadioSession()
  return { batches: state.batches, breaking: state.breaking, skipStreak: skipStreak() }
}
