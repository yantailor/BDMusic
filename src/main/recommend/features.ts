import { fnvHash } from '../../shared/hash'
import type { Song } from '../music/types'
import { createDebouncedWriter, readJson, writeJson } from './persist'
import type {
  AudioFeatureBlock,
  BlockVector,
  FeatureStore,
  LyricFeatureBlock,
  TrackFeatureRecord,
  TrackMetaFeature
} from './types'

/**
 * 歌曲特征库（track_features.json）。
 *
 * - 音频特征来自渲染层的 Web Audio 解码结果（真实信号处理），拿不到音频时整块缺失；
 *   原声度 / 情绪 / 律动是明确标注的代理量，人声有无这类无法可靠计算的特征直接不计入，
 *   绕组向量时按可用块重新分配权重，不拿假值凑数。
 * - 歌词向量是字符二元组 hashing + TF，替代方案里的 sentence-transformers（本机无 Python）。
 * - 曲目特征在首次拿到音频 / 歌词时增量写入，启动时只读文件，不重算全库。
 */

const FILE = 'track_features.json'
/** 特征算法版本：升级后旧的音频块会被丢弃重算 */
export const FEATURE_VERSION = 3

const AUDIO_DIM = 15 + 12
const LYRIC_DIM = 48
const TAG_DIM = 40
const META_DIM = 9

/** 特征库容量上限：超出后淘汰最久未更新的曲目，避免文件无限膨胀 */
const MAX_TRACKS = 6000

/** 各特征块在相似度里的基准权重（缺失块会把权重分给其它块） */
const BLOCK_WEIGHTS = { audio: 0.5, lyric: 0.3, tag: 0.2, meta: 0.05 }

let store: FeatureStore = { version: FEATURE_VERSION, updatedAt: Date.now(), tracks: {} }
let ready: Promise<void> | null = null
/** 分块向量缓存：按记录更新时间失效，避免每次推荐都重算全库向量 */
const vectorCache = new Map<string, BlockVector>()

const writer = createDebouncedWriter(async () => {
  store.updatedAt = Date.now()
  await writeJson(FILE, store)
}, 1200)

export function initFeatures(): Promise<void> {
  if (!ready) {
    ready = readJson<FeatureStore>(FILE, store).then((raw) => {
      const tracks: Record<string, TrackFeatureRecord> = {}
      for (const [id, record] of Object.entries(raw.tracks || {})) {
        if (!record || typeof record !== 'object') continue
        // 版本不一致的音频块作废，歌词与标签仍然可用
        if (record.version !== FEATURE_VERSION) {
          tracks[id] = {
            ...record,
            version: FEATURE_VERSION,
            audio: undefined
          }
          continue
        }
        tracks[id] = record
      }
      store = { version: FEATURE_VERSION, updatedAt: Date.now(), tracks }
    })
  }
  return ready
}

export function flushFeatures(): Promise<void> {
  return writer.flush()
}

export function getFeature(trackId: string): TrackFeatureRecord | undefined {
  return store.tracks[trackId]
}

export function allTrackIds(): string[] {
  return Object.keys(store.tracks)
}

/** 已经有真实音频特征的曲目集合，用于统计特征覆盖率 */
export function hasAudioFeature(trackId: string): boolean {
  return Boolean(store.tracks[trackId]?.audio)
}

function touch(record: TrackFeatureRecord): void {
  record.version = FEATURE_VERSION
  record.updatedAt = Date.now()
  store.tracks[record.id] = record
  vectorCache.delete(record.id)
  trimIfNeeded()
  writer.schedule()
}

function trimIfNeeded(): void {
  const ids = Object.keys(store.tracks)
  if (ids.length <= MAX_TRACKS) return
  const ordered = ids
    .map((id) => ({ id, at: store.tracks[id].updatedAt || 0 }))
    .sort((a, b) => a.at - b.at)
  for (const item of ordered.slice(0, ids.length - MAX_TRACKS)) delete store.tracks[item.id]
}

function baseRecord(song: Pick<Song, 'id' | 'duration'>): TrackFeatureRecord {
  const existing = store.tracks[song.id]
  if (existing) return existing
  return {
    id: song.id,
    version: FEATURE_VERSION,
    updatedAt: Date.now(),
    meta: { duration: Number(song.duration) || 0 }
  }
}

/** 曲目元信息（时长、年份、语种） */
export function upsertMeta(song: Song, extra: { year?: number; language?: TrackMetaFeature['language'] } = {}): void {
  const record = baseRecord(song)
  const meta: TrackMetaFeature = {
    ...record.meta,
    duration: Number(song.duration) || record.meta?.duration || 0
  }
  if (extra.year && Number.isFinite(extra.year) && extra.year > 1900) meta.year = Math.round(extra.year)
  if (extra.language) meta.language = extra.language
  record.meta = meta
  touch(record)
}

