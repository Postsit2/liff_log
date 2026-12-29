import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ManagerApp } from './ManagerApp'
import { DashboardApp } from './DashboardApp'
import './style.css'

// /dashboard opens the admin dashboard; /manager opens the team view; every other path opens the check-in page.
const path = window.location.pathname.replace(/\/+$/, '')

createRoot(document.getElementById('root')!).render(
  path.endsWith('/dashboard') ? <DashboardApp /> : path.endsWith('/manager') ? <ManagerApp /> : <App />,
)
