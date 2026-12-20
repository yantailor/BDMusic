const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

export class HttpError extends Error {
  status: number
  constructor(message: string, status = 0) {
    super(message)
    this.status = status
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

interface RequestOptions {
  method?: string
  headers?: Record<string, string>
  body?: string
  timeout?: number
  retries?: number
  responseType?: 'json' | 'text'
}

export async function request<T = any>(url: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', headers = {}, body, timeout = 12000, retries = 2, responseType = 'json' } = options
  let lastError: unknown = null

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeout)
    try {
      const res = await fetch(url, {
        method,
        body,
        signal: controller.signal,
        redirect: 'follow',
        headers: {
          'User-Agent': UA,
          Accept: 'application/json, text/plain, */*',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          ...headers
        }
      })
      if (!res.ok) {
        throw new HttpError(`HTTP ${res.status}`, res.status)
      }
      const text = await res.text()
      if (responseType === 'text') return text as T
      const trimmed = text.trim()
      if (!trimmed) throw new HttpError('空响应')
      let parsed: unknown
      try {
        parsed = JSON.parse(trimmed)
      } catch {
        throw new HttpError('响应不是有效的 JSON')
      }
      // 第三方接口偶尔 200 + 纯文本/数字：直接判为异常，避免上层静默拿到空列表
      if (typeof parsed !== 'object' || parsed === null) {
        throw new HttpError('响应结构不是对象')
      }
      return parsed as T
    } catch (err) {
      lastError = err
      if (attempt < retries) await sleep(220 * (attempt + 1))
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastError instanceof Error ? lastError : new HttpError('网络请求失败')
}

export interface AudioProbe {
  ok: boolean
  contentType: string
  /** 音频总字节数，0 表示服务端未返回长度 */
  bytes: number
  /** 重定向后的真实地址（用于识别网易云试听路径） */
  finalUrl: string
}

/**
 * 探测一个音频候选地址：发一次 GET 拿响应头后立刻断开，不下载音频本体。
 * 用长度判断「完整曲目 / 30 秒试听」（部分镜像不支持 HEAD 或 Range，会直接挂起）。
 */
export async function probeAudio(url: string, timeout = 5000): Promise<AudioProbe> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': UA, Accept: 'audio/*,*/*;q=0.8' }
    })
    const contentType = (res.headers.get('content-type') || '').toLowerCase()
    const bytes = Number(res.headers.get('content-length') || 0)
    // 读完响应头即可，取消响应体避免下载整首
    await res.body?.cancel().catch(() => undefined)
    return { ok: res.ok, contentType, bytes, finalUrl: res.url || url }
  } catch {
    return { ok: false, contentType: '', bytes: 0, finalUrl: url }
  } finally {
    clearTimeout(timer)
  }
}

export const NET_EASE_HEADERS: Record<string, string> = {
  Referer: 'https://music.163.com/',
  Origin: 'https://music.163.com',
  Cookie: 'appver=8.9.70; os=pc; NMTID=00O1'
}

export const VKEYS_HEADERS: Record<string, string> = {
  Referer: 'https://api.vkeys.cn/'
}
