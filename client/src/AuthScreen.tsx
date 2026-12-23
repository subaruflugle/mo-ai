import { useState } from 'react'
import type { FormEvent } from 'react'
import logo from './assets/logo.png'
import { APP_NAME } from './lib/app-config'
import { STRINGS } from './chat/i18n'
import type { Lang } from './chat/i18n'
import { setToken, storeAccount } from './lib/auth'
import type { Account } from './lib/auth'

const API_URL = ((import.meta.env.VITE_CHAT_API_URL as string | undefined) ?? '').replace(/\/+$/, '')

type Mode = 'login' | 'signup'

/** Sign in or create an account. The session token is kept on the device. */
export default function AuthScreen({ lang, onSignedIn }: { lang: Lang; onSignedIn: (account: Account) => void }) {
  const t = STRINGS[lang]
  const [mode, setMode] = useState<Mode>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const name = username.trim()
    if (!name || !password) { setError(t.authEmpty); return }
    setBusy(true)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/auth/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: name, password }),
      })
      const data = await res.json().catch(() => ({})) as { token?: string; user?: Account; error?: string; code?: string }
      if (!res.ok || !data.token || !data.user) {
        setError(authError(data.code, data.error, t))
        return
      }
      setToken(data.token)
      storeAccount(data.user)
      onSignedIn(data.user)
    } catch {
      setError(t.authOffline)
    } finally {
      setBusy(false)
    }
  }

  function authError(code: string | undefined, fallback: string | undefined, s: typeof t): string {
    if (code === 'credentials') return s.authBadCredentials
    if (code === 'username') return fallback || s.authBadUsername
    if (code === 'password') return fallback || s.authShortPassword
    if (code === 'rate') return s.authTooMany
    if (code === 'empty') return s.authEmpty
    return fallback || s.authFailed
  }

  return (
    <section className="mc-auth">
      <span className="mc-logo-glow"><img src={logo} alt="" className="mc-empty-logo" /></span>
      <h2>{APP_NAME}</h2>
      <p className="mc-muted">{mode === 'login' ? t.authLoginHint : t.authSignupHint}</p>
      <form className="mc-auth-form" onSubmit={submit}>
        <label>
          <span>{t.authUsername}</span>
          <input
            type="text" inputMode="text" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            value={username} maxLength={20} onChange={e => setUsername(e.target.value)}
            placeholder={t.authUsernameHint} dir="ltr" />
        </label>
        <label>
          <span>{t.authPassword}</span>
          <input
            type="password" value={password} maxLength={64} onChange={e => setPassword(e.target.value)}
            placeholder="••••••" dir="ltr" />
        </label>
        {error && <div className="mc-notice" role="alert">{error}</div>}
        <button type="submit" className="mc-btn primary wide" disabled={busy}>
          {busy ? t.authWorking : mode === 'login' ? t.authLogin : t.authSignup}
        </button>
      </form>
      <button type="button" className="mc-link" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError('') }}>
        {mode === 'login' ? t.authToSignup : t.authToLogin}
      </button>
    </section>
  )
}
