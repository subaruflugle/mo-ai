import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { APP_NAME } from './lib/app-config'
import { ApkUpdater, checkForUpdate } from './lib/updater'
import type { UpdateInfo } from './lib/updater'
import logo from './assets/logo.png'
import './multichat.css'

type Phase = 'idle' | 'downloading' | 'ready' | 'error'

/** Blocks the app behind a full-screen update page whenever a newer release exists. */
export default function UpdateGate({ children }: { children: ReactNode }) {
  const [update, setUpdate] = useState<UpdateInfo | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [percent, setPercent] = useState(0)
  const [message, setMessage] = useState('')

  useEffect(() => {
    let alive = true
    void checkForUpdate().then(u => { if (alive) setUpdate(u) })
    return () => { alive = false }
  }, [])

  async function install() {
    try {
      await ApkUpdater.install()
      setMessage('')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'تعذّر بدء التثبيت.')
      setPhase('ready')
    }
  }

  async function start() {
    if (!update) return
    setPhase('downloading'); setPercent(0); setMessage('')
    const sub = await ApkUpdater.addListener('progress', e => setPercent(Math.max(0, e.percent)))
    try {
      await ApkUpdater.download({ url: update.url })
      setPhase('ready')
      await install()
    } catch (error) {
      setPhase('error')
      setMessage(error instanceof Error ? error.message : 'تعذّر تحميل التحديث.')
    } finally {
      void sub.remove()
    }
  }

  if (!update) return <>{children}</>
  return (
    <main className="mc-page mc-update" dir="rtl">
      <img src={logo} alt="" className="mc-update-logo" />
      <h1>تحديث جديد متاح</h1>
      <p className="mc-muted">لازم تحدّث {APP_NAME} إلى الإصدار {update.name} علشان تكمل استخدامه.</p>
      {update.notes && <pre className="mc-update-notes">{update.notes}</pre>}
      {phase === 'downloading' && (
        <div className="mc-progress" role="progressbar" aria-valuenow={percent}><i style={{ width: `${percent}%` }} /><span>{percent}%</span></div>
      )}
      {message && <p className="mc-error">{message}</p>}
      {phase === 'ready'
        ? <button type="button" className="mc-primary" onClick={() => void install()}>تثبيت التحديث</button>
        : <button type="button" className="mc-primary" disabled={phase === 'downloading'} onClick={() => void start()}>
            {phase === 'downloading' ? 'جارٍ التحميل…' : phase === 'error' ? 'إعادة المحاولة' : 'تحديث الآن'}
          </button>}
    </main>
  )
}
