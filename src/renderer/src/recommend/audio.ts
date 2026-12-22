import type { AudioFeatureBlock, Song } from '../types'

/**
 * 音频特征提取（真实信号处理，无第三方依赖）。
 *
 * 主进程把本地缓存音频的字节交过来，这里用 Chromium 自带的 Web Audio 解码，
 * 再降到 11 kHz 单声道做 FFT 分析：能量 / 谱质心 / 谱平坦度 / 过零率 / 频谱通量 /
 * 三段能量 / 12 维半音轮廓 / 节拍自相关。所有数值都来自音频本身。
 *
 * 明确降级：
 * - 人声有无（instrumentalness）无法可靠计算，直接不产出该维度；
 * - 原声度 / 情绪 / 律动是按谱特征组合出来的代理量，命名与注释里都写清楚；
 * - 拿不到音频（没缓存、解码失败、纯试听流）时不写任何特征，由主进程按缺失处理。
 */

const SAMPLE_RATE = 11_025
const FRAME = 1024
const HOP = 512
/** 单曲最多分析 90 秒（跳过开头 12%），足够稳定估计节奏与音色 */
const MAX_SECONDS = 90
/** 一次会话最多排队多少首，避免长时间占用解码器 */
const MAX_QUEUE = 16

const attempted = new Set<string>()
const queue: Song[] = []
let running = false

export function queueFeatureAnalysis(song: Song | null | undefined): void {
  if (!song?.id || attempted.has(song.id)) return
  if (queue.some((item) => item.id === song.id)) return
  queue.push(song)
  if (queue.length > MAX_QUEUE) queue.shift()
  void pump()
}

/** 启动后台补算：最近播放过、已缓存但还没有特征的曲目 */
export async function warmFeatureBacklog(limit = 4): Promise<void> {
  if (typeof window.bdMusic?.getFeatureBacklog !== 'function') return
  try {
    const songs = await window.bdMusic.getFeatureBacklog(limit)
    for (const song of songs) queueFeatureAnalysis(song)
  } catch {
    /* 补算是增强项，失败不提示 */
  }
}

async function pump(): Promise<void> {
  if (running) return
  running = true
  try {
    while (queue.length) {
      const song = queue.shift()
      if (!song || attempted.has(song.id)) continue
      attempted.add(song.id)
      await analyze(song).catch(() => undefined)
    }
  } finally {
    running = false
  }
}

async function analyze(song: Song): Promise<void> {
  if (typeof window.bdMusic?.getAudioFeatureSource !== 'function') return
  const bytes = await window.bdMusic.getAudioFeatureSource(song)
  if (!bytes || !bytes.length) return
  const buffer = await decode(bytes)
  if (!buffer) return
  const pcm = await resample(buffer)
  if (!pcm || pcm.length < SAMPLE_RATE * 10) return
  const features = computeFeatures(pcm)
  if (!features) return
  await window.bdMusic.saveAudioFeatures({
    trackId: song.id,
    duration: song.duration,
    features
  })
  attempted.add(song.id)
}

async function decode(bytes: Uint8Array): Promise<AudioBuffer | null> {
  try {
    const context = new OfflineAudioContext(1, 1, SAMPLE_RATE)
    // decodeAudioData 会接管整个 ArrayBuffer，这里先拷贝一份独立缓冲区
    const arrayBuffer = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(arrayBuffer).set(bytes)
    return await context.decodeAudioData(arrayBuffer)
  } catch {
    return null
  }
}

/** 降采样到 11 kHz 单声道：离线渲染一次，比手工线性插值省事也更准 */
async function resample(buffer: AudioBuffer): Promise<Float32Array | null> {
  try {
    const frames = Math.max(1, Math.ceil(buffer.duration * SAMPLE_RATE))
    const context = new OfflineAudioContext(1, frames, SAMPLE_RATE)
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(context.destination)
    source.start()
    const rendered = await context.startRendering()
    return rendered.getChannelData(0)
  } catch {
    return null
  }
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

/** 迭代基 2 FFT（原地） */
function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const tr = re[i]
      re[i] = re[j]
      re[j] = tr
      const ti = im[i]
      im[i] = im[j]
      im[j] = ti
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len
    const wRe = Math.cos(angle)
    const wIm = Math.sin(angle)
    const half = len >> 1
    for (let i = 0; i < n; i += len) {
      let curRe = 1
      let curIm = 0
      for (let j = 0; j < half; j += 1) {
        const aRe = re[i + j]
        const aIm = im[i + j]
        const bRe = re[i + j + half] * curRe - im[i + j + half] * curIm
        const bIm = re[i + j + half] * curIm + im[i + j + half] * curRe
        re[i + j] = aRe + bRe
        im[i + j] = aIm + bIm
        re[i + j + half] = aRe - bRe
        im[i + j + half] = aIm - bIm
        const nextRe = curRe * wRe - curIm * wIm
        curIm = curRe * wIm + curIm * wRe
        curRe = nextRe
      }
    }
  }
}

