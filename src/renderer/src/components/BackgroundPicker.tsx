import { Check, ImagePlus } from 'lucide-react'
import { useState } from 'react'
import { BACKGROUNDS, BackgroundThumb, PHOTO_BACKGROUNDS, PHOTO_POSITIONS } from '../backgrounds'
import { useAppStore } from '../store'
import { cn } from '../utils'

export default function BackgroundPicker() {
  const background = useAppStore((state) => state.background)
  const setBackground = useAppStore((state) => state.setBackground)
  const customBackground = useAppStore((state) => state.customBackground)
  const setCustomBackground = useAppStore((state) => state.setCustomBackground)
  const photoPosition = useAppStore((state) => state.photoPosition)
  const setPhotoPosition = useAppStore((state) => state.setPhotoPosition)
  const showToast = useAppStore((state) => state.showToast)
  const [busy, setBusy] = useState(false)

  const choose = (id: (typeof BACKGROUNDS)[number]['id'], name: string): void => {
    if (id === background) return
    setBackground(id)
    showToast(id === 'none' ? '已关闭背景，只保留主题渐变' : `背景已切换为「${name}」`)
  }

  const chooseCustom = async (): Promise<void> => {
    if (busy) return
    if (typeof window.bdMusic?.chooseCustomBackground !== 'function') {
      showToast('当前版本暂不支持自定义背景')
      return
    }
    setBusy(true)
    try {
      const dataUrl = await window.bdMusic.chooseCustomBackground()
      if (!dataUrl) return
      setCustomBackground(dataUrl)
      setBackground('custom')
      showToast('自定义背景已应用')
    } catch {
      showToast('背景图片读取失败')
    } finally {
      setBusy(false)
    }
  }

  const customActive = background === 'custom'

  return (
    <div className="bg-picker">
      <div className="bg-grid">
      {BACKGROUNDS.map((item) => {
        const active = background === item.id
        return (
          <button
            key={item.id}
            className={cn('bg-option', active && 'is-active')}
            aria-pressed={active}
            onClick={() => choose(item.id, item.name)}
          >
            <span className={cn('bg-thumb', item.kind === 'none' && 'bg-thumb-none')}>
              {item.kind === 'svg' && (
                <>
                  <span className="bg-thumb-art">
                    <BackgroundThumb id={item.id} />
                  </span>
                  <span className="bg-thumb-scrim" />
                </>
              )}
              {item.kind === 'photo' && (
                <>
                  <img
                    className="bg-thumb-preset"
                    src={PHOTO_BACKGROUNDS[item.id]?.src}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                  />
                  <span className="bg-thumb-scrim" />
                </>
              )}
            </span>
            <span className="bg-option-name">
              {item.name}
              {active && (
                <span className="bg-option-check">
                  <Check size={13} />
                </span>
              )}
            </span>
            <span className="bg-option-hint">{item.hint}</span>
          </button>
        )
      })}

      <button
        className={cn('bg-option', customActive && 'is-active')}
        aria-pressed={customActive}
        title="从本地选择一张图片作为背景"
        onClick={() => void chooseCustom()}
      >
        {customBackground ? (
          <span className="bg-thumb">
            <span className="bg-thumb-photo" style={{ backgroundImage: `url("${customBackground}")` }} />
            <span className="bg-thumb-scrim" />
          </span>
        ) : (
          <span className="bg-thumb bg-thumb-empty">
            <ImagePlus size={18} />
            <span>选择图片</span>
          </span>
        )}
        <span className="bg-option-name">
          自定义图片
          {customActive && (
            <span className="bg-option-check">
              <Check size={13} />
            </span>
          )}
        </span>
        <span className="bg-option-hint">
          {busy ? '正在读取图片…' : customBackground ? '点击更换 · 自动模糊与压暗' : 'JPG / PNG / WebP'}
        </span>
      </button>
      </div>

      <div className="bg-position-row">
        <span className="bg-position-label">原图摆放</span>
        <div className="bg-position-pills">
          {PHOTO_POSITIONS.map((item) => (
            <button
              key={item.id}
              className={cn('bg-position-pill', photoPosition === item.id && 'is-active')}
              aria-pressed={photoPosition === item.id}
              onClick={() => setPhotoPosition(item.id)}
            >
              {item.name}
            </button>
          ))}
        </div>
        <span className="bg-position-tip">仅影响「原图·」预设，即时生效</span>
      </div>
    </div>
  )
}
