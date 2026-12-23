#!/usr/bin/env node
/**
 * 把 landing/ 里的静态分享落地页推到 yantailor/BDMusic-releases 的 gh-pages 分支。
 *
 * 用法（仓库根目录）：
 *   node scripts/publish-landing.mjs --dry-run
 *   node scripts/publish-landing.mjs
 *
 * 做的事：
 *   1. 读本机发布 token（与 publish-release.mjs 同一套取值顺序）；
 *   2. 把 landing/index.html 与 .nojekyll 提交到 gh-pages 分支（内容没变就跳过）；
 *   3. 顺手查一下 Pages 是否已开启；没开且有权限就开，没权限就打印网页上要点的步骤。
 *
 * 静态站地址：https://yantailor.github.io/BDMusic-releases/?id=<歌曲 id>&source=<来源>
 * token 只在本机读取，不打印、不写回仓库、不进日志。
 *
 * 退出码：0 成功（或演练通过）；1 前置检查 / 凭据 / 网络 / API 失败。
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { request as httpsRequest } from 'node:https'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const API_ROOT = 'https://api.github.com'
const OWNER = 'yantailor'
const REPO = 'BDMusic-releases'
const BRANCH = 'gh-pages'
const USER_AGENT = 'BD-Music-landing-publisher'
const API_TIMEOUT_MS = 30_000
const SITE_URL = `https://${OWNER.toLowerCase()}.github.io/${REPO}/`
const COMMIT_MESSAGE = 'docs: 更新分享落地页'

// scripts/ → 仓库根目录
const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const TOKEN_DIR = join(process.env.USERPROFILE || homedir(), '.bdmusic')
const TOKEN_FILES = [
  join(TOKEN_DIR, 'bdm-token.txt'),
  join(TOKEN_DIR, 'bdm-token'),
  join(TOKEN_DIR, 'release-token'),
  join(TOKEN_DIR, 'release-token.txt')
]

function fail(message) {
  console.error(`\n✗ ${message}`)
  process.exit(1)
}

function parseArgs(argv) {
  const options = { dryRun: false, help: false }
  for (const arg of argv) {
    if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else fail(`未知参数：${arg}（可用：--dry-run、--help）`)
  }
  return options
}

const HELP = `用法：node scripts/publish-landing.mjs [选项]

  --dry-run  只检查 token、读取落地页、查 gh-pages 分支现状，不发任何写请求
  --help     显示本说明

落地页源文件：landing/index.html（推送后成为 gh-pages 分支根目录的 index.html）
站点地址：${SITE_URL}?id=<歌曲 id>&source=<来源>
token 取值顺序：环境变量 BDMUSIC_RELEASE_TOKEN → %USERPROFILE%\\.bdmusic\\bdm-token.txt → bdm-token → release-token → release-token.txt`

function printTokenHelp(reason) {
  console.error(
    [
      '',
      `✗ ${reason}`,
      '',
      '发布 token 需要 yantailor/BDMusic-releases 的 Contents 读写权限，存到本机：',
      '  %USERPROFILE%\\.bdmusic\\release-token.txt（或 release-token / bdm-token.txt）',
      '文件里只放 token 本身，不要引号、不要前缀、不要多行。',
      '',
      '生成步骤见 docs/release.md「第 6 步」，配好后重跑本脚本。'
    ].join('\n')
  )
}

/** 返回 { token, source } / { invalid } / null；绝不打印 token 内容 */
function readToken() {
  const fromEnv = (process.env.BDMUSIC_RELEASE_TOKEN || '').trim()
  if (fromEnv) {
    if (/\s/.test(fromEnv)) return { invalid: '环境变量 BDMUSIC_RELEASE_TOKEN 里混入了空白字符' }
    return { token: fromEnv, source: '环境变量 BDMUSIC_RELEASE_TOKEN' }
  }
  const tokenFile = TOKEN_FILES.find((path) => existsSync(path))
  if (!tokenFile) return null
  let text = ''
  try {
    text = readFileSync(tokenFile, 'utf8')
  } catch (error) {
    return { invalid: `读取 ${tokenFile} 失败（${error.message}）` }
  }
  const token = text.replace(/^\uFEFF/, '').trim()
  if (!token) return { invalid: `${tokenFile} 是空的` }
  if (/\s/.test(token)) return { invalid: `${tokenFile} 里只能放一行 token，不能有换行或空格` }
  return { token, source: tokenFile }
}

