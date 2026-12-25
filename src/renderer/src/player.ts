import { queueFeatureAnalysis, warmFeatureBacklog } from './recommend/audio'
import {
  discardTrackSession,
  finishTrackSession,
  flushEvents,
  noteDislike,
  noteSearchClick,
  startTrackSession,
  updatePlaybackProgress
} from './recommend/events'
import { buildTasteProfile, getCurrentSong, useAppStore } from './store'
import type { MediaCommand, Song } from './types'
import { parseLrc } from './utils'
import { attachAnalyser, hasAnalyser, releaseAnalyser } from './visualizer'

/** 候选音源从设置 src 到可以播放的最长等待时间 */
const READY_TIMEOUT = 15000

/** 圣诞树彩蛋要放的歌：按歌名 + 歌手走正常搜索，找不到就安静地不播 */
const XMAS_CAROL = { title: 'All I Want for Christmas Is You', artist: 'Mariah Carey' }

let loadSeq = 0
/** 一首歌连续失败这么多次就跳过，避免在同一首坏歌上反复重载 */
const MAX_SONG_FAILURES = 2
/** 每首歌各自的连续加载失败次数（按歌曲计数，不会影响队列里其他歌） */
const songFailures = new Map<string, number>()
let initialized = false
/** 用户期望的播放状态：切歌后音频就绪时据此决定是否自动播放 */
let desiredPlaying = false
const prefetching = new Set<string>()

/**
 * 每个音源 origin 的 CORS 能力。能带 crossOrigin=anonymous 打开的音源才能接
 * AnalyserNode 取频谱；取不到就退回普通请求继续播放，指示条改用预设节奏。
 */
const corsSupport = new Map<string, boolean>()
/** 最近一次成功加载是否带 crossOrigin=anonymous（决定这次能不能接频谱） */
let analyserSafeLoad = false

type Candidate = {
  url: string
  source?: string
  label?: string
  trial?: boolean
  trialSeconds?: number
}

/** 最近一次解析出的候选列表，播放中途断流时从这里继续换下一个候选 */
let activeCandidates: Candidate[] = []
/** 本次播放已经尝试过的候选地址，断流恢复时不重复撞同一个坏链 */
const triedCandidateUrls = new Set<string>()
/** 解析结果里的试听兜底秒数 */
let activeTrialSeconds = 0
/** 同一首歌连续断流恢复的次数上限，超过就换歌，避免在原地死循环 */
const MAX_STREAM_RECOVERIES = 2
const streamFailures = new Map<string, number>()
/** 断流恢复进行中，避免 error 事件重入 */
let recovering = false

function api(): Window['bdMusic'] {
  return window.bdMusic
}

function store(): ReturnType<typeof useAppStore.getState> {
  return useAppStore.getState()
}

/** 创建音频元素并挂好事件监听；接进 Web Audio 后切歌复用同一个元素，节点不会越切越多 */
function createAudio(): HTMLAudioElement {
  const element = new Audio()
  element.preload = 'auto'
  element.volume = useAppStore.getState().volume
  element.addEventListener('timeupdate', () => {
    if (element !== audio) return
    const state = store()
    state.setProgress(element.currentTime * 1000)
    if (Number.isFinite(element.duration) && element.duration > 0) {
      state.setDuration(element.duration * 1000)
    }
    updatePlaybackProgress(element.currentTime * 1000, element.duration * 1000)
  })
  element.addEventListener('play', () => {
    if (element === audio) store().setPlaying(true)
  })
  element.addEventListener('pause', () => {
    if (element === audio && !element.ended) store().setPlaying(false)
  })
  element.addEventListener('ended', () => {
    if (element !== audio) return
    finishTrackSession('ended')
    advance(false)
  })
  element.addEventListener('error', () => {
    // 空 src 的 error 来自 releaseAudio / 切歌释放，不算断流
    if (element !== audio || !element.src) return
    void handleStreamError()
  })
  return element
}

/** 播放器当前在用的音频元素；接了频谱后只能装 CORS 干净的音频，必要时整体换新 */
let audio = createAudio()

