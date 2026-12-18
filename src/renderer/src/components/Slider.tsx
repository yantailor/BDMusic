import { useRef, useState } from 'react'
import { cn } from '../utils'

interface SliderProps {
  value: number
  max: number
  onCommit?: (value: number) => void
  onInput?: (value: number) => void
  className?: string
  ariaLabel?: string
}

export default function Slider({ value, max, onCommit, onInput, className, ariaLabel }: SliderProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  const [dragValue, setDragValue] = useState<number | null>(null)
  const shown = dragValue ?? value
  const percent = max > 0 ? Math.min(100, Math.max(0, (shown / max) * 100)) : 0

  const positionToValue = (clientX: number): number => {
    const rect = ref.current?.getBoundingClientRect()
    if (!rect || rect.width === 0) return 0
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    return ratio * max
  }

  return (
    <div
      ref={ref}
      className={cn('slider', dragging && 'is-dragging', className)}
      role="slider"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(shown)}
      tabIndex={-1}
      onPointerDown={(event) => {
        event.preventDefault()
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
