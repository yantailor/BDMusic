import type { RecommendMetrics, RecommendResult, Song, TasteProfile } from '../music/types'
import { peekCachedAudioUrl, readCachedAudio } from '../media-cache'
import { buildNeteaseCandidates } from '../music/sources'
import { allSongs, flushCatalog, getSong, initCatalog, noteTrackTags, primaryArtist, upsertSongs } from './catalog'
import { clusterInfo, initClusters, rebuildClustersIfNeeded } from './cluster'
import { effectiveRecallWeights, flushConfig, getConfig, initConfig, resetConfig } from './config'
import { countBetween, flushCooccurrence, initCooccurrence, pairCount, updateCooccurrence } from './cooccurrence'
import {
  computeAggregates,
  disposeEvents,
  getEventList,
  ingestEvents as ingestEventBatch,
  initEvents,
  lastPlayedTrackId,
  playCounts,
  recentPlayedTrackIds,
  recentSeedTrackIds
} from './events'
import {
  allTrackIds,
  audioSimilarity,
  cachedVector,
  flushFeatures,
  hasAudioFeature,
  initFeatures,
  upsertAudioFeature,
  upsertLyric,
  upsertMeta,
  upsertTags
} from './features'
import { evaluate, flushMetrics, initMetrics, latestMetrics, noteClick, noteImpressions, recordMetrics } from './metrics'
import { initModel, modelSummary, trainModel } from './model'
import { readJson, writeJson } from './persist'
import {
  clearDislikes,
  dislikeCount,
  dislikedArtists,
  dislikedTrackIds,
  flushProfile,
  getProfile,
  initProfile,
  knownArtistNames,
  negativeVector,
  recomputeProfile,
  refreshShortVector
} from './profile'
import { noteBatch, planNextBatch } from './radio'
import {
  applyCollectionSignals,
  artistAffinity,
  collectionSeedTrackIds
} from './collections'
import {
  buildRecallContext,
  recallArtistExpansion,
  recallCooccurrence,
  recallDiscovery,
  recallI2i,
  recallMood
} from './recall'
import type { RecallCandidate } from './recall'
import { applyDiversity, coarseRank, fineRank, type RankContext, type RankedCandidate } from './rank'
import type { AudioFeatureBlock, AudioFeaturePayload, BlockVector, RecallPath, RecommendStats } from './types'
import * as online from './online'

/**
 * 推荐引擎入口：行为日志 / 特征库 / 共现 / 画像 / 配置 → 多路召回 → 排序 → 本地评估。
 * 只把结果交给 main/music/service.ts，渲染层通过 IPC 上报行为与音频特征。
 */

/** 最近推给用户的曲目在多长时间内不再重复出现 */
const SERVED_TTL = 40 * 60 * 1000
/** 电台每批返回多少首 */
const RADIO_BATCH = 10

let ready: Promise<void> | null = null
let profileDirty = false
let recomputeTimer: NodeJS.Timeout | null = null
let idleTimer: NodeJS.Timeout | null = null
let newEventsSinceTrain = 0
/** 最近推给用户的曲目，换一批时尽量不重复 */
const served = new Map<string, number>()

function scheduleIdle(task: () => void, delay: number): void {
  if (idleTimer) return
  idleTimer = setTimeout(() => {
    idleTimer = null
    task()
  }, delay)
  idleTimer.unref?.()
}

export function initRecommendEngine(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      // 配置要先读：后面的模块初始化（跨天降权结算）会用到当前权重
      await initConfig()
      await Promise.all([
        initFeatures(),
        initCatalog(),
        initEvents(),
        initCooccurrence(),
        initProfile(),
        initClusters(),
        initModel(),
        initMetrics()
      ])
      updateCooccurrence()
      recomputeProfile()
      trainModel(computeAggregates())
      rebuildClustersIfNeeded()
      // 风格标签索引与聚类都放到启动后空闲时执行，避免拖慢首屏
      scheduleIdle(() => {
        rebuildClustersIfNeeded(true)
        void warmStyleIndex()
      }, 8000)
    })().catch((error) => {
      console.error('推荐引擎初始化失败', error)
    })
  }
  return ready
}

