import { tagsOf } from './catalog'
import { styleKey } from './cluster'
import { effectiveRecallWeights } from './config'
import { trackTags, weightedSimilarity } from './features'
import { predictCompletion } from './model'
import type { RecallCandidate } from './recall'
import type { BlockVector, RecommendConfigFile, RecommendProfile } from './types'

/**
 * 排序层：
 * - 粗排：四路召回合并去重后按「相似度 / 共现 / 歌手扩展 / 短期情绪」加权，
 *   再乘新颖度系数（听过的歌手 ×0.6，从没听过的 ×1）压制「只推熟歌手」。
 * - 负反馈：「不喜欢」过的歌手、以及与负向画像相似的候选按配置幅度降权（跨歌手同样生效）。
 * - 精排：预测完播率 + 发现价值（低播放次数加分）+ 粗排分。
 * - 多样性：同歌手最多 2 首、同风格最多 8 首，硬性在代码里执行，不依赖模型。
 */

export interface RankContext {
  config: RecommendConfigFile
  profile: RecommendProfile
  playCounts: Map<string, number>
  maxPlayCount: number
  knownArtists: Set<string>
  /** 曲目特征向量：计算「与不喜欢画像的相似度」用 */
  vectorOf: (trackId: string) => BlockVector
  /** 负向画像（不喜欢曲目的特征均值），没有不喜欢记录时为 null */
  negativeVector: BlockVector | null
  /** 有过不喜欢记录的歌手 */
  dislikedArtists: Set<string>
  /** 收藏专辑 / 关注歌手带来的艺人倾斜（0 表示没有该信号） */
  artistAffinity: (artistName: string) => number
}

export interface RankedCandidate {
  candidate: RecallCandidate
  coarse: number
  fine: number
  completion: number
  discoveryValue: number
}

function primaryArtistName(candidate: RecallCandidate): string {
  return candidate.song.artists[0]?.name || '未知歌手'
}

function completionSignals(ctx: RankContext, candidate: RecallCandidate, playedRatio = 0): {
  duration: number
  artistCompletionRate: number
  artistPlays: number
  trackPlays: number
  trackSkipRate: number
  playedRatio: number
} {
  const artistName = primaryArtistName(candidate)
  const artist = ctx.profile.artistStats[artistName]
  const track = ctx.profile.trackStats[candidate.song.id]
  const artistTotal = artist ? artist.plays + artist.completes + artist.skips : 0
  const trackTotal = track ? track.plays + track.skips : 0
  return {
    duration: candidate.song.duration || 0,
    // 没有该歌手历史时给中性先验 0.55，而不是把它当成「必跳过」
    artistCompletionRate: artistTotal ? artist.completes / Math.max(1, artist.plays) : 0.55,
    artistPlays: artist?.plays || 0,
    trackPlays: track?.plays || 0,
    trackSkipRate: trackTotal ? track.skips / trackTotal : 0,
    playedRatio
  }
}

/**
 * 「不喜欢」降权：同一歌手直接按配置幅度压低；与负向画像越像压得越多。
 * 跨歌手同样生效——同一个风格 / 情绪再来一遍一样会被压下去。
 */
function dislikePenalty(ctx: RankContext, candidate: RecallCandidate): number {
  const { dislike } = ctx.config
  let penalty = 1
  if (ctx.dislikedArtists.has(primaryArtistName(candidate))) {
    penalty *= Math.max(0, 1 - dislike.sameArtist)
  }
  if (ctx.negativeVector && Object.keys(ctx.negativeVector).length) {
    const vector = ctx.vectorOf(candidate.song.id)
    if (Object.keys(vector).length) {
      const { score } = weightedSimilarity(vector, ctx.negativeVector)
      // 相似度超过 0.5 才开始降权，越接近降得越多（最多 dislike.similar）
      if (score > 0.5) {
        penalty *= Math.max(0, 1 - dislike.similar * Math.min(1, (score - 0.5) / 0.5))
      }
    }
  }
  return penalty
}

