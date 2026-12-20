import { SOURCE_LABELS } from '../../shared/constants'
import { probeAudio, request } from './http'
import { buildDirectCandidate, buildMetingCandidates } from './meting'
import type { PlayUrlCandidate, Song, SourceStatus } from './types'

/** 网易云试听片段的 CDN 路径特征（jd-musicrep-ts 即 30/45 秒试听） */
const TRIAL_URL_HINTS = [/jd-musicrep-ts/i, /\/trial\//i, /[/_]preview[/_]/i]

/** 明显不是原曲的版本，跨平台匹配时直接跳过 */
const BAD_VERSION =
  /(伴奏|纯音乐|纯享|铃声|片段|试听|翻唱|cover|karaoke|ktv|dj|remix|钢琴|吉他|口弦|八音盒|live|现场|演唱会|清唱|童声|女声版|男声版|mix|串烧)/i

export interface ResolvedAudio {
  candidate: PlayUrlCandidate
  /** true=整曲，false=试听片段，null=服务端未给出长度、无法判定 */
  full: boolean | null
  /** 试听片段秒数 */
  seconds?: number
  /** 音频字节数 */
  bytes: number
}

function expectedBytes(durationMs: number): number {
  // 以 128kbps 的整曲大小作为基准：低于一半基本可以判定为试听片段
  return (durationMs / 1000) * 16000
}

/** 第三方响应统一用 unknown 收口，逐层校验，字段漂移时退化成空值而不是抛错 */
function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

function asText(value: unknown): string {
  return value === undefined || value === null ? '' : String(value)
}

function classify(bytes: number, durationMs: number, finalUrl: string): { full: boolean | null; seconds?: number } {
  const hintedTrial = TRIAL_URL_HINTS.some((re) => re.test(finalUrl))
  if (!bytes || !durationMs) {
    return hintedTrial ? { full: false, seconds: 30 } : { full: null }
  }
  const ratio = bytes / expectedBytes(durationMs)
  const threshold = durationMs < 90_000 ? 0.75 : 0.5
  if (ratio >= threshold) return { full: true }
  const seconds = Math.round(bytes / 16000)
  return {
    full: false,
    seconds: seconds >= 5 && seconds <= 90 ? seconds : undefined
  }
}

async function probeCandidate(
  candidate: PlayUrlCandidate,
  order: number,
  durationMs: number
): Promise<(ResolvedAudio & { order: number }) | null> {
  const info = await probeAudio(candidate.url).catch(() => null)
  if (!info || !info.ok) return null
  const type = info.contentType
  if (type.includes('html') || type.includes('json')) return null
  const looksAudio =
    type.includes('audio') ||
    type.includes('mpeg') ||
    type.includes('octet-stream') ||
    type.includes('mp4') ||
    info.bytes > 40_000
  if (!looksAudio) return null
  const cls = classify(info.bytes, durationMs, info.finalUrl)
  return { candidate, bytes: info.bytes, ...cls, order }
}

/** 网易云侧的所有候选地址（Meting 镜像 + 官方直链），按优先级排列 */
export function buildNeteaseCandidates(song: Song): PlayUrlCandidate[] {
  return [...buildMetingCandidates(song.id), buildDirectCandidate(song.id)]
}

/** 探测单个网易云候选，index 对应 buildNeteaseCandidates 的顺序（越小越优先） */
export async function probeNeteaseCandidate(song: Song, index: number): Promise<ResolvedAudio | null> {
  const candidate = buildNeteaseCandidates(song)[index]
  if (!candidate) return null
  const started = Date.now()
  const result = await probeCandidate(candidate, index, song.duration || 0).catch(() => null)
  let item: ResolvedAudio | null = null
  if (result) {
    const { order: _order, ...rest } = result
    item = rest
  }
  rememberStatus(
    song,
    toSourceStatus(
      candidate.source,
      SOURCE_LABELS[candidate.source] || '网易云镜像',
      item,
      Date.now() - started,
      '未取到可用音频'
    )
  )
  return item
}

function normalizeName(text: string): string {
  return text
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]|（.*?）|【.*?】|《.*?》/g, '')
    .replace(/[\s\-_·.,，。!！?？'"“”‘’&/|]/g, '')
}

function artistKeys(names: string[]): string[] {
  return names
    .flatMap((name) => name.split(/[/&、,，]/))
    .map((name) => normalizeName(name))
    .filter(Boolean)
}

interface MiguTrack {
  contentId: string
  copyrightId: string
  resourceType: string
  name: string
  singers: string[]
}

function miguMatches(song: Song, track: MiguTrack): boolean {
  if (!track.contentId) return false
  if (BAD_VERSION.test(track.name)) return false
  if (normalizeName(track.name) !== normalizeName(song.name)) return false
  const target = artistKeys(song.artists.map((artist) => artist.name))
  const found = artistKeys(track.singers)
  if (!target.length || !found.length) return false
  return target.some((name) => found.some((other) => other === name || other.includes(name) || name.includes(other)))
}

async function searchMigu(song: Song): Promise<MiguTrack[]> {
  const keyword = `${song.name} ${song.artists[0]?.name || ''}`.trim()
  const url =
    'https://app.c.nf.migu.cn/pc/v1.0/content/search_all.do' +
    `?text=${encodeURIComponent(keyword)}&pageNo=1&pageSize=12&searchSwitch=${encodeURIComponent('{"song":1}')}`
  const data = await request<unknown>(url, {
    headers: { Referer: 'https://music.migu.cn/' },
    timeout: 6000,
    retries: 0
  })
  const songResult = asRecord(asRecord(data).songResultData)
  const list = Array.isArray(songResult.result) ? songResult.result : []
  return list.map((item) => {
    const track = asRecord(item)
    return {
      contentId: asText(track.contentId),
      copyrightId: asText(track.copyrightId),
      resourceType: asText(track.resourceType) || '2',
      name: asText(track.name),
      singers: Array.isArray(track.singers)
        ? track.singers.map((singer) => asText(asRecord(singer).name)).filter(Boolean)
        : []
    }
  })
}

async function miguPlayUrl(track: MiguTrack): Promise<string | null> {
  for (const flag of ['HQ', 'PQ']) {
    const url =
      'https://app.c.nf.migu.cn/MIGUM2.0/v1.0/content/sub/listenSong.do' +
      `?toneFlag=${flag}&netType=00&userId=&ua=Android_migu&version=5.0.1` +
      `&contentId=${encodeURIComponent(track.contentId)}&copyrightId=${encodeURIComponent(track.copyrightId)}` +
      `&resourceType=${encodeURIComponent(track.resourceType)}&channel=0140001`
    try {
      const res = await fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(6000),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Referer: 'https://music.migu.cn/'
        }
      })
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location')
        if (location) return location
      }
      await res.body?.cancel().catch(() => undefined)
    } catch {
      /* 换下一个码率 */
    }
  }
  return null
}

