import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Conversation } from './types'
import type { Strings } from './i18n'

export function Modal({ title, onClose, children, label }: { title: string; onClose: () => void; children: ReactNode; label: string }) {
  return (
    <>
      <div className="mc-backdrop" onClick={onClose} />
      <div className="mc-modal" role="dialog" aria-label={title}>
        <div className="mc-modal-head"><h2>{title}</h2><button type="button" className="mc-icon" aria-label={label} onClick={onClose}>✕</button></div>
        {children}
      </div>
    </>
  )
}

export function TextDialog({ title, placeholder, initial, action, t, onSubmit, onClose }: {
  title: string; placeholder: string; initial: string; action: string; t: Strings
  onSubmit: (value: string) => void; onClose: () => void
}) {
  const [value, setValue] = useState(initial)
  const ok = value.trim().length > 0
  return (
    <Modal title={title} onClose={onClose} label={t.close}>
      <form onSubmit={e => { e.preventDefault(); if (ok) onSubmit(value.trim()) }}>
        <input className="mc-field" autoFocus value={value} maxLength={80} placeholder={placeholder} onChange={e => setValue(e.target.value)} />
        <div className="mc-modal-actions">
          <button type="button" className="mc-btn" onClick={onClose}>{t.cancel}</button>
          <button type="submit" className="mc-btn primary" disabled={!ok}>{action}</button>
        </div>
      </form>
    </Modal>
  )
}

export function ConfirmDialog({ title, body, action, t, onConfirm, onClose }: {
  title: string; body: string; action: string; t: Strings; onConfirm: () => void; onClose: () => void
}) {
  return (
    <Modal title={title} onClose={onClose} label={t.close}>
      <p className="mc-muted">{body}</p>
      <div className="mc-modal-actions">
        <button type="button" className="mc-btn" onClick={onClose}>{t.cancel}</button>
        <button type="button" className="mc-btn danger" onClick={onConfirm}>{action}</button>
      </div>
    </Modal>
  )
}

/** A chat row: tap opens, long-press (or right-click / the ⋯ button) opens the context menu. */
export function ConvRow({ conv, active, t, onOpen, onMenu }: {
  conv: Conversation; active: boolean; t: Strings
  onOpen: () => void; onMenu: (x: number, y: number) => void
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const fired = useRef(false)
  const origin = useRef({ x: 0, y: 0 })
  const clear = () => { clearTimeout(timer.current); timer.current = undefined }
  return (
    <li className={`mc-conv${active ? ' active' : ''}`}>
      <button
        type="button"
        className="mc-conv-title"
        onPointerDown={e => {
          fired.current = false
          origin.current = { x: e.clientX, y: e.clientY }
          clear()
          timer.current = setTimeout(() => { fired.current = true; onMenu(origin.current.x, origin.current.y) }, 450)
        }}
        onPointerMove={e => { if (Math.hypot(e.clientX - origin.current.x, e.clientY - origin.current.y) > 10) clear() }}
        onPointerUp={clear}
        onPointerCancel={clear}
        onPointerLeave={clear}
        onContextMenu={e => { e.preventDefault(); clear(); fired.current = true; onMenu(e.clientX, e.clientY) }}
        onClick={() => { if (fired.current) { fired.current = false; return } onOpen() }}
      >
        {conv.pinned && <span className="mc-pin" aria-hidden>📌</span>}
        <span className="mc-conv-text">{conv.title}</span>
      </button>
      <button type="button" className="mc-icon mc-more" aria-label={t.options} onClick={e => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
        onMenu(r.left, r.bottom)
      }}>⋯</button>
    </li>
  )
}
