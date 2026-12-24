import type { BDMusicApi } from '../../preload'
import type { DetailedHTMLProps, HTMLAttributes } from 'react'

declare global {
  interface Window {
    bdMusic: BDMusicApi
  }

  // Electron 渲染层 <webview> 元素运行时 API（通过 ref 访问）
  interface WebviewRuntime {
    src: string
    goBack(): void
    goForward(): void
    reload(): void
    stop(): void
    canGoBack(): boolean
    canGoForward(): boolean
    loadURL(url: string): Promise<void>
    getURL(): string
    executeJavaScript(code: string): Promise<unknown>
    /** 常驻页切到后台时整页静音，避免看不见的页面继续出声 */
    setAudioMuted?(muted: boolean): void
    /** 隐藏时放宽节流，减少三站同时驻留时的 CPU 占用 */
    setBackgroundThrottling?(allowed: boolean): void
    getWebContentsId(): number
    addEventListener(
      type:
        | 'did-navigate'
        | 'did-navigate-in-page'
        | 'did-start-loading'
        | 'did-stop-loading'
        | 'did-fail-load'
        | 'dom-ready'
        | 'ipc-message'
        | 'page-title-updated',
      listener: (e: any) => void,
      options?: boolean | AddEventListenerOptions
    ): void
    removeEventListener(
      type: string,
      listener: (e: any) => void,
      options?: boolean | EventListenerOptions
    ): void
  }

  // React JSX 里 <webview> 标签的类型
  namespace JSX {
    interface IntrinsicElements {
      webview: DetailedHTMLProps<
        HTMLAttributes<HTMLElement> & {
          ref?: React.Ref<WebviewRuntime>
          src?: string
          allowpopups?: boolean
          allowfullscreen?: boolean
          webpreferences?: string
          partition?: string
          preload?: string
        },
        HTMLElement
      >
    }
  }
}

export {}
