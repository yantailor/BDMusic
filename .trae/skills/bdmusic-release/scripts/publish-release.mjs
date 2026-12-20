#!/usr/bin/env node
/**
 * 用本机保存的 token 把安装包发布到 yantailor/BDMusic-releases。
 *
 * 用法（仓库根目录、Node 20）：
 *   node .trae/skills/bdmusic-release/scripts/publish-release.mjs --dry-run
 *   node .trae/skills/bdmusic-release/scripts/publish-release.mjs
 *   node .trae/skills/bdmusic-release/scripts/publish-release.mjs --version 1.2.0 --notes-file D:\tmp\notes.md
 *
 * token 来源（按顺序取第一个有效值）：
 *   1. 环境变量 BDMUSIC_RELEASE_TOKEN
 *   2. %USERPROFILE%\.bdmusic\release-token（Windows 上等价于 ~/.bdmusic/release-token）
 *   3. %USERPROFILE%\.bdmusic\release-token.txt（Windows 默认隐藏扩展名，容易存成 .txt）
 * token 只在本机读取，不打印、不写回仓库、不进日志。
 *
 * 退出码：0 成功（或演练通过）；1 前置检查 / 凭据 / 网络 / API 失败。
 */
import { spawnSync } from 'node:child_process'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { request as httpsRequest } from 'node:https'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const API_ROOT = 'https://api.github.com'
const OWNER = 'yantailor'
const REPO = 'BDMusic-releases'
const USER_AGENT = 'BD-Music-release-script'
const API_TIMEOUT_MS = 30_000
const UPLOAD_IDLE_TIMEOUT_MS = 120_000

// .trae/skills/bdmusic-release/scripts → 仓库根目录
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')

function fail(message) {
  console.error(`\n✗ ${message}`)
  process.exit(1)
}

function parseArgs(argv) {
  const options = { dryRun: false, version: null, notesFile: null, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const [key, inline] = arg.split(/=(.*)/s)
    const takeValue = () => {
      const value = inline ?? argv[i + 1]
      if (!value || (inline === undefined && value.startsWith('--'))) fail(`${key} 缺少参数值`)
      if (inline === undefined) i += 1
      return value
    }
    switch (key) {
      case '--dry-run':
        options.dryRun = true
        break
      case '--version':
        options.version = takeValue().trim().replace(/^v/i, '')
        break
      case '--notes-file':
        options.notesFile = takeValue()
        break
      case '--help':
      case '-h':
        options.help = true
        break
      default:
        fail(`未知参数：${arg}（可用：--dry-run、--version <x.y.z>、--notes-file <path>、--help）`)
    }
  }
  return options
}

const HELP = `用法：node .trae/skills/bdmusic-release/scripts/publish-release.mjs [选项]

  --dry-run            只打印将要创建的 tag、标题、正文长度和附件大小，不发任何请求
  --version <x.y.z>    要发布的版本号（默认读 package.json）
  --notes-file <path>  Release 正文文件（默认从 CHANGELOG.md 对应版本那一节截取）
  --help               显示本说明

token 取值顺序：环境变量 BDMUSIC_RELEASE_TOKEN → %USERPROFILE%\\.bdmusic\\release-token → 同目录的 release-token.txt`

function printTokenHelp(reason) {
  console.error(
    [
      '',
      `✗ ${reason}`,
      '',
      '生成 token（Fine-grained，只给发布仓库写权限，约两分钟）：',
      '  1. 打开 https://github.com/settings/tokens?type=beta → Generate new token',
      `  2. Resource owner 选 ${OWNER}；Repository access 选 Only select repositories，只勾 ${OWNER}/${REPO}`,
      '  3. Repository permissions → Contents 设为 Read and write（其余保持 No access）',
      '  4. Generate token，复制以 github_pat_ 开头的那一串',
      '',
      '存到本机（token 只留在本机文件里，不进仓库、不进代码）：',
      '  New-Item -ItemType Directory -Force "$env:USERPROFILE\\.bdmusic" | Out-Null',
      '  Set-Content "$env:USERPROFILE\\.bdmusic\\release-token" -Value "<粘贴 token>" -NoNewline -Encoding ascii',
      '',
      '或者临时使用环境变量：$env:BDMUSIC_RELEASE_TOKEN = "<粘贴 token>"',
      '',
      '配置好后重跑本脚本；没有凭据时脚本只提示，不会重试。'
    ].join('\n')
  )
}

const TOKEN_DIR = join(process.env.USERPROFILE || homedir(), '.bdmusic')
// Windows 默认隐藏扩展名，用户很可能存成 release-token.txt；两个都找，先无后缀
const TOKEN_FILES = [join(TOKEN_DIR, 'release-token'), join(TOKEN_DIR, 'release-token.txt')]