/** 咪咕音乐兜底：按歌名+歌手严格匹配，再换取整曲地址 */
export async function resolveMiguAudio(song: Song): Promise<ResolvedAudio[]> {
  const started = Date.now()
  let tracks: MiguTrack[] = []
  try {
    tracks = await searchMigu(song)
  } catch {
    rememberStatus(song, toSourceStatus('migu', SOURCE_LABELS.migu, null, Date.now() - started, '搜索失败'))
    return []
  }
  const matched = tracks.filter((track) => miguMatches(song, track)).slice(0, 2)
  for (const track of matched) {
    const url = await miguPlayUrl(track)
    if (!url) continue
    const probed = await probeCandidate({ url, source: 'migu', label: '咪咕音乐·整曲' }, 20, song.duration || 0)
    if (probed) {
      const { order: _order, ...rest } = probed
      // 列表没带时长时，用咪咕文件地址里的码率反推实际长度，识别试听片段
      if (rest.full === null && rest.bytes > 0) {
        const bitrate = Number(/MP3_(\d+)_/i.exec(url)?.[1]) || 128
        const seconds = (rest.bytes * 8) / (bitrate * 1000)
        rest.full = seconds >= 60
        if (!rest.full) rest.seconds = Math.round(seconds)
      }
      rememberStatus(
        song,
        toSourceStatus('migu', SOURCE_LABELS.migu, rest, Date.now() - started, '')
      )
      return [rest]
    }
  }
  rememberStatus(
    song,
    toSourceStatus('migu', SOURCE_LABELS.migu, null, Date.now() - started, '未匹配到可播版本')
  )
  return []
}

/**
 * GD Studio 公开镜像：直接返回网易云整曲直链和文件大小，
 * 对 VIP 曲目也能拿到 320k 整曲，作为 Meting 之外的第二个网易云来源。
 */
