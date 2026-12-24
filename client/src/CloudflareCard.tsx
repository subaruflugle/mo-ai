import { useState } from 'react'
import { authHeaders } from './lib/auth'
import type { Strings } from './chat/i18n'
import type { CfDeploy, CfKv, CfPage, CfStatus, CfWorker } from './chat/types'

const API_URL = ((import.meta.env.VITE_CHAT_API_URL as string | undefined) ?? '').replace(/\/+$/, '')

// A tiny module Worker, so the deploy path can be tried once without writing code on a phone.
const HELLO = "export default {\n  async fetch() {\n    return new Response('شغال من Mo AI', { headers: { 'content-type': 'text/plain; charset=utf-8' } })\n  },\n}\n"

type Pending = { id: string; title: string; detail: string }

/**
 * The Cloudflare connector body, inside the settings sheet. Connecting lives on the row above;
 * this part lists, reads, and queues the two writes, each behind the same approval card.
 */
export default function CloudflareCard({ t, flash, status, onRefresh, onScopeNeeded }: {
  t: Strings
  flash: (m: string) => void
  status: CfStatus | null
  onRefresh: () => Promise<unknown>
  onScopeNeeded: (label: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [workers, setWorkers] = useState<CfWorker[]>([])
  const [pages, setPages] = useState<CfPage[]>([])
  const [kv, setKv] = useState<CfKv[]>([])
  const [picked, setPicked] = useState('')
  const [deploy, setDeploy] = useState<CfDeploy | null>(null)
  const [name, setName] = useState('')
  const [code, setCode] = useState(HELLO)
  const [ns, setNs] = useState('')
  const [key, setKey] = useState('')
  const [value, setValue] = useState('')
  const [siteName, setSiteName] = useState('')
  const [kvValue, setKvValue] = useState('')
  const [pending, setPending] = useState<Pending | null>(null)

  const on = !!status?.connected

  function scopeFrom(data: { needScope?: { label?: string } | null; error?: string }) {
    if (data.needScope && data.needScope.label) { onScopeNeeded(data.needScope.label); return true }
    return false
  }

  async function loadResources() {
    if (busy) return
    setBusy(true)
    try {
      const res = await fetch(`${API_URL}/api/cloudflare/resources`, { headers: authHeaders() })
      const data = await res.json().catch(() => ({})) as {
        workers?: CfWorker[]; pages?: CfPage[]; kv?: CfKv[]; error?: string
        pagesError?: string; kvError?: string; needScope?: { label?: string } | null
        pagesNeedScope?: { label?: string } | null
      }
      if (!res.ok) {
        if (!scopeFrom(data)) flash(data.error || t.cfLoadFailed)
        return
      }
      setWorkers(Array.isArray(data.workers) ? data.workers : [])
      setPages(Array.isArray(data.pages) ? data.pages : [])
      setKv(Array.isArray(data.kv) ? data.kv : [])
      if (data.pagesNeedScope?.label) onScopeNeeded(data.pagesNeedScope.label)
      else if (data.pagesError) flash(data.pagesError)
      else if (data.kvError) flash(data.kvError)
    } catch { flash(t.cfLoadFailed) } finally { setBusy(false) }
  }

  async function lastDeploy(worker: string) {
    setPicked(worker)
    setDeploy(null)
    try {
      const res = await fetch(`${API_URL}/api/cloudflare/deploy/last?name=${encodeURIComponent(worker)}`, { headers: authHeaders() })
      const data = await res.json().catch(() => ({})) as { deploy?: CfDeploy | null; error?: string; needScope?: { label?: string } | null }
      if (!res.ok) { if (!scopeFrom(data)) flash(data.error || t.cfLoadFailed); return }
      setDeploy(data.deploy ?? null)
      if (!data.deploy) flash(t.cfNoDeploy)
    } catch { flash(t.cfLoadFailed) }
  }

  async function readKv() {
    if (!ns) { flash(t.cfKvPick); return }
    setKvValue('')
    try {
      const res = await fetch(`${API_URL}/api/cloudflare/kv?namespace=${encodeURIComponent(ns)}&key=${encodeURIComponent(key)}`, { headers: authHeaders() })
      const data = await res.json().catch(() => ({})) as { found?: boolean; value?: string; error?: string; needScope?: { label?: string } | null }
      if (!res.ok) { if (!scopeFrom(data)) flash(data.error || t.cfLoadFailed); return }
      if (!data.found) { flash(t.cfKvNotFound); return }
      setKvValue(data.value ?? '')
    } catch { flash(t.cfLoadFailed) }
  }

  // Both writes queue a request on the server; nothing is written until the card is approved.
  async function queueWrite(path: string, body: Record<string, string>, title: string) {
    if (busy) return
    setBusy(true)
    try {
      const res = await fetch(`${API_URL}${path}`, {
        method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({})) as { pending?: { id: string; title: string; detail: string }; error?: string; needScope?: { label?: string } | null }
      if (!res.ok || !data.pending) { if (!scopeFrom(data)) flash(data.error || t.cfFailed); return }
      setPending({ id: data.pending.id, title: data.pending.title || title, detail: data.pending.detail || '' })
    } catch { flash(t.cfFailed) } finally { setBusy(false) }
  }

  async function resolve(approve: boolean) {
    const p = pending
    if (!p || busy) return
    setBusy(true)
    try {
      const res = await fetch(`${API_URL}/api/cloudflare/confirm`, {
        method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ id: p.id, approve }),
      })
      const data = await res.json().catch(() => ({})) as { answer?: string; error?: string; needScope?: { label?: string } | null }
      setPending(null)
      if (!approve) { flash(t.cfCanceled); return }
      if (!res.ok || !data.answer) { if (!scopeFrom(data)) flash(data.error || t.cfFailed); return }
      flash(data.answer)
      if (picked) void lastDeploy(picked)
      else if (ns && key) void readKv()
      void loadResources()
    } catch { flash(t.cfFailed) } finally { setBusy(false) }
  }

  async function disconnect() {
    if (busy) return
    setBusy(true)
    try {
      const res = await fetch(`${API_URL}/api/cloudflare/token`, { method: 'DELETE', headers: authHeaders() })
      const data = await res.json().catch(() => ({})) as { connected?: boolean; error?: string }
      if (!res.ok) { flash(data.error || t.ghSaveFailed); return }
      flash(t.cfDisconnected)
      await onRefresh()
    } catch { flash(t.ghSaveFailed) } finally { setBusy(false) }
  }

  if (!on) return null

  return (
    <div className="mc-cf">
      {status?.needsReconnect && <p className="mc-note-bad">{t.cfNeedsReconnect}</p>}

      <button type="button" className="mc-btn wide" disabled={busy} onClick={() => void loadResources()}>
        {busy ? t.cfLoading : t.cfLoad}
      </button>

      {workers.length > 0 && (
        <>
          <h4 className="mc-set-title">{t.cfWorkers}</h4>
          <ul className="mc-ghrepos">
            {workers.map(w => (
              <li key={w.name}>
                <button type="button" className={w.name === picked ? 'on' : ''} onClick={() => void lastDeploy(w.name)}>
                  <span dir="ltr">{w.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {picked && deploy && (
        <div className="mc-ghnote">
          <b>{t.cfLastDeploy}</b>
          <div className="mc-muted mc-small" dir="auto">{t.cfDeployAt(deploy.created || '—')}</div>
          {deploy.source ? <div className="mc-muted mc-small" dir="auto">{t.cfDeploySource(deploy.source)}</div> : null}
        </div>
      )}

      {pages.length > 0 && (
        <>
          <h4 className="mc-set-title">{t.cfPages}</h4>
          <ul className="mc-ghrepos">
            {pages.map(p => (
              <li key={p.name}>
                <span dir="ltr">{p.name}{p.domain ? ' · ' + p.domain : ''}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <h4 className="mc-set-title">{t.cfPagesTitle}</h4>
      <label className="mc-field-label" htmlFor="cf-site">{t.cfPagesName}</label>
      <input id="cf-site" className="mc-field" dir="ltr" value={siteName} placeholder="my-site"
        onChange={e => setSiteName(e.target.value.trim().toLowerCase())} />
      <button type="button" className="mc-btn wide" disabled={busy || !siteName}
        onClick={() => void queueWrite('/api/cloudflare/pages', { name: siteName, branch: 'main' }, t.cfPagesPending(siteName))}>
        {t.cfPagesCreate}
      </button>

      <h4 className="mc-set-title">{t.cfDeployTitle}</h4>
      <label className="mc-field-label" htmlFor="cf-name">{t.cfName}</label>
      <input id="cf-name" className="mc-field" dir="ltr" value={name} placeholder="my-worker"
        onChange={e => setName(e.target.value.trim().toLowerCase())} />
      <label className="mc-field-label" htmlFor="cf-code">{t.cfCode}</label>
      <textarea id="cf-code" className="mc-field mc-code" dir="ltr" rows={7} value={code}
        onChange={e => setCode(e.target.value)} />
      <button type="button" className="mc-btn wide" disabled={busy || !name || !code.trim()}
        onClick={() => void queueWrite('/api/cloudflare/deploy', { name, code }, t.cfDeployPending(name))}>
        {t.cfDeployRun}
      </button>

      <h4 className="mc-set-title">{t.cfKvTitle}</h4>
      {kv.length > 0 ? (
        <select className="mc-field" value={ns} onChange={e => setNs(e.target.value)} aria-label={t.cfKvNamespace}>
          <option value="">{t.cfKvNamespace}</option>
          {kv.map(n => <option key={n.id} value={n.id}>{n.title || n.id}</option>)}
        </select>
      ) : (
        <p className="mc-muted mc-small">{t.cfKvPick}</p>
      )}
      <label className="mc-field-label" htmlFor="cf-key">{t.cfKvKey}</label>
      <input id="cf-key" className="mc-field" dir="ltr" value={key} onChange={e => setKey(e.target.value)} />
      <button type="button" className="mc-btn wide" disabled={busy || !ns || !key} onClick={() => void readKv()}>{t.cfKvRead}</button>
      {kvValue ? <pre className="mc-code" dir="auto">{kvValue}</pre> : null}
      <label className="mc-field-label" htmlFor="cf-value">{t.cfKvValue}</label>
      <textarea id="cf-value" className="mc-field mc-code" dir="auto" rows={4} value={value}
        onChange={e => setValue(e.target.value)} />
      <button type="button" className="mc-btn wide" disabled={busy || !ns || !key}
        onClick={() => void queueWrite('/api/cloudflare/kv', { namespace: ns, key, value }, t.cfWroteTitle(key))}>
        {t.cfKvWrite}
      </button>

      <p className="mc-muted mc-small">{t.cfLogsNote}</p>
      <button type="button" className="mc-btn wide danger-text mc-disconnect" disabled={busy} onClick={() => void disconnect()}>
        {t.ghDisconnect}
      </button>

      {pending && (
        <div className="mc-ghconfirm" role="dialog" aria-label={t.cfConfirmTitle}>
          <b>{t.cfConfirmTitle}</b>
          <div className="mc-ghconfirm-what" dir="auto">{pending.title}</div>
          <div className="mc-muted mc-small">{pending.detail || t.cfPendingBody}</div>
          <div className="mc-ghconfirm-actions">
            <button type="button" className="mc-btn primary" disabled={busy} onClick={() => void resolve(true)}>{t.cfConfirmRun}</button>
            <button type="button" className="mc-btn" disabled={busy} onClick={() => void resolve(false)}>{t.cfCancel}</button>
          </div>
        </div>
      )}
    </div>
  )
}