/** 立即释放上一首的音频，保证界面和声音同步切换 */
function releaseAudio(): void {
  try {
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
  } catch {
    /* 释放失败不影响后续加载 */
  }
}

/**
 * 换一个全新的音频元素。
 * 已经接进 Web Audio 的 <audio> 只能继续播放 CORS 干净的音频，遇到取不到频谱的音源
 * Web Audio 会把这个元素的声音静音；这时换元素比冒静音的险更稳，旧节点也一并回收。
 */
function rebuildAudio(): void {
  const previous = audio
  releaseAnalyser()
  audio = createAudio()
  try {
    previous.pause()
    previous.removeAttribute('src')
    previous.load()
  } catch {
    /* 释放失败不影响新元素 */
  }
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/** 单次装载：anonymous 为 true 时按 CORS 请求，能拿到频谱分析权限 */
function loadOnce(url: string, anonymous: boolean): Promise<boolean> {
  const element = audio
  return new Promise((resolve) => {
    let settled = false
    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      element.removeEventListener('canplay', onCanPlay)
      element.removeEventListener('error', onError)
      clearTimeout(timer)
      resolve(ok)
    }
    const onCanPlay = (): void => finish(true)
    const onError = (): void => {
      // 释放上一首时清空 src 可能抛出 error，这里只认当前这一首的错误
      if (element.src !== expected) return
      if (!element.error && element.networkState !== HTMLMediaElement.NETWORK_NO_SOURCE) return
      finish(false)
    }
    const timer = setTimeout(() => finish(false), READY_TIMEOUT)

    if (anonymous) element.crossOrigin = 'anonymous'
    else element.removeAttribute('crossorigin')
    element.src = url
    const expected = element.src
    element.addEventListener('canplay', onCanPlay)
    element.addEventListener('error', onError)
    element.load()
  })
}

/**
 * 等待音频真正可以播放，超时或出错返回 false。
 * 先按 CORS 请求试一次：成功就记住这个 origin 可以接频谱分析；失败则退回普通请求，
 * 保证跨域音源照样能播（只是指示条改用预设节奏）。
 */
async function waitUntilReady(url: string): Promise<boolean> {
  const origin = originOf(url)
  const known = origin ? corsSupport.get(origin) : undefined

  // 已知取不到频谱的地址：已经接了 Web Audio 的元素先换掉，避免加载后被静音
  if (known === false && hasAnalyser()) rebuildAudio()

  if (known !== false) {
    if (await loadOnce(url, true)) {
      if (origin) corsSupport.set(origin, true)
      analyserSafeLoad = true
      return true
    }
    if (origin) corsSupport.set(origin, false)
    if (hasAnalyser()) rebuildAudio()
  }

  analyserSafeLoad = false
  return loadOnce(url, false)
}

/** 候选声明的试听秒数优先，没声明时用解析结果的兜底值 */
function trialSecondsOf(candidate: Candidate, fallback: number): number {
  if (candidate.trial === true) return candidate.trialSeconds || 30
  if (candidate.trial === false) return 0
  return fallback
}

/**
 * 把候选音源真正装进 audio 并开始播放。
 * record 为 true 时计入播放记录（正常切歌），断流恢复不重复计数。
 */
async function startCandidate(
  song: Song,
  candidate: Candidate,
  fallbackTrialSeconds: number,
  seq: number,
  record: boolean
): Promise<boolean> {
  const ready = await waitUntilReady(candidate.url)
  if (seq !== loadSeq || !ready) return false
  // 这次音源是带 CORS 拿到的，才能接 AnalyzerNode 取真实频谱
  if (analyserSafeLoad) attachAnalyser(audio)

  songFailures.delete(song.id)
  streamFailures.delete(song.id)
  store().setTrialSeconds(trialSecondsOf(candidate, fallbackTrialSeconds))
  store().setPlaySource({
    source: candidate.source || 'unknown',
    label: candidate.label || '在线音源'
  })
  if (Number.isFinite(audio.duration) && audio.duration > 0) {
    store().setDuration(audio.duration * 1000)
  }
  if (record) {
    store().recordPlay(song)
    prefetchNext()
    // 行为日志：播放开始；音频稳定后再排队做真实音频特征分析
    startTrackSession(song, Number.isFinite(audio.duration) ? audio.duration * 1000 : song.duration)
    window.setTimeout(() => queueFeatureAnalysis(song), 3000)
  }

  if (desiredPlaying) {
    try {
      await audio.play()
    } catch {
      if (seq === loadSeq) store().setPlaying(false)
    }
  } else {
    store().setPlaying(false)
  }
  return seq === loadSeq
}

