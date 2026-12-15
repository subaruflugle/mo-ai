import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { APP_NAME } from './lib/app-config'
import { ApkUpdater, checkForUpdate } from './lib/updater'
import type { UpdateInfo } from './lib/updater'
import logo from './assets/logo.png'
import { STRINGS } from './chat/i18n'
import { loadLang, loadTheme } from './chat/store'
import './multichat.css'

type Phase = 'idle' | 'downloading' | 'ready' | 'error'

/** Blocks the app behind a full-screen update page whenever a newer release exists. */
export default function UpdateGate({ children }: { children: ReactNode }) {
  const [update, setUpdate] = useState<UpdateInfo | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [percent, setPercent] = useState(0)
  const [message, setMessage] = useState('')
  const lang = loadLang()
  const t = STRINGS[lang]
  const themePref = loadTheme()
  const theme = themePref === 'system' ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches === false ? 'light' : 'dark') : themePref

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
    <main className="mc-page mc-update" dir={lang === 'ar' ? 'rtl' : 'ltr'} data-theme={theme}>
      <img src={logo} alt="" className="mc-update-logo" />
      <h1>{t.updateTitle}</h1>
      <p className="mc-muted">{t.updateBody(APP_NAME, update.name)}</p>
      {update.notes && <pre className="mc-update-notes">{update.notes}</pre>}
      {phase === 'downloading' && (
        <div className="mc-progress" role="progressbar" aria-valuenow={percent}><i style={{ width: `${percent}%` }} /><span>{percent}%</span></div>
      )}
      {message && <p className="mc-error">{message}</p>}
      {phase === 'ready'
        ? <button type="button" className="mc-primary" onClick={() => void install()}>{t.installUpdate}</button>
        : <button type="button" className="mc-primary" disabled={phase === 'downloading'} onClick={() => void start()}>
            {phase === 'downloading' ? t.updating : phase === 'error' ? t.retry : t.updateNow}
          </button>}
    </main>
  )
}
