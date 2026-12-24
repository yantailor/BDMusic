import { computeAggregates, dislikedTrackIds as dislikeEventIds, recentPlayedTrackIds } from './events'
import { collectionTrackWeights } from './collections'
import { averageVectors, composeVector, getFeature } from './features'
import { createDebouncedWriter, readJson, writeJson } from './persist'
import type { BlockVector, RecommendProfile } from './types'

/**
 * 用户画像（user_profile.json）：
 * - 长期偏好向量 = 各曲目特征向量的加权平均（like > complete > play > skip 递减）
 * - 短期兴趣向量 = 最近 24 小时 / 最近 20 次播放的曲目特征均值
 * - 负向画像 = 「不喜欢」曲目的特征均值，与它相似的候选会被降权
 * - 歌手偏好集合 = 完播 / 收藏过的歌手，供歌手扩展召回使用
 */

const FILE = 'user_profile.json'
/** 参与长期画像的曲目上限：只取行为权重最高的这些，避免每次全量重算 */
const LONG_TERM_TRACKS = 400
/** 负向画像最多保留多少首不喜欢（更早的仍然硬性排除，只是不进向量） */
const MAX_DISLIKES = 200

function emptyProfile(): RecommendProfile {
  return {
    version: 1,
    updatedAt: Date.now(),
    longVector: null,
    shortVector: null,
    negativeVector: null,
    dislikedTrackIds: [],
    dislikedClearedAt: 0,
    artistStats: {},
    trackStats: {},
    totalCompletes: 0,
    totalPlays: 0
  }
}

let profile: RecommendProfile = emptyProfile()
let ready: Promise<void> | null = null

const writer = createDebouncedWriter(async () => {
  profile.updatedAt = Date.now()
  await writeJson(FILE, profile)
}, 2000)

export function initProfile(): Promise<void> {
  if (!ready) {
    ready = readJson<RecommendProfile>(FILE, profile).then((raw) => {
      profile = {
        version: 1,
        updatedAt: Date.now(),
        longVector: raw.longVector || null,
        shortVector: raw.shortVector || null,
        negativeVector: raw.negativeVector || null,
        dislikedTrackIds: Array.isArray(raw.dislikedTrackIds) ? raw.dislikedTrackIds.slice(0, MAX_DISLIKES) : [],
        dislikedClearedAt: Number(raw.dislikedClearedAt) || 0,
        artistStats: raw.artistStats && typeof raw.artistStats === 'object' ? raw.artistStats : {},
        trackStats: raw.trackStats && typeof raw.trackStats === 'object' ? raw.trackStats : {},
        totalCompletes: Number(raw.totalCompletes) || 0,
        totalPlays: Number(raw.totalPlays) || 0
      }
    })
  }
  return ready
}

export function getProfile(): RecommendProfile {
  return profile
}

export function getTrackStat(trackId: string): RecommendProfile['trackStats'][string] | undefined {
  return profile.trackStats[trackId]
}

export function getArtistScore(artistName: string): number {
  return profile.artistStats[artistName]?.score || 0
}

export function topArtists(limit = 5): Array<{ name: string; score: number }> {
  return Object.values(profile.artistStats)
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || b.lastPlayedAt - a.lastPlayedAt)
    .slice(0, limit)
    .map((item) => ({ name: item.name, score: item.score }))
}

export function knownArtistNames(): Set<string> {
  return new Set(Object.keys(profile.artistStats))
}

function longTermWeights(): Array<{ id: string; weight: number }> {
  const weights = new Map<string, number>()
  for (const [id, stat] of Object.entries(profile.trackStats)) {
    // 「不喜欢」是强负向：权重直接压到 0 以下，不参与正向画像
    const weight = stat.likes * 1 + stat.completes * 0.8 + stat.plays * 0.5 - stat.skips * 0.15 - stat.dislikes * 2
    if (weight <= 0) continue
    weights.set(id, weight)
  }
  // 收藏专辑的曲目：低于单曲喜欢（like = 1），已有行为权重的曲目取较大值，不重复叠加
  for (const [id, weight] of collectionTrackWeights()) {
    if (!weights.has(id)) weights.set(id, weight)
  }
  return [...weights.entries()]
    .map(([id, weight]) => ({ id, weight }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, LONG_TERM_TRACKS)
}

function vectorFor(trackId: string): BlockVector {
  return composeVector(getFeature(trackId))
}

function buildLongVector(): BlockVector | null {
  const items = longTermWeights()
    .map((item) => ({ vector: vectorFor(item.id), weight: item.weight }))
    .filter((item) => Object.keys(item.vector).length > 0)
  if (!items.length) return null
  return averageVectors(items)
}

function buildShortVector(): BlockVector | null {
  const ids = recentPlayedTrackIds(20)
  const items = ids
    .map((id, index) => ({ vector: vectorFor(id), weight: 1 / (1 + index * 0.15) }))
    .filter((item) => Object.keys(item.vector).length > 0)
  if (!items.length) return null
  return averageVectors(items)
}

/** 负向画像：不喜欢曲目的特征均值（一首都没有时为 null） */
function buildNegativeVector(ids: string[]): BlockVector | null {
  const items = ids
    .slice(0, MAX_DISLIKES)
    .map((id) => ({ vector: vectorFor(id), weight: 1 }))
    .filter((item) => Object.keys(item.vector).length > 0)
  if (!items.length) return null
  return averageVectors(items)
}

/** 重算画像：启动时、批量行为写入后、以及电台每 5 首都会触发 */
export function recomputeProfile(): void {
  const aggregates = computeAggregates()
  profile.trackStats = aggregates.trackStats
  profile.artistStats = aggregates.artistStats
  profile.totalCompletes = aggregates.totalCompletes
  profile.totalPlays = aggregates.totalPlays
  profile.dislikedTrackIds = dislikeEventIds(profile.dislikedClearedAt).slice(0, MAX_DISLIKES)
  profile.negativeVector = buildNegativeVector(profile.dislikedTrackIds)
  profile.longVector = buildLongVector()
  profile.shortVector = buildShortVector()
  profile.updatedAt = Date.now()
  writer.schedule()
}

/** 当前生效的负向画像与不喜欢曲目 */
export function negativeVector(): BlockVector | null {
  return profile.negativeVector
}

export function dislikedTrackIds(): Set<string> {
  return new Set(profile.dislikedTrackIds)
}

/** 有不喜欢记录的歌手：排序时同歌手候选整体降权 */
export function dislikedArtists(): Set<string> {
  const output = new Set<string>()
  for (const stat of Object.values(profile.artistStats)) {
    if (stat.dislikes > 0) output.add(stat.name)
  }
  return output
}

export function dislikeCount(): number {
  return profile.dislikedTrackIds.length
}

/** 清除不喜欢记录（行为日志保留，仅以时间点切断），并立即刷新负向画像 */
export function clearDislikes(): void {
  profile.dislikedClearedAt = Date.now()
  profile.dislikedTrackIds = []
  profile.negativeVector = null
  writer.schedule()
  recomputeProfile()
}

/** 短期向量可以单独刷新（电台每 5 首重算，不必等长期统计） */
export function refreshShortVector(): BlockVector | null {
  profile.shortVector = buildShortVector()
  profile.updatedAt = Date.now()
  writer.schedule()
  return profile.shortVector
}

export function flushProfile(): Promise<void> {
  return writer.flush()
}
