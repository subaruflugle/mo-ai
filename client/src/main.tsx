import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import MultiChatApp from './MultiChatApp'
import UpdateGate from './UpdateGate'

createRoot(document.getElementById('root')!).render(
  <StrictMode><UpdateGate><MultiChatApp /></UpdateGate></StrictMode>,
)
