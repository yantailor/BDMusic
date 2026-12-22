import { allTrackIds, composeVector, getFeature, setCluster } from './features'
import { createDebouncedWriter, readJson, writeJson } from './persist'
import type { ClusterStore } from './types'

/**
 * 风格聚类（clusters.json）：对已有真实音频特征的曲目做 K-Means（K=4~12），
 * 得到本地的「风格簇」。它替代无法获取的流派字段参与多样性约束与冷启动抽样，
 * 曲目数量不足时不做聚类，相关约束自动降级为不限制流派。
 */

const FILE = 'clusters.json'
const MIN_TRACKS = 8
const MAX_ITERATIONS = 14

let store: ClusterStore = { version: 1, updatedAt: Date.now(), k: 0, centroids: [], assignments: {} }
let ready: Promise<void> | null = null

const writer = createDebouncedWriter(() => writeJson(FILE, store), 2500)

export function initClusters(): Promise<void> {
  if (!ready) {
    ready = readJson<ClusterStore>(FILE, store).then((raw) => {
      store = {
        version: 1,
        updatedAt: Date.now(),
        k: Array.isArray(raw.centroids) ? raw.centroids.length : 0,
        centroids: Array.isArray(raw.centroids) ? raw.centroids : [],
        assignments: raw.assignments && typeof raw.assignments === 'object' ? raw.assignments : {}
      }
    })
  }
  return ready
}

function clusterCount(size: number): number {
  return Math.max(4, Math.min(12, Math.round(size / 8) || 4))
}

function distance(a: number[], b: number[]): number {
  let sum = 0
  for (let index = 0; index < a.length; index += 1) {
    const diff = a[index] - b[index]
    sum += diff * diff
  }
  return sum
}

function meanVector(vectors: number[][]): number[] {
  const length = vectors[0].length
  const output = new Array<number>(length).fill(0)
  for (const vector of vectors) {
    for (let index = 0; index < length; index += 1) output[index] += vector[index]
  }
  return output.map((value) => value / vectors.length)
}

/** 用固定种子挑初始中心，避免每次启动聚类结果跳动 */
function seedCentroids(vectors: number[][], k: number): number[][] {
  const centroids: number[][] = [vectors[0]]
  while (centroids.length < k) {
    let best: number[] | null = null
    let bestDistance = -1
    for (const vector of vectors) {
      let nearest = Infinity
      for (const centroid of centroids) nearest = Math.min(nearest, distance(vector, centroid))
      if (nearest > bestDistance) {
        bestDistance = nearest
        best = vector
      }
    }
    if (!best) break
    centroids.push(best)
  }
  return centroids
}

export function rebuildClustersIfNeeded(force = false): void {
  const ids = allTrackIds().filter((id) => Boolean(getFeature(id)?.audio))
  if (ids.length < MIN_TRACKS) return
  const assigned = ids.filter((id) => typeof store.assignments[id] === 'number')
  // 已有足够覆盖且规模变化不大时跳过重算，启动时只读文件
  if (!force && store.centroids.length && assigned.length >= ids.length * 0.95) return

  const pairs = ids
    .map((id) => ({ id, vector: composeVector(getFeature(id)).audio || [] }))
    .filter((item) => item.vector.length > 0)
  if (pairs.length < MIN_TRACKS) return
  const vectors = pairs.map((item) => item.vector)
  const k = clusterCount(vectors.length)

  let centroids = seedCentroids(vectors, k)
  let assignments = new Array<number>(vectors.length).fill(0)
  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration += 1) {
    let moved = false
    const buckets: number[][][] = Array.from({ length: centroids.length }, () => [])
    vectors.forEach((vector, index) => {
      let best = 0
      let bestDistance = Infinity
      centroids.forEach((centroid, centroidIndex) => {
        const value = distance(vector, centroid)
        if (value < bestDistance) {
          bestDistance = value
          best = centroidIndex
        }
      })
      if (assignments[index] !== best) moved = true
      assignments[index] = best
      buckets[best].push(vector)
    })
    centroids = buckets.map((bucket, index) => (bucket.length ? meanVector(bucket) : centroids[index]))
    if (!moved) break
  }

  store = { version: 1, updatedAt: Date.now(), k: centroids.length, centroids, assignments: {} }
  vectors.forEach((_vector, index) => {
    const id = pairs[index].id
    store.assignments[id] = assignments[index]
    setCluster(id, assignments[index])
  })
  writer.schedule()
}

export function clusterOf(trackId: string): number | undefined {
  return store.assignments[trackId]
}

/** 流派约束用的风格键：优先用真实歌单标签，其次用本地聚类簇 */
export function styleKey(trackId: string, tags: string[]): string {
  if (tags.length) return `tag:${tags[0]}`
  const cluster = clusterOf(trackId)
  return typeof cluster === 'number' ? `cluster:${cluster}` : 'unknown'
}

export function clusterInfo(): { k: number; assigned: number } {
  return { k: store.k, assigned: Object.keys(store.assignments).length }
}

export function flushClusters(): Promise<void> {
  return writer.flush()
}
