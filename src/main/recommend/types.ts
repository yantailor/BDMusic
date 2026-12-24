import type { Song } from '../music/types'

/**
 * 个性化推荐模块的持久化结构：全部落 JSON / JSONL 普通文件，不使用任何数据库。
 * 这里的字段命名对齐推荐方案里的概念（行为日志 / 特征库 / 共现 / 画像 / 配置），
 * 但实现是 TypeScript + 内存运算，没有 Python 运行时参与。
 */

export type RecallPath = 'i2i' | 'cooccurrence' | 'artist' | 'mood'

export type RecommendEventType =
  | 'play'
  | 'complete'
  | 'skip'
  | 'like'
  | 'dislike'
  /** 撤销同一曲目最近一次的「不喜欢」：负向统计与硬性排除一并失效 */
  | 'dislike_undo'
  | 'add_to_playlist'
  | 'search_click'

/** user_events.jsonl 的一行 */
export interface RecommendEvent {
  track_id: string
  timestamp: number
  event_type: RecommendEventType
  /** 实际播放时长（毫秒），来自播放器的进度采样 */
  play_duration: number
  /** 播完比例 0~1，无法判定时为 0 */
  completion_rate: number
  /** 冗余歌手名，离线统计歌手维度时不必回查曲库 */
  artist: string
}

/**
 * 真实音频特征块：由渲染层用 Web Audio 解码本地缓存音频后计算。
 * 拿不到音频时整块缺失（不是填 0），排序时该块权重按比例并入其它块。
 */
export interface AudioFeatureBlock {
  /** 节拍估计（自相关），30~240，无法判定时为 0 */
  bpm: number
  /** 平均能量 0~1 */
  energy: number
  /** 谱质心（亮度）0~1 */
  brightness: number
  /** 谱平坦度（噪声性）0~1 */
  noisiness: number
  /** 过零率 0~1 */
  zeroCross: number
  /** 节拍显著度 0~1 */
  beatStrength: number
  /** 起音密度 0~1 */
  onsetDensity: number
  lowBand: number
  midBand: number
  highBand: number
  /** 动态范围 0~1 */
  dynamicRange: number
  /** 速度稳定性 0~1 */
  tempoStability: number
  /** 12 维半音能量（和声轮廓） */
  chroma: number[]
  /** 大/小调代理得到的情绪值 0~1 */
  valence: number
  /** 律动感代理 0~1 */
  danceability: number
  /** 原声度代理 0~1 */
  acousticness: number
  /** 实际分析时长（秒） */
  analyzedSeconds: number
}

/** 歌词文本向量：字符二元组 hashing + TF-IDF，替代 sentence-transformers */
export interface LyricFeatureBlock {
  vector: number[]
  tokens: number
  language: 'zh' | 'en' | 'other'
}

export interface TrackMetaFeature {
  duration: number
  /** 专辑发行年份，接口拿不到时为 undefined */
  year?: number
  language?: 'zh' | 'en' | 'other'
}

/** track_features.json 里的一首歌 */
export interface TrackFeatureRecord {
  id: string
  version: number
  updatedAt: number
  audio?: AudioFeatureBlock
  lyric?: LyricFeatureBlock
  /** 来自歌单标签（真实抓到的流派标签），拿不到时为空 */
  tags?: string[]
  meta: TrackMetaFeature
  /** 风格簇编号，K-Means 聚类结果，用于多样性约束 */
  cluster?: number
}

export interface FeatureStore {
  version: number
  updatedAt: number
  tracks: Record<string, TrackFeatureRecord>
}

/** 分块向量：块缺失即代表这类特征拿不到，余弦时按可用块重新分配权重 */
export interface BlockVector {
  audio?: number[]
  lyric?: number[]
  tag?: number[]
  meta?: number[]
}

/** 曲库目录：应用见过的曲目元数据（在线曲库，不是本地文件扫描） */
export interface CatalogTrack {
  song: Song
  firstSeenAt: number
  lastSeenAt: number
  /** 命中的歌单标签 */
  tags?: string[]
  /** 发现来源，便于排查召回质量 */
  source?: string
}

export interface CatalogStore {
  version: number
  updatedAt: number
  tracks: Record<string, CatalogTrack>
}

/** 单曲播放统计（由行为日志汇总，运行期增量维护） */
export interface TrackPlayStat {
  plays: number
  completes: number
  skips: number
  likes: number
  /** 「不喜欢」次数：命中后永久排除，并计入负向画像 */
  dislikes: number
  lastPlayedAt: number
  /** 最近一次播放时长（毫秒） */
  lastDuration: number
}

export interface ArtistPlayStat {
  name: string
  plays: number
  completes: number
  likes: number
  skips: number
  dislikes: number
  /** 综合偏好分：like > complete > play > skip 递减，dislike 为强负向 */
  score: number
  lastPlayedAt: number
}

