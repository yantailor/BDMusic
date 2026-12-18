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