function mean(values: number[]): number {
  if (!values.length) return 0
  let sum = 0
  for (const value of values) sum += value
  return sum / values.length
}

function percentile(values: number[], ratio: number): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * ratio)))
  return sorted[index]
}

/** 节拍估计：对起音包络做自相关，取 50~240 BPM 范围里最强的滞后 */
function estimateTempo(onset: number[]): { bpm: number; strength: number; stability: number } {
  const n = onset.length
  if (n < 60) return { bpm: 0, strength: 0, stability: 0 }
  const avg = mean(onset)
  const centered = onset.map((value) => value - avg)
  let energy = 0
  for (const value of centered) energy += value * value
  if (energy <= 0) return { bpm: 0, strength: 0, stability: 0 }

  const minLag = Math.max(2, Math.round((0.25 * SAMPLE_RATE) / HOP))
  const maxLag = Math.min(n - 2, Math.round((1.2 * SAMPLE_RATE) / HOP))
  let bestLag = 0
  let best = -Infinity
  let sum = 0
  let count = 0
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let acc = 0
    for (let index = lag; index < n; index += 1) acc += centered[index] * centered[index - lag]
    acc /= n - lag
    sum += acc
    count += 1
    if (acc > best) {
      best = acc
      bestLag = lag
    }
  }
  if (!bestLag || best <= 0) return { bpm: 0, strength: 0, stability: 0 }
  const average = count ? sum / count : 0
  return {
    bpm: Math.round((60 * (SAMPLE_RATE / HOP)) / bestLag * 10) / 10,
    strength: clamp01(best / (energy / n)),
    stability: clamp01((best - average) / (best + 1e-9))
  }
}

const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]

function correlation(a: number[], b: number[]): number {
  const meanA = mean(a)
  const meanB = mean(b)
  let num = 0
  let denA = 0
  let denB = 0
  for (let index = 0; index < a.length; index += 1) {
    const da = a[index] - meanA
    const db = b[index] - meanB
    num += da * db
    denA += da * da
    denB += db * db
  }
  if (!denA || !denB) return 0
  return num / Math.sqrt(denA * denB)
}

