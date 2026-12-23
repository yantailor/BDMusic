import { Download } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useAppStore } from '../store'
import type { UpdateInfo } from '../types'
import { Modal } from './Dialogs'

/** 启动后延迟再查更新，避开首屏的封面 / 歌词 / 音频请求 */
const CHECK_DELAY = 5000

/**
 * 「不再提醒」记下的版本号。渲染层 localStorage 本身就落在 userData
 * （绿色版为 exe 同级 data 目录），只压住当前这一个版本：
 * 发布更高版本时版本号对不上，会照常提醒。
 */
const SKIP_KEY = 'bd-update-skip'

function readSkippedVersion(): string {
  try {
    return localStorage.getItem(SKIP_KEY) || ''
  } catch {
    return ''
  }
}

function writeSkippedVersion(version: string): void {
  try {
    localStorage.setItem(SKIP_KEY, version)
  } catch {
    /* 存储不可用时仅本次忽略 */
  }
}

export function UpdateDialog({
  info,
  onClose,
  allowSkip = true
}: {
  info: UpdateInfo
  onClose: () => void
  /** 手动检查时不显示「不再提醒」：那条记录只服务于自动检查 */
  allowSkip?: boolean
}) {
  return (
    <Modal title={`发现新版本 v${info.version}`} onClose={onClose} width={520}>
      <div className="update-dialog">
        <p className="update-summary">
          当前版本 v{info.currentVersion}，可以更新到 v{info.version}
        </p>
        <pre className="update-notes">{info.notes.trim() || '该版本没有附带更新说明。'}</pre>
        {!info.assetMatched && (
          <p className="update-tip">
            没有找到适用于 {info.platformLabel}（{info.arch}）的安装包，点击下方按钮会打开 Release
            页面，请按平台和架构手动选择下载。
          </p>
        )}
        {info.portable && info.assetMatched && (
          <p className="update-tip">绿色版：下载后替换当前的 exe 即可，收藏与缓存目录会跟随新文件继续使用。</p>
        )}
        <div className="update-actions">
          {allowSkip && (
            <button
              className="ghost-btn"
              onClick={() => {
                writeSkippedVersion(info.version)
                onClose()
              }}
            >
              不再提醒
            </button>
          )}
          <button
            className="primary-btn"
            onClick={() => {
              void window.bdMusic.openExternal(info.downloadUrl).catch(() => undefined)
            }}
          >
            <Download size={14} />
            {info.assetMatched ? '下载更新' : '前往下载页'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

/** 启动后静默检查一次更新：没有更新、请求失败（含 404 / 超时）都不打扰用户 */
export default function UpdatePrompt() {
  const hydrated = useAppStore((state) => state.hydrated)
  const [info, setInfo] = useState<UpdateInfo | null>(null)

  useEffect(() => {
    if (!hydrated) return
    if (typeof window.bdMusic?.checkUpdate !== 'function') return
    let cancelled = false
    const timer = setTimeout(() => {
      void window.bdMusic
        .checkUpdate()
        .then((result) => {
          if (cancelled || result.status !== 'update') return
          if (readSkippedVersion() === result.info.version) return
          setInfo(result.info)
        })
        .catch(() => undefined)
    }, CHECK_DELAY)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [hydrated])

  if (!info) return null
  return <UpdateDialog info={info} onClose={() => setInfo(null)} />
}