/** 调用 GitHub REST API；返回 { status, json, text } */
function apiRequest(url, method, token, payload) {
  return new Promise((resolvePromise, rejectPromise) => {
    const body = payload === undefined ? null : Buffer.from(JSON.stringify(payload), 'utf8')
    const headers = {
      'User-Agent': USER_AGENT,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      Authorization: `Bearer ${token}`
    }
    if (body) {
      headers['Content-Type'] = 'application/json; charset=utf-8'
      headers['Content-Length'] = body.length
    }
    const request = httpsRequest(url, { method, headers, timeout: API_TIMEOUT_MS }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let json = null
        try {
          json = JSON.parse(text)
        } catch {
          json = null
        }
        resolvePromise({ status: response.statusCode, json, text })
      })
    })
    request.on('timeout', () => request.destroy(new Error('请求超时')))
    request.on('error', rejectPromise)
    if (body) request.write(body)
    request.end()
  })
}

/** GitHub 的 blob sha：sha1("blob <字节数>\0" + 内容)，用来判断文件有没有变 */
function blobShaOf(content) {
  const buffer = Buffer.from(content, 'utf8')
  return createHash('sha1')
    .update(`blob ${buffer.length}\u0000`)
    .update(buffer)
    .digest('hex')
}

function describeApiError(response) {
  return response?.json?.message || (response?.text || '').slice(0, 300) || '（无返回内容）'
}

function ensureOk(response, action) {
  if (response.status >= 200 && response.status < 300) return response.json
  if (response.status === 401) {
    printTokenHelp('token 无效或已过期（GitHub 返回 401）。')
    process.exit(1)
  }
  if (response.status === 403) {
    fail(`token 没有 ${OWNER}/${REPO} 的写入权限（GitHub 返回 403）：${describeApiError(response)}`)
  }
  fail(`${action}失败（HTTP ${response.status}）：${describeApiError(response)}`)
}

function readLandingFiles() {
  const indexPath = join(root, 'landing', 'index.html')
  if (!existsSync(indexPath)) fail(`找不到落地页源文件：${indexPath}`)
  const html = readFileSync(indexPath, 'utf8')
  if (!html.includes('bdmusic://song/')) fail('落地页里没有唤起 bdmusic:// 的代码，先检查 landing/index.html。')
  return [
    { path: 'index.html', content: html },
    // 让 GitHub Pages 跳过 Jekyll，纯静态文件原样发出去
    { path: '.nojekyll', content: '' }
  ].map((file) => ({ ...file, sha: blobShaOf(file.content) }))
}

async function readBranchRef(token) {
  const response = await apiRequest(`${API_ROOT}/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}`, 'GET', token)
  if (response.status === 200) return response.json
  if (response.status === 404) return null
  if (response.status === 401) {
    printTokenHelp('token 无效或已过期（GitHub 返回 401）。')
    process.exit(1)
  }
  if (response.status === 409) return null // 空仓库：还没有任何分支
  fail(`查询 ${BRANCH} 分支失败（HTTP ${response.status}）：${describeApiError(response)}`)
}

