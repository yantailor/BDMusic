import type { Song } from '../music/types'
import { artistTrackCount, allSongs, getSong, primaryArtist, tagsOf } from './catalog'
import { normalizedStrength, relatedTracks } from './cooccurrence'
import { cachedVector, getFeature, hasAudioFeature, weightedSimilarity, audioSimilarity, averageVectors } from './features'
import { topArtists, getProfile } from './profile'
import { collectedAlbumArtists, followedArtistNames } from './collections'
import type { BlockVector, RecallPath, TrackPlayStat } from './types'
import * as online from './online'

/**
 * 召回层：多路并行，全部在内存里算。
 *
 * 1. i2i           —— 种子歌曲在特征矩阵里的余弦近邻（硬性排除同歌手）
 * 2. cooccurrence  —— 本地序列共现（替代协同过滤）
 * 3. artist        —— 相似歌手扩展（跨歌手，权重最低，只作补充）
 * 4. mood          —— 短期兴趣向量的近邻（近期频繁 skip 时提升优先级）
 * 5. discovery     —— 在线发现流，保证冷启动与「从没听过的歌手」占比
 */

export interface RecallCandidate {
  song: Song
  /** 各路的原始分（0~1），参与粗排 */
  paths: Partial<Record<RecallPath | 'discovery', number>>
  /** 与 i2i 种子（或当前播放）的综合相似度 */
  similarity: number
  /** 与种子的音频块余弦，用于本地评估指标 */
  audioSim: number | null
  /** 短期兴趣相似度 */
  moodSimilarity: number
  /** 共现强度 */
  cooccurrence: number
  /** 歌手扩展得分 */
  artistScore: number
  /** 特征可用度 0~1：真实音频 / 歌词特征越高，估计值越低 */
  confidence: number
  /** 是否有真实音频特征（不是歌手中心向量估计） */
  realAudio: boolean
}

export interface RecallContext {
  songs: Map<string, Song>
  /** 只有真实特征（音频 / 歌词 / 标签）的曲目参与向量检索 */
  trackVectors: Map<string, BlockVector>
  /** 歌手中心向量：由该歌手已有真实特征的曲目平均而来 */
  artistCentroids: Map<string, BlockVector>
  trackStats: Record<string, TrackPlayStat>
  knownArtists: Set<string>
}

function emptyCandidate(song: Song): RecallCandidate {
  return {
    song,
    paths: {},
    similarity: 0,
    audioSim: null,
    moodSimilarity: 0,
    cooccurrence: 0,
    artistScore: 0,
    confidence: 0,
    realAudio: false
  }
}

/** 每次推荐构建一次召回上下文：曲目向量 / 歌手中心 / 播放统计 */
export function buildRecallContext(): RecallContext {
  const songs = new Map<string, Song>()
  const trackVectors = new Map<string, BlockVector>()
  const artistBuckets = new Map<string, Array<{ vector: BlockVector; weight: number }>>()

  for (const song of allSongs()) {
    songs.set(song.id, song)
    const vector = cachedVector(song.id)
    if (!Object.keys(vector).length) continue
    const record = getFeature(song.id)
    // 只有带真实音频或歌词的向量才当检索主体，纯元信息向量不参与 i2i
    if (!record?.audio && !record?.lyric && !record?.tags?.length) continue
    trackVectors.set(song.id, vector)
    const primary = primaryArtist(song)
    const bucket = artistBuckets.get(primary) || []
    bucket.push({ vector, weight: record.audio ? 1 : 0.5 })
    artistBuckets.set(primary, bucket)
  }

  const artistCentroids = new Map<string, BlockVector>()
  for (const [artist, bucket] of artistBuckets) {
    artistCentroids.set(artist, averageVectors(bucket))
  }

  const profile = getProfile()
  return {
    songs,
    trackVectors,
    artistCentroids,
    trackStats: profile.trackStats,
    knownArtists: new Set(Object.keys(profile.artistStats))
  }
}