export function upsertAudioFeature(trackId: string, audio: AudioFeatureBlock, duration = 0): void {
  const existing = store.tracks[trackId]
  const record: TrackFeatureRecord = existing || {
    id: trackId,
    version: FEATURE_VERSION,
    updatedAt: Date.now(),
    meta: { duration }
  }
  record.audio = audio
  if (!record.meta) record.meta = { duration }
  if (!record.meta.duration && duration) record.meta.duration = duration
  touch(record)
}

export function upsertTags(trackId: string, tags: string[]): void {
  const cleaned = [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))].slice(0, 8)
  if (!cleaned.length) return
  const existing = store.tracks[trackId]
  const record: TrackFeatureRecord = existing || {
    id: trackId,
    version: FEATURE_VERSION,
    updatedAt: Date.now(),
    meta: { duration: 0 }
  }
  const merged = [...new Set([...(record.tags || []), ...cleaned])].slice(0, 8)
  record.tags = merged
  touch(record)
}

export function setCluster(trackId: string, cluster: number): void {
  const record = store.tracks[trackId]
  if (!record || record.cluster === cluster) return
  record.cluster = cluster
}

/** 去掉 LRC 时间轴与元信息，只留正文字符 */
function lyricText(raw: string): string {
  if (!raw) return ''
  const lines: string[] = []
  for (const line of raw.split(/\r?\n/)) {
    const text = line
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/^[\s:：\-–—]+/, '')
      .trim()
    if (!text) continue
    // 「作词 / 作曲」这类信息行不参与语义向量
    if (/^(作词|作曲|编曲|制作人|混音|母带|出品|监制|录音|和声|吉他|贝斯|鼓|弦乐|OP|SP)\s*[:：]/.test(text)) continue
    lines.push(text)
  }
  return lines.join(' ')
}

function detectLanguage(text: string): LyricFeatureBlock['language'] {
  let cjk = 0
  let latin = 0
  for (const char of text) {
    const code = char.codePointAt(0) || 0
    if (code >= 0x4e00 && code <= 0x9fff) cjk += 1
    else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) latin += 1
  }
  if (cjk === 0 && latin === 0) return 'other'
  if (cjk >= latin) return 'zh'
  return latin > cjk * 3 ? 'en' : 'zh'
}

function hashInto(vector: number[], token: string, weight: number, dim: number): void {
  const hash = fnvHash(token)
  const index = hash % dim
  const sign = (hash >>> 16) % 2 === 0 ? 1 : -1
  vector[index] += sign * weight
}

function normalize(vector: number[]): number[] {
  let norm = 0
  for (const value of vector) norm += value * value
  norm = Math.sqrt(norm)
  if (!norm) return vector
  return vector.map((value) => value / norm)
}

/** 歌词正文 -> 向量；没有歌词（纯音乐 / 接口无歌词）返回 undefined，不做伪造 */
export function buildLyricBlock(raw: string): LyricFeatureBlock | undefined {
  const text = lyricText(raw)
  if (text.length < 6) return undefined
  const language = detectLanguage(text)
  const vector = new Array<number>(LYRIC_DIM).fill(0)
  let tokens = 0
  // 中文按「单字 + 二元组」切，英文按单词切；权重 sublinear TF，抑制高频虚词
  const cjkChars: string[] = []
  for (const char of text) {
    const code = char.codePointAt(0) || 0
    if (code >= 0x4e00 && code <= 0x9fff) {
      cjkChars.push(char)
      hashInto(vector, `c:${char}`, 0.6, LYRIC_DIM)
      tokens += 1
    }
  }
  for (let index = 0; index + 1 < cjkChars.length; index += 1) {
    hashInto(vector, `b:${cjkChars[index]}${cjkChars[index + 1]}`, 1, LYRIC_DIM)
    tokens += 1
  }
  for (const word of text.toLowerCase().match(/[a-z]{2,}/g) || []) {
    hashInto(vector, `w:${word}`, 1, LYRIC_DIM)
    tokens += 1
  }
  if (!tokens) return undefined
  return { vector: normalize(vector), tokens, language }
}

export function upsertLyric(trackId: string, raw: string): void {
  const block = buildLyricBlock(raw)
  const existing = store.tracks[trackId]
  if (!block) {
    // 确认没有歌词后仍然记一笔元信息，语种未知留空
    if (existing) {
      existing.meta = { ...existing.meta, duration: existing.meta?.duration || 0 }
      touch(existing)
    }
    return
  }
  const record: TrackFeatureRecord = existing || {
    id: trackId,
    version: FEATURE_VERSION,
    updatedAt: Date.now(),
    meta: { duration: 0 }
  }
  record.lyric = block
  record.meta = { ...record.meta, duration: record.meta?.duration || 0, language: block.language }
  touch(record)
}

function audioVector(audio: AudioFeatureBlock): number[] {
  const bpm = Math.max(0, Math.min(1, audio.bpm / 200))
  const chroma = (audio.chroma || []).slice(0, 12)
  while (chroma.length < 12) chroma.push(0)
  return [
    bpm,
    clamp01(audio.energy),
    clamp01(audio.brightness),
    clamp01(audio.noisiness),
    clamp01(audio.zeroCross),
    clamp01(audio.beatStrength),
    clamp01(audio.onsetDensity),
    clamp01(audio.lowBand),
    clamp01(audio.midBand),
    clamp01(audio.highBand),
    clamp01(audio.dynamicRange),
    clamp01(audio.tempoStability),
    clamp01(audio.valence),
    clamp01(audio.danceability),
    clamp01(audio.acousticness),
    ...chroma.map((value) => clamp01(value) * 0.6)
  ]
}

