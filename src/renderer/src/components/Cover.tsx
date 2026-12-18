import { Music2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { cn, coverCacheUrl, fallbackGradient } from '../utils'

interface CoverProps {
  src?: string
  alt: string
  seed?: string
  className?: string
  iconSize?: number
}

export default function Cover({ src, alt, seed, className, iconSize = 22 }: CoverProps) {
  const [failed, setFailed] = useState(false)
  const [remoteOnly, setRemoteOnly] = useState(false)

  useEffect(() => {
    setFailed(false)
    setRemoteOnly(false)
  }, [src])

  // 优先走主进程的磁盘缓存（bdmusic://），缓存不可用时回退到远程地址
  const displaySrc = remoteOnly ? src : coverCacheUrl(src)
  const showImage = Boolean(displaySrc) && !failed

  return (
    <div
      className={cn('cover', className)}
      style={showImage ? undefined : { background: fallbackGradient(seed || alt) }}
    >
      {showImage ? (
        <img
          src={displaySrc}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => {
            if (!remoteOnly && src) setRemoteOnly(true)
            else setFailed(true)
          }}
        />
      ) : (
        <Music2 size={iconSize} className="cover-glyph" strokeWidth={1.5} />
      )}
    </div>
  )
}
