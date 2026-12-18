import { ArrowLeft, ArrowRight, ExternalLink, Home, Loader2, Maximize2, RefreshCw, Send, ShieldAlert, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useAppStore } from '../store'
import { cn } from '../utils'

export interface WebviewPlatform {
  key: 'bilibili' | 'douyin' | 'youtube'
  label: string
  home: string
  accent: string          // 主题强调色 (hex)
  bookmarks: Array<{ label: string; url: string }>
  networkHint: string     // 加载失败时的补充说明
  notice?: string         // 页面顶部可关闭的提示（如站点强制登录）
  partition: string       // Electron 独立 session partition，保持各自登录态
}

export const BILI_CONFIG: WebviewPlatform = {
  key: 'bilibili',
  label: 'B 站',
  home: 'https://www.bilibili.com',
  accent: '#00A1D6',
  bookmarks: [
    { label: '首页', url: 'https://www.bilibili.com' },
    { label: '热门', url: 'https://www.bilibili.com/v/popular/rank/all' },
    { label: '动画', url: 'https://www.bilibili.com/v/douga/' },
    { label: '番剧', url: 'https://www.bilibili.com/v/bangumi/' },
    { label: '音乐', url: 'https://www.bilibili.com/v/music/' },
    { label: '舞蹈', url: 'https://www.bilibili.com/v/dance/' },
    { label: '游戏', url: 'https://www.bilibili.com/v/game/' },
    { label: '知识', url: 'https://www.bilibili.com/v/knowledge/' },
    { label: '科技', url: 'https://www.bilibili.com/v/tech/' },
    { label: '电影', url: 'https://www.bilibili.com/v/cinephile/' }
  ],
  networkHint: '请检查网络连接后重试。登录后才能观看的内容（番剧 / 大会员）会在本机保存登录态。',
  partition: 'persist:bilibili'
}

export const DOUYIN_CONFIG: WebviewPlatform = {
  key: 'douyin',
  label: '抖音',
  home: 'https://www.douyin.com',
  accent: '#FE2C55',
  bookmarks: [
    { label: '推荐', url: 'https://www.douyin.com' },
    { label: '热点', url: 'https://www.douyin.com/hot' },
    { label: '关注', url: 'https://www.douyin.com/follow' },
    { label: '直播', url: 'https://live.douyin.com' },
    { label: '放映厅', url: 'https://www.douyin.com/film' }
  ],
  networkHint:
    '抖音网页版多数内容需要先扫码登录，登录态会保存在本机；若页面提示需验证或内容不可用，可在浏览器中打开。',
  notice:
    '抖音网页版未登录时会弹出扫码登录，登录前只能浏览列表与分类，点播 / 直播要登录后才能播放。登录态存在本机；若一直不可用，可直接在浏览器中打开。',
  partition: 'persist:douyin'
}

export const YOUTUBE_CONFIG: WebviewPlatform = {
  key: 'youtube',
  label: 'YouTube',
  home: 'https://www.youtube.com',
  accent: '#FF0000',
  bookmarks: [
    { label: '首页', url: 'https://www.youtube.com' },
    { label: '趋势', url: 'https://www.youtube.com/feed/trending' },
    { label: '音乐', url: 'https://music.youtube.com' },
    { label: '游戏', url: 'https://www.youtube.com/gaming' },
    { label: '直播', url: 'https://www.youtube.com/live' },
    { label: '电影', url: 'https://www.youtube.com/feed/storefront' },
    { label: '体育', url: 'https://www.youtube.com/feed/sports' },
    { label: '学习', url: 'https://www.youtube.com/feed/education' },
    { label: '订阅', url: 'https://www.youtube.com/feed/subscriptions' },
    { label: '历史', url: 'https://www.youtube.com/feed/history' }
  ],
  networkHint: 'YouTube 在中国大陆通常需要代理，请确认系统代理或 VPN 已开启后重试。',
  partition: 'persist:youtube'
}