/** 已推送的内容是否与本地一致：比对根目录 tree 里的 blob sha */
async function remoteTreeShas(token, commitSha, files) {
  const commit = await apiRequest(
    `${API_ROOT}/repos/${OWNER}/${REPO}/git/commits/${commitSha}`,
    'GET',
    token
  )
  const treeSha = ensureOk(commit, '读取 gh-pages 最新提交').tree?.sha
  if (!treeSha) return false
  const tree = await apiRequest(`${API_ROOT}/repos/${OWNER}/${REPO}/git/trees/${treeSha}`, 'GET', token)
  const listed = ensureOk(tree, '读取 gh-pages 文件列表').tree || []
  const map = new Map(listed.map((entry) => [entry.path, entry.sha]))
  return files.every((file) => map.get(file.path) === file.sha)
}

async function publish(files, token, existingRef) {
  const parentSha = existingRef?.object?.sha || null

  // 1. 先把两个文件写成 blob
  const blobs = []
  for (const file of files) {
    const created = await apiRequest(`${API_ROOT}/repos/${OWNER}/${REPO}/git/blobs`, 'POST', token, {
      content: file.content,
      encoding: 'utf-8'
    })
    blobs.push({
      path: file.path,
      mode: '100644',
      type: 'blob',
      sha: ensureOk(created, `上传 ${file.path}`).sha
    })
  }

  // 2. 合成 tree：已有分支时以它的根目录为基底，只替换这两个文件
  let baseTree = null
  if (parentSha) {
    const parent = await apiRequest(
      `${API_ROOT}/repos/${OWNER}/${REPO}/git/commits/${parentSha}`,
      'GET',
      token
    )
    baseTree = ensureOk(parent, '读取 gh-pages 最新提交').tree?.sha || null
  }
  const tree = await apiRequest(`${API_ROOT}/repos/${OWNER}/${REPO}/git/trees`, 'POST', token, {
    ...(baseTree ? { base_tree: baseTree } : {}),
    tree: blobs
  })
  const treeSha = ensureOk(tree, '创建目录树').sha

  // 3. 提交；新分支用孤立提交，不把 release 仓库的历史拖过来
  const commit = await apiRequest(`${API_ROOT}/repos/${OWNER}/${REPO}/git/commits`, 'POST', token, {
    message: COMMIT_MESSAGE,
    tree: treeSha,
    parents: parentSha ? [parentSha] : []
  })
  const commitSha = ensureOk(commit, '创建提交').sha

  if (parentSha) {
    const updated = await apiRequest(
      `${API_ROOT}/repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH}`,
      'PATCH',
      token,
      { sha: commitSha, force: false }
    )
    ensureOk(updated, `更新 ${BRANCH} 分支`)
  } else {
    const created = await apiRequest(`${API_ROOT}/repos/${OWNER}/${REPO}/git/refs`, 'POST', token, {
      ref: `refs/heads/${BRANCH}`,
      sha: commitSha
    })
    ensureOk(created, `创建 ${BRANCH} 分支`)
  }
  return commitSha
}

/** 查询 Pages 状态；没开启时尝试开启，没权限就返回需要人工点的步骤 */
async function ensurePages(token) {
  const status = await apiRequest(`${API_ROOT}/repos/${OWNER}/${REPO}/pages`, 'GET', token)
  if (status.status === 200) {
    return { enabled: true, url: status.json?.html_url || SITE_URL, detail: status.json }
  }
  if (status.status !== 404) {
    return { enabled: false, error: `查询 Pages 状态失败（HTTP ${status.status}）：${describeApiError(status)}` }
  }

  const created = await apiRequest(`${API_ROOT}/repos/${OWNER}/${REPO}/pages`, 'POST', token, {
    source: { branch: BRANCH, path: '/' }
  })
  if (created.status === 201 || created.status === 200) {
    return { enabled: true, url: created.json?.html_url || SITE_URL, detail: created.json }
  }
  if (created.status === 403 || created.status === 404) {
    return { enabled: false, forbidden: true, error: describeApiError(created) }
  }
  return { enabled: false, error: `开启 Pages 失败（HTTP ${created.status}）：${describeApiError(created)}` }
}

