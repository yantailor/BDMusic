/**
 * 歌曲分享：自定义协议与分享码全部在本地编码 / 解码，不依赖任何服务端。
 * 协议链接形如 bdmusic://song/<歌曲 id>?source=<来源>，
 * 对外复制的是同一份参数的静态落地页（微信 / 浏览器里能直接点开），
 * 分享码形如 BD-XXXXXX（来源 + 歌曲 id 的 base36 + 一位校验字符）。
 */

export const SHARE_PROTOCOL = 'bdmusic'

/** 落地页：托管在发布仓库的 gh-pages 分支，页面再引导唤起协议 */
export const SHARE_WEB_BASE = 'https://yantailor.github.io/BDMusic-releases/'

export interface ShareTarget {
  id: string
  source: string
}

export interface ShareSong {
  id: string
  name: string
  source?: string
  artists?: { name: string }[]
  picUrl?: string
  album?: { picUrl?: string }
}

/** 来源编号：写进分享码第一位，解码时据此还原来源 */
const SOURCE_CODES: Record<string, string> = { netease: '0', vkeys: '1' }
const CODE_SOURCES = ['netease', 'vkeys']

const SHARE_CODE_PATTERN = /bd-([0-9a-z]{3,32})/i

function normalizeSource(source?: string): string {
  return source && SOURCE_CODES[source] ? source : 'netease'
}

/** 歌手展示文案：多位歌手用「 / 」连接，没写歌手时给个兜底 */
function artistLabel(song: ShareSong): string {
  return (song.artists || [])
    .map((item) => item.name)
    .filter(Boolean)
    .join(' / ') || '未知歌手'
}

/** 分享页封面：只认 http(s) 地址，http 统一升到 https，本地 / 协议地址一律丢弃 */
function normalizeCover(raw?: string): string | null {
  if (!raw) return null
  const url = raw.trim().replace(/^http:\/\//i, 'https://')
  return /^https:\/\/\S+$/i.test(url) ? url : null
}

/** 校验字符：把载荷压成一位 base36，抄错或截断的码直接判为无效 */
function checksumOf(payload: string): string {
  let sum = 0
  for (let index = 0; index < payload.length; index++) {
    sum = (sum * 31 + payload.charCodeAt(index)) % 1296
  }
  return Math.floor(sum % 36).toString(36)
}

export function buildShareLink(song: ShareSong): string {
  return `${SHARE_PROTOCOL}://song/${encodeURIComponent(song.id)}?source=${normalizeSource(song.source)}`
}

/** 分享文案里的链接：https 落地页，歌名 / 歌手 / 封面都编进参数，页面不再请求接口 */
export function buildSharePageLink(song: ShareSong): string {
  const params = new URLSearchParams({
    id: song.id,
    source: normalizeSource(song.source),
    name: song.name,
    artist: artistLabel(song)
  })
  const cover = normalizeCover(song.picUrl || song.album?.picUrl)
  if (cover) params.set('cover', cover)
  return `${SHARE_WEB_BASE}?${params.toString()}`
}

/** 网页兜底：对方没装 BD Music 时也能在浏览器里打开同一首歌 */
export function buildWebLink(song: { id: string }): string {
  return `https://music.163.com/song?id=${encodeURIComponent(song.id)}`
}

export function buildShareCode(song: { id: string; source?: string }): string | null {
  const numericId = Number(song.id)
  if (!Number.isInteger(numericId) || numericId <= 0) return null
  const payload = `${SOURCE_CODES[normalizeSource(song.source)]}${numericId.toString(36)}`
  return `BD-${payload}${checksumOf(payload)}`
}

/** 从任意文本里认出分享码：搜索框里直接输码或粘贴一整段聊天记录都能命中 */
export function parseShareCode(raw: string): ShareTarget | null {
  if (typeof raw !== 'string' || !raw) return null
  const matched = SHARE_CODE_PATTERN.exec(raw)
  if (!matched) return null
  const body = matched[1].toLowerCase()
  const payload = body.slice(0, -1)
  if (!payload || checksumOf(payload) !== body.slice(-1)) return null
  const encodedId = payload.slice(1)
  const numericId = parseInt(encodedId, 36)
  // 十进制转回 base36 必须与原文一致，挡掉前导零之类的畸形码
  if (!Number.isInteger(numericId) || numericId <= 0 || numericId.toString(36) !== encodedId) return null
  return { id: String(numericId), source: CODE_SOURCES[Number(payload[0])] || 'netease' }
}

export function parseShareLink(raw: string): ShareTarget | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  if (!text.toLowerCase().startsWith(`${SHARE_PROTOCOL}://`)) return null
  try {
    const url = new URL(text)
    // 只认 bdmusic://song/<id>，缓存等内部地址（media / cover）一律忽略
    if (url.hostname !== 'song') return null
    const id = decodeURIComponent(url.pathname.replace(/^\/+/, '').replace(/\/+$/, '')).trim()
    if (!id) return null
    return { id, source: normalizeSource(url.searchParams.get('source') || undefined) }
  } catch {
    return null
  }
}

/** 分享入口统一复制文案：歌名 - 歌手、分享码、落地页链接 */
export function buildShareText(song: ShareSong): string {
  const lines = [`分享歌曲：${song.name} - ${artistLabel(song)}`]
  const code = buildShareCode(song)
  if (code) lines.push(`分享码：${code}`)
  lines.push(`链接：${buildSharePageLink(song)}`)
  return lines.join('\n')
}
