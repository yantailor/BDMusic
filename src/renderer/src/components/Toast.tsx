import { Info } from 'lucide-react'
import { useAppStore } from '../store'

export default function Toast() {
  const toast = useAppStore((state) => state.toast)
  if (!toast) return null
  return (
    <div className="toast" key={toast.id} role="status">
      <Info size={16} />
      <span>{toast.text}</span>
    </div>
  )
}
