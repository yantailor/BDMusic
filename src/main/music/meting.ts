import { request } from './http'
import type { PlayUrlCandidate } from './types'

interface Mirror {
  name: string
  label: string
  base: string
}

export const METING_MIRRORS: Mirror[] = [
  // qijieya 能拿到完整曲目（VIP 曲目也是整曲），优先探测
  { name: 'qijieya', label: 'Meting·整曲源', base: 'https://api.qijieya.cn/meting/' },
  // injahow 对 VIP 曲目常回 30 秒试听片段，作为备选
  { name: 'injahow', label: 'Meting·备用源', base: 'https://api.injahow.cn/meting/' }
]

export function metingPlayUrl(base: string, id: string): string {
  return `${base}?server=netease&type=url&id=${encodeURIComponent(id)}&br=320`
}

export function buildMetingCandidates(id: string, tag?: string): PlayUrlCandidate[] {
  return METING_MIRRORS.map((mirror) => ({
    url: metingPlayUrl(mirror.base, id),
    source: `meting:${mirror.name}`,
    label: tag ? `${mirror.label} · ${tag}` : mirror.label
  }))
}

export function buildDirectCandidate(id: string): PlayUrlCandidate {
  return {
    url: `https://music.163.com/song/media/outer/url?id=${encodeURIComponent(id)}.mp3`,
    source: 'netease:outer',
    label: '网易云·直链'
  }
}

export async function getMetingLyric(id: string): Promise<string> {
  const errors: unknown[] = []
  for (const mirror of METING_MIRRORS) {
    try {
      const text = await request<string>(`${mirror.base}?server=netease&type=lrc&id=${encodeURIComponent(id)}`, {
        responseType: 'text',
        timeout: 8000,
        retries: 1,
        headers: { Accept: 'text/plain,*/*' }
      })
      if (text && /\[\d{1,2}:\d{1,2}/.test(text)) return text
    } catch (err) {
      errors.push(err)
    }
  }
  throw errors[0] instanceof Error ? errors[0] : new Error('歌词获取失败')
}
