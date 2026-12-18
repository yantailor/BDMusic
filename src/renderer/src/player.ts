import { buildTasteProfile, getCurrentSong, useAppStore } from './store'
import type { Song } from './types'
import { parseLrc } from './utils'

const audio = new Audio()
audio.preload = 'auto'
audio.volume = useAppStore.getState().volume

/** 候选音源从设置 src 到可以播放的最长等待时间 */
const READY_TIMEOUT = 15000

let loadSeq = 0
let consecutiveFailures = 0
let initialized = false
/** 用户期望的播放状态：切歌后音频就绪时据此决定是否自动播放 */
let desiredPlaying = false
const prefetching = new Set<string>()

function api(): Window['bdMusic'] {
  return window.bdMusic
}

function store(): ReturnType<typeof useAppStore.getState> {
  return useAppStore.getState()
}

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

/** 等待音频真正可以播放，超时或出错返回 false */
function waitUntilReady(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      audio.removeEventListener('canplay', onCanPlay)
      audio.removeEventListener('error', onError)
      clearTimeout(timer)
      resolve(ok)
    }
    const onCanPlay = (): void => finish(true)
    const onError = (): void => {
      // 释放上一首时清空 src 可能抛出 error，这里只认当前这一首的错误
      if (!audio.error || audio.src !== expected) return
      finish(false)
    }
    const timer = setTimeout(() => finish(false), READY_TIMEOUT)

    audio.src = url
    const expected = audio.src
    audio.addEventListener('canplay', onCanPlay)
    audio.addEventListener('error', onError)
    audio.load()
  })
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

  state.setLoading(true)
  void loadLyrics(song, seq)

  let candidates: {
    url: string
    source?: string
    label?: string
    trial?: boolean
    trialSeconds?: number
  }[] = []
  let fallbackTrialSeconds = 0
  try {
    const resolved = await api().resolvePlay(song)
    candidates = resolved.candidates
    if (resolved.trial) fallbackTrialSeconds = resolved.trialSeconds || 30
  } catch {
    candidates = []
  }
  if (seq !== loadSeq) return

  for (const candidate of candidates) {
    if (seq !== loadSeq) return
    const ready = await waitUntilReady(candidate.url)
    if (seq !== loadSeq) return
    if (!ready) continue

    consecutiveFailures = 0
    // 只有实际播放的确实是试听流时才提示，切换成功后立即同步标记
    const playedTrialSeconds =
      candidate.trial === true
        ? candidate.trialSeconds || 30
        : candidate.trial === false
          ? 0
          : fallbackTrialSeconds
    store().setTrialSeconds(playedTrialSeconds)
    store().setPlaySource({
      source: candidate.source || 'unknown',
      label: candidate.label || '在线音源'
    })
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      store().setDuration(audio.duration * 1000)
    }
    store().recordPlay(song)
    updateMediaSession(song)
    prefetchNext()
    void maybeExtendRadio()

    if (desiredPlaying) {
      try {
        await audio.play()
      } catch {
        if (seq === loadSeq) store().setPlaying(false)
      }
    } else {
      store().setPlaying(false)
    }
    if (seq !== loadSeq) return
    // 真正开始播放后再收起加载态，避免按钮闪一下
    state.setLoading(false)
    return
  }

  if (seq !== loadSeq) return
  state.setLoading(false)
  state.setPlaying(false)
  state.setTrialSeconds(0)
  state.setPlaySource(null)
  desiredPlaying = false
  releaseAudio()
  consecutiveFailures += 1
  state.showToast(candidates.length ? '音源加载失败，已自动切换下一首' : '这首歌暂时没有可用音源，已自动跳过')

  const limit = Math.min(Math.max(store().queue.length, 2), 8)
  if (consecutiveFailures >= limit) {
    consecutiveFailures = 0
    store().setRadioActive(false)
    store().showToast('当前队列暂无可播放的歌曲，请稍后再试')
    return
  }
  setTimeout(() => {
    if (seq === loadSeq) advance(false)
  }, 320)
}

function updateMediaSession(song: Song): void {
  try {
    if (!('mediaSession' in navigator)) return
    const cover = song.picUrl || song.album?.picUrl
    navigator.mediaSession.metadata = new MediaMetadata({
      title: song.name,
      artist: song.artists.map((a) => a.name).join(' / '),
      album: song.album?.name || '',
      artwork: cover ? [{ src: cover, sizes: '300x300', type: 'image/jpeg' }] : []
    })
    navigator.mediaSession.setActionHandler('play', () => {
      desiredPlaying = true
      store().setPlaying(true)
    })
    navigator.mediaSession.setActionHandler('pause', () => {
      desiredPlaying = false
      store().setPlaying(false)
    })
    navigator.mediaSession.setActionHandler('nexttrack', () => advance(true))
    navigator.mediaSession.setActionHandler('previoustrack', () => previous())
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
  void api()
    .resolvePlay(next)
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
  const state = store()
  state.setLoading(false)
  state.setPlaying(false)
  state.setProgress(0)
  state.setTrialSeconds(0)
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

export function playSongs(songs: Song[], index = 0): void {
  if (!songs.length) return
  store().setQueue(songs, index)
}

export function playSong(song: Song, context?: Song[]): void {
  if (context && context.length) {
    const index = Math.max(0, context.findIndex((item) => item.id === song.id))
    playSongs(context, index)
    return
  }
  const state = store()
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

  audio.addEventListener('timeupdate', () => {
    const state = store()
    state.setProgress(audio.currentTime * 1000)
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      state.setDuration(audio.duration * 1000)
    }
  })
  audio.addEventListener('play', () => store().setPlaying(true))
  audio.addEventListener('pause', () => {
    if (!audio.ended) store().setPlaying(false)
  })
  audio.addEventListener('ended', () => advance(false))
  audio.addEventListener('error', () => {
    if (audio.src && !store().isLoading) store().setPlaying(false)
  })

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
}