function printManualPagesSteps(reason) {
  console.log(
    [
      '',
      '⚠ gh-pages 分支已就位，但脚本没有权限开启 GitHub Pages。',
      `  原因：${reason}`,
      '',
      '请在浏览器里点这三步（只做一次）：',
      `  1. 打开 https://github.com/${OWNER}/${REPO}/settings/pages`,
      '  2. Build and deployment → Source 选「Deploy from a branch」',
      `  3. Branch 选「${BRANCH}」、目录保持「/ (root)」，点 Save`,
      '',
      '保存后等 1～2 分钟，再打开下面这个地址确认能显示落地页：',
      `  ${SITE_URL}?id=118197&source=netease`,
      '',
      '想让脚本以后能自动开 Pages，给 token 补一项 Repository permissions → Pages: Read and write。'
    ].join('\n')
  )
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log(HELP)
    return 0
  }

  const files = readLandingFiles()
  console.log('分享落地页')
  console.log(`  仓库     ${OWNER}/${REPO}（分支 ${BRANCH}）`)
  console.log(`  地址     ${SITE_URL}?id=<歌曲 id>&source=<来源>`)
  for (const file of files) console.log(`  文件     ${file.path}（${Buffer.byteLength(file.content, 'utf8')} 字节）`)

  const credential = readToken()
  if (!credential || credential.invalid) {
    if (credential?.invalid) printTokenHelp(credential.invalid)
    else printTokenHelp('本机没有找到发布 token。')
    return 1
  }
  console.log(`凭据来源：${credential.source}`)
  const token = credential.token

  let existingRef
  try {
    existingRef = await readBranchRef(token)
  } catch (error) {
    fail(`连接 GitHub 失败（${error.message}）。检查网络后重试。`)
  }

  if (!existingRef) {
    console.log(`\n→ ${BRANCH} 分支还不存在，将新建一个只放落地页的分支`)
  } else {
    const same = await remoteTreeShas(token, existingRef.object.sha, files)
    if (same) {
      console.log(`\n✓ ${BRANCH} 分支上的落地页与本地一致，无需更新`)
      const pages = await ensurePages(token)
      if (pages.enabled) console.log(`  Pages 已开启：${pages.url}`)
      else printManualPagesSteps(pages.error || 'Pages 尚未开启')
      return 0
    }
    console.log(`\n→ ${BRANCH} 分支已存在，将更新落地页内容`)
  }

  if (options.dryRun) {
    console.log('\n演练模式：以上内容都已读取，未发送任何写请求。')
    const pages = await apiRequest(`${API_ROOT}/repos/${OWNER}/${REPO}/pages`, 'GET', token)
    if (pages.status === 200) console.log(`  Pages 已开启：${pages.json?.html_url || SITE_URL}`)
    else if (pages.status === 404) console.log('  Pages 尚未开启（正式执行时会尝试开启，没权限会给出网页操作步骤）')
    else console.log(`  Pages 状态查询返回 HTTP ${pages.status}`)
    console.log('✓ 演练完成')
    return 0
  }

  let commitSha
  try {
    commitSha = await publish(files, token, existingRef)
  } catch (error) {
    fail(`推送落地页失败（${error.message}）。检查网络后重试，不要连点。`)
  }
  console.log(`\n✓ 已推送到 ${BRANCH}：${commitSha.slice(0, 7)}`)

  const pages = await ensurePages(token)
  if (pages.enabled) {
    console.log(
      [
        '',
        `✓ GitHub Pages 已开启：${pages.url}`,
        '  首次发布通常要等 1～2 分钟生效，然后打开下面这个地址验证：',
        `  ${SITE_URL}?id=118197&source=netease`
      ].join('\n')
    )
  } else if (pages.forbidden) {
    printManualPagesSteps(`token 只有 Contents 权限（GitHub 返回：${pages.error}）`)
  } else {
    printManualPagesSteps(pages.error || '未知原因')
  }
  return 0
}

main()
  .then((code) => process.exit(code))
  .catch((error) => fail(error?.stack || String(error)))