function metaVector(meta: TrackMetaFeature): number[] {
  const duration = Number(meta.duration) || 0
  const buckets = [
    duration > 0 && duration < 150_000,
    duration >= 150_000 && duration < 210_000,
    duration >= 210_000 && duration < 270_000,
    duration >= 270_000 && duration < 330_000,
    duration >= 330_000
  ].map((hit) => (hit ? 1 : 0))
  const language = meta.language || 'other'
  const langs = [language === 'zh', language === 'en', language === 'other'].map((hit) => (hit ? 1 : 0))
  const year = meta.year ? Math.max(0, Math.min(1, (meta.year - 1970) / 60)) : 0.5
  const vector = [...buckets, ...langs, year]
  return vector.slice(0, META_DIM)
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

export function tagVector(tags: string[]): number[] {
  const vector = new Array<number>(TAG_DIM).fill(0)
  for (const tag of tags) {
    const text = tag.trim()
    if (!text) continue
    hashInto(vector, `t:${text}`, 1, TAG_DIM)
  }
  return normalize(vector)
}

export function composeVector(record: TrackFeatureRecord | undefined): BlockVector {
  if (!record) return {}
  const vector: BlockVector = {}
  if (record.audio) vector.audio = normalize(audioVector(record.audio))
  if (record.lyric) vector.lyric = normalize(record.lyric.vector)
  if (record.tags?.length) {
    const tags = tagVector(record.tags)
    if (tags.some((value) => value !== 0)) vector.tag = tags
  }
  vector.meta = normalize(metaVector(record.meta || { duration: 0 }))
  return vector
}

/** 带缓存的块向量：曲目特征更新时缓存自动失效，召回阶段不会重复构造 */
export function cachedVector(trackId: string): BlockVector {
  const hit = vectorCache.get(trackId)
  if (hit) return hit
  const vector = composeVector(store.tracks[trackId])
  vectorCache.set(trackId, vector)
  return vector
}

export function cosine(a: number[] | undefined, b: number[] | undefined): number | null {
  if (!a || !b || a.length !== b.length || !a.length) return null
  let dot = 0
  let na = 0
  let nb = 0
  for (let index = 0; index < a.length; index += 1) {
    dot += a[index] * b[index]
    na += a[index] * a[index]
    nb += b[index] * b[index]
  }
  if (!na || !nb) return null
  return dot / Math.sqrt(na * nb)
}

/**
 * 分块加权余弦：缺失的块不会参与分母，权重自动分给可用块。
 * confidence 表示可用块权重占比，用于在排序时对「靠估计特征」的候选降权。
 */
export function weightedSimilarity(a: BlockVector, b: BlockVector): { score: number; confidence: number } {
  let total = 0
  let available = 0
  for (const key of ['audio', 'lyric', 'tag', 'meta'] as const) {
    const weight = BLOCK_WEIGHTS[key]
    const value = cosine(a[key], b[key])
    if (value === null) continue
    total += weight * value
    available += weight
  }
  if (!available) return { score: 0, confidence: 0 }
  return { score: Math.max(0, Math.min(1, total / available)), confidence: available }
}

/** 只看音频块的余弦，评估指标里的「音频特征相似度」用它 */
export function audioSimilarity(a: BlockVector, b: BlockVector): number | null {
  return cosine(a.audio, b.audio)
}

/** 把多个向量按权重加权平均，用于画像与歌手中心向量 */
export function averageVectors(items: Array<{ vector: BlockVector; weight: number }>): BlockVector {
  const sums: { audio?: number[]; lyric?: number[]; tag?: number[]; meta?: number[] } = {}
  const weights = { audio: 0, lyric: 0, tag: 0, meta: 0 }
  for (const item of items) {
    const weight = Number.isFinite(item.weight) ? item.weight : 0
    if (weight <= 0) continue
    for (const key of ['audio', 'lyric', 'tag', 'meta'] as const) {
      const source = item.vector[key]
      if (!source) continue
      const target = sums[key] || new Array<number>(source.length).fill(0)
      if (target.length !== source.length) continue
      for (let index = 0; index < source.length; index += 1) target[index] += source[index] * weight
      sums[key] = target
      weights[key] += weight
    }
  }
  const output: BlockVector = {}
  for (const key of ['audio', 'lyric', 'tag', 'meta'] as const) {
    const target = sums[key]
    if (target && weights[key] > 0) output[key] = normalize(target)
  }
  return output
}

/** 曲目标签（真实抓到的歌单标签），供流派多样性约束使用 */
export function trackTags(trackId: string): string[] {
  return store.tracks[trackId]?.tags || []
}
