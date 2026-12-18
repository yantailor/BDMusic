import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { applyTheme, readTheme } from './store'
import './styles.css'
import './theme-skeuo.css'

applyTheme(readTheme())
document.documentElement.dataset.platform = window.bdMusic?.platform || 'win32'

const container = document.getElementById('root')
if (container) {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
}
