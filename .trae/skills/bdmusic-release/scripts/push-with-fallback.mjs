#!/usr/bin/env node
/**
 * 推送远端：按「本地代理 → 直连 → curloptResolve 指 IP」三段降级，绝不 force push。
 *
 * 用法（在仓库根目录，用 Node 20 执行）：
 *   node .trae/skills/bdmusic-release/scripts/push-with-fallback.mjs main v1.2.0
 *   node .trae/skills/bdmusic-release/scripts/push-with-fallback.mjs main v1.2.0 --dry-run
 *   node .trae/skills/bdmusic-release/scripts/push-with-fallback.mjs --probe-only
 *
 * 参数：ref 列表（默认 main）；--dry-run 只演练不真正写远端；--probe-only 只探代理端口；
 *      --remote=<name> 指定远端（默认 origin）。
 * 退出码：0 表示某一段成功（或探测完成），1 表示三段全失败。
 */
import { spawnSync } from 'node:child_process'
import { createConnection } from 'node:net'

const PROXY_PORTS = [7890, 7897, 7891, 10809, 1080]
const RESOLVE_TARGET = 'github.com:443:20.27.177.113'
const PUSH_TIMEOUT_MS = 120_000
const PROBE_TIMEOUT_MS = 400

const args = process.argv.slice(2)
const refs = args.filter((item) => !item.startsWith('--'))
const remote =
  args.find((item) => item.startsWith('--remote='))?.slice('--remote='.length) || 'origin'
const dryRun = args.includes('--dry-run')
const probeOnly = args.includes('--probe-only')

if (!refs.length) refs.push('main')

// 防呆：任何 force 形式都不放行，发版不允许改写远端历史
const forced = refs.find((ref) => ref.startsWith('+') || /--force/i.test(ref))
if (forced) {
  console.error(`拒绝执行：${forced} 看起来是 force push，本项目禁止改写远端历史。`)
  process.exit(1)
}

function probe(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port })
    const done = (ok) => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(PROBE_TIMEOUT_MS)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

function pushOnce(strategy) {
  const gitArgs = ['-c', `http.proxy=${strategy.proxy}`]
  if (strategy.resolve) gitArgs.push('-c', `http.curloptResolve=${RESOLVE_TARGET}`)
  gitArgs.push('push', remote, ...refs)
  if (dryRun) gitArgs.push('--dry-run')

  console.log(`\n→ 尝试：${strategy.label}`)
  console.log(`  git ${gitArgs.join(' ')}`)

  const result = spawnSync('git', gitArgs, {
    stdio: 'inherit',
    timeout: PUSH_TIMEOUT_MS,
    // 没有凭据时立刻失败，不要在无终端环境里卡住等输入
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  })
  if (result.error?.code === 'ETIMEDOUT') {
    console.log('  超时，这一段放弃。')
    return false
  }
  return result.status === 0
}

async function main() {
  const reachable = []
  for (const port of PROXY_PORTS) {
    if (await probe(port)) reachable.push(port)
  }
  console.log(
    reachable.length
      ? `本地代理在线：${reachable.map((port) => `127.0.0.1:${port}`).join('、')}`
      : '本地代理未发现（7890 / 7897 / 7891 / 10809 / 1080 都没开）。'
  )
  if (probeOnly) return 0

  const strategies = [
    ...reachable.map((port) => ({
      label: `走代理 127.0.0.1:${port}`,
      proxy: `http://127.0.0.1:${port}`,
      resolve: false
    })),
    { label: '直连（不设代理）', proxy: '', resolve: false },
    {
      label: `直连并把 github.com 解析到 ${RESOLVE_TARGET.split(':').pop()}`,
      proxy: '',
      resolve: true
    }
  ]

  for (const strategy of strategies) {
    if (pushOnce(strategy)) {
      console.log(
        `\n✓ 推送成功（${strategy.label}）${dryRun ? '；演练模式，远端未真正变化' : ''}`
      )
      return 0
    }
  }

  console.error(
    [
      '',
      '三段全失败。按顺序排查，不要靠反复重试：',
      '  1. 代理软件是否开着；开了就把端口报给用户确认。',
      '  2. 凭据是否可用：HTTPS 推送需要 GitHub 账号凭据，没有就告诉用户先配置。',
      '  3. 远端是否可达：浏览器打开 https://github.com/yantailor/BDMusic 试一下。',
      '  禁止 force push 绕过冲突，先把本地 rebase / 合并干净。'
    ].join('\n')
  )
  return 1
}

main().then((code) => process.exit(code))
