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
  /** 是否找到了当前平台 / 架构可用的安装包；false 表示只能去 Release 页面手动挑 */
  assetMatched: boolean
  /** 当前平台显示名，如 Windows / macOS，用于回退文案 */
  platformLabel: string
  /** 当前架构显示名，如 x64 / arm64，用于回退文案 */
  arch: string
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

/** 只看平台无关的三种架构；其余（如 32 位 arm）一律当成匹配不上，宁可回退也不装错包 */
type ArchKind = 'arm64' | 'x64' | 'ia32' | 'unknown'

function archKindOf(arch: string): ArchKind {
  if (arch === 'arm64' || arch === 'arm') return 'arm64'
  if (arch === 'x64') return 'x64'
  if (arch === 'ia32') return 'ia32'
  return 'unknown'
}

/** 从附件名里识别架构标记；没写架构的视为通用包 */
function detectAssetArch(name: string): ArchKind | 'neutral' {
  const text = name.toLowerCase()
  if (/(^|[^a-z0-9])(arm64|aarch64)([^a-z0-9]|$)/.test(text)) return 'arm64'
  if (/(^|[^a-z0-9])(x64|x86_64|amd64)([^a-z0-9]|$)/.test(text)) return 'x64'
  if (/(^|[^a-z0-9])(ia32|i386|i686)([^a-z0-9]|$)/.test(text)) return 'ia32'
  return 'neutral'
}

/** 0 = 架构精确匹配，1 = 通用包，-1 = 其他架构（不能用） */
function assetScore(name: string, arch: ArchKind): number {
  const assetArch = detectAssetArch(name)
  if (assetArch === 'neutral') return 1
  return assetArch === arch ? 0 : -1
}

/** 在满足条件的附件里挑架构最合适的：优先精确架构，其次不带架构标记的通用包 */
function pickAsset(
  assets: LatestRelease['assets'],
  match: (name: string) => boolean,
  arch: ArchKind
): string | null {
  const candidates = assets
    .map((asset) => ({ asset, score: assetScore(asset.name, arch) }))
    .filter((item) => item.score >= 0 && match(item.asset.name))
    .sort((left, right) => left.score - right.score)
  return candidates[0]?.asset.url || null
}

function platformLabelOf(platform: NodeJS.Platform): string {
  if (platform === 'win32') return 'Windows'
  if (platform === 'darwin') return 'macOS'
  if (platform === 'linux') return 'Linux'
  return platform
}

function archLabelOf(arch: string): string {
  return arch === 'ia32' ? 'x86' : arch
}

/**
 * 按运行平台和架构挑安装包：
 * Windows 优先 Setup.exe、其次 portable（再退化到任意 exe）；macOS 优先 dmg、其次带 mac 标记的 zip。
 * 找不到当前平台 / 架构能用的附件时不硬塞其它平台的包，统一回退到 Release 页面。
 */
function pickDownloadUrl(
  release: LatestRelease,
  platform: NodeJS.Platform,
  arch: ArchKind
): { url: string; matched: boolean } {
  if (platform === 'win32') {
    const isExe = (name: string): boolean => /\.exe$/i.test(name)
    const setup = pickAsset(release.assets, (name) => isExe(name) && /setup/i.test(name), arch)
    if (setup) return { url: setup, matched: true }
    const portable = pickAsset(release.assets, (name) => isExe(name) && /portable/i.test(name), arch)
    if (portable) return { url: portable, matched: true }
    const anyExe = pickAsset(release.assets, isExe, arch)
    if (anyExe) return { url: anyExe, matched: true }
  } else if (platform === 'darwin') {
    const dmg = pickAsset(release.assets, (name) => /\.dmg$/i.test(name), arch)
    if (dmg) return { url: dmg, matched: true }
    // zip 两个平台都有，必须带 mac / darwin 标记才算数
    const macZip = pickAsset(
      release.assets,
      (name) => /\.zip$/i.test(name) && /(mac|darwin|osx)/i.test(name),
      arch
    )
    if (macZip) return { url: macZip, matched: true }
  }
  return { url: release.htmlUrl || RELEASE_PAGE, matched: false }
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
  const platform = process.platform
  const arch = process.arch
  const download = pickDownloadUrl(release, platform, archKindOf(arch))
  return {
    status: 'update',
    info: {
      // 展示与「不再提醒」都用去掉 v 前缀的版本号
      version: release.tag.trim().replace(/^v/i, ''),
      currentVersion,
      notes: release.body,
      downloadUrl: download.url,
      portable: isPortableRun(),
      assetMatched: download.matched,
      platformLabel: platformLabelOf(platform),
      arch: archLabelOf(arch)
    }
  }
}
