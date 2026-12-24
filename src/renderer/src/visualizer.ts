import { useAppStore } from './store'

/**
 * 播放指示条（跳动波纹）的驱动引擎。
 *
 * 数据来源优先真实音频：把播放器的 <audio> 接进 Web Audio，用 AnalyserNode 的
 * 频谱能量驱动每根竖条的高度。跨域音源取不到频谱时（CORS 不通过）降级成柔和的
 * 预设节奏，两者共用一个 requestAnimationFrame 循环：暂停或页面不可见就停掉，
 * 只在有组件订阅时才跑。
 */

/** 频段数量：4 根竖条时从这 5 个频段里取样 */
export const LEVEL_BANDS = 5

/** 对数分布的频段边界（Hz），从低频冲击覆盖到高频细节 */
const BAND_EDGES_HZ = [30, 80, 200, 500, 1300, 3200, 9000]
/** 高频能量天然比低频小，按频段补偿一下，让每根条都有明显起伏 */
const BAND_GAIN = [0.95, 1, 1.12, 1.28, 1.5]

/** 暂停后仍继续跑一小会儿，把条子平滑压回静止高度再停 */
const SETTLE_MS = 260
/** 静止（暂停）时的高度比例 */
const REST_LEVEL = 0.16
/** 起跳快、回落慢，观感更接近真实音频的冲击 */
const ATTACK = 0.55
const RELEASE = 0.16

/** 预设节奏：每根条各自的角速度与相位，叠两个正弦避免机械感 */
const FALLBACK_SPEED = [1.7, 2.4, 1.9, 2.9, 1.4]
const FALLBACK_PHASE = [0.3, 1.8, 3.6, 5.1, 2.4]

type Listener = (levels: Float32Array) => void

const listeners = new Set<Listener>()
/** 当前对外发布的电平（0~1，暂停时为 REST_LEVEL）；订阅回调需同步读取，不要留存引用 */
const levels = new Float32Array(LEVEL_BANDS)
const target = new Float32Array(LEVEL_BANDS)

let audioContext: AudioContext | null = null
let analyserNode: AnalyserNode | null = null
let sourceNode: MediaElementAudioSourceNode | null = null
let binData: Uint8Array<ArrayBuffer> | null = null
/** 已经接进 Web Audio 的播放器元素 */
let attachedElement: HTMLAudioElement | null = null
/** 当前是否真的在取频谱（false 时走预设节奏） */
let live = false

let frameId = 0
let lastFrameTime = 0
let fallbackTime = 0
let settleDeadline = 0
let started = false

function now(): number {
  return performance.now()
}

/** 帧率无关的插值系数 */
function ease(dt: number, rate: number): number {
  return 1 - Math.pow(1 - rate, dt / 16.667)
}

function markSource(kind: 'analyser' | 'preset'): void {
  document.documentElement.dataset.audioViz = kind
}

function ensureContext(): AudioContext | null {
  if (audioContext) return audioContext
  try {
    const context = new AudioContext()
    const analyser = context.createAnalyser()
    // 512 点在 48kHz 下约 94Hz 的分辨率，低频几个频段也能分得开
    analyser.fftSize = 512
    analyser.smoothingTimeConstant = 0.62
    analyser.minDecibels = -88
    analyser.maxDecibels = -22
    audioContext = context
    analyserNode = analyser
    binData = new Uint8Array(analyser.frequencyBinCount)
    return context
  } catch {
    return null
  }
}

/**
 * 把播放器音频接进 Web Audio。同一个元素只会创建一次 MediaElementSourceNode，
 * 切歌时复用，避免节点越积越多。
 */
export function attachAnalyser(media: HTMLAudioElement): boolean {
  if (attachedElement === media && sourceNode) {
    live = true
    markSource('analyser')
    return true
  }
  const context = ensureContext()
  if (!context || !analyserNode) return false
  try {
    sourceNode?.disconnect()
    sourceNode = context.createMediaElementSource(media)
    sourceNode.connect(analyserNode)
    analyserNode.connect(context.destination)
    attachedElement = media
    live = true
    if (context.state === 'suspended') void context.resume().catch(() => undefined)
    markSource('analyser')
    return true
  } catch {
    // 接入失败只影响指示条，播放本身照旧
    sourceNode = null
    attachedElement = null
    live = false
    markSource('preset')
    return false
  }
}