/** 粗排：返回按分数倒序的候选，截断到 coarse 上限 */export function coarseRank(candidates: RecallCandidate[], ctx: RankContext): RankedCandidate[] {
  const config = ctx.config
  const recall = effectiveRecallWeights()
  const weights = config.coarseWeights
  const ranked: RankedCandidate[] = []

  for (const candidate of candidates) {
    const parts: Array<{ score: number; weight: number }> = []
    if (candidate.paths.i2i) parts.push({ score: candidate.similarity, weight: weights.similarity * recall.i2i })
    if (candidate.paths.cooccurrence) {
      parts.push({ score: candidate.cooccurrence, weight: weights.cooccurrence * recall.cooccurrence })
    }
    if (candidate.paths.artist) parts.push({ score: candidate.artistScore, weight: weights.artist * recall.artist })
    if (candidate.paths.mood) parts.push({ score: candidate.moodSimilarity, weight: weights.mood * recall.mood })
    // 发现流没有对应粗排维度，给一个很小的固定权重
    if (!parts.length) parts.push({ score: candidate.paths.discovery || 0.4, weight: 0.06 })

    let totalWeight = 0
    let sum = 0
    for (const part of parts) {
      totalWeight += part.weight
      sum += part.score * part.weight
    }
    const base = totalWeight > 0 ? sum / totalWeight : 0
    const known = ctx.knownArtists.has(primaryArtistName(candidate))
    const novelty = known ? config.novelty.knownArtist : config.novelty.unknownArtist
    const confidence = 0.8 + 0.2 * Math.max(0, Math.min(1, candidate.confidence))
    // 收藏专辑 / 关注歌手只做轻微倾斜（最多 +28%），不改变原有的相似度与新颖度结构
    const affinity = 1 + ctx.artistAffinity(primaryArtistName(candidate))
    const coarse = base * novelty * confidence * dislikePenalty(ctx, candidate) * affinity

    const plays = ctx.playCounts.get(candidate.song.id) || 0
    const raw =
      ctx.maxPlayCount > 0 ? 1 - Math.log1p(plays) / Math.log1p(ctx.maxPlayCount + 1) : 1
    // 发现价值只对「本地已有行为依据」的候选全额生效；
    // 纯发现流候选本来就没有历史，过高的发现分会把风格相近的歌挤下去
    const hasLocalSignal = Boolean(
      candidate.paths.i2i || candidate.paths.cooccurrence || candidate.paths.artist || candidate.paths.mood
    )
    const discoveryValue = hasLocalSignal ? raw : raw * 0.5
    const completion = predictCompletion(completionSignals(ctx, candidate))
    ranked.push({ candidate, coarse, fine: coarse, completion, discoveryValue })
  }

  return ranked.sort((a, b) => b.coarse - a.coarse).slice(0, config.limits.coarse)
}

/** 精排：完播预测 + 发现价值 + 粗排分，取 fine 上限 */
export function fineRank(ranked: RankedCandidate[], ctx: RankContext): RankedCandidate[] {
  const weights = ctx.config.fineRank
  const scored = ranked.map((item) => {
    const completion = predictCompletion(completionSignals(ctx, item.candidate))
    const fine =
      weights.completion * completion + weights.discovery * item.discoveryValue + weights.similarity * item.coarse
    return { ...item, completion, fine }
  })
  return scored.sort((a, b) => b.fine - a.fine).slice(0, ctx.config.limits.fine)
}

/**
 * 多样性约束：按精排顺序贪心取歌，同歌手最多 perArtist 首、
 * 同风格（真实歌单标签 / 本地风格簇）最多 perGenre 首。
 * 风格拿不到（既没有歌单标签也没完成聚类）时不做流派限制——宁可放开，也不按「未知」硬卡。
 */
export function applyDiversity(ranked: RankedCandidate[], limit: number, config: RecommendConfigFile): RankedCandidate[] {
  const { perArtist, perGenre } = config.diversity
  const artistCount = new Map<string, number>()
  const styleCount = new Map<string, number>()
  const output: RankedCandidate[] = []

  for (const item of ranked) {
    if (output.length >= limit) break
    const artist = primaryArtistName(item.candidate)
    const tags = trackTags(item.candidate.song.id)
    const key = styleKey(item.candidate.song.id, tags.length ? tags : tagsOf(item.candidate.song.id))
    const artistUsed = artistCount.get(artist) || 0
    if (artistUsed >= perArtist) continue
    if (key !== 'unknown' && (styleCount.get(key) || 0) >= perGenre) continue
    artistCount.set(artist, artistUsed + 1)
    if (key !== 'unknown') styleCount.set(key, (styleCount.get(key) || 0) + 1)
    output.push(item)
  }
  return output
}

/** 完整排序：粗排 → 精排 → 多样性，返回最终曲目 */
export function rankCandidates(candidates: RecallCandidate[], ctx: RankContext): RankedCandidate[] {
  const coarse = coarseRank(candidates, ctx)
  const fine = fineRank(coarse, ctx)
  return applyDiversity(fine, ctx.config.limits.final, ctx.config)
}