async function loadLyrics(song: Song, seq: number): Promise<void> {
  const state = store()
  state.setLyricLoading(true)
  try {
    const payload = await api().getLyric(song)
    if (seq !== loadSeq) return
    const lines = parseLrc(payload.raw, payload.translated)
    store().setLyrics(lines, payload.raw)
  } catch {
    if (seq === loadSeq) store().setLyrics([], '')
  } finally {
    if (seq === loadSeq) store().setLyricLoading(false)
  }
}

async function loadCurrent(): Promise<void> {
  const state = store()
  const song = getCurrentSong(state)
  const seq = ++loadSeq

  desiredPlaying = true
  // 同一首歌重新加载时保留原会话，不同歌则按切歌结算（记完播 / 跳过）
  finishTrackSession('switch', song?.id)
  // 切歌的第一时间停掉上一首，避免“界面换歌、声音还在放旧歌”
  releaseAudio()
  state.setPlaying(false)
  state.setProgress(0)
  state.setDuration(song?.duration || 0)
  state.setTrialSeconds(0)
  state.setPlaySource(null)

  if (!song) {
    state.setLoading(false)
    return
  }

  // 切歌就先把新歌信息推给系统浮窗，不等音源解析完成
  updateMediaSession(song)

  state.setLoading(true)
  void loadLyrics(song, seq)

  let candidates: Candidate[] = []
  let fallbackTrialSeconds = 0
  try {
    const resolved = await api().resolvePlay(song)
    candidates = resolved.candidates
    if (resolved.trial) fallbackTrialSeconds = resolved.trialSeconds || 30
  } catch {
    candidates = []
  }
  if (seq !== loadSeq) return

  // 记下本次的候选，播放中途断流时按这份名单换下一个音源
  activeCandidates = candidates
  activeTrialSeconds = fallbackTrialSeconds
  triedCandidateUrls.clear()

  for (const candidate of candidates) {
    if (seq !== loadSeq) return
    triedCandidateUrls.add(candidate.url)
    if (!(await startCandidate(song, candidate, fallbackTrialSeconds, seq, true))) {
      if (seq !== loadSeq) return
      continue
    }
    void maybeExtendRadio()
    // 真正开始播放后再收起加载态，避免按钮闪一下
    state.setLoading(false)
    return
  }

  if (seq !== loadSeq) return
  activeCandidates = []
  state.setLoading(false)
  state.setPlaying(false)
  state.setTrialSeconds(0)
  state.setPlaySource(null)
  desiredPlaying = false
  releaseAudio()
  // 音源失败不算用户跳过，丢弃本次会话不写行为日志
  discardTrackSession()

  // 失败次数记到具体这首歌头上：单曲循环里的坏歌只消耗自己的次数
  songFailures.set(song.id, (songFailures.get(song.id) || 0) + 1)

  const nextIndex = nextIndexAfterFailure()
  if (nextIndex === null) {
    songFailures.clear()
    store().setRadioActive(false)
    store().showToast('当前队列暂无可播放的歌曲，请稍后再试')
    return
  }

  // 单曲循环也必须换歌，否则会一直重载同一首坏歌；文案按实际动作生成
  state.showToast('这首歌暂时没有可用音源，已自动跳到下一首')
  setTimeout(() => {
    if (seq !== loadSeq) return
    const latest = store()
    if (latest.radioActive && latest.currentIndex === latest.queue.length - 1) {
      // 电台模式：播到队尾交给 advance 续播，而不是绕回第一首
      advance(true)
      return
    }
    latest.setIndex(nextIndex)
  }, 320)
}

