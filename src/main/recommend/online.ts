import { fnvHash } from '../../shared/hash'
import { cached } from '../music/cache'
import * as netease from '../music/netease'
import type { ArtistRef, Song } from '../music/types'
import { vkeysSearch } from '../music/vkeys'

/**
 * 在线候选源：本播放器的「曲库」在云端，召回需要的候选（歌手扩展、风格标签、发现流）
 * 都要从既有接口取。这里只做取数与短期缓存，不重复实现播放 / 解析音源的逻辑。
 */

const MINUTE = 60 * 1000

/** 与主流程一致的默认兜底歌手池 */
const DEFAULT_SEEDS = [
  '周杰伦',
  '林俊杰',
  '邓紫棋',
  '陈奕迅',
  '孙燕姿',
  '五月天',
  '李荣浩',
  '毛不易',
  '薛之谦',
  '王菲',
  '张学友',
  '陶喆',
  '梁静茹',
  '陈粒',
  '告五人',
  '房东的猫',
  '草东没有派对',
  '新裤子',
  '落日飞车',
  'deca joins'
]

/** 风格标签：直接作为在线歌单分类检索，拿到的歌单 tags 就是真实流派标签 */
export const STYLE_TAGS = ['华语', '流行', '摇滚', '民谣', '电子', '说唱', '轻音乐', '爵士', '古风', 'R&B']

function unique(songs: Song[]): Song[] {
  const seen = new Set<string>()
  const output: Song[] = []
  for (const song of songs) {
    if (!song?.id || seen.has(song.id)) continue
    seen.add(song.id)
    output.push(song)
  }
  return output
}

export async function searchSongs(keyword: string, limit = 30): Promise<Song[]> {
  const kw = keyword.trim()
  if (!kw) return []
  return cached(`rec-search:${kw}:${limit}`, 20 * MINUTE, async () => {
    try {
      const songs = await netease.searchSongs(kw, limit, 0)
      if (songs.length) return songs
    } catch {
      /* 走备用音源 */
    }
    try {
      return await vkeysSearch(kw, Math.min(limit, 30))
    } catch {
      return []
    }
  })
}

/** 歌手热门歌曲：有 id 时走歌手分页接口，没有就用名字搜索兜底 */
export async function artistTopSongs(artist: ArtistRef | { id?: string; name: string }, limit = 10): Promise<Song[]> {
  const key = `rec-artist:${artist.id || artist.name}:${limit}`
  return cached(key, 30 * MINUTE, async () => {
    if (artist.id) {
      try {
        const page = await netease.getArtistSongsPage(artist.id, 0, Math.min(limit, 50))
        if (page.songs.length) return page.songs.slice(0, limit)
      } catch {
        /* 回退到搜索 */
      }
    }
    const searched = await searchSongs(artist.name, Math.max(limit, 10))
    // 名字搜索会带出无关结果，只保留确实属于该歌手的曲目
    const target = artist.name.trim().toLowerCase()
    return searched
      .filter((song) => song.artists.some((item) => item.name.trim().toLowerCase() === target))
      .slice(0, limit)
  })
}

/**
 * 风格召回：按标签找热门歌单，取歌单里的曲目。
 * 返回的 tags 是歌单自己声明的分类标签（真实数据），用于给曲目打流派标签。
 */
export async function stylePlaylistTracks(tag: string, limit = 40): Promise<{ songs: Song[]; tags: string[] }> {
  return cached(`rec-style:${tag}:${limit}`, 60 * MINUTE, async () => {
    try {
      const playlists = await netease.getPlaylistListByCat(tag, 3)
      const playlist = playlists.find((item) => item.id)
      if (!playlist) return { songs: [], tags: [tag] }
      const detail = await netease.getPlaylistDetail(playlist.id)
      const tags = [...new Set([...(detail.playlist.tags || []), tag])].filter(Boolean)
      return { songs: unique(detail.songs).slice(0, limit), tags: tags.length ? tags : [tag] }
    } catch {
      return { songs: [], tags: [tag] }
    }
  })
}

/** 新歌：冷启动与发现感的候选来源，天然跨歌手 */
export async function freshNewSongs(limit = 30): Promise<Song[]> {
  return cached(`rec-new:${limit}`, 30 * MINUTE, async () => {
    try {
      return await netease.getNewSongs(limit)
    } catch {
      return []
    }
  })
}

/** 榜单曲目：多歌手混合，作为发现流的补充（只取一个榜单，避免拉取整份歌单详情） */
export async function chartSongs(limit = 40): Promise<Song[]> {
  return cached(`rec-chart:${limit}`, 60 * MINUTE, async () => {
    try {
      const charts = await netease.getToplist()
      const chart = charts[0]
      if (!chart) return []
      const detail = await netease.getPlaylistDetail(chart.id)
      return unique(detail.songs).slice(0, limit)
    } catch {
      return []
    }
  })
}

/** 默认歌手池里轮换一个，保证「换一批」每次都有新面孔 */
export async function defaultDiscoverySongs(limit = 30, salt = ''): Promise<Song[]> {
  const seed = DEFAULT_SEEDS[(fnvHash(`${salt}:${Math.floor(Date.now() / (10 * MINUTE))}`) + 7) % DEFAULT_SEEDS.length]
  const songs = await searchSongs(seed, limit)
  return songs.slice(0, limit)
}