function markProfileDirty(): void {
  profileDirty = true
  if (recomputeTimer) return
  recomputeTimer = setTimeout(() => {
    recomputeTimer = null
    if (!profileDirty) return
    profileDirty = false
    recomputeProfile()
    if (newEventsSinceTrain >= 40) {
      newEventsSinceTrain = 0
      trainModel(computeAggregates())
    }
  }, 1500)
  recomputeTimer.unref?.()
}

/** 行为日志写入：渲染层批量上报，主进程只改内存并合并落盘 */
export function ingestUserEvents(rawList: unknown): void {
  const added = ingestEventBatch(rawList)
  if (!added) return
  newEventsSinceTrain += added
  updateCooccurrence()
  markProfileDirty()
  if (!Array.isArray(rawList)) return
  for (const raw of rawList) {
    const event = raw as { event_type?: string; track_id?: string }
    if (!event?.track_id) continue
    if (event.event_type === 'complete' || event.event_type === 'like' || event.event_type === 'add_to_playlist') {
      noteClick(String(event.track_id))
    }
  }
}

/** 渲染层分析出的真实音频特征 */
export function ingestAudioFeatures(payload: AudioFeaturePayload | null | undefined): void {
  if (!payload?.trackId || !payload.features) return
  const audio = sanitizeAudio(payload.features)
  if (!audio) return
  upsertAudioFeature(String(payload.trackId), audio, Number(payload.duration) || 0)
  scheduleIdle(() => rebuildClustersIfNeeded(true), 20_000)
}

