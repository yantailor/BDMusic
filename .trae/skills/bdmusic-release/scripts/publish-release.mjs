#!/usr/bin/env node
/**
 * 用本机保存的 token 把安装包发布到 yantailor/BDMusic-releases。
 *
 * 用法（仓库根目录、Node 20）：
 *   node .trae/skills/bdmusic-release/scripts/publish-release.mjs --dry-run
 *   node .trae/skills/bdmusic-release/scripts/publish-release.mjs
 *   node .trae/skills/bdmusic-release/scripts/publish-release.mjs --platform mac
 *   node .trae/skills/bdmusic-release/scripts/publish-release.mjs --version 1.2.0 --notes-file D:\tmp\notes.md
 *
 * 平台与附件名（同一版本的多平台共用一个 tag，靠附件名区分）：
 *   win（默认）：BD-Music-<version>-win-x64-Setup.exe、BD-Music-<version>-win-x64-portable.exe、
 *               BD-Music-<version>-win-x64.zip
 *   mac        ：BD-Music-<version>-mac-<arch>-Setup.dmg、BD-Music-<version>-mac-<arch>-portable.zip
 * Release 标题：BD Music <version> (Windows) / (macOS) / (Windows, macOS)
 * Release 正文：首行是平台与架构，空一行后接 CHANGELOG 原文。
 *
 * token 来源（按顺序取第一个有效值）：
 *   1. 环境变量 BDMUSIC_RELEASE_TOKEN
 *   2. %USERPROFILE%\.bdmusic\bdm-token.txt（本机统一用这个，Windows 上等价于 ~/.bdmusic/bdm-token.txt）
 *   3. %USERPROFILE%\.bdmusic\bdm-token（上面那个没后缀的同名文件）
 *   4. %USERPROFILE%\.bdmusic\release-token（旧命名，兜底）
 *   5. %USERPROFILE%\.bdmusic\release-token.txt（旧命名，兜底）
 * token 只在本机读取，不打印、不写回仓库、不进日志。
 *
 * 退出码：0 成功（或演练通过）；1 前置检查 / 凭据 / 网络 / API 失败。
 */
import { spawnSync } from 'node:child_process'
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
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
const RELEASE_DIR = 'release'

// 平台 → 显示名与排序（标题里 Windows 在前）
const PLATFORMS = {
  win: { display: 'Windows', order: 0 },
  mac: { display: 'macOS', order: 1 }
}
const DEFAULT_PLATFORM = 'win'
const BUILD_HINT = { win: 'npm run build:win', mac: 'npm run build:mac' }
const PLATFORM_HEADER = /^平台\s*[:：]/

// .trae/skills/bdmusic-release/scripts → 仓库根目录
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')

function fail(message) {
  console.error(`\n✗ ${message}`)
  process.exit(1)
}

function parseArgs(argv) {
  const options = { dryRun: false, version: null, notesFile: null, platform: DEFAULT_PLATFORM, help: false }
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
      case '--platform': {
        const value = takeValue().trim().toLowerCase()
        if (!PLATFORMS[value]) fail(`--platform 只认 win 或 mac，收到的是：${value}`)
        options.platform = value
        break
      }
      case '--help':
      case '-h':
        options.help = true
        break
      default:
        fail(
          `未知参数：${arg}（可用：--platform <win|mac>、--dry-run、--version <x.y.z>、--notes-file <path>、--help）`
        )
    }
  }
  return options
}

const HELP = `用法：node .trae/skills/bdmusic-release/scripts/publish-release.mjs [选项]

  --platform <win|mac>  发布哪个平台的包（默认 win）。同一版本的多平台共用一个 tag
  --dry-run             只打印将创建的 tag、标题、正文长度和附件大小，不发任何请求
  --version <x.y.z>     要发布的版本号（默认读 package.json）
  --notes-file <path>   Release 正文文件（默认从 CHANGELOG.md 对应版本那一节截取）
  --help                显示本说明

附件命名（同版本多平台靠文件名区分）：
  win  BD-Music-<version>-win-x64-Setup.exe / BD-Music-<version>-win-x64-portable.exe / BD-Music-<version>-win-x64.zip
  mac  BD-Music-<version>-mac-<arch>-Setup.dmg / BD-Music-<version>-mac-<arch>-portable.zip

token 取值顺序：环境变量 BDMUSIC_RELEASE_TOKEN → %USERPROFILE%\\.bdmusic\\bdm-token.txt → 同目录无后缀的 bdm-token → 旧命名 release-token(.txt)`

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
      '  Set-Content "$env:USERPROFILE\\.bdmusic\\bdm-token.txt" -Value "<粘贴 token>" -NoNewline -Encoding ascii',
      '',
      '或者临时使用环境变量：$env:BDMUSIC_RELEASE_TOKEN = "<粘贴 token>"',
      '',
      '配置好后重跑本脚本；没有凭据时脚本只提示，不会重试。'
    ].join('\n')
  )
}

