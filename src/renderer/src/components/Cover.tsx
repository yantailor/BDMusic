import { Music2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { cn, fallbackGradient } from '../utils'

interface CoverProps {
  src?: string
  alt: string
  seed?: string
  className?: string
  iconSize?: number
}

export default function Cover({ src, alt, seed, className, iconSize = 22 }: CoverProps) {
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
  }, [src])

  const showImage = Boolean(src) && !failed

  return (
    <div
      className={cn('cover', className)}
      style={showImage ? undefined : { background: fallbackGradient(seed || alt) }}
    >
      {showImage ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <Music2 size={iconSize} className="cover-glyph" strokeWidth={1.5} />
      )}
    </div>
  )
}