/** 依次尝试候选里还没用过的地址，任意一个能播就返回 true */
async function tryCandidates(song: Song, candidates: Candidate[], seq: number): Promise<boolean> {
  for (const candidate of candidates) {
    if (seq !== loadSeq) return false
    if (triedCandidateUrls.has(candidate.url)) continue
    triedCandidateUrls.add(candidate.url)
    if (await startCandidate(song, candidate, activeTrialSeconds, seq, false)) return true
    if (seq !== loadSeq) return false
  }
  return false
}

/** 断流后重新解析音源：先换候选，候选都用过就重新申请一次临时直链 */
async function recoverStream(song: Song, seq: number): Promise<boolean> {
  if (await tryCandidates(song, activeCandidates, seq)) return true
  if (seq !== loadSeq) return false
  try {
    const resolved = await api().resolvePlay(song)
    if (seq !== loadSeq) return false
    activeCandidates = resolved.candidates
    activeTrialSeconds = resolved.trial ? resolved.trialSeconds || 30 : 0
    return await tryCandidates(song, resolved.candidates, seq)
  } catch {
    return false
  }
}

/** 断流也救不回来：跳过当前歌，整个队列都不可播时停下并提示 */
function skipAfterStreamFailure(song: Song): void {
  const state = store()
  songFailures.set(song.id, (songFailures.get(song.id) || 0) + 1)
  activeCandidates = []
  discardTrackSession()
  const nextIndex = nextIndexAfterFailure()
  if (nextIndex === null) {
    songFailures.clear()
    state.setPlaying(false)
    releaseAudio()
    state.showToast('当前队列暂无可播放的歌曲，请稍后再试')
    return
  }
  state.setIndex(nextIndex)
}

/** 播放中途断流：给出提示，重新解析音源并尝试下一个候选 */
async function handleStreamError(): Promise<void> {
  // releaseAudio 清空 src 触发的 error 不是真的断流
  if (!audio.src || recovering) return
  const state = store()
  // 切歌加载阶段的失败已由 waitUntilReady 的多源兜底处理
  if (state.isLoading) return
  const song = getCurrentSong(state)
  if (!song) {
    state.setPlaying(false)
    return
  }

  const seq = ++loadSeq
  const failures = streamFailures.get(song.id) || 0
  // 记住用户原本要播放的意图，恢复成功后继续播
  desiredPlaying = state.isPlaying || !audio.paused
  state.setPlaying(false)
  state.setProgress(0)

  if (failures >= MAX_STREAM_RECOVERIES) {
    streamFailures.delete(song.id)
    state.showToast('这首歌的音源反复中断，已跳到下一首')
    skipAfterStreamFailure(song)
    return
  }

  recovering = true
  state.setLoading(true)
  state.showToast('播放中断，正在重新连接音源…')
  try {
    const ok = await recoverStream(song, seq)
    if (seq !== loadSeq) return
    state.setLoading(false)
    if (ok) return
    streamFailures.set(song.id, failures + 1)
    state.setPlaying(false)
    state.showToast('音源暂时不可用，正在尝试下一首')
    skipAfterStreamFailure(song)
  } finally {
    recovering = false
  }
}

/**
 * 系统媒体浮窗（Windows SMTC / macOS Now Playing）由系统自己去下载封面，
 * 只认绝对 https 地址：bdmusic:// 与本地路径一律丢弃，http 统一升级成 https。
 */
function mediaArtworkUrl(src?: string): string | undefined {
  if (!src) return undefined
  try {
    const url = new URL(src.replace(/^http:\/\//i, 'https://'))
    if (url.protocol !== 'https:') return undefined
    // 网易云图床支持 param 参数按需取图，浮窗缩略图取 512 足够清晰
    if (/(^|\.)music\.126\.net$/i.test(url.hostname)) url.searchParams.set('param', '512y512')
    return url.toString()
  } catch {
    return undefined
  }
}

/** 把当前歌曲的标题 / 歌手 / 专辑 / 封面推给系统媒体浮窗 */
function updateMediaSession(song: Song): void {
  if (!('mediaSession' in navigator)) return
  const cover = mediaArtworkUrl(song.picUrl || song.album?.picUrl)
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: song.name,
      artist: song.artists.map((artist) => artist.name).filter(Boolean).join(' / ') || '未知歌手',
      album: song.album?.name || '',
      artwork: cover ? [{ src: cover, sizes: '512x512' }] : []
    })
  } catch {
    /* media session is optional */
  }
}