interface LoadFail {
  code: number
  description: string
}

// Chromium 网络错误码 -> 中文说明
const FAIL_REASONS: Record<number, string> = {
  [-1]: '内置浏览器未启用，无法在应用内显示该站点',
  [-2]: '加载被中断',
  [-20]: '站点响应被拦截',
  [-27]: '站点拒绝了内嵌访问（X-Frame-Options / CSP），只能改用浏览器打开',
  [-101]: '连接被重置，可能是网络环境限制',
  [-102]: '连接被拒绝',
  [-105]: '域名解析失败，请检查网络或代理设置',
  [-106]: '网络已断开，请检查网络连接',
  [-118]: '连接超时，站点在当前网络下不可达',
  [-202]: '站点证书校验失败'
}

const IGNORED_ERROR = -3 // ERR_ABORTED：导航被新的跳转打断，不算失败

// React 会把未知标签（不含 “-” 的 <webview> 不算自定义元素）上的布尔属性直接丢掉，
// 必须用字符串，allowpopups 才会真正落到 DOM，站内 target=_blank 链接才能进到主进程的窗口处理
const ALLOW_POPUPS_ATTR = { allowpopups: 'true' } as unknown as { allowpopups: boolean }

interface WebviewPageProps {
  config: WebviewPlatform
}

