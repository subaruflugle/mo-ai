import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { APP_NAME } from './lib/app-config'
import { CURRENT_BUILD } from './lib/updater'
import logo from './assets/logo.png'
import type { Answer, Conversation, Draft, ModelInfo, Msg, Turn } from './chat/types'
import { clockTime, formatWait, historyMessages, mergePrompt, nextUtcMidnight, pickSynthesizers, sortConversations, titleFrom } from './chat/logic'
import {
  getUid, loadBlocked, loadConversations, loadCurrent, loadSelected,
  randomId, saveBlocked, saveConversations, saveCurrent, saveSelected,
} from './chat/store'
import './multichat.css'

// Anonymous chat: no account, no keys. One model answers directly; several selected models
// each write a draft, then the best available model merges them into one final answer.

const API_URL = ((import.meta.env.VITE_CHAT_API_URL as string | undefined) ?? '').replace(/\/+$/, '')

// Wrapper so event handlers read the clock outside of render.
const nowMs = () => Date.now()

const SUGGESTIONS = [
  { icon: '📝', title: 'كتابة وتلخيص', prompt: 'لخّص لي النص التالي في نقاط واضحة:\n' },
  { icon: '💻', title: 'برمجة وأكواد', prompt: 'ساعدني في كتابة كود لـ ' },
  { icon: '💡', title: 'أفكار وإبداع', prompt: 'أعطني 5 أفكار إبداعية عن ' },
  { icon: '🔍', title: 'بحث واستفسار', prompt: 'اشرح لي بشكل مبسّط: ' },
]
const THEME_KEY = 'mc_theme_v1'
function loadTheme(): 'dark' | 'light' {
  try { return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark' } catch { return 'dark' }
}

const mdComponents = {
  table: (props: React.ComponentProps<'table'>) => <div className="mc-table"><table {...props} /></div>,
}

type CallResult =
  | { ok: true; text: string; ms: number }
  | { ok: false; error: string; code?: string; retryAt?: number }

export default function MultiChatApp() {
  const [models, setModels] = useState<ModelInfo[]>([])
  const [dailyLimit, setDailyLimit] = useState(100)
  const [modelsError, setModelsError] = useState('')
  const [selected, setSelected] = useState<string[]>(() => loadSelected())
  const [convs, setConvs] = useState<Conversation[]>(() => loadConversations())
  const [currentId, setCurrentId] = useState<string | null>(() => loadCurrent())
  const [blocked, setBlocked] = useState<Record<string, number>>(() => loadBlocked())
  const [used, setUsed] = useState<Record<string, number>>({})
  const [prompt, setPrompt] = useState('')
  const [drawer, setDrawer] = useState(false)
  const [sheet, setSheet] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [now, setNow] = useState(() => nowMs())
  const [theme, setTheme] = useState<'dark' | 'light'>(() => loadTheme())
  const [about, setAbout] = useState(false)
  const [notice, setNotice] = useState('')
  const taRef = useRef<HTMLTextAreaElement>(null)
  const uid = useMemo(() => getUid(), [])
  const aborters = useRef<Set<AbortController>>(new Set())
  const convsRef = useRef(convs)
  const bottomRef = useRef<HTMLDivElement>(null)

  const current = convs.find(c => c.id === currentId) ?? null
  const turns = useMemo(() => current?.turns ?? [], [current])
  const blockedUntil = useCallback((id: string) => Math.max(blocked[id] ?? 0, blocked['*'] ?? 0), [blocked])
  const usable = useCallback((id: string) => blockedUntil(id) <= now && (used[id] ?? 0) < dailyLimit, [blockedUntil, now, used, dailyLimit])
  const activeSelected = useMemo(() => selected.filter(usable), [selected, usable])
  const busy = turns.some(t => t.answer.status === 'loading')
  const labelOf = useCallback((id: string) => models.find(m => m.id === id)?.label ?? id.split('/').pop() ?? id, [models])

  const loadUsage = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/usage?uid=${encodeURIComponent(uid)}`)
      if (!res.ok) return
      const data = await res.json() as { limit?: number; used?: Record<string, number> }
      if (data.used) setUsed(data.used)
      if (data.limit) setDailyLimit(data.limit)
    } catch { /* usage is informational */ }
  }, [uid])

  const loadModels = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/models`)
      if (!res.ok) throw new Error(String(res.status))
      const data = await res.json() as { models: ModelInfo[]; dailyLimit?: number }
      setModels(data.models)
      if (data.dailyLimit) setDailyLimit(data.dailyLimit)
      setModelsError('')
      setSelected(prev => {
        const valid = prev.filter(id => data.models.some(m => m.id === id))
        return valid.length ? valid : data.models.slice(0, 1).map(m => m.id)
      })
    } catch {
      setModelsError('تعذّر تحميل قائمة النماذج. تحقّق من الاتصال بالإنترنت.')
    }
  }, [])

  useEffect(() => { convsRef.current = convs }, [convs])
  // Fetch on mount; state is only set after the requests resolve.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void loadModels(); void loadUsage() }, [loadModels, loadUsage])
  useEffect(() => { saveConversations(convs) }, [convs])
  useEffect(() => { saveCurrent(currentId) }, [currentId])
  useEffect(() => { saveSelected(selected) }, [selected])
  useEffect(() => { saveBlocked(blocked) }, [blocked])
  useEffect(() => { try { localStorage.setItem(THEME_KEY, theme) } catch { /* storage unavailable */ } }, [theme])
  useEffect(() => {
    const el = taRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [prompt])
  useEffect(() => {
    const timer = setInterval(() => setNow(nowMs()), 30_000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => { bottomRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' }) }, [turns])
  useEffect(() => {
    const live = aborters.current
    return () => { live.forEach(a => a.abort()) }
  }, [])

  function patchConv(convId: string, fn: (c: Conversation) => Conversation) {
    setConvs(prev => prev.map(c => c.id === convId ? fn(c) : c))
  }
  function patchTurn(convId: string, turnId: string, fn: (t: Turn) => Turn) {
    patchConv(convId, c => ({ ...c, turns: c.turns.map(t => t.id === turnId ? fn(t) : t) }))
  }
  function setAnswer(convId: string, turnId: string, answer: Answer) {
    patchTurn(convId, turnId, t => ({ ...t, answer }))
  }
  function setDraft(convId: string, turnId: string, modelId: string, draft: Draft) {
    patchTurn(convId, turnId, t => ({ ...t, drafts: { ...t.drafts, [modelId]: draft } }))
  }

  async function callModel(modelId: string, messages: Msg[]): Promise<CallResult> {
    const controller = new AbortController()
    aborters.current.add(controller)
    try {
      const res = await fetch(`${API_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid, model: modelId, messages }),
        signal: controller.signal,
      })
      const data = await res.json().catch(() => ({})) as {
        answer?: string; error?: string; ms?: number; code?: string; retryAfter?: number; remaining?: number; limit?: number
      }
      if (typeof data.remaining === 'number') {
        const limit = data.limit ?? dailyLimit
        setUsed(prev => ({ ...prev, [modelId]: Math.max(0, limit - data.remaining!) }))
      }
      if (!res.ok || !data.answer) {
        const wait = Number(data.retryAfter ?? res.headers.get('Retry-After')) || 0
        const code = data.code
        let retryAt = wait > 0 ? nowMs() + wait * 1000 : undefined
        if (code === 'limit') {
          retryAt ??= nextUtcMidnight(nowMs())
          setUsed(prev => ({ ...prev, [modelId]: dailyLimit }))
        }
        if (retryAt && (code === 'quota' || code === 'busy' || code === 'rate' || code === 'limit')) {
          const key = code === 'rate' ? '*' : modelId
          setBlocked(prev => ({ ...prev, [key]: retryAt! }))
          setNow(nowMs())
        }
        return { ok: false, error: data.error || 'تعذّر الحصول على رد.', code, retryAt }
      }
      return { ok: true, text: data.answer, ms: data.ms ?? 0 }
    } catch (error) {
      if (controller.signal.aborted) return { ok: false, error: 'أُلغي الطلب.', code: 'aborted' }
      const offline = error instanceof TypeError
      return { ok: false, error: offline ? 'تعذّر الاتصال. تحقّق من الإنترنت.' : (error instanceof Error ? error.message : 'حدث خطأ.') }
    } finally {
      aborters.current.delete(controller)
    }
  }

  async function runTurn(convId: string, turn: Turn, history: Msg[]) {
    const question: Msg = { role: 'user', content: turn.prompt }
    const targets = turn.models

    if (targets.length === 1) {
      const id = targets[0]
      setAnswer(convId, turn.id, { status: 'loading', phase: 'drafting' })
      const r = await callModel(id, [...history, question])
      if (r.ok) setAnswer(convId, turn.id, { status: 'done', text: r.text, by: [id] })
      else if (r.code !== 'aborted') setAnswer(convId, turn.id, { status: 'error', error: r.error, retryAt: r.retryAt })
      return
    }

    setAnswer(convId, turn.id, { status: 'loading', phase: 'drafting' })
    const results = await Promise.all(targets.map(async id => {
      setDraft(convId, turn.id, id, { status: 'loading' })
      const r = await callModel(id, [...history, question])
      if (r.ok) setDraft(convId, turn.id, id, { status: 'done', text: r.text, ms: r.ms })
      else setDraft(convId, turn.id, id, { status: 'error', error: r.error, retryAt: r.retryAt })
      return { id, r }
    }))
    if (results.some(x => !x.r.ok && (x.r as { code?: string }).code === 'aborted')) return

    const good = results.filter((x): x is { id: string; r: Extract<CallResult, { ok: true }> } => x.r.ok)
    if (good.length === 0) {
      const first = results.find(x => !x.r.ok)?.r as Extract<CallResult, { ok: false }> | undefined
      setAnswer(convId, turn.id, { status: 'error', error: first?.error ?? 'تعذّر الحصول على رد من أي نموذج.', retryAt: first?.retryAt })
      return
    }
    if (good.length === 1) {
      setAnswer(convId, turn.id, { status: 'done', text: good[0].r.text, by: [good[0].id] })
      return
    }

    setAnswer(convId, turn.id, { status: 'loading', phase: 'merging' })
    const merge: Msg = { role: 'user', content: mergePrompt(turn.prompt, good.map(g => g.r.text)) }
    for (const cand of pickSynthesizers(good.map(g => g.id))) {
      const r = await callModel(cand, [merge])
      if (r.ok) {
        setAnswer(convId, turn.id, { status: 'done', text: r.text, mergedBy: cand, by: good.map(g => g.id) })
        return
      }
      if (r.code === 'aborted') return
    }
    // Every merge attempt failed: fall back to the best single draft.
    const order = pickSynthesizers(good.map(g => g.id))
    const best = good.find(g => g.id === order[0]) ?? good[0]
    setAnswer(convId, turn.id, { status: 'done', text: best.r.text, by: [best.id] })
  }

  function startTurn(convId: string, text: string, targets: string[], existing?: Turn) {
    const conv = convsRef.current.find(c => c.id === convId)
    const before = existing ? (conv?.turns ?? []).slice(0, (conv?.turns ?? []).findIndex(t => t.id === existing.id)) : (conv?.turns ?? [])
    const history = historyMessages(before)
    const turn: Turn = existing
      ? { ...existing, models: targets, drafts: {}, answer: { status: 'loading', phase: 'drafting' } }
      : { id: randomId(), prompt: text, models: targets, drafts: {}, answer: { status: 'loading', phase: 'drafting' } }
    patchConv(convId, c => ({
      ...c,
      updatedAt: nowMs(),
      turns: existing ? c.turns.map(t => t.id === turn.id ? turn : t) : [...c.turns, turn],
    }))
    void runTurn(convId, turn, history)
  }

  function send(event?: FormEvent) {
    event?.preventDefault()
    const text = prompt.trim()
    const targets = selected.filter(id => blockedUntil(id) <= nowMs() && (used[id] ?? 0) < dailyLimit)
    if (!text || targets.length === 0 || busy) return
    let convId = currentId
    if (!convId || !convsRef.current.some(c => c.id === convId)) {
      convId = randomId()
      const fresh: Conversation = { id: convId, title: titleFrom(text), pinned: false, updatedAt: nowMs(), turns: [] }
      convsRef.current = [fresh, ...convsRef.current]
      setConvs(convsRef.current)
      setCurrentId(convId)
    }
    setPrompt('')
    startTurn(convId, text, targets)
  }

  function retry(turn: Turn) {
    if (!current || busy) return
    const targets = turn.models.filter(usable)
    const use = targets.length ? targets : activeSelected
    if (use.length === 0) return
    startTurn(current.id, turn.prompt, use, turn)
  }

  function newChat() {
    aborters.current.forEach(a => a.abort())
    aborters.current.clear()
    setCurrentId(null)
    setDrawer(false)
  }
  function openConv(id: string) {
    aborters.current.forEach(a => a.abort())
    aborters.current.clear()
    setCurrentId(id)
    setDrawer(false)
  }
  function togglePin(id: string) {
    patchConv(id, c => ({ ...c, pinned: !c.pinned }))
  }
  function removeConv(id: string) {
    setConvs(prev => prev.filter(c => c.id !== id))
    if (id === currentId) setCurrentId(null)
    setConfirmDelete(null)
  }
  async function copyText(text: string, message = 'تم النسخ') {
    try { await navigator.clipboard.writeText(text); setNotice(message) } catch { setNotice('تعذّر النسخ') }
    setTimeout(() => setNotice(''), 1800)
  }
  async function shareText(text: string) {
    if (typeof navigator.share === 'function') {
      try { await navigator.share({ text }); return } catch { /* cancelled: fall back to copy */ }
    }
    await copyText(text, 'تم النسخ للمشاركة')
  }
  function toggleModel(id: string) {
    setSelected(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  const selectableIds = models.filter(m => usable(m.id)).map(m => m.id)
  const allSelected = selectableIds.length > 0 && selectableIds.every(id => selected.includes(id))
  const chipLabel = activeSelected.length === 0
    ? 'اختر نموذجًا'
    : activeSelected.length === 1
      ? labelOf(activeSelected[0])
      : allSelected && activeSelected.length === models.length
        ? `كل النماذج (${activeSelected.length})`
        : `${labelOf(activeSelected[0])} +${activeSelected.length - 1}`

  const groups = sortConversations(convs.filter(c => !search.trim() || c.title.includes(search.trim())))

  if (!API_URL) {
    return <main className="mc-page" dir="rtl"><div className="mc-notice">عنوان خدمة الدردشة غير مضبوط في هذه النسخة (VITE_CHAT_API_URL).</div></main>
  }

  const renderConv = (c: Conversation) => (
    <li key={c.id} className={`mc-conv${c.id === currentId ? ' active' : ''}`}>
      {confirmDelete === c.id ? (
        <div className="mc-confirm">
          <span>حذف هذه الدردشة؟</span>
          <button type="button" className="mc-danger" onClick={() => removeConv(c.id)}>حذف</button>
          <button type="button" className="mc-link" onClick={() => setConfirmDelete(null)}>إلغاء</button>
        </div>
      ) : (
        <>
          <button type="button" className="mc-conv-title" onClick={() => openConv(c.id)}>{c.title}</button>
          <button type="button" className="mc-icon" aria-label={c.pinned ? 'إلغاء التثبيت' : 'تثبيت'} onClick={() => togglePin(c.id)}>{c.pinned ? '📌' : '📍'}</button>
          <button type="button" className="mc-icon" aria-label="حذف" onClick={() => setConfirmDelete(c.id)}>🗑</button>
        </>
      )}
    </li>
  )

  return (
    <main className="mc-page" dir="rtl" data-theme={theme}>
      <header className="mc-top">
        <button type="button" className="mc-icon" aria-label="القائمة" onClick={() => setDrawer(true)}>☰</button>
        <button type="button" className="mc-icon" aria-label="عن التطبيق" onClick={() => setAbout(true)}>ⓘ</button>
        <h1>{current?.title ?? ''}</h1>
        <span className="mc-brand"><b>{APP_NAME}</b><img src={logo} alt="" /></span>
      </header>

      {drawer && <div className="mc-backdrop" onClick={() => setDrawer(false)} />}
      <aside className={`mc-drawer${drawer ? ' open' : ''}`} aria-label="الدردشات" aria-hidden={!drawer}>
        <div className="mc-drawer-head">
          <strong>{APP_NAME}</strong>
          <button type="button" className="mc-icon" aria-label="إغلاق" onClick={() => setDrawer(false)}>✕</button>
        </div>
        <button type="button" className="mc-new" onClick={newChat}><span>＋</span> دردشة جديدة</button>
        <input className="mc-search" placeholder="بحث في الدردشات" value={search} onChange={e => setSearch(e.target.value)} />
        <div className="mc-list">
          {groups.pinned.length > 0 && <><h3>المثبّتة</h3><ul>{groups.pinned.map(renderConv)}</ul></>}
          {groups.recent.length > 0 && <><h3>الأحدث</h3><ul>{groups.recent.map(renderConv)}</ul></>}
          {convs.length === 0 && <p className="mc-muted">لا توجد دردشات بعد.</p>}
        </div>
        <div className="mc-drawer-foot">
          <button type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
            <span>{theme === 'dark' ? '🌙' : '☀️'}</span> المظهر {theme === 'dark' ? 'الداكن' : 'الفاتح'}
          </button>
          <button type="button" onClick={() => { setDrawer(false); setAbout(true) }}><span>ⓘ</span> عن التطبيق</button>
        </div>
      </aside>

      <section className="mc-thread" aria-live="polite">
        {turns.length === 0 && (
          <div className="mc-empty">
            <h2>كيف أساعدك اليوم؟</h2>
            <p>اختر نموذجًا أو أكثر من الشريحة بالأسفل للبدء. عند اختيار أكثر من نموذج يفكّرون معًا ويخرجون بأفضل رد واحد.</p>
            <div className="mc-suggest">
              {SUGGESTIONS.map(x => (
                <button key={x.title} type="button" onClick={() => { setPrompt(x.prompt); taRef.current?.focus() }}>{x.title} <span>{x.icon}</span></button>
              ))}
            </div>
            {modelsError && <div className="mc-notice">{modelsError} <button type="button" className="mc-link" onClick={() => { setModelsError(''); void loadModels() }}>إعادة المحاولة</button></div>}
          </div>
        )}
        {turns.map(turn => {
          const a = turn.answer
          const drafts = Object.entries(turn.drafts)
          return (
            <article key={turn.id} className="mc-turn">
              <div className="mc-user">{turn.prompt}</div>
              <div className="mc-assistant">
                {(a.by?.length ?? 0) > 0 && a.status === 'done' && (
                  <div className="mc-by">⚙ تم التوليد بواسطة: {a.by!.map(labelOf).join(' + ')}</div>
                )}
                {a.status === 'loading' && (
                  <div className="mc-loading" role="status">
                    <i /><i /><i />
                    {turn.models.length > 1 && (
                      <span>{a.phase === 'merging'
                        ? 'يجمع أفضل رد…'
                        : `النماذج تفكّر معًا… ${drafts.filter(([, d]) => d.status !== 'loading').length}/${turn.models.length}`}</span>
                    )}
                  </div>
                )}
                {a.status === 'error' && (
                  <div className="mc-error">
                    <p>{a.error}</p>
                    {a.retryAt != null && a.retryAt > now && <p className="mc-retry">سيعمل مجددًا بعد {formatWait(a.retryAt - now)} (الساعة {clockTime(a.retryAt)})</p>}
                    <button type="button" className="mc-link" onClick={() => retry(turn)}>إعادة المحاولة</button>
                  </div>
                )}
                {a.status === 'done' && (
                  <>
                    <div className="mc-md"><ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>{a.text ?? ''}</ReactMarkdown></div>
                    <div className="mc-actions">
                      <button type="button" onClick={() => void copyText(a.text ?? '')}>⧉ نسخ</button>
                      <button type="button" onClick={() => retry(turn)} disabled={busy}>↻ إعادة توليد</button>
                      <button type="button" onClick={() => void shareText(a.text ?? '')}>⤴ مشاركة</button>
                    </div>
                  </>
                )}
                {drafts.length > 1 && a.status !== 'loading' && (
                  <details className="mc-drafts">
                    <summary>عرض ردود النماذج</summary>
                    {drafts.map(([id, d]) => (
                      <div key={id} className={`mc-draft ${d.status}`}>
                        <strong>{labelOf(id)}</strong>
                        {d.status === 'done'
                          ? <div className="mc-md"><ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>{d.text ?? ''}</ReactMarkdown></div>
                          : <p className="mc-muted">{d.error}{d.retryAt != null && d.retryAt > now ? ` — يعود الساعة ${clockTime(d.retryAt)}` : ''}</p>}
                      </div>
                    ))}
                  </details>
                )}
              </div>
            </article>
          )
        })}
        <div ref={bottomRef} />
      </section>

      {notice && <div className="mc-toast" role="status">{notice}</div>}
      <form className="mc-composer" onSubmit={send}>
        <textarea
          ref={taRef}
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder={activeSelected.length ? 'اكتب رسالتك…' : 'اختر نموذجًا واحدًا على الأقل'}
          rows={1}
          maxLength={6000}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
        />
        <div className="mc-composer-row">
          <button type="button" className="mc-model-chip" onClick={() => setSheet(true)} aria-haspopup="dialog">{chipLabel} ▾</button>
          <button type="submit" className="mc-send" disabled={!prompt.trim() || activeSelected.length === 0 || busy} aria-label="إرسال">➤</button>
        </div>
      </form>

      {sheet && (
        <>
          <div className="mc-backdrop" onClick={() => setSheet(false)} />
          <div className="mc-sheet" role="dialog" aria-label="النماذج">
            <div className="mc-grab" />
            <h2>النماذج</h2>
            <p className="mc-muted">{activeSelected.length > 1 ? 'النماذج المختارة تفكّر معًا ويُعرض أفضل رد.' : 'اختر نموذجًا أو أكثر.'}</p>
            <ul>
              <li>
                <button type="button" className="mc-row" disabled={selectableIds.length === 0}
                  onClick={() => setSelected(allSelected ? selectableIds.slice(0, 1) : selectableIds)}>
                  <span><b>كل النماذج</b><small>يفكّرون معًا لأفضل رد</small></span>
                  <span className={`mc-box${allSelected ? ' on' : ''}`}>{allSelected ? '✓' : ''}</span>
                </button>
              </li>
              {models.map(m => {
                const until = blockedUntil(m.id)
                const left = Math.max(0, dailyLimit - (used[m.id] ?? 0))
                const out = until > now || left === 0
                const returnAt = until > now ? until : nextUtcMidnight(now)
                return (
                  <li key={m.id}>
                    <button type="button" className={`mc-row${out ? ' paused' : ''}`} disabled={out} aria-pressed={selected.includes(m.id)} onClick={() => toggleModel(m.id)}>
                      <span>
                        <b>{m.label}</b>
                        <small>{out ? `متوقف — يعود بعد ${formatWait(returnAt - now)} (${clockTime(returnAt)})` : `${m.desc ?? m.maker} · متبقي ${left}/${dailyLimit} اليوم`}</small>
                      </span>
                      <span className={`mc-box${selected.includes(m.id) && !out ? ' on' : ''}`}>{selected.includes(m.id) && !out ? '✓' : ''}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
            <button type="button" className="mc-done" onClick={() => setSheet(false)}>تم (تأكيد الاختيار)</button>
          </div>
        </>
      )}
      {about && (
        <>
          <div className="mc-backdrop" onClick={() => setAbout(false)} />
          <div className="mc-sheet mc-about" role="dialog" aria-label="عن التطبيق">
            <div className="mc-grab" />
            <img src={logo} alt="" />
            <h2>{APP_NAME}</h2>
            <p className="mc-muted">{CURRENT_BUILD > 0 ? `الإصدار ${CURRENT_BUILD}` : 'نسخة تطوير'} · {models.length} نماذج · {dailyLimit} رسالة يوميًا لكل نموذج</p>
            <p className="mc-muted">دردشة بدون تسجيل. عند اختيار أكثر من نموذج يفكّرون معًا ويُعرض أفضل رد واحد. العدّاد اليومي يتصفّر الساعة 2:00 صباحًا بتوقيت القاهرة.</p>
            <button type="button" className="mc-done" onClick={() => setAbout(false)}>تم</button>
          </div>
        </>
      )}
    </main>
  )
}