/** 浮窗上的按钮统一走 runMediaCommand，与窗口快捷键、托盘菜单保持同一套行为 */
function initMediaSession(): void {
  if (!('mediaSession' in navigator)) return
  try {
    navigator.mediaSession.setActionHandler('play', () => {
      if (!store().isPlaying) runMediaCommand('playPause')
    })
    navigator.mediaSession.setActionHandler('pause', () => {
      if (store().isPlaying) runMediaCommand('playPause')
    })
    navigator.mediaSession.setActionHandler('previoustrack', () => runMediaCommand('previous'))
    navigator.mediaSession.setActionHandler('nexttrack', () => runMediaCommand('next'))
  } catch {
    /* media session is optional */
  }
}

function prefetchNext(): void {
  const state = store()
  if (state.mode === 'shuffle') return
  const next = state.queue[state.currentIndex + 1]
  if (!next || prefetching.has(next.id)) return
  prefetching.add(next.id)
  // 只提前解析播放地址，不触发音频缓存预热：弱网下不跟正在播放的歌抢带宽
  void api()
    .resolvePlay(next, { warmCache: false })
    .catch(() => undefined)
    .finally(() => prefetching.delete(next.id))
}

async function extendRadio(): Promise<Song[]> {
  const state = store()
  const profile = buildTasteProfile(state)
  profile.excludeIds = [...new Set([...profile.excludeIds, ...state.queue.map((song) => song.id)])]
  try {
    const result = await api().getRadio(profile)
    if (result.songs.length) {
      store().appendQueue(result.songs)
      store().showToast(`电台已续播 ${result.songs.length} 首`)
    } else {
      store().setRadioActive(false)
      store().showToast('电台暂时没有更多推荐了')
    }
    return result.songs
  } catch {
    store().showToast('电台获取失败，请检查网络')
    return []
  }
}

async function maybeExtendRadio(): Promise<void> {
  const state = store()
  if (!state.radioActive) return
  if (state.queue.length - state.currentIndex <= 3) {
    await extendRadio()
  }
}

function randomOtherIndex(length: number, current: number): number {
  if (length <= 1) return 0
  let index = Math.floor(Math.random() * length)
  if (index === current) index = (index + 1) % length
  return index
}

/**
 * 播放失败后要跳去的下一首：按当前模式往后找，跳过已经连续失败两次的歌曲。
 * 整个队列都不可播时返回 null，由调用方停下来并提示。
 */
function nextIndexAfterFailure(): number | null {
  const { queue, currentIndex, mode } = store()
  if (queue.length <= 1) return null
  const order = Array.from({ length: queue.length - 1 }, (_, i) => (currentIndex + i + 1) % queue.length)
  if (mode === 'shuffle') {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[order[i], order[j]] = [order[j], order[i]]
    }
  }
  const target = order.find((index) => {
    const item = queue[index]
    return Boolean(item) && (songFailures.get(item.id) || 0) < MAX_SONG_FAILURES
  })
  return target === undefined ? null : target
}

function restartCurrent(): void {
  if (!audio.src) {
    void loadCurrent()
    return
  }
  audio.currentTime = 0
  store().setProgress(0)
  desiredPlaying = true
  void audio.play().catch(() => undefined)
}