const TOKEN_DIR = join(process.env.USERPROFILE || homedir(), '.bdmusic')
// 本机统一用 bdm-token.txt，排在最前；release-token 是旧命名，留作兜底。
// Windows 默认隐藏扩展名，用户存的可能是无后缀版本，两种后缀都找。
const TOKEN_FILES = [
  join(TOKEN_DIR, 'bdm-token.txt'),
  join(TOKEN_DIR, 'bdm-token'),
  join(TOKEN_DIR, 'release-token'),
  join(TOKEN_DIR, 'release-token.txt')
]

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
  const source = tokenFile.endsWith('release-token.txt')
    ? `${tokenFile}（检测到旧命名带 .txt，建议改用 bdm-token.txt）`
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

/**
 * 计划上传的附件：source 是 release/ 里的打包产物，name 是 Release 上的平台化文件名。
 * win 的产物名由 electron-builder.yml 的 nsis / portable.artifactName 决定；
 * mac 的 arch 从 release/ 里实际存在的文件推断，缺哪个就报出来。
 */
function planAssets(platform, version) {
  if (platform === 'win') {
    return [
      {
        arch: 'x64',
        name: `BD-Music-${version}-win-x64-Setup.exe`,
        source: `BD-Music-Setup-${version}.exe`
      },
      {
        arch: 'x64',
        name: `BD-Music-${version}-win-x64-portable.exe`,
        source: `BDMusic-${version}-Win64.exe`
      },
      {
        arch: 'x64',
        name: `BD-Music-${version}-win-x64.zip`,
        source: `BD-Music-${version}-x64.zip`
      }
    ]
  }

  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`^BD-Music-${escaped}-mac-([0-9A-Za-z]+)\\.(dmg|zip)$`, 'i')
  const dir = join(root, RELEASE_DIR)
  const found = new Map()
  for (const entry of existsSync(dir) ? readdirSync(dir) : []) {
    const matched = pattern.exec(entry)
    if (!matched) continue
    const arch = matched[1].toLowerCase()
    const group = found.get(arch) || {}
    group[matched[2].toLowerCase()] = entry
    found.set(arch, group)
  }

  if (!found.size) {
    fail(
      [
        `release/ 里没有 ${version} 的 macOS 安装包。`,
        `  期望：BD-Music-${version}-mac-<arch>.dmg 与 BD-Music-${version}-mac-<arch>.zip`,
        `  先跑 ${BUILD_HINT.mac} 打包。`
      ].join('\n')
    )
  }

  const archOrder = ['x64', 'arm64']
  const arches = [...found.keys()].sort((a, b) => {
    const left = archOrder.indexOf(a)
    const right = archOrder.indexOf(b)
    return (left === -1 ? archOrder.length : left) - (right === -1 ? archOrder.length : right) || a.localeCompare(b)
  })

  const assets = []
  const missing = []
  for (const arch of arches) {
    const group = found.get(arch)
    for (const [ext, kind] of [
      ['dmg', 'Setup'],
      ['zip', 'portable']
    ]) {
      const source = group[ext]
      if (!source) {
        missing.push(`  release/BD-Music-${version}-mac-${arch}.${ext}（${kind} 需要它）`)
        continue
      }
      assets.push({ arch, name: `BD-Music-${version}-mac-${arch}-${kind}.${ext}`, source })
    }
  }
  if (missing.length) {
    fail(`macOS 安装包不全，缺：\n${missing.join('\n')}\n补齐后重跑（${BUILD_HINT.mac}）。`)
  }
  return assets
}

/** Release 正文首行的平台与架构，例如「平台：Windows x64」「平台：macOS x64、arm64」 */
function platformHeaderLines(platform, assets) {
  const arches = [...new Set(assets.map((asset) => asset.arch))]
  return [`平台：${PLATFORMS[platform].display} ${arches.join('、')}`]
}

function platformOfLine(line) {
  return String(line).replace(PLATFORM_HEADER, '').trim().split(/\s+/)[0] || ''
}

function platformOrderOfLine(line) {
  const display = platformOfLine(line)
  const entry = Object.values(PLATFORMS).find((item) => item.display === display)
  return entry ? entry.order : Object.keys(PLATFORMS).length
}

