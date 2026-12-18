import { VKEYS_HEADERS, request } from './http'
import type { Song } from './types'

interface VKeysItem {
  id: number | string
  song?: string
  name?: string
  singer?: string
  artist?: string
  album?: string
  cover?: string
  pic?: string
  interval?: string
}

const toHttps = (url?: string): string | undefined => (url ? url.replace(/^http:\/\//, 'https://') : undefined)

export async function vkeysSearch(keyword: string, num = 30): Promise<Song[]> {
  const url = `https://api.vkeys.cn/v2/music/netease?word=${encodeURIComponent(keyword)}&num=${num}`
  const data = await request<any>(url, { headers: VKEYS_HEADERS, timeout: 10000 })
  const list: VKeysItem[] = Array.isArray(data?.data) ? data.data : []
  return list
    .filter((item) => item && item.id)
    .map((item) => {
      const title = item.song || item.name || '未知歌曲'
      const singer = item.singer || item.artist || '未知歌手'
      const cover = toHttps(item.cover || item.pic)
      return {
        id: String(item.id),
        name: title,
        artists: singer
          .split('/')
          .map((name) => name.trim())
          .filter(Boolean)
          .map((name) => ({ name })),
        album: { name: item.album || '未知专辑', picUrl: cover },
        duration: 0,
        picUrl: cover,
        source: 'vkeys'
      } satisfies Song
    })
}

export async function vkeysDetail(id: string): Promise<Partial<Song> | null> {
  try {
    const url = `https://api.vkeys.cn/v2/music/netease?id=${encodeURIComponent(id)}`
    const data = await request<any>(url, { headers: VKEYS_HEADERS, timeout: 8000, retries: 1 })
    const item = data?.data
    if (!item) return null
    return {
      name: item.song,
      album: { name: item.album, picUrl: toHttps(item.cover) },
      picUrl: toHttps(item.cover),
      duration: parseDuration(item.interval)
    }
  } catch {
    return null
  }
}

function parseDuration(text?: string): number {
  if (!text) return 0
  const match = text.match(/(?:(\d+)\s*分)?\s*(\d+)\s*秒/)
  if (!match) return 0
  return (Number(match[1] || 0) * 60 + Number(match[2] || 0)) * 1000
}