export function advance(manual = false): void {
  const state = store()
  const { queue, currentIndex, mode, radioActive } = state
  if (!queue.length) return

  if (mode === 'single' && !manual) {
    restartCurrent()
    return
  }

  let nextIndex = mode === 'shuffle' ? randomOtherIndex(queue.length, currentIndex) : currentIndex + 1
  if (nextIndex >= queue.length) {
    if (radioActive) {
      void extendRadio().then((added) => {
        const latest = store()
        if (added.length && latest.currentIndex + 1 < latest.queue.length) {
          latest.setIndex(latest.currentIndex + 1)
        } else {
          latest.setIndex(0)
        }
      })
      return
    }
    // 顺序播放到队尾就停下等用户操作，不再静默绕回第一首
    if (mode === 'order' && !manual) {
      state.setPlaying(false)
      state.showToast('队列已播放完毕')
      return
    }
    nextIndex = 0
  }
  if (nextIndex === currentIndex && queue.length === 1) {
    restartCurrent()
    return
  }
  state.setIndex(nextIndex)
}

export function previous(): void {
  const state = store()
  if (audio.currentTime > 4) {
    audio.currentTime = 0
    state.setProgress(0)
    return
  }
  const index = state.currentIndex - 1
  if (index >= 0) state.setIndex(index)
  else if (state.queue.length > 1) state.setIndex(state.queue.length - 1)
}

function cancelPendingLoad(): void {
  loadSeq += 1
  desiredPlaying = false
  releaseAudio()
  discardTrackSession()
  const state = store()
  state.setLoading(false)
  state.setPlaying(false)
  state.setProgress(0)
  state.setTrialSeconds(0)
}

/**
 * 内嵌视频站（B 站 / 抖音 / YouTube）开始播放时给音乐让路：
 * 只在音乐确实在播时暂停，不切歌、不恢复；网页停下也不会自动重新播放。
 */
export function pauseForEmbeddedMedia(): void {
  const state = store()
  if (!state.isPlaying || state.isLoading) return
  desiredPlaying = false
  state.setPlaying(false)
  audio.pause()
}

export function togglePlay(): void {
  const state = store()
  if (!state.queue.length) {
    state.showToast('播放队列还是空的，先去挑首歌吧')
    return
  }
  if (state.isLoading) {
    // 加载中再次点击视为取消本次播放，回到待播放状态
    cancelPendingLoad()
    return
  }
  if (!audio.src) {
    desiredPlaying = true
    void loadCurrent()
    return
  }
  const next = !state.isPlaying
  desiredPlaying = next
  state.setPlaying(next)
  if (next) {
    void audio.play().catch(() => store().setPlaying(false))
  } else {
    audio.pause()
  }
}

/**
 * 「不喜欢」：记一条强负向事件，把这首歌从队列里去掉（当前播放的会被立刻跳过），
 * 之后排序会对同一歌手与特征相近的候选降权，跨歌手同样生效。
 */
export function dislikeSong(song: Song): void {
  const state = store()
  // 先丢弃播放会话，避免这次「不喜欢」又被结算成一次完播
  discardTrackSession()
  noteDislike(song)
  flushEvents()
  if (state.likes.some((item) => item.id === song.id)) state.toggleLike(song)
  const index = state.queue.findIndex((item) => item.id === song.id)
  if (index >= 0) {
    state.removeFromQueue(index)
    state.showToast('已记录不喜欢，类似推荐会减少')
    return
  }
  state.showToast('已记录不喜欢，类似推荐会减少')
}

export function playSongs(songs: Song[], index = 0): void {
  if (!songs.length) return
  store().setQueue(songs, index)
}

/** 静音前的音量，用于取消静音时恢复 */
let previousVolume = useAppStore.getState().volume || 0.75

export function adjustVolume(delta: number): void {
  const state = store()
  const next = Math.round(Math.max(0, Math.min(1, state.volume + delta)) * 100) / 100
  if (next === state.volume) return
  if (next > 0) previousVolume = next
  state.setVolume(next)
  state.showToast(next > 0 ? `音量 ${Math.round(next * 100)}%` : '已静音')
}

export function toggleMute(): void {
  const state = store()
  if (state.volume > 0) {
    previousVolume = state.volume
    state.setVolume(0)
    state.showToast('已静音')
    return
  }
  const next = previousVolume || 0.75
  state.setVolume(next)
  state.showToast(`音量 ${Math.round(next * 100)}%`)
}

