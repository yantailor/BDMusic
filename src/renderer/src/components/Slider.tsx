import { useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { cn } from '../utils'

interface SliderProps {
  value: number
  max: number
  /** 默认 0；字号这类有下限的量程用 min 抬高起点 */
  min?: number
  onCommit?: (value: number) => void
  onInput?: (value: number) => void
  className?: string
  ariaLabel?: string
}

export default function Slider({ value, max, min = 0, onCommit, onInput, className, ariaLabel }: SliderProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  const [dragValue, setDragValue] = useState<number | null>(null)
  const shown = dragValue ?? value
  const span = Math.max(0, max - min)
  const percent = span > 0 ? Math.min(100, Math.max(0, ((shown - min) / span) * 100)) : 0

  const positionToValue = (clientX: number): number => {
    const rect = ref.current?.getBoundingClientRect()
    if (!rect || rect.width === 0) return min
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    return min + ratio * span
  }

  // 键盘步长取满量程的 1%，音量是 1%、进度是整首歌的 1%
  const step = span > 0 ? Math.max(span / 100, 0.01) : 0.01

  const commitValue = (next: number): void => {
    const value = Math.min(max, Math.max(min, next))
    onInput?.(value)
    onCommit?.(value)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    let next: number
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        next = shown + step
        break
      case 'ArrowLeft':
      case 'ArrowDown':
        next = shown - step
        break
      case 'PageUp':
        next = shown + step * 10
        break
      case 'PageDown':
        next = shown - step * 10
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = max
        break
      default:
        return
    }
    event.preventDefault()
    setDragValue(null)
    commitValue(next)
  }

  return (
    <div
      ref={ref}
      className={cn('slider', dragging && 'is-dragging', className)}
      role="slider"
      aria-label={ariaLabel}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(shown)}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        event.preventDefault()
        // 点击后把焦点留在滑块上，方便接着用方向键微调
        ref.current?.focus({ preventScroll: true })
        event.currentTarget.setPointerCapture(event.pointerId)
        const next = positionToValue(event.clientX)
        setDragging(true)
        setDragValue(next)
        onInput?.(next)
      }}
      onPointerMove={(event) => {
        if (!dragging) return
        const next = positionToValue(event.clientX)
        setDragValue(next)
        onInput?.(next)
      }}
      onPointerUp={(event) => {
        if (!dragging) return
        const next = positionToValue(event.clientX)
        setDragging(false)
        setDragValue(null)
        onCommit?.(next)
      }}
      onPointerCancel={() => {
        setDragging(false)
        setDragValue(null)
      }}
    >
      <div className="slider-track">
        <div className="slider-fill" style={{ width: `${percent}%` }} />
        <div className="slider-thumb" style={{ left: `${percent}%` }} />
      </div>
    </div>
  )
}
