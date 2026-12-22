import { createDebouncedWriter, readJson, writeJson } from './persist'
import type { PathStat, RecallPath, RecommendConfigFile } from './types'

/**
 * 可调权重全部集中在 recommend_config.json：启动读入，运行期只改内存，
 * 退出或变更后合并写回；自动降权与手动重置都作用在这份文件上。
 */

const FILE = 'recommend_config.json'

export const RECOMMEND_PATHS: RecallPath[] = ['i2i', 'cooccurrence', 'artist', 'mood']

/** 自动降权后的权重下限：保留一点点该路召回，避免被彻底关死 */
const MIN_PATH_WEIGHT = 0.12

export function defaultConfig(): RecommendConfigFile {
  return {
    version: 1,
    updatedAt: Date.now(),
    recallWeights: { i2i: 0.4, cooccurrence: 0.3, artist: 0.2, mood: 0.1 },
    coarseWeights: { similarity: 0.4, cooccurrence: 0.3, artist: 0.2, mood: 0.1 },
    novelty: { knownArtist: 0.6, unknownArtist: 1 },
    diversity: { perArtist: 2, perGenre: 8 },
    limits: {
      i2i: 50,
      cooccurrence: 30,
      artist: 10,
      mood: 30,
      coarse: 140,
      fine: 40,
      final: 20
    },
    fineRank: { completion: 0.55, discovery: 0.25, similarity: 0.2 },
    coldStart: { threshold: 10, i2i: 0.5, hot: 0.3, random: 0.2 },
    // 「不喜欢」降权幅度：同歌手直接乘 (1-0.35)，与负向画像相似的候选最高乘 (1-0.5)
    dislike: { sameArtist: 0.35, similar: 0.5 },
    decay: { ctr: 0.05, lowDays: 3, factor: 0.8 },
    pathStats: {}
  }
}

let config: RecommendConfigFile = defaultConfig()
let ready: Promise<void> | null = null

const writer = createDebouncedWriter(async () => {
  config.updatedAt = Date.now()
  await writeJson(FILE, config)
}, 800)

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function mergeWeightBlock<T extends Record<string, number>>(raw: unknown, base: T): T {
  const record = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const output: Record<string, number> = { ...base }
  for (const key of Object.keys(base)) {
    output[key] = num(record[key], base[key])
  }
  return output as T
}

function sanitize(raw: RecommendConfigFile): RecommendConfigFile {
  const base = defaultConfig()
  const record = (raw || {}) as Partial<RecommendConfigFile>
  return {
    version: base.version,
    updatedAt: Date.now(),
    recallWeights: mergeWeightBlock(record.recallWeights, base.recallWeights),
    coarseWeights: mergeWeightBlock(record.coarseWeights, base.coarseWeights),
    novelty: mergeWeightBlock(record.novelty, base.novelty),
    diversity: mergeWeightBlock(record.diversity, base.diversity),
    limits: mergeWeightBlock(record.limits, base.limits),
    fineRank: mergeWeightBlock(record.fineRank, base.fineRank),
    coldStart: mergeWeightBlock(record.coldStart, base.coldStart),
    dislike: mergeWeightBlock(record.dislike, base.dislike),
    decay: mergeWeightBlock(record.decay, base.decay),
    pathStats: record.pathStats && typeof record.pathStats === 'object' ? record.pathStats : {}
  }
}

export function initConfig(): Promise<void> {
  if (!ready) {
    ready = readJson<RecommendConfigFile>(FILE, defaultConfig()).then((raw) => {
      config = sanitize(raw)
    })
  }
  return ready
}

export function getConfig(): RecommendConfigFile {
  return config
}

export function saveConfigSoon(): void {
  writer.schedule()
}

export function flushConfig(): Promise<void> {
  return writer.flush()
}

export async function resetConfig(): Promise<RecommendConfigFile> {
  config = defaultConfig()
  await writeJson(FILE, config)
  return config
}

/** 当前生效的召回权重：自动降权后低于下限时按下限算 */
export function effectiveRecallWeights(): Record<RecallPath, number> {
  const output = { i2i: 0, cooccurrence: 0, artist: 0, mood: 0 }
  for (const path of RECOMMEND_PATHS) {
    output[path] = Math.max(MIN_PATH_WEIGHT, config.recallWeights[path])
  }
  return output
}

export function pathStat(path: RecallPath, day: string): PathStat {
  const existing = config.pathStats[path]
  if (existing) return existing
  const created: PathStat = { impressions: 0, clicks: 0, day, lowDays: 0, disabled: false }
  config.pathStats[path] = created
  return created
}