export interface RecommendProfile {
  version: number
  updatedAt: number
  /** 长期偏好向量（按行为类型加权平均） */
  longVector: BlockVector | null
  /** 短期兴趣向量（最近 24 小时或最近 20 次播放） */
  shortVector: BlockVector | null
  /** 负向画像：被「不喜欢」的曲目特征均值，排序时据此对相近候选降权 */
  negativeVector: BlockVector | null
  /** 被「不喜欢」的曲目，推荐时硬性排除 */
  dislikedTrackIds: string[]
  /** 清除不喜欢记录的时间点：早于它的事件不再计入负向画像 */
  dislikedClearedAt: number
  artistStats: Record<string, ArtistPlayStat>
  trackStats: Record<string, TrackPlayStat>
  /** 完播过的曲目数，用于冷启动判定 */
  totalCompletes: number
  totalPlays: number
}

export interface PathStat {
  impressions: number
  clicks: number
  /** 统计日期（Asia/Shanghai） */
  day: string
  /** 连续低于阈值的天数 */
  lowDays: number
  /** 是否已被自动降权到停用 */
  disabled: boolean
}

export interface RecommendConfigFile {
  version: number
  updatedAt: number
  /** 四路召回的相对权重（会与粗排基础权重相乘） */
  recallWeights: Record<RecallPath, number>
  /** 粗排基础权重：相似度 / 共现 / 歌手扩展 / 短期情绪 */
  coarseWeights: { similarity: number; cooccurrence: number; artist: number; mood: number }
  /** 新颖度系数：听过的歌手 × 系数，没听过的 × 1 */
  novelty: { knownArtist: number; unknownArtist: number }
  /** 多样性上限：同歌手 / 同风格最多几首（风格拿不到时不做流派限制） */
  diversity: { perArtist: number; perGenre: number }
  limits: {
    i2i: number
    cooccurrence: number
    artist: number
    mood: number
    coarse: number
    fine: number
    final: number
  }
  /** 精排权重 */
  fineRank: { completion: number; discovery: number; similarity: number }
  /** 冷启动：完播 < threshold 时按比例混合 */
  coldStart: { threshold: number; i2i: number; hot: number; random: number }
  /** 「不喜欢」的降权幅度：同歌手 / 与负向画像相似 */
  dislike: { sameArtist: number; similar: number }
  /** 自动降权规则：连续 lowDays 天点击率低于 ctr，权重 × factor */
  decay: { ctr: number; lowDays: number; factor: number }
  pathStats: Record<string, PathStat>
}

/** 推荐结果上的本地评估指标 */
export interface RecommendMetrics {
  /** Top20 里不同歌手数 */
  artistDiversity: number
  /** 未听过的歌手占比 0~1 */
  novelty: number
  /** 与近期播放曲目有共现记录的比例 0~1 */
  cooccurrenceHit: number
  /** 与当前/种子歌曲的音频特征余弦相似度中位数 */
  audioSimilarityMedian: number
  /** 候选里带真实音频特征的比例 */
  featureCoverage: number
  coldStart: boolean
}

export interface RecommendPathBreakdown {
  i2i: number
  cooccurrence: number
  artist: number
  mood: number
  discovery: number
}

/** 行为日志上限：内存里只保留最近的条目，文件按追加写 */
export interface EventLogStore {
  version: number
  updatedAt: number
  events: RecommendEvent[]
}

/** 序列共现：A 之后 30 分钟内播了 B */
export interface CooccurrenceStore {
  version: number
  updatedAt: number
  pairs: Record<string, Record<string, number>>
  /** 共现统计覆盖到的最新事件时间 */
  lastEventTs: number
}

export interface ClusterStore {
  version: number
  updatedAt: number
  k: number
  centroids: number[][]
  /** trackId -> 簇编号 */
  assignments: Record<string, number>
}

export interface CompletionModelFile {
  version: number
  updatedAt: number
  samples: number
  /** 逻辑回归权重，第一项是偏置 */
  weights: number[]
  /** 训练时的特征名，便于后续换模型 */
  features: string[]
}

export interface MetricsFile {
  version: number
  updatedAt: number
  latest: RecommendMetrics | null
  history: Array<{ at: number; metrics: RecommendMetrics; reason: string }>
}

/** 渲染层分析完一首歌后回传的音频特征 */
export interface AudioFeaturePayload {
  trackId: string
  duration?: number
  features: AudioFeatureBlock
}

/** 推荐模块的本地状态面板（设置页展示，不参与推荐计算） */
export interface RecommendStats {
  catalogTracks: number
  featureTracks: number
  audioFeatureTracks: number
  cooccurrencePairs: number
  events: number
  completes: number
  dislikes: number
  model: { samples: number; trained: boolean }
  clusters: { k: number; assigned: number }
  metrics: RecommendMetrics | null
  weights: Record<RecallPath, number>
  configUpdatedAt: number
}