/** 返回 { token, source } 或 null；绝不打印 token 内容 */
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
  const source = tokenFile.endsWith('.txt')
    ? `${tokenFile}（检测到文件名带 .txt，建议重命名成 release-token）`
    : tokenFile
  return { token, source }
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

/** 从 CHANGELOG 里截取指定版本那一节，去掉标题行与文末链接定义 */
function extractChangelogSection(text, version) {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex((line) => {
    const matched = /^##\s*\[?v?([^\]\s]+)\]?/.exec(line)
    return matched && matched[1] === version
  })
  if (start === -1) return null

  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##\s/.test(lines[i])) {
      end = i
      break
    }
  }

  const section = lines
    .slice(start + 1, end)
    .filter((line) => !/^\[[^\]]+\]:\s*\S+/.test(line))
  while (section.length && !section[0].trim()) section.shift()
  while (section.length && !section[section.length - 1].trim()) section.pop()
  return section.join('\n')
}

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

/** 调用 GitHub REST API；返回 { status, json, text } */
function apiRequest(method, url, token, payload) {
  return new Promise((resolvePromise, rejectPromise) => {
    const body = payload ? Buffer.from(JSON.stringify(payload), 'utf8') : null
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

/** 流式上传单个附件，不把整包读进内存 */
function uploadAsset({ uploadUrl, token, filePath, name, size }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const url = new URL(uploadUrl.replace(/\{.*$/, ''))
    url.searchParams.set('name', name)

    const request = httpsRequest(
      url,
      {
        method: 'POST',
        timeout: UPLOAD_IDLE_TIMEOUT_MS,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/octet-stream',
          'Content-Length': size
        }
      },
      (response) => {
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
      }
    )
    request.on('timeout', () => request.destroy(new Error(`上传 ${name} 超时`)))
    request.on('error', rejectPromise)

    const stream = createReadStream(filePath)
    let sent = 0
    let nextMark = 10
    stream.on('data', (chunk) => {
      sent += chunk.length
      const percent = Math.min(100, Math.floor((sent / size) * 100))
      if (percent >= nextMark) {
        process.stdout.write(`\r  ${name}：${percent}%`)
        nextMark = percent + 10
      }
    })
    stream.on('error', (error) => {
      request.destroy()
      rejectPromise(error)
    })
    stream.pipe(request)
  })
}

function describeApiError(response) {
  const detail = response?.json?.message || (response?.text || '').slice(0, 300)
  return detail || '（无返回内容）'
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log(HELP)
    return 0
  }

  // 1. 版本号：默认 package.json，显式指定时必须与之一致
  const pkg = readJson(join(root, 'package.json'))
  const pkgVersion = String(pkg.version || '').trim()
  const version = options.version || pkgVersion
  if (!version) fail('package.json 里没有 version 字段')
  if (version !== pkgVersion) {
    fail(`要发布的版本是 ${version}，但 package.json 是 ${pkgVersion}。先统一版本号再发布。`)
  }

  // 2. 版本号三处一致（package.json / CHANGELOG / 最新 tag）
  console.log('→ 校验版本号（scripts/version-check.mjs）')
  const check = spawnSync(process.execPath, [join('scripts', 'version-check.mjs')], {
    cwd: root,
    encoding: 'utf8'
  })
  if (check.error) fail(`跑不起来 scripts/version-check.mjs：${check.error.message}`)
  if (check.stdout) process.stdout.write(check.stdout)
  if (check.status !== 0) {
    if (check.stderr) process.stderr.write(check.stderr)
    fail('版本号校验未通过，已中止发布。先让 package.json、CHANGELOG.md、git tag 三处一致。')
  }

  // 3. 正文
  const tag = `v${version}`
  let body = ''
  let bodySource = ''
  if (options.notesFile) {
    const notesPath = resolve(process.cwd(), options.notesFile)
    if (!existsSync(notesPath)) fail(`找不到正文文件：${notesPath}`)
    body = readFileSync(notesPath, 'utf8').trim()
    bodySource = notesPath
  } else {
    const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8')
    body = extractChangelogSection(changelog, version)?.trim() || ''
    bodySource = `CHANGELOG.md 的 [${version}] 一节`
  }
  if (!body) fail(`Release 正文是空的（来源：${bodySource}）。补好更新说明再发布。`)

  // 4. 附件
  const assetNames = [`BD-Music-Setup-${version}.exe`, `BDMusic-${version}-Win64.exe`]
  const assets = assetNames.map((name) => ({ name, path: join(root, 'release', name) }))
  const missing = assets.filter((asset) => !existsSync(asset.path))
  if (missing.length) {
    fail(
      `缺少安装包：\n${missing.map((asset) => `  ${asset.path}`).join('\n')}\n先跑 npm run build:win 打包。`
    )
  }
  for (const asset of assets) asset.size = statSync(asset.path).size

  // 5. 先打印计划，真发和演练都能看到同一份信息
  console.log('\n发布计划')
  console.log(`  仓库     ${OWNER}/${REPO}`)
  console.log(`  tag      ${tag}`)
  console.log(`  标题     BD Music ${version}`)
  console.log(`  正文     ${body.length} 字符，来源：${bodySource}`)
  console.log(`  draft    false`)
  for (const asset of assets) {
    console.log(`  附件     ${asset.name}（${formatSize(asset.size)}）`)
  }

  // 6. 凭据
  if (options.dryRun) console.log('\n演练模式：以上内容都已读取，未发送任何请求。')
  const credential = readToken()
  if (!credential || credential.invalid) {
    if (credential?.invalid) printTokenHelp(credential.invalid)
    else printTokenHelp('本机没有找到发布 token。')
    return 1
  }
  console.log(`凭据来源：${credential.source}`)
  const token = credential.token
  if (options.dryRun) {
    console.log('✓ 演练完成：凭据可用，正式执行时会创建 Release 并上传两个附件。')
    return 0
  }

  // 7. 同名 tag 的 Release 已存在就停下，不覆盖
  const existingUrl = `${API_ROOT}/repos/${OWNER}/${REPO}/releases/tags/${encodeURIComponent(tag)}`
  let existing
  try {
    existing = await apiRequest('GET', existingUrl, token)
  } catch (error) {
    fail(`查询已有 Release 失败（${error.message}）。检查网络后重试，不要连点。`)
  }
  if (existing.status === 200) {
    fail(
      [
        `${OWNER}/${REPO} 里已经有 ${tag} 的 Release，不覆盖。`,
        `  地址：${existing.json?.html_url || existingUrl}`,
        '  如果要补传附件，去网页上手动上传；确认要重发，先删掉那个 Release 再重跑本脚本。'
      ].join('\n')
    )
  }
  if (existing.status === 401) {
    printTokenHelp('token 无效或已过期（GitHub 返回 401）。')
    return 1
  }
  if (existing.status === 403) {
    fail(`token 没有访问 ${OWNER}/${REPO} 的权限（GitHub 返回 403）：${describeApiError(existing)}`)
  }
  if (existing.status !== 404) {
    fail(`查询已有 Release 返回 ${existing.status}：${describeApiError(existing)}`)
  }

  // 8. 创建 Release
  console.log(`\n→ 创建 Release ${tag}`)
  let created
  try {
    created = await apiRequest('POST', `${API_ROOT}/repos/${OWNER}/${REPO}/releases`, token, {
      tag_name: tag,
      name: version,
      body,
      draft: false
    })
  } catch (error) {
    fail(`创建 Release 失败（${error.message}）。检查网络后重试，不要连点。`)
  }
  if (created.status !== 201) {
    if (created.status === 401) {
      printTokenHelp('token 无效或已过期（GitHub 返回 401）。')
      return 1
    }
    fail(`创建 Release 失败（HTTP ${created.status}）：${describeApiError(created)}`)
  }
  const release = created.json
  console.log(`  已创建：${release.html_url}`)

  // 9. 逐个流式上传附件
  for (const asset of assets) {
    console.log(`\n→ 上传 ${asset.name}（${formatSize(asset.size)}）`)
    let uploaded
    try {
      uploaded = await uploadAsset({
        uploadUrl: release.upload_url,
        token,
        filePath: asset.path,
        name: asset.name,
        size: asset.size
      })
    } catch (error) {
      fail(
        [
          `上传 ${asset.name} 失败（${error.message}）。`,
          `  Release 已经建好：${release.html_url}`,
          '  不要重复跑本脚本（会提示 Release 已存在）；到网页上手动补传剩下的附件。'
        ].join('\n')
      )
    }
    process.stdout.write('\r  \n')
    if (uploaded.status !== 201) {
      fail(
        [
          `上传 ${asset.name} 失败（HTTP ${uploaded.status}）：${describeApiError(uploaded)}`,
          `  Release 已经建好：${release.html_url}`,
          '  到网页上手动补传剩下的附件，不要重复跑本脚本。'
        ].join('\n')
      )
    }
    console.log(`  ✓ ${uploaded.json?.name} 已上传（${formatSize(uploaded.json?.size || asset.size)}）`)
  }

  console.log(
    [
      '',
      `✓ 发布完成：${release.html_url}`,
      '',
      '确认客户端能读到：',
      `  curl.exe -s -H "User-Agent: BD-Music/${version}" ${API_ROOT}/repos/${OWNER}/${REPO}/releases/latest`,
      '  返回的 tag_name 应为该版本，body 不为空，assets 含上面两个 exe。'
    ].join('\n')
  )
  return 0
}

main()
  .then((code) => process.exit(code))
  .catch((error) => fail(error?.stack || String(error)))
