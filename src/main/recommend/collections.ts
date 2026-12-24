import type { TasteProfile } from '../music/types'

/**
 * 收藏信号（整张专辑 / 关注歌手）。
 *
 * 三档权重，从强到弱：
 * 1. 单曲「喜欢」——原有一条事件权重（like = 1），本模块不参与、也不覆盖它；
 * 2. 收藏整张专辑——专辑里的**每一首曲目**按 0.45 的基准权重计入画像与 i2i 种子，
 *    而不是只记一个「收藏了这张专辑」的标记；
 * 3. 关注歌手——只做艺人级倾斜（排序时乘 1 + affinity），不进曲目向量。
 *
 * 归一化与上限：
 * - 专辑曲目的单曲权重按 0.45 / sqrt(曲目数 / 10) 衰减：收 1 张专辑（约 10 首）时是满额 0.45，
 *   收 40 张（约 400 首）时降到 0.07，收藏越多边际权重越低，不会出现「一个人收藏三百张专辑，
 *   推荐全变成那一个人」；
 * - 参与画像的专辑曲目最多 120 首，超出按调用方给的顺序（新收藏在前）截断；
 * - 单个歌手的倾斜上限 0.28（收藏专辑涉及歌手 0.14 + 关注 0.10，叠加封顶 0.28）。
 *
 * 三档在排序上的实际关系（同样相似度的候选）：
 * 喜欢的歌（like = 1，且直接作为 i2i 种子） > 收藏专辑的歌手（×1.14） > 关注的歌手（×1.10）。
 *
 * 取消收藏 / 取消关注：渲染层每次请求都带上当前收藏集合，签名变化时这里整体重算，
 * 权重自然减掉，不需要额外的「反向事件」。
 */

/** 参与画像的专辑曲目上限 */
const MAX_ALBUM_TRACKS = 120
/** 单张专辑（约 10 首）的曲目基准权重 */
const ALBUM_TRACK_BASE = 0.45
/** 关注歌手的艺人倾斜 */
const FOLLOW_AFFINITY = 0.1
/** 收藏专辑涉及歌手的艺人倾斜（略高于关注，保证「收藏专辑」压过「关注歌手」一档） */
const ALBUM_ARTIST_AFFINITY = 0.14
/** 单歌手倾斜上限 */
const ARTIST_AFFINITY_CAP = 0.28
/** 专辑曲目参与 i2i 种子的数量上限 */
const MAX_SEED_TRACKS = 4

interface CollectionState {
  albumTracks: string[]
  albumArtists: string[]
  followed: string[]
  signature: string
}

const EMPTY: CollectionState = { albumTracks: [], albumArtists: [], followed: [], signature: '' }

let state: CollectionState = EMPTY

function cleanNames(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const output: string[] = []
  for (const raw of value) {
    if (typeof raw !== 'string') continue
    const name = raw.trim()
    if (!name) continue
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    output.push(name)
  }
  return output
}

function cleanIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const output: string[] = []
  for (const raw of value) {
    if (typeof raw !== 'string') continue
    const id = raw.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    output.push(id)
    if (output.length >= MAX_ALBUM_TRACKS) break
  }
  return output
}

/**
 * 用当前收藏集合刷新信号。返回 true 表示集合发生了变化，
 * 调用方据此重算画像（收藏越多，单曲权重越低，必须整体重算而不是增量加减）。
 */
export function applyCollectionSignals(profile: TasteProfile | null | undefined): boolean {
  const albumTracks = cleanIds(profile?.albumTrackIds)
  const albumArtists = cleanNames(profile?.albumArtists)
  const followed = cleanNames(profile?.followedArtists)
  const signature = `${albumTracks.join(',')}|${albumArtists.join(',')}|${followed.join(',')}`
  if (signature === state.signature) return false
  state = { albumTracks, albumArtists, followed, signature }
  return true
}

/** 单首专辑曲目在画像中的权重（按专辑曲目总量归一化） */
function albumTrackWeight(): number {
  const count = state.albumTracks.length
  if (!count) return 0
  return ALBUM_TRACK_BASE / Math.sqrt(Math.max(1, count / 10))
}

/** 专辑曲目 -> 画像权重；没有收藏专辑时返回空表，行为与改动前完全一致 */
export function collectionTrackWeights(): Map<string, number> {
  const output = new Map<string, number>()
  const weight = albumTrackWeight()
  if (!weight) return output
  for (const id of state.albumTracks) output.set(id, weight)
  return output
}

/** 专辑曲目作为 i2i 种子（新收藏在前，最多 4 首） */
export function collectionSeedTrackIds(): string[] {
  return state.albumTracks.slice(0, MAX_SEED_TRACKS)
}

/** 关注歌手名单 */
export function followedArtistNames(): string[] {
  return [...state.followed]
}

/** 收藏专辑涉及到的歌手名单 */
export function collectedAlbumArtists(): string[] {
  return [...state.albumArtists]
}

/**
 * 艺人倾斜系数（排序时乘 1 + affinity）：
 * 关注 0.10，收藏专辑涉及歌手 0.14，单歌手累计不超过 0.28。
 * 这与单曲喜欢的事件权重（like = 1，并直接成为 i2i 种子）相差一个量级，
 * 保证「关注一个歌手」不会压过用户亲手点过喜欢的歌。
 */
export function artistAffinity(name: string): number {
  if (!name) return 0
  const key = name.trim().toLowerCase()
  if (!key) return 0
  let value = 0
  if (state.albumArtists.some((item) => item.toLowerCase() === key)) value += ALBUM_ARTIST_AFFINITY
  if (state.followed.some((item) => item.toLowerCase() === key)) value += FOLLOW_AFFINITY
  return Math.min(ARTIST_AFFINITY_CAP, value)
}

/** 调试 / 统计用：当前生效的权重快照 */
export function collectionSnapshot(): {
  albumTracks: number
  albumArtists: number
  followed: number
  trackWeight: number
} {
  return {
    albumTracks: state.albumTracks.length,
    albumArtists: state.albumArtists.length,
    followed: state.followed.length,
    trackWeight: albumTrackWeight()
  }
}
