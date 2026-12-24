import { ChevronLeft, ChevronRight, Gem, Minus, Moon, Search, Square, Sun, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { tryPlayShareCode } from '../actions'
import { useAppStore } from '../store'
import { cn } from '../utils'
import SourcePanel from './SourcePanel'

export default function TopBar() {
  const navStack = useAppStore((state) => state.navStack)
  const navIndex = useAppStore((state) => state.navIndex)
  const back = useAppStore((state) => state.back)
  const forward = useAppStore((state) => state.forward)
  const navigate = useAppStore((state) => state.navigate)
  const theme = useAppStore((state) => state.theme)
  const setTheme = useAppStore((state) => state.setTheme)
  const [keyword, setKeyword] = useState('')
  const [maximized, setMaximized] = useState(false)
  const [sourceOpen, setSourceOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const sourceRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!sourceOpen) return undefined
    const onDown = (event: MouseEvent): void => {
      if (sourceRef.current && !sourceRef.current.contains(event.target as Node)) setSourceOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setSourceOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [sourceOpen])

  const route = navStack[navIndex]
  const searchKeyword = route.page === 'search' ? route.keyword || '' : ''

  useEffect(() => {
    setKeyword(searchKeyword)
  }, [searchKeyword])

  useEffect(() => {
    if (typeof window.bdMusic?.isMaximized === 'function') {
      void window.bdMusic.isMaximized().then(setMaximized)
    }
    if (typeof window.bdMusic?.onMaximized === 'function') {
      return window.bdMusic.onMaximized(setMaximized)
    }
    return undefined
  }, [])

  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        inputRef.current?.focus()
        inputRef.current?.select()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  const submit = (): void => {
    const value = keyword.trim()
    if (!value) {
      inputRef.current?.focus()
      return
    }
    // 分享码（直接输入或整段聊天记录粘贴）不走搜索，直接播放对应歌曲
    if (tryPlayShareCode(value)) {
      setKeyword('')
      return
    }
    navigate({ page: 'search', keyword: value })
  }

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          className="nav-arrow"
          disabled={navIndex <= 0}
          onClick={back}
          aria-label="后退"
        >
          <ChevronLeft size={19} />
        </button>
        <button
          className="nav-arrow"
          disabled={navIndex >= navStack.length - 1}
          onClick={forward}
          aria-label="前进"
        >
          <ChevronRight size={19} />
        </button>
        <div className="searchbox" onClick={() => inputRef.current?.focus()}>
          <Search size={16} className="searchbox-icon" />
          <input
            ref={inputRef}
            value={keyword}
            placeholder="搜索歌曲、歌手、专辑，或粘贴分享码"
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submit()
            }}
          />
          <kbd>Ctrl F</kbd>
        </div>
      </div>

      <div className="topbar-right">
        <div className="theme-switch" role="group" aria-label="界面主题">
          <button
            className={cn('theme-option', theme === 'dark' && 'is-active')}
            onClick={() => setTheme('dark')}
            title="QQ 音乐风格 · 深色主题"
            aria-pressed={theme === 'dark'}
          >
            <Moon size={13} />
            <span>深色</span>
          </button>
          <button
            className={cn('theme-option', theme === 'light' && 'is-active')}
            onClick={() => setTheme('light')}
            title="晨雾蓝 · 浅色主题"
            aria-pressed={theme === 'light'}
          >
            <Sun size={13} />
            <span>浅色</span>
          </button>
          <button
            className={cn('theme-option', theme === 'skeuo' && 'is-active')}
            onClick={() => setTheme('skeuo')}
            title="BD Music 浅色 · 拟物主题"
            aria-pressed={theme === 'skeuo'}
          >
            <Gem size={13} />
            <span>拟物</span>
          </button>
        </div>
        <div className="source-anchor" ref={sourceRef}>
          <button
            className={cn('source-chip source-chip-btn', sourceOpen && 'is-open')}
            onClick={() => setSourceOpen((value) => !value)}
            aria-expanded={sourceOpen}
            title="查看当前音源与各源可用状态"
          >
            <span className="dot" />
            多源音源
          </button>
          {sourceOpen && <SourcePanel onClose={() => setSourceOpen(false)} />}
        </div>
        <div className="win-controls">
          <button className="win-btn" aria-label="最小化" onClick={() => void window.bdMusic.minimize()}>
            <Minus size={15} />
          </button>
          <button
            className="win-btn"
            aria-label={maximized ? '还原' : '最大化'}
            onClick={() => void window.bdMusic.toggleMaximize()}
          >
            <Square size={12} />
          </button>
          <button className="win-btn close" aria-label="关闭" onClick={() => void window.bdMusic.closeWindow()}>
            <X size={15} />
          </button>
        </div>
      </div>
    </header>
  )
}
