import { contextBridge, ipcRenderer } from 'electron'
import type {
  AlbumPageData,
  ArtistPageData,
  HomeData,
  LyricPayload,
  PlaylistDetail,
  RecommendResult,
  ResolvePlayResult,
  SearchResult,
  Song,
  TasteProfile
} from '../main/music/types'

const api = {
  platform: process.platform,
  getHome: (profile: TasteProfile | null): Promise<HomeData> => ipcRenderer.invoke('music:home', profile),
  search: (keyword: string): Promise<SearchResult> => ipcRenderer.invoke('music:search', keyword),
  getRecommend: (profile: TasteProfile | null, page: number): Promise<RecommendResult> =>
    ipcRenderer.invoke('music:recommend', profile, page),
  getRadio: (profile: TasteProfile | null): Promise<RecommendResult> => ipcRenderer.invoke('music:radio', profile),
  getDaily: (profile: TasteProfile | null): Promise<Song[]> => ipcRenderer.invoke('music:daily', profile),
  resolvePlay: (song: Song): Promise<ResolvePlayResult> => ipcRenderer.invoke('music:resolve', song),
  getLyric: (song: Song): Promise<LyricPayload> => ipcRenderer.invoke('music:lyric', song),
  getArtist: (id: string): Promise<ArtistPageData> => ipcRenderer.invoke('music:artist', id),
  getAlbum: (id: string): Promise<AlbumPageData> => ipcRenderer.invoke('music:album', id),
  getPlaylist: (id: string): Promise<PlaylistDetail | null> => ipcRenderer.invoke('music:playlist', id),
  getLibrary: (): Promise<unknown> => ipcRenderer.invoke('library:get'),
  saveLibrary: (data: unknown): Promise<void> => ipcRenderer.invoke('library:save', data),
  minimize: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
  toggleMaximize: (): Promise<boolean> => ipcRenderer.invoke('window:toggle-maximize'),
  closeWindow: (): Promise<void> => ipcRenderer.invoke('window:close'),
  isMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:is-maximized'),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('app:open-external', url),
  getVersion: (): Promise<string> => ipcRenderer.invoke('app:version'),
  onMaximized: (callback: (value: boolean) => void): (() => void) => {
    const listener = (_event: unknown, value: boolean): void => callback(value)
    ipcRenderer.on('window:maximized', listener)
    return () => ipcRenderer.removeListener('window:maximized', listener)
  }
}

contextBridge.exposeInMainWorld('bdMusic', api)

export type BDMusicApi = typeof api
