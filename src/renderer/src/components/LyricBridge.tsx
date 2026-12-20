import { useEffect, useRef } from 'react'
import { useAppStore } from '../store'
import type { LyricLine } from '../types'

/** 与主窗口歌词面板同一套判定：提前 120ms 切到下一行，避免声音先到、字后到 */
function activeIndex(lines: LyricLine[], progress: number): number {
  let index = -1
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time <= progress + 120) index = i
    else break
  }
  return index
}

/**
 * 把「当前行 / 译文 / 下一行 / 播放状态」推给主进程，再由主进程转发给桌面歌词窗口。
 * 歌词解析与当前行计算都复用主窗口已有结果，不额外请求接口。
 */
export default function LyricBridge() {
  const lyrics = useAppStore((state) => state.lyrics)
  const progress = useAppStore((state) => state.progress)
  const isPlaying = useAppStore((state) => state.isPlaying)
  const theme = useAppStore((state) => state.theme)
  const lastKey = useRef('')

  // 歌词窗口是独立文档，拿不到主窗口的 CSS 变量，主题只传名字过去由它自己配色
  useEffect(() => {
    if (typeof window.bdMusic?.setLyricTheme !== 'function') return
    window.bdMusic.setLyricTheme(theme)
  }, [theme])

  useEffect(() => {
    if (typeof window.bdMusic?.pushLyric !== 'function') return
    const index = activeIndex(lyrics, progress)
    const line = index >= 0 ? lyrics[index] : undefined
    const next = lyrics[index + 1]
    const payload = {
      text: line?.text || '',
      translation: line?.translation || '',
      nextText: next?.text || '',
      isPlaying
    }
    // 只在真正换行 / 换播放状态时才发 IPC，进度每秒跳四次也不刷屏
    const key = `${payload.text}|${payload.translation}|${payload.nextText}|${isPlaying}`
    if (key === lastKey.current) return
    lastKey.current = key
    window.bdMusic.pushLyric(payload)
  }, [lyrics, progress, isPlaying])

  return null
}
