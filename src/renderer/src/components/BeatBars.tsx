import { useEffect, useRef } from 'react'
import { cn } from '../utils'
import { LEVEL_BANDS, subscribeLevels } from '../visualizer'

interface BeatBarsProps {
  /** 是否正在播放：暂停时条子压回静止高度并变暗 */
  playing: boolean
  /** 竖条数量，3~5 根 */
  bars?: number
  className?: string
}

/**
 * 「正在播放」指示条：一排圆角竖条，高度由 visualizer 的频谱电平驱动。
 * 真实音频取不到频谱时 visualizer 会改用柔和的预设节奏，这里不需要区分。
 */
export default function BeatBars({ playing, bars = 4, className }: BeatBarsProps) {
  const containerRef = useRef<HTMLSpanElement | null>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const nodes = Array.from(container.children) as HTMLElement[]
    if (!nodes.length) return
    // 竖条数量与频段数量不一致时按比例取样，保证两端频段都能表现出来
    const pick = nodes.map((_, index) =>
      nodes.length === 1 ? 0 : Math.round((index * (LEVEL_BANDS - 1)) / (nodes.length - 1))
    )
    return subscribeLevels((levels) => {
      for (let index = 0; index < nodes.length; index++) {
        nodes[index].style.transform = `scaleY(${Math.max(0.18, levels[pick[index]]).toFixed(3)})`
      }
    })
  }, [bars])

  return (
    <span ref={containerRef} className={cn('beat-bars', !playing && 'is-idle', className)} aria-hidden>
      {Array.from({ length: bars }, (_, index) => (
        <i key={index} />
      ))}
    </span>
  )
}
