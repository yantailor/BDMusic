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
