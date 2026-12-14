import { useState } from 'react'
import { APP_NAME } from '@/lib/app-config'
import { normalizeServerUrl, setServerUrl } from '@/lib/server-url'

// First-run screen of the Android app: ask where the server lives.
export function ServerSetup() {
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    const url = normalizeServerUrl(value)
    if (!url) { setError('عنوان غير صالح / Invalid address'); return }
    setBusy(true); setError(null)
    try {
      const res = await fetch(`${url}/api/health`, { method: 'GET' }).catch(() => null)
      if (!res) throw new Error('unreachable')
      setServerUrl(url)
      window.location.reload()
    } catch {
      setError('تعذّر الوصول للسيرفر / Cannot reach the server')
      setBusy(false)
    }
  }

  return (
    <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <form onSubmit={save} style={{ width: '100%', maxWidth: 420, display: 'grid', gap: 12 }}>
        <h1 style={{ fontSize: 22, fontWeight: 600 }}>{APP_NAME}</h1>
        <p style={{ opacity: 0.75, fontSize: 14 }}>
          اكتب عنوان السيرفر الخاص بك / Enter your server address
        </p>
        <input
          dir="ltr"
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          placeholder="https://my-server.example.com"
          value={value}
          onChange={e => setValue(e.target.value)}
          style={{ padding: 12, borderRadius: 8, border: '1px solid currentColor', background: 'transparent', color: 'inherit' }}
        />
        {error && <p role="alert" style={{ color: '#e5484d', fontSize: 14 }}>{error}</p>}
        <button type="submit" disabled={busy} style={{ padding: 12, borderRadius: 8, fontWeight: 600 }}>
          {busy ? '…' : 'اتصال / Connect'}
        </button>
      </form>
    </main>
  )
}
