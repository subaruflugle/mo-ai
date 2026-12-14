import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { ServerSetup } from './components/server-setup'
import { getServerUrl, isNativeApp } from './lib/server-url'

const root = createRoot(document.getElementById('root')!)

if (import.meta.env.VITE_CHAT_API_URL) {
  void import('./MultiChatApp').then(({ default: MultiChatApp }) => {
    root.render(<StrictMode><MultiChatApp /></StrictMode>)
  })
} else if (import.meta.env.VITE_SUPABASE_MVP === 'true') {
  void import('./SupabaseMvpApp').then(({ default: SupabaseMvpApp }) => {
    root.render(<StrictMode><SupabaseMvpApp /></StrictMode>)
  })
} else {
  root.render(
    <StrictMode>
      {isNativeApp() && !getServerUrl() ? <ServerSetup /> : <App />}
    </StrictMode>,
  )
}
