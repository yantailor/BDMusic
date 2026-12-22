import { getConfig, pathStat, RECOMMEND_PATHS, saveConfigSoon } from './config'
import { createDebouncedWriter, readJson, writeJson } from './persist'
import type { MetricsFile, RecallPath, RecommendMetrics } from './types'

/**
 * 本地评估与反馈闭环（recommend_metrics.json + recommend_config.json）：
 * - 每次推荐后计算歌手多样性 / 新颖度 / 共现命中 / 特征相似度中位数并留档
 * - 记录每路召回的曝光与点击（完播、喜欢算点击）；连续 3 天点击率低于 5% 自动降权 20%
 */

const FILE = 'recommend_metrics.json'
const IMPRESSION_TTL = 24 * 3600 * 1000
const MAX_IMPRESSION_TRACKS = 3000
/** 曝光太少的一天不参与降权判断，避免样本过小误伤 */
const MIN_IMPRESSIONS_FOR_DECAY = 20

let file: MetricsFile = { version: 1, updatedAt: Date.now(), latest: null, history: [] }
let impressionMap = new Map<string, { paths: RecallPath[]; at: number }>()
let ready: Promise<void> | null = null

const writer = createDebouncedWriter(async () => {
  file.updatedAt = Date.now()
  await writeJson(FILE, file)
}, 2000)

export function todayKey(date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(date)
}

export function initMetrics(): Promise<void> {
  if (!ready) {
    ready = readJson<MetricsFile>(FILE, file).then((raw) => {
      file = {
        version: 1,
        updatedAt: Date.now(),
        latest: raw.latest || null,
        history: Array.isArray(raw.history) ? raw.history.slice(-30) : []
      }
      rollupDay()
    })
  }
  return ready
}

export function flushMetrics(): Promise<void> {
  return writer.flush()
}

/** 记录一次曝光：trackId 归属哪几路召回，24 小时内的事件命中算作该路点击 */
export function noteImpressions(byPath: Partial<Record<RecallPath | 'discovery', string[]>>): void {
  const now = Date.now()
  for (const path of RECOMMEND_PATHS) {
    const ids = byPath[path]
    if (!ids?.length) continue
    const stat = pathStat(path, todayKey())
    stat.impressions += ids.length
  }
  for (const [path, ids] of Object.entries(byPath) as Array<[RecallPath | 'discovery', string[]]>) {
    if (path === 'discovery') continue
    for (const id of ids) {
      const existing = impressionMap.get(id)
      if (existing) {
        if (!existing.paths.includes(path)) existing.paths.push(path)
        existing.at = now
      } else {
        impressionMap.set(id, { paths: [path], at: now })
      }
    }
  }
  if (impressionMap.size > MAX_IMPRESSION_TRACKS) {
    const ordered = [...impressionMap.entries()].sort((a, b) => a[1].at - b[1].at)
    for (const [id] of ordered.slice(0, impressionMap.size - MAX_IMPRESSION_TRACKS)) impressionMap.delete(id)
  }
  saveConfigSoon()
}

/** 完播 / 喜欢：给最近 24 小时内推过这首歌的召回路径记一次点击 */
export function noteClick(trackId: string): void {
  const hit = impressionMap.get(trackId)
  if (!hit) return
  if (Date.now() - hit.at > IMPRESSION_TTL) {
    impressionMap.delete(trackId)
    return
  }
  for (const path of hit.paths) pathStat(path, todayKey()).clicks += 1
  saveConfigSoon()
}

/** 跨天结算：按点击率调整各路召回权重 */
export function rollupDay(): void {
  const config = getConfig()
  const today = todayKey()
  for (const path of RECOMMEND_PATHS) {
    const stat = pathStat(path, today)
    if (stat.day === today) continue
    if (stat.impressions >= MIN_IMPRESSIONS_FOR_DECAY) {
      const ctr = stat.clicks / stat.impressions
      if (ctr < config.decay.ctr) {
        stat.lowDays += 1
        if (stat.lowDays >= config.decay.lowDays) {
          config.recallWeights[path] = Math.max(0.05, config.recallWeights[path] * config.decay.factor)
          stat.lowDays = 0
          stat.disabled = config.recallWeights[path] <= 0.05
        }
      } else {
        stat.lowDays = 0
        stat.disabled = false
      }
    }
    stat.day = today
    stat.impressions = 0
    stat.clicks = 0
  }
  saveConfigSoon()
}

export function recordMetrics(metrics: RecommendMetrics, reason: string): void {
  file.latest = metrics
  file.history.push({ at: Date.now(), metrics, reason })
  if (file.history.length > 30) file.history = file.history.slice(-30)
  writer.schedule()
}

export function latestMetrics(): RecommendMetrics | null {
  return file.latest
}

function median(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** 离线指标：全部基于本次结果与本地历史计算，不依赖服务端上报 */
export function evaluate(options: {
  tracks: Array<{ id: string; artists: string[]; audioSim: number | null; hasAudioFeature: boolean }>
  knownArtists: Set<string>
  cooccurrenceCounts: number[]
  coldStart: boolean
}): RecommendMetrics {
  const { tracks, knownArtists, cooccurrenceCounts, coldStart } = options
  if (!tracks.length) {
    return {
      artistDiversity: 0,
      novelty: 0,
      cooccurrenceHit: 0,
      audioSimilarityMedian: 0,
      featureCoverage: 0,
      coldStart
    }
  }
  const artists = new Set<string>()
  let unseenArtists = 0
  let withAudio = 0
  const audioSims: number[] = []
  for (const track of tracks) {
    const primary = track.artists[0] || '未知歌手'
    artists.add(primary)
    if (!knownArtists.has(primary)) unseenArtists += 1
    if (track.hasAudioFeature) withAudio += 1
    if (typeof track.audioSim === 'number') audioSims.push(track.audioSim)
  }
  const coocHits = cooccurrenceCounts.filter((value) => value > 0).length
  return {
    artistDiversity: artists.size,
    novelty: unseenArtists / tracks.length,
    cooccurrenceHit: coocHits / tracks.length,
    audioSimilarityMedian: median(audioSims),
    featureCoverage: withAudio / tracks.length,
    coldStart
  }
}
