import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { applyBackground, applyTheme, ensureThemeStyles, readBackground, readTheme } from './store'
import './styles.css'
import './backgrounds.css'

const initialTheme = readTheme()
document.documentElement.dataset.theme = initialTheme
applyBackground(readBackground())
document.documentElement.dataset.platform = window.bdMusic?.platform || 'win32'

const container = document.getElementById('root')
if (container) {
  const root = createRoot(container)
  const render = (): void => {
    applyTheme(initialTheme)
    root.render(
      <StrictMode>
        <App />
      </StrictMode>
    )
  }
  // 当前主题的样式就先解析，避免首屏出现一帧错色
  void ensureThemeStyles(initialTheme).then(render)
}
