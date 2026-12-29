import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ManagerApp } from './ManagerApp'
import './style.css'

// /manager and /dashboard open the manager page; every other path opens the check-in page.
const path = window.location.pathname.replace(/\/+$/, '')

createRoot(document.getElementById('root')!).render(
  path.endsWith('/manager') || path.endsWith('/dashboard') ? <ManagerApp /> : <App />,
)
