import { render } from 'preact'
import { App } from './App'
import './styles/theme.css'
import './styles/app.css'

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })
}

const root = document.getElementById('app')
if (root) {
  render(<App />, root)
}
