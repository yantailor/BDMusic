import { app, shell } from 'electron'
import { mkdir, readFile, writeFile } from 'fs/promises'
import { join } from 'path'
import { release } from 'os'
import { FEEDBACK_MAX_LENGTH } from '../shared/constants'

/** 默认反馈仓库（私有库，token 需要带该仓库的 issue 写权限），首次运行会写进本地配置文件 */
const DEFAULT_FEEDBACK_REPO = 'yantailor/BDMusic-feedback'
/** 配置文件名：与其它应用数据一起放在 <userData> 下，目录名取 package.json 的 bd-music */
const FEEDBACK_CONFIG_FILE = 'feedback.json'
const GITHUB_API = 'https://api.github.com'
const REQUEST_TIMEOUT = 15000
/** issue 标题前缀 */
const FEEDBACK_TITLE_PREFIX = '[反馈]'
/** 仓库地址必须是 owner/name 形式 */
const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/

/**
 * 代码内置的默认 token（首次运行用它生成配置文件，之后以文件内容为准）。
 *
 * 这里存的不是明文，而是用固定密钥做 XOR 再 Base64 后的密文，运行时才还原，
 * 避免 token 以明文形式出现在源码和打包产物里；任何情况下都不会写进日志。
 *
 * 更换内置默认 token 时只需要改这一处：把下面的常量整体换成新密文。
 * 生成密文（Node）：
 *   node -e "const k=Buffer.from('bdmusic-feedback-2026');const p=Buffer.from('真实token','utf8');const o=Buffer.alloc(p.length);for(let i=0;i<p.length;i++)o[i]=p[i]^k[i%k.length];console.log(o.toString('base64'))"
 */
const FEEDBACK_TOKEN_CIPHER =
  'BQ0ZHQYLPF0HETpVUyA2JGkEY3sGEzUMRR0OMGEDVyIBPTBXKEYHXApADgEnOAUKORghLy0OUSQLMWx9QHRSO1cYQR9QFGIUKzAgFjQ1XW9xdnNwNwYeQjBeCHkK'
const FEEDBACK_TOKEN_KEY = 'bdmusic-feedback-2026'

/** 把混淆后的默认 token 还原成明文，仅供生成配置文件时使用 */
function revealToken(): string {
  const raw = Buffer.from(FEEDBACK_TOKEN_CIPHER, 'base64')
  const key = Buffer.from(FEEDBACK_TOKEN_KEY, 'utf8')
  const plain = Buffer.alloc(raw.length)
  for (let i = 0; i < raw.length; i++) plain[i] = raw[i] ^ key[i % key.length]
  return plain.toString('utf8')
}

export interface FeedbackResult {
  ok: boolean
  /** ok 为 false 时给用户看的提示，不含任何凭据 */
  message?: string
}

interface FeedbackConfig {
  token: string
  repo: string
}

export interface FeedbackConfigInfo {
  path: string
  /** 打开文件失败时的原因，成功时为空 */
  error?: string
}

function configDir(): string {
  // 与应用数据目录保持一致（绿色版会指向 exe 同级的 data 目录），不再单独用 bdmusic 目录
  return app.getPath('userData')
}

/** 配置文件绝对路径（%APPDATA%\bd-music\feedback.json） */
export function feedbackConfigPath(): string {
  return join(configDir(), FEEDBACK_CONFIG_FILE)
}

/** 用代码内置的默认值生成配置文件 */
async function createDefaultConfig(): Promise<FeedbackConfig> {
  const config: FeedbackConfig = { token: revealToken(), repo: DEFAULT_FEEDBACK_REPO }
  try {
    await mkdir(configDir(), { recursive: true })
    await writeFile(feedbackConfigPath(), `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  } catch {
    // 配置文件写不出来时先用内存里的默认值，不阻塞本次提交
  }
  return config
}

/**
 * 读取本地反馈配置：文件不存在时用默认值自动生成；内容不完整时报错让用户自己修正。
 * token 只在内存中使用，不写日志。
 */
export async function ensureFeedbackConfig(): Promise<FeedbackConfig> {
  let text: string | null = null
  try {
    text = await readFile(feedbackConfigPath(), 'utf8')
  } catch {
    text = null
  }
  if (text === null) return createDefaultConfig()

  let parsed: Partial<FeedbackConfig> = {}
  try {
    parsed = JSON.parse(text) as Partial<FeedbackConfig>
  } catch {
    parsed = {}
  }
  const token = typeof parsed.token === 'string' ? parsed.token.trim() : ''
  const repo = typeof parsed.repo === 'string' ? parsed.repo.trim() : ''
  if (token && REPO_PATTERN.test(repo)) return { token, repo }
  throw new Error('反馈配置文件内容不完整，请检查 token 与 repo 字段')
}

/** 打开本地反馈配置文件，方便用户直接修改 token / 仓库 */
export async function openFeedbackConfig(): Promise<FeedbackConfigInfo> {
  try {
    await ensureFeedbackConfig()
  } catch {
    // 文件存在但格式有问题时也允许打开，让用户自行修正
  }
  const path = feedbackConfigPath()
  const error = await shell.openPath(path)
  return { path, error: error || undefined }
}

function buildIssue(content: string): { title: string; body: string } {
  const firstLine = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean)
  const summary = firstLine && firstLine.length > 0 ? firstLine : '用户反馈'
  const title = `${FEEDBACK_TITLE_PREFIX} ${summary.length > 48 ? `${summary.slice(0, 48)}…` : summary}`
  const body = [
    content,
    '',
    '---',
    `- App 版本：v${app.getVersion()}`,
    `- 系统：${process.platform} ${release()}`,
    `- Electron：${process.versions.electron ?? 'unknown'}`,
    `- 提交时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`
  ].join('\n')
  return { title, body }
}

function describeStatus(status: number): string {
  if (status === 401 || status === 403) return '提交失败：GitHub 授权无效或没有该仓库权限'
  if (status === 404) return '提交失败：找不到反馈仓库或没有访问权限'
  if (status === 422) return '提交失败：反馈内容不符合 GitHub 的要求'
  if (status === 429) return '提交过于频繁，请稍后再试'
  if (status >= 500) return 'GitHub 服务暂时不可用，请稍后再试'
  return `提交失败（HTTP ${status}）`
}

export async function sendFeedback(raw: string): Promise<FeedbackResult> {
  const content = typeof raw === 'string' ? raw.trim() : ''
  if (!content) return { ok: false, message: '请先填写反馈内容' }
  if (content.length > FEEDBACK_MAX_LENGTH) return { ok: false, message: `反馈内容不能超过 ${FEEDBACK_MAX_LENGTH} 字` }

  let config: FeedbackConfig
  try {
    config = await ensureFeedbackConfig()
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '反馈配置读取失败' }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT)
  try {
    const response = await fetch(`${GITHUB_API}/repos/${config.repo}/issues`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${config.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        'User-Agent': 'BD-Music-Feedback'
      },
      body: JSON.stringify(buildIssue(content))
    })
    if (response.ok) return { ok: true }
    return { ok: false, message: describeStatus(response.status) }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return { ok: false, message: '提交超时，请检查网络后重试' }
    return { ok: false, message: '提交失败，请检查网络后重试' }
  } finally {
    clearTimeout(timer)
  }
}
