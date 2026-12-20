import { app } from 'electron'

/**
 * 检查更新：更新源是公开的 releases 仓库，客户端不带任何 token，只读 GitHub API。
 * 这里只负责请求、版本比较和安装包挑选；弹窗与「不再提醒」的持久化交给渲染层。
 */

const RELEASE_REPO = 'yantailor/BDMusic-releases'
const LATEST_RELEASE_API = `https://api.github.com/repos/${RELEASE_REPO}/releases/latest`
const RELEASE_PAGE = `https://github.com/${RELEASE_REPO}/releases/latest`
/** 后台任务，超时宁可放弃也不要拖住启动流程 */
const REQUEST_TIMEOUT = 7000

export interface UpdateInfo {
  /** 远端版本号（已去掉 tag 上的 v 前缀） */
  version: string
  /** 当前运行的版本号 */
  currentVersion: string
  /** Release body 原文，渲染层按纯文本换行展示 */
  notes: string
  /** 「下载更新」打开的地址 */
  downloadUrl: string
  /** 绿色版：需要提示替换当前 exe */
  portable: boolean
}

/** 显式区分「有更新 / 已是最新 / 检查失败」，手动检查时失败不能被当成最新版 */
export type UpdateCheckResult =
  | { status: 'update'; info: UpdateInfo }
  | { status: 'latest'; currentVersion: string }
  | { status: 'error' }

interface LatestRelease {
  tag: string
  body: string
  htmlUrl: string
  assets: { name: string; url: string }[]
}

/** 404 表示仓库还没发过 Release，其余失败都按检查失败上报 */
type FetchOutcome = { state: 'ok'; release: LatestRelease } | { state: 'none' } | { state: 'error' }

interface ParsedVersion {
  numbers: number[]
  pre: string[]
}

function parseVersion(raw: string): ParsedVersion | null {
  const text = String(raw).trim().replace(/^v/i, '')
  const matched = /^(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text)
  if (!matched) return null
  return {
    numbers: matched[1].split('.').map((part) => Number(part)),
    pre: matched[2] ? matched[2].split('.') : []
  }
}

/** 语义化版本比较：>0 表示 a 更新，0 表示相同，<0 表示 a 更旧 */
function compareVersions(a: ParsedVersion, b: ParsedVersion): number {
  const length = Math.max(a.numbers.length, b.numbers.length)
  for (let i = 0; i < length; i += 1) {
    const left = a.numbers[i] ?? 0
    const right = b.numbers[i] ?? 0
    if (left !== right) return left - right
  }
  // 同号时正式版比预发布版更新
  if (!a.pre.length && !b.pre.length) return 0
  if (!a.pre.length) return 1
  if (!b.pre.length) return -1
  const preLength = Math.max(a.pre.length, b.pre.length)
  for (let i = 0; i < preLength; i += 1) {
    const left = a.pre[i]
    const right = b.pre[i]
    if (left === undefined) return -1
    if (right === undefined) return 1
    if (left === right) continue
    const leftIsNumber = /^\d+$/.test(left)
    const rightIsNumber = /^\d+$/.test(right)
    if (leftIsNumber && rightIsNumber) return Number(left) - Number(right)
    if (leftIsNumber) return -1
    if (rightIsNumber) return 1
    return left < right ? -1 : 1
  }
  return 0
}

/** 只有远端版本严格高于当前版本才算有更新，避免误报降级 */
function isNewerVersion(remote: string, current: string): boolean {
  const remoteVersion = parseVersion(remote)
  const currentVersion = parseVersion(current)
  if (!remoteVersion || !currentVersion) return false
  return compareVersions(remoteVersion, currentVersion) > 0
}

/** 绿色版运行时 electron-builder 会把 exe 所在目录写进 PORTABLE_EXECUTABLE_DIR */
function isPortableRun(): boolean {
  return Boolean(process.env.PORTABLE_EXECUTABLE_DIR)
}

/**
 * 挑安装包：优先 Setup 安装包，其次 portable exe（含未明确命名的 exe），
 * 都没有时退回 Release 页面，至少让用户能自己下载。
 */
function pickDownloadUrl(release: LatestRelease): string {
  const exeAssets = release.assets.filter((asset) => /\.exe$/i.test(asset.name))
  const setup = exeAssets.find((asset) => /setup/i.test(asset.name))
  if (setup) return setup.url
  const portable = exeAssets.find((asset) => /portable/i.test(asset.name))
  if (portable) return portable.url
  return exeAssets[0]?.url || release.htmlUrl || RELEASE_PAGE
}

async function fetchLatestRelease(): Promise<FetchOutcome> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT)
  try {
    const response = await fetch(LATEST_RELEASE_API, {
      signal: controller.signal,
      headers: {
        // GitHub API 强制要求 User-Agent
        'User-Agent': `BD-Music/${app.getVersion()}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      }
    })
    // 仓库还没发过 Release：当作没有更新
    if (response.status === 404) return { state: 'none' }
    // 限流、服务异常一律按检查失败上报，避免被误判成“已是最新”
    if (!response.ok) return { state: 'error' }
    const raw = (await response.json()) as Record<string, unknown>
    const tag = typeof raw.tag_name === 'string' ? raw.tag_name : ''
    if (!tag) return { state: 'error' }
    const assets = Array.isArray(raw.assets)
      ? raw.assets
          .map((item) => item as { name?: unknown; browser_download_url?: unknown })
          .filter(
            (item) =>
              typeof item.name === 'string' &&
              typeof item.browser_download_url === 'string' &&
              /^https?:\/\//i.test(item.browser_download_url)
          )
          .map((item) => ({
            name: item.name as string,
            url: item.browser_download_url as string
          }))
      : []
    return {
      state: 'ok',
      release: {
        tag,
        body: typeof raw.body === 'string' ? raw.body : '',
        htmlUrl: typeof raw.html_url === 'string' ? raw.html_url : '',
        assets
      }
    }
  } catch {
    // 超时、断网、返回内容不是 JSON：都算检查失败
    return { state: 'error' }
  } finally {
    clearTimeout(timer)
  }
}

/** 检查更新：调用方按 status 区分有更新、已是最新与检查失败 */
export async function checkUpdate(): Promise<UpdateCheckResult> {
  const outcome = await fetchLatestRelease()
  if (outcome.state === 'error') return { status: 'error' }
  const currentVersion = app.getVersion()
  if (outcome.state === 'none') return { status: 'latest', currentVersion }
  const release = outcome.release
  if (!isNewerVersion(release.tag, currentVersion)) return { status: 'latest', currentVersion }
  return {
    status: 'update',
    info: {
      // 展示与「不再提醒」都用去掉 v 前缀的版本号
      version: release.tag.trim().replace(/^v/i, ''),
      currentVersion,
      notes: release.body,
      downloadUrl: pickDownloadUrl(release),
      portable: isPortableRun()
    }
  }
}
