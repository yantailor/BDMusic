import { useAppStore } from './store'
import { playSongs } from './player'
import type { Song } from './types'

export async function playPlaylistById(id: string, fallback?: Song[]): Promise<void> {
  const store = useAppStore.getState()
  if (id === 'daily') {
    if (fallback?.length) {
      playSongs(fallback, 0)
      store.showToast('开始播放今日推荐')
      return
    }
    try {
      const songs = await window.bdMusic.getDaily(null)
      if (songs.length) {
        playSongs(songs, 0)
        store.showToast('开始播放今日推荐')
      } else {
        store.showToast('今日推荐暂时不可用')
      }
    } catch {
      store.showToast('今日推荐加载失败')
    }
    return
  }
  if (id.startsWith('local-')) {
    const playlist = store.playlists.find((item) => item.id === id)
    if (playlist?.songs.length) {
      playSongs(playlist.songs, 0)
      store.showToast(`开始播放「${playlist.name}」`)
    } else {
      store.showToast('这个歌单还没有歌曲')
    }
    return
  }
  store.showToast('正在载入歌单…')
  try {
    const detail = await window.bdMusic.getPlaylist(id)
    if (!detail?.songs.length) {
      store.showToast('该歌单暂时没有可播放的歌曲')
      return
    }
    playSongs(detail.songs, 0)
    store.showToast(`开始播放「${detail.name}」`)
  } catch {
    store.showToast('歌单载入失败，请稍后重试')
  }
}

export async function playAlbumById(id: string, fallback?: Song[]): Promise<void> {
  const store = useAppStore.getState()
  if (fallback?.length) {
    playSongs(fallback, 0)
    return
  }
  store.showToast('正在载入专辑…')
  try {
    const detail = await window.bdMusic.getAlbum(id)
    if (!detail?.songs.length) {
      store.showToast('该专辑暂时没有可播放的歌曲')
      return
    }
    playSongs(detail.songs, 0)
    store.showToast(`开始播放「${detail.album?.name || '专辑'}」`)
  } catch {
    store.showToast('专辑载入失败，请稍后重试')
  }
}

export async function playArtistById(id: string, fallback?: Song[]): Promise<void> {
  const store = useAppStore.getState()
  if (fallback?.length) {
    playSongs(fallback, 0)
    return
  }
  store.showToast('正在载入歌手热门歌曲…')
  try {
    const detail = await window.bdMusic.getArtist(id)
    if (!detail?.songs.length) {
      store.showToast('该歌手暂时没有可播放的歌曲')
      return
    }
    playSongs(detail.songs, 0)
    store.showToast(`开始播放 ${detail.artist?.name || ''} 的热门歌曲`)
  } catch {
    store.showToast('歌手歌曲载入失败，请稍后重试')
  }
}

/** 分页接口返回的一页歌曲：搜索分页与歌手分页都满足这个结构 */
interface SongPage {
  songs: Song[]
  total: number
  hasMore: boolean
}

interface PlayAllOptions {
  /** 已经拿到的第一页歌曲，立即开播 */
  firstPage: Song[]
  /** 曲库总数（可以先用界面已知的数字，函数内部会与第一页长度取大） */
  total: number
  /** 拉取后续分页 */
  fetchPage: (offset: number, limit: number) => Promise<SongPage>
  pageSize: number
  /** 返回 true 表示补全过程应该中止（换了关键词 / 换了歌手 / 有新的「播放全部」） */
  isStale: () => boolean
  /** 返回 true 表示结束时仍然可以给用户提示（没有更新的「播放全部」顶掉本次） */
  isLatest: () => boolean
  /** 全部歌曲本来就在第一页时给用户的提示 */
  allLoadedText: string
}

/**
 * 播放全部：先用第一页立即开播，再在后台逐页补齐队列，
 * 保证队列最终覆盖接口返回的全部歌曲（而不只是当前这一页）。
 */
export async function playAllWithQueueFill(options: PlayAllOptions): Promise<void> {
  const { firstPage, fetchPage, pageSize, isStale, isLatest, allLoadedText } = options
  const store = useAppStore.getState()
  playSongs(firstPage, 0)
  const total = Math.max(options.total, firstPage.length)
  if (firstPage.length >= total) {
    store.showToast(allLoadedText)
    return
  }
  store.showToast(`开始播放，正在后台载入全部 ${total} 首…`)
  const anchor = firstPage[0].id
  const added = new Set(firstPage.map((song) => song.id))
  let offset = firstPage.length
  while (offset < total) {
    const page = await fetchPage(offset, pageSize).catch(() => null)
    if (isStale()) return
    if (!page) {
      store.showToast(`已载入 ${added.size} 首，剩余歌曲载入失败`)
      return
    }
    const latest = useAppStore.getState()
    // 队列已被用户换成别的歌单时停止补全，避免污染当前播放
    if (latest.queue[0]?.id !== anchor) return
    const fresh = page.songs.filter((song) => !added.has(song.id))
    for (const song of fresh) added.add(song.id)
    if (fresh.length) latest.appendQueue(fresh)
    if (!page.songs.length || !page.hasMore) break
    offset += page.songs.length
  }
  if (!isLatest()) return
  const latest = useAppStore.getState()
  if (latest.queue[0]?.id === anchor) latest.showToast(`已将全部 ${added.size} 首加入播放队列`)
}

export async function queuePlaylistById(id: string): Promise<void> {
  const store = useAppStore.getState()
  if (id.startsWith('local-')) {
    const playlist = store.playlists.find((item) => item.id === id)
    if (playlist) store.addToQueue(playlist.songs, false)
    return
  }
  store.showToast('正在载入歌单…')
  try {
    const detail = await window.bdMusic.getPlaylist(id)
    if (!detail?.songs.length) {
      store.showToast('该歌单暂时没有可播放的歌曲')
      return
    }
    store.addToQueue(detail.songs, false)
  } catch {
    store.showToast('歌单载入失败，请稍后重试')
  }
}