export function WebviewPage({ config }: WebviewPageProps) {
  const webviewRef = useRef<WebviewRuntime | null>(null)
  const detachRef = useRef<(() => void) | null>(null)
  // src 只在（重新）挂载 webview 时使用，避免导航事件把 src 改回去造成循环刷新
  const [mount, setMount] = useState<{ src: string; key: string }>({ src: config.home, key: config.key })
  const [url, setUrl] = useState(config.home)
  const [inputValue, setInputValue] = useState(config.home)
  const [loading, setLoading] = useState(true)
  const [canBack, setCanBack] = useState(false)
  const [canForward, setCanForward] = useState(false)
  const [fail, setFail] = useState<LoadFail | null>(null)
  // 提示条是否折叠（按站点记住，避免每次进来都挡视线）
  const noticeKey = `bd-music:notice-dismissed:${config.key}`
  const [noticeOpen, setNoticeOpen] = useState(() => {
    try {
      return localStorage.getItem(noticeKey) !== '1'
    } catch {
      return true
    }
  })
  const navigate = useAppStore((state) => state.navigate)

  const dismissNotice = (): void => {
    setNoticeOpen(false)
    try {
      localStorage.setItem(noticeKey, '1')
    } catch {
      /* noop */
    }
  }

  // 切换平台时整体重置并按新分区重新挂载（首次挂载已经是新状态，跳过以免重复加载一次）
  const mountedOnce = useRef(false)
  useEffect(() => {
    if (!mountedOnce.current) {
      mountedOnce.current = true
      return
    }
    setMount({ src: config.home, key: `${config.key}-${Date.now()}` })
    setUrl(config.home)
    setInputValue(config.home)
    setLoading(true)
    setCanBack(false)
    setCanForward(false)
    setFail(null)
  }, [config.key])

  // webview 未启用（webviewTag 关闭）时给出兜底提示，而不是留一块白
  useEffect(() => {
    const timer = setTimeout(() => {
      const wv = webviewRef.current
      if (!fail && (!wv || typeof wv.loadURL !== 'function')) {
        setFail({ code: -1, description: 'webview unavailable' })
      }
    }, 2500)
    return () => clearTimeout(timer)
  }, [fail, mount.key])

  const detach = (): void => {
    detachRef.current?.()
    detachRef.current = null
  }

  const attach = (element: HTMLElement | null): void => {
    detach()
    const node = element as unknown as WebviewRuntime | null
    webviewRef.current = node
    if (!node) return

    const syncNav = (): void => {
      try {
        setCanBack(node.canGoBack())
        setCanForward(node.canGoForward())
      } catch {
        setCanBack(false)
        setCanForward(false)
      }
    }

    const onStart = (): void => {
      setLoading(true)
      setFail(null)
    }
    const onDomReady = (): void => {
      setLoading(false)
      syncNav()
    }
    const onNavigate = (event: { url?: string }): void => {
      const next = event.url || ''
      if (next) {
        setUrl(next)
        setInputValue(next)
      }
      syncNav()
    }
    const onStop = (): void => {
      setLoading(false)
      syncNav()
    }
    const onFail = (event: {
      errorCode: number
      errorDescription?: string
      isMainFrame?: boolean
    }): void => {
      if (event.isMainFrame === false || event.errorCode === IGNORED_ERROR) return
      setLoading(false)
      setFail({ code: event.errorCode, description: event.errorDescription || '' })
    }

    node.addEventListener('did-start-loading', onStart)
    node.addEventListener('dom-ready', onDomReady)
    node.addEventListener('did-navigate', onNavigate)
    node.addEventListener('did-navigate-in-page', onNavigate)
    node.addEventListener('did-stop-loading', onStop)
    node.addEventListener('did-fail-load', onFail)

    detachRef.current = () => {
      node.removeEventListener('did-start-loading', onStart)
      node.removeEventListener('dom-ready', onDomReady)
      node.removeEventListener('did-navigate', onNavigate)
      node.removeEventListener('did-navigate-in-page', onNavigate)
      node.removeEventListener('did-stop-loading', onStop)
      node.removeEventListener('did-fail-load', onFail)
    }
  }

  useEffect(() => detach, [])

  const remount = (src: string): void => {
    setFail(null)
    setLoading(true)
    setMount({ src, key: `${config.key}-${Date.now()}` })
  }

  const handleGo = (target?: string): void => {
    const raw = (target ?? inputValue).trim()
    if (!raw) return
    const final = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
    setUrl(final)
    setInputValue(final)
    if (fail) {
      remount(final)
      return
    }
    setLoading(true)
    void webviewRef.current?.loadURL(final)
  }

  const reload = (): void => {
    if (fail) {
      remount(url || config.home)
      return
    }
    setLoading(true)
    try {
      webviewRef.current?.reload()
    } catch {
      remount(url || config.home)
    }
  }

  const goHome = (): void => handleGo(config.home)
  const goBack = (): void => {
    try {
      webviewRef.current?.goBack()
    } catch {
      /* noop */
    }
  }
  const goForward = (): void => {
    try {
      webviewRef.current?.goForward()
    } catch {
      /* noop */
    }
  }
  const stopLoading = (): void => {
    try {
      webviewRef.current?.stop()
    } finally {
      setLoading(false)
    }
  }

  const openInBrowser = (): void => {
    const target = url || config.home
    if (typeof window.bdMusic?.openExternal === 'function') {
      void window.bdMusic.openExternal(target)
    } else {
      window.open(target, '_blank')
    }
  }

  const failReason = fail ? FAIL_REASONS[fail.code] : ''
  const accentStyle = { '--bili-accent': config.accent } as React.CSSProperties

  return (
    <div className="page bili-page" style={accentStyle}>
      {/* 顶部导航条 */}
      <div className="bili-toolbar">
        <div className="bili-toolbar-left">
          <button
            className={cn('bili-tb-btn', !canBack && 'disabled')}
            onClick={goBack}
            title="后退"
            disabled={!canBack}
          >
            <ArrowLeft size={16} />
          </button>
          <button
            className={cn('bili-tb-btn', !canForward && 'disabled')}
            onClick={goForward}
            title="前进"
            disabled={!canForward}
          >
            <ArrowRight size={16} />
          </button>
          {loading ? (
            <button className="bili-tb-btn" onClick={stopLoading} title="停止">
              <X size={15} />
            </button>
          ) : (
            <button className="bili-tb-btn" onClick={reload} title="刷新">
              <RefreshCw size={15} />
            </button>
          )}
          <button className="bili-tb-btn" onClick={goHome} title={`${config.label}首页`}>
            <Home size={15} />
          </button>
        </div>

        <div className="bili-address-wrap">
          <div className="bili-address-prefix">
            {loading ? (
              <Loader2 size={13} className="spin" />
            ) : (
              <div className="bili-lock" style={{ background: config.accent }} />
            )}
          </div>
          <input
            className="bili-address"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleGo()
            }}
            placeholder={`输入 ${config.label} 地址，回车跳转`}
            spellCheck={false}
            type="text"
          />
          <button
            className="bili-address-go"
            onClick={() => handleGo()}
            title="前往"
            style={{ background: config.accent }}
          >
            <Send size={14} />
          </button>
        </div>

        <div className="bili-toolbar-right">
          <button className="bili-tb-btn" onClick={openInBrowser} title="在浏览器打开">
            <ExternalLink size={15} />
          </button>
          <button className="bili-tb-btn" onClick={() => navigate({ page: 'home' })} title="回到首页">
            <Maximize2 size={14} />
          </button>
        </div>
      </div>

      {/* 书签条 */}
      <div className="bili-bookmarks">
        {config.bookmarks.map((b) => (
          <button
            key={b.url}
            className={cn('bili-bookmark', url === b.url && 'is-active')}
            onClick={() => handleGo(b.url)}
          >
            {b.label}
          </button>
        ))}
      </div>

      {/* 站点限制提示（如抖音强制登录），可直接在本机登录或改用浏览器 */}
      {config.notice && noticeOpen && !fail && (
        <div className="bili-notice">
          <span className="bili-notice-dot" style={{ background: config.accent }} />
          <p>{config.notice}</p>
          <button className="bili-notice-action" onClick={openInBrowser}>
            <ExternalLink size={13} />
            在浏览器中打开
          </button>
          <button className="bili-notice-close" onClick={dismissNotice} title="不再提示">
            <X size={13} />
          </button>
        </div>
      )}

      {/* 内嵌网页主体 */}
      <div className="bili-webview-wrap">
        {fail ? (
          <div className="bili-fallback">
            <div className="bili-fallback-card">
              <span className="bili-fallback-icon" style={{ color: config.accent }}>
                <ShieldAlert size={30} />
              </span>
              <h2>{config.label} 暂时无法在应用内显示</h2>
              <p className="bili-fallback-reason">
                {failReason || '页面加载失败'}
                {fail.code !== -1 && <em>（错误码 {fail.code}{fail.description ? ` · ${fail.description}` : ''}）</em>}
              </p>
              <p className="bili-fallback-hint">{config.networkHint}</p>
              <div className="bili-fallback-actions">
                <button className="bili-fallback-btn primary" style={{ background: config.accent }} onClick={reload}>
                  <RefreshCw size={14} />
                  重试
                </button>
                <button className="bili-fallback-btn" onClick={openInBrowser}>
                  <ExternalLink size={14} />
                  在浏览器中打开
                </button>
              </div>
              <code className="bili-fallback-url">{url || config.home}</code>
            </div>
          </div>
        ) : (
          // eslint-disable-next-line react/no-unknown-property
          <webview
            key={mount.key}
            ref={attach}
            src={mount.src}
            className="bili-webview"
            partition={config.partition}
            {...ALLOW_POPUPS_ATTR}
            allowFullScreen={true}
            webpreferences="nodeIntegration=no,contextIsolation=yes,webSecurity=yes,backgroundThrottling=no"
          />
        )}
        {loading && !fail && <div className="bili-loading-bar" style={{ color: config.accent }} />}
      </div>
    </div>
  )
}

export default function BilibiliPage() {
  return <WebviewPage config={BILI_CONFIG} />
}