function sanitizeAudio(raw: AudioFeatureBlock): AudioFeatureBlock | null {
  if (!raw || typeof raw !== 'object') return null
  const num = (value: unknown): number => {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  const chroma = Array.isArray(raw.chroma) ? raw.chroma.slice(0, 12).map(num) : []
  if (chroma.length < 12 || chroma.every((value) => value === 0)) return null
  return {
    bpm: num(raw.bpm),
    energy: num(raw.energy),
    brightness: num(raw.brightness),
    noisiness: num(raw.noisiness),
    zeroCross: num(raw.zeroCross),
    beatStrength: num(raw.beatStrength),
    onsetDensity: num(raw.onsetDensity),
    lowBand: num(raw.lowBand),
    midBand: num(raw.midBand),
    highBand: num(raw.highBand),
    dynamicRange: num(raw.dynamicRange),
    tempoStability: num(raw.tempoStability),
    chroma,
    valence: num(raw.valence),
    danceability: num(raw.danceability),
    acousticness: num(raw.acousticness),
    analyzedSeconds: num(raw.analyzedSeconds)
  }
}

/** 登记曲目元数据：所有拿到歌曲列表的地方都调一下，曲库随之生长 */
export function noteTracks(songs: Song[] | null | undefined, source?: string): void {
  if (!Array.isArray(songs) || !songs.length) return
  upsertSongs(songs, source)
  for (const song of songs.slice(0, 300)) {
    if (!song?.id) continue
    upsertMeta(song)
  }
}

/** 歌单标签：真实流派信息只在这里产生（歌单自己声明的 tags） */
export function notePlaylistTags(tags: string[] | null | undefined, songs: Song[]): void {
  if (!Array.isArray(tags) || !tags.length || !songs.length) return
  const ids = songs.map((song) => song.id).filter(Boolean)
  noteTrackTags(ids, tags)
  for (const id of ids) upsertTags(id, tags)
}

/** 歌词：拿到歌词文本时顺手生成歌词向量 */
export function noteLyric(trackId: string, raw: string): void {
  if (!trackId || !raw) return
  upsertLyric(trackId, raw)
}

/** 渲染层要分析某首歌时，先把音频落到本地缓存，再把原始字节交给它解码 */
export async function getAudioFeatureSample(song: Song | null | undefined): Promise<Uint8Array | null> {
  await initRecommendEngine()
  if (!song?.id) return null
  if (hasAudioFeature(song.id)) return null
  noteTracks([song], 'feature-source')
  for (const candidate of buildNeteaseCandidates(song).slice(0, 2)) {
    const data = await readCachedAudio(candidate.url, 15_000)
    if (data?.length) return new Uint8Array(data)
  }
  return null
}

/** 待分析队列：最近播放过、已缓存且还没有音频特征的曲目，交给渲染层空闲时补算 */
export async function featureBacklog(limit = 6): Promise<Song[]> {
  await initRecommendEngine()
  const output: Song[] = []
  for (const id of recentPlayedTrackIds(60)) {
    if (output.length >= limit) break
    if (hasAudioFeature(id)) continue
    const song = getSong(id)
    if (!song) continue
    const candidate = buildNeteaseCandidates(song)[0]
    if (!candidate) continue
    if (await peekCachedAudioUrl(candidate.url)) output.push(song)
  }
  return output
}

function freshExclude(profile: TasteProfile | null | undefined): Set<string> {
  const exclude = new Set<string>(profile?.excludeIds || [])
  for (const id of profile?.queueIds || []) exclude.add(id)
  if (profile?.currentId) exclude.add(profile.currentId)
  // 「不喜欢」过的曲目硬性排除，不再出现在任何推荐里
  for (const id of dislikedTrackIds()) exclude.add(id)
  const now = Date.now()
  for (const [id, at] of served) {
    if (now - at > SERVED_TTL) served.delete(id)
    else exclude.add(id)
  }
  return exclude
}

function mergeCandidates(lists: RecallCandidate[][]): RecallCandidate[] {
  const merged = new Map<string, RecallCandidate>()
  for (const list of lists) {
    for (const item of list) {
      const existing = merged.get(item.song.id)
      if (!existing) {
        merged.set(item.song.id, { ...item, paths: { ...item.paths } })
        continue
      }
      for (const [path, score] of Object.entries(item.paths) as Array<[RecallPath | 'discovery', number]>) {
        existing.paths[path] = Math.max(existing.paths[path] || 0, score)
      }
      existing.similarity = Math.max(existing.similarity, item.similarity)
      existing.moodSimilarity = Math.max(existing.moodSimilarity, item.moodSimilarity)
      existing.cooccurrence = Math.max(existing.cooccurrence, item.cooccurrence)
      existing.artistScore = Math.max(existing.artistScore, item.artistScore)
      existing.confidence = Math.max(existing.confidence, item.confidence)
      existing.realAudio = existing.realAudio || item.realAudio
      if (typeof item.audioSim === 'number') {
        existing.audioSim = Math.max(existing.audioSim ?? -1, item.audioSim)
      }
    }
  }
  return [...merged.values()]
}

function seedVectorFor(ctx: ReturnType<typeof buildRecallContext>, seedIds: string[]): BlockVector | null {
  for (const id of seedIds) {
    const vector = ctx.trackVectors.get(id) || cachedVector(id)
    if (Object.keys(vector).length) return vector
  }
  return null
}

/**
 * 评估用的音频相似度：优先真实音频块；没有分析过的曲目用歌手中心向量估计，
 * 拿不到就返回 null（不计入中位数），不伪造数值。
 */
function audioSimOf(
  ctx: ReturnType<typeof buildRecallContext>,
  trackId: string,
  seedVector: BlockVector | null
): number | null {
  if (!seedVector?.audio) return null
  const vector = ctx.trackVectors.get(trackId) || cachedVector(trackId)
  if (vector.audio) return audioSimilarity(vector, seedVector)
  const song = ctx.songs.get(trackId)
  if (!song) return null
  const centroid = ctx.artistCentroids.get(primaryArtist(song))
  if (!centroid?.audio) return null
  return audioSimilarity(centroid, seedVector)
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

function rankContext(config: ReturnType<typeof getConfig>, ctx: ReturnType<typeof buildRecallContext>): RankContext {
  const counts = playCounts()
  return {
    config,
    profile: getProfile(),
    playCounts: counts,
    maxPlayCount: Math.max(1, ...[...counts.values(), 1]),
    knownArtists: knownArtistNames(),
    vectorOf: (trackId: string) => ctx.trackVectors.get(trackId) || cachedVector(trackId),
    negativeVector: negativeVector(),
    dislikedArtists: dislikedArtists(),
    artistAffinity: (artistName: string) => artistAffinity(artistName)
  }
}

/**
 * 收藏信号接入：每次请求都用渲染层带来的当前收藏集合刷新，
 * 集合有变化就整体重算画像（取消收藏后权重同样被减掉）。
 * 什么都没收藏时 applyCollectionSignals 不会产生任何权重，冷启动路径与原来一致。
 */
function syncCollections(profile: TasteProfile | null | undefined): void {
  const changed = applyCollectionSignals(profile)
  if (profileDirty || changed) {
    profileDirty = false
    recomputeProfile()
  }
}

/** 收藏专辑中的曲目作为额外的 i2i 种子（只取曲库里真实存在的） */
function collectionSeeds(): string[] {
  return collectionSeedTrackIds().filter((id) => Boolean(getSong(id)))
}

function evaluateTracks(
  ctx: ReturnType<typeof buildRecallContext>,
  tracks: RankedCandidate[],
  profile: TasteProfile | null | undefined,
  seedVector: BlockVector | null,
  coldStart: boolean
): RecommendMetrics {
  return evaluate({
    tracks: tracks.map((item) => ({
      id: item.candidate.song.id,
      artists: item.candidate.song.artists.map((artist) => artist.name),
      audioSim: audioSimOf(ctx, item.candidate.song.id, seedVector),
      hasAudioFeature: hasAudioFeature(item.candidate.song.id)
    })),
    knownArtists: knownArtistNames(),
    cooccurrenceCounts: tracks.map((item) => {
      const recent = (profile?.recentIds || []).slice(0, 5)
      return recent.reduce((max, id) => Math.max(max, countBetween(id, item.candidate.song.id)), 0)
    }),
    coldStart
  })
}

function notePathImpressions(tracks: RankedCandidate[]): void {
  const byPath: Partial<Record<RecallPath | 'discovery', string[]>> = {}
  for (const item of tracks) {
    for (const path of Object.keys(item.candidate.paths) as Array<RecallPath | 'discovery'>) {
      byPath[path] = [...(byPath[path] || []), item.candidate.song.id]
    }
  }
  noteImpressions(byPath)
}

function reasonOf(picked: RankedCandidate[], coldStart: boolean): string {
  if (!picked.length) return '暂时没有找到合适的推荐'
  if (coldStart) return '先按播放最多的歌和一批新面孔帮你暖个场'
  const paths = new Set<string>()
  for (const item of picked) for (const path of Object.keys(item.candidate.paths)) paths.add(path)
  const labels: string[] = []
  if (paths.has('i2i')) labels.push('风格相近')
  if (paths.has('cooccurrence')) labels.push('常连着听')
  if (paths.has('artist')) labels.push('相近歌手')
  if (paths.has('mood')) labels.push('最近的心情')
  if (paths.has('discovery')) labels.push('新鲜发现')
  return labels.length ? `按${labels.join('、')}跨歌手挑选` : '按你的收听特征挑选'
}

function seedArtistNames(seedIds: string[]): string[] {
  return seedIds.map((id) => getSong(id)?.artists[0]?.name || '').filter(Boolean)
}

/**
 * 冷启动：完播 < 10 首时按 50% 种子歌曲相似（排除同歌手） / 30% 本地播放最多 /
 * 20% 随机抽样拼接，保证新用户也能拿到跨歌手的歌。
 */
async function coldStartRecommend(
  ctx: ReturnType<typeof buildRecallContext>,
  seedIds: string[],
  exclude: Set<string>,
  limit: number
): Promise<RankedCandidate[]> {
  const config = getConfig()
  const seedVector = seedVectorFor(ctx, seedIds)
  const i2i = recallI2i(ctx, seedIds, exclude, Math.ceil(limit * 0.5))
  const hotIds = [...playCounts().entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id)
  const hot = hotIds
    .map((id) => ctx.songs.get(id) || getSong(id))
    .filter((song): song is Song => Boolean(song))
    .filter((song) => !exclude.has(song.id))
    .slice(0, Math.ceil(limit * 0.3))
  const discovery = await recallDiscovery(ctx, exclude, limit * 2, `cold:${Date.now()}`, seedVector).catch(
    () => [] as RecallCandidate[]
  )
  const random = [...discovery].sort(() => Math.random() - 0.5).slice(0, Math.ceil(limit * 0.2))

  const ordered: RankedCandidate[] = []
  const push = (candidate: RecallCandidate): void => {
    if (ordered.some((item) => item.candidate.song.id === candidate.song.id)) return
    ordered.push({ candidate, coarse: 0, fine: 0, completion: 0, discoveryValue: 0 })
  }
  i2i.forEach(push)
  for (const song of hot) push(discovery.find((item) => item.song.id === song.id) || emptyCandidate(song))
  random.forEach(push)
  discovery.forEach(push)
  return applyDiversity(ordered, limit, config)
}

/** 猜你喜欢 / 换一批 */
export async function recommend(
  profile: TasteProfile | null | undefined,
  page = 1,
  limit = 20
): Promise<RecommendResult> {
  await initRecommendEngine()
  syncCollections(profile)
  if (page <= 1) served.clear()

  const config = getConfig()
  const localProfile = getProfile()
  const ctx = buildRecallContext()
  const exclude = freshExclude(profile)
  const seeds = (() => {
    const merged = [
      ...(profile?.currentId ? [profile.currentId] : []),
      ...recentSeedTrackIds(4),
      ...collectionSeeds(),
      ...(profile?.recentIds || []).slice(0, 4)
    ]
    return [...new Set(merged)].filter((id) => Boolean(getSong(id))).slice(0, 4)
  })()
  const seedVector = seedVectorFor(ctx, seeds)
  const coldStart = localProfile.totalCompletes < config.coldStart.threshold

  let picked: RankedCandidate[] = []
  let isCold = coldStart

  if (coldStart) {
    picked = await coldStartRecommend(ctx, seeds, exclude, limit)
  } else {
    const [artist, discovery] = await Promise.all([
      recallArtistExpansion(ctx, exclude, config.limits.artist).catch(() => [] as RecallCandidate[]),
      recallDiscovery(ctx, exclude, limit, `${page}:${Date.now()}`, seedVector).catch(() => [] as RecallCandidate[])
    ])
    const completedIds = new Set(
      Object.entries(localProfile.trackStats)
        .filter(([, stat]) => stat.completes > 0)
        .map(([id]) => id)
    )
    const candidates = mergeCandidates([
      // 收藏专辑的曲目排在行为种子之后：权重更低，只在「风格来源」上补一档
      recallI2i(ctx, [...seeds, ...collectionSeeds().slice(0, 2)], exclude, config.limits.i2i),
      recallCooccurrence(ctx, seeds, profile?.recentIds || [], new Set([...exclude, ...completedIds]), config.limits.cooccurrence),
      artist,
      recallMood(ctx, localProfile.shortVector, exclude, config.limits.mood),
      // 发现流只做补充：最多占四分之一，避免陌生新歌把风格相近的歌挤下去
      discovery.slice(0, Math.ceil(limit * 0.25))
    ])
    const rankCtx = rankContext(config, ctx)
    picked = applyDiversity(fineRank(coarseRank(candidates, rankCtx), rankCtx), config.limits.final, config)
  }

  // 结果不足时用发现流补齐：宁可多给新面孔，也不返回空列表
  if (picked.length < Math.min(limit, 8)) {
    const filler = await recallDiscovery(ctx, exclude, limit * 2, `fill:${Date.now()}`, seedVector).catch(
      () => [] as RecallCandidate[]
    )
    isCold = isCold || picked.length === 0
    for (const candidate of filler) {
      if (picked.length >= limit) break
      if (picked.some((item) => item.candidate.song.id === candidate.song.id)) continue
      picked.push({ candidate, coarse: 0, fine: 0, completion: 0, discoveryValue: 0 })
    }
  }

  const tracks = picked.slice(0, limit)
  const songs = tracks.map((item) => item.candidate.song)
  noteTracks(songs, 'recommend')
  const now = Date.now()
  for (const song of songs) served.set(song.id, now)

  const metrics = evaluateTracks(ctx, tracks, profile, seedVector, isCold)
  const reason = reasonOf(tracks, isCold)
  recordMetrics(metrics, reason)
  notePathImpressions(tracks)

  return { songs, reason, seeds: seedArtistNames(seeds), source: 'hybrid', metrics }
}

/**
 * 个人电台：连续流式生成。
 * 正常从当前播放曲目出发取 i2i + 短期情绪；连续 skip 超过 3 次改用共现 / 相近歌手；
 * 每播完 5 首重算短期兴趣向量。
 */
export async function radio(profile: TasteProfile | null | undefined): Promise<RecommendResult> {
  await initRecommendEngine()
  syncCollections(profile)
  const config = getConfig()
  const category = getProfile()
  const ctx = buildRecallContext()
  const plan = planNextBatch(typeof profile?.currentIndex === 'number' ? profile.currentIndex : -1)
  if (plan.refreshProfile) refreshShortVector()

  const exclude = freshExclude(profile)
  const seedId = profile?.currentId || lastPlayedTrackId()
  const seeds = [...new Set([seedId, ...recentSeedTrackIds(2)].filter((id): id is string => Boolean(id)))].slice(0, 3)
  const seedVector = seedVectorFor(ctx, seeds)
  const coldStart = category.totalCompletes < config.coldStart.threshold
  const lastBatch = new Set(plan.lastBatchIds)

  let picked: RankedCandidate[] = []
  if (coldStart) {
    picked = await coldStartRecommend(ctx, seeds, exclude, RADIO_BATCH)
  } else if (plan.breaking) {
    const [artist, discovery] = await Promise.all([
      recallArtistExpansion(ctx, exclude, 6).catch(() => [] as RecallCandidate[]),
      recallDiscovery(ctx, exclude, RADIO_BATCH * 2, `radio-break:${Date.now()}`, seedVector).catch(
        () => [] as RecallCandidate[]
      )
    ])
    const candidates = mergeCandidates([
      recallCooccurrence(ctx, seeds, profile?.recentIds || [], exclude, 12),
      artist,
      discovery.slice(0, 3)
    ])
    const rankCtx = rankContext(config, ctx)
    picked = applyDiversity(fineRank(coarseRank(candidates, rankCtx), rankCtx), RADIO_BATCH, config)
  } else {
    const [artist, cooc] = await Promise.all([
      recallArtistExpansion(ctx, exclude, 4).catch(() => [] as RecallCandidate[]),
      Promise.resolve(recallCooccurrence(ctx, seeds, profile?.recentIds || [], exclude, 6))
    ])
    const candidates = mergeCandidates([
      recallI2i(ctx, [...seeds, ...collectionSeeds().slice(0, 2)], exclude, 12),
      recallMood(ctx, category.shortVector, exclude, 12),
      cooc,
      artist
    ])
    const rankCtx = rankContext(config, ctx)
    picked = applyDiversity(fineRank(coarseRank(candidates, rankCtx), rankCtx), RADIO_BATCH, config)
  }

  // 上一批已经听过的先排到后面，避免刚换就重复
  picked = picked.filter((item) => !lastBatch.has(item.candidate.song.id) || picked.length <= 3)

  if (picked.length < 8) {
    const filler = await recallDiscovery(ctx, exclude, RADIO_BATCH * 2, `radio-fill:${Date.now()}`, seedVector).catch(
      () => [] as RecallCandidate[]
    )
    for (const candidate of filler) {
      if (picked.length >= RADIO_BATCH) break
      if (picked.some((item) => item.candidate.song.id === candidate.song.id)) continue
      picked.push({ candidate, coarse: 0, fine: 0, completion: 0, discoveryValue: 0 })
    }
  }

  const tracks = picked.slice(0, RADIO_BATCH)
  const songs = tracks.map((item) => item.candidate.song)
  noteTracks(songs, 'radio')
  noteBatch(songs.map((song) => song.id))

  const metrics = evaluateTracks(ctx, tracks, profile, seedVector, coldStart)
  const reason = plan.breaking
    ? '私人电台 · 换个方向找新歌'
    : coldStart
      ? '私人电台 · 正在认识你'
      : '私人电台 · 顺着风格往下听'
  recordMetrics(metrics, reason)
  notePathImpressions(tracks)

  return { songs, reason, seeds: seedArtistNames(seeds), source: 'hybrid', metrics }
}

/** 本地指标面板：设置页与调试用，不参与推荐主流程 */
export function recommendStats(): RecommendStats {
  const config = getConfig()
  const trackIds = allTrackIds()
  return {
    catalogTracks: allSongs().length,
    featureTracks: trackIds.length,
    audioFeatureTracks: trackIds.filter((id) => hasAudioFeature(id)).length,
    cooccurrencePairs: pairCount(),
    events: getEventList().length,
    completes: getProfile().totalCompletes,
    dislikes: dislikeCount(),
    model: modelSummary(),
    clusters: clusterInfo(),
    metrics: latestMetrics(),
    weights: effectiveRecallWeights(),
    configUpdatedAt: config.updatedAt
  }
}

export async function resetRecommendWeights(): Promise<RecommendStats> {
  await resetConfig()
  return recommendStats()
}

/** 清除「不喜欢」记录：负向画像与硬性排除一起失效 */
export function clearDislikeRecords(): RecommendStats {
  clearDislikes()
  return recommendStats()
}

interface StyleState {
  day: string
  cursor: number
}

/** 风格标签索引：每天轮换抓几个分类歌单，把真实 tags 落到曲目上 */
async function warmStyleIndex(): Promise<void> {
  try {
    const state = await readJson<StyleState>('style_index.json', { day: '', cursor: 0 })
    const today = new Date().toISOString().slice(0, 10)
    if (state.day === today) return
    const tags = online.STYLE_TAGS
    const start = (Number(state.cursor) || 0) % tags.length
    const batch = Array.from({ length: 3 }, (_, index) => tags[(start + index) % tags.length])
    for (const tag of batch) {
      const result = await online.stylePlaylistTracks(tag, 40).catch(() => null)
      if (!result?.songs.length) continue
      noteTracks(result.songs, `style:${tag}`)
      notePlaylistTags(result.tags, result.songs)
    }
    await writeJson('style_index.json', { day: today, cursor: (start + 3) % tags.length })
  } catch {
    /* 标签索引只是增强项，失败不影响推荐 */
  }
}

/** 退出前把所有内存状态刷回文件 */
export async function disposeRecommendEngine(): Promise<void> {
  if (recomputeTimer) {
    clearTimeout(recomputeTimer)
    recomputeTimer = null
  }
  if (idleTimer) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
  if (profileDirty) {
    profileDirty = false
    recomputeProfile()
  }
  await Promise.allSettled([
    disposeEvents(),
    flushFeatures(),
    flushCatalog(),
    flushCooccurrence(),
    flushProfile(),
    flushMetrics(),
    flushConfig()
  ])
}
