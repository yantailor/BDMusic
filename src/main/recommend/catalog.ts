import type { Song } from '../music/types'
import { createDebouncedWriter, readJson, writeJson } from './persist'
import type { CatalogStore, CatalogTrack } from './types'

/**
 * 曲库目录（track_catalog.json）。
 *
 * 这个播放器没有本地音乐文件夹，曲库就是「应用见过的在线曲目」：搜索结果、歌单、
 * 歌手页、推荐结果与播放历史里出现过的歌都会被登记进来，作为特征库、共现与
 * 召回的共同主键。只存元数据（歌名 / 歌手 / 专辑 / 时长 / 封面），不下载任何东西。
 */

const FILE = 'track_catalog.json'
const MAX_TRACKS = 4000

let store: CatalogStore = { version: 1, updatedAt: Date.now(), tracks: {} }
let ready: Promise<void> | null = null

const writer = createDebouncedWriter(async () => {
  store.updatedAt = Date.now()
  await writeJson(FILE, store)
}, 1500)

function sanitizeSong(song: Song): Song | null {
  if (!song || !song.id || !song.name) return null
  return {
    id: String(song.id),
    name: String(song.name),
    artists: Array.isArray(song.artists)
      ? song.artists.filter((item) => item && item.name).map((item) => ({ id: item.id, name: item.name }))
      : [],
    album: {
      id: song.album?.id,
      name: song.album?.name || '未知专辑',
      picUrl: song.album?.picUrl || song.picUrl
    },
    duration: Number(song.duration) || 0,
    picUrl: song.picUrl || song.album?.picUrl,
    source: song.source || 'netease',
    fee: song.fee
  }
}

export function initCatalog(): Promise<void> {
  if (!ready) {
    ready = readJson<CatalogStore>(FILE, store).then((raw) => {
      const tracks: Record<string, CatalogTrack> = {}
      for (const [id, entry] of Object.entries(raw.tracks || {})) {
        const song = entry?.song ? sanitizeSong(entry.song) : null
        if (!song) continue
        tracks[id] = {
          song,
          firstSeenAt: Number(entry.firstSeenAt) || Date.now(),
          lastSeenAt: Number(entry.lastSeenAt) || Date.now(),
          tags: Array.isArray(entry.tags) ? entry.tags.filter((tag) => typeof tag === 'string') : undefined,
          source: entry.source
        }
      }
      store = { version: 1, updatedAt: Date.now(), tracks }
    })
  }
  return ready
}

export function flushCatalog(): Promise<void> {
  return writer.flush()
}

function trimIfNeeded(): void {
  const ids = Object.keys(store.tracks)
  if (ids.length <= MAX_TRACKS) return
  const ordered = ids
    .map((id) => ({ id, at: store.tracks[id].lastSeenAt || 0 }))
    .sort((a, b) => a.at - b.at)
  for (const item of ordered.slice(0, ids.length - MAX_TRACKS)) delete store.tracks[item.id]
}

export function upsertSongs(songs: Song[] | null | undefined, source?: string): void {
  if (!Array.isArray(songs) || !songs.length) return
  const now = Date.now()
  let changed = false
  for (const raw of songs) {
    const song = sanitizeSong(raw)
    if (!song) continue
    const existing = store.tracks[song.id]
    if (existing) {
      existing.song = { ...existing.song, ...song }
      existing.lastSeenAt = now
      if (source) existing.source = source
    } else {
      store.tracks[song.id] = { song, firstSeenAt: now, lastSeenAt: now, source }
    }
    changed = true
  }
  if (!changed) return
  trimIfNeeded()
  writer.schedule()
}

export function getSong(trackId: string): Song | undefined {
  return store.tracks[trackId]?.song
}

export function getEntry(trackId: string): CatalogTrack | undefined {
  return store.tracks[trackId]
}

export function catalogSize(): number {
  return Object.keys(store.tracks).length
}

export function allEntries(): CatalogTrack[] {
  return Object.values(store.tracks)
}

export function allSongs(): Song[] {
  return Object.values(store.tracks).map((entry) => entry.song)
}

/** 同一歌手在曲库里的曲目数量（判断「该歌手只有一首歌」时用） */
export function artistTrackCount(artistName: string): number {
  let count = 0
  for (const entry of Object.values(store.tracks)) {
    if (entry.song.artists.some((artist) => artist.name === artistName)) count += 1
  }
  return count
}

export function primaryArtist(song: Song): string {
  return song.artists[0]?.name || '未知歌手'
}

/** 歌单标签回填：真实抓到的 tags 同时写进目录与特征库 */
export function noteTrackTags(trackIds: string[], tags: string[]): void {
  const cleaned = [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))].slice(0, 8)
  if (!cleaned.length) return
  let changed = false
  for (const id of trackIds) {
    const entry = store.tracks[id]
    if (!entry) continue
    const merged = [...new Set([...(entry.tags || []), ...cleaned])].slice(0, 8)
    if (merged.length === (entry.tags || []).length) continue
    entry.tags = merged
    changed = true
  }
  if (changed) writer.schedule()
}

export function tagsOf(trackId: string): string[] {
  return store.tracks[trackId]?.tags || []
}