function seedVectorOf(ctx: RecallContext, trackId: string | undefined): BlockVector | null {
  if (!trackId) return null
  const vector = ctx.trackVectors.get(trackId) || cachedVector(trackId)
  return Object.keys(vector).length ? vector : null
}

function mergeCandidate(
  output: Map<string, RecallCandidate>,
  song: Song,
  path: RecallPath | 'discovery',
  pathScore: number,
  extra: { similarity?: number; audioSim?: number | null; realAudio?: boolean; confidence?: number }
): void {
  const existing = output.get(song.id)
  const candidate = existing || emptyCandidate(song)
  candidate.paths[path] = Math.max(candidate.paths[path] || 0, pathScore)
  if (typeof extra.similarity === 'number') candidate.similarity = Math.max(candidate.similarity, extra.similarity)
  if (typeof extra.audioSim === 'number') {
    candidate.audioSim = Math.max(candidate.audioSim ?? -1, extra.audioSim)
  }
  if (extra.realAudio) candidate.realAudio = true
  if (typeof extra.confidence === 'number') candidate.confidence = Math.max(candidate.confidence, extra.confidence)
  output.set(song.id, candidate)
}

/**
 * 2.1 歌曲相似度召回：种子 = 最近一次 complete / like 的歌曲。
 * 同歌手硬性排除（该歌手在曲库只有这一首时保留），这是解决「清一色同歌手」的关键。
 */
export function recallI2i(
  ctx: RecallContext,
  seedIds: string[],
  excludeIds: Set<string>,
  limit: number
): RecallCandidate[] {
  const output = new Map<string, RecallCandidate>()
  seedIds.slice(0, 5).forEach((seedId, seedIndex) => {
    const seedVector = seedVectorOf(ctx, seedId)
    const seedSong = ctx.songs.get(seedId) || getSong(seedId)
    if (!seedVector || !seedSong) return
    const seedArtist = primaryArtist(seedSong)
    const allowSameArtist = artistTrackCount(seedArtist) <= 1
    // 当前播放的歌权重最高，其余最近完播的种子按 0.85 递减；
    // 第 4-5 个种子（收藏专辑的曲目）权重再低一档，保证不会盖过正在听与刚听完的歌
    const seedWeight = seedIndex === 0 ? 1 : seedIndex <= 2 ? 0.85 : 0.7

    for (const [id, vector] of ctx.trackVectors) {
      if (id === seedId || excludeIds.has(id)) continue
      const song = ctx.songs.get(id)
      if (!song) continue
      if (!allowSameArtist && song.artists.some((artist) => artist.name === seedArtist)) continue
      const { score, confidence } = weightedSimilarity(vector, seedVector)
      if (score <= 0) continue
      mergeCandidate(output, song, 'i2i', score * seedWeight, {
        similarity: score * seedWeight,
        audioSim: audioSimilarity(vector, seedVector),
        realAudio: hasAudioFeature(id),
        confidence
      })
    }
  })
  return [...output.values()]
    .sort((a, b) => (b.paths.i2i || 0) - (a.paths.i2i || 0))
    .slice(0, limit)
}

/** 2.2 序列共现召回：优先「没听过」或「常被跳过」的曲目 */
export function recallCooccurrence(
  ctx: RecallContext,
  seedIds: string[],
  recentIds: string[],
  excludeIds: Set<string>,
  limit: number
): RecallCandidate[] {
  const output = new Map<string, RecallCandidate>()
  const related = relatedTracks([...new Set([...seedIds, ...recentIds])].slice(0, 8), limit * 3)
  for (const item of related) {
    if (excludeIds.has(item.id)) continue
    const song = ctx.songs.get(item.id) || getSong(item.id)
    if (!song) continue
    const stat = ctx.trackStats[item.id]
    // 播放过但常被 skip、或从没播过：更适合作为共现召回的结果
    const boost = !stat || stat.plays === 0 ? 1.15 : stat.skips > stat.completes ? 1.1 : 1
    const score = Math.min(1, normalizedStrength(item.count) * boost)
    const candidate = emptyCandidate(song)
    candidate.paths.cooccurrence = score
    candidate.cooccurrence = score
    candidate.similarity = 0
    candidate.confidence = 0.3
    output.set(song.id, candidate)
  }
  return [...output.values()]
    .sort((a, b) => b.cooccurrence - a.cooccurrence)
    .slice(0, limit)
}