function computeFeatures(pcm: Float32Array): AudioFeatureBlock | null {
  const start = Math.floor(pcm.length * 0.12)
  const span = Math.min(Math.floor(MAX_SECONDS * SAMPLE_RATE), Math.floor(pcm.length * 0.8))
  if (span < SAMPLE_RATE * 8) return null
  const signal = pcm.subarray(start, start + span)
  const frameCount = Math.floor((signal.length - FRAME) / HOP)
  if (frameCount < 20) return null

  const hann = new Float32Array(FRAME)
  for (let index = 0; index < FRAME; index += 1) {
    hann[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (FRAME - 1))
  }

  const rmsList: number[] = []
  const centroidList: number[] = []
  const flatnessList: number[] = []
  const zcrList: number[] = []
  const fluxList: number[] = []
  const lowList: number[] = []
  const midList: number[] = []
  const highList: number[] = []
  const chromaSum = new Array<number>(12).fill(0)

  const re = new Float32Array(FRAME)
  const im = new Float32Array(FRAME)
  const previous = new Float32Array(FRAME / 2)
  const magnitude = new Float32Array(FRAME / 2)
  const nyquist = SAMPLE_RATE / 2
  const binWidth = SAMPLE_RATE / FRAME

  for (let frame = 0; frame < frameCount; frame += 1) {
    const offset = frame * HOP
    let sumSquares = 0
    let crossings = 0
    let previousSample = 0
    for (let index = 0; index < FRAME; index += 1) {
      const sample = signal[offset + index] || 0
      sumSquares += sample * sample
      if (index > 0 && ((sample >= 0 && previousSample < 0) || (sample < 0 && previousSample >= 0))) crossings += 1
      previousSample = sample
      re[index] = sample * hann[index]
      im[index] = 0
    }
    const rms = Math.sqrt(sumSquares / FRAME)
    rmsList.push(rms)
    zcrList.push(clamp01(crossings / FRAME))

    fft(re, im)

    let magSum = 0
    let weighted = 0
    let logSum = 0
    let low = 0
    let mid = 0
    let high = 0
    let flux = 0
    for (let bin = 1; bin < FRAME / 2; bin += 1) {
      const value = Math.hypot(re[bin], im[bin])
      magnitude[bin] = value
      magSum += value
      const freq = bin * binWidth
      weighted += freq * value
      logSum += Math.log(value + 1e-9)
      if (freq < 250) low += value * value
      else if (freq < 2500) mid += value * value
      else high += value * value
      const diff = value - previous[bin]
      if (diff > 0) flux += diff
      if (freq >= 65 && freq <= 5000) {
        const midi = 69 + 12 * Math.log2(freq / 440)
        const pitch = ((Math.round(midi) % 12) + 12) % 12
        chromaSum[pitch] += value
      }
    }
    previous.set(magnitude)

    const half = FRAME / 2
    centroidList.push(magSum > 0 ? clamp01(weighted / magSum / nyquist) : 0)
    const geometric = Math.exp(logSum / (half - 1))
    flatnessList.push(magSum > 0 ? clamp01(geometric / (magSum / (half - 1))) : 0)
    fluxList.push(flux / Math.max(1e-9, magSum))
    const bandTotal = low + mid + high
    if (bandTotal > 0) {
      lowList.push(low / bandTotal)
      midList.push(mid / bandTotal)
      highList.push(high / bandTotal)
    } else {
      lowList.push(0)
      midList.push(0)
      highList.push(0)
    }
  }

  const tempo = estimateTempo(fluxList)
  const fluxMean = mean(fluxList)
  let fluxVariance = 0
  for (const value of fluxList) fluxVariance += (value - fluxMean) * (value - fluxMean)
  fluxVariance = Math.sqrt(fluxVariance / Math.max(1, fluxList.length))
  const onsetDensity = clamp01(
    fluxList.filter((value) => value > fluxMean + fluxVariance * 0.5).length / Math.max(1, fluxList.length)
  )

  const rmsMean = mean(rmsList)
  const rmsP10 = percentile(rmsList, 0.1)
  const rmsP95 = percentile(rmsList, 0.95)
  const energy = clamp01((20 * Math.log10(rmsMean + 1e-6) + 50) / 50)
  const dynamicRange = clamp01((20 * Math.log10(rmsP95 + 1e-6) - 20 * Math.log10(rmsP10 + 1e-6)) / 40)
  const brightness = mean(centroidList)
  const noisiness = mean(flatnessList)
  const zeroCross = mean(zcrList)

  const chromaMax = Math.max(...chromaSum)
  const chroma = chromaMax > 0 ? chromaSum.map((value) => clamp01(value / chromaMax)) : new Array<number>(12).fill(0)
  const major = correlation(chroma, MAJOR_PROFILE)
  const minor = correlation(chroma, MINOR_PROFILE)
  // 情绪代理：大调倾向 + 亮度，明确是代理量而不是真实 valence
  const valence = clamp01(0.75 * clamp01(0.5 + (major - minor) * 0.8) + 0.25 * brightness)
  const danceability = clamp01(0.65 * tempo.strength + 0.35 * onsetDensity)
  // 原声度代理：噪声性 / 过零率 / 高频占比越低，越接近原声乐器
  const acousticness = clamp01(1 - (0.45 * noisiness + 0.3 * zeroCross + 0.25 * mean(highList)))

  return {
    bpm: tempo.bpm,
    energy,
    brightness,
    noisiness,
    zeroCross,
    beatStrength: tempo.strength,
    onsetDensity,
    lowBand: mean(lowList),
    midBand: mean(midList),
    highBand: mean(highList),
    dynamicRange,
    tempoStability: tempo.stability,
    chroma,
    valence,
    danceability,
    acousticness,
    analyzedSeconds: Math.round(span / SAMPLE_RATE)
  }
}