export function playSong(song: Song, context?: Song[]): void {
  const state = store()
  // 从搜索页点开的歌算一次 search_click，帮助推荐区分「主动找的」与「推给你的」
  const route = state.navStack[state.navIndex]
  if (route?.page === 'search') noteSearchClick(song)
  if (context && context.length) {
    const index = Math.max(0, context.findIndex((item) => item.id === song.id))
    playSongs(context, index)
    return
  }
  const existing = state.queue.findIndex((item) => item.id === song.id)
  if (existing >= 0) {
    state.setIndex(existing)
    return
  }
  state.addToQueue([song], true)
  const latest = store()
  const target = latest.queue.findIndex((item) => item.id === song.id)
  if (target >= 0) latest.setIndex(target)
}

/** 比对歌名 / 歌手时忽略大小写、括号补充说明与标点差异 */
function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[（(【[].*?[)）】\]]/g, ' ')
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '')
}

/** 是不是圣诞彩蛋那首歌：歌名要对得上，歌手也必须对得上，避免播成别人的翻唱 */
function isXmasCarol(song: Song): boolean {
  const name = normalizeText(song.name)
  if (!name.includes(normalizeText(XMAS_CAROL.title))) return false
  return song.artists.some((artist) => normalizeText(artist.name).includes(normalizeText(XMAS_CAROL.artist)))
}

/** 从搜索结果里挑一首：优先歌名完全一致的版本 */
function pickXmasCarol(songs: Song[]): Song | null {
  const title = normalizeText(XMAS_CAROL.title)
  const matches = songs.filter(isXmasCarol)
  return matches.find((song) => normalizeText(song.name) === title) || matches[0] || null
}

let carolRun = 0

/**
 * 进入圣诞树彩蛋时点播《All I Want for Christmas Is You》。
 *
 * 走的是和搜索页、播放器完全相同的链路：主进程搜索 → 主进程解析音源 →
 * 渲染层 setQueue/setIndex 触发 loadCurrent。队列口径是「插入」而不是「替换」：
 * 这首歌被插到当前曲目的下一位并立即播放，用户原有的播放列表一首不丢，
 * 彩蛋关掉后音乐照常继续，这首歌放完就接着放他原来的队列。
 *
 * 搜不到 / 没有可用音源时静默返回：不弹提示、不动队列、不打断原来的播放。
 */
export async function playXmasCarol(): Promise<void> {
  const run = ++carolRun
  const state = store()
  const current = getCurrentSong(state)

  // 已经在放这首歌：正在播就别从头再来，暂停着就从原位置续上
  if (current && isXmasCarol(current)) {
    if (!state.isPlaying && !state.isLoading) togglePlay()
    return
  }

  let song: Song | null = null
  try {
    const page = await api().searchSongs(`${XMAS_CAROL.title} ${XMAS_CAROL.artist}`, 0, 30)
    song = pickXmasCarol(page.songs)
  } catch {
    return
  }
  if (!song || run !== carolRun) return
  const picked = song

  // 先确认这个音源真的可用再动队列：解析失败就走静默降级，避免插进去之后再被播放器弹提示跳歌
  try {
    const resolved = await api().resolvePlay(picked)
    if (!resolved.available || !resolved.candidates.length) return
  } catch {
    return
  }
  if (run !== carolRun) return

  const latest = store()
  const queued = latest.queue.findIndex((item) => item.id === picked.id)
  // 用户队列里本来就有这首：直接跳过去，不重复插入也不重建队列
  if (queued >= 0) {
    latest.setIndex(queued)
    return
  }

  if (!latest.queue.length) {
    latest.setQueue([picked], 0)
    return
  }

  const insertAt = latest.currentIndex + 1
  latest.setQueue([...latest.queue.slice(0, insertAt), picked, ...latest.queue.slice(insertAt)], insertAt)
}

export function startRadio(): void {
  const state = store()
  state.setRadioActive(true)
  state.showToast('正在为你生成私人电台…')
  const profile = buildTasteProfile(state)
  void api()
    .getRadio(profile)
    .then((result) => {
      if (!result.songs.length) {
        store().showToast('暂时没有获取到电台内容，请稍后再试')
        store().setRadioActive(false)
        return
      }
      store().setQueue(result.songs, 0)
      store().showToast(`私人电台已开启 · ${result.reason}`)
    })
    .catch(() => {
      store().setRadioActive(false)
      store().showToast('电台获取失败，请检查网络')
    })
}

