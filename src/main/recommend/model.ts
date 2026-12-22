import { getEventList, type EventAggregates } from './events'
import { readJson, writeJson } from './persist'
import type { CompletionModelFile } from './types'

/**
 * 完播率预测：本机数据不足时用规则兜底，足够（≥60 个完播 / 跳过样本）后训练
 * 一个纯 TS 的逻辑回归（梯度下降），模型存 completion_model.json。
 * 方案里的 .pkl 在无 Python 环境里换成 JSON 权重，行为等价：只在本地训练与加载。
 */

const FILE = 'completion_model.json'
const MIN_SAMPLES = 60
const EPOCHS = 240
const LEARNING_RATE = 0.18
const L2 = 0.002
const FEATURES = [
  'bias',
  'duration',
  'artistCompletion',
  'artistPlays',
  'trackPlays',
  'trackSkip',
  'hourSin',
  'hourCos',
  'playedRatio'
]

export interface CompletionSignals {
  /** 曲目时长（毫秒） */
  duration: number
  /** 该歌手历史完播率 0~1 */
  artistCompletionRate: number
  /** 该歌手历史播放次数 */
  artistPlays: number
  /** 该曲目历史播放次数 */
  trackPlays: number
  /** 该曲目历史跳过比例 0~1 */
  trackSkipRate: number
  /** 本次已播比例（训练时用，预测时传 0） */
  playedRatio?: number
}

let model: CompletionModelFile = {
  version: 1,
  updatedAt: Date.now(),
  samples: 0,
  weights: [],
  features: FEATURES
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

function featuresOf(signals: CompletionSignals, hour: number): number[] {
  const angle = (Math.max(0, Math.min(23, hour)) / 24) * Math.PI * 2
  return [
    1,
    clamp01(signals.duration / 600_000),
    clamp01(signals.artistCompletionRate),
    clamp01(signals.artistPlays / 50),
    clamp01(signals.trackPlays / 20),
    clamp01(signals.trackSkipRate),
    Math.sin(angle),
    Math.cos(angle),
    clamp01(signals.playedRatio || 0)
  ]
}

function sigmoid(value: number): number {
  if (value >= 0) {
    const exp = Math.exp(-value)
    return 1 / (1 + exp)
  }
  const exp = Math.exp(value)
  return exp / (1 + exp)
}

export async function initModel(): Promise<void> {
  const raw = await readJson<CompletionModelFile>(FILE, model)
  if (Array.isArray(raw.weights) && raw.weights.length === FEATURES.length) {
    model = {
      version: 1,
      updatedAt: Number(raw.updatedAt) || Date.now(),
      samples: Number(raw.samples) || 0,
      weights: raw.weights.map((value) => Number(value) || 0),
      features: FEATURES
    }
  }
}

/** 用行为日志训练：complete = 正样本，skip = 负样本 */
export function trainModel(aggregates: EventAggregates): void {
  const samples: Array<{ x: number[]; y: number }> = []
  const events = getEventList()
  for (const event of events) {
    if (event.event_type !== 'complete' && event.event_type !== 'skip') continue
    const track = aggregates.trackStats[event.track_id]
    const artist = aggregates.artistStats[event.artist.split('/')[0]?.trim() || '']
    const artistTotal = artist ? artist.plays + artist.completes + artist.skips : 0
    const signals: CompletionSignals = {
      duration: track?.lastDuration || 0,
      artistCompletionRate: artistTotal ? (artist?.completes || 0) / artistTotal : 0.5,
      artistPlays: artist?.plays || 0,
      trackPlays: track?.plays || 0,
      trackSkipRate:
        track && track.plays + track.skips > 0 ? track.skips / (track.plays + track.skips) : 0,
      playedRatio: event.completion_rate
    }
    samples.push({
      x: featuresOf(signals, new Date(event.timestamp).getHours()),
      y: event.event_type === 'complete' ? 1 : 0
    })
  }

  if (samples.length < MIN_SAMPLES) {
    // 数据不够时明确标记未训练，预测走规则
    if (model.samples !== 0) {
      model = { ...model, samples: 0, weights: [] }
      void writeJson(FILE, model)
    }
    return
  }

  let weights = new Array<number>(FEATURES.length).fill(0)
  weights[0] = 0.1
  for (let epoch = 0; epoch < EPOCHS; epoch += 1) {
    const gradient = new Array<number>(FEATURES.length).fill(0)
    for (const sample of samples) {
      let score = 0
      for (let index = 0; index < weights.length; index += 1) score += weights[index] * sample.x[index]
      const error = sigmoid(score) - sample.y
      for (let index = 0; index < weights.length; index += 1) gradient[index] += error * sample.x[index]
    }
    for (let index = 0; index < weights.length; index += 1) {
      const penalty = index === 0 ? 0 : L2 * weights[index]
      weights[index] -= LEARNING_RATE * (gradient[index] / samples.length + penalty)
    }
  }

  model = { version: 1, updatedAt: Date.now(), samples: samples.length, weights, features: FEATURES }
  void writeJson(FILE, model)
}

export function predictCompletion(signals: CompletionSignals): number {
  if (model.samples >= MIN_SAMPLES && model.weights.length === FEATURES.length) {
    const x = featuresOf(signals, new Date().getHours())
    let score = 0
    for (let index = 0; index < model.weights.length; index += 1) score += model.weights[index] * x[index]
    return clamp01(sigmoid(score))
  }
  // 规则兜底：喜欢过的歌手、没被反复跳过的歌预测值更高；陌生歌手给保守先验
  const durationPenalty = Math.min(1, Math.max(0, (signals.duration - 300_000) / 300_000)) * 0.15
  const value =
    0.2 + signals.artistCompletionRate * 0.45 - signals.trackSkipRate * 0.3 + (1 - durationPenalty) * 0.08
  return clamp01(value)
}

export function modelSummary(): { samples: number; trained: boolean } {
  return { samples: model.samples, trained: model.samples >= MIN_SAMPLES }
}
