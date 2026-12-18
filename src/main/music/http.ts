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
      try {
        return JSON.parse(trimmed) as T
      } catch {
        throw new HttpError('响应不是有效的 JSON')
      }
    } catch (err) {
      lastError = err
      if (attempt < retries) await sleep(220 * (attempt + 1))
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastError instanceof Error ? lastError : new HttpError('网络请求失败')
}

export async function headRequest(url: string, timeout = 6500): Promise<{ ok: boolean; contentType: string; length: number }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'User-Agent': UA, Accept: 'audio/*,*/*;q=0.8' }
    })
    const contentType = (res.headers.get('content-type') || '').toLowerCase()
    const length = Number(res.headers.get('content-length') || 0)
    return { ok: res.ok, contentType, length }
  } catch {
    return { ok: false, contentType: '', length: 0 }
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
