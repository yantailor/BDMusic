import { buildTasteProfile, getCurrentSong, useAppStore } from './store'
import type { Song } from './types'
import { parseLrc } from './utils'

const audio = new Audio()
audio.preload = 'auto'
audio.volume = useAppStore.getState().volume

let loadSeq = 0
let consecutiveFailures = 0
let initialized = false
const prefetching = new Set<string>()

function api(): Window['bdMusic'] {
  return window.bdMusic
}

function store(): ReturnType<typeof useAppStore.getState> {
  return useAppStore.getState()
}

function attemptPlay(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    const cleanup = (): void => {
      if (settled) return
      settled = true
      audio.removeEventListener('playing', onPlaying)
      audio.removeEventListener('error', onError)
      clearTimeout(timer)
    }
    const onPlaying = (): void => {
      cleanup()
      resolve()
    }
    const onError = (): void => {
      cleanup()
      reject(new Error('audio error'))
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error('audio timeout'))
    }, 15000)

    audio.addEventListener('playing', onPlaying)
    audio.addEventListener('error', onError)
    audio.src = url
    audio.load()
    const attempt = audio.play()
    if (attempt) {
      attempt.catch((err) => {
        cleanup()
        reject(err)
      })
    }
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
  if (!song) {
    audio.pause()
    audio.removeAttribute('src')
    state.setLoading(false)
    return
  }

  state.setLoading(true)
  state.setProgress(0)
  state.setDuration(0)
  void loadLyrics(song, seq)

  let candidates: { url: string }[] = []
  try {
    const resolved = await api().resolvePlay(song)
    candidates = resolved.candidates
  } catch {
    candidates = []
  }
  if (seq !== loadSeq) return

  for (const candidate of candidates) {
    if (seq !== loadSeq) return
    try {
      await attemptPlay(candidate.url)
    } catch {
      continue
    }
    if (seq !== loadSeq) return
    state.setLoading(false)
    consecutiveFailures = 0
    if (audio.duration && Number.isFinite(audio.duration)) {
      store().setDuration(audio.duration * 1000)
    }
    store().recordPlay(song)
    updateMediaSession(song)
    prefetchNext()
    void maybeExtendRadio()
    return
  }

  if (seq !== loadSeq) return
  store().setLoading(false)
  store().setPlaying(false)
  consecutiveFailures += 1
  store().showToast('该歌曲暂无可用音源，已自动跳过')

  const limit = Math.min(Math.max(store().queue.length, 2), 8)
  if (consecutiveFailures >= limit) {
    consecutiveFailures = 0
    store().setRadioActive(false)
    store().showToast('当前队列暂无可播放的歌曲，请稍后再试')
    return
  }
  setTimeout(() => advance(false), 320)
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
    navigator.mediaSession.setActionHandler('play', () => store().setPlaying(true))
    navigator.mediaSession.setActionHandler('pause', () => store().setPlaying(false))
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

export function advance(manual = false): void {
  const state = store()
  const { queue, currentIndex, mode, radioActive } = state
  if (!queue.length) return

  if (mode === 'single' && !manual) {
    audio.currentTime = 0
    void audio.play().catch(() => undefined)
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
    audio.currentTime = 0
    void audio.play().catch(() => undefined)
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

export function togglePlay(): void {
  const state = store()
  if (!state.queue.length) {
    state.showToast('播放队列还是空的，先去挑首歌吧')
    return
  }
  if (!audio.src) {
    state.setIndex(state.currentIndex)
    return
  }
  state.setPlaying(!state.isPlaying)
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
          const state = store()
          if (state.queue.length) void loadCurrent()
          return
        }
        if (audio.paused) void audio.play().catch(() => undefined)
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
