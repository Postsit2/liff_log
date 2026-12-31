import { createRoot } from 'react-dom/client'
import './style.css'

if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((registration) => {
      registration.update().catch(() => {})
    }).catch(() => {})
  })
  let refreshing = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !refreshing) {
      refreshing = true
      window.location.reload()
    }
  })
}

// /dashboard opens the admin dashboard; /manager opens the team view; /qr shows
// the rotating QR for another device; every other path opens the check-in page.
const path = window.location.pathname.replace(/\/+$/, '')

const root = createRoot(document.getElementById('root')!)

async function render() {
  if (path.endsWith('/dashboard')) {
    const { DashboardApp } = await import('./DashboardApp')
    root.render(<DashboardApp />)
  } else if (path.endsWith('/manager')) {
    const { ManagerApp } = await import('./ManagerApp')
    root.render(<ManagerApp />)
  } else if (path.endsWith('/qr')) {
    const { QrDisplayApp } = await import('./QrDisplayApp')
    root.render(<QrDisplayApp />)
  } else if (path.endsWith('/summary')) {
    const { SummaryApp } = await import('./SummaryApp')
    root.render(<SummaryApp />)
  } else {
    const { App } = await import('./App')
    root.render(<App />)
  }
}

void render()