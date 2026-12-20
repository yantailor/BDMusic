#!/usr/bin/env node
/**
 * 发版前的版本号一致性校验：package.json 的 version、CHANGELOG.md 顶部版本、
 * 最新 git tag 三者必须完全相同（tag 允许带 v 前缀）。
 * 任一处不一致就打印差异并以非零退出码结束，方便直接接进发布流程或 CI。
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

/** CHANGELOG 顶部第一个 `## [x.y.z]` 就是当前版本 */
function changelogVersion(text) {
  const matched = /^##\s*\[([^\]]+)\]/m.exec(text)
  return matched ? matched[1].trim() : null
}

/** 取版本号最大的 v* tag；没有 tag 时返回 null */
function latestTag() {
  try {
    const output = execFileSync('git', ['tag', '--list', 'v*', '--sort=-v:refname'], {
      cwd: root,
      encoding: 'utf8'
    })
    const first = output.split(/\r?\n/).find((line) => line.trim())
    return first ? first.trim() : null
  } catch {
    return null
  }
}

function stripV(value) {
  return value ? value.trim().replace(/^v/i, '') : null
}

const pkg = readJson(join(root, 'package.json'))
const changelog = changelogVersion(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'))
const tag = latestTag()

const rows = [
  ['package.json', pkg.version ?? null],
  ['CHANGELOG.md', changelog],
  ['最新 git tag', tag]
]

const expected = pkg.version ?? null
const problems = []

if (!expected) problems.push('package.json 缺少 version 字段')
if (!changelog) problems.push('CHANGELOG.md 顶部找不到 `## [版本号]` 标题')
if (!tag) problems.push('仓库里还没有 v* 形式的 tag')
if (changelog && expected && changelog !== expected) {
  problems.push(`CHANGELOG.md 顶部版本是 ${changelog}，package.json 是 ${expected}`)
}
if (tag && expected && stripV(tag) !== expected) {
  problems.push(`最新 git tag 是 ${tag}，package.json 是 ${expected}`)
}

console.log('版本号一致性校验')
for (const [name, value] of rows) {
  console.log(`  ${name.padEnd(14, ' ')} ${value ?? '(缺失)'}`)
}

if (problems.length) {
  console.error('\n校验失败：')
  for (const problem of problems) console.error(`  - ${problem}`)
  console.error(`\n请先把三处都改成同一个版本号（当前应为 ${expected ?? '未知'}）。`)
  process.exit(1)
}

console.log(`\n✓ 三处版本号一致：${expected}`)