/**
 * 用指定歌曲起一个私人电台：这首歌的歌手进种子，曲目本身作为 i2i 出发点，
 * 生成的队列把这支歌放到第一位，让「创建电台」立刻从这首歌开始播。
 */
export function startRadioFromSong(song: Song): void {
  const state = store()
  const profile = buildTasteProfile(state)
  const seedArtists = song.artists.map((artist) => artist.name).filter(Boolean)
  profile.currentId = song.id
  profile.seeds = [...new Set([...seedArtists, ...profile.seeds])].slice(0, 6)
  // 种子曲目不该被自己的排除列表挡住
  profile.excludeIds = profile.excludeIds.filter((id) => id !== song.id)
  state.setRadioActive(true)
  state.showToast('正在用这首歌生成电台…')
  void api()
    .getRadio(profile)
    .then((result) => {
      if (!result.songs.length) {
        store().setRadioActive(false)
        store().showToast('这首歌暂时没有生成电台，请稍后再试')
        return
      }
      const songs = result.songs.some((item) => item.id === song.id) ? result.songs : [song, ...result.songs]
      store().setQueue(songs, 0)
      store().showToast(`私人电台已开始 · ${result.reason}`)
    })
    .catch(() => {
      store().setRadioActive(false)
      store().showToast('电台获取失败，请检查网络')
    })
}

export function refreshRadio(): void {
  const state = store()
  const profile = buildTasteProfile(state)
  profile.excludeIds = [...new Set([...profile.excludeIds, ...state.queue.map((song) => song.id)])]
  state.showToast('正在换一批…')
  void api()
    .getRadio(profile)
    .then((result) => {
      if (!result.songs.length) {
        store().showToast('暂时没有更多推荐了')
        return
      }
      store().setQueue(result.songs, 0)
      store().setRadioActive(true)
      store().showToast('私人电台已更新')
    })
    .catch(() => store().showToast('电台获取失败，请检查网络'))
}

/**
 * 音乐控制命令的唯一出口：窗口内快捷键、系统级热键和托盘菜单都走这里，
 * 保证三处的播放行为与状态完全一致。
 */
export function runMediaCommand(command: MediaCommand): void {
  switch (command) {
    case 'playPause':
      togglePlay()
      return
    case 'previous':
      previous()
      return
    case 'next':
      advance(true)
      return
    case 'volumeUp':
      adjustVolume(0.05)
      return
    case 'volumeDown':
      adjustVolume(-0.05)
      return
    case 'mute':
      toggleMute()
      return
  }
}

export function seek(ms: number): void {
  if (!Number.isFinite(audio.duration) || !audio.duration) return
  const seconds = Math.max(0, Math.min(audio.duration, ms / 1000))
  audio.currentTime = seconds
  store().setProgress(seconds * 1000)
}

export function currentAudioTime(): number {
  return audio.currentTime * 1000
}

export function initPlayer(): void {
  if (initialized) return
  initialized = true

  initMediaSession()

  useAppStore.subscribe(
    (state) => state.loadToken,
    () => {
      void loadCurrent()
    }
  )

  useAppStore.subscribe(
    (state) => state.isPlaying,
    (playing) => {
      if (playing) {
        if (!audio.src) {
          if (!store().isLoading) void loadCurrent()
          return
        }
        if (audio.paused) {
          desiredPlaying = true
          void audio.play().catch(() => store().setPlaying(false))
        }
      } else if (!audio.paused) {
        audio.pause()
      }
    }
  )

  useAppStore.subscribe(
    (state) => state.volume,
    (volume) => {
      audio.volume = volume
    }
  )

  if (useAppStore.getState().queue.length) {
    void loadCurrent()
  }

  // 推荐模块：空闲时补算历史曲目的音频特征；退出前把行为事件刷给主进程
  window.setTimeout(() => void warmFeatureBacklog(4), 6000)
  window.addEventListener('beforeunload', () => flushEvents())
}