/** 2.3 相似歌手扩展：偏好歌手的音频中心向量最接近的「其他歌手」，再取他们的歌 */
export async function recallArtistExpansion(
  ctx: RecallContext,
  excludeIds: Set<string>,
  limit: number
): Promise<RecallCandidate[]> {
  const output = new Map<string, RecallCandidate>()
  // 偏好歌手 = 行为统计前 5 + 关注歌手（最多 2）+ 收藏专辑涉及歌手（最多 2），去重后最多 6 个
  const favourites = [
    ...new Set([
      ...topArtists(5).map((item) => item.name),
      ...followedArtistNames().slice(0, 2),
      ...collectedAlbumArtists().slice(0, 2)
    ])
  ].slice(0, 6)
  const favourite = favourites
  if (!favourite.length) return []
  const favouriteSet = new Set(favourite)

  // 目标歌手：与偏好歌手中心向量最接近的其他歌手
  const targets = new Map<string, number>()
  for (const name of favourite) {
    const vector = ctx.artistCentroids.get(name)
    if (!vector) continue
    for (const [other, otherVector] of ctx.artistCentroids) {
      if (favouriteSet.has(other)) continue
      const { score } = weightedSimilarity(otherVector, vector)
      targets.set(other, Math.max(targets.get(other) || 0, score))
    }
  }

  // 没有音频特征时降级：用歌单标签找同风格的其它歌手
  if (!targets.size) {
    const tags = new Map<string, number>()
    for (const entry of ctx.songs.values()) {
      if (!favouriteSet.has(primaryArtist(entry))) continue
      for (const tag of tagsOf(entry.id)) tags.set(tag, (tags.get(tag) || 0) + 1)
    }
    const topTags = [...tags.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([tag]) => tag)
    for (const entry of ctx.songs.values()) {
      const artist = primaryArtist(entry)
      if (favouriteSet.has(artist)) continue
      const hit = tagsOf(entry.id).find((tag) => topTags.includes(tag))
      if (!hit) continue
      targets.set(artist, Math.max(targets.get(artist) || 0, 0.45))
    }
  }

  const picked = [...targets.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)

  // 曲库里已有的该歌手曲目
  for (const entry of ctx.songs.values()) {
    const artist = primaryArtist(entry)
    const score = targets.get(artist)
    if (typeof score !== 'number' || excludeIds.has(entry.id)) continue
    const vector = ctx.trackVectors.get(entry.id)
    mergeCandidate(output, entry, 'artist', score, {
      realAudio: Boolean(vector && hasAudioFeature(entry.id)),
      confidence: vector ? 0.8 : 0.35
    })
  }

  // 在线补齐这些歌手的代表作（每次最多 6 个歌手，避免请求过多）
  await Promise.all(
    picked.map(async ([artist, score]) => {
      const known = [...ctx.songs.values()].find((song) => primaryArtist(song) === artist)
      const ref = known?.artists.find((item) => item.name === artist) || { name: artist }
      const songs = await online.artistTopSongs(ref, 4).catch(() => [] as Song[])
      const target = artist.trim().toLowerCase()
      for (const song of songs) {
        if (excludeIds.has(song.id)) continue
        // 在线结果必须确实属于目标歌手，避免搜索把不相干的歌带进「相近歌手」召回
        if (!song.artists.some((item) => item.name.trim().toLowerCase() === target)) continue
        const candidate = emptyCandidate(song)
        candidate.paths.artist = score
        candidate.artistScore = score
        candidate.confidence = known ? 0.45 : 0.25
        candidate.similarity = score * 0.8
        output.set(song.id, candidate)
      }
    })
  )

  const scored = [...output.values()]
  for (const candidate of scored) candidate.artistScore = Math.max(candidate.artistScore, candidate.paths.artist || 0)
  return scored.sort((a, b) => b.artistScore - a.artistScore).slice(0, limit)
}