/** 读出正文开头的平台行，其余部分原样返回 */
function readPlatformHeaders(body) {
  const lines = String(body || '').split(/\r?\n/)
  const headers = []
  let index = 0
  while (index < lines.length && PLATFORM_HEADER.test(lines[index])) {
    headers.push(lines[index].trim())
    index += 1
  }
  while (index < lines.length && !lines[index].trim()) index += 1
  return { headers, rest: lines.slice(index).join('\n').trim() }
}

/** 合并平台行：同一平台只留一行（本次覆盖旧的），再按 Windows → macOS 排序 */
function mergePlatformHeaders(existing, additions) {
  const merged = [...existing]
  for (const line of additions) {
    const display = platformOfLine(line)
    const index = merged.findIndex((item) => platformOfLine(item) === display)
    if (index >= 0) merged[index] = line
    else if (!merged.includes(line)) merged.push(line)
  }
  return merged.sort((a, b) => platformOrderOfLine(a) - platformOrderOfLine(b))
}

/** 平台行 + 空行 + 正文，合成最终 Release 正文 */
function composeBody(headers, rest) {
  const block = headers.filter(Boolean).join('\n')
  const content = String(rest || '').trim()
  return [block, content].filter(Boolean).join('\n\n').trim()
}

function buildTitle(version, platforms) {
  const ordered = [...new Set(platforms)].sort((a, b) => PLATFORMS[a].order - PLATFORMS[b].order)
  return `BD Music ${version} (${ordered.map((item) => PLATFORMS[item].display).join(', ')})`
}