export async function resolveGdStudioAudio(song: Song): Promise<ResolvedAudio | null> {
  const started = Date.now()
  const url =
    'https://music-api.gdstudio.xyz/api.php?types=url' +
    `&source=netease&id=${encodeURIComponent(song.id)}&br=320`
  try {
    const data = await request<unknown>(url, { timeout: 6500, retries: 0 })
    const payload = asRecord(data)
    const audioUrl = typeof payload.url === 'string' ? payload.url : ''
    if (!audioUrl) {
      rememberStatus(
        song,
        toSourceStatus('netease:gdstudio', SOURCE_LABELS['netease:gdstudio'], null, Date.now() - started, '该曲目无权提供')
      )
      return null
    }
    const bytes = Number(payload.size) || 0
    const bitrate = Number(payload.br) || 0
    let cls = classify(bytes, song.duration || 0, audioUrl)
    // 列表里没带时长时（如备用搜索源），用接口返回的大小和码率反推实际时长
    if (cls.full === null && bytes > 0 && bitrate > 0) {
      const seconds = (bytes * 8) / bitrate
      cls = seconds >= 60 ? { full: true } : { full: false, seconds: Math.round(seconds) }
    }
    const item: ResolvedAudio = {
      candidate: { url: audioUrl, source: 'netease:gdstudio', label: '网易云·镜像源' },
      bytes,
      ...cls
    }
    rememberStatus(
      song,
      toSourceStatus('netease:gdstudio', SOURCE_LABELS['netease:gdstudio'], item, Date.now() - started, '')
    )
    return item
  } catch {
    rememberStatus(
      song,
      toSourceStatus('netease:gdstudio', SOURCE_LABELS['netease:gdstudio'], null, Date.now() - started, '接口无响应')
    )
    return null
  }
}

const SOURCE_ORDER = ['meting:qijieya', 'meting:injahow', 'netease:outer', 'netease:gdstudio', 'migu']

/** 播放时顺手记下各源的真实探测结果，供「多源资源」面板直接展示 */
/** 只保留最近探测的这么多首歌（每首最多 5 个音源），按歌曲维度做 LRU 淘汰 */
const RECENT_STATUS_SONG_LIMIT = 48
const recentStatuses = new Map<string, Map<string, { at: number; status: SourceStatus }>>()

function rememberStatus(song: Song, status: SourceStatus): void {
  if (!song.id) return
  const existing = recentStatuses.get(song.id)
  // 命中已有歌曲时先删除再插入，让 Map 的插入顺序充当 LRU 顺序
  if (existing) recentStatuses.delete(song.id)
  const bucket = existing || new Map<string, { at: number; status: SourceStatus }>()
  bucket.set(status.source, { at: Date.now(), status })
  recentStatuses.set(song.id, bucket)
  while (recentStatuses.size > RECENT_STATUS_SONG_LIMIT) {
    const oldest = recentStatuses.keys().next().value
    if (oldest === undefined) break
    recentStatuses.delete(oldest)
  }
}

export function getRecentSourceStatuses(songId: string, maxAge = 2 * 60 * 1000): SourceStatus[] {
  const bucket = recentStatuses.get(songId)
  if (!bucket) return []
  const now = Date.now()
  const list: SourceStatus[] = []
  for (const entry of bucket.values()) {
    if (now - entry.at > maxAge) continue
    list.push(entry.status)
  }
  return list.sort((a, b) => SOURCE_ORDER.indexOf(a.source) - SOURCE_ORDER.indexOf(b.source))
}

function toSourceStatus(
  source: string,
  label: string,
  item: ResolvedAudio | null,
  ms: number,
  note: string
): SourceStatus {
  if (!item) return { source, label, ok: false, full: null, ms, note }
  return {
    source,
    label,
    ok: true,
    full: item.full,
    seconds: item.seconds,
    ms
  }
}

/** 逐个探测当前歌曲在各音源的状态，用于「多源资源」面板 */
export async function checkAllSources(song: Song): Promise<SourceStatus[]> {
  const candidates = buildNeteaseCandidates(song)
  const tasks: Array<Promise<SourceStatus>> = candidates.map((candidate, index) =>
    (async () => {
      const started = Date.now()
      const item = await probeNeteaseCandidate(song, index).catch(() => null)
      return toSourceStatus(
        candidate.source,
        SOURCE_LABELS[candidate.source] || '网易云镜像',
        item,
        Date.now() - started,
        '未取到可用音频'
      )
    })()
  )

  tasks.push(
    (async () => {
      const started = Date.now()
      const item = await resolveGdStudioAudio(song).catch(() => null)
      return toSourceStatus(
        'netease:gdstudio',
        SOURCE_LABELS['netease:gdstudio'],
        item,
        Date.now() - started,
        '该曲目无权提供'
      )
    })()
  )

  tasks.push(
    (async () => {
      const started = Date.now()
      const list = await resolveMiguAudio(song).catch(() => [])
      return toSourceStatus('migu', SOURCE_LABELS.migu, list[0] || null, Date.now() - started, '未匹配到可播版本')
    })()
  )

  return Promise.all(tasks)
}