/** 2.4 短期情绪召回：短期兴趣向量在特征矩阵里的近邻 */
export function recallMood(
  ctx: RecallContext,
  shortVector: BlockVector | null,
  excludeIds: Set<string>,
  limit: number
): RecallCandidate[] {
  if (!shortVector || !Object.keys(shortVector).length) return []
  const output: RecallCandidate[] = []
  for (const [id, vector] of ctx.trackVectors) {
    if (excludeIds.has(id)) continue
    const song = ctx.songs.get(id)
    if (!song) continue
    const { score, confidence } = weightedSimilarity(vector, shortVector)
    if (score <= 0) continue
    const candidate = emptyCandidate(song)
    candidate.paths.mood = score
    candidate.moodSimilarity = score
    candidate.similarity = score * 0.9
    candidate.confidence = confidence
    candidate.realAudio = hasAudioFeature(id)
    output.push(candidate)
  }
  return output.sort((a, b) => b.moodSimilarity - a.moodSimilarity).slice(0, limit)
}

/**
 * 发现流：在线新歌 / 榜单 / 轮换歌手池。
 * 冷启动时它是主力，行为数据足够后仍然参与，保证「从没听过的歌手」占比。
 */
export async function recallDiscovery(
  ctx: RecallContext,
  excludeIds: Set<string>,
  limit: number,
  salt: string,
  seedVector: BlockVector | null
): Promise<RecallCandidate[]> {
  const results = await Promise.allSettled([
    online.freshNewSongs(limit),
    online.chartSongs(limit),
    online.defaultDiscoverySongs(limit, salt)
  ])
  const output = new Map<string, RecallCandidate>()
  for (const result of results) {
    if (result.status !== 'fulfilled') continue
    for (const song of result.value) {
      if (!song?.id || excludeIds.has(song.id)) continue
      const vector = ctx.trackVectors.get(song.id) || artistEstimate(ctx, song)
      let similarity = 0
      let confidence = 0.2
      if (seedVector && vector && Object.keys(vector).length) {
        const scored = weightedSimilarity(vector, seedVector)
        similarity = scored.score
        confidence = scored.confidence * 0.6
      }
      const candidate = emptyCandidate(song)
      candidate.paths.discovery = 0.5 + similarity * 0.5
      candidate.similarity = similarity
      candidate.confidence = confidence
      candidate.realAudio = hasAudioFeature(song.id)
      output.set(song.id, candidate)
    }
  }
  return [...output.values()]
    .sort((a, b) => (b.paths.discovery || 0) - (a.paths.discovery || 0))
    .slice(0, limit)
}

/** 用歌手中心向量估计一首没分析过的歌，tags 从曲库补；拿不到就返回空 */
function artistEstimate(ctx: RecallContext, song: Song): BlockVector {
  const artist = primaryArtist(song)
  const centroid = ctx.artistCentroids.get(artist)
  const tags = tagsOf(song.id)
  if (!centroid && !tags.length) return {}
  const vector: BlockVector = {}
  if (centroid?.audio) vector.audio = centroid.audio
  if (centroid?.lyric) vector.lyric = centroid.lyric
  if (tags.length) {
    const tagVector = cachedVector(song.id).tag
    if (tagVector) vector.tag = tagVector
  }
  return vector
}