/** 从已有附件名反推这个 Release 覆盖了哪些平台（老的不带平台名的附件不算） */
function platformsFromAssetNames(names) {
  const found = new Set()
  for (const name of names) {
    if (/-win-/i.test(name)) found.add('win')
    else if (/-mac-/i.test(name)) found.add('mac')
  }
  return [...found]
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

/** PATCH / POST /releases 共用的结果检查 */
function ensureReleaseOk(response, action) {
  if (response.status >= 200 && response.status < 300) return response.json
  if (response.status === 401) {
    printTokenHelp('token 无效或已过期（GitHub 返回 401）。')
    process.exit(1)
  }
  fail(`${action}失败（HTTP ${response.status}）：${describeApiError(response)}`)
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log(HELP)
    return 0
  }
  const platform = options.platform
  const platformDisplay = PLATFORMS[platform].display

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

  // 3. 正文（CHANGELOG 原文；平台行在下面拼到开头）
  const tag = `v${version}`
  let baseBody = ''
  let bodySource = ''
  if (options.notesFile) {
    const notesPath = resolve(process.cwd(), options.notesFile)
    if (!existsSync(notesPath)) fail(`找不到正文文件：${notesPath}`)
    baseBody = readFileSync(notesPath, 'utf8').trim()
    bodySource = notesPath
  } else {
    const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8')
    baseBody = extractChangelogSection(changelog, version)?.trim() || ''
    bodySource = `CHANGELOG.md 的 [${version}] 一节`
  }
  if (!baseBody) fail(`Release 正文是空的（来源：${bodySource}）。补好更新说明再发布。`)

  // 4. 附件（按平台拼出平台化文件名）
  const assets = planAssets(platform, version).map((asset) => ({
    ...asset,
    path: join(root, RELEASE_DIR, asset.source)
  }))
  const missing = assets.filter((asset) => !existsSync(asset.path))
  if (missing.length) {
    fail(
      [
        `缺少安装包（${platformDisplay}）：`,
        ...missing.map((asset) => `  ${asset.path}`),
        `先跑 ${BUILD_HINT[platform]} 打包。`
      ].join('\n')
    )
  }
  for (const asset of assets) asset.size = statSync(asset.path).size

  const headers = platformHeaderLines(platform, assets)
  const title = buildTitle(version, [platform])
  const body = composeBody(headers, baseBody)

  // 5. 先打印计划，真发和演练都能看到同一份信息
  console.log('\n发布计划')
  console.log(`  仓库     ${OWNER}/${REPO}`)
  console.log(`  平台     ${platformDisplay}（${[...new Set(assets.map((asset) => asset.arch))].join('、')}）`)
  console.log(`  tag      ${tag}`)
  console.log(`  标题     ${title}`)
  console.log(`  正文     ${body.length} 字符，来源：${bodySource}（首行为「${headers[0]}」）`)
  console.log(`  draft    false`)
  for (const asset of assets) {
    console.log(`  附件     ${asset.name}（${formatSize(asset.size)}，源 ${RELEASE_DIR}/${asset.source}）`)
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
    console.log(
      '✓ 演练完成：凭据可用，正式执行时会在该版本的 Release 上创建或补传本平台的两个附件。'
    )
    return 0
  }

  // 7. 查同名 tag 的 Release：有就补本平台附件（多平台共用同一个 tag），没有才新建
  const existingUrl = `${API_ROOT}/repos/${OWNER}/${REPO}/releases/tags/${encodeURIComponent(tag)}`
  let existing
  try {
    existing = await apiRequest('GET', existingUrl, token)
  } catch (error) {
    fail(`查询已有 Release 失败（${error.message}）。检查网络后重试，不要连点。`)
  }
  if (existing.status === 401) {
    printTokenHelp('token 无效或已过期（GitHub 返回 401）。')
    return 1
  }
  if (existing.status === 403) {
    fail(`token 没有访问 ${OWNER}/${REPO} 的权限（GitHub 返回 403）：${describeApiError(existing)}`)
  }
  if (existing.status !== 200 && existing.status !== 404) {
    fail(`查询已有 Release 返回 ${existing.status}：${describeApiError(existing)}`)
  }

  let release
  let uploads = assets

  if (existing.status === 200) {
    release = existing.json
    const existingNames = (release.assets || []).map((asset) => asset.name)
    uploads = []
    for (const asset of assets) {
      if (existingNames.includes(asset.name)) console.log(`\n  跳过 ${asset.name}：Release 上已有同名附件`)
      else uploads.push(asset)
    }

    const platforms = platformsFromAssetNames([...existingNames, ...assets.map((asset) => asset.name)])
    const nextTitle = buildTitle(version, platforms)
    const nextBody = composeBody(
      mergePlatformHeaders(readPlatformHeaders(release.body).headers, headers),
      baseBody
    )

    console.log(`\n→ 已有 Release ${tag}，在它上面补 ${platformDisplay} 的内容（多平台共用同一个 tag）`)
    console.log(`  地址：${release.html_url}`)

    if (nextTitle !== (release.name || '') || nextBody !== String(release.body || '').trim()) {
      console.log('  → 更新标题与正文（PATCH，不重新上传安装包）')
      let patched
      try {
        patched = await apiRequest(
          'PATCH',
          `${API_ROOT}/repos/${OWNER}/${REPO}/releases/${release.id}`,
          token,
          { name: nextTitle, body: nextBody }
        )
      } catch (error) {
        fail(`更新 Release 标题/正文失败（${error.message}）。检查网络后重试，不要连点。`)
      }
      release = ensureReleaseOk(patched, '更新 Release 标题/正文')
      console.log(`  ✓ 标题：${release.name}`)
    } else {
      console.log('  标题与正文已是最新，不改')
    }
  } else {
    console.log(`\n→ 创建 Release ${tag}`)
    let created
    try {
      created = await apiRequest('POST', `${API_ROOT}/repos/${OWNER}/${REPO}/releases`, token, {
        tag_name: tag,
        name: title,
        body,
        draft: false
      })
    } catch (error) {
      fail(`创建 Release 失败（${error.message}）。检查网络后重试，不要连点。`)
    }
    release = ensureReleaseOk(created, '创建 Release')
    console.log(`  已创建：${release.html_url}`)
  }

  // 8. 逐个流式上传本平台缺的附件
  if (!uploads.length) {
    console.log(`\n✓ ${platformDisplay} 的两个附件都已在 Release 上，本次没有上传。`)
  }
  for (const asset of uploads) {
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
          `  Release 已经存在：${release.html_url}`,
          '  不要重复跑本脚本（同名附件会跳过）；到网页上手动补传剩下的附件。'
        ].join('\n')
      )
    }
    process.stdout.write('\r  \n')
    if (uploaded.status !== 201) {
      fail(
        [
          `上传 ${asset.name} 失败（HTTP ${uploaded.status}）：${describeApiError(uploaded)}`,
          `  Release 已经存在：${release.html_url}`,
          '  到网页上手动补传剩下的附件，不要重复跑本脚本。'
        ].join('\n')
      )
    }
    console.log(`  ✓ ${uploaded.json?.name} 已上传（${formatSize(uploaded.json?.size || asset.size)}）`)
  }

  console.log(
    [
      '',
      `✓ ${platformDisplay} 发布完成：${release.html_url}`,
      '',
      '确认客户端能读到（附件名必须带平台前缀）：',
      `  curl.exe -s -H "User-Agent: BD-Music/${version}" ${API_ROOT}/repos/${OWNER}/${REPO}/releases/latest`,
      `  返回的 tag_name 应为 ${tag}，body 首行是「平台：…」，assets 含：`,
      ...assets.map((asset) => `    ${asset.name}`),
      '',
      `  以后发 macOS 版：加 --platform mac，与 win 版共用同一个 ${tag}。`
    ].join('\n')
  )
  return 0
}

main()
  .then((code) => process.exit(code))
  .catch((error) => fail(error?.stack || String(error)))
