import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { ServerSetup } from './components/server-setup'
import { getServerUrl, isNativeApp } from './lib/server-url'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isNativeApp() && !getServerUrl() ? <ServerSetup /> : <App />}
  </StrictMode>,
)