/**
 * 播放器换掉 <audio> 时调用：断开并丢掉节点引用。
 * 已经接进 Web Audio 的元素不能再直接出声，所以只在这个元素被废弃时调用。
 */
export function releaseAnalyser(): void {
  live = false
  attachedElement = null
  try {
    sourceNode?.disconnect()
  } catch {
    /* 已经断开过 */
  }
  sourceNode = null
  markSource('preset')
}

/** 当前播放器元素是否已经接进 Web Audio（接了之后只能继续装 CORS 干净的音频） */
export function hasAnalyser(): boolean {
  return Boolean(attachedElement && sourceNode)
}

function readAnalyser(): boolean {
  if (!analyserNode || !binData || !audioContext) return false
  analyserNode.getByteFrequencyData(binData)
  const binHz = audioContext.sampleRate / 2 / binData.length
  for (let band = 0; band < LEVEL_BANDS; band++) {
    const from = Math.max(0, Math.floor(BAND_EDGES_HZ[band] / binHz))
    const to = Math.min(
      binData.length - 1,
      Math.max(from, Math.floor(BAND_EDGES_HZ[band + 1] / binHz) - 1)
    )
    let sum = 0
    for (let bin = from; bin <= to; bin++) sum += binData[bin]
    const average = sum / (to - from + 1) / 255
    // 0.7 次幂把弱信号抬起来，安静段落也有细微起伏，整体仍随能量变化
    target[band] = Math.min(1, Math.pow(average, 0.7) * 1.5 * BAND_GAIN[band])
  }
  return true
}

function readFallback(dt: number): void {
  fallbackTime += dt / 1000
  for (let band = 0; band < LEVEL_BANDS; band++) {
    const phase = fallbackTime * FALLBACK_SPEED[band] + FALLBACK_PHASE[band]
    const value = 0.42 + 0.3 * Math.sin(phase) + 0.14 * Math.sin(phase * 1.9 + 0.8)
    target[band] = Math.min(1, Math.max(0, value))
  }
}

function publish(): void {
  for (const listener of listeners) listener(levels)
}

function frame(time: number): void {
  frameId = 0
  if (!listeners.size) return
  // 窗口不可见时直接停：可见后由 visibilitychange 重新拉起
  if (document.hidden) return
  const dt = Math.min(64, Math.max(4, time - lastFrameTime))
  lastFrameTime = time

  const playing = useAppStore.getState().isPlaying
  if (!playing) {
    // 暂停：条子压回静止高度，收尾后停掉循环
    for (let band = 0; band < LEVEL_BANDS; band++) {
      target[band] = REST_LEVEL
      levels[band] += (REST_LEVEL - levels[band]) * ease(dt, RELEASE * 1.6)
    }
    publish()
    if (time < settleDeadline) frameId = requestAnimationFrame(frame)
    return
  }

  if (!live || !readAnalyser()) readFallback(dt)
  for (let band = 0; band < LEVEL_BANDS; band++) {
    levels[band] += (target[band] - levels[band]) * ease(dt, target[band] > levels[band] ? ATTACK : RELEASE)
  }
  publish()
  frameId = requestAnimationFrame(frame)
}

function ensureRunning(): void {
  if (frameId || !listeners.size) return
  lastFrameTime = now()
  frameId = requestAnimationFrame(frame)
}

function stop(): void {
  if (!frameId) return
  cancelAnimationFrame(frameId)
  frameId = 0
}

function init(): void {
  if (started) return
  started = true
  useAppStore.subscribe(
    (state) => state.isPlaying,
    (playing) => {
      if (playing) {
        settleDeadline = 0
        void audioContext?.resume().catch(() => undefined)
        ensureRunning()
        return
      }
      settleDeadline = now() + SETTLE_MS
      ensureRunning()
    }
  )
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stop()
      return
    }
    if (useAppStore.getState().isPlaying) ensureRunning()
  })
}

/** 订阅条子电平；返回取消订阅函数，最后一个订阅者退出时循环停止 */
export function subscribeLevels(listener: Listener): () => void {
  init()
  listeners.add(listener)
  listener(levels)
  if (useAppStore.getState().isPlaying) ensureRunning()
  return () => {
    listeners.delete(listener)
    if (!listeners.size) stop()
  }
}
